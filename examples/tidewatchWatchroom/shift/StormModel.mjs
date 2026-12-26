import WatchroomBase                 from '../../../src/core/Base.mjs';
import Scenario, {crews, stormglass} from './Scenario.mjs';

/** @summary Owns the operations for StormModel. */
class StormModel extends WatchroomBase {
    static config = {
        /**
         * @member {String} className
         */
        className: 'Neo.examples.tidewatchWatchroom.shift.StormModel'
    };

    /**
     * @param {*} t
     */
    static active(t) {return (t.status==='field')}

    /**
     * @param {*} t
     */
    static fixed(t) {return (StormModel.active(t)||t.status==='planned'&&t.booking?.pinned)}

    /**
     * @param {*} t
     */
    static mutable(t) {return (['planned','unplanned'].includes(t.status)&&!t.booking?.pinned)}

    /**
     * @param {*} a
     * @param {*} b
     */
    static overlap(a, b) {return (a.crew===b.crew&&a.start<b.end&&b.start<a.end)}

    /**
     * @param {*} a
     * @param {*} b
     */
    static isSame(a, b) {return (a?.crew===b?.crew&&a?.start===b?.start)}

    /**
     * @param {String} id Stable item identifier.
     */
    static typeOf(id) {return (stormPaths.find(path=>path.id===id))}

    /**
     * @param {*} w
     */
    static stormWeather(w) {
        return Boolean(w&&Number.isInteger(w.lead)&&w.lead>=0&&w.lead<=20&&w.lead%5===0&&
            Number.isInteger(w.rough)&&w.rough>=0&&w.rough<=2&&StormModel.typeOf(w.path));
    }

    /**
     * @param {Object} options
     */
    static weatherLimits({m, w, crew}) {
        let p     = StormModel.typeOf(w.path)??StormModel.typeOf('center'), coeff=stationOffsets[m.id];
        let end   = coeff?Math.min(m.end,Math.round(coeff[0]+coeff[1]*(p.surge-w.lead-3*w.rough)+coeff[2]*(p.wind-8*w.rough))):m.end;
        let start = crew==='murre'?Math.max(m.start,500+p.delay+5*w.rough):m.start;
        return {start,end};
    }

    /**
     * @param {Object} options
     */
    static usable({m, b, w}) {
        if(!b)return false;
        let {start,end} = StormModel.weatherLimits({m,w,crew: b.crew});
        return b.start>=start&&b.end<=end;
    }

    /**
     * @param {Object} options
     */
    static rule({s, m, b, w, neighbors}) {return (Boolean(b&&crewList[b.crew]?.skills.includes(m.skill)&&
    !s.unavailable.includes(b.crew)&&Number.isInteger(b.start)&&b.start>=s.minute&&
    b.end===b.start+m.duration&&StormModel.usable({m,b,w})&&!neighbors.some(other=>StormModel.overlap(b,other))))}

    /**
     * @param {Object} options
     */
    static assessStorm({s, slots, w}) {
        let jobs  = Scenario.definition(s.scenario).mission;
        let cases = stormPaths.map(p=>{
            let results = jobs.map(m=>{
                let b = slots[m.id], task=s.tasks[m.id], limits=StormModel.weatherLimits({m,w: {...w,path:p.id},crew: b?.crew});
                return {id:m.id,ok:task.status==='complete'||StormModel.usable({m,b,w: {...w,path:p.id}}),booked:Boolean(b),...limits};
            });
            return {id:p.id,results,count:results.filter(x=>x.ok).length,loss:results.filter(x=>x.booked&&!x.ok).map(x=>x.id)};
        });
        let center = cases.find(p=>p.id===w.path);
        return {cases,center:center.count,floor:Math.min(...cases.map(x=>x.count)),
            total:cases.reduce((a,p)=>a+p.count,0),booked:Object.values(slots).filter(Boolean).length};
    }

