import Base from '../core/Base.mjs';

/**
 * @summary Non-destructive `MESSAGES_SNAPSHOT` normalization and reconciliation mixed into {@link Neo.chat.EventReducer}.
 *
 * Projects AG-UI snapshot messages, multimodal file parts, `role: 'reasoning'` entries, and `role: 'tool'` results
 * onto {@link Neo.chat.EventReducer#store} while preserving unchanged record instances, untouched part object
 * identities, omitted client-side fields, and any active streaming run state.
 *
 * @class Neo.chat.EventReducerSnapshot
 * @extends Neo.core.Base
 */
class EventReducerSnapshot extends Base {
    static config = {
        /**
         * @member {String} className='Neo.chat.EventReducerSnapshot'
         * @protected
         */
        className: 'Neo.chat.EventReducerSnapshot'
    }

    /**
     * @summary Flushes queued standalone `role: 'reasoning'` snapshot entries into an assistant carrier envelope.
     * @param {Object}      data                  Flush payload
     * @param {Set<String>} data.incomingIds      Set of message IDs present in the snapshot
     * @param {Object[]}    data.normalized       Accumulated normalized snapshot envelopes
     * @param {Object[]}    data.pendingReasoning Queued reasoning entries awaiting an assistant message
     * @returns {void}
     * @protected
     */
    flushPendingSnapshotReasoning({incomingIds, normalized, pendingReasoning}) {
        if (pendingReasoning.length === 0) return;

        let first          = pendingReasoning[0],
            syntheticParts = new Set(),
            parts          = [],
            item;

        for (item of pendingReasoning) {
            if (item.isSyntheticId) syntheticParts.add(item.part);
            parts.push(item.part)
        }

        normalized.push({
            data: {
                createdAt: first.createdAt,
                id       : first.id,
                metadata : first.metadata,
                parentId : first.parentId,
                parts,
                role     : 'assistant',
                status   : 'complete'
            },
            flags: {
                hasCreatedAt         : first.createdAt !== null,
                hasMetadata          : Object.keys(first.metadata).length > 0,
                hasParentId          : first.parentId !== null,
                hasSnapshotInterrupts: false,
                hasSnapshotReasoning : true,
                hasStatus            : false
            },
            syntheticParts
        });

        incomingIds.add(first.id);
        pendingReasoning.length = 0
    }

    /**
     * @summary Normalizes an AG-UI snapshot message into canonical `Neo.chat.model.Message` field data and presence flags.
     * @param {Object}      message    Raw snapshot message entry
     * @param {Object|null} [ctx=null] Active batch context
     * @returns {Object} Normalized message envelope `{data, flags, syntheticParts}`
     * @protected
     */
    normalizeSnapshotMessage(message, ctx=null) {
        let me             = this,
            id             = message.id ?? me.nextId('msg', ctx),
            parts          = [],
            syntheticParts = new Set(),
            rawParts       = Array.isArray(message.parts)
                ? message.parts
                : (Array.isArray(message.content) ? message.content : null),
            args, i, item, part, tc;

        if (rawParts) {
            for (i = 0; i < rawParts.length; i++) {
                item = rawParts[i];

                if (item && typeof item === 'object') {
                    part = me.normalizeSnapshotPart({ctx, fallbackId: `${id}-part-${i}`, item});
                    parts.push(part);
                    if (item.id == null) syntheticParts.add(part)
                }
            }
        } else if (typeof message.content === 'string' && message.content.length > 0) {
            part = {id: `${id}-text`, text: message.content, type: 'text'};
            parts.push(part);
            syntheticParts.add(part)
        }

        if (Array.isArray(message.toolCalls)) {
            for (i = 0; i < message.toolCalls.length; i++) {
                tc   = message.toolCalls[i];
                args = tc.function?.arguments ?? tc.args ?? '';
                part = me.normalizeSnapshotPart({
                    ctx,
                    fallbackId: `${id}-tool-${i}`,
                    item      : {
                        ...tc,
                        args,
                        name  : tc.function?.name ?? tc.name ?? '',
                        status: tc.status || (tc.result != null ? 'done' : 'waiting'),
                        type  : 'toolCall'
                    }
                });
                parts.push(part);
                if (tc.id == null) syntheticParts.add(part)
            }
        }

        return {
            data: {
                createdAt: me.formatTimestamp(message.createdAt ?? message.timestamp ?? null),
                id,
                metadata : Neo.isObject(message.metadata) ? {...message.metadata} : {},
                parentId : message.parentId ?? message.parentMessageId ?? null,
                parts,
                role     : message.role || 'assistant',
                status   : message.status || 'complete'
            },
            flags: {
                hasCreatedAt         : message.createdAt !== undefined || message.timestamp !== undefined,
                hasMetadata          : message.metadata !== undefined,
                hasParentId          : message.parentId !== undefined || message.parentMessageId !== undefined,
                hasSnapshotInterrupts: parts.some(p => p.type === 'interrupt'),
                hasSnapshotReasoning : parts.some(p => p.type === 'reasoning'),
                hasStatus            : message.status !== undefined
            },
            syntheticParts
        }
    }

