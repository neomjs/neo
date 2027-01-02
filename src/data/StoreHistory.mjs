import History       from './History.mjs';
import RecordFactory from './RecordFactory.mjs';
import StoreOffline  from './StoreOffline.mjs';

/**
 * @summary The undo and redo history of one Store's field edits, and the participant that replays them.
 *
 * A row is `{records: [{key, before, after}]}`: the touched fields only, as plain data. The Store records an ordinary
 * write with {@link #recordEdits} before any observer of it, and a {@link Neo.data.Store#updateRows} batch with
 * {@link #recordBatch} inside the batch's adoption seal. A write that cannot be reversed is no step: it writes the
 * key or an undeclared field, or a value that is no plain data. A replay is one `updateRows` batch, and a row whose
 * source values the Store no longer holds refuses `stale` without a write.
 * @class Neo.data.StoreHistory
 * @extends Neo.data.History
 */
class StoreHistory extends History {
    static config = {
        /**
         * @member {String} className='Neo.data.StoreHistory'
         * @protected
         */
        className: 'Neo.data.StoreHistory',
        /**
         * @member {Neo.data.Store|null} store=null The Store whose edits this history records and replays
         */
        store: null
    }

    /**
     * Exact retained frozen step from the most recent `appendRow` inside {@link #append},
     * read synchronously by {@link #recordEdits} so `append` preserves its Boolean contract.
     * @member {Object|null}
     * @private
     */
    #lastAppendedRow = null
    /**
     * @summary Only retained steps keep proofs alive. Tokens reference no records and never enter step data.
     * @member {WeakMap}
     * @private
     */
    #memberships = new WeakMap()

    /**
     * @summary Makes this history its own participant.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        this.participant = this
    }

    /**
     * @summary Binds a live edit to the exact frozen step before synchronous delivery.
     * @param {Object} row Plain Store step
     * @returns {Boolean} Whether history recorded the edit
     */
    append(row) {
        let me       = this,
            retained = me.appendRow(row, step => me.bindMemberships(step));

        me.#lastAppendedRow = retained;

        return Boolean(retained)
    }

    /**
     * @summary Applies a row in one direction as one `updateRows` batch, or refuses `stale` without a write.
     * The values the row's source endpoint names, `after` for an undo and `before` for a redo, must still be the ones
     * the rows hold. The history seals after all writes succeed and before publication. Only listener errors follow it.
     * @param {Object}   data
     * @param {String}   data.direction `undo` or `redo`
     * @param {Object}   data.row       The recorded row
     * @param {Function} data.seal      The one-shot seal
     * @returns {Object} `{status: 'committed'}`, or `{status: 'refused', reason: 'stale'}`
     */
    apply({direction, row, seal}) {
        let me      = this,
            {store} = me,
            proofs  = me.#memberships.get(row),
            changes = [],
            isUndo  = direction === 'undo',
            sealed  = false,
            current, date, errors, expected, item, name, values;

        for (const {after, before, key} of row.records) {
            expected = isUndo ? after : before;
            item     = store.getRow(key);

            if (!store.hasMembership(key, proofs?.[changes.length])) {
                return {reason: 'stale', status: 'refused'}
            }

            current = me.readValues(item, Object.keys(expected));

            for (name in expected) {
                if (!Neo.isEqual(me.toPlain(current[name]), expected[name])) {
                    return {reason: 'stale', status: 'refused'}
                }
            }

            // a thawed copy: the row is frozen, and the rows must not adopt its nested values
            values = Neo.clone(isUndo ? before : after, true);

            // Raw rows bypass RecordFactory's Date conversion.
            if (!RecordFactory.isRecord(item)) {
                for (name in values) {
                    if (typeof values[name] === 'string' && store.model.getFieldType(name) === 'date') {
                        date = new Date(values[name]);

                        if (date.toJSON() === values[name]) {
                            values[name] = date
                        }
                    }
                }
            }

            changes.push({key, values})
        }

        try {
            errors = store.updateRowsSealed(changes, () => {
                seal();
                sealed = true
            }).errors
        } catch (error) {
            // once sealed, the data and the cursor moved: nothing may throw past that point
            if (!sealed) {
                throw error
            }

            errors = [error]
        }

        errors.forEach(error => Neo.logError(error));

        return {status: 'committed'}
    }

    /**
     * @summary Captures each target once. A missing target stays unbound even if its key returns.
     * @param {Object} row Frozen step
     * @protected
     */
    bindMemberships(row) {
        let me = this;

        me.#memberships.set(row, row.records.map(({key}) => me.store.captureMembership(key)))
    }

