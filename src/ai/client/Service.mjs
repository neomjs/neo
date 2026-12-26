import Base         from '../../core/Base.mjs';
import {admitWrite} from '../admitWrite.mjs';

/**
 * @summary Base class for Neural Link Client Services.
 * @class Neo.ai.client.Service
 * @extends Neo.core.Base
 */
class Service extends Base {
    /**
     * JSON-RPC method prefixes answered by this service class.
     * @member {String[]} methodPrefixes=[]
     * @protected
     * @static
     */
    static methodPrefixes = []

    static config = {
        /**
         * @member {String} className='Neo.ai.client.Service'
         * @protected
         */
        className: 'Neo.ai.client.Service',
        /**
         * @member {Neo.ai.Client|null} client=null
         * @protected
         */
        client: null
    }

    /**
     * @summary Registers the JSON-RPC method prefixes one service instance answers onto a Client prefix map.
     * Keeping the mapping executable on the service class gives the Client one registration path and unit
     * tests a side-effect-free route witness without importing the Client singleton.
     * @param {Object}                serviceMap Mutable Client prefix map.
     * @param {Neo.ai.client.Service} service    Owning service instance.
     * @returns {Object} The same map after registration.
     * @static
     */
    static registerMethods(serviceMap, service) {
        this.methodPrefixes.forEach(prefix => {
            serviceMap[prefix] = service
        });

        return serviceMap
    }

    /**
     * Monotonic per-instance counter minting unique undo transaction / sequence ids for captured reverse-ops.
     * @member {Number} undoSequence=0
     * @protected
     */
    undoSequence = 0

    /**
     * @summary Refuses a mixed batch before dispatch can perform its first foreign-domain effect.
     * @param {String} method
     * @param {Object} params
     * @param {Object|null} context
     */
    assertTransactionDomain(method, params, context) {
        let batch = Neo.manager?.Transaction?.findBatch(this.transactionOwner(context));
        if (!batch || /^(get|find|inspect|list|query|check|diff)_/.test(method)) return;
        if (method === 'execute_dock_operation') return;
        if (['commit_transaction', 'abort_transaction'].includes(method) && params?.groupId === batch.groupId) return;
        throw new Error('mixed-dock-non-dock-batch')
    }

    /**
     * @summary Acquires an existing scoped write lease before a client service mutates a component subtree.
     * Starts in-flight protection for the returned lease. Unattributed legacy requests return `null`.
     * @param {Object|null} context The Bridge-stamped `{agentId, sessionId}` writer pair, or null/undefined (legacy).
     * @param {String} id The target component id whose subtree the write locks.
     * @returns {Object|null} Fenced acquisition receipt for an enforced write, otherwise `null`.
     * @protected
     */
    assertWritable(context, id) {
        let {admitted, reason, conflict, acquisition} = admitWrite({
            context,
            componentId: id,
            parentOf   : cid => Neo.getComponent(cid)?.parentId,
            writeGuard : this.client?.writeGuard
        });

        if (!admitted) {
            let heldBy = conflict ? ` (held by ${conflict.agentId} / ${conflict.sessionId})` : '';
            throw new Error(`Write denied for ${id}: ${reason}${heldBy}`)
        }

        if (acquisition) {
            let   writeGuard = this.client?.writeGuard,
                  {began}    = writeGuard?.beginWrite(acquisition) || {began: false};

            if (!began) {
                if (acquisition.created) {
                    writeGuard?.releaseWrite(acquisition)
                }
                throw new Error(`Write denied for ${id}: stale-acquisition`)
            }
        }

        return acquisition
    }

    /**
     * @summary End a failed write with phase-aware release/retain semantics and an observable receipt.
     * @param {Object|null} acquisition Fenced receipt returned by {@link assertWritable}.
     * @param {Error|String} error The operation failure.
     * @param {'pre-mutation'|'rollback-complete'|'unknown'} mutationDisposition Proven mutation phase.
     * @protected
     */
    failWritable(acquisition, error, mutationDisposition) {
        if (acquisition) {
            this.client?.writeGuard?.endWrite(acquisition, {failed: true, mutationDisposition, error})
        }
    }

