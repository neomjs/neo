import Base          from '../core/Base.mjs';
import RecordFactory from './RecordFactory.mjs';
import StoreOffline  from './StoreOffline.mjs';

/**
 * @summary Explicit `409 Conflict` resolution policies, safe live-store ACK reconciliation, and saved-row write-through
 * helpers mixed into {@link Neo.data.Outbox}.
 *
 * Handles HTTP `409 Conflict` rejections from {@link Neo.data.connection.Fetch} (`{status: 409, data: {serverRecord}}`)
 * under three built-in policies (`'reject-conflict'`, `'server-wins'`, `'client-wins'`) or an asynchronous custom
 * resolver function, preserving already-acknowledged sibling receipts on partial-batch conflicts and emitting structured
 * `conflict` events. Reconciles canonical server baselines into the live {@link Neo.data.Store} under
 * `origin: 'sync'` while protecting any fields touched by newer un-acknowledged local edits, and builds reconciled
 * baseline updates for atomic persistence into saved IndexedDB rows via {@link Neo.data.OfflineJournal#markAcked}.
 *
 * @class Neo.data.OutboxConflicts
 * @extends Neo.core.Base
 */
class OutboxConflicts extends Base {
    /**
     * Fires when a record dispatch encounters an HTTP `409 Conflict` under any conflict policy or custom resolver.
     * @event conflict
     * @param {Object}      data
     * @param {Array}       data.appliedKeys    Keys of sibling records in the entry already acknowledged before conflict
     * @param {Array}       data.conflictedKeys Keys of conflicted record(s)
     * @param {Object}      data.entry          Detached clone of the journal entry
     * @param {Object}      data.localRecord    Detached snapshot of the local record state
     * @param {String}      data.policy         Active policy (`'reject-conflict' | 'server-wins' | 'client-wins' | 'custom'`)
     * @param {Object}      data.record         Detached clone of the conflicted `{key, before, after}` record delta
     * @param {String}      data.requestOpId    Per-record idempotency key
     * @param {String}      data.resolution     Executed resolution (`'reject-conflict' | 'server-wins' | 'client-wins' | 'custom-merge'`)
     * @param {Object|null} data.serverRecord   Detached clone of the authoritative server record from the `409` payload
     */

    /**
     * Built-in conflict policy identifiers accepted by {@link #conflictPolicy_}.
     * @member {Set<String>} validConflictPolicies
     * @protected
     * @static
     */
    static validConflictPolicies = new Set(['client-wins', 'reject-conflict', 'server-wins'])

    static config = {
        /**
         * @member {String} className='Neo.data.OutboxConflicts'
         * @protected
         */
        className: 'Neo.data.OutboxConflicts',
        /**
         * Policy controlling `409 Conflict` handling: `'reject-conflict'` (default), `'server-wins'`, `'client-wins'`,
         * or a sync/async resolver function `(ctx) => 'reject-conflict' | 'server-wins' | 'client-wins' | {resolution, changes?, record?}`.
         * @member {String|Function} conflictPolicy_='reject-conflict'
         * @reactive
         */
        conflictPolicy_: 'reject-conflict',
        /**
         * Maximum number of re-dispatch attempts performed for `'client-wins'` or custom-merge resolutions before
         * falling back to `'reject-conflict'` on persistent concurrent server mutations.
         * @member {Number} maxConflictRetries_=3
         * @reactive
         */
        maxConflictRetries_: 3,
        /**
         * Optional IndexedDB object store name holding saved local rows on the journal's database.
         * Defaults to `journal.recordsStoreName`, or auto-detects `store.pipeline.connection.storeName` when
         * the store's pipeline shares the journal's IndexedDB database.
         * @member {String|null} recordsStoreName_=null
         * @reactive
         */
        recordsStoreName_: null,
        /**
         * Optional live `Neo.data.Store` target for `origin: 'sync'` ACK baseline and `'server-wins'` reconciliation.
         * Defaults to `journal.store` when omitted.
         * @member {Neo.data.Store|null} store_=null
         * @reactive
         */
        store_: null
    }

