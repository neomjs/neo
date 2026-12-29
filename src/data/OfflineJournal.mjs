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
 * Non-local writes (`'hydrate'`, `'sync'`, and `StoreHistory#hydrateState`) never enqueue duplicate journal entries.
 * All persistence, acknowledgement, and compaction operations serialize through an internal promise queue so
 * callers can await durability via {@link #flush} while storage errors emit `journalError` without corrupting
 * in-memory store state or poisoning subsequent writes.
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
     * Fires after a journal entry is durably persisted to storage.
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
         * Reactive count of currently persisted `'pending'` journal entries.
         * @member {Number} pendingCount_=0
         * @readonly
         * @reactive
         */
        pendingCount_: 0,
        /**
         * Recovery lineage identifier persisted alongside history snapshots for restart verification.
         * Generated lazily via UUID when omitted.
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
     * Currently attached store instance (only when `#boundHistory` is null).
     * @member {Neo.data.Store|null} #boundStore=null
     * @private
     */
    #boundStore = null
    /**
     * Whether persisted head sequence and pending count have been loaded from the active connection.
     * @member {Boolean} #initialized=false
     * @private
     */
    #initialized = false
    /**
     * Last assigned monotonic journal sequence number.
     * @member {Number} #nextSeq=0
     * @private
     */
    #nextSeq = 0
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

        me.syncBindings()
    }

    /**
     * @summary Resets initialization state when the backing connection changes.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetConnection(value, oldValue) {
        let me = this;

        if (oldValue !== undefined) {
            me.#initialized = false;
            me.#nextSeq     = 0;
            me.pendingCount = 0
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
     * @summary Rebinds history/store observers when `store` changes.
     * @param {Neo.data.Store|null} value
     * @param {Neo.data.Store|null} oldValue
     * @protected
     */
    afterSetStore(value, oldValue) {
        oldValue !== undefined && !this.isDestroyed && this.syncBindings()
    }

    /**
     * @summary Resolves `connection` from a live instance, a config merged with `connectionDefaults`, or `null`.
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
            oldValue.destroy()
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
     * @summary Removes acknowledged journal entries up to `upToSeq` (or all acked entries) while retaining all pending entries.
     * @param {Object} [params={}]
     * @param {Number} [params.upToSeq] Optional inclusive maximum sequence number to delete
     * @returns {Promise<{removedCount: Number, upToSeq: Number|null}>}
     */
    async compact({upToSeq}={}) {
        let me = this;

        if (!me.connection) {
            return {removedCount: 0, upToSeq: upToSeq ?? null}
        }

        return me.enqueueWrite(async () => {
            try {
                await me.ensureInitialized();

                let {data=[]} = await me.connection.read({storeName: me.journalStoreName}),
                    toDelete  = data.filter(entry => entry?.state === 'acked'
                        && (upToSeq === undefined || entry.seq <= upToSeq)),
                    keys      = toDelete.map(entry => entry.seq);

                if (keys.length > 0) {
                    await me.connection.delete({keys, storeName: me.journalStoreName});
                    await me.connection.update({
                        record: {
                            id            : 'journalHead',
                            journalHeadSeq: me.#nextSeq,
                            recoveryId    : me.getRecoveryId(),
                            updatedAt     : Date.now()
                        },
                        storeName: me.metaStoreName
                    })
                }

                let result = {removedCount: keys.length, upToSeq: upToSeq ?? null};

                !me.isDestroyed && me.fire('compact', {...result});

                return result
            } catch (error) {
                !me.isDestroyed && me.fire('journalError', {entry: null, error, operation: 'compact'});
                throw error
            }
        })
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
            me.#boundHistory.un('stateChange', me.onHistoryStateChange, me)
        }

        if (me.#boundStore && !me.#boundStore.isDestroyed && me.#boundDeltaObserver) {
            me.#boundStore.unregisterDeltaObserver(me.#boundDeltaObserver)
        }

        me.#boundHistory = null;
        me.#boundStore   = null
    }

    /**
     * @summary Enqueues an asynchronous storage task on the serialized FIFO write queue without poisoning later tasks on rejection.
     * @param {Function} task Async task returning a Promise
     * @returns {Promise<*>}
     * @protected
     */
    enqueueWrite(task) {
        let me   = this,
            next = me.#writeQueue.then(task, task);

        me.#writeQueue = next.catch(() => {});

        return next
    }

    /**
     * @summary Loads existing head sequence and pending count from storage once per connection lifecycle.
     * @returns {Promise<Boolean>}
     * @protected
     */
    async ensureInitialized() {
        let me = this;

        if (!me.connection) {
            return false
        }

        if (me.#initialized) {
            return true
        }

        let {data=[]}    = await me.connection.read({storeName: me.journalStoreName}),
            metaRead     = await me.connection.read({keys: ['historySnapshot', 'journalHead'], storeName: me.metaStoreName}),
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

        for (const meta of metaRecords) {
            if (Number.isFinite(meta?.journalHeadSeq) && meta.journalHeadSeq > maxSeq) {
                maxSeq = meta.journalHeadSeq
            }
        }

        me.#nextSeq     = maxSeq;
        me.#initialized = true;

        if (!me.isDestroyed) {
            me.pendingCount = pendingCount
        }

        return true
    }

    /**
     * @summary Resolves once all currently queued journal writes, acknowledgements, and compactions have settled.
     * @returns {Promise<void>}
     */
    async flush() {
        await this.#writeQueue
    }

    /**
     * @summary Returns all persisted `'pending'` journal entries sorted ascending by `seq`.
     * @returns {Promise<Object[]>}
     */
    async getPendingEntries() {
        let me = this;

        if (!me.connection) {
            return []
        }

        await me.flush();
        await me.ensureInitialized();

        let {data=[]} = await me.connection.read({storeName: me.journalStoreName}),
            pending   = data.filter(entry => entry?.state === 'pending').sort((a, b) => a.seq - b.seq);

        return Neo.clone(pending, true)
    }

    /**
     * @summary Returns the stable recovery lineage identifier, generating one lazily if unset.
     * @returns {String}
     * @protected
     */
    getRecoveryId() {
        let me = this;

        if (!me.recoveryId) {
            me.recoveryId = generateUUID()
        }

        return me.recoveryId
    }

    /**
     * @summary Loads the last persisted `StoreHistory` snapshot suitable for direct `history.hydrateState(snapshot)`.
     * @returns {Promise<Object|null>}
     */
    async loadHistorySnapshot() {
        let me = this;

        if (!me.connection) {
            return null
        }

        await me.flush();

        let {data=[]} = await me.connection.read({key: 'historySnapshot', storeName: me.metaStoreName}),
            snapshot  = data[0]?.snapshot;

        return snapshot ? Neo.clone(snapshot, true) : null
    }

    /**
     * @summary Loads recovery lineage metadata persisted alongside the history snapshot and journal head.
     * @returns {Promise<Object|null>}
     */
    async loadRecoveryMeta() {
        let me = this;

        if (!me.connection) {
            return null
        }

        await me.flush();

        let {data=[]} = await me.connection.read({keys: ['historySnapshot', 'journalHead'], storeName: me.metaStoreName}),
            snap      = data.find(item => item?.id === 'historySnapshot'),
            head      = data.find(item => item?.id === 'journalHead');

        if (!snap && !head) {
            return null
        }

        let journalHeadSeq = Math.max(snap?.journalHeadSeq ?? 0, head?.journalHeadSeq ?? 0);

        return {
            historyCursor  : snap?.historyCursor ?? null,
            historySequence: snap?.historySequence ?? null,
            journalHeadSeq,
            recoveryId     : snap?.recoveryId ?? head?.recoveryId ?? null,
            updatedAt      : Math.max(snap?.updatedAt ?? 0, head?.updatedAt ?? 0) || null
        }
    }

    /**
     * @summary Marks pending journal entries matching `opIds` as `'acked'` and updates {@link #pendingCount}.
     * @param {Object}   [params={}]
     * @param {String[]} [params.opIds=[]] Operation identifiers to acknowledge
     * @returns {Promise<{ackedCount: Number, opIds: String[]}>}
     */
    async markAcked({opIds=[]}={}) {
        let me = this;

        if (!me.connection || !Array.isArray(opIds) || opIds.length === 0) {
            return {ackedCount: 0, opIds: []}
        }

        return me.enqueueWrite(async () => {
            try {
                await me.ensureInitialized();

                let idSet = new Set(opIds),
                    {data=[]} = await me.connection.read({storeName: me.journalStoreName}),
                    now       = Date.now(),
                    updated   = [],
                    pending   = 0;

                for (const entry of data) {
                    if (entry?.state === 'pending') {
                        if (idSet.has(entry.opId)) {
                            updated.push({...entry, ackedAt: now, state: 'acked'})
                        } else {
                            pending++
                        }
                    }
                }

                if (updated.length > 0) {
                    await me.connection.update({records: updated, storeName: me.journalStoreName})
                }

                if (!me.isDestroyed) {
                    me.pendingCount = pending
                }

                let ackedIds = updated.map(entry => entry.opId),
                    result   = {ackedCount: updated.length, opIds: ackedIds};

                !me.isDestroyed && me.fire('entriesAcked', {...result, pendingCount: pending});

                return result
            } catch (error) {
                !me.isDestroyed && me.fire('journalError', {entry: null, error, operation: 'markAcked'});
                throw error
            }
        })
    }

    /**
     * @summary Captures committed `append`, `undo`, and `redo` steps from the bound `StoreHistory`.
     *
     * Ignores `'hydrate'` events. For `'undo'`, swaps `before` and `after` so the persisted delta always
     * records the actual forward mutation applied to the store.
     * @param {Object} event `stateChange` payload from `Neo.data.History`
     * @protected
     */
    onHistoryStateChange(event) {
        let me     = this,
            action = event?.action;

        if (me.isDestroyed || !me.connection || action === 'hydrate' || !event?.row?.records?.length) {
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
            historyCursor   = event.cursor   ?? me.history?.cursor   ?? null,
            historySequence = event.sequence ?? me.history?.sequence ?? null,
            historySnapshot = me.history ? me.history.exportState() : null;

        me.enqueueWrite(() => me.persistEntry({
            action,
            historyCursor,
            historySequence,
            historySnapshot,
            origin,
            records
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
        let me = this;

        if (me.isDestroyed || !me.connection || me.history || origin === 'hydrate' || origin === 'sync' || !records?.length) {
            return
        }

        let cloned = Neo.clone(records, true);

        me.enqueueWrite(() => me.persistEntry({
            action         : 'edit',
            historyCursor  : null,
            historySequence: null,
            historySnapshot: null,
            origin         : origin || 'local',
            records        : cloned
        }))
    }

    /**
     * @summary Persists one journal entry (and optional history snapshot) inside the serialized write queue.
     *
     * Storage errors emit `journalError` without rejecting unhandled or corrupting subsequent queued writes.
     * @param {Object}      data
     * @param {String}      data.action
     * @param {Number|null} data.historyCursor
     * @param {Number|null} data.historySequence
     * @param {Object|null} data.historySnapshot
     * @param {String}      data.origin
     * @param {Object[]}    data.records
     * @returns {Promise<Object|null>}
     * @protected
     */
    async persistEntry({action, historyCursor, historySequence, historySnapshot, origin, records}) {
        let me    = this,
            entry = null;

        if (!me.connection) {
            return null
        }

        try {
            await me.ensureInitialized();

            let seq  = ++me.#nextSeq,
                opId = me.createOpId({seq});

            entry = me.buildEntry({action, historyCursor, historySequence, opId, origin, records, seq});

            await me.connection.update({record: entry, storeName: me.journalStoreName});

            if (!me.isDestroyed) {
                me.pendingCount = me.pendingCount + 1;
                me.fire('entryPersisted', {entry, pendingCount: me.pendingCount})
            }

            if (historySnapshot) {
                try {
                    await me.connection.update({
                        record: {
                            historyCursor  : historyCursor ?? null,
                            historySequence: historySequence ?? null,
                            id             : 'historySnapshot',
                            journalHeadSeq : seq,
                            recoveryId     : me.getRecoveryId(),
                            snapshot       : historySnapshot,
                            updatedAt      : entry.ts
                        },
                        storeName: me.metaStoreName
                    })
                } catch (snapshotError) {
                    !me.isDestroyed && me.fire('journalError', {entry, error: snapshotError, operation: 'persistHistorySnapshot'})
                }
            }

            return entry
        } catch (error) {
            !me.isDestroyed && me.fire('journalError', {entry, error, operation: 'persistEntry'});
            return null
        }
    }

    /**
     * @summary Synchronizes active listener/observer attachment according to {@link #history} and {@link #store}.
     * @protected
     */
    syncBindings() {
        let me = this;

        me.detachBindings();

        if (me.isDestroyed) {
            return
        }

        if (me.history) {
            me.#boundHistory = me.history;
            me.history.on('stateChange', me.onHistoryStateChange, me)
        } else if (me.store && me.#boundDeltaObserver) {
            me.#boundStore = me.store;
            me.store.registerDeltaObserver(me.#boundDeltaObserver)
        }
    }
}

export default Neo.setupClass(OfflineJournal);
