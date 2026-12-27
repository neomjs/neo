import Base           from '../../core/Base.mjs';
import Collection     from '../../collection/Base.mjs';
import {generateUUID} from '../../util/UUID.mjs';

/**
 * @summary One Group's bounded, append-only transaction history and its cursor — frozen plain rows in an
 * owned Collection.
 * @description The rows are the authority for what a Group has done: each one is a plain-data descriptor
 * the writer handed to {@link #append}, copied, stamped with `id`, `sequence` and `recordedAt`, and frozen
 * to every depth before it becomes a member. A retained row cannot change — not a nested field, not a
 * whole-field replacement — so the bytes it serializes to are the bytes it was admitted with. The
 * Collection that holds them is owned and private, so the only writes that reach the rows are
 * {@link #append}, {@link #undo} and {@link #redo}, plus queued-write rollback through an issued
 * {@link #captureState} checkpoint. Anything a consumer wants mutable (a grid, a Neural Link projection)
 * is a clone fed from {@link #rows}, never this authority.
 *
 * The cursor names the row the Group's current state reflects: `-1` before the first row, or after every
 * retained row was undone. {@link #undo} and {@link #redo} only move the cursor and return the row —
 * applying it is the caller's, and {@link #peek} shows the row a move would return without moving, so a
 * caller can apply first and move the cursor only once the application held. An append after an undo
 * drops the redo tail; past {@link #depth} the oldest row is evicted, and the cursor follows. Eviction
 * never reuses a `sequence`.
 *
 * `Neo.manager.Transaction` loads this module on demand at the first write of a Group whose history depth
 * is above zero — the admission barrier — so a Group at depth zero never imports it and a single-window
 * or history-disabled app never pays for it.
 * @class Neo.manager.transaction.History
 * @extends Neo.core.Base
 */
class History extends Base {
    static config = {
        /**
         * @member {String} className='Neo.manager.transaction.History'
         * @protected
         */
        className: 'Neo.manager.transaction.History',
        /**
         * How many rows are retained; the oldest is evicted past it. A finite positive integer — at least
         * one, because a Group that keeps no history never loads this module — refused otherwise, so an
         * unbounded or fractional log cannot exist.
         * @member {Number} depth_=50
         * @reactive
         */
        depth_: 50
    }

    /**
     * The owned Collection of frozen rows, keyed by `id`, in admission order.
     * @member {Neo.collection.Base} #rows
     * @private
     */
    #rows = null
    /**
     * Rollback state keyed by the opaque checkpoint held by a queued writer. Weak keys release it
     * when that writer finishes without rollback; no second retained log survives the token.
     * @member {WeakMap<Object, Object>} #checkpoints
     * @private
     */
    #checkpoints = new WeakMap()
    /**
     * The index of the row the Group's current state reflects; `-1` before the first row or after undoing
     * every retained row.
     * @member {Number} cursor=-1
     */
    cursor = -1
    /**
     * Stamped on every admitted row as `sequence`, counting up across evictions.
     * @member {Number} sequence=0
     * @protected
     */
    sequence = 0

    /**
     * Freezes a plain-data graph in place.
     * @param {*} value Value or object graph to freeze recursively
     * @returns {*} The same value
     * @protected
     * @static
     */
    static deepFreeze(value) {
        if (value && typeof value === 'object' && !Object.isFrozen(value)) {
            Object.freeze(value);
            Object.values(value).forEach(History.deepFreeze)
        }

        return value
    }

    /**
     * @summary Returns whether a value is strictly lossless JSON data without coercion or cycles.
     * Accepts `null`, `boolean`, `string`, finite `number`, dense arrays with no holes, `undefined`
     * elements or extra enumerable properties, and prototype-less or `Object` objects whose own
     * enumerable values all pass without cycles. Refuses `undefined`, `NaN`, `±Infinity`, functions,
     * symbols, bigints and class instances.
     * @param {*}   value            Candidate value to inspect
     * @param {Set} [path=new Set()] Objects currently on the traversal stack, to refuse cycles
     * @returns {Boolean}
     * @protected
     * @static
     */
    static isJsonData(value, path=new Set()) {
        if (value === null) {
            return true
        }

        let type = typeof value;

        if (type === 'boolean' || type === 'string') {
            return true
        }

        if (type === 'number') {
            return Number.isFinite(value)
        }

        if (type !== 'object' || path.has(value)) {
            return false
        }

        let proto = Object.getPrototypeOf(value);

        if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) {
            return false
        }

