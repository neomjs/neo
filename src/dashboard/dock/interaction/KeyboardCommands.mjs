import Base from '../../../core/Base.mjs';

/**
 * @module Neo.dashboard.dock.interaction.KeyboardCommands
 * @summary The keyboard command surface for the multi-window docking choreography — the a11y
 * parity path, and the always-works acquisition fallback (a keystroke IS a user activation, so
 * the command path acquires popups by definition where a platform's boundary-acquisition fails).
 *
 * The pointer path is a continuous gesture: {@link Neo.dashboard.dock.interaction.TabSortZone} fires boundary
 * hysteresis + detached terminals, and {@link Neo.dashboard.dock.window.TearOut} choreographs admission
 * and the one model commit. A keyboard command is DISCRETE — no boundary hysteresis, no moving
 * embodiment — so the gesture phases collapse into admission-first → exactly-once model commit →
 * focus transfer, and EVERY terminal derives an announcement. This module owns exactly that
 * collapsed machine, over the SAME host seam shapes the tear-out choreography uses plus the two
 * keyboard-specific ones (`focusVessel`, `announce`): a pure decision machine the host
 * parameterizes, witnesses drive without a browser, and consumers (workstation, agentos) compose
 * without private registries or vessel state.
 *
 * The choreography contract (the docking design record's multi-window amendment, keyboard leg):
 * - **Admission is fail-closed and ANNOUNCED.** `openVessel` resolving falsy (blocked popup,
 *   bounded connect timeout, host refusal) degrades IN PLACE: focus stays where it is, nothing
 *   mutates, and the degraded state is announced — a silent no-op keystroke is indistinguishable
 *   from a broken one, which is precisely the failure a11y parity exists to prevent.
 * - **The model commits exactly once, after admission.** A model refusal retires the vessel (no
 *   window may survive showing an item the document still owns) and announces the rejection. A
 *   THROWING reducer lands on the same refusal path — an uncaught throw would orphan the vessel.
 * - **Focus-transfer denial is a TERMINAL, not an exception.** `focusVessel` answers a Boolean —
 *   the `windowOpen` admission discipline applied to focus. A denied transfer keeps the item
 *   committed, keeps focus in the source window, and announces the degraded arrival — never a
 *   silent focus limbo between two windows.
 * - **Announcements derive from outcome terminals, never from keystrokes** — what is announced
 *   can never diverge from what the model actually committed.
 * @class Neo.dashboard.dock.interaction.KeyboardCommands
 * @extends Neo.core.Base
 */
class KeyboardCommands extends Base {
    static config = {
        /**
         * @member {String} className='Neo.dashboard.dock.interaction.KeyboardCommands'
         * @protected
         */
        className: 'Neo.dashboard.dock.interaction.KeyboardCommands',
        /**
         * Host announcement seam. Receives the outcome object with a complete default message.
         * @member {Function|null} announce=null
         */
        announce: null,
        /**
         * Host model seam. Called exactly once per admitted detach command.
         * @member {Function|null} applyOperation=null
         */
        applyOperation: null,
        /**
         * Host vessel retirement seam for a refused detach commit.
         * @member {Function|null} closeVessel=null
         */
        closeVessel: null,
        /**
         * Host transfer seam. Called exactly once per cycle commit and awaited to settlement.
         * @member {Function|null} commitTransfer=null
         */
        commitTransfer: null,
        /**
         * Host target enumeration seam. Returns legal targets in stable order.
         * @member {Function|null} enumerateTargets=null
         */
        enumerateTargets: null,
        /**
         * Host focus seam for the detached vessel window. Answers a Boolean.
         * @member {Function|null} focusVessel=null
         */
        focusVessel: null,
        /**
         * Host focus seam for the target workspace after a committed transfer.
         * @member {Function|null} focusWorkspace=null
         */
        focusWorkspace: null,
        /**
         * Host affordance seam. Renders the current cycle candidate or clears it with null.
         * @member {Function|null} highlightTarget=null
         */
        highlightTarget: null,
        /**
         * Host view sync seam. Receives the committed post detach document.
         * @member {Function|null} onDocumentChange=null
         */
        onDocumentChange: null,
        /**
         * Host vessel acquisition seam. Resolves falsy when admission is refused.
         * @member {Function|null} openVessel=null
         */
        openVessel: null
    }

    /**
     * The single cycle slot while a target cycle is active, else null. One keyboard drives at
     * most one transfer cycle per composition.
     * @member {Object|null} activeCycle=null
     */
    activeCycle = null