    /**
     * @summary Binds both sides of an admitted recovery before publication. Candidate steps have fresh
     * identities, so abandoning a failed candidate leaves every previous association intact.
     * @param {Object[]} retainedRows Frozen transaction steps
     * @protected
     */
    onHydratedRows(retainedRows) {
        for (const row of retainedRows) {
            this.bindMemberships(row)
        }
    }

    /**
     * @summary Reads fields as a row holds them: a record's values, or a raw row's data, without hydrating it.
     * @param {Object|Neo.data.Record} item
     * @param {String[]} names Model field names, dotted for nested fields
     * @returns {Object} The values by field name
     */
    readValues(item, names) {
        return this.store?.readRowValues
            ? this.store.readRowValues(item, names)
            : StoreOffline.readRowValues(item, names)
    }

    /**
     * @summary Records a batch as one step, called inside its adoption seal: all rows hold their new values,
     * and a thrown admission still rolls them back. Returns the exact retained, membership-bound frozen step,
     * or `null` when no step was admitted.
     * @param {Object[]} rows   `{item, key, values}` per row, as `writeRows()` gets them
     * @param {Object[]} before The values each row held for its fields before the batch, in `rows` order
     * @returns {Object|null}
     */
    recordBatch(rows, before) {
        return this.recordEdits(rows.map(({item, key, values}, index) => ({
            changes: Object.keys(values).map(name => ({
                name,
                oldValue: before[index][name],
                value   : RecordFactory.isRecord(item) ? item.get(name) : values[name]
            })),
            key
        })))
    }

    /**
     * @summary Records edits as one step, or none when an edit cannot be reversed. A calculated field derives from
     * the others, and a field whose value did not change is no edit. Returns the exact retained, membership-bound
     * frozen step, or `null` when no step was admitted.
     * @param {Object[]} edits `{key, changes}` per edited row, `changes` being `{name, oldValue, value}` per field
     * @returns {Object|null}
     */
    recordEdits(edits) {
        let me          = this,
            {store}     = me,
            keyProperty = store.getKeyProperty(),
            records     = [],
            after, before, field, from, to;

        for (const {changes, key} of edits) {
            after  = {};
            before = {};

            for (const {name, oldValue, value} of changes) {
                field = store.model.getField(name);

                if (field?.calculate) {
                    continue
                }

                from = me.toPlain(oldValue);
                to   = me.toPlain(value);

                if (!field || name === keyProperty || from === undefined || to === undefined) {
                    return null
                }

                if (!Neo.isEqual(from, to)) {
                    after[name]  = to;
                    before[name] = from
                }
            }

            Object.keys(after).length > 0 && records.push({key, before, after})
        }

        if (!records.length) {
            return null
        }

        me.#lastAppendedRow = null;

        let recorded = me.append({records}),
            retained = recorded ? me.#lastAppendedRow : null;

        me.#lastAppendedRow = null;

        return retained
    }

    /**
     * @summary A field value as the plain data a row keeps: a `Date` as its ISO string, `undefined` as `null`,
     * objects and arrays as copies.
     * @param {*}   value
     * @param {Set} [path] The objects on the way down, to refuse a cycle
     * @returns {*} The plain value, or `undefined` for one a row cannot keep: a function, a class instance, an invalid
     * `Date`, a cycle
     */
    toPlain(value, path=new Set()) {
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
                plain = me.toPlain(value[key], path);

                if (plain === undefined) {
                    path.delete(value);
                    return
                }

                out[key] = plain
            }

            path.delete(value);

            return out
        }

        return typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string' ? value : undefined
    }

    /**
     * @summary Requires one reversible edit per key with the same writable fields at both endpoints.
     * The owned transaction history checks nested values for lossless JSON before binding.
     * @param {Object[]} rows
     * @protected
     */
    validateHydratedRows(rows) {
        let {store}     = this,
            keyProperty = store.getKeyProperty(),
            field, keys, names;

        for (const row of rows) {
            if (!Array.isArray(row?.records) || !row.records.length) {
                throw new TypeError('Expected a non-empty Store history step')
            }

            keys = new Set();

            for (const {after, before, key} of row.records) {
                if ((!Number.isFinite(key) && typeof key !== 'string') || keys.has(key) ||
                    store.getCanonicalKey(key) !== key || !Neo.isObject(before) || !Neo.isObject(after)) {
                    throw new TypeError('Expected a unique canonical key and two Store field maps')
                }

                keys.add(key);
                names = Object.keys(before);

                if (!names.length || names.length !== Object.keys(after).length) {
                    throw new TypeError('Expected matching non-empty Store field maps')
                }

                for (const name of names) {
                    field = store.model.getField(name);

                    if (!Object.hasOwn(after, name) || !field || field.calculate || name === keyProperty) {
                        throw new TypeError(`Expected a writable Store field at both endpoints: ${name}`)
                    }
                }
            }
        }
    }
}

export default Neo.setupClass(StoreHistory);
