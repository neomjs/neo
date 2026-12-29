import Base from '../core/Base.mjs';

const textEncoder = new TextEncoder();

/**
 * @summary In-heap, per-session transaction stack — the **active undo authority** for one App-Worker heap.
 *
 * The stateful counterpart to the Neural Link mutation primitives: where each write-class op mutates the live
 * component tree, this records that op's **reverse** so an agent can say *"undo that"* and revert cleanly. It is
 * the heap's active undo state, distinct by design from `Neo.ai.RecorderService` / `nl_action_log` — that ledger
 * stays a **forward-only audit** trail; this is the live reversible stack (in-memory now by the converged design,
 * persistence a later slice — the active-vs-archive split).
 *
 * Like `Neo.ai.WriteGuard`, it is a per-heap authority owned by the in-app `Neo.ai.Client` and is **pure over its
 * inputs** — reverse-capture, the enforcement grant, and the live tree all live in the caller; this class only
 * owns the stack lifecycle, so it is unit-testable via event sequences with no live-heap or socket dependency.
 *
 * **Lifecycle / state machine**: `open → committed → undone`, plus the redo re-entry `undone → committed`
 * ({@link redo}), with `aborted` / `timedOut` as failure / teardown terminals. A reverse-op is captured
 * ({@link record}) only after the forward write is enforcement-granted — the caller (the `InstanceService`
 * write-path, behind `Neo.ai.admitWrite`) guarantees that ordering, so a denied write never reaches {@link record}
 * and leaves no reverse record. Undo + redo are **single-level**: {@link undo} reverts the most-recent committed
 * transaction for the writer; {@link redo} re-applies the most-recently undone one (the undo↔redo cycle), and a new
 * {@link commit} clears the redo branch (a fresh mutation diverges history).
 *
 * **Identity / provenance**: each op stores `originWriter:{agentId, sessionId}` as
 * provenance / authorization evidence **only**; the stack never enforces with it — undo is re-dispatched and
 * re-enforced as the *current* requester by the caller, and the enforcement `subtreePath` is re-derived at undo
 * time on the live tree (the stored `targetSubtreePath` is audit metadata, never the enforcement path).
 *
 * Scope boundary: this is the stack authority + its lifecycle API (`begin`/`record`/`commit`/`undo`/`redo`/
 * `abort`/`timeout`/`sweep`). The `InstanceService` capture-hook + the `undo` / `redo` Neural Link tools are the
 * wiring (not this module); named transaction batching (the Slice-2 remainder), Memory-Core persistence (Slice-3),
 * and any privileged `systemRollback` are named follow-up slices.
 * @class Neo.ai.TransactionService
 * @extends Neo.core.Base
 */
class TransactionService extends Base {
    static config = {
        /**
         * @member {String} className='Neo.ai.TransactionService'
         * @protected
         */
        className: 'Neo.ai.TransactionService',
        /**
         * Max length of an op's user-facing display `label` — a bound on the label/source string.
         * @member {Number} maxLabelChars=200
         */
        maxLabelChars: 200,
        /**
         * Max serialized byte size of each op descriptor (forward, reverse and local endpoint) — a descriptor larger
         * than this is rejected (fail-closed: better to drop reversibility for one giant op than blow the heap budget).
         * @member {Number} maxOpPayloadBytes=65536
         */
        maxOpPayloadBytes: 65536,
        /**
         * Max reverse-ops a single transaction may hold (a bound on a runaway batch; Slice-1 is typically 1).
         * @member {Number} maxOpsPerTransaction=100
         */
        maxOpsPerTransaction: 100,
        /**
         * Max committed transactions retained per session; the oldest is evicted (and no longer undoable) past
         * this depth — a bound on heap growth (the converged density cap).
         * @member {Number} maxStackDepth=50
         */
        maxStackDepth: 50
    }

    /**
     * @member {WeakMap} #endpoints Serialized, local property checks keyed by the retained op.
     * @private
     */
    #endpoints = new WeakMap()
    /**
     * @member {WeakMap} #projections Heap-local projection evidence keyed by the retained op, never archived.
     * @private
     */
    #projections = new WeakMap()
    /**
     * @member {WeakMap} #replaySources Original transaction for a pending replay, even when a batch name is reused.
     * @private
     */
    #replaySources = new WeakMap()
    /**
     * @member {WeakMap} #reservations Pending normalized writes and their capacity slots.
     * @private
     */
    #reservations = new WeakMap()

