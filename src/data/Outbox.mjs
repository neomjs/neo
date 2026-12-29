import {isDescriptor, mergeFrom} from '../core/ConfigSymbols.mjs';
import Base                      from '../core/Base.mjs';
import ClassSystemUtil           from '../util/ClassSystem.mjs';
import Pipeline                  from './Pipeline.mjs';
import {generateUUID}            from '../util/UUID.mjs';

/**
 * @summary Durable offline mutation outbox draining sequenced OfflineJournal entries through a Neo.data.Pipeline with per-record idempotency and lost-ACK recovery.
 *
 * Drains persisted `'pending'` entries from an attached {@link Neo.data.OfflineJournal} in ascending `seq` order
 * through a {@link Neo.data.Pipeline} (`Neo.data.connection.Fetch` by default). For each multi-record journal entry,
 * persists a per-record dispatch plan in IndexedDB BEFORE dispatching each record over the network so an
 * applied-but-lost acknowledgement recovers idempotently across retries and cold restarts using the exact persisted
 * `requestOpId` (`Idempotency-Key`), while every new logical entry (`edit`, `undo`, `redo`) receives fresh
 * per-record `requestOpId`s.
 *
 * Exposes directly bindable reactive state (`pendingCount_`, `inFlightCount_`, `syncState_`) for UI or
 * `Neo.state.Provider` binding, validates every ACK payload against both `requestOpId` and `record.key`,
 * respects active in-flight leases up to {@link #leaseTimeoutMs}, backs off exponentially on transient transport
 * failures without dropping queued entries, and halts head-of-line on terminal 4xx or ACK-mismatch errors.
 *
 * @class Neo.data.Outbox
 * @extends Neo.core.Base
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
     * Fires when a record dispatch fails with a terminal 4xx response, ACK mismatch, or plan storage failure.
     * @event syncError
     * @param {Object}      data
     * @param {String}      data.code
     * @param {Object}      data.entry
     * @param {*}           data.error
     * @param {Object|null} data.record
     * @param {String|null} data.requestOpId
     * @param {Number|null} data.status
     */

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
     *
     * Destroys a replaced owned pipeline while preserving borrowed caller-managed pipelines.
     * @param {Object|Neo.data.Pipeline|null} value    Proposed pipeline instance or config
     * @param {Object|Neo.data.Pipeline|null} oldValue Previous pipeline instance
     * @returns {Object|Neo.data.Pipeline|null}
     * @protected
     */
    beforeSetPipeline(value, oldValue) {
        let me = this;

        if (value && value === oldValue) {
            return value
        }

        if (oldValue && me.#ownsPipeline && !oldValue.isDestroyed) {
            oldValue.destroy()
        }

        me.#ownsPipeline = false;

        if (!value) {
            return null
        }

        let isLiveInstance = Neo.typeOf(value) === 'NeoInstance'
            || (Neo.isObject(value) && typeof value.update === 'function');

        if (isLiveInstance) {
            return value
        }

        let defaults = [Neo.clone(me.pipelineDefaults, true)];

        me.parseItemConfigs(defaults);

        let base = defaults[0];

        delete base[mergeFrom];

        let merged   = Neo.mergeConfig(base, value, 'deep'),
            instance = ClassSystemUtil.beforeSetInstance(merged, Pipeline);

        me.#ownsPipeline = Boolean(instance);

        return instance
    }

    /**
     * @summary Builds the `Pipeline#update` parameter payload for one record delta without leaking query params.
     * @param {Object} data             Record dispatch context
     * @param {Object} data.entry       Parent journal entry
     * @param {Object} data.record      Single `{key, before, after}` record delta
     * @param {String} data.requestOpId Stable per-record idempotency key
     * @returns {{data: Object, headers: Object, url: String}}
     * @protected
     */
    buildRecordRequest({entry, record, requestOpId}) {
        let rawUrl  = this.pipeline?.connection?.url,
            baseUrl = typeof rawUrl === 'string' ? rawUrl.trim().replace(/\/+$/, '').replace(/\/records$/, '') : '',
            url     = `${baseUrl}/records/${encodeURIComponent(String(record.key))}`;

        return {
            data: {
                changes       : record.after  ?? {},
                expectedBefore: record.before ?? {},
                opId          : requestOpId
            },
            headers: {
                'Idempotency-Key': requestOpId
            },
            url
        }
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
            base = me.baseDelayMs,
            max  = Math.max(base, me.maxDelayMs);

        return Math.min(max, base * Math.pow(2, Math.max(0, attempt - 1)))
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
                index,
                key         : record.key,
                lastError   : null,
                leaseAt     : null,
                receipt     : null,
                requestOpId : me.createRequestOpId({entry, index, record}),
                state       : 'pending'
            })),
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
     * @param {String} entryOpId Journal entry `opId`
     * @returns {Promise<void>}
     * @protected
     */
    async deleteDispatchPlan(entryOpId) {
        let me         = this,
            connection = me.journal?.connection;

        if (!connection) {
            return
        }

        await connection.delete({
            key      : me.getPlanId(entryOpId),
            storeName: me.getPlanStoreName()
        })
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
            if (me.#boundJournalPersistId) {
                me.#boundJournal.un('entryPersisted', me.#boundJournalPersistId)
            } else {
                me.#boundJournal.un('entryPersisted', me.onJournalEntryPersisted, me)
            }

            if (me.#boundJournalAckId) {
                me.#boundJournal.un('entriesAcked', me.#boundJournalAckId)
            } else {
                me.#boundJournal.un('entriesAcked', me.onJournalEntriesAcked, me)
            }
        }

        me.#boundJournal          = null;
        me.#boundJournalAckId     = null;
        me.#boundJournalPersistId = null
    }

    /**
     * @summary Dispatches one record delta through the attached {@link #pipeline}.
     * @param {Object} data             Record dispatch context
     * @param {Object} data.entry       Parent journal entry
     * @param {Object} data.record      Record delta `{key, before, after}`
     * @param {String} data.requestOpId Stable per-record idempotency key
     * @returns {Promise<*>}
     * @protected
     */
    dispatchRecord({entry, record, requestOpId}) {
        return this.pipeline.update(this.buildRecordRequest({entry, record, requestOpId}))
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

            if (me.isDestroyed || me.#isPaused || !me.journal || !me.pipeline) {
                break
            }

            let journal = me.journal,
                pending = await journal.getPendingEntries();

            if (me.isDestroyed || me.journal !== journal) {
                break
            }

            me.updatePendingCount(pending.length);

            if (pending.length === 0) {
                me.#backoffAttempt = 0;

                if (me.syncState !== 'idle') {
                    me.syncState = 'idle'
                }

                break
            }

            me.syncState = 'syncing';

            let stopped = false;

            for (const entry of pending) {
                if (me.isDestroyed || me.#isPaused || me.journal !== journal) {
                    stopped = true;
                    break
                }

                let outcome = await me.processEntry(entry);

                ackedRecords += outcome.ackedRecords;

                if (outcome.status === 'synced') {
                    ackedEntries++;
                    me.updatePendingCount(journal.pendingCount)
                } else {
                    stopped = true;

                    if ((outcome.status === 'leased' || outcome.status === 'paused') && !me.isDestroyed) {
                        me.syncState = 'idle'
                    }

                    if ((outcome.status === 'offline' || outcome.status === 'leased')
                        && !me.isDestroyed
                        && !me.#isPaused
                        && outcome.retryDelayMs > 0) {
                        me.scheduleRetry(outcome.retryDelayMs)
                    }

                    break
                }
            }

            if (stopped || me.isDestroyed || me.journal !== journal) {
                break
            }

            let remaining = await journal.getPendingEntries();

            if (me.isDestroyed || me.journal !== journal) {
                break
            }

            me.updatePendingCount(remaining.length);

            if (remaining.length > 0) {
                me.#flushRequested = true
            } else {
                me.#backoffAttempt = 0;
                me.syncState       = 'idle'
            }
        } while (me.#flushRequested && !me.isDestroyed && !me.#isPaused);

        return {
            ackedEntries,
            ackedRecords,
            pendingCount: me.pendingCount,
            syncState   : me.syncState
        }
    }

    /**
     * @summary Fires `syncError` isolated from listener exceptions.
     * @param {Object}      data             Error payload
     * @param {String}      data.code        Typed outbox error code
     * @param {Object}      data.entry       Journal entry being drained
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
                me.fire('syncError', {code, entry, error, record, requestOpId, status})
            } catch (observerError) {
                Neo.logError(observerError)
            }
        }
    }

    /**
     * @summary Loads an existing durable dispatch plan for `entry.opId` or persists a freshly minted plan.
     * @param {Object} entry Pending journal entry
     * @returns {Promise<Object>}
     * @protected
     */
    async ensureDispatchPlan(entry) {
        let me       = this,
            expected = Array.isArray(entry.records) ? entry.records.length : 0,
            plan     = await me.loadDispatchPlan(entry.opId);

        if (plan && Array.isArray(plan.records) && plan.records.length === expected) {
            return plan
        }

        plan = me.createDispatchPlan(entry);
        await me.saveDispatchPlan(plan);

        return plan
    }

    /**
     * @summary Drains pending journal entries in ascending `seq` order, serializing concurrent calls cleanly.
     * @returns {Promise<{ackedEntries: Number, ackedRecords: Number, pendingCount: Number, syncState: String}>}
     */
    async flush() {
        let me = this;

        if (me.isDestroyed || me.#isPaused || !me.journal || !me.pipeline) {
            return {
                ackedEntries: 0,
                ackedRecords: 0,
                pendingCount: me.pendingCount,
                syncState   : me.syncState
            }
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
            if (me.#activeFlush === promise) {
                me.#activeFlush = null
            }
        }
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
     * @summary Classifies a dispatch failure into terminal 4xx error vs transient offline retry and persists plan state.
     * @param {Object} data              Failure context
     * @param {Number} data.ackedRecords Count of records already acked in this entry pass
     * @param {Object} data.entry        Parent journal entry
     * @param {*}      data.error        Rejection reason from `dispatchRecord`
     * @param {Object} data.member       Dispatch plan record member
     * @param {Object} data.plan         Parent dispatch plan
     * @param {Object} data.record       Record delta `{key, before, after}`
     * @returns {Promise<{ackedRecords: Number, retryDelayMs?: Number, status: String}>}
     * @protected
     */
    async handleDispatchError({ackedRecords, entry, error, member, plan, record}) {
        let me     = this,
            status = Number.isInteger(error?.status) ? error.status : null;

        if (me.isTerminalStatus(status)) {
            let isConflict = status === 409,
                code       = isConflict ? 'NEO_OUTBOX_CONFLICT' : 'NEO_OUTBOX_TERMINAL_ERROR';

            member.state     = isConflict ? 'conflict' : 'failed';
            member.leaseAt   = null;
            member.lastError = {
                message: error?.message || error?.statusText || String(error),
                status
            };

            try {
                await me.saveDispatchPlan(plan)
            } catch (storageError) {
                Neo.logError(storageError)
            }

            if (!me.isDestroyed) {
                me.syncState = 'error';
                me.emitSyncError({
                    code,
                    entry,
                    error,
                    record,
                    requestOpId: member.requestOpId,
                    status
                })
            }

            return {ackedRecords, status: 'error'}
        }

        // Preserve exact requestOpId and state 'inFlight' with leaseAt = 0 so cold restart or next retry re-dispatches immediately.
        member.state     = 'inFlight';
        member.leaseAt   = 0;
        member.lastError = {
            message: error?.message || error?.statusText || String(error),
            status
        };

        try {
            await me.saveDispatchPlan(plan)
        } catch (storageError) {
            Neo.logError(storageError)
        }

        if (!me.isDestroyed) {
            me.#backoffAttempt++;
            me.syncState = 'offline'
        }

        return {
            ackedRecords,
            retryDelayMs: me.computeBackoffDelay(me.#backoffAttempt),
            status      : 'offline'
        }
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
     * @param {String} entryOpId Journal entry `opId`
     * @returns {Promise<Object|null>}
     * @protected
     */
    async loadDispatchPlan(entryOpId) {
        let me         = this,
            connection = me.journal?.connection;

        if (!connection) {
            return null
        }

        let {data=[]} = await connection.read({
            key      : me.getPlanId(entryOpId),
            storeName: me.getPlanStoreName()
        });

        return data[0] || null
    }

    /**
     * @summary Synchronizes {@link #pendingCount} when the attached journal acknowledges entries.
     * @param {Object} [data={}]              Event payload from `OfflineJournal`
     * @param {Number} [data.pendingCount=0]  Updated pending count
     * @protected
     */
    onJournalEntriesAcked({pendingCount=0}={}) {
        !this.isDestroyed && this.updatePendingCount(pendingCount)
    }

    /**
     * @summary Updates {@link #pendingCount} and triggers automatic draining when the journal persists a new entry.
     * @param {Object} [data={}]              Event payload from `OfflineJournal`
     * @param {Number} [data.pendingCount=0]  Updated pending count
     * @protected
     */
    onJournalEntryPersisted({pendingCount=0}={}) {
        let me = this;

        if (me.isDestroyed) {
            return
        }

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

        if (!me.isDestroyed && !me.#isPaused) {
            me.flush().catch(error => Neo.logError(error))
        }
    }

    /**
     * @summary Suspends automatic draining and cancels any scheduled retry timer.
     */
    pause() {
        let me = this;

        me.#isPaused = true;
        me.clearRetryTimer()
    }

    /**
     * @summary Executes the durable per-record dispatch plan for one pending journal entry.
     * @param {Object} entry Pending journal entry
     * @returns {Promise<{ackedRecords: Number, retryDelayMs?: Number, status: String}>}
     * @protected
     */
    async processEntry(entry) {
        let me           = this,
            journal      = me.journal,
            ackedRecords = 0,
            plan;

        try {
            plan = await me.ensureDispatchPlan(entry)
        } catch (error) {
            if (!me.isDestroyed) {
                me.syncState = 'error';
                me.emitSyncError({
                    code       : 'NEO_OUTBOX_STORAGE_ERROR',
                    entry,
                    error,
                    record     : null,
                    requestOpId: null,
                    status     : null
                })
            }

            return {ackedRecords, status: 'error'}
        }

        for (let i = 0; i < plan.records.length; i++) {
            if (me.isDestroyed) {
                return {ackedRecords, status: 'destroyed'}
            }

            if (me.#isPaused || me.journal !== journal) {
                return {ackedRecords, status: 'paused'}
            }

            let member = plan.records[i],
                record = entry.records[i];

            if (member.state === 'acked') {
                continue
            }

            if (member.state === 'conflict' || member.state === 'failed') {
                me.syncState = 'error';
                return {ackedRecords, status: 'error'}
            }

            if (member.state === 'inFlight' && Number.isFinite(member.leaseAt) && member.leaseAt > 0) {
                let elapsed = Date.now() - member.leaseAt;

                if (elapsed < me.leaseTimeoutMs) {
                    return {
                        ackedRecords,
                        retryDelayMs: Math.max(1, me.leaseTimeoutMs - elapsed),
                        status      : 'leased'
                    }
                }
            }

            member.state        = 'inFlight';
            member.leaseAt      = Date.now();
            member.attemptCount = (member.attemptCount || 0) + 1;

            try {
                await me.saveDispatchPlan(plan)
            } catch (error) {
                if (!me.isDestroyed) {
                    me.syncState = 'error';
                    me.emitSyncError({
                        code       : 'NEO_OUTBOX_STORAGE_ERROR',
                        entry,
                        error,
                        record,
                        requestOpId: member.requestOpId,
                        status     : null
                    })
                }

                return {ackedRecords, status: 'error'}
            }

            if (me.isDestroyed) {
                return {ackedRecords, status: 'destroyed'}
            }

            me.inFlightCount = me.inFlightCount + 1;

            let response;

            try {
                response = await me.dispatchRecord({
                    entry,
                    record,
                    requestOpId: member.requestOpId
                })
            } catch (error) {
                if (!me.isDestroyed) {
                    me.inFlightCount = Math.max(0, me.inFlightCount - 1)
                }

                if (me.isDestroyed || me.journal !== journal) {
                    return {ackedRecords, status: 'destroyed'}
                }

                return await me.handleDispatchError({ackedRecords, entry, error, member, plan, record})
            }

            if (!me.isDestroyed) {
                me.inFlightCount = Math.max(0, me.inFlightCount - 1)
            }

            if (me.isDestroyed || me.journal !== journal) {
                return {ackedRecords, status: 'destroyed'}
            }

            let payload = Neo.isObject(response) && Object.hasOwn(response, 'data') ? response.data : response;

            if (!me.validateAck({entry, payload, record, requestOpId: member.requestOpId})) {
                let mismatchError = new Error(
                    `${me.className}: ACK mismatch for key "${record.key}" and opId "${member.requestOpId}"`
                );

                mismatchError.code = 'NEO_OUTBOX_ACK_MISMATCH';

                member.state     = 'failed';
                member.leaseAt   = null;
                member.lastError = {
                    code   : 'NEO_OUTBOX_ACK_MISMATCH',
                    message: mismatchError.message
                };

                try {
                    await me.saveDispatchPlan(plan)
                } catch (storageError) {
                    Neo.logError(storageError)
                }

                me.syncState = 'error';
                me.emitSyncError({
                    code       : 'NEO_OUTBOX_ACK_MISMATCH',
                    entry,
                    error      : mismatchError,
                    record,
                    requestOpId: member.requestOpId,
                    status     : response?.status ?? 200
                });

                return {ackedRecords, status: 'error'}
            }

            member.state     = 'acked';
            member.leaseAt   = null;
            member.ackedAt   = Date.now();
            member.lastError = null;
            member.receipt   = Neo.clone(payload, true);

            try {
                await me.saveDispatchPlan(plan)
            } catch (storageError) {
                if (!me.isDestroyed) {
                    me.syncState = 'error';
                    me.emitSyncError({
                        code       : 'NEO_OUTBOX_STORAGE_ERROR',
                        entry,
                        error      : storageError,
                        record,
                        requestOpId: member.requestOpId,
                        status     : null
                    })
                }

                return {ackedRecords, status: 'error'}
            }

            ackedRecords++;
            me.#backoffAttempt = 0;

            if (!me.isDestroyed) {
                try {
                    me.fire('recordAcked', {
                        entry,
                        receipt    : payload,
                        record,
                        requestOpId: member.requestOpId
                    })
                } catch (observerError) {
                    Neo.logError(observerError)
                }
            }
        }

        if (me.isDestroyed || me.journal !== journal) {
            return {ackedRecords, status: 'destroyed'}
        }

        try {
            await journal.markAcked({opIds: [entry.opId]})
        } catch (storageError) {
            if (!me.isDestroyed) {
                me.syncState = 'error';
                me.emitSyncError({
                    code       : 'NEO_OUTBOX_STORAGE_ERROR',
                    entry,
                    error      : storageError,
                    record     : null,
                    requestOpId: null,
                    status     : null
                })
            }

            return {ackedRecords, status: 'error'}
        }

        try {
            await me.deleteDispatchPlan(entry.opId)
        } catch (cleanupError) {
            Neo.logError(cleanupError)
        }

        let receipts = plan.records.map(item => item.receipt);

        if (!me.isDestroyed) {
            try {
                me.fire('entrySynced', {entry, receipts})
            } catch (observerError) {
                Neo.logError(observerError)
            }
        }

        return {ackedRecords, status: 'synced'}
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

        if (!me.isDestroyed && me.syncState === 'offline') {
            me.syncState = 'idle'
        }

        return me.flush()
    }

    /**
     * @summary Persists a dispatch plan record into durable storage.
     * @param {Object} plan Dispatch plan record
     * @returns {Promise<Object|null>}
     * @protected
     */
    async saveDispatchPlan(plan) {
        let me         = this,
            connection = me.journal?.connection;

        if (!connection) {
            return null
        }

        plan.updatedAt = Date.now();

        await connection.update({
            record   : Neo.clone(plan, true),
            storeName: me.getPlanStoreName()
        });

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

        if (me.isDestroyed || me.#isPaused) {
            return
        }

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

        if (me.#boundJournal === targetJournal) {
            return
        }

        me.detachJournalBinding();

        if (targetJournal && !targetJournal.isDestroyed) {
            me.#boundJournal          = targetJournal;
            me.#boundJournalPersistId = targetJournal.on('entryPersisted', me.onJournalEntryPersisted, me);
            me.#boundJournalAckId     = targetJournal.on('entriesAcked',   me.onJournalEntriesAcked,   me);
            me.updatePendingCount(targetJournal.pendingCount)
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

        if (!me.isDestroyed) {
            me.pendingCount = next
        }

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
