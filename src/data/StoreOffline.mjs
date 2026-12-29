import Base          from '../core/Base.mjs';
import RecordFactory from './RecordFactory.mjs';

const
    deltaObserversSymbol  = Symbol.for('deltaObservers'),
    deltaScopeDepthSymbol = Symbol.for('deltaScopeDepth'),
    deliveringSymbol      = Symbol.for('deliveringDeltas'),
    pendingDeltasSymbol   = Symbol.for('pendingDeltas');

/**
 * @summary Opt-in field-level delta observation mixin for `Neo.data.Store`.
 *
 * Keeps ordinary stores at zero overhead until an observer (such as `Neo.data.OfflineJournal`
 * operating without `StoreHistory`) registers via {@link #registerDeltaObserver}. Captures
 * pre-write field values before raw Turbo Mode and hydrated record batch writes (preserving
 * `StoreHistory#readValues` dispatch whenever history is active), filters out calculated fields,
 * key changes, unserializable values, and true no-ops, and queues committed plain-JSON deltas
 * before event publication so observers always receive edits in strict commit order and never on
 * rollback.
 *
 * @class Neo.data.StoreOffline
 * @extends Neo.core.Base
 */
class StoreOffline extends Base {
    static config = {
        /**
         * @member {String} className='Neo.data.StoreOffline'
         * @protected
         */
        className: 'Neo.data.StoreOffline'
    }

    /**
     * @summary Reads model field values from a hydrated record or raw Turbo Mode row without hydrating it.
     * @param {Object|Neo.data.Record} item  Target row
     * @param {String[]}               names Field names (dotted for nested fields)
     * @returns {Object}
     * @static
     */
    static readRowValues(item, names) {
        let isRecord = RecordFactory.isRecord(item),
            values   = {};

        for (const name of names) {
            values[name] = isRecord ? item.get(name) : Neo.ns(name, false, item)
        }

        return values
    }

    /**
     * @summary Admits an `updateRows` batch inside its adoption seal for history and registered delta observers.
     *
     * Runs inside `RecordFactory.applyPreparedFields` seal so a throwing history admission or raw write rolls
     * back before any delta is queued. Once history admission succeeds, enqueues the committed batch delta
     * immediately before any `recordChange` listener can trigger a successor mutation, preserving commit order.
     * @param {Object}                     data
     * @param {Object[]|null}              data.before  Pre-write field value maps in `rows` order
     * @param {Neo.data.StoreHistory|null} data.history Active history when recording local edits
     * @param {Function|null}              data.owner   Active history replay seal, if replaying
     * @param {Object[]}                   data.rows    `{item, key, values}` entries for the batch
     * @returns {Object|null}
     * @protected
     */
    admitRowBatch({before, history, owner, rows}) {
        let me = this;

        if (owner) {
            owner();
            return null
        }

        before && history?.recordBatch(rows, before);

        let origin = me.writeOrigin;

        if (before && me.hasDeltaObservers() && me.shouldRecordHistory(origin)) {
            let records = me.buildDeltaRecords(rows.map(({item, key, values}, index) => ({
                changes: Object.keys(values).map(name => ({
                    name,
                    oldValue: before[index][name],
                    value   : RecordFactory.isRecord(item) ? item.get(name) : values[name]
                })),
                key
            })));

            if (records.length > 0) {
                let delta = {origin, records};

                me.queuePendingDelta(delta);

                return delta
            }
        }

        return null
    }

    /**
     * @summary Opens a nested delta-delivery scope so queued deltas deliver after the outermost publication settles.
     * @protected
     */
    beginDeltaScope() {
        this[deltaScopeDepthSymbol] = (this[deltaScopeDepthSymbol] || 0) + 1
    }

