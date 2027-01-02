import Base          from '../core/Base.mjs';
import Collection    from '../collection/Base.mjs';
import RecordFactory from './RecordFactory.mjs';

const
    noMapKeySymbol          = Symbol('noMapKey'),
    nonReactiveConfigKeys   = new WeakMap(),
    ownValuesSymbol         = Symbol.for('ownValues'),
    retiredSealRecords      = new WeakSet(),
    sealGuardedInstanceKeys = ['writeOrigin'],
    sealingStores           = new WeakMap();

/**
 * @summary Atomic `{seal}` orchestration, all-keys validation, re-entry guards, raw-row preparation/rollback,
 * lazy-hydration rollback, and nested shared-history checkpointing mixin for `Neo.data.Store`.
 *
 * Keeps `Store#updateRows(changes, {seal})`, `Store#updateRowsSealed(changes, seal)`, and
 * `StoreOffline#updateRowsReviewed(changes, admission)` mutually exclusive while preserving the single-argument
 * `writeRows(rows)` override contract across all Store subclasses.
 *
 * @class Neo.data.StoreSeal
 * @extends Neo.core.Base
 */
class StoreSeal extends Base {
    static config = {
        /**
         * @member {String} className='Neo.data.StoreSeal'
         * @protected
         */
        className: 'Neo.data.StoreSeal'
    }

    /**
     * @summary Validates that every requested change key resolves to a held row on this store before any write or seal runs.
     * Shared by `Store#updateRows(changes, {seal})` and `StoreOffline#updateRowsReviewed(changes, admission)`.
     * @param {Object[]} changes              `[{key, values}]` entries to check
     * @param {Object}   [options={}]         Validation options
     * @param {Boolean}  [options.allowEmpty] True to permit an empty `changes` list (default `true`)
     * @param {String}   [options.message]    Optional custom error message when validation fails
     * @protected
     */
    assertAllRowKeys(changes, options={}) {
        let me         = this,
            allowEmpty = options.allowEmpty !== false,
            message    = options.message,
            missing    = [];

        if (!allowEmpty && !changes.length) {
            throw new Error(message || `${me.className}: batch requires at least one row`)
        }

        for (const {key} of changes) {
            if (me.getRow(key) === undefined) {
                missing.push(key)
            }
        }

        if (missing.length) {
            throw new Error(message || `${me.className}: target row not found: ${missing.join(', ')}`)
        }
    }

    /**
     * @summary Refuses `Store#updateRowsSealed` when an `updateRows({seal})` batch is pending or actively executing.
     * @param {Boolean} [hasPendingSeal=false] True when a caller seal carrier is armed on this store
     * @protected
     */
    assertCanEnterHistorySeal(hasPendingSeal=false) {
        let me = this;

        me.assertNotSealing();

        if (hasPendingSeal) {
            throw new Error(`${me.className}: updateRowsSealed cannot run inside an active updateRows seal`)
        }
    }

    /**
     * @summary Enforces mutual exclusion and strict all-keys validation before entering `StoreOffline#updateRowsReviewed`.
     * @param {Object[]} changes `[{key, values}]` entries for the reviewed batch
     * @protected
     */
    assertCanEnterReviewed(changes) {
        let me = this;

        me.assertNotSealing();

        if (me.hasPendingRowSeal()) {
            throw new Error(`${me.className}: updateRowsReviewed cannot run inside an active updateRows seal`)
        }

        if (me.hasActiveHistorySeal() || me.writeOrigin === 'history') {
            throw new Error(`${me.className}: reviewed batch cannot run under a history replay seal`)
        }

        me.assertAllRowKeys(changes, {
            allowEmpty: false,
            message   : `${me.className}: reviewed batch target row is missing`
        })
    }

    /**
     * @summary Refuses `Store#updateRows(changes, {seal})` when another sealed writer is active on this store.
     * @param {Object}      [data={}]             Active sealed-writer state on this store
     * @param {Boolean}     [data.hasHistorySeal] True when a history replay seal is armed
     * @param {Boolean}     [data.hasPendingSeal] True when another caller seal is armed
     * @param {Object|null} [data.reviewed]       Active reviewed batch state passed to `updateRowBatch`
     * @protected
     */
    assertCanEnterSeal({hasHistorySeal=false, hasPendingSeal=false, reviewed=null}={}) {
        let me = this;

        if (reviewed || me.hasActiveReviewedBatch()) {
            throw new Error(`${me.className}: updateRows({seal}) cannot run inside an active updateRowsReviewed batch`)
        }

        if (hasHistorySeal || me.writeOrigin === 'history') {
            throw new Error(`${me.className}: updateRows({seal}) cannot run inside a history replay seal`)
        }

        if (hasPendingSeal || me.isSealingRowBatch()) {
            throw new Error(`${me.className}: updateRows({seal}) cannot nest inside another active updateRows seal`)
        }
    }

    /**
     * @summary Throws synchronously if a caller `updateRows({seal})` callback is currently executing on this store.
     * @protected
     */
    assertNotSealing() {
        if (sealingStores.has(this)) {
            throw new Error(`${this.className}: cannot mutate store while its updateRows seal is running`)
        }
    }