    /**
     * @summary Normalizes one part entry inside a `MESSAGES_SNAPSHOT` message, including multimodal `file` parts.
     * @param {Object}      data            Snapshot part payload
     * @param {Object|null} [data.ctx=null] Active batch context
     * @param {String}      data.fallbackId Fallback part ID when the entry omits `id`
     * @param {Object}      data.item       Raw snapshot part object
     * @returns {Object} Normalized part object
     * @protected
     */
    normalizeSnapshotPart({ctx=null, fallbackId, item}) {
        let me   = this,
            type = item.type,
            args, dataUrl, mimeType, rawData, source, url;

        if (
            type === 'file' ||
            type === 'binary' ||
            type === 'image' ||
            type === 'audio' ||
            type === 'video' ||
            type === 'document'
        ) {
            source   = Neo.isObject(item.source) ? item.source : null;
            mimeType = item.mimeType ?? source?.mimeType ?? null;
            rawData  = source?.type === 'data'
                ? (source.value ?? source.data ?? null)
                : (typeof item.data === 'string' ? item.data : null);
            dataUrl  = typeof rawData === 'string'
                ? (rawData.startsWith('data:') ? rawData : `data:${mimeType || 'application/octet-stream'};base64,${rawData}`)
                : null;
            url      = item.url
                ?? (source?.type === 'url' ? (source.value ?? source.url ?? null) : null)
                ?? dataUrl;

            return {
                id  : item.id ?? fallbackId,
                mimeType,
                name: item.name ?? item.filename ?? source?.name ?? source?.filename ?? null,
                size: item.size ?? source?.size ?? null,
                type: 'file',
                url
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
                metadata  : Neo.isObject(item.metadata) ? {...item.metadata} : null,
                name      : item.name ?? '',
                parsedArgs: item.parsedArgs !== undefined ? item.parsedArgs : me.parseToolArgs(args),
                result    : item.result ?? null,
                startedAt : me.formatTimestamp(item.startedAt ?? null),
                status    : item.status || 'done',
                type      : 'toolCall'
            }
        }

        if (type === 'interrupt') {
            return me.createInterruptPart({ctx, fallbackId, item})
        }

        return {...item}
    }

    /**
     * @summary Normalizes an AG-UI `role: 'reasoning'` snapshot message into a pending reasoning part entry.
     * @param {Object}      entry      Raw snapshot message with `role: 'reasoning'`
     * @param {Object|null} [ctx=null] Active batch context
     * @returns {Object} Pending reasoning wrapper `{createdAt, id, isSyntheticId, metadata, parentId, part}`
     * @protected
     */
    normalizeSnapshotReasoning(entry, ctx=null) {
        let me        = this,
            id        = entry.id ?? me.nextId('reasoning', ctx),
            startedAt = me.formatTimestamp(entry.startedAt ?? entry.createdAt ?? entry.timestamp ?? null),
            text      = '';

        if (typeof entry.content === 'string') {
            text = entry.content
        } else if (Array.isArray(entry.content)) {
            text = entry.content.map(item => typeof item === 'string' ? item : (item?.text ?? '')).join('')
        } else if (typeof entry.text === 'string') {
            text = entry.text
        }

        return {
            createdAt    : startedAt,
            id,
            isSyntheticId: entry.id == null,
            metadata     : Neo.isObject(entry.metadata) ? {...entry.metadata} : {},
            parentId     : entry.parentId ?? entry.parentMessageId ?? null,
            part         : {
                endedAt: me.formatTimestamp(entry.endedAt ?? null),
                id,
                startedAt,
                text,
                type   : 'reasoning'
            }
        }
    }