    /**
     * Per-session undo state, keyed by {@link .stackKey}. Each value is `{open: Object|null, committed: Object[],
     * redo: Object[]}`: at most one `open` transaction at a time, the depth-capped `committed` undo stack (newest
     * last), and the `redo` branch ({@link undo} pushes here, {@link redo} pops, a new {@link commit} clears it).
     * In-memory + same-live-session only (the converged design); a disconnect {@link sweep}s the session away.
     * @member {Map<String,Object>} sessions
     * @protected
     */
    sessions = new Map()

    /**
     * JSON deep-clone of a transaction op's data-only descriptors. The in-heap stack never hands a caller a live
     * reference into its held undo state, and every captured reverse-op is **data-not-code** (a JSON tool-descriptor
     * per the Neural Link capability boundary), so a structural JSON clone is both sufficient *and* the contract
     * guard — a function / class reference smuggled into `forward` / `reverse` would throw here rather than enter the
     * stack.
     * @param {Object} op Captured op descriptor to copy
     * @returns {Object}
     * @protected
     * @static
     */
    static cloneOp(op) {
        return {
            sequenceId       : op.sequenceId,
            originWriter     : {agentId: op.originWriter.agentId, sessionId: op.originWriter.sessionId},
            targetSubtreePath: [...op.targetSubtreePath],
            forward          : JSON.parse(JSON.stringify(op.forward)),
            reverse          : JSON.parse(JSON.stringify(op.reverse)),
            label            : op.label
        }
    }

    /**
     * Deep-copy a transaction (id + status + a clone of every op), for introspection / undo return values.
     * @param {Object} tx Transaction entry to copy
     * @returns {Object}
     * @protected
     * @static
     */
    static cloneTx(tx) {
        let clone = {txId: tx.txId, status: tx.status, ops: tx.ops.map(TransactionService.cloneOp)};

        if (tx.originWriter) {
            clone.originWriter = {
                agentId  : tx.originWriter.agentId,
                sessionId: tx.originWriter.sessionId
            }
        }

        if (Number.isFinite(tx.committedAt)) {
            clone.committedAt = tx.committedAt
        }

        if (tx.metadata) {
            clone.metadata = JSON.parse(JSON.stringify(tx.metadata))
        }

        return clone
    }

    /**
     * The stable string key for a writer's undo stack — the `(agentId, sessionId)` writer pair, so two writers never
     * share a stack. This is the **same writer identity `Neo.ai.WriteGuard` keys locks on** — the Bridge stamps the
     * pair per agent connection (the `agent_message` sidecar) — so the lock + undo lifecycles key identically and a
     * disconnect sweep maps straight from the `agent_disconnected` frame. Fails closed (`null`) when either field is
     * missing: no shared / wildcard stack.
     * @param {Object} [id={}] `{agentId, sessionId}` — the Bridge-stamped writer pair
     * @returns {String|null}
     * @protected
     * @static
     */
    static stackKey({agentId, sessionId} = {}) {
        // Stricter than a truthy check, mirroring `LockRegistry.normalizeLock` — a non-string id fails closed too, so
        // the undo-stack key and the write-lock key reject exactly the same way (fail-closed symmetry across both sides).
        if (typeof agentId !== 'string' || agentId === '' || typeof sessionId !== 'string' || sessionId === '') {
            return null
        }

        return JSON.stringify([agentId, sessionId])
    }

    /**
     * @summary Measures serialized payload size in UTF-8 bytes, not UTF-16 code units.
     * @param {String} value Serialized JSON
     * @returns {Number} The encoded byte length
     * @static
     */
    static utf8Bytes(value) {
        return textEncoder.encode(value).length
    }

    /**
     * @summary Abort the session's open transaction (`open → aborted`) — the failure / teardown path.
     * A no-op when no transaction is open or the `txId` does not match (idempotent). An aborted transaction is
     * dropped, never undoable, and leaves no reverse record.
     * @param {Object} params
     * @param {Object} params.id  `{agentId, sessionId}` — the Bridge-stamped writer pair
     * @param {String} params.txId
     * @returns {{aborted: Boolean}}
     */
    abort({id, txId}) {
        let entry = this.sessions.get(TransactionService.stackKey(id) ?? '');

        if (!entry?.open || entry.open.txId !== txId) {
            return {aborted: false}
        }

        entry.open.status = 'aborted';
        entry.open        = null;
        entry.pending     = entry.pending.filter(reservation => {
            if (!reservation.ownsTx && reservation.txId === txId) {
                reservation.active = false;
                return false
            }
            return true
        });

        return {aborted: true}
    }