    /**
     * @summary Throws if a caller `{seal}` carrier was not consumed by `writeRows()`.
     * @param {Object|null} carrier Pending seal carrier created in `Store#updateRowBatch`
     * @protected
     */
    assertRowSealConsumed(carrier) {
        if (carrier && !carrier.consumed) {
            throw new Error(`${this.className}: writeRows() returned without consuming updateRows seal`)
        }
    }

    /**
     * @summary Refuses `count` mutations while this store's `updateRows` seal callback is running.
     * @param {Number} value    Incoming count value
     * @param {Number} oldValue Previous count value
     * @returns {Number}
     * @protected
     */
    beforeSetCount(value, oldValue) {
        this.assertNotSealing();
        return value
    }

    /**
     * @summary Refuses `currentPage` mutations while this store's `updateRows` seal callback is running.
     * @param {Number} value    Incoming page number
     * @param {Number} oldValue Previous page number
     * @returns {Number}
     * @protected
     */
    beforeSetCurrentPage(value, oldValue) {
        this.assertNotSealing();
        return value
    }

    /**
     * @summary Refuses `data` mutations while sealing and otherwise passes the assigned data through unchanged.
     * The loading flag lives in `Store#afterSetData`, which only runs when the config equality check accepts the
     * assignment. Subclasses keep calling `super.beforeSetData(value, oldValue)` inside their own hook chain.
     * @param {Object[]|Neo.data.Model[]|null} value    Incoming data array or null
     * @param {Object[]|Neo.data.Model[]|null} oldValue Previous data array or null
     * @returns {Object[]|Neo.data.Model[]|null}
     * @protected
     */
    beforeSetData(value, oldValue) {
        this.assertNotSealing();
        return value
    }

    /**
     * @summary Refuses `filters` mutations while sealing before delegating to `Neo.collection.Base#beforeSetFilters`.
     * @param {Array} value    Incoming filter configs or instances
     * @param {Array} oldValue Previous filter instances
     * @returns {Array}
     * @protected
     */
    beforeSetFilters(value, oldValue) {
        this.assertNotSealing();
        return Collection.prototype.beforeSetFilters.call(this, value, oldValue)
    }

    /**
     * @summary Refuses `id` mutations while this store's `updateRows` seal callback is running.
     * @param {String|null} value    Incoming store id
     * @param {String|null} oldValue Previous store id
     * @returns {String|null}
     * @protected
     */
    beforeSetId(value, oldValue) {
        this.assertNotSealing();
        return value
    }

    /**
     * @summary Refuses `internalIdMap` mutations while sealing before delegating to `Neo.collection.Base#beforeSetInternalIdMap`.
     * @param {Map|null} value    Incoming internal-id map
     * @param {Map|null} oldValue Previous internal-id map
     * @returns {Map|null}
     * @protected
     */
    beforeSetInternalIdMap(value, oldValue) {
        this.assertNotSealing();
        return Collection.prototype.beforeSetInternalIdMap.call(this, value, oldValue)
    }

    /**
     * @summary Refuses `isDestroying` transitions (including `destroy()`) while this store's `updateRows` seal is running.
     * @param {Boolean} value    Incoming destroying flag
     * @param {Boolean} oldValue Previous destroying flag
     * @returns {Boolean}
     * @protected
     */
    beforeSetIsDestroying(value, oldValue) {
        this.assertNotSealing();
        return value
    }

    /**
     * @summary Refuses `isLoadPending` mutations while this store's `updateRows` seal callback is running.
     * @param {Boolean} value    Incoming load-pending flag
     * @param {Boolean} oldValue Previous load-pending flag
     * @returns {Boolean}
     * @protected
     */
    beforeSetIsLoadPending(value, oldValue) {
        this.assertNotSealing();
        return value
    }

    /**
     * @summary Refuses `isReady` mutations while this store's `updateRows` seal callback is running.
     * @param {Boolean} value    Incoming ready flag
     * @param {Boolean} oldValue Previous ready flag
     * @returns {Boolean}
     * @protected
     */
    beforeSetIsReady(value, oldValue) {
        this.assertNotSealing();
        return value
    }

    /**
     * @summary Refuses `items` replacement while this store's `updateRows` seal callback is running.
     * @param {Object[]|null} value    Incoming items array
     * @param {Object[]|null} oldValue Previous items array
     * @returns {Object[]|null}
     * @protected
     */
    beforeSetItems(value, oldValue) {
        this.assertNotSealing();
        return value
    }

    /**
     * @summary Refuses `map` mutations while sealing before delegating to `Neo.collection.Base#beforeSetMap`.
     * @param {Map|null} value    Incoming key map
     * @param {Map|null} oldValue Previous key map
     * @returns {Map|null}
     * @protected
     */
    beforeSetMap(value, oldValue) {
        this.assertNotSealing();
        return Collection.prototype.beforeSetMap.call(this, value, oldValue)
    }

    /**
     * @summary Refuses `offlineJournalConfig` mutations while this store's `updateRows` seal callback is running.
     * @param {Object|null} value    Incoming offline journal config
     * @param {Object|null} oldValue Previous offline journal config
     * @returns {Object|null}
     * @protected
     */
    beforeSetOfflineJournalConfig(value, oldValue) {
        this.assertNotSealing();
        return value
    }