    /**
     * @summary Non-destructively reconciles {@link Neo.chat.EventReducer#store} with a `MESSAGES_SNAPSHOT` without ending the active run.
     * @param {Object} event AG-UI `MESSAGES_SNAPSHOT` event
     * @param {Object} ctx   Active batch context
     * @returns {void}
     * @protected
     */
    onMessagesSnapshot(event, ctx) {
        let me               = this,
            {store}          = me,
            rawMessages      = Array.isArray(event.messages) ? event.messages : [],
            normalized       = [],
            pendingReasoning = [],
            toolResults      = new Map(),
            incomingIds      = new Set(),
            toRemove         = [],
            i, insertAt, lastAssistantId, msg, part, rParts, rec, result, targetIndex;

        me.commitBatch(ctx);

        for (const entry of rawMessages) {
            if (!entry || typeof entry !== 'object') continue;

            if (entry.role === 'tool' && entry.toolCallId) {
                toolResults.set(entry.toolCallId, {
                    isError: Boolean(entry.isError || entry.error),
                    result : entry.content !== undefined ? entry.content : (entry.result ?? null)
                });
                continue
            }

            if (entry.role === 'reasoning') {
                pendingReasoning.push(me.normalizeSnapshotReasoning(entry, ctx));
                continue
            }

            msg = me.normalizeSnapshotMessage(entry, ctx);

            if (pendingReasoning.length > 0) {
                if (msg.data.role === 'assistant') {
                    insertAt = msg.data.parts.findIndex(item => item.type === 'text');
                    rParts   = [];

                    for (const item of pendingReasoning) {
                        if (item.isSyntheticId) msg.syntheticParts.add(item.part);
                        rParts.push(item.part)
                    }

                    msg.data.parts.splice(insertAt === -1 ? 0 : insertAt, 0, ...rParts);
                    msg.flags.hasSnapshotReasoning = true;

                    if (!msg.flags.hasCreatedAt && pendingReasoning[0].createdAt !== null) {
                        msg.fallbackCreatedAt = pendingReasoning[0].createdAt
                    }

                    pendingReasoning.length = 0
                } else {
                    me.flushPendingSnapshotReasoning({incomingIds, normalized, pendingReasoning})
                }
            }

            normalized.push(msg);
            incomingIds.add(msg.data.id)
        }

        me.flushPendingSnapshotReasoning({incomingIds, normalized, pendingReasoning});

        if (toolResults.size > 0) {
            for (const item of normalized) {
                for (part of item.data.parts) {
                    if (part.type === 'toolCall' && toolResults.has(part.id)) {
                        result      = toolResults.get(part.id);
                        part.result = result.result;
                        part.status = result.isError ? 'failed' : 'done'
                    }
                }
            }
        }

        let preservedCount = 0;

        for (i = 0; i < store.count; i++) {
            rec = store.getAt(i);

            if (rec && !incomingIds.has(rec.id)) {
                if (me.shouldPreserveSnapshotRecord(rec, incomingIds)) {
                    preservedCount++
                } else {
                    toRemove.push(rec)
                }
            }
        }

        if (toRemove.length > 0) store.remove(toRemove);

        lastAssistantId = null;

        for (targetIndex = 0; targetIndex < normalized.length; targetIndex++) {
            msg = normalized[targetIndex];
            me.reconcileSnapshotMessage(msg, preservedCount > 0 ? null : targetIndex);
            if (msg.data.role === 'assistant') lastAssistantId = msg.data.id
        }

        me.syncSnapshotState({incomingIds, lastAssistantId, normalized})
    }

