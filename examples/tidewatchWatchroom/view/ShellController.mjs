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
     * @summary Use the dispatch bridge for an empty or unrecognized route.
     */
    onDefaultRoute() {
        this.onViewRoute({view:'dock'});
    }

    /**
     * @summary Keep the linked station pinned on the handset instead of picking another active visit.
     * @param {Object} options Route parameters containing the linked station code.
     */
    onFieldRoute({station}) {
        this.getReference('shift-desk')?.pinFieldStation(station);
        this.onViewRoute({view:'field',fieldVisit:true});
    }

    /**
     * @summary Open Dispatch before applying the linked station to its work queue.
     * @param {Object} options Route parameters containing the station to focus in Dispatch.
     */
    onStationRoute({station}) {
        this.onViewRoute({view:'shift'});
        this.getReference('shift-desk')?.focusStation(station);
    }

    /**
     * @summary Retain the requested station even if the Stormglass pane has not loaded.
     * @param {Object} options Route parameters containing the visit’s station code.
     */
    onStormVisitRoute({station}) {
        this.getReference('shift-desk')?.focusStormVisit(station);
        this.onViewRoute({view:'stormglass'});
    }

    /**
     * @summary Clear the handset pin when the route no longer names a field visit.
     * @param {Object} options Route target and whether the handset visit should remain pinned.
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