    /**
     * @summary Refuses `offlineJournalDefaults` mutations while this store's `updateRows` seal callback is running.
     * @param {Object} value    Incoming offline journal defaults
     * @param {Object} oldValue Previous offline journal defaults
     * @returns {Object}
     * @protected
     */
    beforeSetOfflineJournalDefaults(value, oldValue) {
        this.assertNotSealing();
        return value
    }

    /**
     * @summary Refuses `pageSize` mutations while this store's `updateRows` seal callback is running.
     * @param {Number} value    Incoming page size
     * @param {Number} oldValue Previous page size
     * @returns {Number}
     * @protected
     */
    beforeSetPageSize(value, oldValue) {
        this.assertNotSealing();
        return value
    }

    /**
     * @summary Refuses `remote` mutations while this store's `updateRows` seal callback is running.
     * @param {Object|null} value    Incoming remote descriptor
     * @param {Object|null} oldValue Previous remote descriptor
     * @returns {Object|null}
     * @protected
     */
    beforeSetRemote(value, oldValue) {
        this.assertNotSealing();
        return value
    }

    /**
     * @summary Refuses `sorters` mutations while sealing before delegating to `Neo.collection.Base#beforeSetSorters`.
     * @param {Array} value    Incoming sorter configs or instances
     * @param {Array} oldValue Previous sorter instances
     * @returns {Array}
     * @protected
     */
    beforeSetSorters(value, oldValue) {
        this.assertNotSealing();
        return Collection.prototype.beforeSetSorters.call(this, value, oldValue)
    }

    /**
     * @summary Refuses `sourceId` mutations while this store's `updateRows` seal callback is running.
     * @param {Number|String|null} value    Incoming source collection id
     * @param {Number|String|null} oldValue Previous source collection id
     * @returns {Number|String|null}
     * @protected
     */
    beforeSetSourceId(value, oldValue) {
        this.assertNotSealing();
        return value
    }

    /**
     * @summary Refuses `valueBandingFields` mutations while this store's `updateRows` seal callback is running.
     * @param {String[]|null} value    Incoming value-banding fields
     * @param {String[]|null} oldValue Previous value-banding fields
     * @returns {String[]|null}
     * @protected
     */
    beforeSetValueBandingFields(value, oldValue) {
        this.assertNotSealing();
        return value
    }

    /**
     * @summary Refuses `clear()` while this store's `updateRows` seal callback is running.
     * @param {Boolean} [reset=true] True to also clear `allItems`
     */
    clear(reset=true) {
        this.assertNotSealing();
        return Collection.prototype.clear.call(this, reset)
    }

    /**
     * @summary Refuses `clearFilters()` while this store's `updateRows` seal callback is running.
     * @param {Boolean} [restoreOriginalFilters=false] True to restore original filters
     */
    clearFilters(restoreOriginalFilters) {
        this.assertNotSealing();
        return Collection.prototype.clearFilters.call(this, restoreOriginalFilters)
    }

    /**
     * @summary Refuses `clearSilent()` while this store's `updateRows` seal callback is running.
     * @param {Boolean} [reset=true] True to also clear `allItems` silently
     */
    clearSilent(reset=true) {
        this.assertNotSealing();
        return Collection.prototype.clearSilent.call(this, reset)
    }

    /**
     * @summary Refuses `clearSorters()` while this store's `updateRows` seal callback is running.
     * @param {Boolean} [restoreOriginalSorters=false] True to restore original sorters
     */
    clearSorters(restoreOriginalSorters) {
        this.assertNotSealing();
        return Collection.prototype.clearSorters.call(this, restoreOriginalSorters)
    }

    /**
     * @summary Delivers, reverts, or restores a nested checkpoint for the history scope opened by {@link #openRowBatchHistory}.
     * @param {Object|null} scope             History scope returned by {@link #openRowBatchHistory}
     * @param {Boolean}     [committed=false] True when the batch committed cleanly
     * @protected
     */
    closeRowBatchHistory(scope, committed=false) {
        if (!scope) {
            return
        }

        let {checkpoint, history, opens} = scope;

        if (history.isDestroyed) {
            return
        }

        if (opens) {
            committed ? history.deliver() : history.revert()
        } else if (!committed && checkpoint && history.admitting) {
            history.restoreAdmissionCheckpoint(checkpoint)
        }
    }