    /**
     * @summary Open a new transaction for a writer's session (`status: 'open'`).
     * Slice-1 holds at most one open transaction per session: opening a new one while a prior is still open
     * marks the stale one `aborted` (a write that never committed / a teardown gap) so a leaked open transaction
     * can't accumulate ops forever. Fails closed on an incomplete session identity or missing `txId`.
     * @param {Object} params
     * @param {Object} params.id   `{agentId, sessionId}` — the Bridge-stamped writer pair
     * @param {String} params.txId
     * @param {Object} [params.metadata] Optional data-only transaction metadata, e.g. replay provenance.
     * @returns {{ok: Boolean, reason: (String|null)}}
     */
    begin({id, txId, metadata}) {
        let key = TransactionService.stackKey(id);

        if (!key || typeof txId !== 'string' || txId === '') {
            return {ok: false, reason: 'invalid-session-or-tx'}
        }

        let safeMetadata = null;

        if (metadata !== undefined) {
            try {
                safeMetadata = JSON.parse(JSON.stringify(metadata))
            } catch {
                return {ok: false, reason: 'metadata-not-serializable'}
            }
        }

        let entry = this.sessions.get(key);

        if (!entry) {
            entry = {open: null, committed: [], redo: []};
            Object.defineProperty(entry, 'pending', {value: [], writable: true});
            this.sessions.set(key, entry)
        } else if (!entry.pending) {
            Object.defineProperty(entry, 'pending', {value: [], writable: true})
        }

        if (entry.open) {
            let previousTxId = entry.open.txId;

            entry.open.status = 'aborted'; // a prior open tx never committed — fail-safe abort, don't leak it
            entry.pending = entry.pending.filter(reservation => {
                if (!reservation.ownsTx && reservation.txId === previousTxId) {
                    reservation.active = false;
                    return false
                }
                return true
            })
        }

        entry.open = {txId, status: 'open', ops: [], metadata: safeMetadata};

        return {ok: true, reason: null}
    }

    /**
     * @summary Preflights whether an operation fits this writer's active transaction and payload limits without mutating state.
     * @param {Object} params
     * @param {Object} params.id `{agentId, sessionId}` — the Bridge-stamped writer pair
     * @param {Object} params.op Candidate operation descriptor (including any local `endpoint`)
     * @returns {{ok: Boolean, reason: (String|null)}}
     */
    canRecord({id, op}) {
        let me  = this,
            key = TransactionService.stackKey(id);

        if (!key) {
            return {ok: false, reason: 'invalid-session-or-tx'}
        }

        let entry        = me.sessions.get(key),
            {ok, reason} = me.validateOperation({tx: entry?.open ?? {ops: []}, op});

        return {ok, reason}
    }

    /**
     * @summary Commit the session's open transaction — `open → committed`.
     * The committed transaction joins the undo stack (newest last); if that pushes the stack past
     * {@link maxStackDepth}, the **oldest** committed transaction is evicted (no longer undoable). A commit with no
     * ops is dropped rather than committed (nothing to undo). Fails closed on no-open / `txId` mismatch.
     * @param {Object} params
     * @param {Object} params.id  `{agentId, sessionId}` — the Bridge-stamped writer pair
     * @param {String} params.txId
     * @returns {{ok: Boolean, reason: (String|null)}}
     */
    commit({id, txId}) {
        let entry = this.sessions.get(TransactionService.stackKey(id) ?? '');

        if (!entry?.open || entry.open.txId !== txId) {
            return {ok: false, reason: 'no-open-transaction'}
        }

        let tx = entry.open;

        if (entry.pending.some(reservation => reservation.active && !reservation.ownsTx && reservation.txId === txId)) {
            return {ok: false, reason: 'pending-reservation'}
        }

        entry.open = null;

        if (tx.incomplete || tx.ops.length === 0) {
            tx.status = 'aborted';
            return {ok: false, reason: tx.incomplete ? 'incomplete-property-capture' : 'empty-transaction'}
        }

        tx.status = 'committed';
        tx.originWriter = tx.ops[0]?.originWriter ? {...tx.ops[0].originWriter} : null;
        tx.committedAt  = Date.now();
        entry.committed.push(tx);
        entry.redo.length = 0; // a new committed mutation diverges history — the redo branch is no longer valid

        if (entry.committed.length > this.maxStackDepth) {
            entry.committed.shift() // evict the oldest — past the depth bound it is no longer undoable
        }

        return {ok: true, reason: null}
    }

