import Scheduler from '../../../../src/scheduler/Container.mjs';
import {crews}   from '../../shift/Scenario.mjs';

import Projection     from './Projection.mjs';
import TimelineWiring from './TimelineWiring.mjs';

/**
 * @summary Displays crew bookings and turns a native drag into a proposal, not a ledger write.
 * @class Neo.examples.tidewatchWatchroom.view.dock.CrewScheduler
 */
class CrewScheduler extends Scheduler {
    static config={
        /**
         * @member {String} className
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.CrewScheduler',
        /**
         * @member {*} barRenderer
         */
        barRenderer(bar,{vdom}){
            vdom.cls.push('neo-scheduler-bar-'+(bar.resourceId==='tern'?'violet':bar.resourceId==='heron'?'emerald':'amber'));
            if (bar.needsReplan) vdom.cls.push('tw-crew-replan');
            return vdom
        },
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-native-crew'],
        /**
         * @member {Boolean} editable
         */
        editable:false,
        /**
         * @member {Object} eventStore
         */
        eventStore:{},
        /**
         * @member {Boolean} resizableBars
         */
        resizableBars:false,
        /**
         * @member {Array} resourceColumns
         */
        resourceColumns:[{dataField:'name',text:'Crew',width:95,locked:'start',columnMenu:false}],
        /**
         * @member {Number} rowHeight
         */
        rowHeight:44,
        /**
         * @member {Object} store
         */
        store:{model:{fields:[{name:'id'},{name:'name'}]},data:crews.map(({id,name})=>({id,name}))},
        /**
         * @member {*} timeAxis
         */
        timeAxis:TimelineWiring.axis(5.5),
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
     * @summary Turn a user drag or keyboard move into a proposal without mutating the event store.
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
    onAfterConstructed(){super.onAfterConstructed();TimelineWiring.mountTimeline(this)}

    /**
     * @param {*} data Native timeline hit identifying the selected visit.
     */
    selectVisitFromBar(data){TimelineWiring.hit(this,data)}

    /**
     * @summary Projects the current committed ledger into the visible store.
     * @param {*} state
     */
    syncLedger(state){
        if(!state||!this.eventStore)return;
        this.eventStore.data = Projection.project(state).filter(row => row.resourceId && row.status !== 'carried');
    }
}
export default Neo.setupClass(CrewScheduler);
