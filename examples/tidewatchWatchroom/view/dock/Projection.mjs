import WatchroomBase              from '../../../../src/core/Base.mjs';
import {crews,definition,fmtTime} from '../../shift/Scenario.mjs';
import {workQueue}                from '../../shift/Shift.mjs';
import {weatherLimits}            from '../../shift/StormModel.mjs';
import {site}                     from '../../office/Directory.mjs';

/** @summary Owns the operations for Projection. */
class Projection extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.view.dock.Projection'
    };

    /**
     * @summary utc for this Watchroom module.
     * @param {*} minute The minute used by this operation.
     */
    static utc(minute) {return ('2026-12-14T'+fmtTime(minute)+':00Z')}

    /**
     * @summary project for this Watchroom module.
     * @param {*} s The s used by this operation.
     */
    static project(s) {
        return workQueue(s).map((visit,order)=>{
            let {id,station,booking,status,needsReplan,problem} = visit;
            let mission                                         = definition(s.scenario).mission.find(row=>row.id===id);
            let {start,end}                                     = s.weather?weatherLimits({m: mission,w: s.weather,crew: booking?.crew}):visit;
            let phase                                           = status==='complete'||status==='carried'?'closed':status==='field'?'field':needsReplan||!booking?'attention':'planned';
            let assigned                                        = crews.find(row=>row.id===booking?.crew)?.name;
            let window                                          = `${fmtTime(start)}–${fmtTime(end)} UTC`;
            let booked                                          = booking?`${assigned} · ${fmtTime(booking.start)}–${fmtTime(booking.end)} UTC`:'No booking';
            let margin                                          = booking?end-booking.end:null;
            let marginText                                      = margin===null?'Access closes at '+fmtTime(end)+' UTC':margin<0?
                `${-margin} min past access cutoff`:margin===0?'Returns at access cutoff':`${margin} min before access cutoff`;
            return {id,station,title:site(station).name,description:visit.title,order,phase,assigned,booked,window,margin,marginText,
                accessStart:Projection.utc(start),accessEnd:Projection.utc(end),pinned:Boolean(booking?.pinned),status,needsReplan,problem,
                startDate:Projection.utc(booking?.start??end), endDate:Projection.utc(booking?.end??end),
                resourceId:booking?.crew??null, milestone:!booking, isLeaf:true, percentDone:status==='complete'?100:0
            };
        });
    }
}
Neo.setupClass(Projection);

export const {utc, project} = Projection;

export const lanes=[
    {status:'attention',title:'Needs attention',color:'#f9a995'},
    {status:'planned',title:'Scheduled',color:'#9ce3cb'},
    {status:'field',title:'In the field',color:'#95cafa'},
    {status:'closed',title:'Closed',color:'#c7b1ee'}
];