    /**
     * @summary Finalizes a reserved write after its publication validated, requiring a usable history entry.
     * @param {Object} params
     * @param {Object} params.reservation Reservation returned by {@link #reserve}
     * @returns {{ok: Boolean, reason: (String|null), txId: (String|undefined)}}
     */
    commitReservation({reservation}) {
        let me   = this,
            data = me.#reservations.get(reservation);

        if (!data?.active) {
            return {ok: false, reason: 'stale-reservation'}
        }

        // The session entry must still be the live map entry: a sweep detached it, and committing into a
        // detached stack would report success while no reachable history exists.
        if (me.sessions.get(TransactionService.stackKey(data.id) ?? '') !== data.entry) {
            data.active = false;
            return {ok: false, reason: 'stale-reservation'}
        }

        let {entry} = data,
            open    = entry.open;

        data.active = false;
        entry.pending = entry.pending.filter(item => item !== reservation);

        if (data.ownsTx && open && open.txId !== data.txId) {
            return {ok: false, reason: 'transaction-conflict'}
        }

        if (!data.ownsTx && (!open || open.txId !== data.txId)) {
            return {ok: false, reason: 'no-open-transaction'}
        }

        if (data.ownsTx && !open) {
            let begun = me.begin({id: data.id, txId: data.txId});

            if (!begun.ok) {
                return begun
            }

            open = entry.open
        }

        let result = me.recordOperation({tx: open, op: data.op, reserved: true});

        if (!result.ok) {
            data.ownsTx && me.abort({id: data.id, txId: data.txId});
            return result
        }

        if (data.ownsTx) {
            let committed = me.commit({id: data.id, txId: data.txId});

            if (!committed.ok) {
                me.abort({id: data.id, txId: data.txId});
                return committed
            }
        }

        return {ok: true, reason: null, txId: data.txId}
    }

    /**
     * @summary Checks that the acknowledgement still belongs to the exact transaction this writer can move.
     * @param {Object} data Writer identity, cursor direction and transaction returned by peekReplay
     * @returns {Boolean} Whether the transaction is still at the requested cursor
     * @protected
     */
    isReplayCurrent({action, id, tx}) {
        let entry = this.sessions.get(TransactionService.stackKey(id)),
            top   = (action === 'undo' ? entry?.committed : entry?.redo)?.at(-1);

        return !!top && this.#replaySources.get(tx) === top
    }

    /**
     * @summary The id of the session's currently-open transaction, or `null` — a clone-free open-batch probe.
     * The hot-path counterpart to {@link stackOf}: the capture hook ({@link Neo.ai.client.InstanceService#recordUndo})
     * consults this on **every** mutation to route an op into an agent-opened named batch (`begin_transaction`) vs.
     * auto-wrapping it as its own single-op transaction — and `stackOf` deep-copies the entire stack, the wrong cost
     * for a per-mutation check (within an N-mutation batch the open tx grows, so probing it via `stackOf` is O(N²)).
     * Fail-closed: an incomplete identity / unknown session → `null`.
     * @param {Object} params
     * @param {Object} params.id  `{agentId, sessionId}` — the Bridge-stamped writer pair
     * @returns {String|null}
     */
    openTxId({id}) {
        return this.sessions.get(TransactionService.stackKey(id) ?? '')?.open?.txId ?? null
    }

    /**
     * @summary Copies only the next transaction, including its local property checks. Archived tool arguments and
     * public snapshots stay separate from the values adopted by this heap.
     * @param {Object} data Writer identity and cursor direction
     * @returns {Object|null} Transaction with operations in replay order
     * @protected
     */
    peekReplay({action, id}) {
        let me    = this,
            entry = me.sessions.get(TransactionService.stackKey(id)),
            undo  = action === 'undo',
            tx    = (undo ? entry?.committed : entry?.redo)?.at(-1);

        if (!tx) return null;

        let copy = TransactionService.cloneTx(tx);

        for (const [index, op] of tx.ops.entries()) {
            let endpoint   = me.#endpoints.get(op),
                projection = me.#projections.get(op);

            if (endpoint) Object.defineProperty(copy.ops[index], 'endpoint', {value: JSON.parse(endpoint)});
            if (projection) Object.defineProperty(copy.ops[index], 'projection', {value: projection})
        }

        if (undo) copy.ops.reverse();
        me.#replaySources.set(copy, tx);

        return copy
    }

