import {isDescriptor, mergeFrom} from '../core/ConfigSymbols.mjs';
import Base                      from '../core/Base.mjs';
import ClassSystemUtil           from '../util/ClassSystem.mjs';
import OutboxConflicts           from './OutboxConflicts.mjs';
import Pipeline                  from './Pipeline.mjs';
import {generateUUID}            from '../util/UUID.mjs';

/**
 * @summary Durable offline mutation outbox draining sequenced OfflineJournal entries through a Neo.data.Pipeline with per-record idempotency and lost-ACK recovery.
 *
 * Drains persisted `'pending'` entries from an attached {@link Neo.data.OfflineJournal} in ascending `seq` order
 * through a {@link Neo.data.Pipeline} (`Neo.data.connection.Fetch` by default). For each multi-record journal entry,
 * atomically persists a versioned per-record dispatch plan and exclusive member claim in IndexedDB BEFORE dispatching
 * each record over the network so concurrent readers share one `requestOpId` (`Idempotency-Key`), stale completions
 * never overwrite newer receipts, and applied-but-lost acknowledgements recover idempotently across retries and cold
 * restarts.
 *
 * Exposes directly bindable reactive state (`pendingCount_`, `inFlightCount_`, `syncState_`) for UI or
 * `Neo.state.Provider` binding, validates every ACK payload against both `requestOpId` and `record.key`,
 * isolates event payloads from pending dispatch state, respects active in-flight leases up to {@link #leaseTimeoutMs},
 * backs off exponentially on transient transport failures, halts head-of-line on terminal 4xx, ACK-mismatch, or
 * cleanup errors, and sweeps leftover fully-acked plans on subsequent flushes.
 *
 * @class Neo.data.Outbox
 * @extends Neo.core.Base
 * @mixes Neo.data.OutboxConflicts
 */
class Outbox extends Base {
    /**
     * Fires after every record in a journal entry has been acknowledged, the journal entry is marked `'acked'`,
     * and its dispatch plan has been cleaned up.
     * @event entrySynced
     * @param {Object}   data
     * @param {Object}   data.entry
     * @param {Object[]} data.receipts
     */
    /**
     * Fires after one record in a journal entry receives a validated acknowledgement and is persisted as `'acked'`.
     * @event recordAcked
     * @param {Object} data
     * @param {Object} data.entry
     * @param {Object} data.receipt
     * @param {Object} data.record
     * @param {String} data.requestOpId
     */
    /**
     * Fires when a record dispatch fails with a terminal 4xx response, ACK mismatch, or plan storage/cleanup failure.
     * @event syncError
     * @param {Object}      data
     * @param {String}      data.code
     * @param {Object|null} data.entry
     * @param {*}           data.error
     * @param {Object|null} data.record
     * @param {String|null} data.requestOpId
     * @param {Number|null} data.status
     */

    /**
     * Per-connection serialization queues for mock connections lacking `openDatabase`.
     * @member {WeakMap<Object, Map<String, Promise<*>>>} #mockPlanLocks
     * @private
     * @static
     */
    static #mockPlanLocks = new WeakMap()
    /**
     * True automatically applies the `core.Observable` mixin.
     * @member {Boolean} observable=true
     * @static
     */
    static observable = true

