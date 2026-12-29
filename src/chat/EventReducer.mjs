import Base           from '../core/Base.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

/**
 * @summary Reduces batches of AG-UI protocol events into coalesced {@link Neo.chat.store.Messages} record updates.
 *
 * `EventReducer` maps each AG-UI event type through its shallow-merged {@link #handlers} table to a `@protected`
 * handler method, accumulating mutations in per-batch drafts so every touched message commits once at the end of
 * {@link #apply}. Part updates copy only the `parts` array and the modified part object(s), preserving `===` identity
 * for every untouched part. Replaying a run event-by-event, in chunks, or all at once produces identical records.
 *
 * @class Neo.chat.EventReducer
 * @extends Neo.core.Base
 * @mixes Neo.core.Observable
 */
class EventReducer extends Base {
    /**
     * True automatically applies the core.Observable mixin
     * @member {Boolean} observable=true
     * @static
     */
    static observable = true

    static config = {
        /**
         * @member {String} className='Neo.chat.EventReducer'
         * @protected
         */
        className: 'Neo.chat.EventReducer',
        /**
         * @member {String} ntype='chat-event-reducer'
         * @protected
         */
        ntype: 'chat-event-reducer',
        /**
         * Maps each AG-UI event `type` to a `@protected` handler method name on this class.
         * Uses shallow merge so subclasses and instances can add or override entries declaratively.
         * @member {Object} handlers
         */
        handlers: {
            [isDescriptor]: true,
            merge         : 'shallow',
            value         : {
                ACTIVITY_DELTA           : 'onActivityDelta',
                ACTIVITY_SNAPSHOT        : 'onActivitySnapshot',
                CUSTOM                   : 'onCustom',
                MESSAGES_SNAPSHOT        : 'onMessagesSnapshot',
                REASONING_END            : 'onReasoningEnd',
                REASONING_MESSAGE_CHUNK  : 'onReasoningMessageChunk',
                REASONING_MESSAGE_CONTENT: 'onReasoningMessageContent',
                REASONING_MESSAGE_END    : 'onReasoningMessageEnd',
                REASONING_MESSAGE_START  : 'onReasoningMessageStart',
                REASONING_START          : 'onReasoningStart',
                RUN_ERROR                : 'onRunError',
                RUN_FINISHED             : 'onRunFinished',
                RUN_STARTED              : 'onRunStarted',
                STATE_DELTA              : 'onStateDelta',
                STATE_SNAPSHOT           : 'onStateSnapshot',
                TEXT_MESSAGE_CHUNK       : 'onTextMessageChunk',
                TEXT_MESSAGE_CONTENT     : 'onTextMessageContent',
                TEXT_MESSAGE_END         : 'onTextMessageEnd',
                TEXT_MESSAGE_START       : 'onTextMessageStart',
                TOOL_CALL_ARGS           : 'onToolCallArgs',
                TOOL_CALL_CHUNK          : 'onToolCallChunk',
                TOOL_CALL_END            : 'onToolCallEnd',
                TOOL_CALL_RESULT         : 'onToolCallResult',
                TOOL_CALL_START          : 'onToolCallStart'
            }
        },
        /**
         * Target message store updated by {@link #apply}. Required before applying events.
         * @member {Neo.chat.store.Messages|null} store=null
         */
        store: null
    }

    /**
     * Transient run-scoped coordination state kept across batches until `RUN_FINISHED` or `RUN_ERROR`.
     * @member {Object|null} #activeRun=null
     * @private
     */
    #activeRun = null
    /**
     * Monotonic counter for deterministic synthetic message, reasoning, toolCall, and interrupt IDs.
     * @member {Number} #syntheticIdCounter=0
     * @private
     */
    #syntheticIdCounter = 0
    /**
     * Maps `toolCallId` to its owning message ID for O(1) lookup across batches.
     * @member {Map<String, String>} #toolCallMessageMap=new Map()
     * @private
     */
    #toolCallMessageMap = new Map()
    /**
     * Tracks unknown AG-UI event types already reported via `console.warn` so each type warns once.
     * @member {Set<String>} #warnedUnknownTypes=new Set()
     * @private
     */
    #warnedUnknownTypes = new Set()

    /**
     * @summary Renames an existing reasoning-carrier message draft or record to the incoming assistant `messageId`.
     * @param {Object} data       Adoption payload
     * @param {Object} data.ctx   Active batch context
     * @param {String} data.newId Target assistant message ID
     * @param {String} data.oldId Current carrier message ID
     * @returns {Object|null} The adopted draft, or `null` if `oldId` was not found
     * @protected
     */
    adoptMessageId({ctx, newId, oldId}) {
        let me    = this,
            draft = me.getDraft(oldId, ctx),
            run   = me.#activeRun,
            addedIndex;

        if (!draft) return null;

        ctx.drafts.delete(oldId);
        draft.id = newId;
        ctx.drafts.set(newId, draft);

        if (draft.isNew) {
            addedIndex = ctx.addedOrder.indexOf(oldId);
            if (addedIndex !== -1) ctx.addedOrder[addedIndex] = newId
        } else if (!ctx.rekeyed.has(draft)) {
            ctx.rekeyed.set(draft, {oldKey: oldId, record: draft.record})
        }

        if (run) {
            if (run.openMessageIds.delete(oldId)) run.openMessageIds.add(newId);
            if (run.lastAssistantMessageId    === oldId) run.lastAssistantMessageId    = newId;
            if (run.activeReasoningMessageId  === oldId) run.activeReasoningMessageId  = newId;
            if (run.reasoningCarrierMessageId === oldId) run.reasoningCarrierMessageId = null
        }

        for (const [toolCallId, ownerId] of me.#toolCallMessageMap.entries()) {
            if (ownerId === oldId) me.#toolCallMessageMap.set(toolCallId, newId)
        }

        return draft
    }

