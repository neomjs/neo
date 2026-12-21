import TaskModel                  from '../../../../src/gantt/TaskModel.mjs';
import Gantt                      from '../../../../src/gantt/Container.mjs';
import TaskStore                  from '../../../../src/gantt/TaskStore.mjs';
import {project}                  from './Projection.mjs';
import {axis, hit, mountTimeline} from './TimelineWiring.mjs';
import AccessColumn               from './AccessColumn.mjs';

/** @summary Route Gantt for the Tidewatch Watchroom. */
class RouteGantt extends Gantt {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.RouteGantt',
        /**
         * @member {Boolean} barDraggable Configures bar draggable for route gantt.
         */
        barDraggable:false,
        /**
         * @member {*} barRenderer Configures bar renderer for route gantt.
         */
        barRenderer(descriptor,{vdom}){
            if(descriptor.bar.risk)vdom.cls.push('tw-gantt-risk');
            return vdom
        },
        /**
         * @member {Boolean} cascadeDependencies Configures cascade dependencies for route gantt.
         */
        cascadeDependencies:false,
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-native-gantt'],
        /**
         * @member {Boolean} editable Configures editable for route gantt.
         */
        editable:false,
        /**
         * @member {Number} rowHeight Configures row height for route gantt.
         */
        rowHeight:33,
        /**
         * @member {Object} store Configures store for route gantt.
         */
        store:{module:TaskStore,model:{module:TaskModel,fields:[{name:'accessStart'},{name:'accessEnd'},{name:'risk',type:'Boolean'}]},data:[]},
        /**
         * @member {Array} taskColumns Configures task columns for route gantt.
         */
        taskColumns:[{type:'tree',dataField:'title',text:'Site',width:137,locked:'start',columnMenu:false,sortable:false}],
        /**
         * @member {Boolean} taskContextMenu Configures task context menu for route gantt.
         */
        taskContextMenu:false,
        /**
         * @member {*} timeAxis Configures time axis for route gantt.
         */
        timeAxis:axis(),
        /**
         * @member {*} visitId The selected visit; changes refresh the projection.
         * @reactive
         */
        visitId_:null
    };
    /**
     * @summary Updates the projection for the newly selected visit.
     * @param {*} id The id used by this operation.
     */
    afterSetVisitId(id){if(this.timelineColumn)this.timelineColumn.highlightedRecordIds=id?[id]:[]}

    /**
     * @summary Get timeline column class for this route gantt.
     */
    getTimelineColumnClass(){return AccessColumn}

    /**
     * @summary Attaches the listeners needed by this view.
     */
    onAfterConstructed(){super.onAfterConstructed();mountTimeline(this)}

    /**
     * @summary Select visit from bar for this route gantt.
     * @param {*} data The data used by this operation.
     */
    selectVisitFromBar(data){hit(this,data)}

    /**
     * @summary Projects the current committed ledger into the visible store.
     * @param {*} state The state used by this operation.
     */
    syncLedger(state){
        if(!state||!this.store)return;
        this.store.data=project(state).map(row=>({...row,risk:row.needsReplan,description:row.milestone?
            'Access cutoff, not a booking. '+row.description:row.marginText+' · '+row.description}));
    }
}

export default Neo.setupClass(RouteGantt);