    /**
     * @summary Applies canonical server fields from an ACK payload to the live Store under `origin: 'sync'` without
     * clobbering fields touched by newer pending local journal entries.
     * @param {Object}        data
     * @param {Object|null}   [data.binding=null]        Immutable delivery binding snapshot
     * @param {Object}        data.entry                 Journal entry being acknowledged
     * @param {*}             data.payload               Unwrapped ACK response payload
     * @param {Object[]|null} [data.pendingEntries=null] Optional pre-read pending journal entries
     * @param {Object}        data.record                Acknowledged `{key, before, after}` record delta
     * @param {String}        data.requestOpId           Per-record idempotency key
     * @returns {Promise<{appliedFields: String[], skippedFields: String[]}>}
     * @protected
     */
    async applyAckBaseline({binding=null, entry, payload, pendingEntries=null, record, requestOpId}) {
        let serverRecord = Neo.isObject(payload?.serverRecord) ? payload.serverRecord : null;

        if (!serverRecord) {
            return {appliedFields: [], skippedFields: []}
        }

        return this.applyServerRecordToStore({
            binding,
            entry,
            key: record.key,
            pendingEntries,
            serverRecord
        })
    }

    /**
     * @summary Writes non-protected canonical fields from `serverRecord` onto the live Store row under `origin: 'sync'`.
     * @param {Object}        data
     * @param {Object|null}   [data.binding=null]        Immutable delivery binding snapshot
     * @param {Object}        data.entry                 Journal entry establishing the `seq` watermark
     * @param {Number|String} data.key                   Target record key
     * @param {Object[]|null} [data.pendingEntries=null] Optional pre-read pending journal entries
     * @param {Object|null}   data.serverRecord          Authoritative server record fields
     * @returns {Promise<{appliedFields: String[], skippedFields: String[]}>}
     * @protected
     */
    async applyServerRecordToStore({binding=null, entry, key, pendingEntries=null, serverRecord}) {
        let me    = this,
            store = me.getTargetStore(binding);

        if (!store || store.isDestroyed || !Neo.isObject(serverRecord)) {
            return {appliedFields: [], skippedFields: []}
        }

        let journal = binding?.journal || me.journal,
            entries = Array.isArray(pendingEntries)
                ? pendingEntries
                : (journal && !journal.isDestroyed ? await journal.getPendingEntries() : []);

        if (me.isDestroyed || store.isDestroyed || (binding && !me.isJournalBindingCurrent(binding))) {
            return {appliedFields: [], skippedFields: []}
        }

        let canonicalKey = typeof store.getCanonicalKey === 'function' ? store.getCanonicalKey(key) : key,
            row          = typeof store.getRow === 'function' ? store.getRow(canonicalKey) : store.get?.(canonicalKey);

        if (row === undefined || row === null) {
            return {appliedFields: [], skippedFields: []}
        }

        let protectedFields = me.getPendingTouchedFields({entry, key, pendingEntries: entries}),
            keyProperty     = typeof store.getKeyProperty === 'function' ? store.getKeyProperty() : 'id',
            {model}         = store,
            isRawRow        = !RecordFactory.isRecord(row),
            candidateKeys   = Object.keys(serverRecord).filter(name => name !== keyProperty),
            currentValues   = StoreOffline.readRowValues(row, candidateKeys),
            appliedFields   = [],
            skippedFields   = [],
            values          = {};

        for (let name of candidateKeys) {
            let field = model?.getField?.(name);

            if (model && (!field || field.calculate)) {
                continue
            }

            if (protectedFields.has(name)) {
                skippedFields.push(name);
                continue
            }

            let nextValue = Neo.clone(serverRecord[name], true);

            if (isRawRow && typeof nextValue === 'string' && model?.getFieldType?.(name) === 'date') {
                let date = new Date(nextValue);

                if (date.toJSON() === nextValue) {
                    nextValue = date
                }
            }

            if (!Neo.isEqual(currentValues[name], nextValue)) {
                values[name] = nextValue;
                appliedFields.push(name)
            }
        }

        if (appliedFields.length > 0) {
            store.runWithWriteOrigin('sync', () => {
                let {errors} = store.updateRows([{key: canonicalKey, values}]);

                errors?.forEach(error => Neo.logError(error))
            })
        }

        return {appliedFields, skippedFields}
    }

    /**
     * @summary Validates {@link #conflictPolicy_} against the built-in enum or a resolver function.
     * @param {String|Function} value    Proposed conflict policy or resolver function
     * @param {String|Function} oldValue Previous conflict policy
     * @returns {String|Function}
     * @protected
     */
    beforeSetConflictPolicy(value, oldValue) {
        if (typeof value === 'function' || OutboxConflicts.validConflictPolicies.has(value)) {
            return value
        }

        throw new TypeError(
            `${this.className}: invalid conflictPolicy "${value}". Expected 'reject-conflict', 'server-wins', 'client-wins', or a resolver function.`
        )
    }