    /**
     * @summary Rebinds heap-local target tokens across one writer's retained sessions after that writer restores a component.
     *
     * Only the calling writer's `open`, `committed`, and `redo` endpoints matching `fromTarget` are updated; other
     * tokens and other writers remain untouched, and exported transaction snapshots never carry these tokens.
     * @param {Object} params
     * @param {Object} params.id         `{agentId, sessionId}` — the Bridge-stamped writer pair
     * @param {String} params.fromTarget Previous heap-local instance token
     * @param {String} params.toTarget   Replacement heap-local instance token
     * @returns {{rebound: Number}}
     */
    rebindTarget({fromTarget, id, toTarget}) {
        let me      = this,
            key     = TransactionService.stackKey(id),
            entry   = key && me.sessions.get(key),
            rebound = 0;

        if (!entry || typeof fromTarget !== 'string' || !fromTarget || typeof toTarget !== 'string' || !toTarget || fromTarget === toTarget) {
            return {rebound: 0}
        }

        let fields = ['target', 'parentTarget', 'beforeTarget', 'afterTarget', 'rootTarget'],
            txs    = [entry.open, ...entry.committed, ...entry.redo];

        for (let tx of txs) {
            if (!tx) continue;

            for (let op of tx.ops) {
                let raw = me.#endpoints.get(op);

                if (!raw) continue;

                let endpoint = JSON.parse(raw),
                    changed  = false;

                for (let field of fields) {
                    if (endpoint[field] === fromTarget) {
                        endpoint[field] = toTarget;
                        changed         = true
                    }
                }

                if (endpoint.grant?.rootTarget === fromTarget) {
                    endpoint.grant.rootTarget = toTarget;
                    changed                   = true
                }

                if (changed) {
                    me.#endpoints.set(op, JSON.stringify(endpoint));
                    rebound++
                }
            }
        }

        return {rebound}
    }

    /**
     * @summary Record a reverse-op into the session's open transaction — the capture step.
     * The caller invokes this only **after** the forward write is enforcement-granted (so a denied write leaves no
     * reverse record). Fails closed (returns `{ok:false}`, never throws) on: no open transaction; a `txId` mismatch;
     * a malformed op (any of `sequenceId` / `originWriter.{agentId,sessionId}` / `targetSubtreePath` / `forward` /
     * `reverse` / `label` missing or mistyped); a non-serializable `forward` or `reverse` (the data-not-code guard);
     * the per-transaction op cap; an over-long `label`; or an oversized op payload.
     * @param {Object} params
     * @param {Object} params.id  `{agentId, sessionId}` — the Bridge-stamped writer pair
     * @param {String} params.txId
     * @param {Object} params.op  `{sequenceId, originWriter:{agentId,sessionId}, targetSubtreePath:String[], forward, reverse, label}`
     * @param {Object} [params.op.endpoint] Bounded, heap-local property values and target identity for guarded replay
     * @returns {{ok: Boolean, reason: (String|null)}}
     */
    record({id, txId, op}) {
        let me    = this,
            entry = me.sessions.get(TransactionService.stackKey(id) ?? '');

        if (!entry?.open || entry.open.txId !== txId) {
            return {ok: false, reason: 'no-open-transaction'}
        }

        if (!op || typeof op !== 'object') {
            return {ok: false, reason: 'malformed-op'}
        }

        let pendingCount = entry.pending.filter(reservation => reservation.active && !reservation.ownsTx && reservation.txId === txId).length,
            result       = me.recordOperation({tx: entry.open, op, pendingCount});

        // A named batch cannot promise Undo of the whole edit when a property write could not be captured.
        if (!result.ok && Object.hasOwn(op, 'endpoint')) entry.open.incomplete = true;

        return result
    }

