import WatchroomBase                   from '../../../src/core/Base.mjs';
import {breakwater, crews, definition} from './Scenario.mjs';

/** @summary Owns the operations for TideModel. */
class TideModel extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.shift.TideModel'
    };

    /**
     * @summary valid Crest for this Watchroom module.
     * @param {*} crest The crest used by this operation.
     */
    static validCrest(crest) {
        return Number.isInteger(crest)&&crest>=crestRange.start&&crest<=crestRange.end&&crest%crestRange.step===0;
    }

    /**
     * @summary tide Height for this Watchroom module.
     * @param {*} minute The minute used by this operation.
     * @param {*} crest The crest used by this operation.
     */
    static tideHeight(minute, crest) {
        let t = Math.max(-1,Math.min(1,(minute-crest)/98));
        return .44+1.86*(1+Math.cos(Math.PI*t))/2;
    }

    /**
     * @summary closes At for this Watchroom module.
     * @param {*} mission The mission used by this operation.
     * @param {*} crest The crest used by this operation.
     */
    static closesAt(mission, crest) {
        if(!mission.tideLimit)return mission.end;
        for(let n=mission.start;n<=mission.end;n++){
            if(TideModel.tideHeight(n,crest)>=mission.tideLimit)return n;
        }
        return mission.end;
    }

    /**
     * @summary access End For for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.s The s used by this operation.
     * @param {*} options.m The m used by this operation.
     * @param {*} options.crest The crest used by this operation.
     */
    static accessEndFor({s, m, crest=s.forecast?.crest??crestDefault}) {
        if(s.scenario!==breakwater)return m.end;
        return TideModel.closesAt(m,crest);
    }

    /**
     * @summary overlaps for this Watchroom module.
     * @param {*} a The a used by this operation.
     * @param {*} b The b used by this operation.
     */
    static overlaps(a, b) {return (a.start<b.end&&b.start<a.end)}

    /**
     * @summary is Mutable for this Watchroom module.
     * @param {*} t The t used by this operation.
     */
    static isMutable(t) {return (['planned','unplanned'].includes(t.status)&&!t.booking?.pinned)}

    /**
     * @summary fits for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.row The row used by this operation.
     * @param {*} options.state The state used by this operation.
     * @param {*} options.crest The crest used by this operation.
     * @param {*} options.b The b used by this operation.
     * @param {*} options.neighbors The neighbors used by this operation.
     */
    static fits({row, state, crest, b, neighbors}) {return (Boolean(b&&
    b.start>=Math.max(state.minute,row.start)&&b.end<=TideModel.accessEndFor({s: state,m: row,crest})&&
    crews.some(c=>c.id===b.crew&&c.skills.includes(row.skill))&&!state.unavailable.includes(b.crew)&&
    !neighbors.some(other=>other.crew===b.crew&&TideModel.overlaps(other,b))))}

    /**
     * @summary candidates for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.row The row used by this operation.
     * @param {*} options.state The state used by this operation.
     * @param {*} options.crest The crest used by this operation.
     * @param {*} options.neighbors The neighbors used by this operation.
     */
    static candidates({row, state, crest, neighbors}) {
        let found = [];
        for(let c of crews){
            for(let start=Math.max(state.minute,row.start);start+row.duration<=TideModel.accessEndFor({s: state,m: row,crest});start++){
                let b = {crew:c.id,start,end:start+row.duration,pinned:false};
                if(TideModel.fits({row,state,crest,b,neighbors}))found.push(b);
            }
        }
        return found;
    }

    /**
     * @summary same for this Watchroom module.
     * @param {*} a The a used by this operation.
     * @param {*} b The b used by this operation.
     */
    static same(a, b) {
        return a?.crew===b?.crew&&a?.start===b?.start&&a?.end===b?.end;
    }

    /**
     * @summary tide Plans for this Watchroom module.
     * @param {*} s The s used by this operation.
     * @param {*} crest The crest used by this operation.
     */
    static tidePlans(s, crest) {
        if(s.scenario!==breakwater||!TideModel.validCrest(crest)||s.handoff)return null;
        let rows                = definition(s.scenario).mission,
              oldCrest          = s.forecast?.crest??crestDefault,
              access            = rows.filter(m=>m.tideLimit).map(m=>({id:m.id,before:TideModel.accessEndFor({s,m,crest: oldCrest}),after:TideModel.accessEndFor({s,m,crest})})),
              changed           = access.filter(r=>r.after!==r.before),
              candidatesForPlan = rows.filter(r=>managed.includes(r.id)&&s.tasks[r.id].status==='planned'&&TideModel.isMutable(s.tasks[r.id])),
              fixed             = rows.filter(m=>!candidatesForPlan.includes(m)&&['planned','field'].includes(s.tasks[m.id].status));
        let dangerous = fixed.find(m=>{
            let task = s.tasks[m.id], closing=TideModel.accessEndFor({s,m,crest});
            return (task.status==='field'&&closing<TideModel.accessEndFor({s,m,crest: oldCrest})&&task.booking.end>closing)||
                (task.booking.pinned&&task.booking.end>closing);
        });
        let missed      = candidatesForPlan.find(m=>s.tasks[m.id].booking.start<s.minute);
        let assignments = fixed.map(m=>s.tasks[m.id].booking).filter(Boolean);
        let impacted    = rows.filter(m=>s.tasks[m.id].status==='planned'&&s.tasks[m.id].booking.end>TideModel.accessEndFor({s,m,crest}))
            .map(m=>m.id);
        let result = {crest,oldCrest,changed,access,impacted,plans:[],blocked:dangerous?'The new waterline would cut a protected or active visit. Handle that visit in Dispatch first.':
            missed?'A shore booking has already missed its start. Resolve it in Dispatch before comparing the tide plans.':null};
        if(result.blocked)return result;
        result.plans=priorities.map(priority=>{
            let leader  = priority==='marsh'?'s-dup':'w-ins', best=[];
            let explore = (i,next,slotMap)=>{
                if(i===candidatesForPlan.length){
                    let visits      = Object.values(slotMap).filter(Boolean).length;
                    let changeCount = candidatesForPlan.filter(r=>!TideModel.same(slotMap[r.id],s.tasks[r.id].booking)).length;
                    let movement    = candidatesForPlan.reduce((total,row)=>total+(slotMap[row.id]?Math.abs(slotMap[row.id].start-s.tasks[row.id].booking.start):0),0);
                    let score       = (slotMap[leader]?1e6:0)+visits*1e4-changeCount*100-movement;
                    if(!best.length||best[0].score<score)best[0]={score,slotMap};
                    return;
                }
                let m = candidatesForPlan[i];
                for(let b of [null,...TideModel.candidates({row: m,state: s,crest,neighbors: next})])explore(i+1,b?[...next,b]:next,{...slotMap,[m.id]:b});
            };
            explore(0,assignments,{});
            let slots = best[0]?.slotMap??{}, ops=candidatesForPlan.map(m=>{
                let before = s.tasks[m.id].booking, after=slots[m.id];
                return {id:m.id,before,after,kind:!after?'carry':TideModel.same(before,after)?'keep':'move'};
            });
            return {priority,ops,kept:ops.filter(o=>o.kind==='keep').length,moved:ops.filter(o=>o.kind==='move').length,
                carried:ops.filter(o=>o.kind==='carry').length};
        });
        return result;
    }
}
Neo.setupClass(TideModel);

export const {validCrest, tideHeight, closesAt, accessEndFor, tidePlans} = TideModel;

export const crestDefault=600;
export const crestRange={start:505,end:610,step:5};
export const forecastSpan={start:475,end:620};
export const priorities=['marsh','weir'];

/** Training forecast: one smooth surge, not a tide table or observed environmental data. */

const managed = ['s-dup','w-ins'];

/** Explore only the two shore visits, not the whole casebook; all unrelated commitments are protected. */
