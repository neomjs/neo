import DockWorkspace  from '../../../../src/dashboard/dock/Workspace.mjs';
import Provider       from '../../../../src/state/Provider.mjs';
import WatchMap       from './WatchMap.mjs';
import RelayScheduler from './RelayScheduler.mjs';
import WatchPulse     from './WatchPulse.mjs';
import Notes          from './Notes.mjs';

/** @summary Workbench for the Tidewatch Watchroom. */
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
     * @param {*} key
     * @param {*} item
     */
    resolvePane(key,item){
        let me = this;

        let pane = super.resolvePane(key,item);
        if (['schedule', 'routes', 'board', 'map'].includes(key) && pane && Neo.typeOf(pane) !== 'NeoInstance') {
            let watch = me.parent,
                owner = me.stateProvider;
            return {
                ...pane,
                // A detached pane moves under a vessel. Its Watchroom still owns the working selection.
                stateProvider: {module: Provider, parent: owner},
                bind         : {...pane.bind, visitId: data => data.watchroomVisit},
                ...(key === 'schedule' && {getWatchState: () => watch.stateProvider}),
                listeners: {...pane.listeners, visitPick: selection => watch.selectVisit(selection)}
            }
        }
        return pane;
    }
}

export default Neo.setupClass(Workbench);