    /**
     * @summary Validates and copies one operation, keeping local replay data outside the archived descriptors.
     * @param {Object} params
     * @param {Object} params.tx Open transaction
     * @param {Object} params.op Operation to record
     * @param {Boolean} [params.reserved=false] True when capacity was already reserved
     * @param {Number} [params.pendingCount=0] Other pending operations sharing the transaction slot
     * @returns {Object} Admission result
     * @protected
     */
    recordOperation({tx, op, reserved=false, pendingCount=0}) {
        let me         = this,
            validation = me.validateOperation({tx, op, pendingCount, ignoreCapacity: reserved});

        if (!validation.ok) {
            return validation
        }

        let captured = TransactionService.cloneOp(op);

        if (validation.endpoint !== undefined) me.#endpoints.set(captured, validation.endpoint);
        if (validation.projection) me.#projections.set(captured, validation.projection);
        tx.ops.push(captured);

        return {ok: true, reason: null}
    }

    /**
     * @summary Redo the most-recently undone transaction for the writer — `undone → committed` (single-level).
     * The symmetric counterpart to {@link undo}: pops the writer's redo branch (the transactions {@link undo}
     * retained), restores the transaction to the committed stack (`status: 'committed'`, undoable again), and returns
     * its **forward-ops in capture order** (first mutation re-applied first) for the caller to re-dispatch as validated
     * tool calls — re-enforced as the *current* requester, with the enforcement `subtreePath` re-derived on the live
     * tree (NOT the stored audit path), exactly as undo does for the reverses. Does not itself mutate the tree or the
     * lock table. Returns `forwardOps: null` when there is nothing to redo. The redo branch is invalidated by any new
     * {@link commit} — a fresh mutation diverges history (standard editor semantics).
     * @param {Object} params
     * @param {Object} params.id  `{agentId, sessionId}` — the Bridge-stamped writer pair
     * @returns {{txId: (String|null), forwardOps: (Object[]|null)}}
     */
    redo({id}) {
        let entry = this.sessions.get(TransactionService.stackKey(id) ?? '');

        if (!entry || entry.redo.length === 0) {
            return {txId: null, forwardOps: null}
        }

        let tx = entry.redo.pop();

        tx.status = 'committed';
        entry.committed.push(tx); // restored to the undo stack — undoable again (the undo↔redo cycle)

        return {txId: tx.txId, forwardOps: tx.ops.map(TransactionService.cloneOp)}
    }

    /**
     * @summary Releases an unused reservation and its capacity slot without touching transaction history.
     * @param {Object} params
     * @param {Object} params.reservation Reservation returned by {@link #reserve}
     * @returns {{released: Boolean}}
     */
    releaseReservation({reservation}) {
        let data = this.#reservations.get(reservation);

        if (!data?.active) {
            return {released: false}
        }

        data.active = false;
        data.entry.pending = data.entry.pending.filter(item => item !== reservation);

        return {released: true}
    }

    /**
     * @summary Reserves operation capacity before a normalized write is published.
     * The endpoint can be absent during this preflight; {@link #revalidateReservation} checks the adopted endpoint
     * before publication. Pending reservations count against the same op cap but stay out of public snapshots.
     * @param {Object} params
     * @param {Object} params.id Writer identity
     * @param {String} params.txId Transaction id to use when no named batch is open
     * @param {Object} params.op Operation to reserve
     * @returns {{ok: Boolean, reason: (String|null), reservation: (Object|undefined)}}
     */
    reserve({id, txId, op}) {
        let me  = this,
            key = TransactionService.stackKey(id);

        if (!key || typeof txId !== 'string' || txId === '' || !op || typeof op !== 'object') {
            return {ok: false, reason: 'invalid-session-or-tx'}
        }

        let entry = me.sessions.get(key);

        if (!entry) {
            entry = {open: null, committed: [], redo: []};
            Object.defineProperty(entry, 'pending', {value: [], writable: true});
            me.sessions.set(key, entry)
        } else if (!entry.pending) {
            Object.defineProperty(entry, 'pending', {value: [], writable: true})
        }

        let open         = entry.open,
            ownsTx       = !open,
            activeTxId   = open?.txId ?? txId,
            pendingCount = entry.pending.filter(reservation => reservation.active &&
                reservation.txId === activeTxId && reservation.ownsTx === ownsTx).length,
            validation = me.validateOperation({tx: open ?? {ops: []}, op, pendingCount});

        if (!validation.ok) {
            return validation
        }

        let reservation = {
            active: true,
            entry,
            id    : {agentId: id.agentId, sessionId: id.sessionId},
            op,
            ownsTx,
            txId  : activeTxId
        };

        entry.pending.push(reservation);
        me.#reservations.set(reservation, reservation);

        return {ok: true, reason: null, reservation}
    }

