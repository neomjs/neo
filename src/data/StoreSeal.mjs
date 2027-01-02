import Base          from '../core/Base.mjs';
import RecordFactory from './RecordFactory.mjs';

const
    ownValuesSymbol = Symbol.for('ownValues'),
    sealingStores   = new WeakSet();

/**
 * @summary Atomic `{seal}` orchestration, all-keys validation, re-entry guards, raw-row preparation/rollback, and
 * nested shared-history checkpointing mixin for `Neo.data.Store`.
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
     * @param {Object}      [data={}]                Active sealed-writer state on this store
     * @param {Boolean}     [data.hasHistorySeal]    True when a history replay seal is armed
     * @param {Boolean}     [data.hasPendingSeal]    True when another caller seal is armed
     * @param {Object|null} [data.reviewed]          Active reviewed batch state passed to `updateRowBatch`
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
     * @summary Delivers, reverts, or restores a nested checkpoint for the history scope opened by {@link #openRowBatchHistory}.
     * @param {Object|null} scope           History scope returned by {@link #openRowBatchHistory}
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
     * @summary Executes a synchronous caller `{seal}` callback while refusing re-entrant writes to this store and
     * rejecting Promise or thenable returns.
     * @param {Function} seal Synchronous seal callback supplied to `updateRows(changes, {seal})`
     * @param {Object[]} rows Admitted `{item, key, values}` entries visible to `seal`
     * @protected
     */
    invokeRowSeal(seal, rows) {
        let me       = this,
            allItems = me.allItems,
            result;

        sealingStores.add(me);
        allItems && sealingStores.add(allItems);

        try {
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
            sealingStores.delete(me);
            allItems && sealingStores.delete(allItems)
        }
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
     * @summary Opens a shared `History` admission when none is active, or captures a nested rollback checkpoint when
     * an outer admission is already open.
     * @param {Neo.data.History|null} history              Active history recording local writes, if any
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
            me.invokeRowSeal(seal, []);
            committed = true
        } finally {
            me.closeRowBatchHistory(historyScope, committed)
        }

        return {errors: [], missing: []}
    }
}

export default Neo.setupClass(StoreSeal);
