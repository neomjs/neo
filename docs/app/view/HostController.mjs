import Controller from '../../../src/controller/Component.mjs';

/**
 * @summary Selects one lazily loaded Docs reader from the active hash route.
 * @class Docs.view.HostController
 * @extends Neo.controller.Component
 */
class HostController extends Controller {
    static config = {
        /**
         * @member {String} className='Docs.view.HostController'
         * @protected
         */
        className: 'Docs.view.HostController',
        /**
         * @summary Maps existing Docs URLs and the opt-in reference namespace to their lazy readers.
         * @member {Object} routes
         */
        routes: {
            ''                                         : 'onLegacyRoute',
            '/'                                        : 'onLegacyRoute',
            '/reference'                               : 'onPreviewRoute',
            '/reference/{classId}'                     : 'onPreviewRoute',
            '/reference/{classId}/{kind}/{memberId}'   : 'onPreviewRoute',
            '/viewClass/{className}'                   : 'onLegacyRoute',
            '/viewSource/{className}'                  : 'onLegacyRoute',
            '/viewSource/{className}/line/{lineNumber}': 'onLegacyRoute'
        }
    }

    /**
     * @summary Selects legacy Docs only when the boot-time URL snapshot contained no route.
     * @returns {Promise<void>}
     */
    async initAsync() {
        await super.initAsync();

        if (!this.component.initialRoute) this.onLegacyRoute()
    }

    /**
     * @summary Selects the existing Docs viewer for its existing routes and the empty Docs route.
     */
    onLegacyRoute() {
        this.selectReader(0)
    }

    /**
     * @summary Selects the preview without constructing the legacy viewer, or redirects deterministically
     * to the legacy class view when `disableDocsPreview` withdrawal fallback is active.
     * @param {Object} [params={}]
     */
    onPreviewRoute(params={}) {
        let me           = this,
            windowConfig = Neo.windowConfigs?.[me.windowId] ?? Neo.config;

        if (windowConfig.disableDocsPreview === true) {
            let fallbackRoute = params?.classId ? `/viewClass/${params.classId}` : '/';

            me.selectReader(0);
            Neo.Main.setRoute({value: fallbackRoute, windowId: me.windowId});
            return
        }

        me.selectReader(1)
    }

    /**
     * @summary Activates the requested card; the card layout then resolves only that lazy module.
     * @param {Number} index The lazy reader card index.
     */
    selectReader(index) {
        let cards = this.getReference('reader-cards');

        if (cards?.layout) cards.layout.activeIndex = index
    }
}

export default Neo.setupClass(HostController);