    /**
     * @summary Revalidates the adopted operation while retaining its reserved capacity slot.
     * @param {Object} params
     * @param {Object} params.reservation Reservation returned by {@link #reserve}
     * @param {Object} params.op Normalized operation including its adopted endpoint
     * @returns {{ok: Boolean, reason: (String|null)}}
     */
    revalidateReservation({reservation, op}) {
        let me   = this,
            data = me.#reservations.get(reservation);

        if (!data?.active) {
            return {ok: false, reason: 'stale-reservation'}
        }

        let open = data.entry.open;

        if (!data.ownsTx && (!open || open.txId !== data.txId)) {
            return {ok: false, reason: 'no-open-transaction'}
        }

        let validation = me.validateOperation({tx: data.ownsTx ? {ops: []} : open, op, ignoreCapacity: true});

        if (validation.ok) {
            data.op = op
        }

        return validation
    }

    /**
     * @summary A deep snapshot of a session's undo state (introspection / testing).
     * Every returned transaction + op is a copy, so a caller cannot mutate the live stack through the result.
     * @param {Object} params
     * @param {Object} params.id  `{agentId, sessionId}` — the Bridge-stamped writer pair
     * @returns {{open: (Object|null), committed: Object[]}}
     */
    stackOf({id}) {
        let entry = this.sessions.get(TransactionService.stackKey(id) ?? '');

        if (!entry) {
            return {open: null, committed: [], redo: []}
        }

        return {
            open     : entry.open ? TransactionService.cloneTx(entry.open) : null,
            committed: entry.committed.map(TransactionService.cloneTx),
            redo     : entry.redo.map(TransactionService.cloneTx)
        }
    }

    /**
     * @summary Sweep a writer's entire undo state on disconnect / worker-restart — aborts any open transaction,
     * kills every pending reservation (a detached entry must never commit) and retires the session's stack.
     * The transaction-side counterpart to `WriteGuard.releaseAgent` (the caller runs
     * both on an `agent_disconnected` frame, so the lock + transaction lifecycles cannot diverge silently). Fails
     * closed on an incomplete identity (sweeps nothing — never clears the whole table).
     * @param {Object} params
     * @param {Object} params.id  `{agentId, sessionId}` — the Bridge-stamped writer pair
     * @returns {{swept: Boolean}}
     */
    sweep({id}) {
        let me  = this,
            key = TransactionService.stackKey(id);

        if (!key || !me.sessions.has(key)) {
            return {swept: false}
        }

        let entry = me.sessions.get(key);

        // Pending reservations hold this entry; a sweep must kill them so a detached entry can never commit
        // into unreachable history.
        entry.pending.forEach(reservation => {
            reservation.active = false
        });
        entry.pending.length = 0;

        me.sessions.delete(key);

        return {swept: true}
    }

    /**
     * @summary Time out the session's open transaction (`open → timedOut`) — the lease-expiry path, distinct from a
     * caller-driven `abort`. A no-op when no transaction is open or the `txId` does not match (idempotent). A
     * timed-out transaction is dropped, never undoable, and leaves no reverse record (a partial capture is not a
     * coherent undo unit). The terminal is recorded separately from `aborted` so a lease expiry stays auditable as
     * its own cause rather than masquerading as a deliberate abort.
     * @param {Object} params
     * @param {Object} params.id  `{agentId, sessionId}` — the Bridge-stamped writer pair
     * @param {String} params.txId
     * @returns {{timedOut: Boolean}}
     */
    timeout({id, txId}) {
        let entry = this.sessions.get(TransactionService.stackKey(id) ?? '');

        if (!entry?.open || entry.open.txId !== txId) {
            return {timedOut: false}
        }

        entry.open.status = 'timedOut';
        entry.open        = null;
        entry.pending     = entry.pending.filter(reservation => {
            if (!reservation.ownsTx && reservation.txId === txId) {
                reservation.active = false;
                return false
            }
            return true
        });

        return {timedOut: true}
    }