    /**
     * @summary Resolves keys, validates writable model fields, and merges duplicate row entries for `Store#updateRowBatch`.
     * @param {Object[]} changes `[{key, values}]` edits passed to `updateRows`
     * @returns {{missing: Array, rows: Map}} Missing keys and merged `{item, key, values}` entries keyed by canonical row key
     * @protected
     */
    collectRowBatchChanges(changes) {
        let me          = this,
            keyProperty = me.getKeyProperty(),
            {model}     = me,
            missing     = [],
            rows        = new Map();

        for (const {key, values} of changes) {
            let item = me.getRow(key),
                row, rowKey;

            if (item === undefined) {
                missing.push(key);
                continue
            }

            if (!Neo.isObject(values) || !RecordFactory.isRecord(item) && me.modelOf(item) !== model) {
                throw new TypeError(`Expected a field map for a row of this store's model: ${key}`)
            }

            for (const name in values) {
                let field = model.getField(name);

                if (!me.isWritableRowField({field, keyProperty, name})) {
                    throw new TypeError(`Expected a declared, non-key, non-calculated field: ${name}`)
                }
            }

            rowKey = me.getKey(item);
            row    = rows.get(rowKey);

            row ? Object.assign(row.values, values) : rows.set(rowKey, {item, key: rowKey, values: {...values}})
        }

        return {missing, rows}
    }

    /**
     * @summary Executes raw-row adoption, history/delta admission, and any caller `{seal}` inside
     * `RecordFactory.applyPreparedFields`, rolling back raw snapshots, deltas, and seal-hydrated raw rows on throw.
     * @param {Object}                     data
     * @param {Object[]|null}              data.before  Pre-write field value maps in `rows` order
     * @param {Neo.data.StoreHistory|null} data.history Active history when recording local edits
     * @param {Function|null}              data.owner   Active history replay seal, if replaying
     * @param {Object[]}                   data.raw     Raw `{item, key, values}` entries in this batch
     * @param {Object[]}                   data.rows    All `{item, key, values}` entries in this batch
     * @param {Function|null}              data.rowSeal Optional synchronous caller seal callback
     * @protected
     */
    commitRowBatchSeal({before, history, owner, raw, rows, rowSeal}) {
        let me         = this,
            hydrations = [],
            snapshots  = [];

        try {
            raw.forEach(row => me.prepareRawRow(row, snapshots));
            let delta = me.admitRowBatch({before, history, owner, rows});
            rowSeal && me.invokeRowSeal({hydrations, raw, rows, seal: rowSeal});
            hydrations.length && me.syncHydratedBatchRows(rows);
            me.finalizeRowBatch(delta)
        } catch (error) {
            me.rollbackRowBatch(snapshots);
            hydrations.length && me.restoreHydratedRawRows(hydrations);
            throw error
        }
    }

    /**
     * @summary Refuses `endUpdate()` while this store's `updateRows` seal callback is running.
     * @param {Boolean} [endSilentUpdateMode] True when closing a silent update bracket
     */
    endUpdate(endSilentUpdateMode) {
        this.assertNotSealing();
        return Collection.prototype.endUpdate.call(this, endSilentUpdateMode)
    }

    /**
     * @summary Extracts declared writable fields (including nested leaves) from whole-record payloads for `Store#updateRecords`.
     * @param {Object[]} records Whole-record input containing the store's key field
     * @returns {Object[]} `{key, values}` entries formatted for `Store#updateRows`
     * @protected
     */
    extractRecordRowUpdates(records) {
        let me          = this,
            keyProperty = me.getKeyProperty(),
            {model}     = me,
            collect     = (data, values, prefix='') => {
                for (const [name, value] of Object.entries(data)) {
                    let path  = prefix + name,
                        field = model.getField(path);

                    if (me.isWritableRowField({field, keyProperty, name: path})) {
                        values[path] = value
                    } else if (!field && Neo.isObject(value)) {
                        collect(value, values, path + '.')
                    }
                }
            };

        return records.map(record => {
            let values = {};

            collect(record, values);
            return {key: record[keyProperty], values}
        })
    }

    /**
     * @summary Returns the cached list of non-reactive config keys and guarded instance fields on `target`'s class.
     * @param {Neo.data.Store} target Store or `allItems` mirror being guarded during `seal`
     * @returns {String[]}
     * @protected
     */
    getSealGuardedConfigKeys(target) {
        let ctor = target.constructor,
            keys = nonReactiveConfigKeys.get(ctor);

        if (!keys) {
            let proto = Object.getPrototypeOf(target);

            keys = [];

            for (const key of Object.keys(ctor.config || {})) {
                if (!Neo.hasPropertySetter(proto, key)) {
                    keys.push(key)
                }
            }

            for (const key of sealGuardedInstanceKeys) {
                if (!keys.includes(key) && !Neo.hasPropertySetter(proto, key)) {
                    keys.push(key)
                }
            }

            nonReactiveConfigKeys.set(ctor, keys)
        }

        return keys
    }

    /**
     * @summary Returns the active seal-hydration rollback entry for `record` when a touched raw row just hydrated
     * inside an active `{seal}` callback, or `null` otherwise. Subclasses with secondary maps attach rollback metadata
     * here and consume it in {@link #restoreHydratedRawRow}.
     * @param {Neo.data.Record} record Hydrated record just produced by `super.hydrateRecord()`
     * @returns {Object|null}
     * @protected
     */
    getSealHydrationEntry(record) {
        let hydrations = sealingStores.get(this)?.hydrations,
            entry      = hydrations?.length ? hydrations[hydrations.length - 1] : null;

        return entry?.record === record ? entry : null
    }

