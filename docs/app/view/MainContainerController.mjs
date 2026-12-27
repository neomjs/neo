import Controller              from '../../../src/controller/Component.mjs';
import {decodeExperimentRoute} from './experimentRecipe.mjs';

/**
 * @summary Opens API reference records through the owning window's hash router, preserving legacy
 * `#/viewClass/` and `#/viewSource/` route aliases alongside `#/reference/`.
 * @class Docs.view.MainContainerController
 * @extends Neo.controller.Component
 */
class MainContainerController extends Controller {
    static config = {
        /**
         * @member {String} className='Docs.view.MainContainerController'
         * @protected
         */
        className: 'Docs.view.MainContainerController',
        /**
         * @member {String|null} defaultHash='/reference'
         */
        defaultHash: '/reference',
        /**
         * @member {Object} routes
         */
        routes: {
            ''                                       : 'showPage',
            '/'                                      : 'showPage',
            '/reference'                             : 'showPage',
            '/reference/{classId}'                   : 'showPage',
            '/reference/{classId}/{kind}/{*memberId}': 'showPage',
            '/viewClass/{classId}'                   : 'showPage',
            '/viewSource/{classId}'                  : 'showPage',
            '/viewSource/{classId}/line/{lineNumber}': 'showPage'
        }
    }

    /**
     * @summary Preserves the attempted URL and explains that it has no reference match, beside the list of all classes.
     * An address which arrives while the list loads takes over.
     * @returns {Promise<void>}
     */
    async onNoRouteFound() {
        let {component} = this,
            request     = ++component.pendingRoute;

        try {
            await component.ensureCatalog()
        } catch {
            // Without the list, the reader still has to learn that the address is unknown
        }

        if (!component.isDestroyed && request === component.pendingRoute) {
            component.showMissing()
        }
    }

    /**
     * @summary Opens the landing page, a class or a member, and names the window after it. The query parameters come
     * from the route or the owning window's startup URL (`Neo.windowConfigs[windowId].url.search`) with zero RPC overhead.
     * @param {Object} params
     * @param {Object} route
     * @returns {Promise<void>}
     */
    async showPage({classId = null, kind = null, memberId = null}, route) {
        let {component, windowId} = this,
            search                = route?.search ?? Neo.windowConfigs?.[windowId]?.url?.search ?? '',
            DocumentHead;

        let recipe = kind === 'experiment' ? decodeExperimentRoute(memberId) : null;

        if (kind === 'experiment') {
            kind = memberId = null
        }

        await component.openMember({classId, kind, memberId, search, recipe, historyKey: route?.historyKey});

        DocumentHead = await Neo.currentWorker.getAddon('DocumentHead', windowId);
        DocumentHead.setTitle({value: [component.pageTitle, 'Neo Docs'].filter(Boolean).join(' - '), windowId})
    }
}

export default Neo.setupClass(MainContainerController);
