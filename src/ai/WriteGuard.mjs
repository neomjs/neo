import Base                from '../core/Base.mjs';
import {deriveSubtreePath} from './deriveSubtreePath.mjs';
import LockRegistry        from './LockRegistry.mjs';

/**
 * @summary The in-heap authoritative layer that holds the live topological-lock state for one App-Worker
 * heap and enforces it on write-class Neural Link operations.
 *
 * A granted write remains held until an explicit fenced release, disconnect sweep, or idle lease expiry.
 * Every held entry carries a monotonic token, acquisition/touch timestamps, and an in-flight count. Lazy
 * request/inspection sweeps reclaim only idle expired generations; an admitted synchronous or async
 * operation increments `inFlight`, so it can never expire while application code is executing. Tokens fence
 * touch/end/release calls: an old operation cannot mutate or remove a successor generation after expiry.
 *
 * The clock is injected through {@link nowFn}; no timer belongs to this heap authority. Lifecycle receipts
 * are bounded and independently inspectable, while every outward lock/acquisition/receipt remains a deep
 * defensive copy. The exact `(agentId, sessionId)` writer key and held-until-release regime remain the
 * source-of-authority contract.
 * @class Neo.ai.WriteGuard
 * @extends Neo.core.Base
 */
class WriteGuard extends Base {
    static config = {
        /**
         * @member {String} className='Neo.ai.WriteGuard'
         * @protected
         */
        className: 'Neo.ai.WriteGuard'
    }

    /**
     * Idle lease duration. In-flight work is never eligible regardless of elapsed time.
     * @member {Number} leaseTtlMs=300000
     */
    leaseTtlMs = 300_000

    /**
     * Injected deterministic clock.
     * @member {Function} nowFn
     */
    nowFn = () => Date.now()

    /**
     * Maximum independently inspectable lifecycle receipts retained in heap memory.
     * @member {Number} receiptLimit=100
     */
    receiptLimit = 100

    /**
     * The live held-lease table for this heap.
     * @member {Object[]} locks=[]
     * @protected
     */
    locks = []

    /**
     * Bounded lifecycle receipt ledger.
     * @member {Object[]} receiptLog=[]
     * @protected
     */
    receiptLog = []

    /**
     * Monotonic fenced-token source for this heap generation.
     * @member {Number} tokenSequence=0
     * @protected
     */
    tokenSequence = 0

    /**
     * Monotonic per-operation receipt id source. Each {@link #beginWrite} mints one id, stamps it on the
     * caller's acquisition copy and records it on the lease, so {@link #endWrite} can no-op on a duplicate
     * end instead of decrementing the shared lease's inFlight count twice.
     * @member {Number} operationSequence=0
     * @protected
     */
    operationSequence = 0

    /**
     * Per-instance identity minted at construction. The token and operation-id sequences are per instance,
     * so two guards holding the same writer and component mint colliding receipts; the identity stamped on
     * every receipt lets {@link #findCurrent} fence a receipt another guard instance minted.
     * @member {String} guardId
     * @protected
     */
    guardId = Neo.getId('write-guard')

    /**
     * @summary Defensively copies an acquisition receipt for an operation owner.
     * @param {Object}  data
     * @param {Boolean} data.created   Whether this acquisition created a new lease generation
     * @param {Object}  data.lease     The held lease to copy
     * @param {Boolean} data.reentrant Whether this acquisition re-entered an existing lease
     * @returns {Object}
     * @protected
     * @static
     */
    static copyAcquisition({created, lease, reentrant}) {
        return {
            ...WriteGuard.copyLease(lease),
            created,
            reentrant
        }
    }

    /**
     * @summary Defensively copies one held lease, including its nested subtree path.
     * @param {Object} lease Held lease entry to copy
     * @returns {Object}
     * @protected
     * @static
     */
    static copyLease(lease) {
        let copy = {
            agentId    : lease.agentId,
            sessionId  : lease.sessionId,
            subtreePath: [...lease.subtreePath]
        };

        ['token', 'acquiredAt', 'lastTouchAt', 'inFlight'].forEach(field => {
            if (Object.hasOwn(lease, field)) {
                copy[field] = lease[field]
            }
        });

        return copy
    }