    /**
     * @summary Installs temporary throwing setters over non-reactive configs on `targets` while `seal` executes,
     * preserving reads and recording exact own-property descriptors for restoration in `finally`.
     * @param {Neo.data.Store[]} targets Store instances (`[this]` or `[this, this.allItems]`)
     * @param {Object[]}         saved   Collector receiving `{descriptor, key, target}` rollback entries
     * @protected
     */
    guardSealNonReactiveConfigs(targets, saved) {
        let me = this;

        for (const target of targets) {
            let extensible = Object.isExtensible(target);

            for (const key of me.getSealGuardedConfigKeys(target)) {
                let ownDescriptor = Object.getOwnPropertyDescriptor(target, key);

                if (ownDescriptor && !ownDescriptor.configurable || !ownDescriptor && !extensible) {
                    continue
                }

                let currentValue = target[key],
                    getter       = ownDescriptor?.get;

                saved.push({descriptor: ownDescriptor, key, target});

                Object.defineProperty(target, key, {
                    configurable: true,
                    enumerable  : ownDescriptor ? ownDescriptor.enumerable : false,
                    get() {
                        return getter ? getter.call(this) : currentValue
                    },
                    set() {
                        target.assertNotSealing()
                    }
                })
            }
        }
    }

    /**
     * @summary Replaces `item` with `record` in one collection's `_items`, `map`, and `internalIdMap`, optionally
     * recording the exact pre-replacement slot so a failed `{seal}` restores the raw row without projection bleed.
     * @param {Object}              data
     * @param {Neo.collection.Base} data.collection     Target collection (`this` or `this.allItems`)
     * @param {String|null}         data.internalKey    Internal id key of `record`, if tracked
     * @param {Object}              data.item           Raw row being replaced
     * @param {Number}              data.itemIndex      Index of `item` in `collection._items`, or `-1`
     * @param {Number|String}       data.pk             Canonical key of `record`
     * @param {Number|String}       data.rawKey         Canonical key of `item`
     * @param {Number|String}       data.rawPropertyKey Raw `keyProperty` value of `item`
     * @param {Neo.data.Record}     data.record         Hydrated Record replacing `item`
     * @param {Object[]|null}       data.slots          Optional rollback slot collector when sealing
     * @protected
     */
    healHydratedCollection({collection, internalKey, item, itemIndex, pk, rawKey, rawPropertyKey, record, slots}) {
        let {map} = collection;

        if (slots) {
            let mapKey = noMapKeySymbol;

            if (map.get(pk) === item) {
                mapKey = pk
            } else if (map.get(rawKey) === item) {
                mapKey = rawKey
            } else if (map.get(rawPropertyKey) === item) {
                mapKey = rawPropertyKey
            }

            let hasInternalId = Boolean(collection.trackInternalId && internalKey && collection.internalIdMap.get(internalKey) === item),
                hasItem       = itemIndex !== -1 && collection._items[itemIndex] === item;

            if (hasItem || mapKey !== noMapKeySymbol || hasInternalId) {
                slots.push({collection, hasInternalId, hasItem, internalKey, itemIndex, mapKey, pk})
            }
        }

        let inCollection = itemIndex !== -1 || map.has(pk) || map.has(rawKey) || map.has(rawPropertyKey);

        if (itemIndex !== -1) {
            collection._items[itemIndex] = record
        }

        // Hidden/filtered items are absent from me.map and do not bleed into the active projection map.
        if (map.has(pk) || map.delete(rawKey) || map.delete(rawPropertyKey)) {
            map.set(pk, record)
        }

        if (collection.trackInternalId && internalKey && (collection.internalIdMap.has(internalKey) || inCollection)) {
            collection.internalIdMap.set(internalKey, record)
        }
    }

    /**
     * @summary Heals this store and its `allItems` mirror after lazy record hydration, skipping the visible `_items`
     * linear scan in O(1) via `this.map` when `index` is omitted for hidden rows, and capturing rollback slots
     * whenever a touched raw row hydrates inside an active `{seal}` callback.
     * @param {Object}          data
     * @param {Number}          [data.index]        Optional known index in `this._items`
     * @param {Object}          data.item           Raw row being hydrated
     * @param {Number|String}   data.rawKey         Canonical key of `item`
     * @param {Number|String}   data.rawPropertyKey Raw `keyProperty` value of `item`
     * @param {Neo.data.Record} data.record         Hydrated Record replacing `item`
     * @protected
     */
    healHydratedCollections({index, item, rawKey, rawPropertyKey, record}) {
        let me          = this,
            ctx         = sealingStores.get(me),
            trackSeal   = Boolean(ctx?.rawSet?.has(item)),
            pk          = me.getKey(record),
            internalKey = (me.trackInternalId || me.allItems?.trackInternalId) ? me.getInternalKey(record) : null,
            isVisible   = index === undefined && (me.map.has(pk) || me.map.has(rawKey) || me.map.has(rawPropertyKey)),
            slots       = trackSeal ? [] : null;

        me.healHydratedCollection({
            collection: me,
            internalKey,
            item,
            itemIndex : index === undefined ? (isVisible ? me.indexOf(item) : -1) : index,
            pk,
            rawKey,
            rawPropertyKey,
            record,
            slots
        });

        if (me.allItems) {
            me.healHydratedCollection({
                collection: me.allItems,
                internalKey,
                item,
                itemIndex : me.allItems.indexOf(item),
                pk,
                rawKey,
                rawPropertyKey,
                record,
                slots
            })
        }

        if (trackSeal) {
            ctx.hydrations.push({raw: item, record, slots})
        }
    }

