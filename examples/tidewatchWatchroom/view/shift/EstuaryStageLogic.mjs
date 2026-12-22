import WatchroomBase from '../../../../src/core/Base.mjs';
import {stations}    from '../../model/StationDirectory.mjs';
import Scenario      from '../../shift/Scenario.mjs';
import Shift         from '../../shift/Shift.mjs';
const eventTypes = ['sample', 'dispatch', 'return', 'clear', 'replan'];

/** @summary Estuary Stage Logic for the Tidewatch Watchroom. */
class EstuaryStageLogic extends WatchroomBase {
    static config = {
        /**
         * @member {String} className
         */
        className: 'Neo.examples.tidewatchWatchroom.view.shift.EstuaryStageLogic'
    };

    /**
     * @param {String} id Stable item identifier.
     */
    static stationName(id) {return (stations.find(s=>s.id===id)?.name??id)}

    /**
     * @param {Object} snapshot Current committed watch projection.
     * @param {*} selected
     */
    static projectEstuary(snapshot, selected) {
        let shift        = snapshot, scenario=Scenario.definition(shift?.scenario), queue=shift?Shift.workQueue(shift):[];
        let events       = shift?.events??[], latest=events.at(-1), origin=events.findLast(event=>eventTypes.includes(event.key));
        let stationsView = stations.map(({id,x,y})=>{
            let work = queue.find(task=>task.station===id), active=work?.status==='field';
            let kind = active?'active':work?.needsReplan?'replan':id==='NJ'&&shift?.alert.status==='open'?'alert':
                work?.status==='complete'?'returned':work?.status==='planned'?'planned':'idle';
            return {id,x:x*6,y:y*3,kind,crew:work?.booking?.crew??null,visit:work?.title??null,access:work?Scenario.fmtTime(work.start)+'–'+Scenario.fmtTime(work.end):null,
                observations:work?.field?.readings?.length??0,oxygen:work?.field?.readings?.at(-1)?.value??null};
        });
        let eventStation = null;
        if(latest&&origin===latest) eventStation=queue.find(task=>latest.detail.includes(task.title))?.station??(latest.key.includes('alert')?'NJ':null);
        let minute = shift?.minute??scenario.start;
        return {selected,watch:shift?.watch??1,revision:shift?.revision??0,minute,stations:stationsView,
            event:(shift?.watch??1)+'/'+(latest?.number??0),eventStation,eventKind:latest?.key??null,flow:Math.cos((minute-420)/78)<0?-1:1,scenario:scenario.title,
            alert:shift?.alert.status??'open',next:shift?Shift.decisionFacts(shift).reason:'Loading watch',
            journal:events.slice(-18).map(({key})=>({key})),latest:latest?.title??'No change recorded'};
    }
}
Neo.setupClass(EstuaryStageLogic);

export default EstuaryStageLogic;