    /**
     * @summary Defensively copies an observable lease lifecycle receipt.
     * @param {Object} receipt Lifecycle receipt to copy
     * @returns {Object}
     * @protected
     * @static
     */
    static copyReceipt(receipt) {
        return {...receipt, subtreePath: [...receipt.subtreePath]}
    }

    /**
     * @summary Begin an admitted operation under its fenced acquisition and protect it from expiry.
     * Mints a per-operation receipt id, stamps it on the caller's acquisition copy and records it on the
     * lease: {@link #endWrite} finalizes exactly the operation the receipt names, so a duplicate end
     * no-ops instead of decrementing the shared lease twice. The receipt already carries this guard's
     * identity from {@link #requestWrite}; it is re-asserted here so the operation boundary always
     * stamps the receiving guard.
     * @param {Object} acquisition Receipt returned by {@link requestWrite}.
     * @returns {{began: Boolean}}
     */
    beginWrite(acquisition) {
        let   me      = this,
              current = me.findCurrent(acquisition),
              now     = me.readNow();

        if (!current || now === null) {
            return {began: false}
        }

        let operationId = ++me.operationSequence;
        acquisition.operationId = operationId;
        acquisition.guardId     = me.guardId;

        me.replaceCurrent(current, {
            ...current,
            lastTouchAt   : now,
            inFlight      : current.inFlight + 1,
            openOperations: [...(current.openOperations ?? []), operationId]
        });

        return {began: true}
    }

    /**
     * @summary End an admitted operation and apply acquisition-aware failure semantics.
     *
     * Successful operations retain the hold. Failed operations release only a lock newly created by this
     * acquisition when the caller proves `pre-mutation` or `rollback-complete`, no other operation remains
     * in flight, and the generation was never shared by re-entry. Re-entrant and unknown partial-mutation
     * failures retain the hold, emit a receipt, and become idle-TTL reclaimable. A stale token is a no-op
     * and cannot affect a successor generation. Receipt identity: an acquisition finalizes at most once —
     * a duplicate end, or a receipt whose operation id the lease no longer holds, no-ops instead of
     * decrementing the shared inFlight count a second time. A receipt another guard instance minted no-ops
     * too: {@link #findCurrent} fences on the issuing guard before any lease lookup.
     * @param {Object} acquisition Receipt returned by {@link requestWrite}.
     * @param {Object} [options={}]
     * @param {Boolean} [options.failed=false]
     * @param {'pre-mutation'|'rollback-complete'|'unknown'} [options.mutationDisposition='unknown']
     * @param {Error|String} [options.error]
     * @returns {{ended: Boolean, released: Boolean, retained: Boolean}}
     */
    endWrite(acquisition, {failed=false, mutationDisposition='unknown', error} = {}) {
        let me      = this,
            current = me.findCurrent(acquisition);

        if (!current || current.inFlight < 1 || !current.openOperations?.includes(acquisition?.operationId)) {
            return {ended: false, released: false, retained: false}
        }

        let
            observedAt = me.readNow() ?? current.lastTouchAt,
            updated    = {
                ...current,
                lastTouchAt   : observedAt,
                inFlight      : current.inFlight - 1,
                openOperations: current.openOperations.filter(id => id !== acquisition.operationId)
            },
            safeToRelease = failed && acquisition.created === true && updated.inFlight === 0 &&
                current.shared !== true &&
                (mutationDisposition === 'pre-mutation' || mutationDisposition === 'rollback-complete');

        me.replaceCurrent(current, updated);

        if (!failed) {
            return {ended: true, released: false, retained: true}
        }

        let errorMessage = error instanceof Error ? error.message : typeof error === 'string' ? error : null;

        if (safeToRelease) {
            me.locks = me.locks.filter(held => held !== updated);
            me.recordReceipt('error-release', updated, observedAt, {mutationDisposition, error: errorMessage});

            return {ended: true, released: true, retained: false}
        }

        me.recordReceipt('error-retained', updated, observedAt, {mutationDisposition, error: errorMessage});

        return {ended: true, released: false, retained: true}
    }