    /**
     * @summary Undo the most-recent committed transaction for the writer — `committed → undone` (single-level).
     * Marks the transaction `undone` and returns its reverse-ops **in reverse capture order** (last-in mutation
     * undone first), for the caller to re-dispatch as validated tool calls — re-enforced as the *current*
     * requester, with the enforcement `subtreePath` re-derived on the live tree (NOT the stored audit path). Does
     * not itself mutate the tree or the lock table. Returns `reverseOps: null` when there is nothing to undo.
     * @param {Object} params
     * @param {Object} params.id  `{agentId, sessionId}` — the Bridge-stamped writer pair
     * @returns {{txId: (String|null), reverseOps: (Object[]|null)}}
     */
    undo({id}) {
        let entry = this.sessions.get(TransactionService.stackKey(id) ?? '');

        if (!entry || entry.committed.length === 0) {
            return {txId: null, reverseOps: null}
        }

        let tx = entry.committed.pop();

        tx.status = 'undone';
        entry.redo.push(tx); // retain the undone transaction so `redo` can re-apply it (Slice-2)

        return {txId: tx.txId, reverseOps: tx.ops.map(TransactionService.cloneOp).reverse()}
    }

    /**
     * @summary Validates one operation without changing transaction state.
     * @param {Object} params
     * @param {Object} params.tx Open transaction or an empty capacity probe
     * @param {Object} params.op Operation to validate
     * @param {Boolean} [params.ignoreCapacity=false] True when a reservation already owns the slot
     * @param {Number} [params.pendingCount=0] Pending operations sharing the transaction slot
     * @returns {{ok: Boolean, reason: (String|null), endpoint: (String|undefined), projection: (Object|undefined)}}
     * @protected
     */
    validateOperation({tx, op, ignoreCapacity=false, pendingCount=0}) {
        let me = this;

        if (!op || typeof op !== 'object') {
            return {ok: false, reason: 'malformed-op'}
        }

        let {sequenceId, originWriter, targetSubtreePath, forward, reverse, label} = op;

        if (typeof sequenceId !== 'string' || sequenceId === ''                               ||
            !originWriter ||
            typeof originWriter.agentId   !== 'string' || originWriter.agentId   === ''        ||
            typeof originWriter.sessionId !== 'string' || originWriter.sessionId === ''        ||
            !Array.isArray(targetSubtreePath) || targetSubtreePath.length === 0                ||
            !targetSubtreePath.every(segment => typeof segment === 'string' && segment !== '') ||
            forward === undefined || reverse === undefined                                     ||
            typeof label !== 'string' || label === '') {
            return {ok: false, reason: 'malformed-op'}
        }

        if (!ignoreCapacity && tx.ops.length + pendingCount >= me.maxOpsPerTransaction) {
            return {ok: false, reason: 'max-ops-per-transaction'}
        }

        if (label.length > me.maxLabelChars) {
            return {ok: false, reason: 'max-label-length'}
        }

        let limit = me.maxOpPayloadBytes,
            endpoint, forwardJson, reverseJson,
            projection = op.projection ?? op.endpoint?.projection;

        try {
            forwardJson = JSON.stringify(forward);
            reverseJson = JSON.stringify(reverse);

            if (!forwardJson || !reverseJson) return {ok: false, reason: 'op-not-serializable'};
            if (TransactionService.utf8Bytes(forwardJson) > limit || TransactionService.utf8Bytes(reverseJson) > limit) {
                return {ok: false, reason: 'max-op-payload-bytes'}
            }

            if (Object.hasOwn(op, 'endpoint')) {
                let isStructural = op.endpoint?.kind === 'structural',
                    rawEndpoint  = op.endpoint;

                if (rawEndpoint?.projection) {
                    rawEndpoint = {...rawEndpoint};
                    delete rawEndpoint.projection
                }

                endpoint = JSON.stringify(rawEndpoint);

                if (!rawEndpoint || typeof rawEndpoint !== 'object' || !endpoint || (!isStructural && !reverse?.args?.properties)) {
                    return {ok: false, reason: 'op-not-serializable'}
                }

                if (TransactionService.utf8Bytes(endpoint) > limit) {
                    return {ok: false, reason: 'max-op-payload-bytes'}
                }

                if (!Neo.isEqual(rawEndpoint, JSON.parse(endpoint)) ||
                    !Neo.isEqual(forward, JSON.parse(forwardJson)) ||
                    (isStructural && !Neo.isEqual(reverse, JSON.parse(reverseJson)))) {
                    return {ok: false, reason: 'op-not-serializable'}
                }
            }
        } catch {
            return {ok: false, reason: 'op-not-serializable'}
        }

        return {ok: true, reason: null, endpoint, projection}
    }
}

export default Neo.setupClass(TransactionService);
