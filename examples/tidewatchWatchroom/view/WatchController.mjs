import Controller from '../../../src/controller/Component.mjs';
import {views}    from './Views.mjs';

/**
 * @summary Translates browser history entries to app views, including the default route.
 * @class Neo.examples.tidewatchWatchroom.view.WatchController
 */
class WatchController extends Controller {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.WatchController',
        /**
         * @member {String} defaultRoute Configures default route for watch controller.
         */
        defaultRoute:'onDefaultRoute',
        /**
         * @member {Object} routes Configures routes for watch controller.
         */
        routes:{'/{view}':'onViewRoute'}
    };

    /**
     * @summary On default route for this watch controller.
     */
    onDefaultRoute() {
        this.component.showRoute('overview');
    }

    /**
     * @summary On view route for this watch controller.
     * @param {Object} options Inputs for this operation.
     */
    onViewRoute({view}) {
        this.component.showRoute(Object.hasOwn(views,view)?view:'overview');
    }
}
export default Neo.setupClass(WatchController);