    /**
     * @summary Applies an array of AG-UI events in order and commits each touched store record once.
     * @param {Object[]} events Ordered AG-UI protocol events for this batch
     * @returns {void}
     */
    apply(events) {
        let me = this,
            ctx, handlerName, handlers, type;

        if (!me.store) {
            throw new Error('Neo.chat.EventReducer: store config is required before calling apply()')
        }

        if (!Array.isArray(events) || events.length === 0) return;

        ctx      = {addedOrder: [], drafts: new Map(), rekeyed: new Map()};
        handlers = me.handlers || {};

        for (const event of events) {
            if (!event || typeof event !== 'object') continue;

            type        = event.type;
            handlerName = handlers[type];

            if (handlerName && Neo.isFunction(me[handlerName])) {
                me[handlerName](event, ctx)
            } else if (!Object.hasOwn(handlers, type) && !me.#warnedUnknownTypes.has(type)) {
                me.#warnedUnknownTypes.add(type);
                console.warn(`Neo.chat.EventReducer: ignoring unknown AG-UI event type "${type}"`)
            }
        }

        me.commitBatch(ctx)
    }

    /**
     * @summary Ensures a draft's `parts` array is shallow-copied once per batch before mutating it.
     * @param {Object} draft Active message draft
     * @returns {Object[]} The mutable per-batch `parts` array
     * @protected
     */
    cloneDraftParts(draft) {
        if (!draft.partsCloned) {
            draft.parts       = draft.parts.slice();
            draft.partsCloned = true
        }

        draft.dirtyFields.add('parts');
        return draft.parts
    }

    /**
     * @summary Shallow-clones a single part object at `index` once per batch, preserving `===` identity on sibling parts.
     * @param {Object} draft Active message draft
     * @param {Number} index Index of the part inside `draft.parts`
     * @returns {Object} The mutable part object owned by this batch
     * @protected
     */
    clonePartAt(draft, index) {
        let parts = this.cloneDraftParts(draft),
            part  = parts[index];

        if (!draft.clonedParts.has(part)) {
            part         = {...part};
            parts[index] = part;
            draft.clonedParts.add(part)
        }

        return part
    }

    /**
     * @summary Commits all newly created and modified drafts in `ctx` to {@link #store} in a single write per record.
     * @param {Object} ctx Active batch context
     * @returns {void}
     * @protected
     */
    commitBatch(ctx) {
        let me       = this,
            {store}  = me,
            newItems = [],
            draft, patch, record, rekey;

        for (const messageId of ctx.addedOrder) {
            draft = ctx.drafts.get(messageId);

            if (draft?.isNew) {
                newItems.push({
                    createdAt: draft.createdAt,
                    id       : draft.id,
                    metadata : draft.metadata,
                    parentId : draft.parentId,
                    parts    : draft.parts,
                    role     : draft.role,
                    status   : draft.status
                })
            }
        }

        if (newItems.length > 0) store.add(newItems);

        for (const item of ctx.drafts.values()) {
            if (item.isNew) continue;

            record = item.record;
            rekey  = ctx.rekeyed.get(item);

            if (rekey && record.id !== item.id) store.updateKey(record, item.id);

            if (item.dirtyFields.size > 0) {
                patch = {};
                for (const field of item.dirtyFields) patch[field] = item[field];
                record.set(patch)
            }
        }

        ctx.addedOrder.length = 0;
        ctx.drafts.clear();
        ctx.rekeyed.clear()
    }

    /**
     * @summary Normalizes an interrupt payload object into the canonical `interrupt` part schema.
     * @param {Object} item         Raw interrupt payload
     * @param {String} [fallbackId] Fallback part ID when `item.id` is absent
     * @returns {Object} Canonical interrupt part
     * @protected
     */
    createInterruptPart(item, fallbackId) {
        let me = this;

        return {
            expiresAt     : me.formatTimestamp(item.expiresAt ?? null),
            id            : item.id ?? fallbackId ?? me.nextId('interrupt'),
            message       : item.message ?? null,
            metadata      : Neo.isObject(item.metadata) ? {...item.metadata} : null,
            reason        : item.reason ?? null,
            resolution    : item.resolution ?? null,
            responseSchema: item.responseSchema ?? null,
            toolCallId    : item.toolCallId ?? null,
            type          : 'interrupt'
        }
    }

    /**
     * @summary Creates a fresh transient run-coordination record.
     * @param {String|null} runId         Optional AG-UI run identifier
     * @param {Boolean}     hasRunStarted True when created by an explicit `RUN_STARTED` event
     * @returns {Object} Run state object
     * @protected
     */
    createRunState(runId, hasRunStarted) {
        return {
            activeReasoningMessageId : null,
            activeReasoningPartId    : null,
            hasRunStarted,
            lastAssistantMessageId   : null,
            openMessageIds           : new Set(),
            pendingReasoningStartedAt: null,
            reasoningCarrierMessageId: null,
            runId                    : runId ?? null
        }
    }

    /**
     * @summary Returns the active run state, lazily initializing one when events arrive without `RUN_STARTED`.
     * @param {Object} [event] Optional AG-UI event that may carry `runId`
     * @returns {Object} Active run coordination object
     * @protected
     */
    ensureActiveRun(event) {
        return this.#activeRun ??= this.createRunState(event?.runId ?? null, false)
    }