    /**
     * @summary Resolve a live lease only when writer, component, fenced token and issuing guard all match.
     *
     * The path is no part of that: the component can have moved since the acquisition. The guard identity
     * fences first: token and operation-id sequences are per instance, so a receipt minted by another guard
     * instance can collide on both — a foreign or unstamped receipt resolves to no lease and every caller
     * (begin/touch/end/release) no-ops instead of acting on this guard's lease.
     * @param {Object} acquisition
     * @returns {Object|null}
     * @protected
     */
    findCurrent(acquisition) {
        if (acquisition?.guardId !== this.guardId) {
            return null
        }

        let norm = LockRegistry.normalizeLock(acquisition);

        if (!norm || !Number.isInteger(acquisition?.token) || acquisition.token < 1) {
            return null
        }

        return this.locks.find(held =>
            held.token === acquisition.token &&
            held.subtreePath.at(-1) === norm.subtreePath.at(-1) &&
            LockRegistry.sameWriter(held, norm)
        ) || null
    }

    /**
     * @summary Brings the path of every held lease up to date: a pane in another window or dock zone has other parents.
     * @param {Function} parentOf
     * @protected
     */
    followComponents(parentOf) {
        this.locks = this.locks.map(held => ({
            ...held,
            subtreePath: deriveSubtreePath(held.subtreePath.at(-1), parentOf) ?? held.subtreePath
        }))
    }

    /**
     * @summary Whether the configured idle TTL can safely drive expiry.
     * @returns {Boolean}
     * @protected
     */
    hasValidTtl() {
        return Number.isFinite(this.leaseTtlMs) && this.leaseTtlMs > 0
    }

    /**
     * @summary Deep snapshot of currently-held leases after an inspection-time lazy sweep.
     * @returns {Object[]}
     */
    heldLocks() {
        let me  = this,
            now = me.readNow();

        if (now !== null && me.hasValidTtl()) {
            me.sweepExpired(now)
        }

        return me.locks.map(WriteGuard.copyLease)
    }

    /**
     * @summary Deep snapshot of the bounded independently inspectable lifecycle receipt ledger.
     * @returns {Object[]}
     */
    leaseReceipts() {
        let me  = this,
            now = me.readNow();

        if (now !== null && me.hasValidTtl()) {
            me.sweepExpired(now)
        }

        return me.receiptLog.map(WriteGuard.copyReceipt)
    }

    /**
     * @summary Read the injected clock without allowing a broken clock to mutate lease state.
     * @returns {Number|null}
     * @protected
     */
    readNow() {
        try {
            let now = this.nowFn();
            return Number.isFinite(now) ? now : null
        } catch {
            return null
        }
    }

    /**
     * @summary Append a bounded lifecycle receipt without letting observability change a lock decision.
     * @param {String} reason
     * @param {Object} lease
     * @param {Number} observedAt
     * @param {Object} [details={}]
     * @returns {Object} Defensive receipt copy.
     * @protected
     */
    recordReceipt(reason, lease, observedAt, details = {}) {
        let me      = this,
            receipt = {
                ...WriteGuard.copyLease(lease),
                reason,
                observedAt,
                ...details
            };

        try {
            let limit = Number.isInteger(me.receiptLimit) && me.receiptLimit > 0 ? me.receiptLimit : 100;
            me.receiptLog = [...me.receiptLog, receipt].slice(-limit)
        } catch {
            // Observability failure must never alter the lock decision.
        }

        return WriteGuard.copyReceipt(receipt)
    }

    /**
     * @summary Release every lock a writer holds — the immediate disconnect / worker-restart authority.
     * @param {Object} selector
     * @param {String} [selector.agentId]
     * @param {String} [selector.sessionId]
     * @returns {{released: Number}}
     */
    releaseAgent(selector) {
        let me                    = this,
            before                = me.locks,
            {lockTable, released} = LockRegistry.releaseAll(before, selector),
            observedAt            = me.readNow();

        me.locks = lockTable;

        if (released > 0) {
            before.filter(held => !lockTable.includes(held)).forEach(held => {
                me.recordReceipt('disconnect-release', held, observedAt ?? held.lastTouchAt)
            })
        }

        return {released}
    }

    /**
     * @summary Release one idle held generation with the exact acquisition token.
     *
     * Descriptor-only or stale-token calls are rejected; an in-flight operation is never explicitly
     * released through this path. Disconnect release remains separately authoritative.
     * @param {Object} acquisition Receipt returned by {@link requestWrite}.
     * @returns {{released: Boolean, reason: String|null}}
     */
    releaseWrite(acquisition) {
        let me      = this,
            current = me.findCurrent(acquisition);

        if (!current) {
            return {released: false, reason: 'stale-token'}
        }
        if (current.inFlight > 0) {
            return {released: false, reason: 'in-flight'}
        }

        let observedAt = me.readNow() ?? current.lastTouchAt;

        me.locks = me.locks.filter(held => held !== current);
        me.recordReceipt('explicit-release', current, observedAt);

        return {released: true, reason: null}
    }

