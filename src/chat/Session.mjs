import Base            from '../core/Base.mjs';
import ClassSystemUtil from '../util/ClassSystem.mjs';
import EventReducer    from './EventReducer.mjs';
import MessagesStore   from './store/Messages.mjs';
import {generateUUID}  from '../util/UUID.mjs';
import {isDescriptor}  from '../core/ConfigSymbols.mjs';

// A supplied Store can outlive its Session and reload its records. Card IDs can repeat on another branch.
const pendingAnswers = new WeakMap();

/**
 * @summary Orchestrates a conversational turn lifecycle between a {@link Neo.chat.agent.Base} transport and a {@link Neo.chat.store.Messages} store.
 *
 * `Session` owns one {@link Neo.chat.EventReducer}, maintains the active `parentId` branch chain across retries and
 * `MESSAGES_SNAPSHOT` reconciliations, enforces single-flight run and wait guards, resolves AG-UI interrupts (including
 * expiry enforcement), and dispatches app-handled tool calls.
 *
 * @class Neo.chat.Session
 * @extends Neo.core.Base
 * @mixes Neo.core.Observable
 */
class Session extends Base {
    /**
     * True automatically applies the core.Observable mixin
     * @member {Boolean} observable=true
     * @static
     */
    static observable = true
    /**
     * Valid session lifecycle statuses.
     * @member {String[]} statuses=['idle','running','waiting','failed']
     * @protected
     * @static
     */
    static statuses = ['idle', 'running', 'waiting', 'failed']

    static config = {
        /**
         * @member {String} className='Neo.chat.Session'
         * @protected
         */
        className: 'Neo.chat.Session',
        /**
         * @member {String} ntype='chat-session'
         * @protected
         */
        ntype: 'chat-session',
        /**
         * Agent instance or config object executing AG-UI runs. Agents built from config are destroyed on replacement
         * or teardown; supplied instances stay alive.
         * @member {Neo.chat.agent.Base|Object|null} agent_={[isDescriptor]: true, clone: 'none', cloneOnGet: 'none', isEqual: (a, b) => a === b, value: null}
         * @reactive
         */
        agent_: {[isDescriptor]: true, clone: 'none', cloneOnGet: 'none', isEqual: (a, b) => a === b, value: null},
        /**
         * Current session lifecycle state (`'idle'`, `'running'`, `'waiting'`, or `'failed'`).
         * @member {String} status_='idle'
         * @reactive
         */
        status_: 'idle',
        /**
         * Message store backing this session. Auto-created when omitted.
         * @member {Neo.chat.store.Messages|Object|null} store_=null
         * @reactive
         */
        store_: null,
        /**
         * Conversation thread identifier sent in every AG-UI `RunAgentInput`. Generated as a UUID when omitted.
         * @member {String|null} threadId=null
         */
        threadId: null
    }

    /** @member {Object|null} #activeRun=null */
    #activeRun = null
    /** @member {String|null} #activeTipId=null */
    #activeTipId = null
    /** @member {Boolean} #allowStatusWrite=false */
    #allowStatusWrite = false
    /** @member {Boolean} #buildsAgent=false */
    #buildsAgent = false
    /** @member {Boolean} #buildsStore=false */
    #buildsStore = false
    /** @member {Object|null} #failedResume=null */
    #failedResume = null
    /** @member {Neo.chat.agent.Base|null} #ownedAgent=null */
    #ownedAgent = null
    /** @member {Neo.chat.store.Messages|null} #ownedStore=null */
    #ownedStore = null
    /** @member {Neo.chat.EventReducer|null} #reducer=null */
    #reducer = null
    /** @member {Number} #runToken=0 */
    #runToken = 0

    /**
     * Identifier of the session's active branch tip message, or `null` when the store is empty.
     * @returns {String|null}
     */
    get activeTipId() {
        return this.getActiveTipId()
    }

    /**
     * @summary Initializes the session and generates a UUID `threadId` when none was supplied.
     * @param {Object} [config={}] Session configuration
     */
    construct(config={}) {
        super.construct(config);

        let me = this;

        if (!me.threadId) {
            me.threadId = generateUUID()
        }
    }

