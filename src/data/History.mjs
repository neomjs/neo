import Base               from '../core/Base.mjs';
import TransactionHistory from '../manager/transaction/History.mjs';

/**
 * @summary The undo and redo owner of one data owner: its accepted actions as plain-data rows, applied through a participant.
 *
 * The rows and the cursor live in one owned `Neo.manager.transaction.History`, never shared with a topology Group.
 * The participant records a row per accepted action with {@link #append}, and applies one through
 * `participant.apply({direction, row, seal})`: synchronously, validating before it writes. It returns
 * `{status: 'refused', reason}` without a write, such as `stale`, or `{status: 'committed'}` once it called `seal`.
 * The one-shot `seal` moves the cursor, so the participant calls it before its first notification and that
 * notification already reads the final `canUndo` and `canRedo`. A refusal never moves the cursor, and a participant
 * that throws or refuses after it sealed, or commits without sealing, leaves the history as it was.
 * While a row is applied nothing is appended, and a second undo or redo is refused as `busy`.
 * @class Neo.data.History
 * @extends Neo.core.Base
 */
class History extends Base {
    static config = {
        /**
         * @member {String} className='Neo.data.History'
         * @protected
         */
        className: 'Neo.data.History',
        /**
         * @member {Boolean} canRedo_=false True while {@link #redo} has a row; only this class writes it
         * @readonly
         * @reactive
         */
        canRedo_: false,
        /**
         * @member {Boolean} canUndo_=false True while {@link #undo} has a row; only this class writes it
         * @readonly
         * @reactive
         */
        canUndo_: false,
        /**
         * @member {Number} depth_=50 How many rows are kept: a positive integer, which the owned history enforces
         * @reactive
         */
        depth_: 50,
        /**
         * @member {Object|null} participant=null The data owner: an object with `apply({direction, row, seal})`
         */
        participant: null
    }

    // True while the participant applies a row
    #applying = false
    // The rollback token of the cursor move the seal made
    #checkpoint = null
    // The owned history: the frozen rows and the cursor
    #history = null

    /**
     * @summary Whether the owned history accepts a bound: a positive integer.
     * @param {*} value
     * @returns {Boolean}
     */
    static isValidDepth(value) {
        return Number.isInteger(value) && value >= 1
    }

    /**
     * @summary Creates the owned history, bounded by `depth`. An invalid bound throws before this owner registers,
     * as the owned history's own construction does.
     * @param {Object} config
     */
    construct(config) {
        let me = this;

        if (config && 'depth' in config && !History.isValidDepth(config.depth)) {
            throw new RangeError(`${me.className}: depth must be a positive integer, got ${config.depth}`)
        }

        super.construct(config);

        me.#history = Neo.create(TransactionHistory, {depth: me.depth})
    }

    /**
     * @summary Forwards a changed bound to the owned history.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetDepth(value, oldValue) {
        this.#history && (this.#history.depth = value)
    }

    /**
     * @summary Records one accepted action as the next undo step, dropping the redo tail.
     * A participant calls it inside its own pre-publication seal, so a throw leaves the action unapplied and the
     * first notification reads the final state. While a row is applied it records nothing.
     * @param {Object} row Plain data, kept as a frozen copy
     * @returns {Boolean} False while a row is applied
     */
    append(row) {
        let me = this;

        if (me.#applying) {
            return false
        }

        me.#history.append(row);
        me.publishState();

        return true
    }

    /**
     * @summary Refuses a bound the owned history would refuse, keeping the one in force, so both always agree.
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
     * @summary Destroys the owned history with its rows.
     */
    destroy() {
        let me = this;

        me.#history?.destroy();
        me.#history = null;

        super.destroy()
    }

    /**
     * @summary Applies the next row in `direction` through the participant; the cursor moves only inside its seal.
     * Refuses `busy` while a row is applied and `empty` without one. A participant that refuses or throws after it
     * sealed, or commits without sealing, leaves the history as it was.
     * @param {String} direction `undo` or `redo`
     * @returns {Object} `{status: 'committed'}`, or `{status: 'refused', reason}`
     * @protected
     */
    drive(direction) {
        let me        = this,
            committed = false,
            result, row;

        if (me.#applying) {
            return {reason: 'busy', status: 'refused'}
        }

        row = me.#history.peek(direction);

        if (!row) {
            return {reason: 'empty', status: 'refused'}
        }

        me.#applying = true;

        try {
            result    = me.participant.apply({direction, row, seal: () => me.seal(direction)});
            committed = result?.status === 'committed' && !!me.#checkpoint;

            if (committed) {
                return {status: 'committed'}
            }

            if (result?.status === 'refused') {
                return result
            }

            throw new Error(`${me.className}: apply() must refuse, or call seal() before it commits`)
        } finally {
            if (!committed && me.#checkpoint) {
                me.#history.restoreState(me.#checkpoint);
                me.publishState()
            }

            me.#checkpoint = null;
            me.#applying   = false
        }
    }

    /**
     * @summary Publishes the cursor state as `canUndo` and `canRedo`, in one batch.
     * @protected
     */
    publishState() {
        let history = this.#history;

        this.set({canRedo: history.canRedo, canUndo: history.canUndo})
    }

    /**
     * @summary Applies the next row forward.
     * @returns {Object} `{status: 'committed'}`, or `{status: 'refused', reason}`
     */
    redo() {
        return this.drive('redo')
    }

    /**
     * @summary The seal a participant receives: moves the cursor onto the row being applied, once.
     * @param {String} direction `undo` or `redo`
     * @protected
     */
    seal(direction) {
        let me = this;

        if (!me.#applying || me.#checkpoint) {
            throw new Error(`${me.className}: seal() runs once, while a row is applied`)
        }

        me.#checkpoint = me.#history.captureState();
        me.#history[direction]();
        me.publishState()
    }

    /**
     * @summary Applies the latest row backward.
     * @returns {Object} `{status: 'committed'}`, or `{status: 'refused', reason}`
     */
    undo() {
        return this.drive('undo')
    }
}

export default Neo.setupClass(History);
