import {isDescriptor, mergeFrom} from '../core/ConfigSymbols.mjs';
import Base                      from '../core/Base.mjs';
import ClassSystemUtil           from '../util/ClassSystem.mjs';
import IndexedDB                 from './connection/IndexedDB.mjs';
import {generateUUID}            from '../util/UUID.mjs';

/**
 * @summary Durable offline mutation journal persisting ordered, idempotent Store and StoreHistory deltas in IndexedDB.
 *
 * Captures committed logical edits as monotonically sequenced, plain-JSON journal entries with globally unique
 * `opId` keys. When attached to a `Neo.data.StoreHistory` instance, observes committed `stateChange` events
 * (inverting `before`/`after` endpoints for `undo` steps so every entry represents the exact forward state
 * transition applied to the store) and persists the versioned history snapshot alongside the journal. When
 * operating without `StoreHistory`, observes committed local edits directly through `Neo.data.StoreOffline`.
 *
 * Each enqueued write captures its owning storage session (`connection`, store names, sequence floor, and
 * recovery lineage) so rebinding mid-flight or inside an `entryPersisted` listener never bleeds rows,
 * snapshots, or counters across databases. Non-local writes (`'hydrate'`, `'sync'`, and
 * `StoreHistory#hydrateState`) never enqueue duplicate journal entries. Storage writes finish independently
 * of observer callbacks, `journalError` fires on storage failures without poisoning subsequent writes, and
 * {@link #flush} rejects when any queued durability write since the previous flush failed.
 *
 * @class Neo.data.OfflineJournal
 * @extends Neo.core.Base
 */
class OfflineJournal extends Base {
    /**
     * Fires after acked entries are removed by {@link #compact}.
     * @event compact
     * @param {Object}      data
     * @param {Number}      data.removedCount
     * @param {Number|null} data.upToSeq
     */
    /**
     * Fires after pending entries are marked `'acked'` by {@link #markAcked}.
     * @event entriesAcked
     * @param {Object}   data
     * @param {Number}   data.ackedCount
     * @param {String[]} data.opIds
     * @param {Number}   data.pendingCount
     */
    /**
     * Fires after a journal entry (and any accompanying history snapshot attempt) settles in storage.
     * @event entryPersisted
     * @param {Object} data
     * @param {Object} data.entry
     * @param {Number} data.pendingCount
     */
    /**
     * Fires when a storage read, write, acknowledgement, or compaction operation fails.
     * @event journalError
     * @param {Object}      data
     * @param {Object|null} [data.entry]
     * @param {Error}       data.error
     * @param {String}      data.operation
     */

    /**
     * True automatically applies the `core.Observable` mixin.
     * @member {Boolean} observable=true
     * @static
     */
    static observable = true