    /**
     * @summary Validates and clamps {@link #maxConflictRetries_} to a positive integer.
     * @param {Number} value    Proposed retry limit
     * @param {Number} oldValue Previous retry limit
     * @returns {Number}
     * @protected
     */
    beforeSetMaxConflictRetries(value, oldValue) {
        return Number.isFinite(value) ? Math.max(1, Math.floor(value)) : (oldValue ?? 3)
    }

    /**
     * @summary Builds ordered saved-row baseline updates from settled dispatch-plan receipts and journal deltas.
     * @param {Object}      data
     * @param {Object|null} [data.binding=null] Immutable delivery binding snapshot
     * @param {Object}      data.entry          Settled journal entry
     * @param {Object|null} [data.plan=null]    Settled per-record dispatch plan
     * @returns {Object[]} Ordered `[{fields, key, serverRecord}]` updates
     * @protected
     */
    buildAckRecordUpdates({binding=null, entry, plan=null}) {
        let records = Array.isArray(entry?.records) ? entry.records : [],
            updates = [];

        for (let i = 0; i < records.length; i++) {
            let record       = records[i],
                member       = plan?.records?.[i] || null,
                receipt      = member?.receipt || null,
                serverRecord = Neo.isObject(receipt?.serverRecord) ? Neo.clone(receipt.serverRecord, true) : null,
                fields;

            if (member?.resolution === 'server-wins' && serverRecord) {
                fields = serverRecord
            } else if (serverRecord) {
                fields = {
                    ...(Neo.isObject(record.after) ? record.after : {}),
                    ...(Neo.isObject(member?.appliedChanges) ? member.appliedChanges : {}),
                    ...serverRecord
                }
            } else {
                fields = {
                    ...(Neo.isObject(record.after) ? record.after : {}),
                    ...(Neo.isObject(member?.appliedChanges) ? member.appliedChanges : {})
                }
            }

            updates.push({
                fields: Neo.clone(fields, true),
                key   : record.key,
                serverRecord
            })
        }

        return updates
    }

    /**
     * @summary Constructs a refreshed `expectedBefore` map from `serverRecord` for every field in `changes` and `record.before`.
     * @param {Object} data
     * @param {Object} data.changes      Outgoing field mutations
     * @param {Object} data.record       Original journal record delta
     * @param {Object} data.serverRecord Current authoritative server record from `409.data.serverRecord`
     * @returns {Object}
     * @protected
     */
    buildConflictExpectedBefore({changes, record, serverRecord}) {
        let fieldNames     = new Set([...Object.keys(record?.before || {}), ...Object.keys(changes || {})]),
            expectedBefore = {};

        for (let name of fieldNames) {
            if (Object.hasOwn(serverRecord, name)) {
                expectedBefore[name] = Neo.clone(serverRecord[name], true)
            }
        }

        return expectedBefore
    }

    /**
     * @summary Builds a detached snapshot of the local record for `conflict` events and custom resolvers.
     * @param {Object}      data
     * @param {Object|null} [data.binding=null] Immutable delivery binding snapshot
     * @param {Object}      data.record         Conflicted `{key, before, after}` journal record delta
     * @returns {Object}
     * @protected
     */
    buildLocalConflictRecord({binding=null, record}) {
        let store       = this.getTargetStore(binding),
            keyProperty = typeof store?.getKeyProperty === 'function' ? store.getKeyProperty() : 'id';

        if (store && !store.isDestroyed) {
            let canonicalKey = typeof store.getCanonicalKey === 'function' ? store.getCanonicalKey(record.key) : record.key,
                row          = typeof store.getRow === 'function' ? store.getRow(canonicalKey) : store.get?.(canonicalKey);

            if (row !== undefined && row !== null) {
                let raw = typeof row.toJSON === 'function' ? row.toJSON() : row;

                return Neo.clone(raw, true)
            }
        }

        return Neo.clone({
            [keyProperty]: record.key,
            ...(Neo.isObject(record.before) ? record.before : {}),
            ...(Neo.isObject(record.after)  ? record.after  : {})
        }, true)
    }

