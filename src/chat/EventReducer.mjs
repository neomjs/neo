import Base                 from '../core/Base.mjs';
import EventReducerSnapshot from './EventReducerSnapshot.mjs';
import {isDescriptor}       from '../core/ConfigSymbols.mjs';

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
 * @mixes Neo.chat.EventReducerSnapshot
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
         * Optional default `parentId` applied to newly created records in {@link #commitBatch} when a draft carries
         * no explicit `parentId`, chaining multi-message batches onto the active branch tip on arrival.
         * @member {String|null} defaultParentId=null
         */
        defaultParentId: null,
        /**
         * Maps each AG-UI event `type` to a `@protected` handler method name on this class.
         * Uses shallow merge so subclasses and instances can add or override entries declaratively.
         * @member {Object} handlers
         */
        handlers: {
            [isDescriptor]: true,
            merge         : 'shallow',
            value         : {
                'ACTIVITY_DELTA'           : 'onActivityDelta',
                'ACTIVITY_SNAPSHOT'        : 'onActivitySnapshot',
                'CUSTOM'                   : 'onCustom',
                'MESSAGES_SNAPSHOT'        : 'onMessagesSnapshot',
                'RAW'                      : 'onRaw',
                'REASONING_ENCRYPTED_VALUE': 'onReasoningEncryptedValue',
                'REASONING_END'            : 'onReasoningEnd',
                'REASONING_MESSAGE_CHUNK'  : 'onReasoningMessageChunk',
                'REASONING_MESSAGE_CONTENT': 'onReasoningMessageContent',
                'REASONING_MESSAGE_END'    : 'onReasoningMessageEnd',
                'REASONING_MESSAGE_START'  : 'onReasoningMessageStart',
                'REASONING_START'          : 'onReasoningStart',
                'RUN_ERROR'                : 'onRunError',
                'RUN_FINISHED'             : 'onRunFinished',
                'RUN_STARTED'              : 'onRunStarted',
                'STATE_DELTA'              : 'onStateDelta',
                'STATE_SNAPSHOT'           : 'onStateSnapshot',
                'STEP_FINISHED'            : 'onStepFinished',
                'STEP_STARTED'             : 'onStepStarted',
                'TEXT_MESSAGE_CHUNK'       : 'onTextMessageChunk',
                'TEXT_MESSAGE_CONTENT'     : 'onTextMessageContent',
                'TEXT_MESSAGE_END'         : 'onTextMessageEnd',
                'TEXT_MESSAGE_START'       : 'onTextMessageStart',
                'TOOL_CALL_ARGS'           : 'onToolCallArgs',
                'TOOL_CALL_CHUNK'          : 'onToolCallChunk',
                'TOOL_CALL_END'            : 'onToolCallEnd',
                'TOOL_CALL_RESULT'         : 'onToolCallResult',
                'TOOL_CALL_START'          : 'onToolCallStart'
            }
        },
        /**
         * Mixins applied to this class.
         * @member {Array} mixins=[EventReducerSnapshot]
         */
        mixins: [EventReducerSnapshot],
        /**
         * Optional set of message IDs (such as off-branch retry siblings) preserved across `MESSAGES_SNAPSHOT` events.
         * @member {Set<String>|null} preservedMessageIds=null
         */
        preservedMessageIds: null,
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
     * Maps reasoning part ID to its owning message ID for O(1) lookup across batches.
     * @member {Map<String, String>} #reasoningMessageMap=new Map()
     * @private
     */
    #reasoningMessageMap = new Map()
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
        let me         = this,
            resolvedId = me.resolveMessageId(oldId),
            run        = me.#activeRun,
            addedIndex, draft;

        if (!resolvedId) return null;
        if (resolvedId === newId) return me.getDraft(newId, ctx);

        draft = me.getDraft(resolvedId, ctx);
        if (!draft) return null;

        ctx.drafts.delete(resolvedId);
        draft.id = newId;
        ctx.drafts.set(newId, draft);
        ctx.rekeyedOldIds.add(resolvedId);

        if (draft.isNew) {
            addedIndex = ctx.addedOrder.indexOf(resolvedId);
            if (addedIndex !== -1) ctx.addedOrder[addedIndex] = newId
        } else if (!ctx.rekeyed.has(draft)) {
            ctx.rekeyed.set(draft, {oldKey: resolvedId, record: draft.record})
        }

        if (run) {
            run.idAliases.set(resolvedId, newId);
            for (const set of [run.openMessageIds, run.openTextMessageIds, run.touchedMessageIds]) {
                if (set.delete(resolvedId)) set.add(newId)
            }
            if (run.lastAssistantMessageId        === resolvedId) run.lastAssistantMessageId        = newId;
            if (run.activeReasoningMessageId      === resolvedId) run.activeReasoningMessageId      = newId;
            if (run.activeChunkReasoningMessageId === resolvedId) run.activeChunkReasoningMessageId = newId;
            if (run.activeChunkTextMessageId      === resolvedId) run.activeChunkTextMessageId      = newId;
            if (run.reasoningCarrierMessageId     === resolvedId) run.reasoningCarrierMessageId     = null;

            for (const block of run.openReasoningBlocks.values()) {
                if (block.messageId === resolvedId) block.messageId = newId
            }
        }

        for (const map of [me.#reasoningMessageMap, me.#toolCallMessageMap]) {
            for (const [partId, ownerId] of map.entries()) {
                if (ownerId === resolvedId) map.set(partId, newId)
            }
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

        if (!me.store) throw new Error('Neo.chat.EventReducer: store config is required before calling apply()');
        if (!Array.isArray(events) || events.length === 0) return;

        ctx      = {addedOrder: [], drafts: new Map(), rekeyed: new Map(), rekeyedOldIds: new Set()};
        handlers = me.handlers || {};

        for (const event of events) {
            if (!event || typeof event !== 'object') continue;

            type        = event.type;
            handlerName = handlers[type];

            if (
                me.#activeRun?.activeChunkReasoningPartId &&
                type !== 'REASONING_MESSAGE_CHUNK' &&
                type !== 'REASONING_MESSAGE_END' &&
                type !== 'REASONING_END'
            ) {
                me.closeActiveChunkReasoning(event, ctx)
            }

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
     * @summary Closes an open chunked reasoning part, setting `endedAt` if not already set.
     * @param {Object|null} event Triggering AG-UI event
     * @param {Object}      ctx   Active batch context
     * @returns {void}
     * @protected
     */
    closeActiveChunkReasoning(event, ctx) {
        let me     = this,
            run    = me.#activeRun,
            partId = run?.activeChunkReasoningPartId,
            draft, existing;

        if (!run || !partId) return;

        existing = me.findReasoningPart(partId, ctx);
        draft    = existing?.draft
            || (run.activeChunkReasoningMessageId ? me.getDraft(run.activeChunkReasoningMessageId, ctx) : null);

        me.finalizeReasoningPart({draft, partId, timestamp: event?.timestamp});
        run.openReasoningPartIds.delete(partId);

        if (run.activeReasoningPartId === partId) {
            run.activeReasoningMessageId = run.activeReasoningPartId = null
        }

        run.activeChunkReasoningMessageId = run.activeChunkReasoningPartId = null
    }

    /**
     * @summary Completes an open chunked text message when another text message or run end arrives.
     * @param {Object} ctx Active batch context
     * @returns {void}
     * @protected
     */
    closeActiveChunkText(ctx) {
        let me        = this,
            run       = me.#activeRun,
            messageId = run?.activeChunkTextMessageId,
            draft, resolvedId;

        if (!run || !messageId) return;

        draft      = me.getDraft(messageId, ctx);
        resolvedId = draft?.id ?? messageId;

        if (draft?.status === 'streaming') {
            draft.status = 'complete';
            draft.dirtyFields.add('status')
        }

        run.openMessageIds.delete(resolvedId);
        run.openTextMessageIds.delete(resolvedId);
        run.activeChunkTextMessageId = null
    }

    /**
     * @summary Finalizes an open chunked tool call, parsing `parsedArgs` and moving status to `'running'`.
     * @param {Object|null} event Triggering AG-UI event
     * @param {Object}      ctx   Active batch context
     * @returns {void}
     * @protected
     */
    closeActiveChunkToolCall(event, ctx) {
        let me         = this,
            run        = me.#activeRun,
            toolCallId = run?.activeChunkToolCallId,
            existing, part;

        if (!run || !toolCallId) return;

        existing = me.findToolCall(toolCallId, ctx);

        if (existing && existing.draft.parts[existing.index].status === 'streaming') {
            part            = me.clonePartAt(existing.draft, existing.index);
            part.parsedArgs = me.parseToolArgs(part.args);
            part.status     = 'running'
        }

        run.activeChunkToolCallId = null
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

        let defaultParentId = me.defaultParentId;

        for (const messageId of ctx.addedOrder) {
            draft = ctx.drafts.get(messageId);

            if (draft?.isNew) {
                let parentId = draft.parentId ?? (defaultParentId && defaultParentId !== draft.id ? defaultParentId : null);

                newItems.push({
                    createdAt: draft.createdAt, id    : draft.id,    metadata: draft.metadata,
                    parentId,                   parts : draft.parts, role    : draft.role,
                    status   : draft.status
                });

                if (defaultParentId !== null) defaultParentId = draft.id
            }
        }

        if (newItems.length > 0) store.add(newItems);
        ctx.addedOrder.length = 0;
        ctx.drafts.clear();
        ctx.rekeyed.clear();
        ctx.rekeyedOldIds.clear()
    }

    /**
     * @summary Normalizes an interrupt payload object into the canonical `interrupt` part schema.
     * @param {Object}      data              Interrupt normalization payload
     * @param {Object|null} [data.ctx=null]   Active batch context for collision-free synthetic IDs
     * @param {String}      [data.fallbackId] Fallback part ID when `item.id` is absent
     * @param {Object}      data.item         Raw interrupt payload
     * @returns {Object} Canonical interrupt part
     * @protected
     */
    createInterruptPart({ctx=null, fallbackId, item}) {
        let me = this;

        return {
            expiresAt     : me.formatTimestamp(item.expiresAt ?? null),
            id            : item.id ?? fallbackId ?? me.nextId('interrupt', ctx),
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
            activeChunkReasoningMessageId: null,     activeChunkReasoningPartId: null,
            activeChunkTextMessageId     : null,     activeChunkToolCallId     : null,
            activeReasoningBlockId       : null,     activeReasoningMessageId  : null,
            activeReasoningPartId        : null,     hasRunStarted,
            idAliases                    : new Map(), lastAssistantMessageId   : null,
            openMessageIds               : new Set(), openReasoningBlocks      : new Map(),
            openReasoningPartIds         : new Set(), openTextMessageIds       : new Set(),
            openToolCallIds              : new Set(), pendingReasoningMetadata : null,
            pendingReasoningStartedAt    : null,     reasoningCarrierMessageId : null,
            runId                        : runId ?? null, touchedMessageIds    : new Set()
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
        let resolvedId = this.resolveMessageId(messageId),
            draft      = this.getDraft(resolvedId, ctx);

        if (draft) return draft;

        draft = {
            clonedParts: new Set(), createdAt     : defaults.createdAt ?? null, dirtyFields: new Set(),
            id         : resolvedId, isNew        : true,
            metadata   : defaults.metadata ? {...defaults.metadata} : {}, metadataCloned: true,
            parentId   : defaults.parentId ?? null, parts: [], partsCloned: true,
            record     : null, role: defaults.role || 'assistant', status: defaults.status || 'streaming'
        };

        ctx.drafts.set(resolvedId, draft);
        ctx.addedOrder.push(resolvedId);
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
        let me                = this,
            run               = me.ensureActiveRun(event),
            rawMessageId      = event.messageId ?? null,
            resolvedMessageId = rawMessageId ? me.resolveMessageId(rawMessageId) : null,
            partId            = rawMessageId ?? event.reasoningId ?? run.activeReasoningPartId ?? me.nextId('reasoning', ctx),
            block             = (partId && run.openReasoningBlocks.get(partId))
                || (run.activeReasoningBlockId ? run.openReasoningBlocks.get(run.activeReasoningBlockId) : null),
            startedAt         = me.formatTimestamp(event.timestamp) ?? block?.startedAt ?? run.pendingReasoningStartedAt,
            existing          = me.findReasoningPart(partId, ctx),
            draft, index, part;

        if (existing) {
            draft = existing.draft;
            index = existing.index;
            part  = me.clonePartAt(draft, index);
            if (part.startedAt === null && startedAt !== null) part.startedAt = startedAt
        } else {
            if (event.parentMessageId && me.hasMessage(event.parentMessageId, ctx)) {
                draft = me.getDraft(event.parentMessageId, ctx)
            } else if (resolvedMessageId && me.hasMessage(resolvedMessageId, ctx)) {
                draft = me.getDraft(resolvedMessageId, ctx)
            } else if (block?.messageId && me.hasMessage(block.messageId, ctx)) {
                draft = me.getDraft(block.messageId, ctx)
            } else if (run.reasoningCarrierMessageId && me.hasMessage(run.reasoningCarrierMessageId, ctx)) {
                draft = me.getDraft(run.reasoningCarrierMessageId, ctx)
            } else if (!rawMessageId && run.activeReasoningMessageId && me.hasMessage(run.activeReasoningMessageId, ctx)) {
                draft = me.getDraft(run.activeReasoningMessageId, ctx)
            } else {
                draft = me.ensureMessageDraft({
                    ctx,
                    defaults : {createdAt: startedAt, parentId: event.parentMessageId ?? event.parentId ?? null, role: 'assistant', status: 'streaming'},
                    messageId: resolvedMessageId ?? me.nextId('msg', ctx)
                });
                run.reasoningCarrierMessageId = draft.id
            }

            part  = {endedAt: null, id: partId, startedAt, text: '', type: 'reasoning'};
            index = me.insertReasoningPart(draft, part);
            me.#reasoningMessageMap.set(partId, draft.id);
            run.openReasoningPartIds.add(partId)
        }

        if (block) {
            block.messageId ??= draft.id;
            block.partIds.add(partId);
            if (block.metadata) {me.mergeMetadata(draft, block.metadata); block.metadata = null}
        }

        run.touchedMessageIds.add(draft.id);
        if (draft.status === 'streaming') run.openMessageIds.add(draft.id);
        if (draft.role === 'assistant')   run.lastAssistantMessageId = draft.id;
        if (run.pendingReasoningMetadata) {me.mergeMetadata(draft, run.pendingReasoningMetadata); run.pendingReasoningMetadata = null}

        run.activeReasoningMessageId  = draft.id;
        run.activeReasoningPartId     = partId;
        run.pendingReasoningStartedAt = null;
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
            messageId = me.resolveMessageId(event.messageId);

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
        } else if (run.lastAssistantMessageId && run.openMessageIds.has(run.lastAssistantMessageId)) {
            messageId = run.lastAssistantMessageId
        } else {
            messageId = me.nextId('msg', ctx)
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

        run.touchedMessageIds.add(draft.id);
        if (draft.status === 'streaming') run.openMessageIds.add(draft.id);
        if (draft.role === 'assistant')   run.lastAssistantMessageId = draft.id;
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
            toolCallId = event.toolCallId ?? me.nextId('tool', ctx),
            existing   = me.findToolCall(toolCallId, ctx),
            draft, index, messageId, parentId, part;

        if (existing) {
            run.touchedMessageIds.add(existing.draft.id);
            return {draft: existing.draft, index: existing.index, part: me.clonePartAt(existing.draft, existing.index)}
        }

        if (event.parentMessageId) {
            parentId = me.resolveMessageId(event.parentMessageId);

            if (run.reasoningCarrierMessageId && run.reasoningCarrierMessageId !== parentId && !me.hasMessage(parentId, ctx)) {
                me.adoptMessageId({ctx, newId: parentId, oldId: run.reasoningCarrierMessageId})
            }

            messageId = parentId
        } else {
            messageId = run.lastAssistantMessageId ?? me.nextId('msg', ctx)
        }

        draft = me.ensureMessageDraft({
            ctx,
            defaults : {createdAt: me.formatTimestamp(event.timestamp), role: 'assistant', status: 'streaming'},
            messageId
        });

        if (draft.status !== 'streaming' && !draft.parts.some(item => item.type === 'text')) {
            draft.status = 'streaming';
            draft.dirtyFields.add('status')
        }

        run.touchedMessageIds.add(draft.id);
        run.openToolCallIds.add(toolCallId);
        if (draft.status === 'streaming')               run.openMessageIds.add(draft.id);
        if (run.reasoningCarrierMessageId === draft.id) run.reasoningCarrierMessageId = null;
        if (draft.role === 'assistant')                 run.lastAssistantMessageId    = draft.id;

        me.#toolCallMessageMap.set(toolCallId, draft.id);
        part = {
            args     : '', endedAt: null, id: toolCallId, metadata: null,
            name     : event.toolCallName ?? event.name ?? '', parsedArgs: null, result: null,
            startedAt: me.formatTimestamp(event.timestamp), status: 'streaming', type: 'toolCall'
        };
        draft.clonedParts.add(part);
        index = me.cloneDraftParts(draft).push(part) - 1;
        return {draft, index, part}
    }

    /**
     * @summary Extracts normalized interrupt part objects from the AG-UI `RUN_FINISHED` `outcome` payload.
     * @param {Object}      event      AG-UI `RUN_FINISHED` event
     * @param {Object|null} [ctx=null] Active batch context
     * @returns {Object[]} Normalized interrupt parts (empty when `outcome.type !== 'interrupt'`)
     * @protected
     */
    extractInterrupts(event, ctx=null) {
        let me         = this,
            interrupts = event.outcome?.type === 'interrupt' && Array.isArray(event.outcome.interrupts)
                ? event.outcome.interrupts
                : [];

        return interrupts
            .filter(item => item && typeof item === 'object')
            .map(item => me.createInterruptPart({ctx, item}))
    }

    /**
     * @summary Populates `endedAt` on every open (`endedAt === null`) reasoning part on `draft`.
     * @param {Object}      draft   Active message draft
     * @param {String|null} endedAt Formatted ISO timestamp or `null` to fall back to `Date.now()`
     * @returns {void}
     * @protected
     */
    finalizeOpenReasoningParts(draft, endedAt) {
        let me = this,
            i, part, resolvedEnd;

        for (i = 0; i < draft.parts.length; i++) {
            part = draft.parts[i];

            if (part.type === 'reasoning' && part.endedAt === null) {
                resolvedEnd ??= endedAt ?? me.formatTimestamp(Date.now());
                me.clonePartAt(draft, i).endedAt = resolvedEnd
            }
        }
    }

    /**
     * @summary Marks every open (`streaming` or `running`) `toolCall` part on `draft` with `status`, stamping `endedAt` on terminal failure.
     * @param {Object}      data                Finalization payload
     * @param {Object}      data.draft          Active message draft
     * @param {String|null} [data.endedAt=null] Formatted ISO timestamp or `null` (falls back to `Date.now()` for `'failed'`)
     * @param {String}      data.status         Terminal or paused tool call status (`'failed'` or `'waiting'`)
     * @returns {void}
     * @protected
     */
    finalizeOpenToolCalls({draft, endedAt=null, status}) {
        let me = this,
            i, part, resolvedEnd, target;

        for (i = 0; i < draft.parts.length; i++) {
            part = draft.parts[i];

            if (part.type === 'toolCall' && (part.status === 'streaming' || part.status === 'running')) {
                target        = me.clonePartAt(draft, i);
                target.status = status;

                if (status === 'failed' && target.endedAt === null) {
                    resolvedEnd   ??= endedAt ?? me.formatTimestamp(Date.now());
                    target.endedAt  = resolvedEnd
                }
            }
        }
    }

    /**
     * @summary Populates `endedAt` on a reasoning part, using `timestamp` if present or `Date.now()` if still unset.
     * @param {Object} data           Finalization payload
     * @param {Object} data.draft     Target message draft
     * @param {String} [data.partId]  Optional reasoning part ID filter
     * @param {*}      data.timestamp Raw event timestamp
     * @returns {void}
     * @protected
     */
    finalizeReasoningPart({draft, partId, timestamp}) {
        let me      = this,
            endedAt = me.formatTimestamp(timestamp),
            index, part;

        if (!draft) return;

        index = draft.parts.findIndex(item => item.type === 'reasoning' && (!partId || item.id === partId));
        if (index === -1) return;

        part = draft.parts[index];

        if (endedAt !== null) me.clonePartAt(draft, index).endedAt = endedAt;
        else if (part.endedAt === null) me.clonePartAt(draft, index).endedAt = me.formatTimestamp(Date.now())
    }

    /**
     * @summary Locates a typed part across the cache map, active batch drafts, and store records.
     * @param {Object}              data      Part lookup payload
     * @param {Object}              data.ctx  Active batch context
     * @param {String}              data.id   Part identifier
     * @param {Map<String, String>} data.map  Owning-message lookup map
     * @param {String}              data.type Expected part type (`'reasoning'` or `'toolCall'`)
     * @returns {{draft: Object, index: Number}|null} Match info or `null`
     * @protected
     */
    findPart({ctx, id, map, type}) {
        let me      = this,
            ownerId = map.get(id),
            draft, i, index, len, rec;

        if (ownerId) {
            draft = me.getDraft(ownerId, ctx);
            index = draft?.parts.findIndex(part => part.type === type && part.id === id) ?? -1;
            if (index !== -1) return {draft, index}
        }

        for (const item of ctx.drafts.values()) {
            index = item.parts.findIndex(part => part.type === type && part.id === id);

            if (index !== -1) {
                map.set(id, item.id);
                return {draft: item, index}
            }
        }

        for (i = 0, len = me.store.count; i < len; i++) {
            rec = me.store.getAt(i);
            if (!rec || ctx.rekeyedOldIds.has(rec.id)) continue;

            index = rec.parts?.findIndex(part => part.type === type && part.id === id) ?? -1;

            if (index !== -1) {
                draft = me.getDraft(rec.id, ctx);
                map.set(id, draft.id);
                return {draft, index}
            }
        }

        return null
    }

    /**
     * @summary Finds the message draft and part index owning a `reasoning` part with `partId`.
     * @param {String} partId Reasoning part identifier
     * @param {Object} ctx    Active batch context
     * @returns {{draft: Object, index: Number}|null} Match info or `null`
     * @protected
     */
    findReasoningPart(partId, ctx) {
        return this.findPart({ctx, id: partId, map: this.#reasoningMessageMap, type: 'reasoning'})
    }

    /**
     * @summary Finds the message draft and part index owning a `toolCall` with `toolCallId`.
     * @param {String} toolCallId Tool call identifier
     * @param {Object} ctx        Active batch context
     * @returns {{draft: Object, index: Number}|null} Match info or `null`
     * @protected
     */
    findToolCall(toolCallId, ctx) {
        return this.findPart({ctx, id: toolCallId, map: this.#toolCallMessageMap, type: 'toolCall'})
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
        let me         = this,
            resolvedId = me.resolveMessageId(messageId),
            draft      = ctx.drafts.get(resolvedId),
            record;

        if (draft) return draft;
        if (ctx.rekeyedOldIds.has(resolvedId)) return null;

        record = me.store.get(resolvedId);
        if (!record) return null;

        draft = {
            clonedParts: new Set(), createdAt: record.createdAt, dirtyFields: new Set(),
            id         : record.id, isNew    : false, metadata: record.metadata || {}, metadataCloned: false,
            parentId   : record.parentId, parts: record.parts || [], partsCloned: false,
            record, role  : record.role, status : record.status
        };

        ctx.drafts.set(resolvedId, draft);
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
        let resolvedId = this.resolveMessageId(messageId);
        if (ctx.drafts.has(resolvedId)) return true;
        if (ctx.rekeyedOldIds.has(resolvedId)) return false;
        return Boolean(this.store.get(resolvedId))
    }

    /**
     * @summary Checks whether `draft` still has any in-flight `toolCall` or unclosed `reasoning` part.
     * @param {Object} draft Active message draft
     * @returns {Boolean} True when at least one part is still open
     * @protected
     */
    hasOpenParts(draft) {
        return draft.parts.some(part =>
            (part.type === 'toolCall' && (part.status === 'streaming' || part.status === 'running')) ||
            (part.type === 'reasoning' && part.endedAt === null)
        )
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
     * @summary Completes a tool-only assistant draft once every tool call and reasoning part on it has settled.
     * @param {Object|null} draft Active message draft
     * @param {Object|null} run   Active run coordination state
     * @returns {void}
     * @protected
     */
    maybeCompleteToolOnlyDraft(draft, run) {
        if (
            !draft ||
            draft.status !== 'streaming' ||
            run?.openTextMessageIds.has(draft.id) ||
            !draft.parts.some(part => part.type === 'toolCall') ||
            draft.parts.some(part => part.type === 'text') ||
            this.hasOpenParts(draft)
        ) {
            return
        }

        draft.status = 'complete';
        draft.dirtyFields.add('status');
        run?.openMessageIds.delete(draft.id)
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
     * @summary Shallow-merges keys from `metadata` into a cloned part's `metadata` object (last key wins).
     * @param {Object}      part     Mutable cloned part object
     * @param {Object|null} metadata Plain metadata object from an event
     * @returns {void}
     * @protected
     */
    mergePartMetadata(part, metadata) {
        if (!Neo.isObject(metadata) || Object.keys(metadata).length === 0) return;
        part.metadata = part.metadata ? {...part.metadata, ...metadata} : {...metadata}
    }

    /**
     * @summary Generates a deterministic synthetic identifier that avoids colliding with existing store records or drafts.
     * @param {String}      [prefix='msg'] Identifier prefix
     * @param {Object|null} [ctx=null]     Active batch context
     * @returns {String} Unused synthetic identifier
     * @protected
     */
    nextId(prefix='msg', ctx=null) {
        let me = this,
            candidate;

        do {
            candidate = `${prefix}-${++me.#syntheticIdCounter}`
        } while (
            me.store?.get(candidate) || ctx?.drafts?.has(candidate) ||
            me.#reasoningMessageMap.has(candidate) || me.#toolCallMessageMap.has(candidate) ||
            me.#activeRun?.idAliases?.has(candidate)
        );

        return candidate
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
     * @summary Extension hook for AG-UI `RAW` events.
     * @param {Object} event AG-UI `RAW` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onRaw(event, ctx) {}

    /**
     * @summary Extension hook for AG-UI `REASONING_ENCRYPTED_VALUE` events.
     * @param {Object} event AG-UI `REASONING_ENCRYPTED_VALUE` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onReasoningEncryptedValue(event, ctx) {}

    /**
     * @summary Closes an active reasoning block and records `endedAt` on any still-open child thought parts.
     * @param {Object} event AG-UI `REASONING_END` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onReasoningEnd(event, ctx) {
        let me      = this,
            run     = me.#activeRun,
            blockId = event.messageId ?? event.reasoningId ?? run?.activeReasoningBlockId,
            block   = blockId ? run?.openReasoningBlocks?.get(blockId) : null,
            existing, lastDraft, partId, remaining;

        if (block) {
            for (const pid of block.partIds) {
                existing = me.findReasoningPart(pid, ctx);
                if (!existing) continue;

                lastDraft = existing.draft;

                if (run.openReasoningPartIds.has(pid) || existing.draft.parts[existing.index].endedAt === null) {
                    me.finalizeReasoningPart({draft: existing.draft, partId: pid, timestamp: event.timestamp});
                    run.openReasoningPartIds.delete(pid);
                    me.maybeCompleteToolOnlyDraft(existing.draft, run)
                }

                if (run.activeChunkReasoningPartId === pid) run.activeChunkReasoningMessageId = run.activeChunkReasoningPartId = null;
                if (run.activeReasoningPartId      === pid) run.activeReasoningPartId         = null
            }

            if (lastDraft) me.mergeMetadata(lastDraft, event.metadata);

            run.openReasoningBlocks.delete(blockId);

            if (run.activeReasoningBlockId === blockId) {
                remaining                  = Array.from(run.openReasoningBlocks.keys());
                run.activeReasoningBlockId = remaining.length > 0 ? remaining[remaining.length - 1] : null
            }
        } else {
            partId   = event.messageId ?? event.reasoningId ?? run?.activeReasoningPartId;
            existing = partId ? me.findReasoningPart(partId, ctx) : null;

            if (existing && run && !run.openReasoningPartIds.has(partId) && existing.draft.parts[existing.index].endedAt !== null) {
                me.mergeMetadata(existing.draft, event.metadata)
            } else {
                me.onReasoningMessageEnd(event, ctx)
            }
        }

        if (run && run.openReasoningBlocks.size === 0) {
            if (run.openReasoningPartIds.size === 0) {
                run.activeChunkReasoningMessageId = run.activeChunkReasoningPartId = null;
                run.activeReasoningMessageId      = run.activeReasoningPartId      = null
            }

            run.pendingReasoningMetadata = run.pendingReasoningStartedAt = null
        }
    }

    /**
     * @summary Handles a shorthand `REASONING_MESSAGE_CHUNK` event, inheriting active chunk IDs when omitted.
     * @param {Object} event AG-UI `REASONING_MESSAGE_CHUNK` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onReasoningMessageChunk(event, ctx) {
        let me         = this,
            run        = me.ensureActiveRun(event),
            incomingId = event.messageId ?? event.reasoningId ?? null,
            effectiveEvent, res;

        if (run.activeChunkReasoningPartId && incomingId && incomingId !== run.activeChunkReasoningPartId) {
            me.closeActiveChunkReasoning(event, ctx)
        }

        effectiveEvent = !incomingId && run.activeChunkReasoningPartId
            ? {...event, messageId: run.activeChunkReasoningPartId}
            : event;
        res = me.ensureReasoningPart(effectiveEvent, ctx);

        if (typeof event.delta === 'string' && event.delta.length > 0) res.part.text += event.delta;
        me.mergeMetadata(res.draft, event.metadata);

        run.activeChunkReasoningMessageId = res.draft.id;
        run.activeChunkReasoningPartId    = res.part.id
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
     * @summary Finalizes a reasoning message part, resolving its owning message via the reasoning map and populating `endedAt`.
     * @param {Object} event AG-UI `REASONING_MESSAGE_END` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onReasoningMessageEnd(event, ctx) {
        let me       = this,
            run      = me.#activeRun,
            partId   = event.messageId ?? event.reasoningId ?? run?.activeReasoningPartId,
            existing = partId ? me.findReasoningPart(partId, ctx) : null,
            draft, messageId;

        if (existing) {
            draft = existing.draft
        } else {
            messageId = (event.messageId && me.resolveMessageId(event.messageId))
                || run?.activeReasoningMessageId
                || run?.reasoningCarrierMessageId;
            draft     = messageId ? me.getDraft(messageId, ctx) : null
        }

        if (!draft) return;

        me.finalizeReasoningPart({draft, partId, timestamp: event.timestamp});

        if (run) {
            if (partId) run.openReasoningPartIds.delete(partId);
            if (!partId || run.activeChunkReasoningPartId === partId) run.activeChunkReasoningMessageId = run.activeChunkReasoningPartId = null;
            if (!partId || run.activeReasoningPartId      === partId) run.activeReasoningPartId         = null
        }

        me.mergeMetadata(draft, event.metadata);
        me.maybeCompleteToolOnlyDraft(draft, run)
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
     * @summary Opens a reasoning block without eagerly creating an empty thought part.
     * @param {Object} event AG-UI `REASONING_START` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onReasoningStart(event, ctx) {
        let me        = this,
            run       = me.ensureActiveRun(event),
            blockId   = event.messageId ?? event.reasoningId ?? '__anonymous__',
            startedAt = me.formatTimestamp(event.timestamp),
            metadata  = Neo.isObject(event.metadata) ? {...event.metadata} : null;

        run.openReasoningBlocks.set(blockId, {id: blockId, messageId: null, metadata, partIds: new Set(), startedAt});
        run.activeReasoningBlockId    = blockId;
        run.pendingReasoningStartedAt = startedAt;

        if (metadata) run.pendingReasoningMetadata = {...(run.pendingReasoningMetadata || {}), ...metadata}
    }

    /**
     * @summary Fails only open streaming messages and open tool calls, closes open reasoning parts, and records `metadata.error`.
     * @param {Object} event AG-UI `RUN_ERROR` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onRunError(event, ctx) {
        let me           = this,
            run          = me.#activeRun,
            endedAt      = me.formatTimestamp(event.timestamp),
            errorInfo    = {code: event.code ?? null, message: event.message ?? 'Run failed'},
            streamingIds = new Set(),
            draft, existing, i, len, rec;

        me.closeActiveChunkReasoning(event, ctx);

        if (run) {
            for (const id of run.openMessageIds) {
                draft = me.getDraft(id, ctx);
                if (draft?.status === 'streaming') streamingIds.add(draft.id)
            }
        }

        for (const item of ctx.drafts.values()) if (item.status === 'streaming') streamingIds.add(item.id);

        for (i = 0, len = me.store.count; i < len; i++) {
            rec = me.store.getAt(i);
            if (rec && !ctx.rekeyedOldIds.has(rec.id) && rec.status === 'streaming' && me.getDraft(rec.id, ctx)?.status === 'streaming') {
                streamingIds.add(rec.id)
            }
        }

        if (streamingIds.size === 0) {
            me.ensureMessageDraft({
                ctx,
                defaults : {createdAt: endedAt, metadata: {error: errorInfo}, role: 'assistant', status: 'failed'},
                messageId: event.messageId ?? me.nextId('msg', ctx)
            })
        } else {
            for (const messageId of streamingIds) {
                draft        = me.getDraft(messageId, ctx);
                draft.status = 'failed';
                draft.dirtyFields.add('status');
                me.finalizeOpenReasoningParts(draft, endedAt);
                me.finalizeOpenToolCalls({draft, endedAt, status: 'failed'});
                me.mergeMetadata(draft, {error: errorInfo})
            }
        }

        if (run) {
            for (const messageId of run.touchedMessageIds) {
                draft = me.getDraft(messageId, ctx);
                if (draft) {me.finalizeOpenReasoningParts(draft, endedAt); me.finalizeOpenToolCalls({draft, endedAt, status: 'failed'})}
            }

            for (const partId of run.openReasoningPartIds) {
                existing = me.findReasoningPart(partId, ctx);
                if (existing) me.finalizeReasoningPart({draft: existing.draft, partId, timestamp: event.timestamp})
            }

            for (const toolCallId of run.openToolCallIds) {
                existing = me.findToolCall(toolCallId, ctx);
                if (existing) me.finalizeOpenToolCalls({draft: existing.draft, endedAt, status: 'failed'})
            }
        }

        me.#activeRun = null
    }

    /**
     * @summary Completes open messages/chunks, closes open reasoning, marks unresolved tool calls `'waiting'`, and appends interrupts.
     * @param {Object} event AG-UI `RUN_FINISHED` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onRunFinished(event, ctx) {
        let me         = this,
            run        = me.#activeRun,
            interrupts = me.extractInterrupts(event, ctx),
            endedAt    = me.formatTimestamp(event.timestamp),
            draft, existing, part, targetDraft;

        me.closeActiveChunkToolCall(event, ctx);
        me.closeActiveChunkText(ctx);

        if (run) {
            for (const messageId of run.openMessageIds) {
                draft = me.getDraft(messageId, ctx);
                if (draft?.status === 'streaming') {draft.status = 'complete'; draft.dirtyFields.add('status')}
            }

            for (const messageId of run.touchedMessageIds) {
                draft = me.getDraft(messageId, ctx);
                if (!draft) continue;

                me.finalizeOpenToolCalls({draft, status: 'waiting'});
                me.finalizeOpenReasoningParts(draft, endedAt)
            }
        }

        for (const interrupt of interrupts) {
            existing = interrupt.toolCallId ? me.findToolCall(interrupt.toolCallId, ctx) : null;

            if (existing) {
                part = existing.draft.parts[existing.index];
                if (part.status === 'streaming' || part.status === 'running') me.clonePartAt(existing.draft, existing.index).status = 'waiting'
            }

            targetDraft = existing?.draft
                || (event.messageId && me.getDraft(event.messageId, ctx))
                || (run?.lastAssistantMessageId && me.getDraft(run.lastAssistantMessageId, ctx))
                || me.ensureMessageDraft({
                    ctx,
                    defaults : {createdAt: endedAt, role: 'assistant', status: 'complete'},
                    messageId: event.messageId ?? me.nextId('msg', ctx)
                });

            targetDraft.clonedParts.add(interrupt);
            me.cloneDraftParts(targetDraft).push(interrupt)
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
     * @summary Extension hook for AG-UI `STEP_FINISHED` events.
     * @param {Object} event AG-UI `STEP_FINISHED` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onStepFinished(event, ctx) {}

    /**
     * @summary Extension hook for AG-UI `STEP_STARTED` events.
     * @param {Object} event AG-UI `STEP_STARTED` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onStepStarted(event, ctx) {}

    /**
     * @summary Handles a shorthand `TEXT_MESSAGE_CHUNK` event, inheriting active chunk IDs and closing prior chunked text on a new ID.
     * @param {Object} event AG-UI `TEXT_MESSAGE_CHUNK` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onTextMessageChunk(event, ctx) {
        let me         = this,
            run        = me.ensureActiveRun(event),
            incomingId = event.messageId ? me.resolveMessageId(event.messageId) : null,
            draft, effectiveEvent;

        if (run.activeChunkTextMessageId && incomingId && incomingId !== run.activeChunkTextMessageId) {
            me.closeActiveChunkText(ctx)
        }

        effectiveEvent = !incomingId && run.activeChunkTextMessageId
            ? {...event, messageId: run.activeChunkTextMessageId}
            : event;
        me.onTextMessageContent(effectiveEvent, ctx);

        draft = effectiveEvent.messageId
            ? me.getDraft(effectiveEvent.messageId, ctx)
            : (run.lastAssistantMessageId ? me.getDraft(run.lastAssistantMessageId, ctx) : null);

        if (draft) run.activeChunkTextMessageId = draft.id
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
            run    = me.ensureActiveRun(event),
            draft  = me.ensureTextDraft(event, ctx),
            partId = event.partId ?? draft.id,
            index  = draft.parts.findIndex(item => item.type === 'text' && item.id === partId),
            part;

        if (index === -1 && !event.partId) index = draft.parts.findIndex(item => item.type === 'text');

        if (index === -1) {
            part = {id: partId, text: typeof event.delta === 'string' ? event.delta : '', type: 'text'};
            draft.clonedParts.add(part);
            me.cloneDraftParts(draft).push(part)
        } else {
            part = me.clonePartAt(draft, index);
            if (typeof event.delta === 'string' && event.delta.length > 0) part.text += event.delta
        }

        if (draft.status === 'streaming') run.openTextMessageIds.add(draft.id);
        me.mergeMetadata(draft, event.metadata)
    }

    /**
     * @summary Completes a text message stream cleanly, even while the enclosing run remains open.
     * @param {Object} event AG-UI `TEXT_MESSAGE_END` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onTextMessageEnd(event, ctx) {
        let me        = this,
            run       = me.#activeRun,
            messageId = event.messageId
                ? me.resolveMessageId(event.messageId)
                : (run?.activeChunkTextMessageId ?? run?.lastAssistantMessageId),
            draft     = messageId ? me.getDraft(messageId, ctx) : null;

        if (!draft) return;

        me.mergeMetadata(draft, event.metadata);

        if (draft.status === 'streaming') {
            draft.status = 'complete';
            draft.dirtyFields.add('status')
        }

        if (run) {
            run.openMessageIds.delete(draft.id);
            run.openTextMessageIds.delete(draft.id);
            if (run.activeChunkTextMessageId === draft.id) run.activeChunkTextMessageId = null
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
        let me         = this,
            run        = me.ensureActiveRun(event),
            incomingId = event.messageId ? me.resolveMessageId(event.messageId) : null,
            draft, part, partId;

        if (run.activeChunkTextMessageId && incomingId && incomingId !== run.activeChunkTextMessageId) {
            me.closeActiveChunkText(ctx)
        }

        draft  = me.ensureTextDraft(event, ctx);
        partId = event.partId ?? draft.id;

        if (draft.status !== 'streaming') {draft.status = 'streaming'; draft.dirtyFields.add('status')}

        run.openMessageIds.add(draft.id);
        run.openTextMessageIds.add(draft.id);

        if (event.role && draft.role !== event.role) {draft.role = event.role; draft.dirtyFields.add('role')}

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
        let me     = this,
            {part} = me.ensureToolCallPart(event, ctx);

        if (typeof event.delta === 'string' && event.delta.length > 0) part.args += event.delta;
        part.parsedArgs = null;
        me.mergePartMetadata(part, event.metadata)
    }

    /**
     * @summary Handles a shorthand `TOOL_CALL_CHUNK` event, inheriting active chunk toolCallId and closing prior chunked calls on a new ID.
     * @param {Object} event AG-UI `TOOL_CALL_CHUNK` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onToolCallChunk(event, ctx) {
        let me         = this,
            run        = me.ensureActiveRun(event),
            incomingId = event.toolCallId ?? null,
            effectiveEvent, part;

        if (run.activeChunkToolCallId && incomingId && incomingId !== run.activeChunkToolCallId) {
            me.closeActiveChunkToolCall(event, ctx)
        }

        effectiveEvent = !incomingId && run.activeChunkToolCallId
            ? {...event, toolCallId: run.activeChunkToolCallId}
            : event;
        ({part} = me.ensureToolCallPart(effectiveEvent, ctx));

        if (!part.name && (event.toolCallName || event.name)) part.name = event.toolCallName ?? event.name;
        if (typeof event.delta === 'string' && event.delta.length > 0) part.args += event.delta;
        part.parsedArgs = null;
        me.mergePartMetadata(part, event.metadata);

        run.activeChunkToolCallId = part.id
    }

    /**
     * @summary Finalizes streamed tool call arguments, parses JSON into `parsedArgs`, and marks the call `'running'`.
     * @param {Object} event AG-UI `TOOL_CALL_END` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onToolCallEnd(event, ctx) {
        let me         = this,
            run        = me.#activeRun,
            toolCallId = event.toolCallId ?? run?.activeChunkToolCallId,
            existing   = toolCallId ? me.findToolCall(toolCallId, ctx) : null,
            part;

        if (!existing) return;

        part            = me.clonePartAt(existing.draft, existing.index);
        part.parsedArgs = me.parseToolArgs(part.args);
        part.status     = 'running';

        if (run?.activeChunkToolCallId === part.id) run.activeChunkToolCallId = null;
        me.mergePartMetadata(part, event.metadata)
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
            run      = me.#activeRun,
            existing = me.findToolCall(event.toolCallId, ctx),
            endedAt  = me.formatTimestamp(event.timestamp),
            isError, part;

        if (!existing) return;

        isError = event.isError === true || event.error != null || event.status === 'failed' || event.status === 'error';
        part    = me.clonePartAt(existing.draft, existing.index);

        if (part.status === 'streaming' && part.parsedArgs === null) part.parsedArgs = me.parseToolArgs(part.args);

        part.result = event.content !== undefined ? event.content : (event.result ?? null);
        part.status = isError ? 'failed' : 'done';

        if (endedAt !== null) part.endedAt = endedAt;

        if (run) {
            run.openToolCallIds.delete(part.id);
            if (run.activeChunkToolCallId === part.id) run.activeChunkToolCallId = null
        }

        me.mergePartMetadata(part, event.metadata);
        me.maybeCompleteToolOnlyDraft(existing.draft, run)
    }

    /**
     * @summary Opens a streaming `toolCall` part on `parentMessageId` or the run's last assistant message.
     * @param {Object} event AG-UI `TOOL_CALL_START` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onToolCallStart(event, ctx) {
        let me  = this,
            run = me.ensureActiveRun(event),
            part;

        if (run.activeChunkToolCallId && event.toolCallId && event.toolCallId !== run.activeChunkToolCallId) {
            me.closeActiveChunkToolCall(event, ctx)
        }

        ({part} = me.ensureToolCallPart(event, ctx));
        if (event.toolCallName || event.name) part.name = event.toolCallName ?? event.name;
        me.mergePartMetadata(part, event.metadata)
    }

    /**
     * @summary Parses completed raw tool-call JSON arguments, returning `null` for empty or invalid JSON.
     * @param {String} rawArgs Raw accumulated argument string
     * @returns {*|null} Parsed JSON value, or `null` when empty or malformed
     * @protected
     */
    parseToolArgs(rawArgs) {
        if (typeof rawArgs !== 'string' || rawArgs.trim() === '') return null;
        try {return JSON.parse(rawArgs)} catch {return null}
    }

    /**
     * @summary Clears transient run coordination state so an aborted run cannot bleed into a later run.
     * @returns {void}
     */
    resetRun() {
        this.#activeRun = null
    }

    /**
     * @summary Follows any active run ID adoption aliases to resolve a carrier ID to its current message ID.
     * @param {String|null|undefined} messageId Raw message identifier
     * @returns {String|null|undefined} Canonical message identifier
     * @protected
     */
    resolveMessageId(messageId) {
        let aliases = this.#activeRun?.idAliases,
            current = messageId,
            seen;

        if (!aliases || !current || !aliases.has(current)) return current;

        seen = new Set();

        while (aliases.has(current) && !seen.has(current)) {
            seen.add(current);
            current = aliases.get(current)
        }

        return current
    }

    /**
     * @summary Rebuilds part lookup maps and prunes active run references after a `MESSAGES_SNAPSHOT` reconciliation.
     * @param {Object}      data                 Snapshot sync payload
     * @param {Set<String>} data.incomingIds     Message IDs retained after snapshot reconciliation
     * @param {String|null} data.lastAssistantId Latest assistant message ID from the snapshot
     * @param {Object[]}    data.normalized      Normalized snapshot message envelopes
     * @returns {void}
     * @protected
     */
    syncSnapshotState({incomingIds, lastAssistantId, normalized}) {
        let me      = this,
            run     = me.#activeRun,
            {store} = me,
            i, part, rec;

        me.#reasoningMessageMap.clear();
        me.#toolCallMessageMap.clear();

        for (i = 0; i < store.count; i++) {
            rec = store.getAt(i);
            if (!rec || !Array.isArray(rec.parts)) continue;

            for (part of rec.parts) {
                if (part.type === 'reasoning' && part.id != null) me.#reasoningMessageMap.set(part.id, rec.id);
                else if (part.type === 'toolCall' && part.id != null) me.#toolCallMessageMap.set(part.id, rec.id)
            }
        }

        if (run) {
            for (const set of [run.openMessageIds, run.openTextMessageIds, run.touchedMessageIds]) {
                for (const id of set) if (!incomingIds.has(id)) set.delete(id)
            }

            for (const partId of run.openReasoningPartIds) {
                if (!me.#reasoningMessageMap.has(partId)) run.openReasoningPartIds.delete(partId)
            }

            for (const [blockId, block] of run.openReasoningBlocks.entries()) {
                if (block.messageId && !incomingIds.has(block.messageId)) run.openReasoningBlocks.delete(blockId)
            }

            if (run.activeReasoningBlockId && !run.openReasoningBlocks.has(run.activeReasoningBlockId)) {
                run.activeReasoningBlockId = null
            }

            if (!run.lastAssistantMessageId || !incomingIds.has(run.lastAssistantMessageId)) {
                run.lastAssistantMessageId = lastAssistantId
            }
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
