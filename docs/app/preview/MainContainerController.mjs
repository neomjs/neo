import Controller from '../../../src/controller/Component.mjs';

/**
 * @summary Opens Option E API reference records through the owning window's hash router.
 * @class Docs.preview.MainContainerController
 * @extends Neo.controller.Component
 */
class MainContainerController extends Controller {
    static config = {
        /**
         * @member {String} className='Docs.preview.MainContainerController'
         * @protected
         */
        className: 'Docs.preview.MainContainerController',
        /**
         * @member {String|null} defaultHash='/reference'
         */
        defaultHash: '/reference',
        /**
         * @member {Object} routes
         */
        routes: {
            ''                                      : 'showLanding',
            '/'                                     : 'showLanding',
            '/reference'                            : 'showLanding',
            '/reference/{classId}'                  : 'showMember',
            '/reference/{classId}/{kind}/{memberId}': 'showMember'
        }
    }

    /**
     * @summary Preserves the attempted URL and explains that it has no reference match.
     */
    onNoRouteFound() {
        this.component.showMissing()
    }

    /**
     * @summary Opens the Option E landing view while retaining owning-window startup query state.
     * @param {Object} params
     * @param {Object} route
     * @returns {Promise<void>}
     */
    showLanding(params, route) {
        let search = route?.search ?? Neo.windowConfigs?.[this.windowId]?.url?.search ?? '';

        return this.component.openMember({classId: null, kind: null, memberId: null, search})
    }

    /**
     * @summary Selects the class or member and reads query parameters from the route or the owning
     * window's startup URL (`Neo.windowConfigs[windowId].url.search`) with zero RPC overhead.
     * @param {Object} params
     * @param {Object} route
     * @returns {Promise<void>}
     */
    showMember({classId, kind, memberId}, route) {
        let search   = route?.search ?? Neo.windowConfigs?.[this.windowId]?.url?.search ?? '',
            producer = new URLSearchParams(search).get('producer') === 'native' ? 'native' : 'legacy';

        return this.component.openMember({classId, kind, memberId, producer, search})
    }
}

export default Neo.setupClass(MainContainerController);