    /**
     * @summary Executes a synchronous caller `{seal}` callback while refusing re-entrant writes to this store
     * (including non-reactive configs and `allItems`), tracking touched raw-row hydrations for rollback, and
     * rejecting Promise or thenable returns.
     * @param {Object}        data
     * @param {Object[]}      [data.hydrations=[]] Collector populated with touched raw rows hydrated during `seal`
     * @param {Object[]|null} [data.raw=null]      Touched raw `{item, key, values}` entries in this batch
     * @param {Object[]}      [data.rows=[]]       Admitted `{item, key, values}` entries visible to `seal`
     * @param {Function}      data.seal            Synchronous seal callback supplied to `updateRows(changes, {seal})`
     * @protected
     */
    invokeRowSeal({hydrations=[], raw=null, rows=[], seal}) {
        let me       = this,
            allItems = me.allItems,
            targets  = allItems ? [me, allItems] : [me],
            ctx      = {
                hydrations,
                rawSet: raw?.length ? new Set(raw.map(({item}) => item)) : null
            },
            saved    = [],
            result;

        sealingStores.set(me, ctx);
        allItems && sealingStores.set(allItems, ctx);

        try {
            me.guardSealNonReactiveConfigs(targets, saved);
            result = seal(rows);

            if (result != null && (typeof result === 'object' || typeof result === 'function') && typeof result.then === 'function') {
                // Only native Promises need unhandled-rejection suppression; Promise.resolve() invokes a custom thenable's .then().
                if (result instanceof Promise) {
                    try {
                        Promise.prototype.then.call(result, undefined, () => {})
                    } catch {}
                }

                throw new TypeError(`${me.className}: updateRows seal must be synchronous`)
            }
        } finally {
            me.restoreSealNonReactiveConfigs(saved);
            sealingStores.delete(me);
            allItems && sealingStores.delete(allItems)
        }
    }

    /**
     * @summary Returns true when `record` was hydrated from a touched raw row during a `{seal}` batch that rolled back.
     * Prevents a caller-retained reference to that orphaned record from leaking events, history steps, or deltas into
     * this store.
     * @param {Object|null} record Candidate record instance
     * @returns {Boolean}
     * @protected
     */
    isRetiredSealRecord(record) {
        return Boolean(record && retiredSealRecords.has(record))
    }

    /**
     * @summary Returns true while a caller `updateRows({seal})` callback is actively executing on this store.
     * @returns {Boolean}
     * @protected
     */
    isSealingRowBatch() {
        return sealingStores.has(this)
    }

    /**
     * @summary Whether a row batch may write a declared model field under the store's resolved key.
     * @param {Object}      data
     * @param {Object|null} data.field       Field descriptor from the store model
     * @param {String}      data.keyProperty The store's resolved key field name
     * @param {String}      data.name        Fully qualified field name
     * @returns {Boolean}
     * @protected
     */
    isWritableRowField({field, keyProperty, name}) {
        return Boolean(field) && !field.calculate && name !== keyProperty
    }

    /**
     * @summary Refuses `move()` while this store's `updateRows` seal callback is running.
     * @param {Number} fromIndex Source item index
     * @param {Number} toIndex   Destination item index
     */
    move(fromIndex, toIndex) {
        this.assertNotSealing();
        return Collection.prototype.move.call(this, fromIndex, toIndex)
    }

    /**
     * @summary Refuses sorter change reactions while this store's `updateRows` seal callback is running.
     * @param {Object} opts Sorter change event payload
     * @protected
     */
    onSorterChange(opts) {
        this.assertNotSealing();
        return Collection.prototype.onSorterChange.call(this, opts)
    }

    /**
     * @summary Opens a shared `History` admission when none is active, or captures a nested rollback checkpoint when
     * an outer admission is already open.
     * @param {Neo.data.History|null} history                Active history recording local writes, if any
     * @param {Boolean}               [hasHistorySeal=false] True when replaying a history step via `updateRowsSealed`
     * @returns {Object|null} History scope consumed by {@link #closeRowBatchHistory}, or `null`
     * @protected
     */
    openRowBatchHistory(history, hasHistorySeal=false) {
        if (!history || hasHistorySeal) {
            return null
        }

        if (!history.admitting) {
            history.admit();

            return {checkpoint: null, history, opens: true}
        }

        return {checkpoint: history.captureAdmissionCheckpoint(), history, opens: false}
    }