    /**
     * @summary Fires the structured `conflict` event with detached payloads isolated from listener exceptions.
     * @param {Object}      data
     * @param {Array}       data.appliedKeys
     * @param {Array}       data.conflictedKeys
     * @param {Object}      data.entry
     * @param {Object}      data.localRecord
     * @param {String}      data.policy
     * @param {Object}      data.record
     * @param {String}      data.requestOpId
     * @param {String}      data.resolution
     * @param {Object|null} data.serverRecord
     * @protected
     */
    emitConflict({appliedKeys, conflictedKeys, entry, localRecord, policy, record, requestOpId, resolution, serverRecord}) {
        let me = this;

        if (!me.isDestroyed) {
            try {
                me.fire('conflict', {
                    appliedKeys   : Neo.clone(appliedKeys, true),
                    conflictedKeys: Neo.clone(conflictedKeys, true),
                    entry         : entry        ? Neo.clone(entry, true)        : entry,
                    localRecord   : localRecord  ? Neo.clone(localRecord, true)  : localRecord,
                    policy,
                    record        : record       ? Neo.clone(record, true)       : record,
                    requestOpId,
                    resolution,
                    serverRecord  : serverRecord ? Neo.clone(serverRecord, true) : serverRecord
                })
            } catch (observerError) {
                Neo.logError(observerError)
            }
        }
    }