    /**
     * @summary Highlights and announces the current cycle candidate.
     * @protected
     */
    announceCandidate() {
        let me = this;

        const
            {candidates, index, instructions, label} = me.activeCycle,
            target                                   = candidates[index];

        me.highlightTarget(target);
        me.announce({
            command         : 'transfer',
            focusTransferred: false,
            itemId          : me.activeCycle.itemId,
            message         : `Target ${index + 1} of ${candidates.length}: ${target.label}. `
                + (instructions || `Arrow keys cycle, Enter moves ${label}, Escape cancels.`),
            terminal        : 'HOVERING_CLAIM'
        })
    }

    /**
     * @summary Cancel the cycle: zero model mutation, the highlight cleared, the cancellation
     * announced — the outcome machine's CANCELLED terminal, keyboard leg.
     * @returns {Object|undefined} The outcome, or `undefined` outside an active cycle.
     */
    cycleCancel() {
        let me = this;

        if (!me.activeCycle) return;

        const {itemId, label} = me.activeCycle;

        me.activeCycle = null;
        me.highlightTarget(null);

        me.announce({
            command         : 'transfer',
            focusTransferred: false,
            itemId,
            message         : `Move cancelled. ${label} stays where it is.`,
            terminal        : 'CANCELLED'
        });

        return {itemId, terminal: 'CANCELLED'}
    }

    /**
     * @summary Commit the transfer to the current candidate — exactly one `commitTransfer`
     * (the host's commit-or-neither pair adoption), AWAITED TO SETTLEMENT: hosts commit
     * async document pairs, and success may only be announced (and focus moved) after the
     * pair actually landed. Returned errors, a rejection/throw, or a missing/malformed
     * result all land on the REJECTED path — an unproven commit is a refused one. The
     * highlight clears either way; the terminal says which.
     * @returns {Promise<Object|undefined>} The outcome, or `undefined` outside an active cycle.
     */
    async cycleCommit() {
        let me = this;

        if (!me.activeCycle) return;

        const
            {itemId, label} = me.activeCycle,
            target          = me.activeCycle.candidates[me.activeCycle.index];

        me.activeCycle = null;
        me.highlightTarget(null);

        let result;

        try {
            // AWAITED to settlement: the first real host commits an async document pair —
            // announcing success before it settles would green-light a commit the workspace
            // may still refuse (a rejection/throw lands on the refusal path)
            result = await me.commitTransfer({itemId, target: {tabsId: target.tabsId, workspaceId: target.workspaceId}})
        } catch (error) {
            result = {errors: [`commitTransfer threw: ${error?.message || error}`]}
        }

        // shape validation IS the fail-close: a host answering undefined/null/non-object has
        // not proven a settled commit, and an unproven commit is a refused one
        if (!result || !Array.isArray(result.errors)) {
            result = {errors: ['commitTransfer answered without a settled result shape']}
        }

        if (result.errors.length) {
            me.announce({
                command         : 'transfer',
                focusTransferred: false,
                itemId,
                message         : `Move rejected by the workspace. ${label} stays where it is.`,
                terminal        : 'REJECTED'
            });
            return {focusTransferred: false, itemId, terminal: 'REJECTED'}
        }

        const focusTransferred = !!(await me.focusWorkspace({workspaceId: target.workspaceId}));

        me.announce({
            command: 'transfer',
            focusTransferred,
            itemId,
            message: focusTransferred
                ? `${label} moved to ${target.label}. Focus moved with it.`
                : `${label} moved to ${target.label}. Focus stayed here: the platform declined the transfer.`,
            terminal: 'COMMITTED_TARGET'
        });

        return {focusTransferred, itemId, target, terminal: 'COMMITTED_TARGET'}
    }

    /**
     * @summary Advance the cycle to the next candidate (wrap-around). The host routes arrow
     * keys here ONLY while a cycle is active — outside one, this is a guarded no-op.
     */
    cycleNext() {
        let me = this;

        if (!me.activeCycle) return;

        me.activeCycle.index = (me.activeCycle.index + 1) % me.activeCycle.candidates.length;
        me.announceCandidate()
    }

    /**
     * @summary Step the cycle to the previous candidate (wrap-around). Guarded like {@link #cycleNext}.
     */
    cyclePrev() {
        let me = this;

        if (!me.activeCycle) return;

        me.activeCycle.index = (me.activeCycle.index - 1 + me.activeCycle.candidates.length) % me.activeCycle.candidates.length;
        me.announceCandidate()
    }