    /**
     * @summary Applies a raw edit in place, saving the roots replaced by nested writes and the fields Soft
     * Hydration may restore or remove. A deleted cache cannot be restored on a non-extensible row.
     * Setter side effects cannot be reversed, so destinations must be own data properties or absent.
     * @param {Object}   row
     * @param {Object}   row.item   Raw row
     * @param {Object}   row.values Model fields to write
     * @param {Object[]} snapshots  Rollback data for this batch
     * @protected
     */
    prepareRawRow({item, values}, snapshots) {
        let {model} = this,
            cache   = item[ownValuesSymbol],
            keys    = new Set(cache ? [...Object.keys(cache), ownValuesSymbol] : [ownValuesSymbol]);

        if (cache && !Object.isExtensible(item)) {
            throw new TypeError('Cannot invalidate cached fields on a non-extensible row')
        }

        for (const name in values) {
            keys.add(model.hasNestedFields ? name.split('.')[0] : name)
        }

        for (const key of keys) {
            let descriptor = Object.getOwnPropertyDescriptor(item, key);

            if (descriptor?.set || !descriptor && key in item) {
                throw new TypeError(`Expected a raw data property: ${String(key)}`)
            }

            snapshots.push({item, key, descriptor})
        }

        RecordFactory.restoreOwnValues(item);

        for (const name in values) {
            if (model.hasNestedFields && name.includes('.')) {
                let path   = name.split('.'),
                    leaf   = path.pop(),
                    target = item;

                // a copy per object on the path: the row may share it with the caller's data
                path.forEach(key => target = target[key] = {...target[key]});
                target[leaf] = values[name]
            } else {
                item[name] = values[name]
            }
        }
    }

    /**
     * @summary Validates `{seal}` entry exclusivity and all-keys presence for `Store#updateRowBatch`, executing
     * and returning the result immediately when `changes` is empty.
     * @param {Object}      data
     * @param {Object[]}    data.changes        `[{key, values}]` entries passed to `updateRows`
     * @param {Boolean}     data.hasHistorySeal True when a history replay seal is armed
     * @param {Boolean}     data.hasPendingSeal True when another caller seal is armed
     * @param {Object|null} data.reviewed       Active reviewed batch state passed to `updateRowBatch`
     * @param {Function}    data.seal           Synchronous seal callback supplied to `updateRows(changes, {seal})`
     * @returns {{errors: Error[], missing: Array}|null} Empty-batch result, or `null` to continue writing rows
     * @protected
     */
    prepareRowBatchSeal({changes, hasHistorySeal, hasPendingSeal, reviewed, seal}) {
        let me = this;

        me.assertCanEnterSeal({hasHistorySeal, hasPendingSeal, reviewed});
        me.assertAllRowKeys(changes);

        return changes.length ? null : me.runEmptyRowSeal(seal)
    }

    /**
     * @summary Returns a detached copy of a touched raw row when hydrating inside an active `{seal}` callback so
     * `Record` construction (default/mapping assignment and `initialIndex` stripping) never mutates the raw object
     * that rollback may restore.
     * @param {Object}         item  Raw row about to be hydrated
     * @param {Neo.data.Model} model Row model
     * @returns {Object} Detached copy during an active touched-row seal hydration, or `item` unchanged otherwise
     * @protected
     */
    prepareSealRecordConfig(item, model) {
        if (!sealingStores.get(this)?.rawSet?.has(item)) {
            return item
        }

        let copy = RecordFactory.restoreOwnValues(Neo.clone(item, false, true));

        copy = model?.hasNestedFields ? Neo.clone(copy, true, true) : copy;
        RecordFactory.copyRawInternalId(item, copy);
        return copy
    }

    /**
     * @summary Refuses `removeFilter()` while this store's `updateRows` seal callback is running.
     * @param {Neo.collection.Filter|Object|null} filter Filter instance or `{property, ownerRole}` descriptor
     * @returns {Boolean}
     */
    removeFilter(filter) {
        this.assertNotSealing();
        return Collection.prototype.removeFilter.call(this, filter)
    }

    /**
     * @summary Extracts and validates the optional synchronous `seal` callback from `Store#updateRows` options.
     * @param {Object|null} [options] Optional second argument passed to `Store#updateRows`
     * @returns {Function|null} Validated synchronous seal callback, or `null` for an unsealed batch
     * @protected
     */
    resolveRowBatchSeal(options) {
        let me = this;

        if (options === undefined || options === null) {
            return null
        }

        if (!Neo.isObject(options)) {
            throw new TypeError(`${me.className}: updateRows options must be an object`)
        }

        let {seal} = options;

        if (seal === undefined) {
            return null
        }

        if (typeof seal !== 'function') {
            throw new TypeError(`${me.className}: updateRows seal must be a function`)
        }

        if (Object.prototype.toString.call(seal) === '[object AsyncFunction]') {
            throw new TypeError(`${me.className}: updateRows seal must be synchronous`)
        }

        return seal
    }