    /**
     * @param {Object} s Current watch or drawing state.
     * @param {*} w
     */
    static stormDraft(s, w) {
        if(s.scenario!==stormglass||s.handoff||!StormModel.stormWeather(w))return null;
        let jobs       = Scenario.definition(s.scenario).mission, draftJobs=jobs.filter(m=>StormModel.mutable(s.tasks[m.id])),
              heldJobs = jobs.filter(m=>StormModel.fixed(s.tasks[m.id])),
              held     = heldJobs.map(m=>s.tasks[m.id].booking);
        if(heldJobs.some(m=>!StormModel.usable({m,b: s.tasks[m.id].booking,w})||s.unavailable.includes(s.tasks[m.id].booking.crew)))
            return {blocked:'The operating forecast would cut into a locked or active visit. Resolve that visit before publishing.',plans:[]};
        let options = draftJobs.map(m=>{
            let result = [null], previous=s.tasks[m.id].booking;
            for(let c of crews){
                let {start,end} = StormModel.weatherLimits({m,w,crew: c.id}), earliest=Math.ceil(Math.max(start,s.minute)/5)*5;
                for(let at=earliest;at+m.duration<=end;at+=5){
                    let b = {crew:c.id,start:at,end:at+m.duration,pinned:false};
                    if(StormModel.rule({s,m,b,w,neighbors: held}))result.push(b);
                }
                if(previous?.crew===c.id&&!result.some(b=>StormModel.isSame(b,previous))&&StormModel.rule({s,m,b: previous,w,neighbors: held}))result.push({...previous});
            }
            return result.map(b=>({b,mask:stormPaths.map(p=>StormModel.usable({m,b,w: {...w,path:p.id}})?1:0),
                stay:Number(Boolean(b)&&StormModel.isSame(b,previous)),duration:b&&previous?Math.abs(b.start-previous.start):0}));
        });
        let count  = stormPaths.map(p=>jobs.filter(m=>s.tasks[m.id].status==='complete'||(StormModel.fixed(s.tasks[m.id])&&StormModel.usable({m,b: s.tasks[m.id].booking,w: {...w,path:p.id}}))).length);
        let cases  = [...count], picks=[], best={}, index=stormPaths.findIndex(p=>p.id===w.path);
        let trials = 0;
        let visit  = (i,booked,keeps,movement,value)=>{
            if(i===draftJobs.length){
                trials++;
                let floor   = Math.min(...cases), total=cases.reduce((a,v)=>a+v,0);
                let metrics = {
                    protect:[floor,total,cases[index],value,keeps,-movement],
                    deliver:[cases[index],value,keeps,floor,total,-movement],
                    hold:[keeps,cases[index],floor,total,value,-movement]
                };
                for(let goal of goals){
                    let previous = best[goal]?.metric, metric=metrics[goal], diff=previous?metric.findIndex((v,i)=>v!==previous[i]):-1;
                    if(!previous||diff>=0&&metric[diff]>previous[diff])best[goal]={metric,picks:[...picks]};
                }
                return;
            }
            for(let option of options[i]){
                let {b,mask,stay,duration} = option;
                if(b&&booked.some(row=>StormModel.overlap(b,row)))continue;
                for(let j=0;j<mask.length;j++)cases[j]+=mask[j];
                picks.push(b);
                visit(i+1,b?[...booked,b]:booked,keeps+stay,movement+duration,value+(b?points[draftJobs[i].id]:0));
                picks.pop();
                for(let j=0;j<mask.length;j++)cases[j]-=mask[j];
            }
        };
        visit(0,[...held],0,0,0);
        let baseline = Object.fromEntries(jobs.map(m=>[m.id,['planned','field'].includes(s.tasks[m.id].status)?s.tasks[m.id].booking:null]));
        let plans    = goals.map(goal=>{
            let chosen  = best[goal].picks;
            let changes = draftJobs.map((m,i)=>{
                let before = baseline[m.id], after=chosen[i];
                return {id:m.id,before,after,kind:!after?(before?'carry':'open'):StormModel.isSame(before,after)?'keep':before?'move':'book'};
            });
            let slots = {...baseline,...Object.fromEntries(changes.map(m=>[m.id,m.after]))};
            return {goal,changes,slots,score:StormModel.assessStorm({s,slots,w})};
        });
        return {blocked:null,plans,baseline:{slots:baseline,score:StormModel.assessStorm({s,slots: baseline,w})},trials};
    }

    /**
     * @param {Object} options
     */
    static adjustStorm({s, w, plan, edit}) {
        if(!edit)return plan;
        if(!plan||!StormModel.stormWeather(w)||typeof edit.id!=='string')return null;
        let m = Scenario.definition(s.scenario).mission.find(row=>row.id===edit.id), old=plan.changes.find(row=>row.id===edit.id);
        if(!m||!old||!old.after||!StormModel.mutable(s.tasks[m.id])||!Number.isInteger(edit.start)||edit.start%5!==0)return null;
        let b         = {...old.after,start:edit.start,end:edit.start+m.duration};
        let neighbors = Object.entries(plan.slots).filter(([id,slot])=>id!==edit.id&&slot).map(([,slot])=>slot);
        if(!StormModel.rule({s,m,b,w,neighbors}))return null;
        let slots   = {...plan.slots,[m.id]:b};
        let changes = plan.changes.map(row=>row.id===m.id?{...row,after:b,kind:StormModel.isSame(b,row.before)?'keep':row.before?'move':'book'}:row);
        return {...plan,slots,changes,score:StormModel.assessStorm({s,slots,w})};
    }
}
export default Neo.setupClass(StormModel);

export const stormPaths=[
    {id:'late',label:'Late arrival',surge:14,wind:4,delay:0,mark:[-.48,.26]},
    {id:'calm',label:'Weak winds',surge:5,wind:10,delay:0,mark:[-.2,.48]},
    {id:'center',label:'Filed track',surge:0,wind:0,delay:0,mark:[0,0]},
    {id:'rapid',label:'Fast flood',surge:-16,wind:-1,delay:0,mark:[.6,.12]},
    {id:'squall',label:'Outer squall',surge:-3,wind:-18,delay:15,mark:[.34,-.6]},
    {id:'opposed',label:'Opposing currents',surge:-10,wind:-9,delay:5,mark:[.52,-.26]},
    {id:'compound',label:'Compound hit',surge:-24,wind:-25,delay:25,mark:[.88,-.5]}
];
export const goals=['protect','deliver','hold'];
export const defaultWeather={lead:0,rough:0,path:'center',goal:null};
const points         = {'j-oxy':4,'s-dup':6,'w-ins':3,'e-ref':6,'m-sur':3};
const stationOffsets = {'s-dup':[555,1,0],'w-ins':[556,.55,0],'e-ref':[560,.12,1],'m-sur':[577,.52,.52]};
const crewList       = Object.fromEntries(crews.map(c=>[c.id,c]));

export const stormSpan={start:475,end:595};

/** Direct manipulation is not a bypass: manual changes run the same constraints as the search. */