        path.add(value);

        let valid = true;

        if (Array.isArray(value)) {
            let i   = 0,
                len = value.length;

            if (Object.keys(value).length !== len) {
                valid = false
            } else {
                for (; i < len; i++) {
                    if (!Object.prototype.propertyIsEnumerable.call(value, i) || !History.isJsonData(value[i], path)) {
                        valid = false;
                        break
                    }
                }
            }
        } else {
            valid = Object.values(value).every(item => History.isJsonData(item, path))
        }

        path.delete(value);

        return valid
    }

    /**
     * @summary Returns whether a row `id` can be persisted losslessly and keyed without stringification.
     * Accepts any string (including `''`) or finite number (including `0`).
     * @param {*} id Candidate row identifier
     * @returns {Boolean}
     * @protected
     * @static
     */
    static isPersistableId(id) {
        return typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id))
    }

    /**
     * Whether a value is plain data: JSON-shaped primitives, arrays and prototype-less or `Object` objects,
     * nested to any depth, without a cycle. Functions, symbols, bigints, class instances, `Date`, `Map` and
     * friends are not — a history row is data that serializes, never code or live state.
     * @param {*}   value Candidate value to inspect
     * @param {Set} [path=new Set()] The objects on the way down, to refuse a cycle
     * @returns {Boolean}
     * @protected
     * @static
     */
    static isPlainData(value, path=new Set()) {
        if (value === null || value === undefined) {
            return true
        }

        let type = typeof value;

        if (type === 'string' || type === 'number' || type === 'boolean') {
            return true
        }

        if (type !== 'object' || path.has(value)) {
            return false
        }

        let proto = Object.getPrototypeOf(value);

        if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) {
            return false
        }

        path.add(value);

        let plain = Object.values(value).every(item => History.isPlainData(item, path));

        path.delete(value);

        return plain
    }

    /**
     * Whether a value can bound a history: a finite positive integer.
     * @param {*} value Candidate depth bound
     * @returns {Boolean}
     * @protected
     * @static
     */
    static isValidDepth(value) {
        return Number.isInteger(value) && value >= 1
    }

    /**
     * @member {Boolean} canRedo
     */
    get canRedo() {
        return this.cursor < this.count - 1
    }

    /**
     * @member {Boolean} canUndo
     */
    get canUndo() {
        return this.cursor > -1
    }

    /**
     * @member {Number} count The retained rows
     */
    get count() {
        return this.#rows?.count ?? 0
    }

    /**
     * The row at the cursor, or `null`.
     * @member {Object|null} current
     */
    get current() {
        let me = this;

        return me.cursor > -1 ? me.getAt(me.cursor) : null
    }

    /**
     * The retained rows in admission order — a fresh array of the frozen rows, so a consumer can project
     * them without a path back into the authority.
     * @member {Object[]} rows
     */
    get rows() {
        let me = this;

        return me.#rows ? me.#rows.getRange(0, me.#rows.count) : []
    }

    /**
     * Admits one transaction after the cursor: the descriptor is copied, stamped and frozen, the redo
     * tail is dropped, the cursor moves onto the row, and rows past {@link #depth} are evicted from the
     * front. Admission is transactional with respect to the log: every fallible step — the refusals of
     * {@link #assertRow} and the copy itself — runs before a single retained row, the cursor or the
     * sequence changes, so a refused descriptor leaves the history exactly as it was, redo tail included.
     * @param {Object} descriptor Plain data; an own `id` is kept, otherwise one is minted
     * @returns {Object} The frozen retained row
     */
    append(descriptor) {
        let me   = this,
            rows = me.#rows;

        me.assertRow(descriptor);

        // The copy is the last refusal: a value that reads as plain data can still not be cloned (a Proxy,
        // a platform object), and only the clone can tell — so it runs before anything is committed.
        let row = History.deepFreeze(me.copy({
            ...descriptor,
            id        : descriptor.id ?? generateUUID(),
            recordedAt: Date.now(),
            sequence  : me.sequence + 1
        }));

        if (me.canRedo) {
            rows.splice(me.cursor + 1, rows.count - me.cursor - 1)
        }

        // The key is present, so the collection writes nothing onto the frozen row.
        rows.add(row);
        me.sequence++;
        me.cursor = rows.count - 1;

        while (rows.count > me.depth) {
            rows.removeAt(0);
            me.cursor--
        }

        return row
    }

    /**
     * Refuses what could not become a row: a history without a bound, a descriptor that is not a
     * plain-data object, or an `id` already retained. A writer calls it before it mutates anything, so a
     * refused row costs no participant change.
     * @param {Object} descriptor
     */
    assertRow(descriptor) {
        let me = this;

        if (!History.isValidDepth(me.depth)) {
            throw new RangeError(`${me.className}: depth must be a positive integer, got ${me.depth}`)
        }

        if (!descriptor || typeof descriptor !== 'object' || Array.isArray(descriptor) || !History.isPlainData(descriptor)) {
            throw new TypeError(`${me.className}: a row must be a plain-data object without cycles`)
        }

        if (descriptor.id != null && me.has(descriptor.id)) {
            throw new Error(`${me.className}: row ${descriptor.id} is already retained`)
        }
    }

    /**
     * Refuses a bound that is not a finite positive integer — `Infinity` would be an unbounded log, `NaN`
     * or a fraction a bound nothing can be measured against. The refusal is logged and the bound in force
     * stays; a config setter cannot throw without leaving the refused value staged.
     * @param {Number} value
     * @param {Number} oldValue
     * @returns {Number}
     * @protected
     */
    beforeSetDepth(value, oldValue) {
        if (!History.isValidDepth(value)) {
            Neo.logError(`${this.className}: depth must be a positive integer, got ${value} — keeping ${oldValue}`);

            return oldValue
        }

        return value
    }

    /**
     * @summary Captures the exact rows, cursor and sequence for one queued write's rollback.
     * @returns {Object} Frozen opaque checkpoint, usable once by this live History only.
     */
    captureState() {
        let me = this;

        if (!me.#rows || me.isDestroying) {
            throw new TypeError(`${me.className}: cannot checkpoint a retired history`)
        }

        let checkpoint = Object.freeze({});

        me.#checkpoints.set(checkpoint, Object.freeze({
            cursor  : me.cursor,
            rows    : Object.freeze(me.rows),
            sequence: me.sequence
        }));

        return checkpoint
    }

    /**
     * A bound that cannot be enforced is refused before the instance exists: construction is the one place
     * a refusal can be a throw without leaving a half-set config behind.
     * @param {Object} config
     */
    construct(config) {
        if (config && 'depth' in config && !History.isValidDepth(config.depth)) {
            throw new RangeError(`${this.className}: depth must be a positive integer, got ${config.depth}`)
        }

        super.construct(config);

        this.#rows = Neo.create(Collection, {autoSort: false})
    }

    /**
     * The structured copy of a stamped descriptor — the refusal that only the clone can make.
     * @param {Object} stamped
     * @returns {Object}
     * @protected
     */
    copy(stamped) {
        try {
            return structuredClone(stamped)
        } catch (error) {
            throw new TypeError(`${this.className}: a row must be structured-cloneable plain data (${error.message})`)
        }
    }

    /**
     * @summary Releases the owned Collection and invalidates issued checkpoints.
     */
    destroy() {
        let me = this;

        me.#rows?.destroy();
        me.#rows        = null;
        me.#checkpoints = new WeakMap();

        super.destroy()
    }

    /**
     * @summary Exports the retained rows, cursor, bound and sequence as clone-safe, lossless plain JSON
     * data without runtime instance metadata.
     * @returns {{version: Number, cursor: Number, depth: Number, sequence: Number, rows: Object[]}}
     */
    exportState() {
        let me = this,
            i, len, row, rows;

        if (!me.#rows || me.isDestroying) {
            throw new TypeError(`${me.className}: cannot export state from a retired history`)
        }

        rows = me.rows;

        for (i = 0, len = rows.length; i < len; i++) {
            row = rows[i];

            if (!History.isPersistableId(row?.id)) {
                throw new TypeError(`${me.className}: row at index ${i} must have a string or finite number id`)
            }

            if (!History.isJsonData(row)) {
                throw new TypeError(`${me.className}: row ${String(row.id)} must be strict JSON data without undefined, NaN, Infinity or extra array keys`)
            }
        }

        return {
            version : 1,
            cursor  : me.cursor,
            depth   : me.depth,
            sequence: me.sequence,
            rows    : me.copy(rows)
        }
    }

    /**
     * The retained row with this id, or `null`.
     * @param {String} id
     * @returns {Object|null}
     */
    get(id) {
        return this.#rows?.get(id) ?? null
    }

    /**
     * The retained row at this index, or `undefined`.
     * @param {Number} index
     * @returns {Object|undefined}
     */
    getAt(index) {
        return this.#rows?.getAt(index)
    }

    /**
     * @param {String} id
     * @returns {Boolean}
     */
    has(id) {
        return this.#rows?.has(id) ?? false
    }

    /**
     * @summary Validates and atomically restores a previously exported plain-JSON history snapshot
     * without emitting Collection mutation events; leaves prior state untouched on any validation error.
     * @param {Object} state Plain-JSON snapshot produced by {@link #exportState}
     */
    hydrateState(state) {
        let me   = this,
            rows = me.#rows;

        if (!rows || me.isDestroying) {
            throw new TypeError(`${me.className}: cannot hydrate a retired history`)
        }

        me.validateHydrateState(state);

        let clonedRows = me.copy(state.rows).map(row => History.deepFreeze(row));

        rows.startUpdate(true);

        try {
            rows.splice(0, rows.getRange().length);
            rows.add(clonedRows)
        } finally {
            rows.endUpdate(true)
        }

        me.#checkpoints = new WeakMap();
        me.set({
            cursor  : state.cursor,
            depth   : state.depth,
            sequence: state.sequence
        })
    }

    /**
     * The row {@link #undo} or {@link #redo} would return, without moving the cursor — `null` when there
     * is nothing in that direction.
     * @param {String} direction `undo` or `redo`
     * @returns {Object|null}
     */
    peek(direction) {
        let me = this;

        if (direction === 'undo') {
            return me.current
        }

        if (direction === 'redo') {
            return me.canRedo ? me.getAt(me.cursor + 1) : null
        }

        throw new RangeError(`${me.className}#peek: direction must be undo or redo, got ${direction}`)
    }

    /**
     * Moves the cursor forward onto the next retained row and returns it, or `null` when there is nothing
     * to redo. Applying the row is the caller's.
     * @returns {Object|null}
     */
    redo() {
        let me = this;

        if (!me.canRedo) {
            return null
        }

        me.cursor++;

        return me.getAt(me.cursor)
    }

    /**
     * @summary Rolls back one issued checkpoint without cloning rows or publishing a Collection
     * mutation. The queued writer owns observer publication; a failed restore keeps its token.
     * @param {Object} checkpoint The unmodified token returned by this History's captureState().
     */
    restoreState(checkpoint) {
        let me    = this,
            rows  = me.#rows,
            state = me.#checkpoints.get(checkpoint);

        if (!rows || me.isDestroying || !state) {
            throw new TypeError(`${me.className}: checkpoint must belong to this live history`)
        }

        rows.startUpdate(true);

        try {
            rows.splice(0, rows.getRange().length);
            rows.add(state.rows);
            me.cursor   = state.cursor;
            me.sequence = state.sequence
        } finally {
            rows.endUpdate(true)
        }

        me.#checkpoints.delete(checkpoint)
    }

    /**
     * Serializes the history for the Neural Link: the frozen rows in order, the cursor and the bound.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            count   : me.count,
            cursor  : me.cursor,
            depth   : me.depth,
            rows    : me.rows,
            sequence: me.sequence
        }
    }

    /**
     * Returns the row at the cursor and moves the cursor back, or `null` when there is nothing to undo.
     * Applying the row's reverse is the caller's.
     * @returns {Object|null}
     */
    undo() {
        let me = this;

        if (!me.canUndo) {
            return null
        }

        let row = me.getAt(me.cursor);

        me.cursor--;

        return row
    }

    /**
     * @summary Validates an exported state payload before {@link #hydrateState} mutates any history state.
     * @param {Object} state Candidate plain-JSON snapshot to validate
     * @protected
     */
    validateHydrateState(state) {
        let me = this,
            i, len, prevSequence, proto, row, seenIds;

        if (!state || typeof state !== 'object' || Array.isArray(state)) {
            throw new TypeError(`${me.className}: state must be a plain object`)
        }

        proto = Object.getPrototypeOf(state);

        if (proto !== Object.prototype && proto !== null) {
            throw new TypeError(`${me.className}: state must be a plain object`)
        }

        if (state.version !== 1) {
            throw new RangeError(`${me.className}: unsupported state version ${state.version}`)
        }

        if (!History.isValidDepth(state.depth)) {
            throw new RangeError(`${me.className}: depth must be a positive integer, got ${state.depth}`)
        }

        if (!Array.isArray(state.rows)) {
            throw new TypeError(`${me.className}: state.rows must be an array`)
        }

        if (state.rows.length > state.depth) {
            throw new RangeError(`${me.className}: rows length (${state.rows.length}) exceeds depth (${state.depth})`)
        }

        if (!Number.isInteger(state.cursor) || state.cursor < -1 || state.cursor >= state.rows.length) {
            throw new RangeError(`${me.className}: cursor must be an integer in [-1, ${state.rows.length - 1}], got ${state.cursor}`)
        }

        if (!Number.isSafeInteger(state.sequence) || state.sequence < 0 || state.sequence >= Number.MAX_SAFE_INTEGER) {
            throw new RangeError(`${me.className}: sequence must be a non-negative safe integer below ${Number.MAX_SAFE_INTEGER}, got ${state.sequence}`)
        }

        prevSequence = 0;
        seenIds      = new Set();

        for (i = 0, len = state.rows.length; i < len; i++) {
            row = state.rows[i];

            if (!row || typeof row !== 'object' || Array.isArray(row)) {
                throw new TypeError(`${me.className}: row at index ${i} must be a plain object`)
            }

            if (!History.isPersistableId(row.id)) {
                throw new TypeError(`${me.className}: row at index ${i} must have a string or finite number id`)
            }

            if (!History.isJsonData(row)) {
                throw new TypeError(`${me.className}: row ${String(row.id)} must be a strict JSON object without undefined, NaN, Infinity, extra array keys or cycles`)
            }

            if (seenIds.has(row.id)) {
                throw new Error(`${me.className}: duplicate row id ${String(row.id)}`)
            }

            seenIds.add(row.id);

            if (!Number.isSafeInteger(row.sequence) || row.sequence < 1 || row.sequence >= Number.MAX_SAFE_INTEGER) {
                throw new RangeError(`${me.className}: row ${String(row.id)} sequence must be a positive safe integer below ${Number.MAX_SAFE_INTEGER}, got ${row.sequence}`)
            }

            if (row.sequence <= prevSequence) {
                throw new RangeError(`${me.className}: row ${String(row.id)} sequence (${row.sequence}) must exceed previous sequence (${prevSequence})`)
            }

            prevSequence = row.sequence
        }

        if (state.sequence < prevSequence) {
            throw new RangeError(`${me.className}: sequence (${state.sequence}) must be >= max row sequence (${prevSequence})`)
        }
    }
}

export default Neo.setupClass(History);
