import Controller from '../../../src/controller/Component.mjs';

const modes = {shift:'dispatch',field:'field',replay:'replay',signals:'signals',briefing:'briefing',chart:'chart',breakwater:'breakwater','breakwater-proof':'breakwater-proof',stormglass:'stormglass','storm-wall':'storm-wall'};

/**
 * @summary Selects the appropriate Watchroom pane for each app route.
 * @class Neo.examples.tidewatchWatchroom.view.ShellController
 */
class ShellController extends Controller {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.ShellController',
        /**
         * @member {String} defaultHash Configures default hash for shell controller.
         */
        defaultHash:'#/briefing',
        /**
         * @member {String} defaultRoute Configures default route for shell controller.
         */
        defaultRoute:'onDefaultRoute',
        /**
         * @member {Object} routes Configures routes for shell controller.
         */
        routes:{'/stormglass/{station}':'onStormVisitRoute','/field/{station}':'onFieldRoute','/shift/{station}':'onStationRoute','/office/{section}/{record}':'onOfficeRoute',
            '/office/{section}':'onOfficeRoute','/replay/watch/{watch}':'onArchiveRoute','/{view}':'onViewRoute'}
    };

    /**
     * @summary On archive route for this shell controller.
     * @param {Object} options Inputs for this operation.
     */
    onArchiveRoute({watch}) {
        this.onViewRoute({view:'replay'});
        this.getReference('shift-desk')?.openArchive(Number(watch));
    }

    /**
     * @summary On default route for this shell controller.
     */
    onDefaultRoute() {
        this.onViewRoute({view:'briefing'});
    }

    /**
     * @summary On field route for this shell controller.
     * @param {Object} options Inputs for this operation.
     */
    onFieldRoute({station}) {
        this.getReference('shift-desk')?.pinFieldStation(station);
        this.onViewRoute({view:'field',fieldVisit:true});
    }

    /**
     * @summary On office route for this shell controller.
     * @param {Object} options Inputs for this operation.
     */
    async onOfficeRoute({section,record}) {
        let me = this;

        me.getReference('shift-desk')?.showMode('office');
        let {layout,items} = me.component, ticket=(me.officeVisit??0)+1;
        me.officeVisit=ticket;
        layout.activeIndex=2;
        try {
            let workspace = me.getReference('office-workspace')??await me.trap(layout.loadModule(items[2],2));
            if (workspace&&ticket===me.officeVisit&&layout.activeIndex===2) workspace.openRecord(section,record);
        } catch(error) {
            if (error!==Neo.isDestroyed && !me.isDestroyed && layout.activeIndex===2) me.onViewRoute({view:'briefing'});
        }
    }

    /**
     * @summary On station route for this shell controller.
     * @param {Object} options Inputs for this operation.
     */
    onStationRoute({station}) {
        this.onViewRoute({view:'shift'});
        this.getReference('shift-desk')?.focusStation(station);
    }

    /**
     * @summary On storm visit route for this shell controller.
     * @param {Object} options Inputs for this operation.
     */
    onStormVisitRoute({station}) {
        this.getReference('shift-desk')?.focusStormVisit(station);
        this.onViewRoute({view:'stormglass'});
    }

    /**
     * @summary On view route for this shell controller.
     * @param {Object} options Inputs for this operation.
     */
    onViewRoute({view,fieldVisit=false}) {
        let me = this;

        if(!fieldVisit)me.getReference('shift-desk')?.pinFieldStation(null);
        if (view==='dock') {me.getReference('shift-desk')?.showMode('office');me.component.layout.activeIndex=3;return}
        if (view==='workspace'||view==='office') return me.onOfficeRoute({section:'workspace'});
        let mode = Object.hasOwn(modes,view)?modes[view]:null;
        me.component.layout.activeIndex=mode?1:0;
        me.getReference('shift-desk')?.showMode(mode??'reference');
    }
}
export default Neo.setupClass(ShellController);