    /**
     * @summary Stops any active run of the previous agent and destroys it if owned by this session.
     * @param {Neo.chat.agent.Base|null} value    New agent instance
     * @param {Neo.chat.agent.Base|null} oldValue Previous agent instance
     * @returns {void}
     * @protected
     */
    afterSetAgent(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.#activeRun) me.stop();
        if (oldValue && oldValue === me.#ownedAgent) oldValue.destroy();
        me.#ownedAgent = me.#buildsAgent ? value : null
    }

    /**
     * @summary Re-binds the owned {@link Neo.chat.EventReducer} to the new store, destroys any previously owned store, and syncs wait status.
     * @param {Neo.chat.store.Messages|null} value    New message store
     * @param {Neo.chat.store.Messages|null} oldValue Previous message store
     * @returns {void}
     * @protected
     */
    afterSetStore(value, oldValue) {
        let me = this,
            pending;

        if (oldValue !== undefined && me.#activeRun) me.stop();

        if (me.#reducer) {
            me.#reducer.un('stateChange', me.onReducerStateChange, me);
            me.#reducer.destroy();
            me.#reducer = null
        }

        if (oldValue && oldValue === me.#ownedStore) oldValue.destroy();

        me.#ownedStore   = me.#buildsStore ? value : null;
        me.#failedResume = null;
        me.#activeTipId  = value?.count > 0 ? value.getAt(value.count - 1).id : null;

        if (value) {
            me.#reducer = me.createReducer(value);
            me.#reducer.on('stateChange', me.onReducerStateChange, me);
            pending = me.collectPendingState();

            if (pending.openInterrupts.length > 0 || pending.waitingToolCalls.length > 0) {
                me.setStatus('waiting');
                return
            }
        }

        if (me.status !== 'idle') me.setStatus('idle')
    }

    /**
     * @summary Records an app-handled tool call result and resumes the conversation once no waits remain.
     * @param {String} toolCallId Identifier of the waiting tool call part
     * @param {*}      result     Tool execution result payload
     * @returns {Promise<{reason?: String, success: Boolean}>} Acceptance outcome or refusal reason
     */
    async answerToolCall(toolCallId, result) {
        let me = this,
            found, interruptIds, pending;

        if (me.#activeRun) return {reason: 'running', success: false};

        found = me.findPart('toolCall', toolCallId);
        if (!found) return {reason: 'unknown', success: false};
        if (found.part.status !== 'waiting') return {reason: 'answered', success: false};

        pending      = me.collectPendingState();
        interruptIds = new Set(pending.openInterrupts.map(item => item.part.toolCallId).filter(Boolean));
        if (interruptIds.has(toolCallId)) return {reason: 'interrupted', success: false};

        return me.applyAnswer(found, {...found.part, endedAt: new Date().toISOString(), result, status: 'done'})
    }

    /**
     * @summary Replaces one waiting part and resumes once the app and the visitor have both finished answering.
     * @param {Object} found Position returned by {@link #findPart}
     * @param {Object} part  Answered tool call or interrupt
     * @returns {Promise<Object>|Object} The run result or acceptance of an answer while other work remains
     * @protected
     */
    applyAnswer({index, record}, part) {
        let me     = this,
            store  = me.store,
            token  = me.#runToken,
            parts  = record.parts.slice(),
            unsent = pendingAnswers.get(store);

        if (part.type === 'interrupt') {
            if (!unsent) {
                unsent = new Map();
                pendingAnswers.set(store, unsent)
            }

            if (!unsent.has(record.id)) unsent.set(record.id, new Set());
            unsent.get(record.id).add(part.id)
        }

        parts[index] = part;
        record.set({parts});

        // A synchronous listener can supply the last answer or switch conversations.
        if (me.isDestroyed || me.store !== store || me.#runToken !== token) return {success: true};

        let {answers, openInterrupts, waitingToolCalls} = me.collectPendingState();

        if (openInterrupts.length || waitingToolCalls.length) {
            me.setStatus('waiting');
            return {success: true}
        }

        let resume = me.buildResumePayload(answers.map(answer => answer.id));

        for (const {id, messageId} of answers) {
            let ids = unsent.get(messageId);

            ids.delete(id);
            if (!ids.size) unsent.delete(messageId)
        }
        return me.startRun({anchorMessageId: me.getActiveTipId(), resume})
    }

    /**
     * @summary Applies an incoming batch of AG-UI events for the active run and links newly created messages in O(batch).
     * @param {Object[]} events AG-UI event batch delivered by the agent
     * @param {Object}   run    Active run descriptor
     * @returns {void}
     * @protected
     */
    applyRunEvents(events, run) {
        let me          = this,
            beforeIds   = null,
            hasSnapshot = false,
            prevCount   = me.store.count,
            i, len, rec;

        if (!Array.isArray(events) || events.length === 0) return;

        for (const event of events) {
            if (!event || typeof event !== 'object') continue;
            if (event.type === 'MESSAGES_SNAPSHOT') hasSnapshot = true;
            if (event.type === 'RUN_FINISHED') run.sawRunFinished = true;
            if (event.type === 'RUN_ERROR') run.hadRunError = true
        }

        if (hasSnapshot) {
            beforeIds = new Set();

            for (i = 0, len = me.store.count; i < len; i++) {
                rec = me.store.getAt(i);
                if (rec) beforeIds.add(rec.id)
            }
        }

        me.#reducer.defaultParentId = hasSnapshot ? null : (run.tipRecord?.id ?? null);

        try {
            me.#reducer.apply(events)
        } finally {
            me.#reducer.defaultParentId = null
        }

        me.linkBatchMessages({beforeIds, events, prevCount, run})
    }

    /**
     * @summary Instantiates an agent config or returns an existing agent instance while tracking ownership.
     * @param {Neo.chat.agent.Base|Object|String|null} value    Incoming agent value
     * @param {Neo.chat.agent.Base|null}               oldValue Previous agent instance
     * @returns {Neo.chat.agent.Base|null} Normalized agent instance or `null`
     * @protected
     */
    beforeSetAgent(value, oldValue) {
        let me = this;

        if (!value) {me.#buildsAgent = false; return null}
        if (Neo.isFunction(value.run)) {me.#buildsAgent = false; return value}
        let instance = ClassSystemUtil.beforeSetInstance(value);
        me.#buildsAgent = Boolean(instance && instance !== value);
        return instance
    }

    /**
     * @summary Guards {@link #status_} against external writes while allowing valid internal lifecycle transitions.
     * @param {String} value    Candidate status value
     * @param {String} oldValue Previous status value
     * @returns {String} Accepted status value
     * @protected
     */
    beforeSetStatus(value, oldValue) {
        if (oldValue === undefined) return this.#allowStatusWrite && Session.statuses.includes(value) ? value : 'idle';
        return this.#allowStatusWrite && Session.statuses.includes(value) ? value : oldValue
    }

    /**
     * @summary Instantiates a default {@link Neo.chat.store.Messages} when omitted and tracks ownership.
     * @param {Neo.chat.store.Messages|Object|String|null} value    Incoming store value
     * @param {Neo.chat.store.Messages|null}               oldValue Previous store instance
     * @returns {Neo.chat.store.Messages} Normalized message store instance
     * @protected
     */
    beforeSetStore(value, oldValue) {
        let instance = ClassSystemUtil.beforeSetInstance(value, MessagesStore);
        this.#buildsStore = Boolean(instance && instance !== value);
        return instance
    }

    /**
     * @summary Builds the AG-UI `resume` list carrying every settled interrupt from the paused run.
     * @param {String[]} interruptIds Ordered interrupt IDs settled for the current pause
     * @returns {Object[]} AG-UI `resume` array of `{interruptId, status, payload?}` entries
     * @protected
     */
    buildResumePayload(interruptIds) {
        let me          = this,
            resolutions = [],
            entry, res;

        for (const id of interruptIds) {
            res = me.findPart('interrupt', id)?.part?.resolution;
            if (!res) continue;

            entry = {interruptId: id, status: res.status};
            if (res.status !== 'cancelled' && res.payload !== undefined) entry.payload = res.payload;
            resolutions.push(entry)
        }

        return resolutions
    }

    /**
     * @summary Builds an AG-UI `RunAgentInput` from the active branch chain ending at `anchorMessageId`.
     * @param {Object}        [options={}]                   Input construction options
     * @param {String|null}   [options.anchorMessageId]      Tip message ID of the active branch chain
     * @param {Object[]|null} [options.resume=null]          Optional interrupt resume list
     * @param {String}        [options.runId=generateUUID()] Unique run identifier
     * @returns {Object} AG-UI `RunAgentInput` object
     */
    buildRunInput({anchorMessageId=this.getActiveTipId(), resume=null, runId=generateUUID()}={}) {
        let me       = this,
            messages = [],
            converted;

        for (const record of me.getMessageChain(anchorMessageId)) {
            converted = me.convertMessageToAgUi(record);
            if (converted.length > 0) messages.push(...converted)
        }

        return {
            context       : [],
            forwardedProps: {},
            messages,
            runId,
            threadId      : me.threadId,
            tools         : [],
            ...(Array.isArray(resume) && resume.length > 0 ? {resume} : {})
        }
    }

    /**
     * @summary Collects open waits and the current pause's unsent answers in active branch order.
     * @returns {{answers: Object[], openInterrupts: Object[], waitingToolCalls: Object[]}} Unsent message and interrupt IDs and open wait descriptors
     * @protected
     */
    collectPendingState() {
        let chain            = this.getMessageChain(),
            unsent           = pendingAnswers.get(this.store),
            answers          = [],
            openInterrupts   = [],
            waitingToolCalls = [],
            gatedToolIds     = new Set(),
            i, part, parts;

        for (const record of chain) {
            parts = Array.isArray(record.parts) ? record.parts : [];

            for (i = 0; i < parts.length; i++) {
                part = parts[i];
                if (part?.type !== 'interrupt') continue;
                if (part.toolCallId) gatedToolIds.add(part.toolCallId);
                if (part.resolution == null) openInterrupts.push({index: i, part, record});
                else if (unsent?.get(record.id)?.has(part.id)) answers.push({id: part.id, messageId: record.id})
            }
        }

        for (const record of chain) {
            parts = Array.isArray(record.parts) ? record.parts : [];

            for (i = 0; i < parts.length; i++) {
                part = parts[i];
                if (part?.type === 'toolCall' && part.status === 'waiting' && !gatedToolIds.has(part.id)) {
                    waitingToolCalls.push({index: i, part, record})
                }
            }
        }

        return {answers, openInterrupts, waitingToolCalls}
    }

    /**
     * @summary Converts one {@link Neo.chat.model.Message} record into AG-UI protocol messages, omitting empty assistant answers and error metadata.
     * @param {Neo.chat.model.Message} record Message record from the active chain
     * @returns {Object[]} Ordered AG-UI message objects (including trailing `role: 'tool'` results)
     * @protected
     */
    convertMessageToAgUi(record) {
        let me         = this,
            parts      = Array.isArray(record.parts) ? record.parts : [],
            joinedText = parts.filter(part => part?.type === 'text').map(part => part.text ?? '').join(''),
            toolParts  = parts.filter(part => part?.type === 'toolCall' && !me.isIncompleteToolCall(part)),
            result     = [],
            content, entry, lower, mimeType, modality, msg, source, text;

        if (record.role === 'user') {
            if (parts.some(part => part?.type === 'file' && typeof part.url === 'string' && part.url.length > 0)) {
                content = [];

                for (const part of parts) {
                    if (part?.type === 'text') {
                        content.push({text: part.text ?? '', type: 'text'})
                    } else if (part?.type === 'file' && typeof part.url === 'string' && part.url.length > 0) {
                        mimeType = typeof part.mimeType === 'string' && part.mimeType.length > 0 ? part.mimeType : null;
                        lower    = mimeType ? mimeType.toLowerCase() : '';

                        if (lower.startsWith('image/'))      modality = 'image';
                        else if (lower.startsWith('audio/')) modality = 'audio';
                        else if (lower.startsWith('video/')) modality = 'video';
                        else                                 modality = 'document';

                        source = {type: 'url', value: part.url};
                        if (mimeType) source.mimeType = mimeType;

                        entry = {source, type: modality};
                        if (part.name != null && part.name !== '') entry.metadata = {name: part.name};
                        content.push(entry)
                    }
                }
            } else {
                content = joinedText
            }

            return [{content, id: record.id, role: 'user'}]
        }

        if (record.role === 'assistant') {
            if (!joinedText && toolParts.length === 0) return [];

            msg = {content: joinedText, id: record.id, role: 'assistant'};

            if (toolParts.length > 0) {
                msg.toolCalls = toolParts.map(tc => ({
                    function: {arguments: tc.args ?? '', name: tc.name ?? ''},
                    id      : tc.id,
                    type    : 'function'
                }))
            }

            result.push(msg);

            for (const tc of toolParts) {
                if (tc.status === 'done' || tc.status === 'failed' || tc.status === 'stopped') {
                    text = tc.status === 'stopped' && tc.result == null
                        ? 'Tool call stopped'
                        : (tc.status === 'failed' && tc.result == null
                            ? 'Tool call failed'
                            : (typeof tc.result === 'string' ? tc.result : JSON.stringify(tc.result ?? null)));

                    entry = {
                        content   : text,
                        id        : `${tc.id}-result`,
                        role      : 'tool',
                        toolCallId: tc.id
                    };
                    if (tc.status === 'failed' || tc.status === 'stopped') entry.error = entry.content;
                    result.push(entry)
                }
            }

            return result
        }

        return [{content: joinedText, id: record.id, role: record.role}]
    }

    /**
     * @summary Creates the owned {@link Neo.chat.EventReducer} instance bound to `store`.
     * @param {Neo.chat.store.Messages} store Target message store
     * @returns {Neo.chat.EventReducer} Newly created reducer instance
     * @protected
     */
    createReducer(store) {
        return Neo.create(EventReducer, {store})
    }

    /**
     * @summary Stops any active run and destroys only the reducer, store, and agent owned by this session.
     * @returns {void}
     */
    destroy() {
        let me = this;

        me.stop();

        if (me.#reducer) {
            me.#reducer.un('stateChange', me.onReducerStateChange, me);
            me.#reducer.destroy();
            me.#reducer = null
        }

        me.#ownedStore?.destroy();
        me.#ownedStore = null;
        me.#ownedAgent?.destroy();
        me.#ownedAgent = null;

        super.destroy()
    }

    /**
     * @summary Locates a typed part (`'interrupt'` or `'toolCall'`) by ID, checking the active chain before the full store.
     * @param {String} type Part type to match
     * @param {String} id   Part identifier
     * @returns {{index: Number, part: Object, record: Neo.chat.model.Message}|null} Match descriptor or `null`
     * @protected
     */
    findPart(type, id) {
        let me      = this,
            seenIds = new Set(),
            i, index, len, rec;

        for (rec of me.getMessageChain()) {
            seenIds.add(rec.id);
            index = rec.parts?.findIndex(part => part?.type === type && part.id === id) ?? -1;
            if (index !== -1) return {index, part: rec.parts[index], record: rec}
        }

        for (i = 0, len = me.store.count; i < len; i++) {
            rec = me.store.getAt(i);
            if (!rec || seenIds.has(rec.id)) continue;
            index = rec.parts?.findIndex(part => part?.type === type && part.id === id) ?? -1;
            if (index !== -1) return {index, part: rec.parts[index], record: rec}
        }

        return null
    }

    /**
     * @summary Resolves the user message record from which {@link #retry} should rerun for `record`.
     * @param {Neo.chat.model.Message} record Target message passed to {@link #retry}
     * @returns {Neo.chat.model.Message|null} User anchor record, or `null` when none exists
     * @protected
     */
    findUserAnchor(record) {
        let {store} = this,
            seen    = new Set(),
            current = record;

        while (current && !seen.has(current.id)) {
            if (current.role === 'user') return current;
            seen.add(current.id);
            current = current.parentId ? store.get(current.parentId) : null
        }

        return null
    }

    /**
     * @summary Finalizes a settled run, transitioning status to `'waiting'`, `'failed'`, or `'idle'` and emitting app `toolCall` events.
     * @param {Object} run Active run descriptor
     * @returns {void}
     * @protected
     */
    finishRun(run) {
        let me = this,
            current, pending;

        if (!run.sawRunFinished && !run.hadRunError) {
            me.applyRunEvents([{runId: run.runId, type: 'RUN_FINISHED'}], run)
        }

        me.#activeRun = null;
        if (me.#reducer) me.#reducer.preservedMessageIds = null;

        if (run.hadRunError) {
            me.recordFailedResume(run);
            me.setStatus('failed');
            return
        }

        me.#failedResume = null;
        pending          = me.collectPendingState();

        if (pending.openInterrupts.length > 0 || pending.waitingToolCalls.length > 0) {
            me.setStatus('waiting');

            for (const item of pending.waitingToolCalls) {
                if (me.isDestroyed) break;

                current = item.record.parts?.[item.index];
                if (current?.id !== item.part.id) current = me.findPart('toolCall', item.part.id)?.part;
                if (current?.type !== 'toolCall' || current.status !== 'waiting') continue;

                /**
                 * Fires for each waiting tool call left to the application when a run finishes.
                 * @event toolCall
                 * @param {Object} data            Tool call payload
                 * @param {String} data.args       Raw JSON argument string
                 * @param {String} data.name       Tool name
                 * @param {*}      data.parsedArgs Parsed JSON arguments, or `null`
                 * @param {String} data.toolCallId Tool call identifier
                 */
                me.fire('toolCall', {
                    args      : current.args,
                    name      : current.name,
                    parsedArgs: current.parsedArgs,
                    toolCallId: current.id
                })
            }

            return
        }

        me.setStatus('idle')
    }

    /**
     * @summary Returns the current active branch tip message ID, falling back to the last store record when unset.
     * @returns {String|null} Active tip message ID or `null` when the store is empty
     * @protected
     */
    getActiveTipId() {
        let me      = this,
            {store} = me;

        if (me.#activeTipId && store?.get(me.#activeTipId)) return me.#activeTipId;
        return store?.count > 0 ? store.getAt(store.count - 1).id : null
    }

    /**
     * @summary Walks `parentId` pointers from `tipId` back to the root and returns the active chain in chronological order.
     * @param {String|null} [tipId=this.getActiveTipId()] Branch tip message ID
     * @returns {Neo.chat.model.Message[]} Ordered message records along the active branch
     */
    getMessageChain(tipId=this.getActiveTipId()) {
        let {store} = this,
            chain   = [],
            seen    = new Set(),
            current = tipId && store ? store.get(tipId) : null;

        while (current && !seen.has(current.id)) {
            seen.add(current.id);
            chain.push(current);
            current = current.parentId ? store.get(current.parentId) : null
        }

        chain.reverse();
        return chain
    }

    /**
     * @summary Resolves the anchor message identifier that {@link #retry} would rerun from for `messageId`.
     * @param {String} messageId Identifier of a user or assistant message in {@link #store}
     * @returns {String|null} Anchor message identifier, or `null` when none exists
     * @protected
     */
    getRetryAnchorId(messageId) {
        let me           = this,
            failedResume = me.#failedResume;

        if (failedResume?.failedMessageIds.has(messageId) && failedResume.anchorMessageId && me.store?.get(failedResume.anchorMessageId)) {
            return failedResume.anchorMessageId
        }

        let target = me.store?.get(messageId);

        return target ? me.findUserAnchor(target)?.id ?? null : null
    }

    /**
     * @summary Records an unexpected agent error in `metadata.error` on an assistant message and transitions status to `'failed'`.
     * @param {*}      error Thrown or rejected error from `agent.run()`
     * @param {Object} run   Active run descriptor
     * @returns {void}
     * @protected
     */
    handleRunError(error, run) {
        let me = this;

        me.applyRunEvents([{code: error?.code ?? null, message: error?.message || String(error ?? 'Run failed'), type: 'RUN_ERROR'}], run);
        me.#activeRun = null;
        if (me.#reducer) me.#reducer.preservedMessageIds = null;
        me.recordFailedResume(run);
        me.setStatus('failed')
    }

    /**
     * @summary Returns true when an unresolved interrupt or waiting app tool call currently blocks new turns.
     * @returns {Boolean} True while waiting on user or app resolution
     * @protected
     */
    hasPendingWait() {
        let pending = this.collectPendingState();
        return pending.openInterrupts.length > 0 || pending.waitingToolCalls.length > 0
    }

    /**
     * @summary Returns true when a stopped or failed `toolCall` part never finished streaming valid arguments.
     * @param {Object} part Tool call part object
     * @returns {Boolean} True when the call should be omitted from subsequent AG-UI inputs
     * @protected
     */
    isIncompleteToolCall(part) {
        if (part.status === 'stopped') {
            if (part.metadata?.incompleteArgs !== undefined) return Boolean(part.metadata.incompleteArgs);
            if (part.parsedArgs !== null && part.parsedArgs !== undefined) return false;

            if (typeof part.args === 'string' && part.args.trim() !== '') {
                try {JSON.parse(part.args)} catch {return true}
            }

            return false
        }

        if (part.status === 'failed' && part.result == null && part.parsedArgs == null) {
            return typeof part.args === 'string' && part.args.trim() !== ''
        }

        return false
    }

    /**
     * @summary Links newly added messages from a reducer batch onto the active branch via `parentId` and advances the tip.
     * @param {Object}           data               Batch linking payload
     * @param {Set<String>|null} [data.beforeIds]   Message IDs present before a `MESSAGES_SNAPSHOT` batch, or `null`
     * @param {Object[]}         data.events        AG-UI events applied in the batch
     * @param {Number}           [data.prevCount=0] Store record count prior to applying an append-only batch
     * @param {Object}           data.run           Active run descriptor
     * @returns {void}
     * @protected
     */
    linkBatchMessages({beforeIds=null, events, prevCount=0, run}) {
        let me      = this,
            {store} = me,
            i, id, len, prevId, rec, snapshotEvent, visited;

        if (beforeIds) {
            visited = new Set();

            for (const event of events) {
                if (event?.type === 'MESSAGES_SNAPSHOT' && Array.isArray(event.messages)) snapshotEvent = event
            }

            if (snapshotEvent) {
                prevId = null;

                for (const entry of snapshotEvent.messages) {
                    if (!entry || entry.role === 'tool' || entry.role === 'reasoning' || !entry.id) continue;
                    rec = store.get(entry.id);
                    if (!rec) continue;
                    if (!beforeIds.has(rec.id) && rec.parentId === null) {
                        let parentId = prevId ?? (rec.role !== 'user' ? run.tipRecord?.id ?? null : null);
                        if (parentId !== null && parentId !== rec.id) rec.set({parentId})
                    }
                    prevId          = rec.id;
                    run.tipRecord   = rec;
                    me.#activeTipId = rec.id;
                    visited.add(rec.id);
                    run.touchedRecords.add(rec)
                }
            }

            for (i = 0, len = store.count; i < len; i++) {
                rec = store.getAt(i);
                if (!rec || beforeIds.has(rec.id) || visited.has(rec.id)) continue;
                if (rec.parentId === null && run.tipRecord && run.tipRecord.id !== rec.id) rec.set({parentId: run.tipRecord.id});
                run.tipRecord   = rec;
                me.#activeTipId = rec.id;
                run.touchedRecords.add(rec)
            }

            return
        }

        for (i = prevCount, len = store.count; i < len; i++) {
            rec = store.getAt(i);
            if (!rec) continue;
            if (rec.parentId === null && run.tipRecord && run.tipRecord.id !== rec.id) rec.set({parentId: run.tipRecord.id});
            run.tipRecord   = rec;
            me.#activeTipId = rec.id;
            run.touchedRecords.add(rec)
        }

        for (const event of events) {
            if (!event || typeof event !== 'object') continue;
            id  = event.messageId ?? event.parentMessageId;
            rec = id ? store.get(id) : null;
            if (rec) run.touchedRecords.add(rec)
        }

        if (run.tipRecord) me.#activeTipId = run.tipRecord.id
    }

    /**
     * @summary Forwards {@link Neo.chat.EventReducer#event:stateChange} events from the owned reducer.
     * @param {Object} data Reducer stateChange event payload
     * @returns {void}
     * @protected
     */
    onReducerStateChange(data) {
        /**
         * Forwarded on AG-UI `STATE_SNAPSHOT` and `STATE_DELTA` events without modifying store records.
         * @event stateChange
         * @param {Object} data       Event payload
         * @param {Object} data.event The raw AG-UI `STATE_SNAPSHOT` or `STATE_DELTA` event
         */
        this.fire('stateChange', data)
    }

    /**
     * @summary Retains the anchor message and AG-UI `resume` list of a failed resumed run so {@link #retry} can replay it safely.
     * @param {Object} run Failed run descriptor
     * @returns {void}
     * @protected
     */
    recordFailedResume(run) {
        let me = this,
            ids;

        if (run.resume?.length > 0) {
            ids = new Set(me.#failedResume?.anchorMessageId === run.anchorMessageId ? me.#failedResume.failedMessageIds : []);
            if (run.anchorMessageId) ids.add(run.anchorMessageId);
            for (const rec of run.touchedRecords) {
                if (!run.existingMessageIds.has(rec.id)) ids.add(rec.id)
            }

            if (run.tipRecord && !run.existingMessageIds.has(run.tipRecord.id)) {
                ids.add(run.tipRecord.id)
            }
            me.#failedResume = {anchorMessageId: run.anchorMessageId, failedMessageIds: ids, resume: run.resume}
        } else {
            me.#failedResume = null
        }
    }

    /**
     * @summary Resolves or cancels an interrupt and resumes the agent once all interrupts and app calls have settled.
     * @param {String} interruptId                 Interrupt part identifier
     * @param {Object} [options={}]                Resolution details
     * @param {*}      [options.payload]           Optional resolution payload forwarded in `input.resume` (omitted when cancelled)
     * @param {String} [options.status='resolved'] Resolution status (`'resolved'` or `'cancelled'`; only `'cancelled'` is accepted after expiry)
     * @returns {Promise<{reason?: String, success: Boolean}>} Acceptance outcome or refusal reason
     */
    async resolveInterrupt(interruptId, {payload, status='resolved'}={}) {
        let me = this,
            expiresMs, found;

        if (me.#activeRun) return {reason: 'running', success: false};
        if (status !== 'resolved' && status !== 'cancelled') return {reason: 'unknown', success: false};

        found = me.findPart('interrupt', interruptId);
        if (!found) return {reason: 'unknown', success: false};
        if (found.part.resolution != null) return {reason: 'answered', success: false};

        if (found.part.expiresAt != null) {
            expiresMs = Date.parse(found.part.expiresAt);
            if (!Number.isNaN(expiresMs) && Date.now() > expiresMs && status !== 'cancelled') {
                return {reason: 'expired', success: false}
            }
        }

        return me.applyAnswer(found, {
            ...found.part,
            resolution: {
                ...(status !== 'cancelled' && payload !== undefined ? {payload} : {}),
                resolvedAt: new Date().toISOString(),
                status
            }
        })
    }

    /**
     * @summary Reruns from a user message (or replays a failed resumed run from its same anchor with the same `resume`), keeping earlier tries as siblings.
     * @param {String} messageId Identifier of a user or assistant message in {@link #store}
     * @returns {Promise<{reason?: String, success: Boolean}>} Acceptance outcome or refusal reason
     */
    async retry(messageId) {
        let me = this,
            anchor, failedResume, target;

        if (me.#activeRun) return {reason: 'running', success: false};
        if (me.hasPendingWait()) return {reason: 'interrupted', success: false};

        failedResume = me.#failedResume;

        if (failedResume?.failedMessageIds.has(messageId)) {
            if (failedResume.anchorMessageId && me.store?.get(failedResume.anchorMessageId)) {
                me.#activeTipId = failedResume.anchorMessageId;
                return me.startRun({anchorMessageId: failedResume.anchorMessageId, resume: failedResume.resume})
            }
        }

        target = me.store?.get(messageId);
        anchor = target ? me.findUserAnchor(target) : null;
        if (!anchor) return {reason: 'unknown', success: false};

        me.#activeTipId = anchor.id;
        return me.startRun({anchorMessageId: anchor.id})
    }

    /**
     * @summary Appends a user message (with optional file attachments and explicit branch parent) to {@link #store} and starts a new agent run.
     * @param {String}        text               User message text
     * @param {Object}        [options={}]       Additional user turn options
     * @param {Object[]}      [options.files=[]] Optional file attachment descriptors (`{name, mimeType, size, url}`)
     * @param {String|null}   [options.parentId] Explicit parent message id to branch or continue from; defaults to the session's active tip
     * @returns {Promise<{reason?: String, success: Boolean}>} Acceptance outcome or refusal reason
     */
    async send(text, {files=[], parentId}={}) {
        let me               = this,
            fileList         = Array.isArray(files) ? files : [],
            resolvedParentId = parentId !== undefined ? parentId : me.getActiveTipId(),
            parts            = [],
            file, i, id;

        if (me.#activeRun) return {reason: 'running', success: false};
        if (me.hasPendingWait()) return {reason: 'interrupted', success: false};

        id = generateUUID();
        if (typeof text === 'string' && (text.length > 0 || fileList.length === 0)) {
            parts.push({id: `${id}-text`, text, type: 'text'})
        }

        for (i = 0; i < fileList.length; i++) {
            file = fileList[i];

            if (file && typeof file === 'object') {
                parts.push({
                    id      : file.id ?? `${id}-file-${i}`,
                    mimeType: file.mimeType ?? null,
                    name    : file.name ?? file.filename ?? null,
                    size    : file.size ?? null,
                    type    : 'file',
                    url     : file.url ?? null
                })
            }
        }

        me.store.add({
            createdAt: new Date().toISOString(),
            id,
            metadata : {},
            parentId : resolvedParentId,
            parts,
            role     : 'user',
            status   : 'complete'
        });

        me.#failedResume = null;
        me.#activeTipId  = id;
        return me.startRun({anchorMessageId: id})
    }

    /**
     * @summary Updates the guarded reactive {@link #status_} config internally.
     * @param {String} value Next valid status value
     * @returns {void}
     * @protected
     */
    setStatus(value) {
        let me = this;

        if (me.isDestroyed) return;
        me.#allowStatusWrite = true;
        try {me.status = value} finally {me.#allowStatusWrite = false}
    }

    /**
     * @summary Starts an AG-UI agent run from `anchorMessageId`, guarding concurrency, snapshots, cancellation, and errors.
     * @param {Object}        options                 Run start parameters
     * @param {String|null}   options.anchorMessageId Branch tip message ID to run from
     * @param {Object[]|null} [options.resume=null]   Optional interrupt resume list
     * @returns {Promise<{success: Boolean}>} Resolves once the run settles or is stopped
     * @protected
     */
    async startRun({anchorMessageId, resume=null}) {
        let me              = this,
            abortController = new AbortController(),
            runId           = generateUUID(),
            token           = ++me.#runToken,
            activeIds       = new Set(me.getMessageChain(anchorMessageId).map(rec => rec.id)),
            offBranchIds    = new Set(),
            resumeList      = Array.isArray(resume) && resume.length > 0 ? resume : null,
            i, input, len, onEvents, rec, resolveStop, run, runPromise, stopPromise;

        if (activeIds.size < me.store.count) {
            for (i = 0, len = me.store.count; i < len; i++) {
                rec = me.store.getAt(i);
                if (rec && !activeIds.has(rec.id)) offBranchIds.add(rec.id)
            }
        }

        if (me.#reducer) me.#reducer.preservedMessageIds = offBranchIds.size > 0 ? offBranchIds : null;

        stopPromise = new Promise(resolve => {resolveStop = resolve});
        run         = {
            abortController,
            anchorMessageId,
            existingMessageIds: new Set([...activeIds, ...offBranchIds]),
            hadRunError       : false,
            resolveStop,
            resume            : resumeList,
            runId,
            sawRunFinished    : false,
            tipRecord         : anchorMessageId ? me.store.get(anchorMessageId) : null,
            token,
            touchedRecords    : new Set()
        };

        me.#activeRun = run;
        me.setStatus('running');

        onEvents = events => {
            if (me.isDestroyed || me.#activeRun?.token !== token) return;
            me.applyRunEvents(events, run)
        };

        try {
            if (!me.agent || !Neo.isFunction(me.agent.run)) {
                throw new Error('Neo.chat.Session: agent with a run() method is required')
            }

            input      = me.buildRunInput({anchorMessageId, resume: resumeList, runId});
            runPromise = Promise.resolve(me.agent.run(input, {onEvents, signal: abortController.signal}));
            runPromise.catch(() => {});

            await Promise.race([runPromise, stopPromise]);
            if (me.isDestroyed || me.#activeRun?.token !== token) return {success: true};

            me.finishRun(run);
            return {success: true}
        } catch (error) {
            if (me.isDestroyed || me.#activeRun?.token !== token) return {success: true};
            me.handleRunError(error, run);
            return {success: true}
        }
    }

    /**
     * @summary Aborts the active run, invalidates late events, and marks open messages and tool calls as `'stopped'`.
     * @returns {void}
     */
    stop() {
        let me      = this,
            run     = me.#activeRun,
            endedAt = new Date().toISOString(),
            {store} = me,
            candidates, i, len, metadata, part, parts, partsChanged, patch, rec;

        if (!run) return;

        me.#activeRun = null;
        run.abortController.abort();

        if (store) {
            candidates = new Set(run.touchedRecords);

            for (i = 0, len = store.count; i < len; i++) {
                rec = store.getAt(i);
                if (rec?.status === 'streaming') candidates.add(rec)
            }

            for (rec of candidates) {
                patch        = {};
                parts        = Array.isArray(rec.parts) ? rec.parts : [];
                partsChanged = false;

                if (rec.status === 'streaming') patch.status = 'stopped';

                for (i = 0; i < parts.length; i++) {
                    part = parts[i];

                    if (
                        part?.type === 'toolCall' &&
                        (part.status === 'streaming' || part.status === 'running' || part.status === 'waiting')
                    ) {
                        if (!partsChanged) {parts = parts.slice(); partsChanged = true}

                        if (part.status === 'streaming') {
                            metadata = {...part.metadata, incompleteArgs: true}
                        } else if (part.parsedArgs === null && typeof part.args === 'string' && part.args.trim() !== '') {
                            metadata = {...part.metadata, incompleteArgs: false}
                        } else {
                            metadata = part.metadata
                        }

                        parts[i] = {...part, endedAt: part.endedAt ?? endedAt, metadata, status: 'stopped'}
                    } else if (part?.type === 'reasoning' && part.endedAt === null) {
                        if (!partsChanged) {parts = parts.slice(); partsChanged = true}
                        parts[i] = {...part, endedAt}
                    }
                }

                if (partsChanged) patch.parts = parts;
                if (Object.keys(patch).length > 0) rec.set(patch)
            }
        }

        if (me.#reducer) {
            me.#reducer.preservedMessageIds = null;
            me.#reducer.resetRun()
        }

        me.setStatus('idle');
        run.resolveStop()
    }
}

export default Neo.setupClass(Session);
