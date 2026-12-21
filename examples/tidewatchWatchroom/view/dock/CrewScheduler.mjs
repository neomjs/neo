import Scheduler from '../../../../src/scheduler/Container.mjs';
import {crews}   from '../../shift/Scenario.mjs';

import {project}                from './Projection.mjs';
import {axis,hit,mountTimeline} from './TimelineWiring.mjs';

/**
 * @summary Owns crew scheduler in the Tidewatch Watchroom.
 * @class Neo.examples.tidewatchWatchroom.view.dock.CrewScheduler
 */
class CrewScheduler extends Scheduler {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.CrewScheduler',
        /**
         * @member {Boolean} barDraggable Configures bar draggable for crew scheduler.
         */
        barDraggable:true,
        /**
         * @member {*} barRenderer Configures bar renderer for crew scheduler.
         */
        barRenderer(bar,{vdom}){
            vdom.cls.push('neo-scheduler-bar-'+(bar.resourceId==='tern'?'violet':bar.resourceId==='heron'?'emerald':'amber'));
            return vdom
        },
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-native-crew'],
        /**
         * @member {Boolean} editable Configures editable for crew scheduler.
         */
        editable:false,
        /**
         * @member {Object} eventStore Configures event store for crew scheduler.
         */
        eventStore:{},
        /**
         * @member {Boolean} resizableBars Configures resizable bars for crew scheduler.
         */
        resizableBars:false,
        /**
         * @member {Array} resourceColumns Configures resource columns for crew scheduler.
         */
        resourceColumns:[{dataField:'name',text:'Crew',width:95,locked:'start',columnMenu:false}],
        /**
         * @member {Number} rowHeight Configures row height for crew scheduler.
         */
        rowHeight:44,
        /**
         * @member {Object} store Configures store for crew scheduler.
         */
        store:{model:{fields:[{name:'id'},{name:'name'}]},data:crews.map(({id,name})=>({id,name}))},
        /**
         * @member {*} timeAxis Configures time axis for crew scheduler.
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
     * @summary Move event for this crew scheduler.
     * @param {...*} args Native Scheduler arguments in either supported calling form.
     */
    moveEvent(...args) {
        let me                                           = this,
            {eventIdOrRecord: recordOrId, changes, meta} = Reflect.apply(me.normalizeMoveEventArgs, me, args);
        let record = me.resolveEventRecord(recordOrId);
        if(!record||!['drag','keyboard'].includes(meta.source)||!changes.startDate)return null;
        let t = new Date(changes.startDate);
        if(!Number.isFinite(t.getTime()))return null;
        me.fire('proposeMove',{id:record.id,crew:changes.resourceId??record.resourceId,start:t.getUTCHours()*60+t.getUTCMinutes()});
        return null;
    }

    /**
     * @summary Attaches the listeners needed by this view.
     */
    onAfterConstructed(){super.onAfterConstructed();mountTimeline(this)}

    /**
     * @summary Select visit from bar for this crew scheduler.
     * @param {*} data The data used by this operation.
     */
    selectVisitFromBar(data){hit(this,data)}

    /**
     * @summary Projects the current committed ledger into the visible store.
     * @param {*} state The state used by this operation.
     */
    syncLedger(state){
        if(!state||!this.eventStore)return;
        this.eventStore.data=project(state).filter(row=>row.resourceId&&row.status!=='carried').map(row=>({
            ...row,title:(row.pinned?'Pinned · ':row.needsReplan?'Replan · ':'')+row.title
        }));
    }
}
export default Neo.setupClass(CrewScheduler);