    /**
     * @summary Executes bounded `'client-wins'` or custom-merge re-dispatches with `expectedBefore` refreshed from each `409.data.serverRecord`.
     * @param {Object}      data
     * @param {Number}      data.ackedRecords
     * @param {Array}       data.appliedKeys
     * @param {Object|null} data.binding
     * @param {Object}      data.changes
     * @param {String|null} data.claimToken
     * @param {Array}       data.conflictedKeys
     * @param {Object}      data.entry
     * @param {*}           data.error
     * @param {Number}      data.expectedRevision
     * @param {Object}      data.localRecord
     * @param {Number}      data.memberIndex
     * @param {Object}      data.plan
     * @param {String}      data.policy
     * @param {Object}      data.record
     * @param {String}      data.resolution
     * @param {Object}      data.serverRecord
     * @returns {Promise<Object>}
     * @protected
     */
    async executeClientWinsRetry({
        ackedRecords,
        appliedKeys,
        binding,
        changes,
        claimToken,
        conflictedKeys,
        entry,
        error,
        expectedRevision,
        localRecord,
        memberIndex,
        plan,
        policy,
        record,
        resolution,
        serverRecord
    }) {
        let me              = this,
            member          = plan.records[memberIndex],
            maxRetries      = me.maxConflictRetries,
            latestError     = error,
            latestServer    = serverRecord,
            outgoingChanges = Neo.clone(changes, true);

        for (let attempt = 0; attempt < maxRetries; attempt++) {
            if (!me.isBindingActive(binding)) {
                let releasePatch = {attemptCount: Math.max(0, (member.attemptCount || 1) - 1), claimToken: null, leaseAt: null, state: 'pending'};

                try {
                    await me.updateMemberState({binding, claimToken, expectedRevision, memberIndex, patch: releasePatch, plan, releaseLease: true})
                } catch (releaseError) {
                    Neo.logError(releaseError)
                }

                return {ackedRecords, status: me.getInactiveStatus()}
            }

            let expectedBefore = me.buildConflictExpectedBefore({changes: outgoingChanges, record, serverRecord: latestServer}),
                retryRecord    = {...record, after: outgoingChanges, before: expectedBefore},
                response;

            me.inFlightCount = me.inFlightCount + 1;

            try {
                response = await me.dispatchRecord({binding, entry, record: retryRecord, requestOpId: member.requestOpId})
            } catch (retryError) {
                if (!me.isDestroyed) me.inFlightCount = Math.max(0, me.inFlightCount - 1);

                let retryStatus = Number.isInteger(retryError?.status) ? retryError.status : null;

                if (retryStatus === 409 && Neo.isObject(retryError?.data?.serverRecord)) {
                    latestError  = retryError;
                    latestServer = Neo.clone(retryError.data.serverRecord, true);
                    continue
                }

                if (retryStatus === 409) {
                    latestError = retryError;
                    break
                }

                return me.handleDispatchError({
                    ackedRecords,
                    binding,
                    claimToken,
                    entry,
                    error: retryError,
                    expectedRevision,
                    memberIndex,
                    plan,
                    record
                })
            }

            if (!me.isDestroyed) me.inFlightCount = Math.max(0, me.inFlightCount - 1);

            let payload = Neo.isObject(response) && Object.hasOwn(response, 'data') ? response.data : response;

            if (!me.validateAck({entry, payload, record, requestOpId: member.requestOpId})) {
                let mismatchError = new Error(`${me.className}: ACK mismatch for key "${record.key}" and opId "${member.requestOpId}"`),
                    failCommitted = true,
                    failPatch     = {claimToken: null, lastError: {code: 'NEO_OUTBOX_ACK_MISMATCH', message: mismatchError.message}, leaseAt: null, state: 'failed'};

                mismatchError.code = 'NEO_OUTBOX_ACK_MISMATCH';

                try {
                    failCommitted = (await me.updateMemberState({binding, claimToken, expectedRevision, memberIndex, patch: failPatch, plan})).committed
                } catch (storageError) {
                    Neo.logError(storageError)
                }

                if (!failCommitted) return {ackedRecords, status: 'stale'};

                me.reportBindingError({
                    binding, code: 'NEO_OUTBOX_ACK_MISMATCH', entry, error: mismatchError, record, requestOpId: member.requestOpId, status: response?.status ?? 200
                });

                return {ackedRecords, status: me.isDestroyed ? 'destroyed' : 'error'}
            }

            let ackPatch = {
                    ackedAt       : Date.now(),
                    appliedChanges: Neo.clone(outgoingChanges, true),
                    claimToken    : null,
                    lastError     : null,
                    leaseAt       : null,
                    receipt       : Neo.clone(payload, true),
                    resolution,
                    state         : 'acked'
                },
                ackSave;

            try {
                ackSave = await me.updateMemberState({binding, claimToken, expectedRevision, memberIndex, patch: ackPatch, plan})
            } catch (storageError) {
                me.reportBindingError({binding, code: 'NEO_OUTBOX_STORAGE_ERROR', entry, error: storageError, record, requestOpId: member.requestOpId});
                return {ackedRecords, status: 'error'}
            }

            if (!ackSave.committed) return {ackedRecords, status: 'stale'};

            await me.applyAckBaseline({binding, entry, payload, record, requestOpId: member.requestOpId});

            if (me.isDestroyed || !me.isDeliveryTargetCurrent(binding)) {
                return {ackedRecords: ackedRecords + 1, status: me.isDestroyed ? 'destroyed' : 'rebound'}
            }

            me.emitConflict({
                appliedKeys,
                conflictedKeys,
                entry,
                localRecord,
                policy,
                record,
                requestOpId : member.requestOpId,
                resolution,
                serverRecord: latestServer
            });

            try {
                me.fire('recordAcked', {
                    entry      : Neo.clone(entry, true),
                    receipt    : Neo.clone(payload, true),
                    record     : Neo.clone(record, true),
                    requestOpId: member.requestOpId
                })
            } catch (observerError) {
                Neo.logError(observerError)
            }

            return {ackedRecords: ackedRecords + 1, plan: ackSave.plan, resolved: true, status: 'resolved'}
        }

        return me.rejectConflictMember({
            ackedRecords,
            appliedKeys,
            binding,
            claimToken,
            conflictedKeys,
            entry,
            error       : latestError,
            expectedRevision,
            localRecord,
            memberIndex,
            plan,
            policy,
            record,
            serverRecord: latestServer
        })
    }

    /**
     * @summary Returns the canonical policy label for event payloads (`'custom'` when a resolver function is configured).
     * @returns {String}
     * @protected
     */
    getConflictPolicyName() {
        return typeof this.conflictPolicy === 'function' ? 'custom' : this.conflictPolicy
    }

    /**
     * @summary Collects all field names touched by pending journal entries strictly newer than `entry.seq` for `key`.
     * @param {Object}        data
     * @param {Object}        data.entry             Current journal entry being acknowledged or reconciled
     * @param {Number|String} data.key               Target record key
     * @param {Object[]}      [data.pendingEntries=[]] Current pending journal entries
     * @returns {Set<String>}
     * @protected
     */
    getPendingTouchedFields({entry, key, pendingEntries=[]}) {
        let entrySeq = Number.isFinite(entry?.seq) ? entry.seq : -1,
            keyStr   = String(key),
            touched  = new Set();

        for (let pending of pendingEntries || []) {
            if (!pending || pending.opId === entry?.opId) continue;
            if (!Number.isFinite(pending.seq) || pending.seq <= entrySeq) continue;

            for (let rec of pending.records || []) {
                if (!rec || String(rec.key) !== keyStr) continue;

                Object.keys(rec.before || {}).forEach(name => touched.add(name));
                Object.keys(rec.after  || {}).forEach(name => touched.add(name))
            }
        }

        return touched
    }

