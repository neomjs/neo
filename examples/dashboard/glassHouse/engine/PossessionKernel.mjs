import AiClient           from '../../../../src/ai/Client.mjs';
import Base               from '../../../../src/core/Base.mjs';
import PossessionScenario from './PossessionScenario.mjs';

/**
 * @summary Multi-writer Neural Link + A2UI 1.0 orchestration kernel for The Glass House.
 *
 * Drives the real shipped `Neo.ai.Client#handleRequest`, `WriteGuard`, and `TransactionService`
 * directly inside the App Worker with zero WebSocket transport and zero mocks. Each rival model
 * persona (`claude`, `gpt`, `gemini`) executes under its own `{agentId, sessionId}` writer identity,
 * producing authentic `WriteGuard` subtree lock contention receipts and atomic per-writer
 * `TransactionService` undo/redo stacks.
 *
 * @class Neo.examples.dashboard.glassHouse.engine.PossessionKernel
 * @extends Neo.core.Base
 */
class PossessionKernel extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.dashboard.glassHouse.engine.PossessionKernel'
         * @protected
         */
        className: 'Neo.examples.dashboard.glassHouse.engine.PossessionKernel',
        /**
         * Neural Link client singleton handling RPC dispatch, `WriteGuard`, and `TransactionService`.
         * @member {Neo.ai.Client} aiClient=AiClient
         */
        aiClient: AiClient,
        /**
         * Surface projector owning live A2UI-projected Neo components and state providers.
         * @member {Neo.examples.dashboard.glassHouse.engine.SurfaceProjector|null} projector=null
         */
        projector: null,
        /**
         * Writer persona table keyed by short name (`claude`, `gpt`, `gemini`).
         * @member {Object} writers=PossessionScenario.WRITERS
         */
        writers: PossessionScenario.WRITERS
    }

    /**
     * Chronological ledger of A2UI projections, Neural Link RPCs, lock refusals, and undo/redo steps.
     * @member {Object[]} eventLog=[]
     */
    eventLog = []

    /**
     * @summary Applies A2UI JSONL/envelopes through the projector and records an auditable event.
     * @param {String} writerKey
     * @param {String|Object|Object[]} input
     * @returns {Object}
     */
    applyA2ui(writerKey, input) {
        let me      = this,
            writer  = me.resolveWriter(writerKey),
            outcome = me.projector.applyJsonl(input),
            entry   = {
                appliedCount: outcome.appliedCount,
                diagnostics : outcome.diagnostics,
                kind        : 'a2ui',
                ok          : outcome.diagnostics.length === 0,
                results     : outcome.results,
                timestamp   : Date.now(),
                writer      : {agentId: writer.agentId, label: writer.label, sessionId: writer.sessionId},
                writerKey
            };

        me.eventLog.push(entry);
        return entry
    }

    /**
     * @summary Releases all writer `WriteGuard` leases and sweeps every configured writer's
     * `TransactionService` undo stack on the borrowed `Neo.ai.Client` singleton.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.releaseAllLocks();

        Object.values(me.writers || {}).forEach(writer => {
            me.aiClient?.transactionService?.sweep?.({
                id: {agentId: writer.agentId, sessionId: writer.sessionId}
            })
        });

        super.destroy(...args)
    }

    /**
     * @summary Executes one real Neural Link JSON-RPC request under `writerKey`'s `{agentId, sessionId}` context.
     *
     * Never swallows unexpected shapes silently; when `WriteGuard` denies an overlapping write, returns
     * `{ok: false, blocked: true, error, heldLocks}` as a genuine contention receipt.
     * @param {Object} data
     * @param {String} data.method
     * @param {Object} [data.params={}]
     * @param {String} data.writerKey
     * @returns {Promise<Object>}
     */
    async executeRpc({method, params={}, writerKey}) {
        let me      = this,
            writer  = me.resolveWriter(writerKey),
            context = {agentId: writer.agentId, sessionId: writer.sessionId};

        try {
            let result = await me.aiClient.handleRequest(method, params, context),
                entry  = {
                    blocked  : false,
                    heldLocks: me.getHeldLocks(),
                    kind     : 'rpc',
                    method,
                    ok       : true,
                    params,
                    result,
                    timestamp: Date.now(),
                    writer   : context,
                    writerKey
                };

            me.eventLog.push(entry);
            return entry
        } catch (error) {
            let message = error?.message || String(error),
                blocked = message.includes('Write denied'),
                entry   = {
                    blocked,
                    error    : message,
                    heldLocks: me.getHeldLocks(),
                    kind     : 'rpc',
                    method,
                    ok       : false,
                    params,
                    result   : null,
                    timestamp: Date.now(),
                    writer   : context,
                    writerKey
                };

            me.eventLog.push(entry);
            return entry
        }
    }

    /**
     * @summary Returns defensive snapshots of currently held `WriteGuard` leases.
     * @returns {Object[]}
     */
    getHeldLocks() {
        return this.aiClient?.writeGuard?.heldLocks?.() || []
    }

    /**
     * @summary Returns defensive snapshots of the `WriteGuard` lifecycle receipt ledger.
     * @returns {Object[]}
     */
    getLeaseReceipts() {
        return this.aiClient?.writeGuard?.leaseReceipts?.() || []
    }

    /**
     * @summary Queries `list_transactions` for `writerKey` through the real Neural Link dispatcher.
     * @param {String} writerKey
     * @returns {Promise<Object>}
     */
    async listTransactions(writerKey) {
        let writer = this.resolveWriter(writerKey);
        return this.aiClient.handleRequest('list_transactions', {}, {
            agentId  : writer.agentId,
            sessionId: writer.sessionId
        })
    }

    /**
     * @summary Replays the last undone transaction for `writerKey` via real `TransactionService` redo.
     * @param {String} writerKey
     * @returns {Promise<Object>}
     */
    async redo(writerKey) {
        return this.executeRpc({method: 'redo', params: {}, writerKey})
    }

    /**
     * @summary Releases all `WriteGuard` leases held by any writer configured on this kernel.
     * @returns {Number} Total released leases
     */
    releaseAllLocks() {
        let me       = this,
            released = 0;

        Object.keys(me.writers).forEach(key => {
            released += me.releaseWriterLocks(key).released
        });

        return released
    }

    /**
     * @summary Releases all `WriteGuard` leases held by one writer identity.
     * @param {String} writerKey
     * @returns {{released: Number}}
     */
    releaseWriterLocks(writerKey) {
        let me     = this,
            writer = me.resolveWriter(writerKey),
            result = me.aiClient?.writeGuard?.releaseAgent({
                agentId  : writer.agentId,
                sessionId: writer.sessionId
            }) || {released: 0};

        me.eventLog.push({
            heldLocks: me.getHeldLocks(),
            kind     : 'release-lock',
            ok       : true,
            released : result.released,
            timestamp: Date.now(),
            writer   : {agentId: writer.agentId, sessionId: writer.sessionId},
            writerKey
        });

        return result
    }

    /**
     * @summary Resolves a writer key into its `{agentId, sessionId, label}` record.
     * @param {String} writerKey
     * @returns {Object}
     * @protected
     */
    resolveWriter(writerKey) {
        let writer = this.writers?.[writerKey];

        if (!writer) {
            throw new Error(`PossessionKernel: unknown writer '${writerKey}'`)
        }

        return writer
    }

    /**
     * @summary Executes an ordered list of possession scenario steps sequentially.
     * @param {Object[]} steps
     * @returns {Promise<Object[]>}
     */
    async runScenario(steps) {
        let me      = this,
            results = [];

        for (let step of steps) {
            results.push(await me.runStep(step))
        }

        return results
    }

    /**
     * @summary Executes one scenario step (`a2ui`, `neural-link`, `collision`, or `release-lock`).
     * @param {Object} step
     * @returns {Promise<Object>}
     */
    async runStep(step) {
        let me = this;

        switch (step.kind) {
            case 'a2ui':
                return {
                    outcome: me.applyA2ui(step.writerKey, step.envelopes ?? step.jsonl),
                    stepId : step.id,
                    summary: step.summary
                };

            case 'neural-link':
                return {
                    outcome: await me.runTransaction({
                        name        : step.txName || step.id,
                        ops         : step.ops || [],
                        releaseAfter: step.releaseAfter === true,
                        writerKey   : step.writerKey
                    }),
                    stepId : step.id,
                    summary: step.summary
                };

            case 'collision':
                return {
                    outcome: await me.executeRpc({
                        method   : step.method,
                        params   : step.params || {},
                        writerKey: step.writerKey
                    }),
                    stepId : step.id,
                    summary: step.summary
                };

            case 'release-lock':
                return {
                    outcome: me.releaseWriterLocks(step.writerKey),
                    stepId : step.id,
                    summary: step.summary
                };

            default:
                throw new Error(`PossessionKernel: unsupported step kind '${step.kind}'`)
        }
    }

    /**
     * @summary Runs a named multi-op Neural Link transaction (`begin_transaction` -> ops -> `commit_transaction`).
     *
     * Aborts the open transaction if any op fails; optionally retains the `WriteGuard` lease when
     * `releaseAfter` is `false` so downstream writers observe genuine subtree lock contention.
     * @param {Object}   data
     * @param {String}   data.name
     * @param {Object[]} [data.ops=[]]
     * @param {Boolean}  [data.releaseAfter=false]
     * @param {String}   data.writerKey
     * @returns {Promise<Object>}
     */
    async runTransaction({name, ops=[], releaseAfter=false, writerKey}) {
        let me         = this,
            beginEntry = await me.executeRpc({method: 'begin_transaction', params: {name}, writerKey}),
            opEntries  = [],
            failed     = false,
            commitEntry;

        if (!beginEntry.ok || beginEntry.result?.opened !== true) {
            return {
                committed: false,
                error    : beginEntry.error || beginEntry.result?.reason || 'begin-refused',
                name,
                opEntries,
                reason   : beginEntry.result?.reason || null,
                writerKey
            }
        }

        for (let op of ops) {
            let entry = await me.executeRpc({method: op.method, params: op.params || {}, writerKey});
            opEntries.push(entry);

            if (!entry.ok) {
                failed = true;
                break
            }
        }

        if (failed) {
            await me.executeRpc({method: 'abort_transaction', params: {}, writerKey});
            releaseAfter && me.releaseWriterLocks(writerKey);
            return {committed: false, name, opEntries, writerKey}
        }

        commitEntry = await me.executeRpc({method: 'commit_transaction', params: {}, writerKey});
        releaseAfter && me.releaseWriterLocks(writerKey);

        return {
            commit   : commitEntry.result,
            committed: commitEntry.ok && commitEntry.result?.committed !== false,
            name,
            opEntries,
            writerKey
        }
    }

    /**
     * @summary Undoes the latest committed transaction for `writerKey` via real `TransactionService` undo.
     * @param {String} writerKey
     * @returns {Promise<Object>}
     */
    async undo(writerKey) {
        return this.executeRpc({method: 'undo', params: {}, writerKey})
    }
}

export default Neo.setupClass(PossessionKernel);