    /**
     * @summary Restores one touched raw row that hydrated during a failing `{seal}` across its captured collection
     * slots, transfers its membership token back from the displaced record, and retires that orphaned record.
     * @param {Object}          entry
     * @param {Object}          entry.raw    Original raw row
     * @param {Neo.data.Record} entry.record Displaced Record created during `seal`
     * @param {Object[]}        entry.slots  Captured pre-hydration collection slots
     * @protected
     */
    restoreHydratedRawRow({raw, record, slots}) {
        let me = this;

        for (const {collection, hasInternalId, hasItem, internalKey, itemIndex, mapKey, pk} of slots) {
            if (hasItem && collection._items[itemIndex] === record) {
                collection._items[itemIndex] = raw
            }

            if (mapKey !== noMapKeySymbol) {
                let {map} = collection;

                if (pk !== mapKey && map.get(pk) === record) {
                    map.delete(pk)
                }

                map.set(mapKey, raw)
            }

            if (internalKey && collection.internalIdMap?.get(internalKey) === record) {
                if (hasInternalId) {
                    collection.internalIdMap.set(internalKey, raw)
                } else {
                    collection.internalIdMap.delete(internalKey)
                }
            }
        }

        me.transferMembership(record, raw);
        retiredSealRecords.add(record)
    }

    /**
     * @summary Restores all touched raw rows that hydrated during a failing `{seal}` callback in reverse order.
     * @param {Object[]} hydrations Entries collected during {@link #invokeRowSeal}
     * @protected
     */
    restoreHydratedRawRows(hydrations) {
        let me = this;

        for (let i = hydrations.length - 1; i >= 0; i--) {
            me.restoreHydratedRawRow(hydrations[i])
        }
    }

    /**
     * @summary Restores the original raw references, property presence, and Soft Hydration cache state, including a
     * partially written row or one soft-hydrated inside a failing seal.
     * @param {Object[]} snapshots The entries saved by {@link #prepareRawRow}
     * @protected
     */
    restoreRawRows(snapshots) {
        let restored = new Set();

        for (const {item} of snapshots) {
            if (!restored.has(item)) {
                restored.add(item);
                RecordFactory.restoreOwnValues(item)
            }
        }

        for (const {item, key, descriptor} of snapshots.reverse()) {
            descriptor ? Object.defineProperty(item, key, descriptor) : delete item[key]
        }
    }

    /**
     * @summary Restores the original non-reactive config descriptors saved by {@link #guardSealNonReactiveConfigs}.
     * @param {Object[]} saved Entries captured before `seal` executed
     * @protected
     */
    restoreSealNonReactiveConfigs(saved) {
        for (const {descriptor, key, target} of saved) {
            descriptor ? Object.defineProperty(target, key, descriptor) : delete target[key]
        }
    }

    /**
     * @summary Refuses `reverse()` while this store's `updateRows` seal callback is running.
     * @returns {Array}
     */
    reverse() {
        this.assertNotSealing();
        return Collection.prototype.reverse.call(this)
    }

    /**
     * @summary Executes an empty sealed batch (`updateRows([], {seal})`) under shared `History` admission or a nested
     * checkpoint, enforcing the active seal re-entry guard and rejecting thenables.
     * @param {Function} seal Synchronous seal callback supplied to `updateRows([], {seal})`
     * @returns {{errors: Error[], missing: Array}}
     * @protected
     */
    runEmptyRowSeal(seal) {
        let me           = this,
            history      = me.shouldRecordHistory(me.writeOrigin) ? me.history : null,
            historyScope = me.openRowBatchHistory(history, false),
            committed    = false;

        try {
            me.invokeRowSeal({rows: [], seal});
            committed = true
        } finally {
            me.closeRowBatchHistory(historyScope, committed)
        }

        return {errors: [], missing: []}
    }

    /**
     * @summary Refuses config mutations while this store's `updateRows` seal callback is running.
     * @param {Object} [values={}] Config properties to assign
     * @returns {*}
     */
    set(values={}) {
        this.assertNotSealing();
        return Collection.prototype.set.call(this, values)
    }

    /**
     * @summary Refuses `setFilter()` while this store's `updateRows` seal callback is running.
     * @param {Object} config Filter config object
     * @returns {Neo.collection.Filter}
     */
    setFilter(config) {
        this.assertNotSealing();
        return Collection.prototype.setFilter.call(this, config)
    }

    /**
     * @summary Refuses structural collection mutations while this store's `updateRows` seal callback is running.
     * @param {...*} args Arguments forwarded to `Neo.collection.Base#splice`
     * @returns {Object}
     */
    splice(...args) {
        this.assertNotSealing();
        return Collection.prototype.splice.call(this, ...args)
    }

    /**
     * @summary Refuses `startUpdate()` while this store's `updateRows` seal callback is running.
     * @param {Boolean} [startSilentUpdateMode] True to start a silent update bracket
     */
    startUpdate(startSilentUpdateMode) {
        this.assertNotSealing();
        return Collection.prototype.startUpdate.call(this, startSilentUpdateMode)
    }

    /**
     * @summary Refreshes `row.item` entries after a committed `{seal}` hydrated raw rows so post-write sorter
     * reapplication and downstream consumers observe the live item instances.
     * @param {Object[]} rows `{item, key, values}` batch rows
     * @protected
     */
    syncHydratedBatchRows(rows) {
        let me = this;

        for (const row of rows) {
            let live = me.allItems ? (me.map.get(row.key) ?? me.getRow(row.key)) : me.getRow(row.key);

            if (live && live !== row.item) {
                row.item = live
            }
        }
    }
}

export default Neo.setupClass(StoreSeal);