    /**
     * @summary Resolves the live `Neo.data.Store` associated with this outbox or its bound journal.
     * @param {Object|null} [binding=null] Immutable delivery binding snapshot
     * @returns {Neo.data.Store|null}
     * @protected
     */
    getTargetStore(binding=null) {
        return this.store || binding?.journal?.store || this.journal?.store || null
    }

    /**
     * @summary Orchestrates `409 Conflict` handling across `'reject-conflict'`, `'server-wins'`, `'client-wins'`,
     * and custom sync/async resolver functions while preserving already-acked sibling receipts.
     * @param {Object}      data
     * @param {Number}      data.ackedRecords
     * @param {Object|null} [data.binding=null]
     * @param {String|null} [data.claimToken=null]
     * @param {Object}      data.entry
     * @param {*}           data.error
     * @param {Number}      data.expectedRevision
     * @param {Number}      data.memberIndex
     * @param {Object}      data.plan
     * @param {Object}      data.record
     * @returns {Promise<{ackedRecords: Number, plan?: Object, resolved?: Boolean, retryDelayMs?: Number, status: String}>}
     * @protected
     */
    async handleConflict({ackedRecords, binding=null, claimToken=null, entry, error, expectedRevision, memberIndex, plan, record}) {
        let me             = this,
            member         = plan.records[memberIndex],
            policy         = me.getConflictPolicyName(),
            serverRecord   = Neo.isObject(error?.data?.serverRecord) ? Neo.clone(error.data.serverRecord, true) : null,
            localRecord    = me.buildLocalConflictRecord({binding, record}),
            appliedKeys    = plan.records.filter(item => item?.state === 'acked').map(item => item.key),
            conflictedKeys = [record.key],
            rawResolution  = null,
            resolverError  = null;

        try {
            rawResolution = await me.resolveConflict({
                appliedKeys   : Neo.clone(appliedKeys, true),
                binding,
                conflictedKeys: Neo.clone(conflictedKeys, true),
                entry         : Neo.clone(entry, true),
                error,
                localRecord   : Neo.clone(localRecord, true),
                memberIndex,
                plan          : Neo.clone(plan, true),
                record        : Neo.clone(record, true),
                requestOpId   : member.requestOpId,
                serverRecord  : serverRecord ? Neo.clone(serverRecord, true) : null
            })
        } catch (err) {
            resolverError = err
        }

        if (me.isDestroyed || (binding && !me.isBindingActive(binding))) {
            if (!me.isDestroyed && binding && me.isJournalBindingCurrent(binding)) {
                let releasePatch = {attemptCount: Math.max(0, (member.attemptCount || 1) - 1), claimToken: null, leaseAt: null, state: 'pending'};

                try {
                    await me.updateMemberState({binding, claimToken, expectedRevision, memberIndex, patch: releasePatch, plan, releaseLease: true})
                } catch (releaseError) {
                    Neo.logError(releaseError)
                }
            }

            return {ackedRecords, status: me.getInactiveStatus()}
        }

        let normalized = resolverError
            ? {changes: null, resolution: 'reject-conflict'}
            : me.normalizeConflictResolution({error, raw: rawResolution, record, serverRecord});

        if (normalized.resolution === 'server-wins' && serverRecord) {
            let receipt = {
                    key         : record.key,
                    opId        : member.requestOpId,
                    resolution  : 'server-wins',
                    revision    : error?.data?.revision ?? null,
                    serverRecord: Neo.clone(serverRecord, true)
                },
                ackPatch = {
                    ackedAt   : Date.now(),
                    claimToken: null,
                    lastError : null,
                    leaseAt   : null,
                    receipt,
                    resolution: 'server-wins',
                    state     : 'acked'
                },
                ackSave;

            try {
                ackSave = await me.updateMemberState({binding, claimToken, expectedRevision, memberIndex, patch: ackPatch, plan})
            } catch (storageError) {
                me.reportBindingError({binding, code: 'NEO_OUTBOX_STORAGE_ERROR', entry, error: storageError, record, requestOpId: member.requestOpId});
                return {ackedRecords, status: 'error'}
            }

            if (!ackSave.committed) return {ackedRecords, status: 'stale'};

            await me.applyServerRecordToStore({binding, entry, key: record.key, serverRecord});

            if (me.isDestroyed || (binding && !me.isDeliveryTargetCurrent(binding))) {
                return {ackedRecords: ackedRecords + 1, status: me.isDestroyed ? 'destroyed' : 'rebound'}
            }

            me.emitConflict({
                appliedKeys,
                conflictedKeys,
                entry,
                localRecord,
                policy,
                record,
                requestOpId: member.requestOpId,
                resolution : 'server-wins',
                serverRecord
            });

            try {
                me.fire('recordAcked', {
                    entry      : Neo.clone(entry, true),
                    receipt    : Neo.clone(receipt, true),
                    record     : Neo.clone(record, true),
                    requestOpId: member.requestOpId
                })
            } catch (observerError) {
                Neo.logError(observerError)
            }

            return {ackedRecords: ackedRecords + 1, plan: ackSave.plan, resolved: true, status: 'resolved'}
        }

        if ((normalized.resolution === 'client-wins' || normalized.resolution === 'custom-merge') && serverRecord) {
            return me.executeClientWinsRetry({
                ackedRecords,
                appliedKeys,
                binding,
                changes   : normalized.changes || record.after || {},
                claimToken,
                conflictedKeys,
                entry,
                error,
                expectedRevision,
                localRecord,
                memberIndex,
                plan,
                policy,
                record,
                resolution: normalized.resolution,
                serverRecord
            })
        }

        return me.rejectConflictMember({
            ackedRecords,
            appliedKeys,
            binding,
            claimToken,
            conflictedKeys,
            entry,
            error       : resolverError || error,
            expectedRevision,
            localRecord,
            memberIndex,
            plan,
            policy,
            record,
            serverRecord
        })
    }

