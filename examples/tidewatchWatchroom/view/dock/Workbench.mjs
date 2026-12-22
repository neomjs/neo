import DockWorkspace  from '../../../../src/dashboard/dock/Workspace.mjs';
import Provider       from '../../../../src/state/Provider.mjs';
import ShiftLedger    from '../../shift/ShiftLedger.mjs';
import WatchMap       from './WatchMap.mjs';
import RelayScheduler from './RelayScheduler.mjs';
import VisitInspector from './VisitInspector.mjs';
import WatchPulse     from './WatchPulse.mjs';
import Notes          from './Notes.mjs';
import Projection     from './Projection.mjs';

/**
 * @summary Workbench for the Tidewatch Watchroom. It owns the picked visit and the one unfiled booking, so its panes
 * share them in every window and through a reload of the page.
 */
class Workbench extends DockWorkspace {
    static config={
        /**
         * @member {String} className
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.Workbench',
        /**
         * @member {Boolean} compact
         */
        compact:false,
        /**
         * @member {Number} dockShellIndex=1 The visit inspector precedes the dock.
         */
        dockShellIndex:1,
        /**
         * @member {Boolean} enableDockTearOutLifecycle
         */
        enableDockTearOutLifecycle:true,
        /**
         * @member {Number} flex
         */
        flex:1,
        /**
         * @member {Object} panes
         */
        panes:{
            schedule:{module:RelayScheduler,header:{text:'Crew schedule'},closable:false},
            routes:{module: () => import('./RoutePane.mjs'),header:{text:'Route timeline'},closable:false},
            board:{module: () => import('./VisitBoard.mjs'),header:{text:'Visit board'},closable:false},
            map:{module:WatchMap,header:{text:'Live estuary'},closable:false},
            status:{module:WatchPulse,header:{text:'Live watch'},closable:false},
            notes:{module:Notes,header:{text:'Handoff notes'},closable:false}
        },
        /**
         * @member {Object} stateProvider The picked visit and the one unfiled booking of this Watchroom.
         */
        stateProvider: {
            module: Provider,
            data  : {watchroomVisit: 'j-oxy', watchroomDraft: [], watchroomReason: ''}
        },
        /**
         * @member {Object} zones
         */
        zones:{center:{orientation:'horizontal',sizes:[.72,.28],children:[
            {orientation:'vertical',sizes:[.51,.49],children:[{items:['schedule']},{items:['routes','board']}]},{items:['map','status','notes']}
        ]}}
    };

    /**
     * @summary Keeps this workbench’s tabs in one cross-window drag group.
     */
    getDockProjectionOptions(){return {...super.getDockProjectionOptions(),crossWindowSortGroup:this.id}}

    /**
     * @summary Mounts the visit inspector above the dock.
     */
    onAfterConstructed() {
        super.onAfterConstructed();

        this.add({
            module   : VisitInspector,
            bind     : {visitId: data => data.watchroomVisit},
            flex     : 'none',
            listeners: {visitPick: 'up.selectVisit'}
        })
    }

    /**
     * @param {*} key
     * @param {*} item
     */
    resolvePane(key,item){
        let me = this;

        let pane = super.resolvePane(key,item);
        if (['schedule', 'routes', 'board', 'map'].includes(key) && pane && Neo.typeOf(pane) !== 'NeoInstance') {
            return {
                ...pane,
                // A detached pane moves under a vessel. This workbench still owns the working selection.
                stateProvider: {module: Provider, parent: me.stateProvider},
                bind         : {...pane.bind, visitId: data => data.watchroomVisit},
                ...(key === 'schedule' && {getWatchState: () => me.stateProvider}),
                listeners: {...pane.listeners, visitPick: selection => me.selectVisit(selection)}
            }
        }
        return pane;
    }

    /**
     * @summary Applies a visit selection to every pane, in whichever window it is.
     * @param {{id: String}} selection Selected work order.
     */
    selectVisit({id}) {
        if (Projection.project(ShiftLedger.snapshot).some(row => row.id === id)) {
            this.setState({watchroomVisit: id})
        }
    }
}

export default Neo.setupClass(Workbench);