    /**
     * @summary Begin the target cycle for a transfer (or the return home — the same command
     * aimed at the main workspace): enumerate the legal targets, highlight the first, and
     * announce the cycle grammar. No targets = fail-closed AND announced.
     * @param {Object} data
     * @param {String} data.itemId The focused dock item's durable id.
     * @param {String} [data.itemLabel] Human label for announcements; falls back to the id.
     * @param {String} [data.instructions] Host-owned key-grammar sentence appended to every
     *     candidate announcement — the HOST binds the keys, so the host states them; the
     *     default names the bare-key grammar.
     * @returns {Object|null} `{terminal: 'HOVERING_CLAIM', candidates: Number}` or a REJECTED outcome.
     */
    cycleStart({instructions, itemId, itemLabel}) {
        let me = this;

        const
            label      = itemLabel ?? itemId,
            candidates = me.enumerateTargets({itemId}) || [];

        if (!candidates.length) {
            me.announce({
                command         : 'transfer',
                focusTransferred: false,
                itemId,
                message         : `No transfer targets available. ${label} stays where it is.`,
                terminal        : 'REJECTED'
            });
            return {candidates: 0, itemId, terminal: 'REJECTED'}
        }

        me.activeCycle = {candidates, index: 0, instructions, itemId, label};
        me.announceCandidate();

        return {candidates: candidates.length, itemId, terminal: 'HOVERING_CLAIM'}
    }

    /**
     * @summary Clears the active cycle and destroys the command set.
     * @param {...*} args
     */
    destroy(...args) {
        this.activeCycle = null;
        super.destroy(...args)
    }

    /**
     * @summary Detach a focused dock item to its own OS popup window — the discrete command
     * twin of the pointer tear-out: admission-first, exactly-once commit, focus transfer,
     * every terminal announced.
     * @param {Object} data
     * @param {String} data.itemId The focused dock item's durable id.
     * @param {String} [data.itemLabel] Human label for announcements; falls back to the id.
     * @returns {Promise<{terminal: String, itemId: String, focusTransferred: Boolean, windowName: (String|undefined)}>} `windowName` only on a committed detach.
     */
    async detachItem({itemId, itemLabel}) {
        let me = this;

        const label = itemLabel ?? itemId;

        // admission-first, fail-closed: the host performs the platform work (URL, geometry,
        // Boolean windowOpen) — falsy means blocked/refused, and the command degrades IN PLACE
        const vessel = await me.openVessel({itemId, proxyRect: null, sortZone: null});

        if (!vessel) {
            me.announce({
                command         : 'detach',
                focusTransferred: false,
                itemId,
                message         : `Detach unavailable: the popup window was not admitted. ${label} stays docked.`,
                terminal        : 'REJECTED'
            });
            return {focusTransferred: false, itemId, terminal: 'REJECTED'}
        }

        const operation = {operation: 'detachItem', itemId};
        let   result;

        try {
            result = me.applyOperation(operation)
        } catch (error) {
            // a throwing reducer is a host bug, but it must land on the refusal path — an
            // uncaught throw here would skip the retirement and orphan the vessel
            result = {document: null, errors: [`detachItem threw: ${error?.message || error}`]}
        }

        if (!result || result.errors?.length || !result.document) {
            // retirement carries the ITEM identity, not just the window's: the host's vessel
            // bookkeeping (e.g. connect-race entries) is keyed by itemId, and a retirement
            // that names only the window leaves that entry stale
            me.closeVessel({itemId, ...vessel});
            me.announce({
                command         : 'detach',
                focusTransferred: false,
                itemId,
                message         : `Detach rejected by the workspace. ${label} stays docked.`,
                terminal        : 'REJECTED'
            });
            return {focusTransferred: false, itemId, terminal: 'REJECTED'}
        }

        // the model committed — the vessel owns the item now; sync the view BEFORE the focus
        // hop so the arriving window already renders the committed truth
        me.onDocumentChange(result.document, operation);

        // focus-transfer denial is a TERMINAL, not an exception: Boolean admission, announced
        const focusTransferred = !!(await me.focusVessel(vessel));

        me.announce({
            command: 'detach',
            focusTransferred,
            itemId,
            message: focusTransferred
                ? `${label} detached to its own window. Focus moved with it.`
                : `${label} detached to its own window. Focus stayed here: the platform declined the transfer.`,
            terminal: 'COMMITTED_TARGET'
        });

        return {focusTransferred, itemId, terminal: 'COMMITTED_TARGET', windowName: vessel.windowName}
    }

    /**
     * @summary The active cycle's read-only state — `{itemId, index, count}` or `null`. The
     * host's key-routing gate: route arrows/Enter/Escape to the cycle ONLY while non-null.
     * @returns {Object|null}
     */
    getActiveCycle() {
        let me = this;

        return me.activeCycle && {count: me.activeCycle.candidates.length, index: me.activeCycle.index, itemId: me.activeCycle.itemId}
    }
}

export default Neo.setupClass(KeyboardCommands);