    /**
     * @summary Retrieves an existing draft or opens a new message draft in `ctx`.
     * @param {Object} data            Draft resolution payload
     * @param {Object} data.ctx        Active batch context
     * @param {Object} [data.defaults] Default field values used when opening a new message
     * @param {String} data.messageId  Target message ID
     * @returns {Object} Existing or newly opened message draft
     * @protected
     */
    ensureMessageDraft({ctx, defaults={}, messageId}) {
        let draft = this.getDraft(messageId, ctx);

        if (draft) return draft;

        draft = {
            clonedParts   : new Set(),
            createdAt     : defaults.createdAt ?? null,
            dirtyFields   : new Set(),
            id            : messageId,
            isNew         : true,
            metadata      : defaults.metadata ? {...defaults.metadata} : {},
            metadataCloned: true,
            parentId      : defaults.parentId ?? null,
            parts         : [],
            partsCloned   : true,
            record        : null,
            role          : defaults.role || 'assistant',
            status        : defaults.status || 'streaming'
        };

        ctx.drafts.set(messageId, draft);
        ctx.addedOrder.push(messageId);
        return draft
    }

    /**
     * @summary Resolves or opens the target assistant message and reasoning part for a reasoning event.
     * @param {Object} event AG-UI reasoning event
     * @param {Object} ctx   Active batch context
     * @returns {{draft: Object, index: Number, part: Object}} Target draft, part index, and mutable part
     * @protected
     */
    ensureReasoningPart(event, ctx) {
        let me        = this,
            run       = me.ensureActiveRun(event),
            partId    = event.messageId ?? event.reasoningId ?? run.activeReasoningPartId ?? me.nextId('reasoning'),
            startedAt = run.pendingReasoningStartedAt ?? me.formatTimestamp(event.timestamp),
            draft, index, part;

        if (event.messageId && me.hasMessage(event.messageId, ctx)) {
            draft = me.getDraft(event.messageId, ctx)
        } else if (run.reasoningCarrierMessageId && me.hasMessage(run.reasoningCarrierMessageId, ctx)) {
            draft = me.getDraft(run.reasoningCarrierMessageId, ctx)
        } else {
            draft = me.ensureMessageDraft({
                ctx,
                defaults : {
                    createdAt: startedAt,
                    parentId : event.parentMessageId ?? event.parentId ?? null,
                    role     : 'assistant',
                    status   : 'streaming'
                },
                messageId: event.messageId ?? me.nextId('msg')
            });
            run.reasoningCarrierMessageId = draft.id
        }

        run.openMessageIds.add(draft.id);
        if (draft.role === 'assistant') run.lastAssistantMessageId = draft.id;

        run.activeReasoningMessageId  = draft.id;
        run.activeReasoningPartId     = partId;
        run.pendingReasoningStartedAt = null;

        index = draft.parts.findIndex(item => item.type === 'reasoning' && item.id === partId);

        if (index === -1) {
            part  = {endedAt: null, id: partId, startedAt, text: '', type: 'reasoning'};
            index = me.insertReasoningPart(draft, part)
        } else {
            part = me.clonePartAt(draft, index);
            if (part.startedAt === null && startedAt !== null) part.startedAt = startedAt
        }

        return {draft, index, part}
    }

    /**
     * @summary Resolves, adopts, or opens the target message draft for a text message event.
     * @param {Object} event AG-UI text message event
     * @param {Object} ctx   Active batch context
     * @returns {Object} Target message draft
     * @protected
     */
    ensureTextDraft(event, ctx) {
        let me   = this,
            run  = me.ensureActiveRun(event),
            role = event.role || 'assistant',
            draft, messageId;

        if (event.messageId) {
            messageId = event.messageId;

            if (role === 'assistant' && run.reasoningCarrierMessageId) {
                if (run.reasoningCarrierMessageId === messageId) {
                    run.reasoningCarrierMessageId = null
                } else if (!me.hasMessage(messageId, ctx)) {
                    me.adoptMessageId({ctx, newId: messageId, oldId: run.reasoningCarrierMessageId})
                }
            }
        } else if (run.reasoningCarrierMessageId) {
            messageId                     = run.reasoningCarrierMessageId;
            run.reasoningCarrierMessageId = null
        } else {
            messageId = run.lastAssistantMessageId ?? me.nextId('msg')
        }

        draft = me.ensureMessageDraft({
            ctx,
            defaults: {
                createdAt: me.formatTimestamp(event.timestamp),
                parentId : event.parentMessageId ?? event.parentId ?? null,
                role,
                status   : 'streaming'
            },
            messageId
        });

        run.openMessageIds.add(draft.id);
        if (draft.role === 'assistant') run.lastAssistantMessageId = draft.id;

        return draft
    }

    /**
     * @summary Resolves or opens the target assistant message and `toolCall` part for a tool call event.
     * @param {Object} event AG-UI tool call event
     * @param {Object} ctx   Active batch context
     * @returns {{draft: Object, index: Number, part: Object}} Target draft, part index, and mutable part
     * @protected
     */
    ensureToolCallPart(event, ctx) {
        let me         = this,
            run        = me.ensureActiveRun(event),
            toolCallId = event.toolCallId ?? me.nextId('tool'),
            existing   = me.findToolCall(toolCallId, ctx),
            draft, index, messageId, part;

        if (existing) {
            return {draft: existing.draft, index: existing.index, part: me.clonePartAt(existing.draft, existing.index)}
        }

        if (event.parentMessageId) {
            if (run.reasoningCarrierMessageId && run.reasoningCarrierMessageId !== event.parentMessageId && !me.hasMessage(event.parentMessageId, ctx)) {
                me.adoptMessageId({ctx, newId: event.parentMessageId, oldId: run.reasoningCarrierMessageId})
            }

            messageId = event.parentMessageId
        } else {
            messageId = run.lastAssistantMessageId ?? me.nextId('msg')
        }

        draft = me.ensureMessageDraft({
            ctx,
            defaults: {createdAt: me.formatTimestamp(event.timestamp), role: 'assistant', status: 'streaming'},
            messageId
        });

        if (draft.status !== 'streaming') {
            draft.status = 'streaming';
            draft.dirtyFields.add('status')
        }

        run.openMessageIds.add(draft.id);
        if (run.reasoningCarrierMessageId === draft.id) run.reasoningCarrierMessageId = null;
        if (draft.role === 'assistant') run.lastAssistantMessageId = draft.id;

        me.#toolCallMessageMap.set(toolCallId, draft.id);

        part = {
            args      : '',
            endedAt   : null,
            id        : toolCallId,
            name      : event.toolCallName ?? event.name ?? '',
            parsedArgs: null,
            result    : null,
            startedAt : me.formatTimestamp(event.timestamp),
            status    : 'streaming',
            type      : 'toolCall'
        };

        draft.clonedParts.add(part);
        index = me.cloneDraftParts(draft).push(part) - 1;

        return {draft, index, part}
    }