    /**
     * @summary Replace one live lease by object identity.
     * @param {Object} current
     * @param {Object} replacement
     * @protected
     */
    replaceCurrent(current, replacement) {
        this.locks = this.locks.map(held => held === current ? replacement : held)
    }

    /**
     * @summary Acquire-and-hold a write lease, returning creation/re-entry provenance and its fenced token.
     *
     * A lazy sweep runs first. Same-writer exact re-entry refreshes `lastTouchAt` and returns the existing
     * token; a newly-created hold receives a new token. Invalid clock/TTL configuration denies without
     * mutating existing state. `reclaimed` contains the independently inspectable expiry receipts observed
     * by this request.
     *
     * A lease belongs to its component, wherever that one goes: with `parentOf` the held paths are brought up to
     * date first, so they are compared on the same tree as the requested one.
     * @param {Object} lock
     * @param {Function} [parentOf] The parent id lookup which `lock.subtreePath` was derived with.
     * @returns {{granted: Boolean, conflict: Object|null, errors: String[], created: Boolean, reentrant: Boolean, token: Number|null, acquisition: Object|null, reclaimed: Object[]}}
     */
    requestWrite(lock, parentOf) {
        let me  = this,
            now = me.readNow();

        if (now === null || !me.hasValidTtl()) {
            return {
                granted    : false,
                conflict   : null,
                errors     : [now === null ? 'invalid-write-lease-clock' : 'invalid-write-lease-ttl'],
                created    : false,
                reentrant  : false,
                token      : null,
                acquisition: null,
                reclaimed  : []
            }
        }

        let reclaimed = me.sweepExpired(now);

        parentOf && me.followComponents(parentOf);

        let {lockTable, granted, conflict, errors, created, reentrant, acquiredLock} =
            LockRegistry.acquire(me.locks, lock);

        if (!granted) {
            return {
                granted,
                conflict   : conflict ? WriteGuard.copyLease(conflict) : null,
                errors,
                created,
                reentrant,
                token      : null,
                acquisition: null,
                reclaimed
            }
        }

        let lease = created
            ? {
                ...acquiredLock,
                token      : ++me.tokenSequence,
                acquiredAt : now,
                lastTouchAt: now,
                inFlight   : 0,
                // Once another operation re-enters this generation, the creator no longer has exclusive
                // authority to auto-release it on failure. TTL/disconnect remain the safe cleanup paths.
                shared     : false
            }
            : {...acquiredLock, lastTouchAt: now, shared: true};

        me.locks = lockTable.map(held => held === acquiredLock ? lease : held);

        return {
            granted,
            conflict   : null,
            errors,
            created,
            reentrant,
            token      : lease.token,
            acquisition: {...WriteGuard.copyAcquisition({created, lease, reentrant}), guardId: me.guardId},
            reclaimed
        }
    }

    /**
     * @summary Reclaim only idle expired generations and emit one receipt per reclaimed lease.
     * @param {Number} now
     * @returns {Object[]} Defensive expiry receipt copies.
     * @protected
     */
    sweepExpired(now) {
        let me        = this,
            kept      = [],
            reclaimed = [];

        me.locks.forEach(held => {
            let expired = held.inFlight === 0 && Number.isFinite(held.lastTouchAt) &&
                now - held.lastTouchAt >= me.leaseTtlMs;

            if (expired) {
                reclaimed.push(me.recordReceipt('expired', held, now))
            } else {
                kept.push(held)
            }
        });

        me.locks = kept;

        return reclaimed
    }

    /**
     * @summary Refresh the current generation only when the fenced token still matches.
     * @param {Object} acquisition Receipt returned by {@link requestWrite}.
     * @returns {{touched: Boolean}}
     */
    touchWrite(acquisition) {
        let   me      = this,
              current = me.findCurrent(acquisition),
              now     = me.readNow();

        if (!current || now === null) {
            return {touched: false}
        }

        me.replaceCurrent(current, {...current, lastTouchAt: now});

        return {touched: true}
    }
}

export default Neo.setupClass(WriteGuard);