    /**
     * @summary Normalizes row field edits into lossless plain-JSON `{key, before, after}` records.
     *
     * Excludes calculated fields, key fields, undeclared fields, unserializable values, and no-ops where
     * the normalized `before` and `after` values are equal.
     * @param {Object[]} edits `{key, changes}` entries where `changes` are `{name, oldValue, value}`
     * @returns {Object[]}
     * @protected
     */
    buildDeltaRecords(edits) {
        let me          = this,
            {model}     = me,
            keyProperty = me.getKeyProperty(),
            records     = [],
            after, before, field, from, to;

        for (const {changes, key} of edits) {
            after  = {};
            before = {};

            for (const {name, oldValue, value} of changes) {
                field = model?.getField(name);

                if (!field || field.calculate || name === keyProperty) {
                    continue
                }

                from = me.toPlainDeltaValue(oldValue);
                to   = me.toPlainDeltaValue(value);

                if (from === undefined || to === undefined) {
                    continue
                }

                if (!Neo.isEqual(from, to)) {
                    after[name]  = to;
                    before[name] = from
                }
            }

            Object.keys(after).length > 0 && records.push({after, before, key})
        }

        return records
    }

    /**
     * @summary Captures pre-write field values for an `updateRows` batch when history or a delta observer is active.
     *
     * Delegates to `history.readValues` whenever history is active so subclass overrides apply identically to
     * capture and replay; falls back to {@link #readRowValues} when only delta observers are attached.
     * Returns `null` immediately when replaying history or when neither history nor any delta observer is attached,
     * keeping the default Store write path allocation-free.
     * @param {Object}                     data
     * @param {Neo.data.StoreHistory|null} data.history Active history when recording local edits
     * @param {Function|null}              data.owner   Active history replay seal, if replaying
     * @param {Object[]}                   data.rows    `{item, key, values}` entries for the batch
     * @returns {Object[]|null}
     * @protected
     */
    captureRowBefore({history, owner, rows}) {
        let me = this;

        if (owner || (!history && (!me.hasDeltaObservers() || !me.shouldRecordHistory(me.writeOrigin)))) {
            return null
        }

        return rows.map(({item, values}) => {
            let names = Object.keys(values);

            return history ? history.readValues(item, names) : me.readRowValues(item, names)
        })
    }

    /**
     * @summary Delivers queued deltas in FIFO commit order once the outermost delta scope closes.
     * @param {Boolean} [endScope=false] True when closing a scope opened by {@link #beginDeltaScope}
     * @protected
     */
    flushPendingDeltas(endScope=false) {
        let me = this;

        if (endScope && me[deltaScopeDepthSymbol] > 0) {
            me[deltaScopeDepthSymbol]--
        }

        if (me[deltaScopeDepthSymbol] > 0) {
            return
        }

        let queue = me[pendingDeltasSymbol];

        if (!queue?.length || me[deliveringSymbol]) {
            return
        }

        me[deliveringSymbol] = true;

        try {
            while (queue.length > 0) {
                me.notifyDeltaObservers(queue.shift())
            }
        } finally {
            me[deliveringSymbol] = false
        }
    }

    /**
     * @summary Returns true when at least one delta observer is registered on this store.
     * @returns {Boolean}
     * @protected
     */
    hasDeltaObservers() {
        return Boolean(this[deltaObserversSymbol]?.size)
    }

    /**
     * @summary Invokes each registered delta observer with a committed `{origin, records}` payload.
     *
     * Observer exceptions are isolated via `Neo.logError` so a failing observer never corrupts store state
     * or blocks sibling observers.
     * @param {Object}   delta
     * @param {String}   delta.origin
     * @param {Object[]} delta.records
     * @protected
     */
    notifyDeltaObservers(delta) {
        let me = this;

        if (!delta?.records?.length || !me.hasDeltaObservers()) {
            return
        }

        for (const observer of [...me[deltaObserversSymbol]]) {
            try {
                observer(delta)
            } catch (error) {
                Neo.logError(error)
            }
        }
    }