    /**
     * @summary Extracts normalized interrupt part objects from a `RUN_FINISHED` event.
     * @param {Object} event AG-UI `RUN_FINISHED` event
     * @returns {Object[]} Normalized interrupt parts (empty when no interrupt is present)
     * @protected
     */
    extractInterrupts(event) {
        let me  = this,
            raw = event.interrupts ?? event.result?.interrupts ?? null,
            src = [];

        if (Array.isArray(raw)) {
            src.push(...raw)
        } else if (Neo.isObject(event.interrupt)) {
            src.push(event.interrupt)
        } else if (Neo.isObject(event.result?.interrupt)) {
            src.push(event.result.interrupt)
        } else if (event.outcome === 'interrupt') {
            src.push({...event, id: event.interruptId})
        }

        return src.map(item => me.createInterruptPart(item))
    }

    /**
     * @summary Finds the message draft and part index owning a `toolCall` with `toolCallId`.
     * @param {String} toolCallId Tool call identifier
     * @param {Object} ctx        Active batch context
     * @returns {{draft: Object, index: Number}|null} Match info or `null`
     * @protected
     */
    findToolCall(toolCallId, ctx) {
        let me      = this,
            ownerId = me.#toolCallMessageMap.get(toolCallId),
            draft, index, i, len, rec;

        if (ownerId) {
            draft = me.getDraft(ownerId, ctx);
            index = draft?.parts.findIndex(part => part.type === 'toolCall' && part.id === toolCallId) ?? -1;
            if (index !== -1) return {draft, index}
        }

        for (const item of ctx.drafts.values()) {
            index = item.parts.findIndex(part => part.type === 'toolCall' && part.id === toolCallId);

            if (index !== -1) {
                me.#toolCallMessageMap.set(toolCallId, item.id);
                return {draft: item, index}
            }
        }

        for (i = 0, len = me.store.count; i < len; i++) {
            rec   = me.store.getAt(i);
            index = rec?.parts?.findIndex(part => part.type === 'toolCall' && part.id === toolCallId) ?? -1;

            if (index !== -1) {
                draft = me.getDraft(rec.id, ctx);
                me.#toolCallMessageMap.set(toolCallId, draft.id);
                return {draft, index}
            }
        }

        return null
    }

    /**
     * @summary Converts a numeric epoch, `Date`, or string timestamp into ISO 8601 text, or `null` when absent.
     * @param {Number|Date|String|null|undefined} value Raw timestamp value
     * @returns {String|null} ISO 8601 timestamp string or `null`
     * @protected
     */
    formatTimestamp(value) {
        if (value == null) return null;
        if (typeof value === 'number') return new Date(value).toISOString();
        if (value instanceof Date) return value.toISOString();
        return String(value)
    }

    /**
     * @summary Returns the batch draft for `messageId`, lazily hydrating one from {@link #store} if present.
     * @param {String} messageId Target message ID
     * @param {Object} ctx       Active batch context
     * @returns {Object|null} Active batch draft or `null` when the message does not exist
     * @protected
     */
    getDraft(messageId, ctx) {
        let draft = ctx.drafts.get(messageId),
            record;

        if (draft) return draft;

        record = this.store.get(messageId);
        if (!record) return null;

        draft = {
            clonedParts   : new Set(),
            createdAt     : record.createdAt,
            dirtyFields   : new Set(),
            id            : record.id,
            isNew         : false,
            metadata      : record.metadata || {},
            metadataCloned: false,
            parentId      : record.parentId,
            parts         : record.parts || [],
            partsCloned   : false,
            record,
            role          : record.role,
            status        : record.status
        };

        ctx.drafts.set(messageId, draft);
        return draft
    }

    /**
     * @summary Checks whether a message with `messageId` exists in `ctx` or {@link #store}.
     * @param {String} messageId Target message ID
     * @param {Object} ctx       Active batch context
     * @returns {Boolean} True when the message already exists
     * @protected
     */
    hasMessage(messageId, ctx) {
        return ctx.drafts.has(messageId) || Boolean(this.store.get(messageId))
    }

    /**
     * @summary Inserts a reasoning part into `draft.parts` directly in front of the first `text` part.
     * @param {Object} draft Active message draft
     * @param {Object} part  Newly created reasoning part object
     * @returns {Number} The index where `part` was inserted
     * @protected
     */
    insertReasoningPart(draft, part) {
        let parts          = this.cloneDraftParts(draft),
            firstTextIndex = parts.findIndex(item => item.type === 'text');

        draft.clonedParts.add(part);

        if (firstTextIndex === -1) return parts.push(part) - 1;

        parts.splice(firstTextIndex, 0, part);
        return firstTextIndex
    }

