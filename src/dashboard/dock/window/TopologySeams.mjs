import Base from '../../../core/Base.mjs';

/**
 * @summary The holder seam pair a multi-window perspective restore reaches an app through.
 *
 * `Neo.ai.client.DockService` routes a topology record through
 * {@link Neo.dashboard.dock.model.TopologyReconciler} and then commits every resulting document
 * through the holder — but only when the holder answers BOTH `getDockTopologyWorkspaces()` and
 * `commitDockTopologyWorkspaces()`. It resolves that holder as the component carrying the dock
 * document, so the seams have to be instance methods on the workspace itself; the service refuses
 * a topology record outright when either is absent, which is why an unimplemented pair reports
 * nothing and simply never restores.
 *
 * They live in a mixin rather than in `dashboard/dock/Workspace.mjs` because that file is under a
 * standing directive to stop growing, and this is a whole responsibility rather than a method.
 *
 * **Workspace keys are identity.** The seam projects the set as `{workspaceKey: document}` and the
 * commit consumes the same shape. Registration order is deliberately unobservable to persistence.
 *
 * **A workspace with no set has no topology key.** It answers an empty record rather than inventing
 * identity from a component id or runtime window id; the topology producer then fails closed.
 * @class Neo.dashboard.dock.window.TopologySeams
 * @extends Neo.core.Base
 */
class TopologySeams extends Base {
    static config = {
        /**
         * @member {String} className='Neo.dashboard.dock.window.TopologySeams'
         * @protected
         */
        className: 'Neo.dashboard.dock.window.TopologySeams'
    }

    /**
     * @summary The atomic multi-document write: every keyed workspace adopts, or none does.
     *
     * A refusal returns its reason rather than throwing because the caller reads a structured
     * result: `restoreTopologyPerspective` branches on `commit?.errors?.length` and does not wrap
     * this call, so a throw would escape the refusal shape entirely and surface as an RPC crash
     * instead of a declared refusal — the same distinction `executeDockOperation` draws for the
     * single-document path.
     * @param {Object<String,Object>} workspaces Documents keyed by registered workspace identity.
     * @param {Object} [context={}] Restore descriptor and current-writer provenance.
     * @returns {Promise<Object>} `{errors, transactionId}` — projection failures use effect receipts.
     */
    async commitDockTopologyWorkspaces(workspaces, context={}) {
        let me  = this,
            set = me.workspaceSet,
            keys, result;

        if (
            !workspaces || typeof workspaces !== 'object' || Array.isArray(workspaces) ||
            !Object.keys(workspaces).length || Object.values(workspaces).some(document => !document)
        ) {
            return {errors: ['a topology commit needs one committed document per registered workspace key']}
        }

        if (typeof set?.write !== 'function') {
            return {errors: ['this workspace exposes no registered workspace key for topology adoption']}
        }

        keys = set.ids();
        if (Object.keys(workspaces).length !== keys.length || keys.some(key => !Object.hasOwn(workspaces, key))) {
            return {errors: ['the topology must name exactly the registered workspace keys']}
        }

        try {
            result = await set.write(workspaces, {
                cause     : 'restore-topology',
                descriptor: {operation: 'restorePerspective', ...(context.name && {name: context.name})},
                provenance: context.provenance ?? {origin: 'human'}
            });
            return {errors: [], transactionId: result.transactionId}
        } catch (error) {
            return {errors: [`topology commit rolled back: ${error.message}`]}
        }
    }

    /**
     * @summary The live committed documents keyed by semantic workspace identity.
     * @returns {Object<String,Object>}
     */
    getDockTopologyWorkspaces() {
        let me  = this,
            set = me.workspaceSet,
            ids = typeof set?.ids === 'function' ? set.ids() : [];

        if (!ids.length) {
            return {}
        }

        return Object.fromEntries(ids.map(workspaceKey => [workspaceKey, set.getDocument(workspaceKey)]))
    }
}

export default Neo.setupClass(TopologySeams);
