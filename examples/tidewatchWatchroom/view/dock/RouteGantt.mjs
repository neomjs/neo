import TaskModel      from '../../../../src/gantt/TaskModel.mjs';
import Gantt          from '../../../../src/gantt/Container.mjs';
import TaskStore      from '../../../../src/gantt/TaskStore.mjs';
import Projection     from './Projection.mjs';
import TimelineWiring from './TimelineWiring.mjs';
import AccessColumn   from './AccessColumn.mjs';

/** @summary Route Gantt for the Tidewatch Watchroom. */
class RouteGantt extends Gantt {
    static config={
        /**
         * @member {String} className
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.RouteGantt',
        /**
         * @member {Boolean} barDraggable
         */
        barDraggable:false,
        /**
         * @member {*} barRenderer
         */
        barRenderer(descriptor,{vdom}){
            if(descriptor.bar.risk)vdom.cls.push('tw-gantt-risk');
            return vdom
        },
        /**
         * @member {Boolean} cascadeDependencies
         */
        cascadeDependencies:false,
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-native-gantt'],
        /**
         * @member {Boolean} editable
         */
        editable:false,
        /**
         * @member {Number} rowHeight
         */
        rowHeight:33,
        /**
         * @member {Object} store
         */
        store:{module:TaskStore,model:{module:TaskModel,fields:[{name:'accessStart'},{name:'accessEnd'},{name:'risk',type:'Boolean'}]},data:[]},
        /**
         * @member {Array} taskColumns
         */
        taskColumns:[{type:'tree',dataField:'title',text:'Site',width:137,locked:'start',columnMenu:false,sortable:false}],
        /**
         * @member {Boolean} taskContextMenu
         */
        taskContextMenu:false,
        /**
         * @member {*} timeAxis
         */
        timeAxis:TimelineWiring.axis(5.25),
        /**
         * @member {*} visitId The selected visit; changes refresh the projection.
         * @reactive
         */
        visitId_:null
    };
    /**
     * @summary Updates the projection for the newly selected visit.
     * @param {String} id Stable item identifier.
     */
    afterSetVisitId(id){if(this.timelineColumn)this.timelineColumn.highlightedRecordIds=id?[id]:[]}

    /**
     * @summary Use the access-window column rather than an editable booking column.
     */
    getTimelineColumnClass(){return AccessColumn}

    /**
     * @summary Attaches the listeners needed by this view.
     */
    onAfterConstructed(){super.onAfterConstructed();TimelineWiring.mountTimeline(this)}

    /**
     * @param {*} data Native timeline hit identifying the committed visit.
     */
    selectVisitFromBar(data){TimelineWiring.hit(this,data)}

    /**
     * @summary Projects the current committed ledger into the visible store.
     * @param {*} state
     */
    syncLedger(state){
        if(!state||!this.store)return;
        this.store.data=Projection.project(state).map(row=>({...row,risk:row.needsReplan,description:row.milestone?
            'Access cutoff, not a booking. '+row.description:row.marginText+' · '+row.description}));
    }
}

export default Neo.setupClass(RouteGantt);
