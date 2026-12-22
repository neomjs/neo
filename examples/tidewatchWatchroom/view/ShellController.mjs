import Controller from '../../../src/controller/Component.mjs';

const modes = {shift: 'dispatch', field: 'field', stormglass: 'stormglass', 'storm-wall': 'storm-wall'};

/**
 * @summary Selects the appropriate Watchroom pane for each app route.
 * @class Neo.examples.tidewatchWatchroom.view.ShellController
 */
class ShellController extends Controller {
    static config={
        /**
         * @member {String} className
         */
        className:'Neo.examples.tidewatchWatchroom.view.ShellController',
        /**
         * @member {String} defaultHash
         */
        defaultHash:'#/dock',
        /**
         * @member {String} defaultRoute
         */
        defaultRoute:'onDefaultRoute',
        /**
         * @member {Object} routes
         */
        routes: {
            '/stormglass/{station}': 'onStormVisitRoute',
            '/field/{station}'     : 'onFieldRoute',
            '/shift/{station}'     : 'onStationRoute',
            '/{view}'              : 'onViewRoute'
        }
    };

    /**
     * @summary On default route for this shell controller.
     */
    onDefaultRoute() {
        this.onViewRoute({view:'dock'});
    }

    /**
     * @summary On field route for this shell controller.
     * @param {Object} options
     */
    onFieldRoute({station}) {
        this.getReference('shift-desk')?.pinFieldStation(station);
        this.onViewRoute({view:'field',fieldVisit:true});
    }

    /**
     * @summary On station route for this shell controller.
     * @param {Object} options
     */
    onStationRoute({station}) {
        this.onViewRoute({view:'shift'});
        this.getReference('shift-desk')?.focusStation(station);
    }

    /**
     * @summary On storm visit route for this shell controller.
     * @param {Object} options
     */
    onStormVisitRoute({station}) {
        this.getReference('shift-desk')?.focusStormVisit(station);
        this.onViewRoute({view:'stormglass'});
    }

    /**
     * @summary On view route for this shell controller.
     * @param {Object} options
     */
    onViewRoute({view,fieldVisit=false}) {
        let me = this;

        if(!fieldVisit)me.getReference('shift-desk')?.pinFieldStation(null);
        if (view === 'dock') {
            me.component.layout.activeIndex = 1;
            return
        }
        let mode = Object.hasOwn(modes,view)?modes[view]:null;
        if (!mode) return me.onDefaultRoute();
        me.component.layout.activeIndex=0;
        me.getReference('shift-desk')?.showMode(mode);
    }
}
export default Neo.setupClass(ShellController);
