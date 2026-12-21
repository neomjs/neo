import WatchroomBase              from '../../../../src/core/Base.mjs';
import {stations}                 from '../../office/Directory.mjs';
import {definition, fmtTime}      from '../../shift/Scenario.mjs';
import {decisionFacts, workQueue} from '../../shift/Shift.mjs';
import {eventTypes}               from './EstuaryStage.mjs';

/** @summary Estuary Stage Logic for the Tidewatch Watchroom. */
class EstuaryStageLogic extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.view.shift.EstuaryStageLogic'
    };

    /**
     * @summary station Name for this Watchroom module.
     * @param {*} id The id used by this operation.
     */
    static stationName(id) {return (stations.find(s=>s.id===id)?.name??id)}

    /**
     * @summary project Estuary for this Watchroom module.
     * @param {*} snapshot The snapshot used by this operation.
     * @param {*} selected The selected used by this operation.
     */
    static projectEstuary(snapshot, selected) {
        let shift        = snapshot, scenario=definition(shift?.scenario), queue=shift?workQueue(shift):[];
        let events       = shift?.events??[], latest=events.at(-1), origin=events.findLast(event=>eventTypes.includes(event.key));
        let stationsView = stations.map(({id,x,y})=>{
            let work = queue.find(task=>task.station===id), active=work?.status==='field', closed=Boolean(work?.tideLimit&&shift.minute>=work.end);
            let kind = closed?'tide-closed':active?'active':work?.needsReplan?'replan':id==='NJ'&&shift?.alert.status==='open'?'alert':
                work?.status==='complete'?'returned':work?.status==='planned'?'planned':'idle';
            return {id,x:x*6,y:y*3,kind,crew:work?.booking?.crew??null,visit:work?.title??null,access:work?fmtTime(work.start)+'–'+fmtTime(work.end):null,
                cutoff:work?.tideLimit?fmtTime(work.end):null,observations:work?.field?.readings?.length??0,oxygen:work?.field?.readings?.at(-1)?.value??null};
        });
        let eventStation = null;
        if(latest&&origin===latest) eventStation=queue.find(task=>latest.detail.includes(task.title))?.station??(latest.key.includes('alert')?'NJ':null);
        let minute = shift?.minute??scenario.start;
        return {selected,watch:shift?.watch??1,revision:shift?.revision??0,minute,stations:stationsView,
            event:(shift?.watch??1)+'/'+(latest?.number??0),eventStation,eventKind:latest?.key??null,flow:Math.cos((minute-420)/78)<0?-1:1,scenario:scenario.title,
            alert:shift?.alert.status??'open',next:shift?decisionFacts(shift).reason:'Loading watch',
            journal:events.slice(-18).map(({key})=>({key})),latest:latest?.title??'No change recorded'};
    }
}
Neo.setupClass(EstuaryStageLogic);

export default EstuaryStageLogic;