    /**
     * @summary Normalizes the return value of {@link #resolveConflict} into a deterministic `{changes, resolution}` directive.
     * @param {Object}      data
     * @param {*}           data.error
     * @param {*}           data.raw          Raw policy string or resolver result
     * @param {Object}      data.record       Conflicted `{key, before, after}` delta
     * @param {Object|null} data.serverRecord Server record from `409.data.serverRecord`
     * @returns {{changes: Object|null, resolution: String}}
     * @protected
     */
    normalizeConflictResolution({error, raw, record, serverRecord}) {
        if (typeof raw === 'string') {
            if (raw === 'server-wins' || raw === 'client-wins') {
                return serverRecord
                    ? {changes: raw === 'client-wins' ? Neo.clone(record.after || {}, true) : null, resolution: raw}
                    : {changes: null, resolution: 'reject-conflict'}
            }

            return {changes: null, resolution: 'reject-conflict'}
        }

        if (Neo.isObject(raw)) {
            let res    = raw.resolution,
                merged = Neo.isObject(raw.changes) ? raw.changes : Neo.isObject(raw.record) ? raw.record : null;

            if (res === 'reject-conflict') {
                return {changes: null, resolution: 'reject-conflict'}
            }

            if (res === 'server-wins') {
                return serverRecord ? {changes: null, resolution: 'server-wins'} : {changes: null, resolution: 'reject-conflict'}
            }

            if (merged && Object.keys(merged).length > 0 && (!res || res === 'client-wins' || res === 'custom-merge' || res === 'merge')) {
                return serverRecord
                    ? {changes: Neo.clone(merged, true), resolution: 'custom-merge'}
                    : {changes: null, resolution: 'reject-conflict'}
            }

            if (res === 'client-wins') {
                return serverRecord
                    ? {changes: Neo.clone(record.after || {}, true), resolution: 'client-wins'}
                    : {changes: null, resolution: 'reject-conflict'}
            }
        }

        return {changes: null, resolution: 'reject-conflict'}
    }