    /**
     * @summary Shallow-merges keys from `metadata` into `draft.metadata` (last key wins).
     * @param {Object}      draft    Active message draft
     * @param {Object|null} metadata Plain metadata object from an event
     * @returns {void}
     * @protected
     */
    mergeMetadata(draft, metadata) {
        if (!Neo.isObject(metadata) || Object.keys(metadata).length === 0) return;

        if (!draft.metadataCloned) {
            draft.metadata       = {...draft.metadata};
            draft.metadataCloned = true
        }

        Object.assign(draft.metadata, metadata);
        draft.dirtyFields.add('metadata')
    }

    /**
     * @summary Generates a deterministic synthetic identifier scoped to this reducer instance.
     * @param {String} [prefix='msg'] Identifier prefix
     * @returns {String} Synthetic identifier
     * @protected
     */
    nextId(prefix='msg') {
        return `${prefix}-${++this.#syntheticIdCounter}`
    }

    /**
     * @summary Normalizes an AG-UI snapshot message into canonical `Neo.chat.model.Message` field data.
     * @param {Object} message Raw snapshot message entry
     * @returns {Object} Normalized message data ready for store reconciliation
     * @protected
     */
    normalizeSnapshotMessage(message) {
        let me       = this,
            id       = message.id ?? me.nextId('msg'),
            parts    = [],
            rawParts = Array.isArray(message.parts) ? message.parts : (Array.isArray(message.content) ? message.content : null),
            args, i, item, tc;

        if (rawParts) {
            for (i = 0; i < rawParts.length; i++) {
                item = rawParts[i];
                if (item && typeof item === 'object') parts.push(me.normalizeSnapshotPart(item, `${id}-part-${i}`))
            }
        } else if (typeof message.content === 'string' && message.content.length > 0) {
            parts.push({id: `${id}-text`, text: message.content, type: 'text'})
        }

        if (Array.isArray(message.toolCalls)) {
            for (i = 0; i < message.toolCalls.length; i++) {
                tc   = message.toolCalls[i];
                args = tc.function?.arguments ?? tc.args ?? '';
                parts.push({
                    args,
                    endedAt   : me.formatTimestamp(tc.endedAt ?? null),
                    id        : tc.id ?? `${id}-tool-${i}`,
                    name      : tc.function?.name ?? tc.name ?? '',
                    parsedArgs: tc.parsedArgs !== undefined ? tc.parsedArgs : me.parseToolArgs(args),
                    result    : tc.result ?? null,
                    startedAt : me.formatTimestamp(tc.startedAt ?? null),
                    status    : tc.status || (tc.result != null ? 'done' : 'waiting'),
                    type      : 'toolCall'
                })
            }
        }

        return {
            createdAt: me.formatTimestamp(message.createdAt ?? message.timestamp ?? null),
            id,
            metadata : Neo.isObject(message.metadata) ? {...message.metadata} : {},
            parentId : message.parentId ?? message.parentMessageId ?? null,
            parts,
            role     : message.role || 'assistant',
            status   : message.status || 'complete'
        }
    }

    /**
     * @summary Normalizes one part entry inside a `MESSAGES_SNAPSHOT` message, including `file` parts.
     * @param {Object} item       Raw snapshot part object
     * @param {String} fallbackId Fallback part ID when the entry omits `id`
     * @returns {Object} Normalized part object
     * @protected
     */
    normalizeSnapshotPart(item, fallbackId) {
        let me   = this,
            type = item.type,
            args;

        if (type === 'file' || type === 'binary') {
            return {
                id      : item.id ?? fallbackId,
                mimeType: item.mimeType ?? null,
                name    : item.name ?? item.filename ?? null,
                size    : item.size ?? null,
                type    : 'file',
                url     : item.url ?? null
            }
        }

        if (type === 'text') {
            return {id: item.id ?? fallbackId, text: item.text ?? '', type: 'text'}
        }

        if (type === 'reasoning') {
            return {
                endedAt  : me.formatTimestamp(item.endedAt ?? null),
                id       : item.id ?? fallbackId,
                startedAt: me.formatTimestamp(item.startedAt ?? null),
                text     : item.text ?? '',
                type     : 'reasoning'
            }
        }

        if (type === 'toolCall') {
            args = item.args ?? '';
            return {
                args,
                endedAt   : me.formatTimestamp(item.endedAt ?? null),
                id        : item.id ?? fallbackId,
                name      : item.name ?? '',
                parsedArgs: item.parsedArgs !== undefined ? item.parsedArgs : me.parseToolArgs(args),
                result    : item.result ?? null,
                startedAt : me.formatTimestamp(item.startedAt ?? null),
                status    : item.status || 'done',
                type      : 'toolCall'
            }
        }

        if (type === 'interrupt') return me.createInterruptPart(item, fallbackId);

        return {...item}
    }