    /**
     * @summary Normalizes and queues or delivers an ordinary single-record field edit to registered delta observers.
     *
     * When `defer` is true (during `Store#onRecordChange`), opens a delta scope and queues the committed delta
     * before `recordChange` listeners run so any nested listener edit queues strictly after this outer edit.
     * @param {Object}          data
     * @param {Boolean}         [data.defer=false] True to open a delivery scope and defer until {@link #flushPendingDeltas}
     * @param {Object[]}        data.fields        `{name, oldValue, value}` entries from `recordChange`
     * @param {String}          data.origin        Active write origin
     * @param {Neo.data.Record} data.record        Changed record instance
     * @protected
     */
    notifyRecordDelta({defer=false, fields, origin, record}) {
        let me = this;

        defer && me.beginDeltaScope();

        if (!me.hasDeltaObservers() || !me.shouldRecordHistory(origin) || !fields?.length) {
            return
        }

        let records = me.buildDeltaRecords([{changes: fields, key: me.getKey(record)}]);

        if (records.length > 0) {
            me.queuePendingDelta({origin, records});
            !defer && !(me[deltaScopeDepthSymbol] > 0) && me.flushPendingDeltas()
        }
    }

    /**
     * @summary Queues a committed delta for FIFO delivery once publication completes.
     * @param {Object|null} delta Committed `{origin, records}` payload
     * @protected
     */
    queuePendingDelta(delta) {
        if (delta?.records?.length) {
            (this[pendingDeltasSymbol] ??= []).push(delta)
        }
    }

    /**
     * @summary Reads model field values from a hydrated record or raw Turbo Mode row without hydrating it.
     * @param {Object|Neo.data.Record} item  Target row
     * @param {String[]}               names Field names (dotted for nested fields)
     * @returns {Object}
     * @protected
     */
    readRowValues(item, names) {
        return StoreOffline.readRowValues(item, names)
    }

    /**
     * @summary Registers a callback invoked with `{origin, records}` after each committed local edit or batch.
     * @param {Function} observer Callback receiving `{origin, records}`
     */
    registerDeltaObserver(observer) {
        if (typeof observer !== 'function') {
            throw new TypeError(`${this.className}: delta observer must be a function`)
        }

        (this[deltaObserversSymbol] ??= new Set()).add(observer)
    }

    /**
     * @summary Converts a field value to lossless structured-cloneable plain JSON data.
     *
     * Converts `Date` instances to ISO strings and `undefined` to `null`; deep-copies arrays and plain objects
     * with cycle detection; returns `undefined` for non-finite numbers, invalid `Date`s, functions, symbols,
     * class instances, or cyclic graphs.
     * @param {*}   value  Candidate field value
     * @param {Set} [path] Active ancestor references for cycle detection
     * @returns {*}
     * @protected
     */
    toPlainDeltaValue(value, path=new Set()) {
        let me   = this,
            type = Neo.typeOf(value),
            out, plain;

        if (type === null) {
            return null
        }

        if (type === 'Date') {
            return Number.isNaN(value.getTime()) ? undefined : value.toISOString()
        }

        if (type === 'Array' || type === 'Object') {
            if (path.has(value)) {
                return
            }

            out = type === 'Array' ? [] : {};
            path.add(value);

            for (const key of Object.keys(value)) {
                plain = me.toPlainDeltaValue(value[key], path);

                if (plain === undefined) {
                    path.delete(value);
                    return
                }

                out[key] = plain
            }

            path.delete(value);

            return out
        }

        if (typeof value === 'number') {
            return Number.isFinite(value) ? value : undefined
        }

        return typeof value === 'boolean' || typeof value === 'string' ? value : undefined
    }

    /**
     * @summary Removes a previously registered delta observer callback.
     * @param {Function} observer Callback passed to {@link #registerDeltaObserver}
     */
    unregisterDeltaObserver(observer) {
        this[deltaObserversSymbol]?.delete(observer)
    }
}

export default Neo.setupClass(StoreOffline);