    /**
     * @summary Marks the conflicted member `'conflict'`, preserves already-acked sibling receipts, emits `conflict`,
     * and transitions the outbox into `'error'` with `syncError`.
     * @param {Object}      data
     * @param {Number}      data.ackedRecords
     * @param {Array}       data.appliedKeys
     * @param {Object|null} data.binding
     * @param {String|null} data.claimToken
     * @param {Array}       data.conflictedKeys
     * @param {Object}      data.entry
     * @param {*}           data.error
     * @param {Number}      data.expectedRevision
     * @param {Object}      data.localRecord
     * @param {Number}      data.memberIndex
     * @param {Object}      data.plan
     * @param {String}      data.policy
     * @param {Object}      data.record
     * @param {Object|null} data.serverRecord
     * @returns {Promise<{ackedRecords: Number, status: String}>}
     * @protected
     */
    async rejectConflictMember({
        ackedRecords,
        appliedKeys,
        binding,
        claimToken,
        conflictedKeys,
        entry,
        error,
        expectedRevision,
        localRecord,
        memberIndex,
        plan,
        policy,
        record,
        serverRecord
    }) {
        let me        = this,
            member    = plan.records[memberIndex],
            committed = true,
            patch     = {
                claimToken: null,
                lastError : {
                    code        : 'NEO_OUTBOX_CONFLICT',
                    message     : error?.message || error?.statusText || String(error),
                    serverRecord: serverRecord ? Neo.clone(serverRecord, true) : null,
                    status      : 409
                },
                leaseAt: null,
                state  : 'conflict'
            };

        try {
            committed = (await me.updateMemberState({binding, claimToken, expectedRevision, memberIndex, patch, plan})).committed
        } catch (storageError) {
            Neo.logError(storageError)
        }

        if (!committed) return {ackedRecords, status: 'stale'};
        if (me.isDestroyed) return {ackedRecords, status: 'destroyed'};
        if (binding && !me.isDeliveryTargetCurrent(binding)) return {ackedRecords, status: 'rebound'};

        me.emitConflict({
            appliedKeys,
            conflictedKeys,
            entry,
            localRecord,
            policy,
            record,
            requestOpId: member.requestOpId,
            resolution : 'reject-conflict',
            serverRecord
        });

        me.reportBindingError({
            binding,
            code       : 'NEO_OUTBOX_CONFLICT',
            entry,
            error,
            record,
            requestOpId: member.requestOpId,
            status     : 409
        });

        return {ackedRecords, status: 'error'}
    }

    /**
     * @summary Evaluates the active {@link #conflictPolicy_} for a `409 Conflict` event.
     * Subclasses may override this hook to customize conflict resolution without replacing the dispatch pipeline.
     * @param {Object}      data
     * @param {Array}       data.appliedKeys
     * @param {Object|null} data.binding
     * @param {Array}       data.conflictedKeys
     * @param {Object}      data.entry
     * @param {*}           data.error
     * @param {Object}      data.localRecord
     * @param {Number}      data.memberIndex
     * @param {Object}      data.plan
     * @param {Object}      data.record
     * @param {String}      data.requestOpId
     * @param {Object|null} data.serverRecord
     * @returns {Promise<String|Object>|String|Object}
     * @protected
     */
    resolveConflict({appliedKeys, binding, conflictedKeys, entry, error, localRecord, memberIndex, plan, record, requestOpId, serverRecord}) {
        let policy = this.conflictPolicy;

        if (typeof policy === 'function') {
            return policy({
                appliedKeys,
                conflictedKeys,
                entry,
                error,
                localRecord,
                memberIndex,
                plan,
                record,
                requestOpId,
                serverRecord
            })
        }

        return policy
    }

    /**
     * @summary Resolves the saved-row IndexedDB object store name to update atomically alongside `markAcked`, or `null`.
     * @param {Object|null} [binding=null] Immutable delivery binding snapshot
     * @returns {String|null}
     * @protected
     */
    resolveRecordsStoreName(binding=null) {
        let me      = this,
            journal = binding?.journal || me.journal;

        if (me.recordsStoreName) {
            return me.recordsStoreName
        }

        if (journal?.recordsStoreName) {
            return journal.recordsStoreName
        }

        let store          = me.getTargetStore(binding),
            storeConn      = store?.pipeline?.connection || null,
            journalConn    = binding?.connection || journal?.connection || null,
            candidateStore = storeConn?.storeName || null;

        if (!candidateStore || !journalConn) {
            return null
        }

        let sameDb = storeConn === journalConn
            || (Boolean(journalConn.dbName) && storeConn.dbName === journalConn.dbName);

        if (!sameDb) {
            return null
        }

        let journalStoreName = binding?.journalStoreName || journal?.journalStoreName || 'journal',
            planStoreName    = binding?.planStoreName    || me.getPlanStoreName();

        if (candidateStore === journalStoreName || candidateStore === planStoreName) {
            return null
        }

        return candidateStore
    }
}

export default Neo.setupClass(OutboxConflicts);