    /**
     * @summary Extension hook for AG-UI `ACTIVITY_DELTA` events.
     * @param {Object} event AG-UI `ACTIVITY_DELTA` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onActivityDelta(event, ctx) {}

    /**
     * @summary Extension hook for AG-UI `ACTIVITY_SNAPSHOT` events.
     * @param {Object} event AG-UI `ACTIVITY_SNAPSHOT` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onActivitySnapshot(event, ctx) {}

    /**
     * @summary Extension hook for AG-UI `CUSTOM` events.
     * @param {Object} event AG-UI `CUSTOM` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onCustom(event, ctx) {}

    /**
     * @summary Reconciles {@link #store} with a `MESSAGES_SNAPSHOT`, preserving unchanged `Record` instances.
     * @param {Object} event AG-UI `MESSAGES_SNAPSHOT` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onMessagesSnapshot(event, ctx) {
        let me          = this,
            {store}     = me,
            rawMessages = Array.isArray(event.messages) ? event.messages : [],
            normalized  = [],
            toolResults = new Map(),
            fields      = ['createdAt', 'metadata', 'parentId', 'parts', 'role', 'status'],
            incomingIds = new Set(),
            toRemove    = [],
            currentIndex, data, existing, i, msg, part, patch, rec, result, targetIndex;

        me.commitBatch(ctx);
        me.#activeRun = null;

        for (const entry of rawMessages) {
            if (!entry || typeof entry !== 'object') continue;

            if (entry.role === 'tool' && entry.toolCallId) {
                toolResults.set(entry.toolCallId, {
                    isError: Boolean(entry.isError || entry.error),
                    result : entry.content !== undefined ? entry.content : (entry.result ?? null)
                });
                continue
            }

            msg = me.normalizeSnapshotMessage(entry);
            normalized.push(msg);
            incomingIds.add(msg.id)
        }

        if (toolResults.size > 0) {
            for (const item of normalized) {
                for (part of item.parts) {
                    if (part.type === 'toolCall' && toolResults.has(part.id)) {
                        result      = toolResults.get(part.id);
                        part.result = result.result;
                        part.status = result.isError ? 'failed' : 'done'
                    }
                }
            }
        }

        for (i = 0; i < store.count; i++) {
            rec = store.getAt(i);
            if (rec && !incomingIds.has(rec.id)) toRemove.push(rec)
        }

        if (toRemove.length > 0) store.remove(toRemove);

        me.#toolCallMessageMap.clear();

        for (targetIndex = 0; targetIndex < normalized.length; targetIndex++) {
            data     = normalized[targetIndex];
            existing = store.get(data.id);

            if (existing) {
                if (Array.isArray(existing.parts)) {
                    for (i = 0; i < data.parts.length; i++) {
                        let prev = existing.parts.find(item => item.id != null && item.id === data.parts[i].id);
                        if (prev && Neo.isEqual(prev, data.parts[i])) {
                            data.parts[i] = prev
                        }
                    }
                }

                patch = null;

                for (const field of fields) {
                    if (!Neo.isEqual(existing[field], data[field])) {
                        patch        ??= {};
                        patch[field]   = data[field]
                    }
                }

                if (patch) existing.set(patch);

                currentIndex = store.indexOf(existing);
                if (currentIndex !== -1 && currentIndex !== targetIndex) store.move(currentIndex, targetIndex)
            } else {
                store.insert(targetIndex, data)
            }

            for (part of data.parts) {
                if (part.type === 'toolCall') me.#toolCallMessageMap.set(part.id, data.id)
            }
        }
    }

    /**
     * @summary Closes an active reasoning block and records its `endedAt` timestamp.
     * @param {Object} event AG-UI `REASONING_END` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onReasoningEnd(event, ctx) {
        let me  = this,
            run = me.#activeRun;

        me.onReasoningMessageEnd(event, ctx);

        if (run) {
            run.activeReasoningMessageId  = null;
            run.activeReasoningPartId     = null;
            run.pendingReasoningStartedAt = null
        }
    }

    /**
     * @summary Handles a shorthand `REASONING_MESSAGE_CHUNK` event.
     * @param {Object} event AG-UI `REASONING_MESSAGE_CHUNK` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onReasoningMessageChunk(event, ctx) {
        this.onReasoningMessageContent(event, ctx)
    }

    /**
     * @summary Appends reasoning delta text into the active reasoning part.
     * @param {Object} event AG-UI `REASONING_MESSAGE_CONTENT` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onReasoningMessageContent(event, ctx) {
        let me            = this,
            {draft, part} = me.ensureReasoningPart(event, ctx);

        if (typeof event.delta === 'string' && event.delta.length > 0) part.text += event.delta;
        me.mergeMetadata(draft, event.metadata)
    }

    /**
     * @summary Finalizes a reasoning message part with its `endedAt` timestamp.
     * @param {Object} event AG-UI `REASONING_MESSAGE_END` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onReasoningMessageEnd(event, ctx) {
        let me        = this,
            run       = me.#activeRun,
            messageId = run?.activeReasoningMessageId ?? event.messageId ?? run?.reasoningCarrierMessageId,
            partId    = event.messageId ?? event.reasoningId ?? run?.activeReasoningPartId,
            draft     = messageId ? me.getDraft(messageId, ctx) : null,
            endedAt   = me.formatTimestamp(event.timestamp),
            index;

        if (!draft) return;

        index = draft.parts.findIndex(item => item.type === 'reasoning' && (!partId || item.id === partId));

        if (index !== -1 && endedAt !== null) {
            me.clonePartAt(draft, index).endedAt = endedAt
        }

        me.mergeMetadata(draft, event.metadata)
    }

    /**
     * @summary Opens a reasoning message part on the next assistant message (in front of its text).
     * @param {Object} event AG-UI `REASONING_MESSAGE_START` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onReasoningMessageStart(event, ctx) {
        this.mergeMetadata(this.ensureReasoningPart(event, ctx).draft, event.metadata)
    }

    /**
     * @summary Begins a reasoning block; opens the carrier part immediately when `messageId` is present.
     * @param {Object} event AG-UI `REASONING_START` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onReasoningStart(event, ctx) {
        let me  = this,
            run = me.ensureActiveRun(event);

        run.pendingReasoningStartedAt = me.formatTimestamp(event.timestamp);

        if (event.messageId) {
            me.mergeMetadata(me.ensureReasoningPart(event, ctx).draft, event.metadata)
        }
    }

    /**
     * @summary Fails every still-streaming message (or opens a failed assistant message) and records `metadata.error`.
     * @param {Object} event AG-UI `RUN_ERROR` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onRunError(event, ctx) {
        let me           = this,
            run          = me.#activeRun,
            errorInfo    = {code: event.code ?? null, message: event.message ?? 'Run failed'},
            streamingIds = new Set(),
            draft, i, len, part, rec;

        if (run) {
            for (const messageId of run.openMessageIds) {
                draft = me.getDraft(messageId, ctx);
                if (draft?.status === 'streaming') streamingIds.add(draft.id)
            }
        }

        for (const item of ctx.drafts.values()) {
            if (item.status === 'streaming') streamingIds.add(item.id)
        }

        for (i = 0, len = me.store.count; i < len; i++) {
            rec = me.store.getAt(i);
            if (rec?.status === 'streaming' && me.getDraft(rec.id, ctx)?.status === 'streaming') {
                streamingIds.add(rec.id)
            }
        }

        if (streamingIds.size === 0) {
            me.ensureMessageDraft({
                ctx,
                defaults : {
                    createdAt: me.formatTimestamp(event.timestamp),
                    metadata : {...(Neo.isObject(event.metadata) ? event.metadata : {}), error: errorInfo},
                    role     : 'assistant',
                    status   : 'failed'
                },
                messageId: event.messageId ?? me.nextId('msg')
            });
            me.#activeRun = null;
            return
        }

        for (const messageId of streamingIds) {
            draft        = me.getDraft(messageId, ctx);
            draft.status = 'failed';
            draft.dirtyFields.add('status');

            for (i = 0; i < draft.parts.length; i++) {
                part = draft.parts[i];
                if (part.type === 'toolCall' && (part.status === 'streaming' || part.status === 'running')) {
                    me.clonePartAt(draft, i).status = 'failed'
                }
            }

            me.mergeMetadata(draft, event.metadata);
            me.mergeMetadata(draft, {error: errorInfo})
        }

        me.#activeRun = null
    }

    /**
     * @summary Completes still-streaming messages, marks unresolved tool calls `'waiting'`, and appends interrupts.
     * @param {Object} event AG-UI `RUN_FINISHED` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onRunFinished(event, ctx) {
        let me         = this,
            run        = me.#activeRun,
            interrupts = me.extractInterrupts(event),
            draft, i, part, targetDraft;

        if (run) {
            for (const messageId of run.openMessageIds) {
                draft = me.getDraft(messageId, ctx);
                if (!draft) continue;

                if (draft.status === 'streaming') {
                    draft.status = 'complete';
                    draft.dirtyFields.add('status')
                }

                for (i = 0; i < draft.parts.length; i++) {
                    part = draft.parts[i];
                    if (part.type === 'toolCall' && (part.status === 'running' || part.status === 'streaming')) {
                        me.clonePartAt(draft, i).status = 'waiting'
                    }
                }
            }
        }

        for (const interrupt of interrupts) {
            targetDraft = (interrupt.toolCallId && me.findToolCall(interrupt.toolCallId, ctx)?.draft)
                || (event.messageId && me.getDraft(event.messageId, ctx))
                || (run?.lastAssistantMessageId && me.getDraft(run.lastAssistantMessageId, ctx))
                || me.ensureMessageDraft({
                    ctx,
                    defaults : {createdAt: me.formatTimestamp(event.timestamp), role: 'assistant', status: 'complete'},
                    messageId: event.messageId ?? me.nextId('msg')
                });

            targetDraft.clonedParts.add(interrupt);
            me.cloneDraftParts(targetDraft).push(interrupt)
        }

        if (Neo.isObject(event.metadata)) {
            targetDraft = (event.messageId && me.getDraft(event.messageId, ctx))
                || (run?.lastAssistantMessageId && me.getDraft(run.lastAssistantMessageId, ctx))
                || null;

            if (targetDraft) me.mergeMetadata(targetDraft, event.metadata)
        }

        me.#activeRun = null
    }

    /**
     * @summary Initializes transient run coordination state for a new AG-UI run.
     * @param {Object} event AG-UI `RUN_STARTED` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onRunStarted(event, ctx) {
        this.#activeRun = this.createRunState(event.runId ?? null, true)
    }

    /**
     * @summary Emits `stateChange` for an AG-UI `STATE_DELTA` event without mutating any message records.
     * @param {Object} event AG-UI `STATE_DELTA` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onStateDelta(event, ctx) {
        this.fire('stateChange', {event})
    }

    /**
     * @summary Emits `stateChange` for an AG-UI `STATE_SNAPSHOT` event without mutating any message records.
     * @param {Object} event AG-UI `STATE_SNAPSHOT` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onStateSnapshot(event, ctx) {
        this.fire('stateChange', {event})
    }

    /**
     * @summary Handles a shorthand `TEXT_MESSAGE_CHUNK` event, opening the message automatically if needed.
     * @param {Object} event AG-UI `TEXT_MESSAGE_CHUNK` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onTextMessageChunk(event, ctx) {
        this.onTextMessageContent(event, ctx)
    }

    /**
     * @summary Appends text delta content to the target message, auto-opening the message if no start preceded it.
     * @param {Object} event AG-UI `TEXT_MESSAGE_CONTENT` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onTextMessageContent(event, ctx) {
        let me     = this,
            draft  = me.ensureTextDraft(event, ctx),
            partId = event.partId ?? draft.id,
            index  = draft.parts.findIndex(item => item.type === 'text' && item.id === partId),
            part;

        if (index === -1 && !event.partId) {
            index = draft.parts.findIndex(item => item.type === 'text')
        }

        if (index === -1) {
            part = {id: partId, text: typeof event.delta === 'string' ? event.delta : '', type: 'text'};
            draft.clonedParts.add(part);
            me.cloneDraftParts(draft).push(part)
        } else {
            part = me.clonePartAt(draft, index);
            if (typeof event.delta === 'string' && event.delta.length > 0) part.text += event.delta
        }

        me.mergeMetadata(draft, event.metadata)
    }

    /**
     * @summary Completes a text message stream cleanly, keeping it `'streaming'` while a run or tool call remains open.
     * @param {Object} event AG-UI `TEXT_MESSAGE_END` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onTextMessageEnd(event, ctx) {
        let me        = this,
            run       = me.#activeRun,
            messageId = event.messageId ?? run?.lastAssistantMessageId,
            draft     = messageId ? me.getDraft(messageId, ctx) : null,
            hasOpenToolCall;

        if (!draft) return;

        me.mergeMetadata(draft, event.metadata);

        hasOpenToolCall = draft.parts.some(part =>
            part.type === 'toolCall' && (part.status === 'streaming' || part.status === 'running')
        );

        if (!run?.hasRunStarted && !hasOpenToolCall && draft.status === 'streaming') {
            draft.status = 'complete';
            draft.dirtyFields.add('status')
        }
    }

    /**
     * @summary Opens or adopts an assistant/user message for streaming text and initializes its `text` part.
     * @param {Object} event AG-UI `TEXT_MESSAGE_START` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onTextMessageStart(event, ctx) {
        let me     = this,
            draft  = me.ensureTextDraft(event, ctx),
            partId = event.partId ?? draft.id,
            part;

        if (draft.status !== 'streaming') {
            draft.status = 'streaming';
            draft.dirtyFields.add('status')
        }

        if (event.role && draft.role !== event.role) {
            draft.role = event.role;
            draft.dirtyFields.add('role')
        }

        if (!draft.parts.some(item => item.type === 'text' && item.id === partId)) {
            part = {id: partId, text: '', type: 'text'};
            draft.clonedParts.add(part);
            me.cloneDraftParts(draft).push(part)
        }

        me.mergeMetadata(draft, event.metadata)
    }

    /**
     * @summary Appends raw argument fragments to a streaming `toolCall` part without parsing partial JSON.
     * @param {Object} event AG-UI `TOOL_CALL_ARGS` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onToolCallArgs(event, ctx) {
        let me            = this,
            {draft, part} = me.ensureToolCallPart(event, ctx);

        if (typeof event.delta === 'string' && event.delta.length > 0) part.args += event.delta;
        part.parsedArgs = null;
        me.mergeMetadata(draft, event.metadata)
    }

    /**
     * @summary Handles a shorthand `TOOL_CALL_CHUNK` event, opening the tool call part if needed and appending args.
     * @param {Object} event AG-UI `TOOL_CALL_CHUNK` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onToolCallChunk(event, ctx) {
        let me            = this,
            {draft, part} = me.ensureToolCallPart(event, ctx);

        if (!part.name && (event.toolCallName || event.name)) part.name = event.toolCallName ?? event.name;
        if (typeof event.delta === 'string' && event.delta.length > 0) part.args += event.delta;
        part.parsedArgs = null;
        me.mergeMetadata(draft, event.metadata)
    }

    /**
     * @summary Finalizes streamed tool call arguments, parses JSON into `parsedArgs`, and marks the call `'running'`.
     * @param {Object} event AG-UI `TOOL_CALL_END` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onToolCallEnd(event, ctx) {
        let me       = this,
            existing = me.findToolCall(event.toolCallId, ctx),
            endedAt  = me.formatTimestamp(event.timestamp),
            part;

        if (!existing) return;

        part            = me.clonePartAt(existing.draft, existing.index);
        part.parsedArgs = me.parseToolArgs(part.args);
        part.status     = 'running';

        if (endedAt !== null) part.endedAt = endedAt;
        me.mergeMetadata(existing.draft, event.metadata)
    }

    /**
     * @summary Attaches a tool execution result onto its matching `toolCall` part without creating a separate message.
     * @param {Object} event AG-UI `TOOL_CALL_RESULT` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onToolCallResult(event, ctx) {
        let me       = this,
            existing = me.findToolCall(event.toolCallId, ctx),
            endedAt  = me.formatTimestamp(event.timestamp),
            isError, part;

        if (!existing) return;

        isError     = event.isError === true || event.error != null || event.status === 'failed' || event.status === 'error';
        part        = me.clonePartAt(existing.draft, existing.index);
        part.result = event.content !== undefined ? event.content : (event.result ?? null);
        part.status = isError ? 'failed' : 'done';

        if (endedAt !== null) part.endedAt = endedAt;
        me.mergeMetadata(existing.draft, event.metadata)
    }

    /**
     * @summary Opens a streaming `toolCall` part on `parentMessageId` or the run's last assistant message.
     * @param {Object} event AG-UI `TOOL_CALL_START` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onToolCallStart(event, ctx) {
        let me            = this,
            {draft, part} = me.ensureToolCallPart(event, ctx);

        if (event.toolCallName || event.name) part.name = event.toolCallName ?? event.name;
        me.mergeMetadata(draft, event.metadata)
    }

    /**
     * @summary Parses completed raw tool-call JSON arguments, returning `null` for empty or invalid JSON.
     * @param {String} rawArgs Raw accumulated argument string
     * @returns {*|null} Parsed JSON value, or `null` when empty or malformed
     * @protected
     */
    parseToolArgs(rawArgs) {
        if (typeof rawArgs !== 'string' || rawArgs.trim() === '') return null;

        try {
            return JSON.parse(rawArgs)
        } catch {
            return null
        }
    }
}

/**
 * Fires on AG-UI `STATE_SNAPSHOT` and `STATE_DELTA` events without modifying any store records.
 * @event stateChange
 * @param {Object} data       Event payload
 * @param {Object} data.event The raw AG-UI `STATE_SNAPSHOT` or `STATE_DELTA` event
 */

export default Neo.setupClass(EventReducer);
