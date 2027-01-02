import Base               from '../core/Base.mjs';
import TransactionHistory from '../manager/transaction/History.mjs';

/**
 * @summary The undo and redo owner of one data owner: its accepted actions as plain-data rows, applied through a participant.
 *
 * The rows and the cursor live in one owned `Neo.manager.transaction.History`, never shared with a topology Group.
 * A participant records an accepted action with {@link #append} inside its own pre-publication seal, and applies a row
 * through `participant.apply({direction, row, seal})`: synchronously, validating before it writes. It returns
 * `{status: 'refused', reason}` without a write, such as `stale`, or `{status: 'committed'}` once it called `seal`.
 *
 * Admission and delivery are separate. `append` and `seal` move the rows and the cursor and set `canUndo` and `canRedo`
 * silently, so every listener of the participant's publication reads the final flags. Their observers hear of the change
 * from {@link #deliver}, once the publication is complete, and never when {@link #revert} rolls the admission back.
 * While an admission is open, or a row is applied, an undo or a redo is refused as `busy`.
 *
 * After delivery, `stateChange` listeners can call {@link #exportState}. Each event carries the action,
 * cursor and sequence, and the exact frozen row for append, undo and redo. {@link #hydrateState} publishes
 * one hydrate event for the replacement log.
 * @class Neo.data.History
 * @extends Neo.core.Base
 */
class History extends Base {
    /**
     * @member {Boolean} observable=true Enables committed `stateChange` notifications.
     * @static
     */
    static observable = true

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

    // The open admission: the rollback checkpoint and the flags the observers last heard of
    #admission = null
    // Nested sub-checkpoints captured inside the active admission
    #admissionCheckpoints = new WeakMap()
    // True while the participant applies a row
    #applying = false
    // The owned history: the frozen rows and the cursor
    #history = null
    // Commits made by a synchronous listener follow every earlier commit in the current delivery.
    #notifications = null
    // The seal token of the row being applied: a seal from an earlier undo or redo is refused
    #sealToken = null

    /**
     * @summary Whether the owned history accepts a bound: a positive integer.
     * @param {*} value
     * @returns {Boolean}
     */
    static isValidDepth(value) {
        return Number.isInteger(value) && value >= 1
    }

    /**
     * @summary True while an admission waits for {@link #deliver} or {@link #revert}.
     * @member {Boolean} admitting
     */
    get admitting() {
        return this.#admission !== null
    }

    /**
     * @summary True during Undo or Redo, when append cannot record a new edit.
     * @member {Boolean} applying
     */
    get applying() {
        return this.#applying
    }

    /**
     * @summary Zero-based index of the current retained row, or `-1` when empty.
     * @member {Number} cursor
     */
    get cursor() {
        return this.#history?.cursor ?? -1
    }

    /**
     * @summary Monotonic admitted row sequence counter, or `0` when empty.
     * @member {Number} sequence
     */
    get sequence() {
        return this.#history?.sequence ?? 0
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
     * @summary Opens an admission, once: the checkpoint and the flags the observers last heard of. A participant opens
     * one before its pre-publication seal, so the rows it appends there reach the observers only through its
     * {@link #deliver} after the publication, or never, through {@link #revert}.
     */
    admit() {
        let me = this;

        me.#admission ??= {
            appendedStep: null,
            canRedo     : me.canRedo,
            canUndo     : me.canUndo,
            checkpoint  : me.#history.captureState(),
            events      : []
        }
    }

    /**
     * @summary Forwards a changed bound to the owned history.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetDepth(value, oldValue) {
        let history = this.#history;

        if (history && history.depth !== value) {
            history.depth = value
        }
    }

    /**
     * @summary Records one accepted action as the next undo step, dropping the redo tail. Inside an open admission it
     * joins it, and the participant that opened it delivers; otherwise the observers hear of it at once. While a row
     * is applied it records nothing.
     * @param {Object} row Plain data, kept as a frozen copy
     * @returns {Boolean} False while a row is applied
     */
    append(row) {
        return Boolean(this.appendRow(row))
    }

    /**
     * @summary Binds local state to the retained frozen copy before flags publish. A binding failure rolls
     * back this admission or propagates to the owner of an outer admission.
     * @param {Object}   row          Plain step descriptor
     * @param {Function} [onAdmitted] Receives the retained step synchronously
     * @returns {Object|null} The same step, or null during replay
     * @protected
     */
    appendRow(row, onAdmitted) {
        let me = this;

        if (me.#applying) {
            return null
        }

        let own        = !me.#admission,
            checkpoint = own ? null : me.captureAdmissionCheckpoint(),
            retained;

        me.admit();

        try {
            retained = me.#history.append(row);
            me.#admission.appendedStep = retained;
            me.queueChange('append', retained);
            onAdmitted?.(retained)
        } catch (error) {
            own ? me.revert() : me.restoreAdmissionCheckpoint(checkpoint);
            throw error
        }

        me.setFlags();
        own && me.deliver();

        return retained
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
     * @summary Captures a nested rollback point inside the active admission so an inner failure can restore rows,
     * cursor, redo tail, queued events and silent flags without closing the outer admission.
     * @returns {Object} Frozen opaque checkpoint token valid only while this admission stays open
     * @protected
     */
    captureAdmissionCheckpoint() {
        let me        = this,
            admission = me.#admission;

        if (!admission || !me.#history) {
            throw new Error(`${me.className}: cannot capture an admission checkpoint without an active admission`)
        }

        let token = Object.freeze({});

        me.#admissionCheckpoints.set(token, Object.freeze({
            admission,
            appendedStep: admission.appendedStep,
            checkpoint  : me.#history.captureState(),
            eventCount  : admission.events.length
        }));