    static config = {
        /**
         * @member {String} className='Neo.data.Outbox'
         * @protected
         */
        className: 'Neo.data.Outbox',
        /**
         * @member {String} ntype='outbox'
         * @protected
         */
        ntype: 'outbox',
        /**
         * Base delay in milliseconds for exponential backoff after transient network or 5xx failures.
         * @member {Number} baseDelayMs_=500
         * @reactive
         */
        baseDelayMs_: 500,
        /**
         * Reactive count of currently in-flight network record dispatches.
         * @member {Number} inFlightCount_=0
         * @readonly
         * @reactive
         */
        inFlightCount_: 0,
        /**
         * Attached `Neo.data.OfflineJournal` supplying sequenced pending entries and durable storage.
         * @member {Neo.data.OfflineJournal|null} journal_=null
         * @reactive
         */
        journal_: null,
        /**
         * Expiration window in milliseconds for an active persisted `'inFlight'` record lease before recovery re-dispatches it.
         * @member {Number} leaseTimeoutMs_=15000
         * @reactive
         */
        leaseTimeoutMs_: 15000,
        /**
         * Upper bound in milliseconds for exponential backoff retries.
         * @member {Number} maxDelayMs_=30000
         * @reactive
         */
        maxDelayMs_: 30000,
        /**
         * Mixins applied to this class.
         * @member {Neo.core.Base[]} mixins=[OutboxConflicts]
         */
        mixins: [OutboxConflicts],
        /**
         * Optional IndexedDB object store name for durable per-record dispatch plans.
         * Defaults to `journal.metaStoreName || 'meta'` using an `'outbox:'` record id prefix.
         * @member {String|null} outboxStoreName_=null
         * @reactive
         */
        outboxStoreName_: null,
        /**
         * Reactive count of currently pending journal entries awaiting sync.
         * @member {Number} pendingCount_=0
         * @readonly
         * @reactive
         */
        pendingCount_: 0,
        /**
         * Live `Neo.data.Pipeline` instance, config object merged with {@link #pipelineDefaults}, or `null`.
         * Borrowed instances remain the caller's responsibility; config-constructed pipelines are owned and
         * destroyed on replacement or teardown.
         * @member {Object|Neo.data.Pipeline|null} pipeline_=null
         * @reactive
         */
        pipeline_: null,
        /**
         * Instance or subclass overrides merged into {@link #pipelineDefaults} via `[mergeFrom]`.
         * @member {Object|null} pipelineConfig_=null
         * @reactive
         */
        pipelineConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Default pipeline descriptor used when constructing an owned `Neo.data.Pipeline`.
         * @member {Object} pipelineDefaults_
         * @reactive
         */
        pipelineDefaults_: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                module     : Pipeline,
                [mergeFrom]: 'pipelineConfig'
            }
        },
        /**
         * Reactive outbox synchronization state (`'idle' | 'syncing' | 'offline' | 'error'`).
         * @member {String} syncState_='idle'
         * @readonly
         * @reactive
         */
        syncState_: 'idle'
    }

    /**
     * In-flight flush promise shared by concurrent callers awaiting the same drain pass.
     * @member {Promise<Object>|null} #activeFlush=null
     * @private
     */
    #activeFlush = null
    /**
     * Consecutive transient transport failure count driving bounded exponential backoff.
     * @member {Number} #backoffAttempt=0
     * @private
     */
    #backoffAttempt = 0
    /**
     * Currently attached `OfflineJournal` instance.
     * @member {Neo.data.OfflineJournal|null} #boundJournal=null
     * @private
     */
    #boundJournal = null
    /**
     * Listener id returned by `#boundJournal.on('entriesAcked', ...)`.
     * @member {String|null} #boundJournalAckId=null
     * @private
     */
    #boundJournalAckId = null
    /**
     * Listener id returned by `#boundJournal.on('entryPersisted', ...)`.
     * @member {String|null} #boundJournalPersistId=null
     * @private
     */
    #boundJournalPersistId = null
    /**
     * Flag set when a new flush is requested while a drain pass is already running.
     * @member {Boolean} #flushRequested=false
     * @private
     */
    #flushRequested = false
    /**
     * True while automatic draining and retry timers are suspended by {@link #pause}.
     * @member {Boolean} #isPaused=false
     * @private
     */
    #isPaused = false
    /**
     * True when this outbox constructed its active pipeline and must destroy it on replacement or teardown.
     * @member {Boolean} #ownsPipeline=false
     * @private
     */
    #ownsPipeline = false
    /**
     * Active `setTimeout` handle for backoff retry or lease-expiry wake.
     * @member {*|null} #retryTimer=null
     * @private
     */
    #retryTimer = null

    /**
     * @summary Initializes the outbox, instantiates an owned pipeline if `pipelineConfig` is provided, and binds the journal.
     * @param {Object} [config={}] Instance configuration
     */
    construct(config={}) {
        let explicitNullPipeline = Boolean(config && Object.hasOwn(config, 'pipeline') && config.pipeline === null);

        super.construct(config);

        let me = this;

        if (!me.pipeline && me.pipelineConfig && !explicitNullPipeline) {
            me.pipeline = {}
        }

        me.syncJournalBinding()
    }

    /**
     * @summary Returns true when draining and retry scheduling are paused.
     * @returns {Boolean}
     */
    get isPaused() {
        return this.#isPaused
    }

    /**
     * @summary Marks `entry.opId` acknowledged on `binding.journal` (writing reconciled saved-row baselines atomically
     * when a records store is active and rebasing newer pending edits on server-normalized fields) and verifies
     * persistence on `binding.connection`.
     * @param {Object}      data
     * @param {Object}      data.binding     Immutable delivery binding snapshot
     * @param {Object}      data.entry       Journal entry containing `opId` and optional `seq`
     * @param {Object|null} [data.plan=null] Settled dispatch plan carrying per-record server receipts
     * @returns {Promise<{rebased: Boolean, status: 'acked'|'destroyed'|'error'|'rebound'}>}
     * @protected
     */
    async ackEntryOnBinding({binding, entry, plan=null}) {
        let me = this;

        if (me.isDestroyed || !me.isJournalBindingCurrent(binding)) {
            return {rebased: false, status: me.isDestroyed ? 'destroyed' : 'rebound'}
        }

        let recordsStoreName = me.resolveRecordsStoreName(binding),
            recordUpdates    = me.buildAckRecordUpdates({binding, entry, plan}),
            ackResult;

        try {
            ackResult = await binding.journal.markAcked({
                opIds: [entry.opId],
                recordUpdates,
                ...(recordsStoreName ? {recordsStoreName} : {})
            })
        } catch (error) {
            me.reportBindingError({binding, code: 'NEO_OUTBOX_STORAGE_ERROR', entry, error});
            return {rebased: false, status: 'error'}
        }

        let confirmed = Boolean(ackResult?.ackedCount > 0 && ackResult.opIds?.includes(entry.opId))
            || await me.isEntryAckedOnBinding(entry, binding);

        if (!confirmed) {
            if (me.isJournalBindingCurrent(binding)) {
                let error = new Error(`${me.className}: failed to confirm journal acknowledgement for "${entry.opId}"`);

                me.reportBindingError({binding, code: 'NEO_OUTBOX_STORAGE_ERROR', entry, error});
                return {rebased: false, status: 'error'}
            }

            return {rebased: false, status: 'rebound'}
        }

        return {
            rebased: Boolean(ackResult?.rebasedOpIds?.length > 0),
            status : me.isDestroyed ? 'destroyed' : me.isJournalBindingCurrent(binding) ? 'acked' : 'rebound'
        }
    }

    /**
     * @summary Rebinds journal listeners and refreshes pending state when `journal` changes.
     * @param {Neo.data.OfflineJournal|null} value    New journal instance
     * @param {Neo.data.OfflineJournal|null} oldValue Previous journal instance
     * @protected
     */
    afterSetJournal(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && !me.isDestroyed) {
            me.clearRetryTimer();
            me.#backoffAttempt = 0;
            me.syncJournalBinding();
            me.updatePendingCount(value?.pendingCount ?? 0);

            if (!me.#activeFlush && me.syncState !== 'idle') {
                me.syncState = 'idle'
            }
        }
    }

    /**
     * @summary Validates and clamps `baseDelayMs` to a positive finite number.
     * @param {Number} value    Proposed base delay in ms
     * @param {Number} oldValue Previous base delay in ms
     * @returns {Number}
     * @protected
     */
    beforeSetBaseDelayMs(value, oldValue) {
        return Number.isFinite(value) ? Math.max(1, value) : (oldValue ?? 500)
    }

    /**
     * @summary Validates and clamps `leaseTimeoutMs` to a positive finite number.
     * @param {Number} value    Proposed lease timeout in ms
     * @param {Number} oldValue Previous lease timeout in ms
     * @returns {Number}
     * @protected
     */
    beforeSetLeaseTimeoutMs(value, oldValue) {
        return Number.isFinite(value) ? Math.max(1, value) : (oldValue ?? 15000)
    }

    /**
     * @summary Validates and clamps `maxDelayMs` to a positive finite number.
     * @param {Number} value    Proposed maximum retry delay in ms
     * @param {Number} oldValue Previous maximum retry delay in ms
     * @returns {Number}
     * @protected
     */
    beforeSetMaxDelayMs(value, oldValue) {
        return Number.isFinite(value) ? Math.max(1, value) : (oldValue ?? 30000)
    }

    /**
     * @summary Resolves `pipeline` from a live instance, a config merged with `pipelineDefaults`, or `null`.
     * @param {Object|Neo.data.Pipeline|null} value    Proposed pipeline instance or config
     * @param {Object|Neo.data.Pipeline|null} oldValue Previous pipeline instance
     * @returns {Object|Neo.data.Pipeline|null}
     * @protected
     */
    beforeSetPipeline(value, oldValue) {
        let me = this;

        if (value && value === oldValue) return value;

        if (oldValue && me.#ownsPipeline && !oldValue.isDestroyed) {
            oldValue.destroy()
        }

        me.#ownsPipeline = false;
        if (!value) return null;

        let isLiveInstance = Neo.typeOf(value) === 'NeoInstance'
            || (Neo.isObject(value) && typeof value.update === 'function');

        if (isLiveInstance) return value;

        let defaults = [Neo.clone(me.pipelineDefaults, true)];

        me.parseItemConfigs(defaults);
        delete defaults[0][mergeFrom];

        let instance = ClassSystemUtil.beforeSetInstance(Neo.mergeConfig(defaults[0], value, 'deep'), Pipeline);

        me.#ownsPipeline = Boolean(instance);

        return instance
    }

    /**
     * @summary Builds the `Pipeline#update` parameter payload for one record delta without leaking query params.
     * @param {Object}      data             Record dispatch context
     * @param {Object|null} [data.binding]   Immutable delivery binding snapshot
     * @param {Object}      data.entry       Parent journal entry
     * @param {Object}      data.record      Single `{key, before, after}` record delta
     * @param {String}      data.requestOpId Stable per-record idempotency key
     * @returns {{data: Object, headers: Object, url: String}}
     * @protected
     */
    buildRecordRequest({binding=null, entry, record, requestOpId}) {
        let pipeline = binding ? binding.pipeline : this.pipeline,
            rawUrl   = (binding ? binding.pipelineConnection : pipeline?.connection)?.url,
            baseUrl  = typeof rawUrl === 'string' ? rawUrl.trim().replace(/\/+$/, '').replace(/\/records$/, '') : '',
            url      = `${baseUrl}/records/${encodeURIComponent(String(record.key))}`;

        return {
            data   : {changes: record.after ?? {}, expectedBefore: record.before ?? {}, opId: requestOpId},
            headers: {'Idempotency-Key': requestOpId},
            url
        }
    }

    /**
     * @summary Captures an immutable delivery binding snapshot for the active journal, connection, stores, and pipeline.
     * @returns {Object}
     * @protected
     */
    captureBinding() {
        let me       = this,
            journal  = me.journal,
            pipeline = me.pipeline;

        return Object.freeze({
            connection        : journal?.connection       || null,
            journal           : journal                   || null,
            journalStoreName  : journal?.journalStoreName || 'journal',
            pipeline          : pipeline                  || null,
            pipelineConnection: pipeline?.connection      || null,
            planStoreName     : me.getPlanStoreName()
        })
    }

    /**
     * @summary Sweeps leftover fully-acked dispatch plans from durable storage without dispatching network requests.
     * @param {Object}   binding          Immutable delivery binding snapshot
     * @param {Object[]} [pendingEntries] Current pending journal entries for `binding`
     * @returns {Promise<{ackedCount: Number, cleanedCount: Number, status: String}>}
     * @protected
     */
    async cleanupAckedPlans(binding, pendingEntries=[]) {
        let me           = this,
            ackedCount   = 0,
            cleanedCount = 0;

        if (!binding?.connection) return {ackedCount, cleanedCount, status: 'ok'};

        let rows;

        try {
            rows = (await binding.connection.read({storeName: binding.planStoreName}))?.data || []
        } catch (error) {
            me.reportBindingError({binding, code: 'NEO_OUTBOX_CLEANUP_ERROR', error});
            return {ackedCount, cleanedCount, status: 'error'}
        }

        let settledPlans = rows.filter(item =>
            typeof item?.id === 'string' && item.id.startsWith('outbox:')
            && Array.isArray(item.records) && item.records.length > 0
            && item.records.every(rec => rec?.state === 'acked')
        );

        for (let plan of settledPlans) {
            if (!me.isBindingActive(binding)) {
                return {ackedCount, cleanedCount, status: me.getInactiveStatus()}
            }

            let entryOpId    = plan.entryOpId || plan.id.slice('outbox:'.length),
                pendingEntry = pendingEntries.find(item => item?.opId === entryOpId) || null;

            if (pendingEntry) {
                let {status: ackStatus} = await me.ackEntryOnBinding({binding, entry: pendingEntry, plan});

                if (ackStatus !== 'acked') return {ackedCount, cleanedCount, status: ackStatus};
                ackedCount++
            }

            try {
                await me.deleteDispatchPlan(entryOpId, binding);
                cleanedCount++
            } catch (error) {
                let entry = pendingEntry || {opId: entryOpId, seq: plan.entrySeq ?? null};

                me.reportBindingError({binding, code: 'NEO_OUTBOX_CLEANUP_ERROR', entry, error});
                return {ackedCount, cleanedCount, status: 'error'}
            }
        }

        return {ackedCount, cleanedCount, status: 'ok'}
    }

    /**
     * @summary Cancels any pending retry or lease-expiry timer.
     * @protected
     */
    clearRetryTimer() {
        let me = this;

        if (me.#retryTimer !== null) {
            clearTimeout(me.#retryTimer);
            me.#retryTimer = null
        }
    }

    /**
     * @summary Computes the bounded exponential backoff delay in milliseconds for a transient failure attempt.
     * @param {Number} attempt 1-based consecutive transient failure count
     * @returns {Number}
     * @protected
     */
    computeBackoffDelay(attempt) {
        let me   = this,
            base = me.baseDelayMs;

        return Math.min(Math.max(base, me.maxDelayMs), base * Math.pow(2, Math.max(0, attempt - 1)))
    }

    /**
     * @summary Creates a durable per-record dispatch plan with freshly minted `requestOpId`s for one journal entry.
     * @param {Object} entry Pending journal entry
     * @returns {Object}
     * @protected
     */
    createDispatchPlan(entry) {
        let me      = this,
            records = Array.isArray(entry.records) ? entry.records : [];

        return {
            entryOpId: entry.opId,
            entrySeq : entry.seq,
            id       : me.getPlanId(entry.opId),
            records  : records.map((record, index) => ({
                ackedAt     : null,
                attemptCount: 0,
                claimToken  : null,
                index,
                key         : record.key,
                lastError   : null,
                leaseAt     : null,
                receipt     : null,
                requestOpId : me.createRequestOpId({entry, index, record}),
                state       : 'pending'
            })),
            revision : 1,
            updatedAt: Date.now()
        }
    }

    /**
     * @summary Mints a globally unique per-record idempotency identifier bound to one journal entry member.
     * @param {Object} data        Record context
     * @param {Object} data.entry  Parent journal entry
     * @param {Number} data.index  Zero-based index inside `entry.records`
     * @param {Object} data.record Record delta `{key, before, after}`
     * @returns {String}
     * @protected
     */
    createRequestOpId({entry, index, record}) {
        return `${entry.opId}:r${index}:${generateUUID()}`
    }

    /**
     * @summary Removes a settled dispatch plan record from durable storage.
     * @param {String}      entryOpId      Journal entry `opId`
     * @param {Object|null} [binding=null] Immutable delivery binding snapshot
     * @returns {Promise<void>}
     * @protected
     */
    async deleteDispatchPlan(entryOpId, binding=null) {
        let me         = this,
            connection = binding ? binding.connection    : me.journal?.connection,
            storeName  = binding ? binding.planStoreName : me.getPlanStoreName();

        if (!connection) return;

        await connection.delete({key: me.getPlanId(entryOpId), storeName})
    }

    /**
     * @summary Cancels pending retry timers, detaches journal listeners, and destroys any owned pipeline.
     * @param {Boolean} [silent=false] True to suppress destroy events
     */
    destroy(silent=false) {
        let me = this;

        me.clearRetryTimer();
        me.detachJournalBinding();

        if (me.#ownsPipeline && me.pipeline && !me.pipeline.isDestroyed) {
            me.pipeline.destroy()
        }

        me.#ownsPipeline = false;
        super.destroy(silent)
    }

    /**
     * @summary Unsubscribes from any currently attached journal instance.
     * @protected
     */
    detachJournalBinding() {
        let me = this;

        if (me.#boundJournal && !me.#boundJournal.isDestroyed) {
            me.#boundJournal.un('entryPersisted', me.#boundJournalPersistId || me.onJournalEntryPersisted, me.#boundJournalPersistId ? undefined : me);
            me.#boundJournal.un('entriesAcked',   me.#boundJournalAckId     || me.onJournalEntriesAcked,   me.#boundJournalAckId     ? undefined : me)
        }

        me.#boundJournal          = null;
        me.#boundJournalAckId     = null;
        me.#boundJournalPersistId = null
    }

    /**
     * @summary Dispatches one record delta through the bound {@link #pipeline}.
     * @param {Object}      data             Record dispatch context
     * @param {Object|null} [data.binding]   Immutable delivery binding snapshot
     * @param {Object}      data.entry       Parent journal entry
     * @param {Object}      data.record      Record delta `{key, before, after}`
     * @param {String}      data.requestOpId Stable per-record idempotency key
     * @returns {Promise<*>}
     * @protected
     */
    dispatchRecord({binding=null, entry, record, requestOpId}) {
        let pipeline = binding ? binding.pipeline : this.pipeline;

        return pipeline.update(this.buildRecordRequest({binding, entry, record, requestOpId}))
    }

    /**
     * @summary Drains pending journal entries sequentially in ascending `seq` order, coalescing concurrent flush requests.
     * @returns {Promise<{ackedEntries: Number, ackedRecords: Number, pendingCount: Number, syncState: String}>}
     * @protected
     */
    async drainEntries() {
        let me           = this,
            ackedEntries = 0,
            ackedRecords = 0;

        me.clearRetryTimer();

        do {
            me.#flushRequested = false;

            if (me.isDestroyed || me.#isPaused || !me.journal || !me.pipeline) break;

            let binding = me.captureBinding();

            if (!binding.connection) break;

            let pending = await binding.journal.getPendingEntries();

            if (!me.isBindingActive(binding)) break;

            let isStopStatus = s => s === 'paused' || s === 'rebound',
                cleanup      = await me.cleanupAckedPlans(binding, pending);

            if (cleanup.status !== 'ok') {
                if (isStopStatus(cleanup.status) && !me.isDestroyed) me.syncState = 'idle';
                break
            }

            if (cleanup.ackedCount > 0) {
                ackedEntries += cleanup.ackedCount;
                pending       = await binding.journal.getPendingEntries();
                if (!me.isBindingActive(binding)) break
            }

            me.updatePendingCount(pending.length);

            if (pending.length === 0) {
                me.#backoffAttempt = 0;
                if (me.syncState !== 'idle') me.syncState = 'idle';
                break
            }

            me.syncState = 'syncing';

            let stopped = false;

            for (let entry of pending) {
                if (!me.isBindingActive(binding)) {
                    stopped = true;
                    if (!me.isDestroyed && me.syncState === 'syncing') me.syncState = 'idle';
                    break
                }

                let outcome = await me.processEntry(entry, binding);

                ackedRecords += outcome.ackedRecords;

                if (outcome.status === 'synced') {
                    ackedEntries++;
                    me.isJournalBindingCurrent(binding) && me.updatePendingCount(binding.journal.pendingCount);

                    if (outcome.rebased) {
                        me.#flushRequested = true;
                        break
                    }
                } else {
                    stopped = true;
                    if (['leased', 'paused', 'rebound', 'stale'].includes(outcome.status) && !me.isDestroyed) me.syncState = 'idle';
                    if (outcome.status === 'stale' && me.isBindingActive(binding)) {
                        let remaining = await binding.journal.getPendingEntries();

                        if (me.isBindingActive(binding)) me.updatePendingCount(remaining.length)
                    }
                    if ((outcome.status === 'offline' || outcome.status === 'leased') && me.isBindingActive(binding) && outcome.retryDelayMs > 0) {
                        me.scheduleRetry(outcome.retryDelayMs)
                    }
                    break
                }
            }

            if (stopped || !me.isBindingActive(binding)) break;

            let remaining = await binding.journal.getPendingEntries();

            if (!me.isBindingActive(binding)) {
                if (!me.isDestroyed && me.syncState === 'syncing') me.syncState = 'idle';
                break
            }

            me.updatePendingCount(remaining.length);

            if (remaining.length > 0) {
                me.#flushRequested = true
            } else {
                let finalCleanup = await me.cleanupAckedPlans(binding, remaining);

                if (finalCleanup.status !== 'ok') {
                    if (isStopStatus(finalCleanup.status) && !me.isDestroyed) me.syncState = 'idle';
                    break
                }

                me.#backoffAttempt = 0;
                me.syncState       = 'idle'
            }
        } while (me.#flushRequested && !me.isDestroyed && !me.#isPaused);

        return {ackedEntries, ackedRecords, pendingCount: me.pendingCount, syncState: me.syncState}
    }

    /**
     * @summary Fires `syncError` with detached payloads isolated from listener exceptions.
     * @param {Object}      data             Error payload
     * @param {String}      data.code        Typed outbox error code
     * @param {Object|null} data.entry       Journal entry being drained
     * @param {*}           data.error       Underlying error or rejected response
     * @param {Object|null} data.record      Record delta that failed, or `null`
     * @param {String|null} data.requestOpId Per-record idempotency key, or `null`
     * @param {Number|null} data.status      HTTP status code if available
     * @protected
     */
    emitSyncError({code, entry, error, record, requestOpId, status}) {
        let me = this;

        if (!me.isDestroyed) {
            try {
                me.fire('syncError', {
                    code,
                    entry : entry  ? Neo.clone(entry,  true) : entry,
                    error,
                    record: record ? Neo.clone(record, true) : record,
                    requestOpId,
                    status
                })
            } catch (observerError) {
                Neo.logError(observerError)
            }
        }
    }

    /**
     * @summary Loads an existing durable dispatch plan for `entry.opId` or atomically persists a freshly minted plan
     * while the journal entry is still `'pending'`, returning `null` if another coordinator already settled the entry.
     * @param {Object}      entry          Pending journal entry
     * @param {Object|null} [binding=null] Immutable delivery binding snapshot
     * @returns {Promise<Object|null>}
     * @protected
     */
    async ensureDispatchPlan(entry, binding=null) {
        let me       = this,
            expected = Array.isArray(entry.records) ? entry.records.length : 0,
            plan     = await me.loadDispatchPlan(entry.opId, binding);

        if (plan && Array.isArray(plan.records) && plan.records.length === expected) {
            return plan
        }

        let candidate = me.createDispatchPlan(entry),
            saved     = await me.saveDispatchPlan(candidate, {binding, createOnly: true, expectedRevision: 0}),
            nextPlan  = saved && Object.hasOwn(saved, 'plan') ? saved.plan : saved;

        if (saved && Object.hasOwn(saved, 'committed') && !saved.committed && !nextPlan) {
            return null
        }

        return nextPlan || candidate
    }

    /**
     * @summary Drains pending journal entries in ascending `seq` order, serializing concurrent calls cleanly.
     * @returns {Promise<{ackedEntries: Number, ackedRecords: Number, pendingCount: Number, syncState: String}>}
     */
    async flush() {
        let me = this;

        if (me.isDestroyed || me.#isPaused || !me.journal || !me.pipeline) {
            return {ackedEntries: 0, ackedRecords: 0, pendingCount: me.pendingCount, syncState: me.syncState}
        }

        if (me.#activeFlush) {
            me.#flushRequested = true;
            return me.#activeFlush
        }

        let promise = me.drainEntries();

        me.#activeFlush = promise;

        try {
            return await promise
        } finally {
            if (me.#activeFlush === promise) me.#activeFlush = null
        }
    }

    /**
     * @summary Returns the stop status corresponding to the current inactive outbox state.
     * @returns {'destroyed'|'paused'|'rebound'}
     * @protected
     */
    getInactiveStatus() {
        return this.isDestroyed ? 'destroyed' : this.#isPaused ? 'paused' : 'rebound'
    }

    /**
     * @summary Computes the metadata store record id for an entry's dispatch plan.
     * @param {String} entryOpId Journal entry `opId`
     * @returns {String}
     * @protected
     */
    getPlanId(entryOpId) {
        return `outbox:${entryOpId}`
    }

    /**
     * @summary Resolves the IndexedDB object store name holding durable per-record dispatch plans.
     * @returns {String}
     * @protected
     */
    getPlanStoreName() {
        return this.outboxStoreName || this.journal?.metaStoreName || 'meta'
    }

    /**
     * @summary Classifies a dispatch failure into terminal 4xx error vs transient offline retry and conditionally persists plan state.
     * @param {Object}      data                  Failure context
     * @param {Number}      data.ackedRecords     Count of records already acked in this entry pass
     * @param {Object|null} [data.binding]        Immutable delivery binding snapshot
     * @param {String|null} [data.claimToken]     Claim token owned by this dispatch attempt
     * @param {Object}      data.entry            Parent journal entry
     * @param {*}           data.error            Rejection reason from `dispatchRecord`
     * @param {Number}      data.expectedRevision Expected plan revision for CAS update
     * @param {Number}      data.memberIndex      Index of the failed member in `plan.records`
     * @param {Object}      data.plan             Parent dispatch plan
     * @param {Object}      data.record           Record delta `{key, before, after}`
     * @returns {Promise<{ackedRecords: Number, retryDelayMs?: Number, status: String}>}
     * @protected
     */
    async handleDispatchError({ackedRecords, binding=null, claimToken=null, entry, error, expectedRevision, memberIndex, plan, record}) {
        let me         = this,
            status     = Number.isInteger(error?.status) ? error.status : null,
            isConflict = status === 409;

        if (isConflict) {
            return me.handleConflict({ackedRecords, binding, claimToken, entry, error, expectedRevision, memberIndex, plan, record})
        }

        let isTerminal = me.isTerminalStatus(status),
            member     = plan.records[memberIndex],
            committed  = true,
            patch      = {
                claimToken: null,
                lastError : {message: error?.message || error?.statusText || String(error), status},
                leaseAt   : isTerminal ? null : 0,
                state     : isTerminal ? 'failed' : 'inFlight'
            };

        try {
            committed = (await me.updateMemberState({binding, claimToken, expectedRevision, memberIndex, patch, plan})).committed
        } catch (storageError) {
            Neo.logError(storageError)
        }

        if (!committed) return {ackedRecords, status: 'stale'};
        if (me.isDestroyed) return {ackedRecords, status: 'destroyed'};
        if (binding && !me.isDeliveryTargetCurrent(binding)) return {ackedRecords, status: 'rebound'};

        if (isTerminal) {
            me.reportBindingError({binding, code: 'NEO_OUTBOX_TERMINAL_ERROR', entry, error, record, requestOpId: member.requestOpId, status});
            return {ackedRecords, status: 'error'}
        }

        me.#backoffAttempt++;
        me.syncState = 'offline';

        return {
            ackedRecords,
            retryDelayMs: (!binding || me.isBindingActive(binding)) ? me.computeBackoffDelay(me.#backoffAttempt) : 0,
            status      : 'offline'
        }
    }

    /**
     * @summary Returns true when the outbox is active, unpaused, and still bound to the exact captured delivery target.
     * @param {Object|null} binding Immutable delivery binding snapshot
     * @returns {Boolean}
     * @protected
     */
    isBindingActive(binding) {
        let me = this;

        return !me.isDestroyed && !me.#isPaused && me.isDeliveryTargetCurrent(binding)
    }

    /**
     * @summary Returns true when journal, connection, stores, pipeline, and pipeline connection still match `binding`.
     * @param {Object|null} binding Immutable delivery binding snapshot
     * @returns {Boolean}
     * @protected
     */
    isDeliveryTargetCurrent(binding) {
        let me = this;

        return Boolean(
            me.isJournalBindingCurrent(binding)
            && binding.pipeline
            && me.pipeline === binding.pipeline
            && binding.pipeline.connection === binding.pipelineConnection
        )
    }

    /**
     * @summary Verifies directly against `binding.connection` whether `entry.opId` is already persisted as `'acked'`.
     * @param {Object} entry   Journal entry containing `opId` and optional `seq`
     * @param {Object} binding Immutable delivery binding snapshot
     * @returns {Promise<Boolean>}
     * @protected
     */
    async isEntryAckedOnBinding(entry, binding) {
        if (!binding?.connection || !entry?.opId) return false;

        if (entry.seq != null) {
            let {data=[]} = await binding.connection.read({key: entry.seq, storeName: binding.journalStoreName});

            if (data[0]?.opId === entry.opId) return data[0].state === 'acked'
        }

        let {data=[]} = await binding.connection.read({storeName: binding.journalStoreName});

        return Boolean(data.find(item => item?.opId === entry.opId && item.state === 'acked'))
    }

    /**
     * @summary Returns true when the active journal still targets the exact connection and stores captured in `binding`.
     * @param {Object|null} binding Immutable delivery binding snapshot
     * @returns {Boolean}
     * @protected
     */
    isJournalBindingCurrent(binding) {
        let me = this;

        return Boolean(
            binding?.journal
            && binding.connection
            && me.journal === binding.journal
            && binding.journal.connection === binding.connection
            && binding.journal.journalStoreName === binding.journalStoreName
            && me.getPlanStoreName() === binding.planStoreName
        )
    }

    /**
     * @summary Returns true for non-retryable terminal HTTP 4xx statuses (excluding 408 and 429).
     * @param {Number|null} status HTTP status code
     * @returns {Boolean}
     * @protected
     */
    isTerminalStatus(status) {
        return Number.isInteger(status) && status >= 400 && status < 500 && status !== 408 && status !== 429
    }

    /**
     * @summary Reads a persisted dispatch plan for `entryOpId` from durable storage, or returns `null` if absent.
     * @param {String}      entryOpId      Journal entry `opId`
     * @param {Object|null} [binding=null] Immutable delivery binding snapshot
     * @returns {Promise<Object|null>}
     * @protected
     */
    async loadDispatchPlan(entryOpId, binding=null) {
        let me         = this,
            connection = binding ? binding.connection    : me.journal?.connection,
            storeName  = binding ? binding.planStoreName : me.getPlanStoreName();

        if (!connection) return null;

        let {data=[]} = await connection.read({key: me.getPlanId(entryOpId), storeName});

        return data[0] || null
    }

    /**
     * @summary Synchronizes {@link #pendingCount} when the attached journal acknowledges entries.
     * @param {Object} [data={}]             Event payload from `OfflineJournal`
     * @param {Number} [data.pendingCount=0] Updated pending count
     * @protected
     */
    onJournalEntriesAcked({pendingCount=0}={}) {
        !this.isDestroyed && this.updatePendingCount(pendingCount)
    }

    /**
     * @summary Updates {@link #pendingCount} and triggers automatic draining when the journal persists a new entry.
     * @param {Object} [data={}]             Event payload from `OfflineJournal`
     * @param {Number} [data.pendingCount=0] Updated pending count
     * @protected
     */
    onJournalEntryPersisted({pendingCount=0}={}) {
        let me = this;

        if (me.isDestroyed) return;

        me.updatePendingCount(pendingCount);

        if (!me.#isPaused && me.pipeline && me.#retryTimer === null && me.syncState !== 'error') {
            me.flush().catch(error => Neo.logError(error))
        }
    }

    /**
     * @summary Handles backoff retry or lease-expiry timer callbacks.
     * @protected
     */
    onRetryTimer() {
        let me = this;

        me.#retryTimer = null;
        if (!me.isDestroyed && !me.#isPaused) me.flush().catch(error => Neo.logError(error))
    }

    /**
     * @summary Suspends automatic draining and cancels any scheduled retry timer.
     */
    pause() {
        this.#isPaused = true;
        this.clearRetryTimer()
    }

    /**
     * @summary Executes the durable per-record dispatch plan for one pending journal entry with atomic CAS claims.
     * @param {Object}      entry                           Pending journal entry
     * @param {Object|null} [binding=this.captureBinding()] Immutable delivery binding snapshot
     * @returns {Promise<{ackedRecords: Number, retryDelayMs?: Number, status: String}>}
     * @protected
     */
    async processEntry(entry, binding=this.captureBinding()) {
        let me           = this,
            workEntry    = Neo.clone(entry, true),
            ackedRecords = 0,
            casRetries   = 0,
            plan;

        try {
            plan = await me.ensureDispatchPlan(workEntry, binding)
        } catch (error) {
            me.reportBindingError({binding, code: 'NEO_OUTBOX_STORAGE_ERROR', entry: workEntry, error});
            return {ackedRecords, status: 'error'}
        }

        if (!plan) return {ackedRecords, status: 'stale'};

        for (let i = 0; i < plan.records.length; i++) {
            if (!me.isBindingActive(binding)) return {ackedRecords, status: me.getInactiveStatus()};

            let member = plan.records[i],
                record = workEntry.records[i];

            if (member.state === 'acked') {
                casRetries = 0;
                continue
            }

            if (member.state === 'failed' || (member.state === 'conflict' && me.conflictPolicy === 'reject-conflict')) {
                me.syncState = 'error';
                return {ackedRecords, status: 'error'}
            }

            if (member.state === 'inFlight' && Number.isFinite(member.leaseAt) && member.leaseAt > 0) {
                let elapsed = Date.now() - member.leaseAt;

                if (elapsed < me.leaseTimeoutMs) {
                    return {ackedRecords, retryDelayMs: Math.max(1, me.leaseTimeoutMs - elapsed), status: 'leased'}
                }
            }

            let expectedRev = Number.isInteger(plan.revision) ? plan.revision : 0,
                claimToken  = generateUUID(),
                claimPlan   = Neo.clone(plan, true),
                claimRes;

            Object.assign(claimPlan.records[i], {attemptCount: (member.attemptCount || 0) + 1, claimToken, leaseAt: Date.now(), state: 'inFlight'});

            try {
                claimRes = await me.saveDispatchPlan(claimPlan, {acquireLease: true, binding, expectedRevision: expectedRev, memberIndex: i})
            } catch (error) {
                me.reportBindingError({binding, code: 'NEO_OUTBOX_STORAGE_ERROR', entry: workEntry, error, record, requestOpId: member.requestOpId});
                return {ackedRecords, status: 'error'}
            }

            let claimCommitted = Boolean(claimRes && (Object.hasOwn(claimRes, 'committed') ? claimRes.committed : claimRes)),
                claimedPlan    = claimRes && Object.hasOwn(claimRes, 'plan') ? claimRes.plan : claimRes;

            if (!claimCommitted) {
                if (!claimedPlan || ++casRetries > 8) return {ackedRecords, status: 'stale'};
                plan = claimedPlan;
                i--;
                continue
            }

            casRetries = 0;
            plan       = claimedPlan || claimPlan;
            member     = plan.records[i];

            let claimedRev      = Number.isInteger(plan.revision) ? plan.revision : expectedRev + 1,
                dispatchRecord  = record,
                conflictRetries = 0,
                conflictContext = null;

            while (true) {
                if (!me.isBindingActive(binding)) {
                    let patch = {attemptCount: Math.max(0, (member.attemptCount || 1) - 1), claimToken: null, leaseAt: null, state: 'pending'};

                    try {
                        await me.updateMemberState({binding, claimToken, expectedRevision: claimedRev, memberIndex: i, patch, plan, releaseLease: true})
                    } catch (releaseError) {
                        Neo.logError(releaseError)
                    }

                    return {ackedRecords, status: me.getInactiveStatus()}
                }

                me.inFlightCount = me.inFlightCount + 1;

                let response;

                try {
                    response = await me.dispatchRecord({binding, entry: workEntry, record: dispatchRecord, requestOpId: member.requestOpId})
                } catch (error) {
                    if (!me.isDestroyed) me.inFlightCount = Math.max(0, me.inFlightCount - 1);

                    let errStatus = Number.isInteger(error?.status) ? error.status : null;

                    if (errStatus === 409 && conflictContext) {
                        let nextServer = Neo.isObject(error?.data?.serverRecord) ? Neo.clone(error.data.serverRecord, true) : null;

                        if (conflictRetries < me.maxConflictRetries && nextServer) {
                            conflictRetries++;
                            conflictContext.serverRecord = nextServer;
                            dispatchRecord               = {
                                ...record,
                                after : conflictContext.changes,
                                before: me.buildConflictExpectedBefore({changes: conflictContext.changes, record, serverRecord: nextServer})
                            };
                            continue
                        }

                        return me.rejectConflictMember({
                            ackedRecords,
                            appliedKeys     : conflictContext.appliedKeys,
                            binding,
                            claimToken,
                            conflictedKeys  : conflictContext.conflictedKeys,
                            entry           : workEntry,
                            error,
                            expectedRevision: claimedRev,
                            localRecord     : conflictContext.localRecord,
                            memberIndex     : i,
                            plan,
                            policy          : conflictContext.policy,
                            record,
                            serverRecord    : nextServer || conflictContext.serverRecord
                        })
                    }

                    let errorOutcome = await me.handleDispatchError({
                        ackedRecords, binding, claimToken, entry: workEntry, error, expectedRevision: claimedRev, memberIndex: i, plan, record
                    });

                    if (errorOutcome.retry) {
                        conflictRetries = 1;
                        conflictContext = errorOutcome.retryContext;
                        dispatchRecord  = errorOutcome.retryRecord;
                        continue
                    }

                    if (errorOutcome.resolved) {
                        plan               = errorOutcome.plan;
                        ackedRecords       = errorOutcome.ackedRecords;
                        me.#backoffAttempt = 0;
                        break
                    }

                    return errorOutcome
                }

                if (!me.isDestroyed) me.inFlightCount = Math.max(0, me.inFlightCount - 1);

                let payload = Neo.isObject(response) && Object.hasOwn(response, 'data') ? response.data : response;

                if (!me.validateAck({entry: workEntry, payload, record, requestOpId: member.requestOpId})) {
                    let mismatchError = new Error(`${me.className}: ACK mismatch for key "${record.key}" and opId "${member.requestOpId}"`),
                        failCommitted = true,
                        failPatch     = {claimToken: null, lastError: {code: 'NEO_OUTBOX_ACK_MISMATCH', message: mismatchError.message}, leaseAt: null, state: 'failed'};

                    mismatchError.code = 'NEO_OUTBOX_ACK_MISMATCH';

                    try {
                        failCommitted = (await me.updateMemberState({binding, claimToken, expectedRevision: claimedRev, memberIndex: i, patch: failPatch, plan})).committed
                    } catch (storageError) {
                        Neo.logError(storageError)
                    }

                    if (!failCommitted) return {ackedRecords, status: 'stale'};

                    me.reportBindingError({
                        binding, code: 'NEO_OUTBOX_ACK_MISMATCH', entry: workEntry, error: mismatchError, record, requestOpId: member.requestOpId, status: response?.status ?? 200
                    });

                    return {ackedRecords, status: me.isDestroyed ? 'destroyed' : 'error'}
                }

                let ackPatch = {
                        ackedAt   : Date.now(),
                        claimToken: null,
                        lastError : null,
                        leaseAt   : null,
                        receipt   : Neo.clone(payload, true),
                        state     : 'acked',
                        ...(conflictContext ? {
                            appliedChanges: Neo.clone(conflictContext.changes, true),
                            resolution    : conflictContext.resolution
                        } : {})
                    },
                    ackSave;

                try {
                    ackSave = await me.updateMemberState({binding, claimToken, expectedRevision: claimedRev, memberIndex: i, patch: ackPatch, plan})
                } catch (error) {
                    me.reportBindingError({binding, code: 'NEO_OUTBOX_STORAGE_ERROR', entry: workEntry, error, record, requestOpId: member.requestOpId});
                    return {ackedRecords, status: 'error'}
                }

                if (!ackSave.committed) return {ackedRecords, status: 'stale'};

                plan = ackSave.plan;
                ackedRecords++;

                await me.applyAckBaseline({binding, entry: workEntry, payload, record, requestOpId: member.requestOpId});

                if (me.isDestroyed || !me.isDeliveryTargetCurrent(binding)) {
                    return {ackedRecords, status: me.isDestroyed ? 'destroyed' : 'rebound'}
                }

                if (conflictContext) {
                    me.emitConflict({
                        appliedKeys   : conflictContext.appliedKeys,
                        conflictedKeys: conflictContext.conflictedKeys,
                        entry         : workEntry,
                        localRecord   : conflictContext.localRecord,
                        policy        : conflictContext.policy,
                        record,
                        requestOpId   : member.requestOpId,
                        resolution    : conflictContext.resolution,
                        serverRecord  : conflictContext.serverRecord
                    })
                }

                me.#backoffAttempt = 0;

                try {
                    me.fire('recordAcked', {
                        entry: Neo.clone(workEntry, true), receipt: Neo.clone(payload, true), record: Neo.clone(record, true), requestOpId: member.requestOpId
                    })
                } catch (observerError) {
                    Neo.logError(observerError)
                }

                break
            }
        }

        let {rebased, status: ackStatus} = await me.ackEntryOnBinding({binding, entry: workEntry, plan});

        if (ackStatus !== 'acked') return {ackedRecords, status: ackStatus};

        try {
            await me.deleteDispatchPlan(workEntry.opId, binding)
        } catch (error) {
            me.reportBindingError({binding, code: 'NEO_OUTBOX_CLEANUP_ERROR', entry: workEntry, error});
            return {ackedRecords, status: 'error'}
        }

        if (!me.isDestroyed && me.isJournalBindingCurrent(binding)) {
            try {
                me.fire('entrySynced', {entry: Neo.clone(workEntry, true), receipts: Neo.clone(plan.records.map(item => item.receipt), true)})
            } catch (observerError) {
                Neo.logError(observerError)
            }
        }

        return {ackedRecords, rebased, status: 'synced'}
    }

    /**
     * @summary Transitions {@link #syncState} to `'error'` and emits `syncError` when `binding` still owns this outbox.
     * @param {Object}      data             Error report payload
     * @param {Object|null} [data.binding]   Immutable delivery binding snapshot
     * @param {String}      data.code        Typed outbox error code
     * @param {Object|null} [data.entry]     Journal entry context, or `null`
     * @param {*}           data.error       Underlying error or rejected response
     * @param {Object|null} [data.record]    Record delta context, or `null`
     * @param {String|null} [data.requestOpId] Per-record idempotency key, or `null`
     * @param {Number|null} [data.status]    HTTP status code, or `null`
     * @protected
     */
    reportBindingError({binding=null, code, entry=null, error, record=null, requestOpId=null, status=null}) {
        let me = this;

        if (!me.isDestroyed && (!binding || me.isJournalBindingCurrent(binding))) {
            me.syncState = 'error';
            me.emitSyncError({code, entry, error, record, requestOpId, status})
        }
    }

    /**
     * @summary Resumes draining, resets transient backoff state, and triggers an immediate {@link #flush}.
     * @returns {Promise<{ackedEntries: Number, ackedRecords: Number, pendingCount: Number, syncState: String}>}
     */
    resume() {
        let me = this;

        me.#isPaused       = false;
        me.#backoffAttempt = 0;
        me.clearRetryTimer();

        if (!me.isDestroyed && me.syncState === 'offline') me.syncState = 'idle';

        return me.flush()
    }

    /**
     * @summary Persists a dispatch plan record into durable storage unconditionally or via atomic CAS preconditions.
     * @param {Object}      plan           Dispatch plan record
     * @param {Object|null} [options=null] Optional CAS options (`{acquireLease, binding, createOnly, expectedClaimToken, expectedRevision, memberIndex, releaseLease}`)
     * @returns {Promise<Object|null>}
     * @protected
     */
    async saveDispatchPlan(plan, options=null) {
        let me      = this,
            binding = options?.binding || {
                connection      : me.journal?.connection       || null,
                journal         : me.journal                   || null,
                journalStoreName: me.journal?.journalStoreName || 'journal',
                planStoreName   : me.getPlanStoreName()
            },
            isCas               = Boolean(options && (options.createOnly || options.expectedRevision !== undefined)),
            requirePendingEntry = (options?.createOnly || options?.acquireLease)
                ? {opId: plan.entryOpId ?? null, seq: plan.entrySeq ?? null}
                : null;

        if (!binding.connection) return isCas ? {committed: false, plan: null} : null;

        let outcome = await me.transactDispatchPlan({
            binding,
            planId : plan.id,
            requirePendingEntry,
            mutator: existing => {
                let now         = Date.now(),
                    existingRev = Number.isInteger(existing?.revision) ? existing.revision : 0,
                    reject      = () => ({committed: false, plan: existing ? Neo.clone(existing, true) : null, write: false});

                if (options?.createOnly) {
                    if (existing && Array.isArray(existing.records) && existing.records.length === plan.records.length) {
                        return reject()
                    }
                } else if (isCas) {
                    if (!existing || existingRev !== options.expectedRevision) return reject();

                    if (Number.isInteger(options.memberIndex)) {
                        let cur = existing.records?.[options.memberIndex];

                        if (!cur || cur.state === 'acked') return reject();
                        if (options.expectedClaimToken !== undefined && cur.claimToken !== options.expectedClaimToken) return reject();

                        if (options.acquireLease && (
                            cur.state === 'failed'
                            || (cur.state === 'conflict' && me.conflictPolicy === 'reject-conflict')
                            || (cur.state === 'inFlight' && Number.isFinite(cur.leaseAt) && cur.leaseAt > 0 && (now - cur.leaseAt) < me.leaseTimeoutMs)
                        )) {
                            return reject()
                        }
                    }
                }

                let next = Neo.clone(plan, true);

                next.revision  = existing ? existingRev + 1 : (isCas ? 1 : Math.max(1, Number.isInteger(plan.revision) ? plan.revision : 1));
                next.updatedAt = now;

                return {committed: true, plan: Neo.clone(next, true), record: next, write: true}
            }
        });

        if (isCas) return {committed: Boolean(outcome?.committed), plan: outcome?.plan ?? null, ...(outcome?.staleEntry ? {staleEntry: true} : {})};

        if (outcome?.plan) {
            plan.revision  = outcome.plan.revision;
            plan.updatedAt = outcome.plan.updatedAt
        }

        return plan
    }

    /**
     * @summary Schedules a deferred {@link #flush} after `delayMs` milliseconds unless paused or destroyed.
     * @param {Number} delayMs Delay in milliseconds before the next retry attempt
     * @protected
     */
    scheduleRetry(delayMs) {
        let me = this;

        me.clearRetryTimer();
        if (me.isDestroyed || me.#isPaused) return;

        me.#retryTimer = setTimeout(() => me.onRetryTimer(), Math.max(1, delayMs))
    }

    /**
     * @summary Synchronizes event listeners with the currently configured {@link #journal}.
     * @protected
     */
    syncJournalBinding() {
        let me            = this,
            targetJournal = me.journal;

        if (me.isDestroyed) {
            me.detachJournalBinding();
            return
        }

        if (me.#boundJournal === targetJournal) return;

        me.detachJournalBinding();

        if (targetJournal && !targetJournal.isDestroyed) {
            me.#boundJournal          = targetJournal;
            me.#boundJournalPersistId = targetJournal.on('entryPersisted', me.onJournalEntryPersisted, me);
            me.#boundJournalAckId     = targetJournal.on('entriesAcked',   me.onJournalEntriesAcked,   me);
            me.updatePendingCount(targetJournal.pendingCount)
        }
    }

    /**
     * @summary Executes an atomic read-modify-write dispatch plan transaction on IndexedDB or a serialized mock lock queue,
     * optionally verifying within the same transaction that the parent journal entry is still `'pending'`.
     * @param {Object}      [data={}]                   Transaction options
     * @param {Object}      data.binding                Immutable delivery binding snapshot
     * @param {Function}    data.mutator                Synchronous callback `(existing) => {committed, plan, record?, write}`
     * @param {String}      data.planId                 Persisted dispatch plan key
     * @param {Object|null} [data.requirePendingEntry]  Optional `{opId, seq}` parent journal entry that must still be `'pending'`
     * @returns {Promise<{committed: Boolean, plan: Object|null, record?: Object, staleEntry?: Boolean, write: Boolean}>}
     * @protected
     */
    async transactDispatchPlan({binding, mutator, planId, requirePendingEntry=null}={}) {
        let me               = this,
            connection       = binding?.connection,
            storeName        = binding?.planStoreName    || me.getPlanStoreName(),
            journalStoreName = binding?.journalStoreName || me.journal?.journalStoreName || 'journal',
            checkPending     = Boolean(requirePendingEntry && (Number.isInteger(requirePendingEntry.seq) || requirePendingEntry.opId)),
            isPendingRow     = row => Boolean(row && row.state === 'pending' && (!requirePendingEntry.opId || row.opId === requirePendingEntry.opId));

        if (!connection) return {committed: false, plan: null, write: false};

        if (typeof connection.openDatabase === 'function') {
            let db = await connection.openDatabase();

            if (!db.objectStoreNames.contains(storeName)) {
                let err = new Error(`IndexedDB object store "${storeName}" not found`);

                err.code = 'NEO_INDEXEDDB_STORE_NOT_FOUND';
                throw err
            }

            if (checkPending && !db.objectStoreNames.contains(journalStoreName)) {
                return {committed: false, plan: null, staleEntry: true, write: false}
            }

            return new Promise((resolve, reject) => {
                let storeNames = checkPending && journalStoreName !== storeName ? [journalStoreName, storeName] : [storeName],
                    tx         = db.transaction(storeNames, 'readwrite'),
                    store      = tx.objectStore(storeName),
                    settled    = false,
                    outcome    = {committed: false, plan: null, write: false},
                    fail       = err => {
                        if (!settled) {
                            settled = true;
                            reject(typeof connection.normalizeError === 'function' ? connection.normalizeError(err) : err)
                        }
                    },
                    runPlan    = () => {
                        let getReq = store.get(planId);

                        getReq.onerror   = () => fail(getReq.error);
                        getReq.onsuccess = () => {
                            try {
                                let existing = getReq.result ?? null;

                                outcome = mutator(existing) || {committed: false, plan: existing, write: false};
                                if (outcome.write) store.put(outcome.record).onerror = e => fail(e.target.error)
                            } catch (err) {
                                try { tx.abort() } catch {}
                                fail(err)
                            }
                        }
                    };

                tx.oncomplete = () => { if (!settled) { settled = true; resolve(outcome) } };
                tx.onabort    = () => fail(tx.error || {code: 'NEO_INDEXEDDB_ABORTED', message: 'IndexedDB transaction aborted'});
                tx.onerror    = () => fail(tx.error);

                if (checkPending) {
                    let journalStore = tx.objectStore(journalStoreName),
                        entryReq     = Number.isInteger(requirePendingEntry.seq)
                            ? journalStore.get(requirePendingEntry.seq)
                            : journalStore.indexNames.contains('opId')
                                ? journalStore.index('opId').get(requirePendingEntry.opId)
                                : null;

                    if (!entryReq) {
                        outcome = {committed: false, plan: null, staleEntry: true, write: false};
                        return
                    }

                    entryReq.onerror   = () => fail(entryReq.error);
                    entryReq.onsuccess = () => {
                        if (!isPendingRow(entryReq.result ?? null)) {
                            outcome = {committed: false, plan: null, staleEntry: true, write: false};
                            return
                        }

                        runPlan()
                    }
                } else {
                    runPlan()
                }
            })
        }

        let locks = Outbox.#mockPlanLocks.get(connection) || new Map();

        Outbox.#mockPlanLocks.set(connection, locks);

        let lockKey = `${storeName}:${planId}`,
            prev    = locks.get(lockKey) || Promise.resolve(),
            run     = async () => {
                if (checkPending) {
                    let journalRow = Number.isInteger(requirePendingEntry.seq)
                        ? (await connection.read({key: requirePendingEntry.seq, storeName: journalStoreName}))?.data?.[0] ?? null
                        : ((await connection.read({storeName: journalStoreName}))?.data || []).find(item => item?.opId === requirePendingEntry.opId) ?? null;

                    if (!isPendingRow(journalRow)) return {committed: false, plan: null, staleEntry: true, write: false}
                }

                let existing = (await connection.read({key: planId, storeName}))?.data?.[0] ?? null,
                    outcome  = mutator(existing) || {committed: false, plan: existing, write: false};

                if (outcome.write) await connection.update({record: Neo.clone(outcome.record, true), storeName});

                return outcome
            },
            next    = prev.then(run, run),
            tail    = next.catch(() => {});

        locks.set(lockKey, tail);
        tail.finally(() => { if (locks.get(lockKey) === tail) locks.delete(lockKey) });

        return next
    }

    /**
     * @summary Applies a member state patch and persists it conditionally through {@link #saveDispatchPlan}.
     * @param {Object}      data                    Member update options
     * @param {Object|null} [data.binding]          Immutable delivery binding snapshot
     * @param {String|null} data.claimToken         Expected claim token owning the member
     * @param {Number}      data.expectedRevision   Expected plan revision for CAS write
     * @param {Number}      data.memberIndex        Zero-based member index in `plan.records`
     * @param {Object}      data.patch              Fields merged into the cloned target member
     * @param {Object}      data.plan               Current dispatch plan snapshot
     * @param {Boolean}     [data.releaseLease=false] True when releasing an un-dispatched claim
     * @returns {Promise<{committed: Boolean, plan: Object}>}
     * @protected
     */
    async updateMemberState({binding=null, claimToken, expectedRevision, memberIndex, patch, plan, releaseLease=false}) {
        let nextPlan = Neo.clone(plan, true);

        Object.assign(nextPlan.records[memberIndex], patch);

        let saved = await this.saveDispatchPlan(nextPlan, {
            binding,
            expectedClaimToken: claimToken,
            expectedRevision,
            memberIndex,
            ...(releaseLease ? {releaseLease: true} : {})
        });

        return {
            committed: Boolean(saved && (Object.hasOwn(saved, 'committed') ? saved.committed : saved)),
            plan     : (saved && Object.hasOwn(saved, 'plan') ? saved.plan : saved) || nextPlan
        }
    }

    /**
     * @summary Updates the reactive {@link #pendingCount} counter when the outbox is active.
     * @param {Number} [count=this.pendingCount] Non-negative pending entry count
     * @returns {Number}
     * @protected
     */
    updatePendingCount(count=this.pendingCount) {
        let me   = this,
            next = Math.max(0, Number.isFinite(count) ? count : 0);

        if (!me.isDestroyed) me.pendingCount = next;

        return next
    }

    /**
     * @summary Validates that an unwrapped ACK payload matches both the dispatched `requestOpId` and `record.key`.
     * @param {Object} data             Validation context
     * @param {Object} data.entry       Parent journal entry
     * @param {*}      data.payload     Unwrapped server response body
     * @param {Object} data.record      Dispatched record delta `{key, before, after}`
     * @param {String} data.requestOpId Dispatched per-record idempotency key
     * @returns {Boolean}
     * @protected
     */
    validateAck({entry, payload, record, requestOpId}) {
        return Boolean(
            Neo.isObject(payload)
            && payload.opId === requestOpId
            && payload.key != null
            && String(payload.key) === String(record.key)
        )
    }
}

export default Neo.setupClass(Outbox);