    /**
     * @summary End a successful write operation while retaining its held lease.
     * @param {Object|null} acquisition Fenced receipt returned by {@link assertWritable}.
     * @protected
     */
    finishWritable(acquisition) {
        if (acquisition) {
            this.client?.writeGuard?.endWrite(acquisition)
        }
    }

    /**
     * Captures a reverse-op onto this heap's undo stack ({@link Neo.ai.Client#transactionService}), keyed on the
     * writer's `(agentId, sessionId)`. Two routes, decided by whether the writer has an **agent-opened named batch**
     * in progress (the `begin_transaction` tool):
     * - **named batch open** → `record` the op INTO it; no per-op commit (the batch accumulates, so the agent's
     *   `commit_transaction` closes it and multiple mutations undo as one unit). The auto-wrap below MUST be
     *   skipped here — its `begin` would abort the open batch ({@link Neo.ai.TransactionService#begin} drops a prior
     *   open tx).
     * - **no open batch** → auto-wrap the op as its own single-op committed transaction (`begin` → `record` →
     *   `commit`), the default per-mutation capture.
     * Best-effort: a `null` op (incl. an undo replay, suppressed at the call site), an absent stack authority, or a
     * stack rejection (a malformed / unserializable reverse) is dropped cleanly (`abort` on the auto-wrap path),
     * never thrown — capturing an undo must never break the forward write it shadows.
     * @param {Object|null} context
     * @param {Object|null} op
     * @protected
     */
    recordUndo(context, op) {
        let transactionService = this.client?.transactionService;

        if (!op || !transactionService) {
            return
        }

        let
            stackId  = {agentId: context.agentId, sessionId: context.sessionId},
            openTxId = transactionService.openTxId({id: stackId});

        if (openTxId) {
            // An agent-opened named batch is in progress — accumulate this op into it (no per-op commit). A record
            // rejection drops the op cleanly (the batch stays open + intact).
            transactionService.record({id: stackId, txId: openTxId, op});
            return
        }

        // No open batch → auto-wrap this single mutation as its own committed transaction.
        let txId = `tx:${op.sequenceId}`;

        transactionService.begin({id: stackId, txId});

        if (transactionService.record({id: stackId, txId, op}).ok) {
            transactionService.commit({id: stackId, txId})
        } else {
            transactionService.abort({id: stackId, txId})
        }
    }

    /**
     * @summary Serializes a property value for the wire. Plain objects and arrays serialize in
     * full; a Neo INSTANCE collapses to its `toJSON()` identity snapshot — which is a truncation
     * of the instance's object graph, so the snapshot carries a `__truncated` marker making the
     * collapse machine-distinguishable from a genuinely small value. Without the marker, a deep
     * structure read (a `vnode` tree, a hosted store) looks like confident evidence of a tiny
     * object — a silent false negative in exactly the whitebox-debugging situations this wire
     * exists for. Structure-shaped reads belong to the tree tools (`query_vdom`,
     * `get_component_tree`, `inspect_component_render_tree`).
     * @param {*} value
     * @returns {*}
     */
    safeSerialize(value) {
        let type = Neo.typeOf(value);

        if (type === 'NeoInstance') {
            return {...value.toJSON(), __truncated: 'neo-instance-snapshot'}
        }

        if (type === 'Object') {
            let result = {};
            Object.entries(value).forEach(([k, v]) => {
                result[k] = this.safeSerialize(v)
            });
            return result
        }

        if (type === 'Array') {
            return value.map(v => this.safeSerialize(v))
        }

        return value
    }

    /**
     * @summary Encodes the attributed caller for pending batches, never for a history cursor.
     * @param {Object|null} context
     * @returns {String|null}
     */
    transactionOwner(context) {
        return typeof context?.agentId === 'string' && context.agentId &&
            typeof context?.sessionId === 'string' && context.sessionId
            ? JSON.stringify([context.agentId, context.sessionId]) : null
    }
}

export default Neo.setupClass(Service);