        return token
    }

    /**
     * @summary Closes the admission: the observers of `canUndo` and `canRedo` hear the step through the regular setter,
     * in one reactive batch, so `afterSet` hooks fire and an effect reading both runs once. The admission stays open
     * while they hear of it: an undo or a redo is refused as `busy`, and a step an observer appends joins it and is
     * delivered next, never inverted. The action is committed by now, so an observer that throws is logged.
     */
    deliver() {
        let me        = this,
            admission = me.#admission,
            heard     = admission,
            round     = 0,
            live;

        if (!admission || admission.delivering) {
            return
        }

        admission.delivering = true;

        try {
            for (; round < 10; round++) {
                live = {canRedo: me.#history.canRedo, canUndo: me.#history.canUndo};

                if (me.depth !== me.#history.depth) {
                    live.depth = me.#history.depth
                } else if (live.canRedo === heard.canRedo && live.canUndo === heard.canUndo) {
                    return
                }

                // what the observers last heard of, silently, so the setter reports the step from there
                me._canRedo = heard.canRedo;
                me._canUndo = heard.canUndo;

                try {
                    Neo.batch(() => me.set(live))
                } catch (error) {
                    Neo.logError(error)
                }

                heard = live
            }

            Neo.logError(`${me.className}: observers kept appending while they heard of steps; the flags stay silent`);
            me.setFlags()
        } finally {
            me.#admission = null;
            me.publishChanges(admission.events)
        }
    }

    /**
     * @summary Destroys the owned history with its rows.
     */
    destroy() {
        let me = this;

        me.#admissionCheckpoints = new WeakMap();
        me.#history?.destroy();
        me.#history = null;

        super.destroy()
    }

    /**
     * @summary Applies the next row in `direction` through the participant; the cursor moves only inside its seal.
     * Refuses `busy` while an admission is open or a row is applied, and `empty` without a row. A participant that
     * refuses or throws after it sealed, or commits without sealing, leaves the history as it was.
     * @param {String} direction `undo` or `redo`
     * @returns {Object} `{status: 'committed'}`, or `{status: 'refused', reason}`
     * @protected
     */
    drive(direction) {
        let me        = this,
            token     = Symbol(direction),
            committed = false,
            result, row;

        if (me.#applying || me.#admission) {
            return {reason: 'busy', status: 'refused'}
        }

        row = me.#history.peek(direction);

        if (!row) {
            return {reason: 'empty', status: 'refused'}
        }

        me.#applying  = true;
        me.#sealToken = token;

        try {
            result    = me.participant.apply({direction, row, seal: () => me.seal(direction, token)});
            committed = result?.status === 'committed' && me.#admission !== null;

            if (committed) {
                return {status: 'committed'}
            }

            if (result?.status === 'refused') {
                return result
            }

            throw new Error(`${me.className}: apply() must refuse, or call seal() before it commits`)
        } finally {
            me.#applying  = false;
            me.#sealToken = null;

            committed ? me.deliver() : me.revert()
        }
    }

    /**
     * @summary Copies the committed cursor, bound, sequence and rows as versioned JSON data.
     * @returns {Object}
     */
    exportState() {
        let me = this;

        if (me.#applying || me.#admission) {
            throw new Error(`${me.className}: cannot export while busy`)
        }

        return me.#history.exportState()
    }

    /**
     * @summary Replaces the history after validation and local binding succeed. The participant's data
     * must already be restored to the supplied cursor.
     * @param {Object} state A snapshot from {@link #exportState}
     */
    hydrateState(state) {
        let me       = this,
            previous = me.#history,
            candidate;

        if (me.#applying || me.#admission) {
            throw new Error(`${me.className}: cannot hydrate while busy`)
        }

        if (!state || ![Object.prototype, null].includes(Object.getPrototypeOf(state)) || !Array.isArray(state.rows)) {
            throw new TypeError(`${me.className}: expected a plain snapshot with rows`)
        }

        me.validateHydratedRows(state.rows);
        candidate = Neo.create(TransactionHistory, {depth: me.depth});

        try {
            candidate.hydrateState(state);
            me.onHydratedRows(candidate.rows)
        } catch (error) {
            candidate.destroy();
            throw error
        }

        me.#history = candidate;
        previous.destroy();
        me.admit();
        me.queueChange('hydrate');
        me.deliver()
    }

    /**
     * @summary Verifies during an open admission that `step` is the exact retained Undo entry at the cursor.
     * @param {Object|null} step Candidate step returned during admission
     * @returns {Boolean}
     * @protected
     */
    isAdmittedNextUndo(step) {
        let me = this;

        return Boolean(
            step
            && typeof step === 'object'
            && !me.#applying
            && me.#admission !== null
            && me.#admission.appendedStep === step
            && me.#history?.peek('undo') === step
        )
    }

    /**
     * @summary Reports whether `step` is the exact retained row that {@link #undo} would apply next.
     * Checks object identity against the current Undo entry in constant time without exporting history.
     * Returns `false` for absent steps, while busy (`applying` or `admitting`), or for retired, copied,
     * or previous-lifetime steps (including after `hydrateState`).
     * @param {Object|null} step Retained frozen step reference
     * @returns {Boolean}
     */
    isNextUndo(step) {
        let me = this;

        if (!step || typeof step !== 'object' || me.#applying || me.#admission || !me.#history) {
            return false
        }

        return me.#history.peek('undo') === step
    }

    /**
     * @summary Binds participant state to the candidate's frozen steps before publication.
     * @param {Object[]} retainedRows
     * @protected
     */
    onHydratedRows(retainedRows) {}

    /**
     * @summary Delivers committed changes in order even when a listener starts another admission.
     * @param {Object[]} events
     * @protected
     */
    publishChanges(events) {
        let me = this;

        if (me.#notifications) {
            for (const event of events) me.#notifications.push(event);
            return
        }

        me.#notifications = events;

        try {
            for (const event of events) {
                try {
                    me.fire('stateChange', event)
                } catch (error) {
                    Neo.logError(error)
                }
            }
        } finally {
            me.#notifications = null
        }
    }

    /**
     * @summary Captures each cursor movement for `stateChange` after the admission closes.
     * @param {String} action One of append, undo, redo or hydrate
     * @param {Object} [row] Exact retained step, omitted for hydration
     * @protected
     */
    queueChange(action, row) {
        let me                 = this,
            {cursor, sequence} = me.#history,
            event              = {action, cursor, sequence};

        if (row) {
            event.row = row
        }

        me.#admission.events.push(event)
    }

    /**
     * @summary Applies the next row forward.
     * @returns {Object} `{status: 'committed'}`, or `{status: 'refused', reason}`
     */
    redo() {
        return this.drive('redo')
    }

    /**
     * @summary Restores an active admission to a nested checkpoint captured by {@link #captureAdmissionCheckpoint},
     * reverting rows, cursor, redo tail, queued events and silent flags while leaving the outer admission open.
     * @param {Object} checkpoint Opaque token returned by {@link #captureAdmissionCheckpoint}
     * @protected
     */
    restoreAdmissionCheckpoint(checkpoint) {
        let me    = this,
            saved = me.#admissionCheckpoints.get(checkpoint);

        if (!saved || !me.#history || me.#admission !== saved.admission) {
            throw new TypeError(`${me.className}: checkpoint must belong to the active admission`)
        }

        me.#history.restoreState(saved.checkpoint);
        saved.admission.appendedStep  = saved.appendedStep;
        saved.admission.events.length = saved.eventCount;
        me.#admissionCheckpoints.delete(checkpoint);
        me.setFlags()
    }

    /**
     * @summary Closes the admission by rolling it back: rows, cursor and flags return to what the observers last heard
     * of, and they hear nothing.
     */
    revert() {
        let me        = this,
            admission = me.#admission;

        if (admission) {
            me.#admission = null;
            me.#history.restoreState(admission.checkpoint);
            me.setFlags()
        }
    }

    /**
     * @summary The seal a participant receives: moves the cursor onto the row being applied, once, and only for the
     * undo or redo that handed it over.
     * @param {String} direction `undo` or `redo`
     * @param {Symbol} token     The token of the undo or redo that created this seal
     * @protected
     */
    seal(direction, token) {
        let me = this;

        if (!me.#applying || me.#admission || token !== me.#sealToken) {
            throw new Error(`${me.className}: seal() runs once, while its own row is applied`)
        }

        me.admit();
        me.queueChange(direction, me.#history[direction]());
        me.setFlags()
    }

    /**
     * @summary Sets `canUndo` and `canRedo` to the cursor without notifying their observers.
     * @protected
     */
    setFlags() {
        let me      = this,
            history = me.#history;

        me._canRedo = history.canRedo;
        me._canUndo = history.canUndo
    }

    /**
     * @summary Applies the latest row backward.
     * @returns {Object} `{status: 'committed'}`, or `{status: 'refused', reason}`
     */
    undo() {
        return this.drive('undo')
    }

    /**
     * @summary Checks participant-specific row shapes before native snapshot validation.
     * @param {Object[]} rows
     * @protected
     */
    validateHydratedRows(rows) {}
}

export default Neo.setupClass(History);