    static config = {
        /**
         * @member {String} className='Neo.data.OfflineJournal'
         * @protected
         */
        className: 'Neo.data.OfflineJournal',
        /**
         * @member {String} ntype='offline-journal'
         * @protected
         */
        ntype: 'offline-journal',
        /**
         * Live IndexedDB connection instance, config object merged with {@link #connectionDefaults}, or `null`.
         * Borrowed instances remain the caller's responsibility; config-constructed connections are owned and
         * destroyed on replacement or teardown.
         * @member {Object|Neo.data.connection.IndexedDB|null} connection_=null
         * @reactive
         */
        connection_: null,
        /**
         * Instance or subclass overrides merged into {@link #connectionDefaults} via `[mergeFrom]`.
         * @member {Object|null} connectionConfig_=null
         * @reactive
         */
        connectionConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Default connection descriptor used when constructing an owned IndexedDB connection.
         * @member {Object} connectionDefaults_
         * @reactive
         */
        connectionDefaults_: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                module     : IndexedDB,
                [mergeFrom]: 'connectionConfig'
            }
        },
        /**
         * Optional `Neo.data.StoreHistory` (or `Neo.data.History`) instance to observe and snapshot.
         * When set, journal entries are captured from `stateChange` rather than direct store delta observation.
         * @member {Neo.data.History|null} history_=null
         * @reactive
         */
        history_: null,
        /**
         * IndexedDB object store name holding sequenced journal entries.
         * @member {String} journalStoreName_='journal'
         * @reactive
         */
        journalStoreName_: 'journal',
        /**
         * IndexedDB object store name holding history snapshot and recovery metadata records.
         * @member {String} metaStoreName_='meta'
         * @reactive
         */
        metaStoreName_: 'meta',
        /**
         * Reactive count of currently persisted `'pending'` journal entries for the active storage owner.
         * @member {Number} pendingCount_=0
         * @readonly
         * @reactive
         */
        pendingCount_: 0,
        /**
         * Optional IndexedDB object store name holding saved local rows on the shared database.
         * When configured (or passed to {@link #markAcked}), acknowledged fields are written into saved rows
         * atomically inside the same IndexedDB transaction that marks entries `'acked'`, and {@link #compact}
         * removes only acknowledged entries whose baseline was persisted.
         * @member {String|null} recordsStoreName_=null
         * @reactive
         */
        recordsStoreName_: null,
        /**
         * Recovery lineage identifier persisted alongside history snapshots for restart verification.
         * Adopts an existing persisted lineage on reopen when omitted, or generates a UUID lazily on first write.
         * @member {String|null} recoveryId_=null
         * @reactive
         */
        recoveryId_: null,
        /**
         * Optional `Neo.data.Store` observed directly via `Neo.data.StoreOffline` when {@link #history} is `null`.
         * @member {Neo.data.Store|null} store_=null
         * @reactive
         */
        store_: null
    }

    /**
     * In-flight flush promise shared by concurrent callers awaiting the same queue tail.
     * @member {Object|null} #activeFlush=null
     * @private
     */
    #activeFlush = null
    /**
     * Bound callback registered on `#boundStore`.
     * @member {Function|null} #boundDeltaObserver=null
     * @private
     */
    #boundDeltaObserver = null
    /**
     * Currently attached history instance.
     * @member {Neo.data.History|null} #boundHistory=null
     * @private
     */
    #boundHistory = null
    /**
     * Event listener id returned by `#boundHistory.on('stateChange', ...)`.
     * @member {String|null} #boundHistoryEventId=null
     * @private
     */
    #boundHistoryEventId = null
    /**
     * Currently attached store instance (only when `#boundHistory` is null).
     * @member {Neo.data.Store|null} #boundStore=null
     * @private
     */
    #boundStore = null
    /**
     * Unreported background storage failures accumulated since the last completed {@link #flush}.
     * @member {Object[]} #flushFailures=[]
     * @private
     */
    #flushFailures = []
    /**
     * Per-instance UUID prefix ensuring unique `opId` values across cold restarts.
     * @member {String|null} #opPrefix=null
     * @private
     */
    #opPrefix = null
    /**
     * True when this journal constructed its active connection and must destroy it on replacement or teardown.
     * @member {Boolean} #ownsConnection=false
     * @private
     */
    #ownsConnection = false
    /**
     * Number of queued write tasks not yet settled.
     * @member {Number} #pendingWriteCount=0
     * @private
     */
    #pendingWriteCount = 0
    /**
     * True when the caller explicitly configured `recoveryId` rather than adopting/minting one internally.
     * @member {Boolean} #recoveryIdExplicit=false
     * @private
     */
    #recoveryIdExplicit = false
    /**
     * Active storage session snapshot owning connection, store names, sequence floor, pending count, and lineage.
     * @member {Object|null} #session=null
     * @private
     */
    #session = null
    /**
     * Guard flag distinguishing internal `recoveryId` adoption from explicit caller assignment.
     * @member {Boolean} #settingInternalRecoveryId=false
     * @private
     */
    #settingInternalRecoveryId = false
    /**
     * Serialized FIFO promise chain for all storage mutations.
     * @member {Promise<void>} #writeQueue
     * @private
     */
    #writeQueue = Promise.resolve()

    /**
     * @summary Initializes the journal, instantiates a default connection if `connectionConfig` is provided, and binds observers.
     * @param {Object} [config={}]
     */
    construct(config={}) {
        let explicitNullConnection = Boolean(config && Object.hasOwn(config, 'connection') && config.connection === null);

        super.construct(config);

        let me = this;

        me.#boundDeltaObserver = delta => me.onStoreDelta(delta);

        if (!me.connection && me.connectionConfig && !explicitNullConnection) {
            me.connection = {}
        }

        me.#session ??= me.createSession();
        me.syncBindings()
    }

    /**
     * @summary Rotates the active storage session and resets the reactive pending counter when `connection` changes.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetConnection(value, oldValue) {
        let me = this;

        if (oldValue !== undefined) {
            // Read recoveryId so any batched set({connection, recoveryId}) updates #recoveryIdExplicit first.
            let currentRecoveryId = me.recoveryId;

            if (!me.#recoveryIdExplicit && currentRecoveryId !== null) {
                me.setInternalRecoveryId(null)
            }

            me.#session = me.createSession();
            me.updatePendingCount(0)
        }
    }

    /**
     * @summary Rebinds history/store observers when `history` changes.
     * @param {Neo.data.History|null} value
     * @param {Neo.data.History|null} oldValue
     * @protected
     */
    afterSetHistory(value, oldValue) {
        oldValue !== undefined && !this.isDestroyed && this.syncBindings()
    }

    /**
     * @summary Rotates the active storage session when `journalStoreName` changes.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetJournalStoreName(value, oldValue) {
        let me = this;

        if (oldValue !== undefined) {
            me.#session = me.createSession();
            me.updatePendingCount(0)
        }
    }

    /**
     * @summary Rotates the active storage session when `metaStoreName` changes.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetMetaStoreName(value, oldValue) {
        let me = this;

        if (oldValue !== undefined) {
            me.#session = me.createSession();
            me.updatePendingCount(0)
        }
    }

    /**
     * @summary Updates the active storage session's saved-row object store name when `recordsStoreName` changes.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetRecordsStoreName(value, oldValue) {
        if (oldValue !== undefined && this.#session) {
            this.#session.recordsStoreName = value || null
        }
    }

    /**
     * @summary Tracks explicit recovery lineage handovers and isolates queued writes on the prior session.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetRecoveryId(value, oldValue) {
        let me = this;

        if (me.#settingInternalRecoveryId) {
            return
        }

        me.#recoveryIdExplicit = Boolean(value);

        if (oldValue !== undefined && me.#session) {
            // Settle any batched connection change before rotating the active session for the new lineage.
            void me.connection;

            if (me.#session.recoveryId !== value || me.#session.explicitRecovery !== me.#recoveryIdExplicit) {
                me.#session = me.createSession()
            }
        }
    }

    /**
     * @summary Rebinds history/store observers when `store` changes.
     * @param {Neo.data.Store|null} value
     * @param {Neo.data.Store|null} oldValue
     * @protected
     */
    afterSetStore(value, oldValue) {
        oldValue !== undefined && !this.isDestroyed && this.syncBindings()
    }

    /**
     * @summary Clones `row` and merges plain or dotted-path field updates without mutating caller objects.
     * @param {Object} row    Base row object
     * @param {Object} fields Field-value map (flat or dotted paths)
     * @returns {Object}
     * @protected
     */
    applyRowFields(row, fields) {
        let target = Neo.clone(row || {}, true);

        for (let [name, value] of Object.entries(fields || {})) {
            if (name.includes('.')) {
                let parts   = name.split('.'),
                    cursor  = target,
                    lastIdx = parts.length - 1;

                for (let i = 0; i < lastIdx; i++) {
                    let part = parts[i];

                    if (!Neo.isObject(cursor[part])) {
                        cursor[part] = {}
                    }

                    cursor = cursor[part]
                }

                cursor[parts[lastIdx]] = Neo.clone(value, true)
            } else {
                target[name] = Neo.clone(value, true)
            }
        }

        return target
    }

    /**
     * @summary Resolves `connection` from a live instance, a config merged with `connectionDefaults`, or `null`.
     *
     * Defers destruction of a superseded owned connection until already-queued writes for that connection settle.
     * @param {Object|Neo.data.connection.IndexedDB|null} value
     * @param {Object|Neo.data.connection.IndexedDB|null} oldValue
     * @returns {Object|Neo.data.connection.IndexedDB|null}
     * @protected
     */
    beforeSetConnection(value, oldValue) {
        let me = this;

        if (value && value === oldValue) {
            return value
        }

        if (oldValue && me.#ownsConnection && !oldValue.isDestroyed) {
            if (me.#pendingWriteCount > 0) {
                let connToDestroy = oldValue;

                me.#writeQueue = me.#writeQueue.then(() => {
                    !connToDestroy.isDestroyed && connToDestroy.destroy()
                })
            } else {
                oldValue.destroy()
            }
        }

        me.#ownsConnection = false;

        if (!value) {
            return null
        }

        let isLiveInstance = Neo.typeOf(value) === 'NeoInstance'
            || (Neo.isObject(value) && typeof value.read === 'function' && typeof value.update === 'function');

        if (isLiveInstance) {
            return value
        }

        let defaults = [Neo.clone(me.connectionDefaults, true)];

        me.parseItemConfigs(defaults);

        let base = defaults[0];

        delete base[mergeFrom];

        let merged = Neo.mergeConfig(base, value, 'deep');

        if (!Array.isArray(merged.objectStores)) {
            merged.objectStores = me.buildDefaultObjectStores()
        }

        merged.storeName ??= me.journalStoreName;

        let instance = ClassSystemUtil.beforeSetInstance(merged, IndexedDB);

        me.#ownsConnection = Boolean(instance);

        return instance
    }

    /**
     * @summary Returns default multi-store IndexedDB descriptors for the journal and metadata object stores.
     * @returns {Object[]}
     * @protected
     */
    buildDefaultObjectStores() {
        let me = this;

        return [{
            indexes: [
                {keyPath: 'opId',  name: 'opId',  unique: true},
                {keyPath: 'state', name: 'state', unique: false}
            ],
            keyPath: 'seq',
            name   : me.journalStoreName
        }, {
            keyPath: 'id',
            name   : me.metaStoreName
        }]
    }

    /**
     * @summary Constructs one lossless plain-JSON journal entry record.
     * @param {Object}      data
     * @param {String}      data.action          `'append'`, `'undo'`, `'redo'`, or `'edit'`
     * @param {Number|null} data.historyCursor   History cursor after commit, or `null`
     * @param {Number|null} data.historySequence History sequence after commit, or `null`
     * @param {String}      data.opId            Globally unique idempotency key
     * @param {String}      data.origin          Write origin (`'local'` or `'history'`)
     * @param {Object[]}    data.records         Normalized `{key, before, after}` field delta records
     * @param {Number}      data.seq             Monotonic journal sequence number
     * @returns {Object}
     * @protected
     */
    buildEntry({action, historyCursor, historySequence, opId, origin, records, seq}) {
        return {
            action,
            historyCursor  : historyCursor ?? null,
            historySequence: historySequence ?? null,
            opId,
            origin,
            records,
            seq,
            state          : 'pending',
            ts             : Date.now()
        }
    }

    /**
     * @summary Removes acknowledged journal entries up to `upToSeq` (or all acked entries) while preserving the sequence floor.
     *
     * Persists the `journalHead` sequence floor BEFORE deleting acknowledged rows so a metadata write failure
     * leaves the floor proof intact and prevents cold restarts from reusing sequence numbers.
     * @param {Object} [params={}]
     * @param {Number} [params.upToSeq] Optional inclusive maximum sequence number to delete
     * @returns {Promise<{removedCount: Number, upToSeq: Number|null}>}
     */
    async compact({upToSeq}={}) {
        let me      = this,
            session = me.#session;

        if (!session?.connection) {
            return {removedCount: 0, upToSeq: upToSeq ?? null}
        }

        return me.enqueueWrite(async () => {
            try {
                await me.ensureInitialized(session);

                let requirePersisted = Boolean(session.recordsStoreName),
                    {data=[]}        = await session.connection.read({storeName: session.journalStoreName}),
                    toDelete         = data.filter(entry => entry?.state === 'acked'
                        && (requirePersisted ? entry.baselinePersisted === true : entry.baselinePersisted !== false)
                        && (upToSeq === undefined || entry.seq <= upToSeq)),
                    keys             = toDelete.map(entry => entry.seq);

                if (keys.length > 0) {
                    await session.connection.update({
                        record: {
                            id            : 'journalHead',
                            journalHeadSeq: session.nextSeq,
                            recoveryId    : me.getSessionRecoveryId(session),
                            updatedAt     : Date.now()
                        },
                        storeName: session.metaStoreName
                    });
                    await session.connection.delete({keys, storeName: session.journalStoreName})
                }

                let result = {removedCount: keys.length, upToSeq: upToSeq ?? null};

                if (!me.isDestroyed) {
                    try {
                        me.fire('compact', {...result})
                    } catch (observerError) {
                        Neo.logError(observerError)
                    }
                }

                return result
            } catch (error) {
                me.emitJournalError({entry: null, error, operation: 'compact'});
                throw error
            }
        })
    }

    /**
     * @summary Builds an error summarizing failed durability writes observed during {@link #flush}.
     * @param {Object[]} failures Failed `{entry, error, operation}` records
     * @returns {Error}
     * @protected
     */
    createFlushError(failures) {
        let operations = [...new Set(failures.map(item => item.operation))].join(', '),
            error      = new Error(
                `${this.className}: flush completed with ${failures.length} storage failure(s) (${operations})`,
                {cause: failures[0]?.error}
            );

        error.code     = 'NEO_OFFLINE_JOURNAL_FLUSH_INCOMPLETE';
        error.failures = failures;

        return error
    }

    /**
     * @summary Generates a globally unique, monotonic operation identifier for one journal entry.
     * @param {Object} data
     * @param {Number} data.seq Monotonic sequence number
     * @returns {String}
     * @protected
     */
    createOpId({seq}) {
        let me = this;

        me.#opPrefix ??= generateUUID();

        return `${me.#opPrefix}:${seq}`
    }

    /**
     * @summary Creates a fresh owner-scoped storage session snapshot for the current connection and config state.
     * @returns {Object}
     * @protected
     */
    createSession() {
        let me = this;

        return {
            connection      : me.connection,
            explicitRecovery: me.#recoveryIdExplicit,
            initialized     : false,
            journalStoreName: me.journalStoreName,
            metaStoreName   : me.metaStoreName,
            nextSeq         : 0,
            pendingCount    : 0,
            recordsStoreName: me.recordsStoreName || null,
            recoveryId      : me.#recoveryIdExplicit ? me.recoveryId : null
        }
    }

    /**
     * @summary Detaches all history and store observers and destroys any owned connection.
     * @param {Boolean} [silent=false] True to suppress destroy events
     */
    destroy(silent=false) {
        let me = this;

        me.detachBindings();

        if (me.#ownsConnection && me.connection && !me.connection.isDestroyed) {
            me.connection.destroy()
        }

        me.#ownsConnection = false;

        super.destroy(silent)
    }

    /**
     * @summary Unsubscribes from any currently bound history or store instance.
     * @protected
     */
    detachBindings() {
        let me = this;

        if (me.#boundHistory && !me.#boundHistory.isDestroyed) {
            if (me.#boundHistoryEventId) {
                me.#boundHistory.un('stateChange', me.#boundHistoryEventId)
            } else {
                me.#boundHistory.un('stateChange', me.onHistoryStateChange, me)
            }
        }

        if (me.#boundStore && !me.#boundStore.isDestroyed && me.#boundDeltaObserver) {
            me.#boundStore.unregisterDeltaObserver(me.#boundDeltaObserver)
        }

        me.#boundHistory        = null;
        me.#boundHistoryEventId = null;
        me.#boundStore          = null
    }

    /**
     * @summary Awaits completion of all currently queued storage operations without consuming flush failures.
     * @returns {Promise<void>}
     * @protected
     */
    async drainQueue() {
        let me = this,
            tail;

        while (tail !== me.#writeQueue) {
            tail = me.#writeQueue;
            await tail
        }
    }

    /**
     * @summary Emits `journalError` isolated from observer exceptions.
     * @param {Object}      data
     * @param {Object|null} data.entry
     * @param {Error}       data.error
     * @param {String}      data.operation
     * @protected
     */
    emitJournalError({entry, error, operation}) {
        let me = this;

        if (!me.isDestroyed) {
            try {
                me.fire('journalError', {entry, error, operation})
            } catch (observerError) {
                Neo.logError(observerError)
            }
        }
    }

    /**
     * @summary Enqueues an asynchronous storage task on the serialized FIFO write queue without poisoning later tasks on rejection.
     * @param {Function} task Async task returning a Promise
     * @returns {Promise<*>}
     * @protected
     */
    enqueueWrite(task) {
        let me = this;

        me.#pendingWriteCount++;

        let run = async () => {
                try {
                    return await task()
                } finally {
                    me.#pendingWriteCount--
                }
            },
            next = me.#writeQueue.then(run, run);

        me.#writeQueue = next.catch(() => {});

        return next
    }

    /**
     * @summary Loads existing head sequence, pending count, and persisted recovery lineage once per storage session.
     * @param {Object} [session=this.#session] Target storage session snapshot
     * @returns {Promise<Boolean>}
     * @protected
     */
    async ensureInitialized(session=this.#session) {
        let me = this;

        if (!session?.connection) {
            return false
        }

        if (session.initialized) {
            return true
        }

        let {data=[]}    = await session.connection.read({storeName: session.journalStoreName}),
            metaRead     = await session.connection.read({keys: ['historySnapshot', 'journalHead'], storeName: session.metaStoreName}),
            metaRecords  = metaRead?.data || [],
            maxSeq       = 0,
            pendingCount = 0;

        for (const entry of data) {
            if (Number.isFinite(entry?.seq) && entry.seq > maxSeq) {
                maxSeq = entry.seq
            }

            if (entry?.state === 'pending') {
                pendingCount++
            }
        }

        let snap = metaRecords.find(item => item?.id === 'historySnapshot') || null,
            head = metaRecords.find(item => item?.id === 'journalHead')     || null;

        for (const meta of metaRecords) {
            if (Number.isFinite(meta?.journalHeadSeq) && meta.journalHeadSeq > maxSeq) {
                maxSeq = meta.journalHeadSeq
            }

            if (Number.isFinite(meta?.snapshotHeadSeq) && meta.snapshotHeadSeq > maxSeq) {
                maxSeq = meta.snapshotHeadSeq
            }
        }

        let persistedRecoveryId = me.selectRecoveryId(head, snap);

        if (!session.explicitRecovery && !session.recoveryId && persistedRecoveryId) {
            session.recoveryId = persistedRecoveryId;

            if (me.#session === session && !me.isDestroyed) {
                me.setInternalRecoveryId(persistedRecoveryId)
            }
        }

        session.nextSeq      = maxSeq;
        session.pendingCount = pendingCount;
        session.initialized  = true;

        if (me.#session === session && !me.isDestroyed) {
            me.updatePendingCount(pendingCount)
        }

        return true
    }

    /**
     * @summary Resolves once all queued journal writes, acknowledgements, and compactions commit durably,
     * or rejects with `NEO_OFFLINE_JOURNAL_FLUSH_INCOMPLETE` if any queued background write failed.
     *
     * Always drains the entire queue and clears reported failures so subsequent writes and flushes remain usable.
     * @returns {Promise<void>}
     */
    async flush() {
        let me = this;

        if (me.#activeFlush && me.#activeFlush.tail === me.#writeQueue) {
            return me.#activeFlush.promise
        }

        let promise = (async () => {
            await me.drainQueue();

            let failures = me.#flushFailures.splice(0);

            if (failures.length > 0) {
                throw me.createFlushError(failures)
            }
        })();

        let entry = {promise, tail: me.#writeQueue};

        me.#activeFlush = entry;

        try {
            return await promise
        } finally {
            if (me.#activeFlush === entry) {
                me.#activeFlush = null
            }
        }
    }

    /**
     * @summary Returns all persisted `'pending'` journal entries sorted ascending by `seq`.
     * @returns {Promise<Object[]>}
     */
    async getPendingEntries() {
        let me      = this,
            session = me.#session;

        if (!session?.connection) {
            return []
        }

        await me.drainQueue();
        await me.ensureInitialized(session);

        let {data=[]} = await session.connection.read({storeName: session.journalStoreName}),
            pending   = data.filter(entry => entry?.state === 'pending').sort((a, b) => a.seq - b.seq);

        return Neo.clone(pending, true)
    }

    /**
     * @summary Returns the stable recovery lineage identifier for the active session, generating one lazily if unset.
     * @returns {String}
     * @protected
     */
    getRecoveryId() {
        return this.getSessionRecoveryId(this.#session)
    }

    /**
     * @summary Returns the stable recovery lineage identifier for `session`, generating one lazily if unset.
     * @param {Object|null} session Storage session snapshot
     * @returns {String}
     * @protected
     */
    getSessionRecoveryId(session) {
        let me = this;

        if (!session) {
            if (!me.recoveryId) {
                me.setInternalRecoveryId(generateUUID())
            }

            return me.recoveryId
        }

        if (!session.recoveryId) {
            session.recoveryId = generateUUID();

            if (me.#session === session && !me.isDestroyed) {
                me.setInternalRecoveryId(session.recoveryId)
            }
        }

        return session.recoveryId
    }

    /**
     * @summary Loads the last persisted `StoreHistory` snapshot when it is current with the persisted journal head.
     *
     * Returns `null` when no snapshot exists or when the persisted snapshot lags behind the persisted journal head
     * (e.g. after a failed snapshot write), preventing recovery from hydrating stale history state.
     * @returns {Promise<Object|null>}
     */
    async loadHistorySnapshot() {
        let me      = this,
            session = me.#session;

        if (!session?.connection) {
            return null
        }

        await me.drainQueue();
        await me.ensureInitialized(session);

        let {snap, snapshotStale} = await me.readRecoveryState(session);

        if (!snap?.snapshot || snapshotStale) {
            return null
        }

        return Neo.clone(snap.snapshot, true)
    }

    /**
     * @summary Loads truthful recovery lineage metadata persisted alongside the history snapshot and journal head.
     *
     * Keeps `journalHeadSeq` (latest journal sequence / floor) strictly separate from `snapshotHeadSeq` (the
     * exact sequence the persisted snapshot covers). When `snapshotHeadSeq < journalHeadSeq`, reports
     * `snapshotStale: true` and `null` for `historyCursor` / `historySequence` rather than projecting stale
     * snapshot state onto the newer journal head.
     * @returns {Promise<Object|null>}
     */
    async loadRecoveryMeta() {
        let me      = this,
            session = me.#session;

        if (!session?.connection) {
            return null
        }

        await me.drainQueue();
        await me.ensureInitialized(session);

        let {head, journalHeadSeq, snap, snapshotHeadSeq, snapshotStale} = await me.readRecoveryState(session);

        if (!snap && !head && journalHeadSeq === 0) {
            return null
        }

        return {
            historyCursor  : snapshotStale ? null : (snap?.historyCursor ?? null),
            historySequence: snapshotStale ? null : (snap?.historySequence ?? null),
            journalHeadSeq,
            recoveryId     : me.selectRecoveryId(head, snap),
            snapshotHeadSeq,
            snapshotStale,
            updatedAt      : Math.max(snap?.updatedAt ?? 0, head?.updatedAt ?? 0) || null
        }
    }

    /**
     * @summary Marks pending journal entries matching `opIds` as `'acked'`, optionally writing acknowledged fields into
     * saved local rows inside one atomic IndexedDB transaction while keeping newer pending edits usable (preserving
     * untouched fields and rebasing `before` when the server normalizes an accepted field), and updates {@link #pendingCount}.
     * @param {Object}        [params={}]
     * @param {String[]}      [params.opIds=[]]             Operation identifiers to acknowledge
     * @param {Object[]|null} [params.recordUpdates=null]   Optional `[{allowRebase?, entryAfter?, entrySeq?, fields, key, resolution?, serverRecord?}]` patches
     * @param {String|null}   [params.recordsStoreName=null] Saved-row object store override (defaults to {@link #recordsStoreName})
     * @returns {Promise<{ackedCount: Number, opIds: String[], rebasedOpIds: String[]}>}
     */
    async markAcked({opIds=[], recordUpdates=null, recordsStoreName=null}={}) {
        let me      = this,
            session = me.#session;

        if (!session?.connection || !Array.isArray(opIds) || opIds.length === 0) {
            return {ackedCount: 0, opIds: []}
        }

        return me.enqueueWrite(async () => {
            try {
                await me.ensureInitialized(session);

                let idSet              = new Set(opIds),
                    targetRecordsStore = recordsStoreName ?? session.recordsStoreName ?? null,
                    now                = Date.now(),
                    rebasedOpIds       = [],
                    updated            = [],
                    pending            = 0;

                if (targetRecordsStore) {
                    if (typeof session.connection.runTransaction !== 'function') {
                        let txErr = new Error(
                            `${me.className}: connection must implement runTransaction() to atomically persist acknowledged records to "${targetRecordsStore}"`
                        );

                        txErr.code = 'NEO_OFFLINE_JOURNAL_TRANSACTION_REQUIRED';
                        throw txErr
                    }

                    let txResult = await session.connection.runTransaction({
                        mode      : 'readwrite',
                        storeNames: [session.journalStoreName, targetRecordsStore],
                        operation : async stores => {
                            let journalStore     = stores[session.journalStoreName],
                                recStore         = stores[targetRecordsStore],
                                rows             = await session.connection.promisifyRequest(journalStore.getAll()),
                                matched          = [],
                                remainingPending = [];

                            for (let entry of rows || []) {
                                if (entry?.state === 'pending') {
                                    if (idSet.has(entry.opId)) {
                                        matched.push(entry)
                                    } else {
                                        remainingPending.push(entry)
                                    }
                                }
                            }

                            if (matched.length === 0) {
                                return {pending: remainingPending.length, rebasedOpIds: [], updated: []}
                            }

                            matched.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
                            remainingPending.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));

                            let {rebasedEntries, rowPatches} = me.reconcileAckPendingEntries({
                                    entries       : matched,
                                    pendingEntries: remainingPending,
                                    recordUpdates
                                }),
                                keyPath    = typeof recStore.keyPath === 'string' && recStore.keyPath.length > 0
                                    ? recStore.keyPath
                                    : null,
                                stagedRows = new Map();

                            for (let item of rowPatches) {
                                let keyToken = String(item.key),
                                    existing = stagedRows.has(keyToken)
                                        ? stagedRows.get(keyToken)
                                        : await session.connection.promisifyRequest(recStore.get(item.key)),
                                    baseRow  = existing !== undefined
                                        ? existing
                                        : Neo.isObject(item.serverRecord)
                                            ? Neo.clone(item.serverRecord, true)
                                            : null;

                                if (!baseRow) continue;

                                if (existing === undefined && item.pendingBeforeFallback) {
                                    baseRow = me.applyRowFields(baseRow, item.pendingBeforeFallback)
                                }

                                let merged = me.applyRowFields(baseRow, item.fields);

                                if (keyPath && merged[keyPath] === undefined) {
                                    merged[keyPath] = item.key
                                }

                                stagedRows.set(keyToken, merged);
                                await session.connection.promisifyRequest(recStore.put(merged))
                            }

                            let ackedEntries = matched.map(entry => ({
                                ...entry,
                                ackedAt          : now,
                                baselinePersisted: true,
                                state            : 'acked'
                            }));

                            await session.connection.runRequests(
                                [...ackedEntries, ...rebasedEntries],
                                record => journalStore.put(record)
                            );

                            return {
                                pending     : remainingPending.length,
                                rebasedOpIds: rebasedEntries.map(entry => entry.opId),
                                updated     : ackedEntries
                            }
                        }
                    });

                    pending      = txResult.pending;
                    rebasedOpIds = txResult.rebasedOpIds;
                    updated      = txResult.updated
                } else {
                    let {data=[]}        = await session.connection.read({storeName: session.journalStoreName}),
                        matched          = [],
                        remainingPending = [];

                    for (const entry of data) {
                        if (entry?.state === 'pending') {
                            if (idSet.has(entry.opId)) {
                                matched.push(entry)
                            } else {
                                remainingPending.push(entry)
                            }
                        }
                    }

                    pending = remainingPending.length;

                    if (matched.length > 0) {
                        matched.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
                        remainingPending.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));

                        let {rebasedEntries} = me.reconcileAckPendingEntries({
                            entries       : matched,
                            pendingEntries: remainingPending,
                            recordUpdates
                        });

                        rebasedOpIds = rebasedEntries.map(entry => entry.opId);
                        updated      = matched.map(entry => ({...entry, ackedAt: now, state: 'acked'}));

                        await session.connection.update({
                            records  : [...updated, ...rebasedEntries],
                            storeName: session.journalStoreName
                        })
                    }
                }

                session.pendingCount = pending;

                if (me.#session === session && !me.isDestroyed) {
                    try {
                        me.updatePendingCount(pending)
                    } catch (observerError) {
                        Neo.logError(observerError)
                    }
                }

                let ackedIds = updated.map(entry => entry.opId),
                    result   = {
                        ackedCount: updated.length,
                        opIds     : ackedIds,
                        ...(rebasedOpIds.length > 0 ? {rebasedOpIds} : {})
                    };

                if (!me.isDestroyed) {
                    try {
                        me.fire('entriesAcked', {...result, pendingCount: pending})
                    } catch (observerError) {
                        Neo.logError(observerError)
                    }
                }

                return result
            } catch (error) {
                me.emitJournalError({entry: null, error, operation: 'markAcked'});
                throw error
            }
        })
    }

    /**
     * @summary Captures committed `append`, `undo`, and `redo` steps from the bound `StoreHistory`.
     *
     * Ignores `'hydrate'` events. For `'undo'`, swaps `before` and `after` so the persisted delta always
     * records the actual forward mutation applied to the store. Snapshots the owning storage session at
     * event time so a subsequent rebind never redirects the write or its history snapshot.
     * @param {Object} event `stateChange` payload from `Neo.data.History`
     * @protected
     */
    onHistoryStateChange(event) {
        let me      = this,
            action  = event?.action,
            session = me.#session,
            history = me.#boundHistory;

        if (me.isDestroyed || !session?.connection || !history || action === 'hydrate' || !event?.row?.records?.length) {
            return
        }

        if (action !== 'append' && action !== 'undo' && action !== 'redo') {
            return
        }

        let isUndo  = action === 'undo',
            records = event.row.records.map(rec => ({
                after : Neo.clone(isUndo ? rec.before : rec.after,  true),
                before: Neo.clone(isUndo ? rec.after  : rec.before, true),
                key   : rec.key
            })),
            origin          = action === 'append' ? 'local' : 'history',
            historyCursor   = event.cursor   ?? history.cursor   ?? null,
            historySequence = event.sequence ?? history.sequence ?? null,
            historySnapshot = history.exportState();

        me.enqueueWrite(() => me.persistEntry({
            action,
            historyCursor,
            historySequence,
            historySnapshot,
            origin,
            records,
            session
        }))
    }

    /**
     * @summary Captures committed local edits from `StoreOffline` when no `StoreHistory` is attached.
     * @param {Object}   delta
     * @param {String}   delta.origin  Write origin
     * @param {Object[]} delta.records Normalized `{key, before, after}` records
     * @protected
     */
    onStoreDelta({origin, records}) {
        let me      = this,
            session = me.#session;

        if (me.isDestroyed || !session?.connection || me.#boundHistory || origin === 'hydrate' || origin === 'sync' || !records?.length) {
            return
        }

        let cloned = Neo.clone(records, true);

        me.enqueueWrite(() => me.persistEntry({
            action         : 'edit',
            historyCursor  : null,
            historySequence: null,
            historySnapshot: null,
            origin         : origin || 'local',
            records        : cloned,
            session
        }))
    }

    /**
     * @summary Persists one journal entry (and optional history snapshot) inside the serialized write queue.
     *
     * Completes all durable storage writes against the captured `session` before invoking {@link #updatePendingCount}
     * and firing `entryPersisted`, isolating observer exceptions from storage. Storage errors emit `journalError`
     * and record an incomplete-flush failure without poisoning subsequent queued writes.
     * @param {Object}      data
     * @param {String}      data.action
     * @param {Number|null} data.historyCursor
     * @param {Number|null} data.historySequence
     * @param {Object|null} data.historySnapshot
     * @param {String}      data.origin
     * @param {Object[]}    data.records
     * @param {Object}      [data.session] Captured owning storage session snapshot
     * @returns {Promise<Object|null>}
     * @protected
     */
    async persistEntry({action, historyCursor, historySequence, historySnapshot, origin, records, session=this.#session}) {
        let me    = this,
            entry = null,
            seq   = null;

        if (!session?.connection) {
            return null
        }

        try {
            await me.ensureInitialized(session);

            seq = ++session.nextSeq;

            let opId = me.createOpId({seq});

            entry = me.buildEntry({action, historyCursor, historySequence, opId, origin, records, seq});

            await session.connection.update({record: entry, storeName: session.journalStoreName});
            session.pendingCount++
        } catch (error) {
            me.#flushFailures.push({entry, error, operation: 'persistEntry'});
            me.emitJournalError({entry, error, operation: 'persistEntry'});
            return null
        }

        if (historySnapshot) {
            try {
                await session.connection.update({
                    record: {
                        historyCursor  : historyCursor ?? null,
                        historySequence: historySequence ?? null,
                        id             : 'historySnapshot',
                        journalHeadSeq : seq,
                        recoveryId     : me.getSessionRecoveryId(session),
                        snapshot       : historySnapshot,
                        snapshotHeadSeq: seq,
                        updatedAt      : entry.ts
                    },
                    storeName: session.metaStoreName
                })
            } catch (snapshotError) {
                me.#flushFailures.push({entry, error: snapshotError, operation: 'persistHistorySnapshot'});
                me.emitJournalError({entry, error: snapshotError, operation: 'persistHistorySnapshot'})
            }
        }

        let count = session.pendingCount;

        if (me.#session === session && !me.isDestroyed) {
            try {
                me.updatePendingCount(count)
            } catch (observerError) {
                Neo.logError(observerError)
            }
        }

        if (!me.isDestroyed) {
            try {
                me.fire('entryPersisted', {entry, pendingCount: count})
            } catch (observerError) {
                Neo.logError(observerError)
            }
        }

        return entry
    }

    /**
     * @summary Reads persisted journal entries and recovery metadata to compute truthful head and snapshot freshness.
     * @param {Object} session Target storage session snapshot
     * @returns {Promise<{head: Object|null, journalHeadSeq: Number, snap: Object|null, snapshotHeadSeq: Number|null, snapshotStale: Boolean}>}
     * @protected
     */
    async readRecoveryState(session) {
        let {data: entries=[]} = await session.connection.read({storeName: session.journalStoreName}),
            {data: meta=[]}    = await session.connection.read({keys: ['historySnapshot', 'journalHead'], storeName: session.metaStoreName}),
            snap               = meta.find(item => item?.id === 'historySnapshot') || null,
            head               = meta.find(item => item?.id === 'journalHead')     || null,
            maxEntrySeq        = 0;

        for (const entry of entries) {
            if (Number.isFinite(entry?.seq) && entry.seq > maxEntrySeq) {
                maxEntrySeq = entry.seq
            }
        }

        let snapshotHeadSeq = Number.isFinite(snap?.snapshotHeadSeq)
                ? snap.snapshotHeadSeq
                : Number.isFinite(snap?.journalHeadSeq) ? snap.journalHeadSeq : null,
            journalHeadSeq  = Math.max(
                maxEntrySeq,
                Number.isFinite(head?.journalHeadSeq) ? head.journalHeadSeq : 0,
                snapshotHeadSeq ?? 0
            ),
            snapshotStale   = Boolean(snap && (snapshotHeadSeq === null || snapshotHeadSeq < journalHeadSeq));

        return {head, journalHeadSeq, snap, snapshotHeadSeq, snapshotStale}
    }

    /**
     * @summary Reads a flat or dotted field path from a plain row object without throwing on missing segments.
     * @param {Object|null} row   Source row object
     * @param {String}      field Flat or dot-delimited field name
     * @returns {{found: Boolean, value: *}}
     * @protected
     */
    readRowField(row, field) {
        if (!Neo.isObject(row) || typeof field !== 'string') {
            return {found: false, value: undefined}
        }

        if (Object.hasOwn(row, field)) {
            return {found: true, value: row[field]}
        }

        if (!field.includes('.')) {
            return {found: false, value: undefined}
        }

        let cursor = row;

        for (let part of field.split('.')) {
            if (!Neo.isObject(cursor) || !Object.hasOwn(cursor, part)) {
                return {found: false, value: undefined}
            }

            cursor = cursor[part]
        }

        return {found: true, value: cursor}
    }

    /**
     * @summary Computes saved-row patches and rebased newer pending entries for an acknowledgement pass so newer
     * pending edits on the same row remain replayable offline and never falsely conflict on server-normalized values.
     *
     * For each field touched by a strictly newer pending edit on the same key, the earliest such pending edit decides:
     * - untouched by the acknowledged edit -> omitted from saved-row writes so the existing saved value stays intact;
     * - touched by the acknowledged edit and normalized by the server under an accepted write (not `'server-wins'` or
     *   `'custom-merge'`) -> updates that earliest pending edit's `before[field]` and the saved row to the server form;
     * - otherwise -> writes the value the acknowledged edit sent so the newer pending edit stays replayable.
     * @param {Object}        data
     * @param {Object[]}      [data.entries=[]]        Matched journal entries being acknowledged, sorted ascending by `seq`
     * @param {Object[]}      [data.pendingEntries=[]] Remaining pending journal entries, sorted ascending by `seq`
     * @param {Object[]|null} [data.recordUpdates=null] Optional explicit patches from {@link Neo.data.OutboxConflicts#buildAckRecordUpdates}
     * @returns {{rebasedEntries: Object[], rowPatches: Object[]}}
     * @protected
     */
    reconcileAckPendingEntries({entries=[], pendingEntries=[], recordUpdates=null}={}) {
        let me            = this,
            patchList     = me.resolveAckRecordUpdates({entries, recordUpdates}),
            pendingClones = pendingEntries.map(entry => Neo.clone(entry, true)),
            rebasedSeqs   = new Set(),
            rowPatches    = [];

        for (let item of patchList) {
            let keyStr              = String(item.key),
                itemSeq             = Number.isFinite(item.entrySeq) ? item.entrySeq : -1,
                firstPendingByField = new Map();

            for (let pendingEntry of pendingClones) {
                if (!Number.isFinite(pendingEntry?.seq) || pendingEntry.seq <= itemSeq) continue;

                for (let rec of pendingEntry.records || []) {
                    if (!rec || String(rec.key) !== keyStr) continue;

                    for (let name of new Set([...Object.keys(rec.before || {}), ...Object.keys(rec.after || {})])) {
                        if (!firstPendingByField.has(name)) {
                            firstPendingByField.set(name, {entry: pendingEntry, record: rec})
                        }
                    }
                }
            }

            let effectiveFields       = {},
                pendingBeforeFallback = {},
                hasFallback           = false,
                fieldNames            = new Set([
                    ...Object.keys(item.fields     || {}),
                    ...Object.keys(item.entryAfter || {}),
                    ...firstPendingByField.keys()
                ]);

            for (let name of fieldNames) {
                let firstPending = firstPendingByField.get(name);

                if (!firstPending) {
                    if (Object.hasOwn(item.fields, name)) {
                        effectiveFields[name] = Neo.clone(item.fields[name], true)
                    }

                    continue
                }

                let ackTouched = Object.hasOwn(item.entryAfter, name);

                if (!ackTouched) {
                    if (Object.hasOwn(firstPending.record.before || {}, name)) {
                        pendingBeforeFallback[name] = Neo.clone(firstPending.record.before[name], true);
                        hasFallback                 = true
                    }

                    continue
                }

                let sentValue    = item.entryAfter[name],
                    serverLookup = item.allowRebase && item.serverRecord
                        ? me.readRowField(item.serverRecord, name)
                        : {found: false, value: undefined};

                if (serverLookup.found && !Neo.isEqual(sentValue, serverLookup.value)) {
                    if (!Neo.isObject(firstPending.record.before)) {
                        firstPending.record.before = {}
                    }

                    if (!Neo.isEqual(firstPending.record.before[name], serverLookup.value)) {
                        firstPending.record.before[name] = Neo.clone(serverLookup.value, true);
                        rebasedSeqs.add(firstPending.entry.seq)
                    }

                    effectiveFields[name] = Neo.clone(serverLookup.value, true)
                } else {
                    effectiveFields[name] = Neo.clone(sentValue, true)
                }
            }

            rowPatches.push({
                fields               : effectiveFields,
                key                  : item.key,
                pendingBeforeFallback: hasFallback ? pendingBeforeFallback : null,
                serverRecord         : item.serverRecord
            })
        }

        return {
            rebasedEntries: pendingClones.filter(entry => rebasedSeqs.has(entry.seq)),
            rowPatches
        }
    }

    /**
     * @summary Resolves the ordered list of saved-row and pending-rebase descriptors for acknowledged entries.
     * @param {Object}        data
     * @param {Object[]}      data.entries       Matched journal entries sorted ascending by `seq`
     * @param {Object[]|null} data.recordUpdates Optional explicit patches supplied by the caller
     * @returns {Object[]}
     * @protected
     */
    resolveAckRecordUpdates({entries=[], recordUpdates=null}={}) {
        if (Array.isArray(recordUpdates)) {
            let fallbackSeq = entries[0]?.seq ?? null;

            return recordUpdates
                .filter(item => item && item.key !== undefined && item.key !== null)
                .map(item => {
                    let resolution = item.resolution || 'ack';

                    return {
                        allowRebase : item.allowRebase ?? (resolution !== 'server-wins' && resolution !== 'custom-merge'),
                        entryAfter  : Neo.isObject(item.entryAfter) ? item.entryAfter : (Neo.isObject(item.fields) ? item.fields : {}),
                        entrySeq    : Number.isFinite(item.entrySeq) ? item.entrySeq : fallbackSeq,
                        fields      : Neo.isObject(item.fields) ? item.fields : {},
                        key         : item.key,
                        resolution,
                        serverRecord: Neo.isObject(item.serverRecord) ? item.serverRecord : null
                    }
                })
        }

        let updates = [];

        for (let entry of entries) {
            for (let rec of entry?.records || []) {
                if (rec && rec.key !== undefined && rec.key !== null) {
                    let after = Neo.isObject(rec.after) ? rec.after : {};

                    updates.push({
                        allowRebase : true,
                        entryAfter  : after,
                        entrySeq    : entry?.seq ?? null,
                        fields      : after,
                        key         : rec.key,
                        resolution  : 'ack',
                        serverRecord: null
                    })
                }
            }
        }

        return updates
    }

    /**
     * @summary Selects the authoritative persisted `recoveryId` from stored metadata records.
     * @param {Object|null} head `journalHead` metadata record
     * @param {Object|null} snap `historySnapshot` metadata record
     * @returns {String|null}
     * @protected
     */
    selectRecoveryId(head, snap) {
        let headId = head?.recoveryId || null,
            snapId = snap?.recoveryId || null;

        if (headId && snapId) {
            let headSeq = Number.isFinite(head.journalHeadSeq) ? head.journalHeadSeq : 0,
                snapSeq = Number.isFinite(snap.snapshotHeadSeq)
                    ? snap.snapshotHeadSeq
                    : Number.isFinite(snap.journalHeadSeq) ? snap.journalHeadSeq : 0;

            if (headSeq > snapSeq) {
                return headId
            }

            if (snapSeq > headSeq) {
                return snapId
            }

            return (head.updatedAt ?? 0) >= (snap.updatedAt ?? 0) ? headId : snapId
        }

        return headId || snapId || null
    }

    /**
     * @summary Updates {@link #recoveryId} internally without marking it as an explicit caller override.
     * @param {String|null} value
     * @protected
     */
    setInternalRecoveryId(value) {
        let me = this;

        me.#settingInternalRecoveryId = true;

        try {
            me.recoveryId = value
        } finally {
            me.#settingInternalRecoveryId = false
        }
    }

    /**
     * @summary Synchronizes active listener/observer attachment according to {@link #history} and {@link #store}.
     *
     * Settles batched reactive configs before comparing bindings so any config order attaches each listener
     * at most once and detaches superseded targets cleanly.
     * @protected
     */
    syncBindings() {
        let me = this;

        if (me.isDestroyed) {
            me.detachBindings();
            return
        }

        // Read reactive configs first so any pending batched set() entries settle before comparing bindings.
        let targetHistory = me.history,
            targetStore   = targetHistory ? null : me.store;

        if (me.isDestroyed) {
            me.detachBindings();
            return
        }

        if (me.history !== targetHistory || (!me.history && me.store !== targetStore)) {
            targetHistory = me.history;
            targetStore   = targetHistory ? null : me.store
        }

        if (me.#boundHistory === targetHistory && me.#boundStore === targetStore) {
            return
        }

        me.detachBindings();

        if (targetHistory) {
            me.#boundHistory        = targetHistory;
            me.#boundHistoryEventId = targetHistory.on('stateChange', me.onHistoryStateChange, me)
        } else if (targetStore && me.#boundDeltaObserver) {
            me.#boundStore = targetStore;
            targetStore.registerDeltaObserver(me.#boundDeltaObserver)
        }
    }

    /**
     * @summary Updates the reactive {@link #pendingCount} counter when the journal is active.
     *
     * Subclasses may override this hook to observe, clamp, or mirror pending-entry count transitions.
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
}

export default Neo.setupClass(OfflineJournal);