    /**
     * @summary Reconciles one normalized snapshot message envelope against {@link Neo.chat.EventReducer#store}, preserving omitted fields and part identity.
     * @param {Object}      msg         Normalized message envelope `{data, flags, syntheticParts, fallbackCreatedAt}`
     * @param {Number|null} targetIndex Desired index inside the message store, or `null` to append without moving preserved records
     * @returns {void}
     * @protected
     */
    reconcileSnapshotMessage(msg, targetIndex) {
        let me                            = this,
            {store}                       = me,
            {data, flags, syntheticParts} = msg,
            existing                      = store.get(data.id),
            matchedPrev                   = new Set(),
            currentIndex, existingParts, firstText, i, kept, part, patch, prev, sameRefs;

        if (!existing) {
            if (!flags.hasCreatedAt && msg.fallbackCreatedAt !== undefined) {
                data.createdAt = msg.fallbackCreatedAt
            }

            if (targetIndex === null) store.add(data);
            else store.insert(targetIndex, data);
            return
        }

        if (!flags.hasCreatedAt) data.createdAt = existing.createdAt;
        if (!flags.hasMetadata)  data.metadata  = existing.metadata;
        if (!flags.hasParentId)  data.parentId  = existing.parentId;
        if (!flags.hasStatus)    data.status    = existing.status;

        existingParts = Array.isArray(existing.parts) ? existing.parts : [];

        if (!flags.hasSnapshotReasoning) {
            kept = existingParts.filter(item => item.type === 'reasoning');

            if (kept.length > 0) {
                firstText = data.parts.findIndex(item => item.type === 'text');
                data.parts.splice(firstText === -1 ? 0 : firstText, 0, ...kept);
                kept.forEach(item => matchedPrev.add(item))
            }
        }

        if (!flags.hasSnapshotInterrupts) {
            kept = existingParts.filter(item => item.type === 'interrupt');

            if (kept.length > 0) {
                data.parts.push(...kept);
                kept.forEach(item => matchedPrev.add(item))
            }
        }

        for (i = 0; i < data.parts.length; i++) {
            part = data.parts[i];
            if (matchedPrev.has(part)) continue;

            prev = syntheticParts.has(part)
                ? existingParts.find(item => !matchedPrev.has(item) && item.type === part.type)
                : existingParts.find(item => !matchedPrev.has(item) && item.id != null && item.id === part.id);

            if (prev) {
                matchedPrev.add(prev);
                if (syntheticParts.has(part)) part.id = prev.id;

                if (part.type === 'reasoning' || part.type === 'toolCall') {
                    if (part.startedAt === null) part.startedAt = prev.startedAt;
                    if (part.endedAt   === null) part.endedAt   = prev.endedAt;
                    if (part.type === 'toolCall' && part.metadata === null) part.metadata = prev.metadata
                }

                if (Neo.isEqual(prev, part)) data.parts[i] = prev
            }
        }

        patch = null;

        for (const field of ['createdAt', 'metadata', 'parentId', 'parts', 'role', 'status']) {
            if (field === 'parts') {
                sameRefs = existingParts.length === data.parts.length
                    && existingParts.every((item, idx) => item === data.parts[idx]);

                if (!sameRefs && !Neo.isEqual(existingParts, data.parts)) {
                    (patch ??= {}).parts = data.parts
                }
            } else if (!Neo.isEqual(existing[field], data[field])) {
                (patch ??= {})[field] = data[field]
            }
        }

        if (patch) existing.set(patch);

        if (targetIndex !== null) {
            currentIndex = store.indexOf(existing);
            if (currentIndex !== -1 && currentIndex !== targetIndex) store.move(currentIndex, targetIndex)
        }
    }

    /**
     * @summary Returns true when an existing store record absent from a `MESSAGES_SNAPSHOT` should stay in the store.
     * @param {Neo.chat.model.Message} record      Store record omitted from the snapshot
     * @param {Set<String>}            incomingIds Message IDs present in the snapshot
     * @returns {Boolean} True to preserve the record instead of removing it
     * @protected
     */
    shouldPreserveSnapshotRecord(record, incomingIds) {
        return Boolean(this.preservedMessageIds?.has(record.id))
    }
}

export default Neo.setupClass(EventReducerSnapshot);
