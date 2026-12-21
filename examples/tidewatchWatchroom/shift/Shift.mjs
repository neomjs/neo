import WatchroomBase                                                                 from '../../../src/core/Base.mjs';
import {breakwater, crews, definition, fmtTime, scenario, stormglass}                from './Scenario.mjs';
import {accessEndFor, crestDefault, tideHeight, tidePlans}                           from './TideModel.mjs';
import {adjustStorm,defaultWeather,stormDraft,stormPaths,stormWeather,weatherLimits} from './StormModel.mjs';

/** @summary Owns the operations for Shift. */
class Shift extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.shift.Shift'
    };

    /**
     * @summary new Shift for this Watchroom module.
     * @param {*} id The id used by this operation.
     */
    static newShift(id=scenario) {
        let {start,mission,bookings} = definition(id);
        return {
            scenario:id, minute:start, revision:0, disruptions:[], unavailable:[],
            tasks:Object.fromEntries(mission.map(row=>{
                let start = bookings?.[row.id];
                return [row.id,{id:row.id,status:start?'planned':'unplanned',booking:start?{pinned:false,...start,end:start.start+row.duration}:null,field:null}];
            })),
            ...(id===breakwater?{forecast:{crest:crestDefault,priority:null}}:{}),
            ...(id===stormglass?{weather:{...defaultWeather}}:{}),
            alert:{status:'open',reason:null}, handoff:null, events:[], journal:[]
        };
    }

    /**
     * @summary issue for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.s The s used by this operation.
     * @param {*} options.detail The detail used by this operation.
     * @param {*} options.code The code used by this operation.
     */
    static issue({s, detail, code}) {return ({ok:false,state:s,detail,code})}

    /**
     * @summary overlaps for this Watchroom module.
     * @param {*} a The a used by this operation.
     * @param {*} b The b used by this operation.
     */
    static overlaps(a, b) {return (a.start<b.end && b.start<a.end)}

    /**
     * @summary mission for this Watchroom module.
     * @param {*} s The s used by this operation.
     * @param {*} id The id used by this operation.
     */
    static mission(s, id) {return (definition(s.scenario).mission.find(row=>row.id===id))}

    /**
     * @summary start Limit for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.s The s used by this operation.
     * @param {*} options.m The m used by this operation.
     * @param {*} options.c The c used by this operation.
     */
    static startLimit({s, m, c}) {return (s.weather?weatherLimits({m,w: s.weather,crew: c}).start:m.start)}

    /**
     * @summary end Limit for this Watchroom module.
     * @param {*} s The s used by this operation.
     * @param {*} m The m used by this operation.
     */
    static endLimit(s, m) {return (Math.min(s.weather?weatherLimits({m,w: s.weather}).end:accessEndFor({s,m}),...definition(s.scenario).disruptions.filter(row=>s.disruptions.includes(row.id)).map(row=>row.access?.[m.id]??m.end)))}

    /**
     * @summary row Name for this Watchroom module.
     * @param {*} id The id used by this operation.
     */
    static rowName(id) {return (crewIndex[id]?.name??id)}

    /**
     * @summary terminal for this Watchroom module.
     * @param {*} status The status used by this operation.
     */
    static terminal(status) {return (status==='complete'||status==='carried')}

    /**
     * @summary within Sampling Window for this Watchroom module.
     * @param {*} s The s used by this operation.
     * @param {*} m The m used by this operation.
     */
    static withinSamplingWindow(s, m) {
        return s.minute<=Math.min(m.booking.end,Shift.endLimit(s,m))&&
            (!m.tideLimit||s.minute<accessEndFor({s,m})||tideHeight(s.minute,s.forecast.crest)<m.tideLimit);
    }

    /**
     * @summary booking Problem for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.s The s used by this operation.
     * @param {*} options.m The m used by this operation.
     * @param {*} options.t The t used by this operation.
     * @param {*} options.b The b used by this operation.
     */
    static bookingProblem({s, m, t, b}) {
        if (!b || t.status!=='planned') return null;
        if (s.unavailable.includes(b.crew)) return Shift.rowName(b.crew)+' can no longer take this visit.';
        if (b.start<Shift.startLimit({s,m,c: b.crew}))return Shift.rowName(b.crew)+' cannot depart before '+fmtTime(Shift.startLimit({s,m,c: b.crew}))+'.';
        if (b.end>Shift.endLimit(s,m)) return 'The visit now ends after access closes at '+fmtTime(Shift.endLimit(s,m))+'.';
        if (b.start<s.minute) return 'The booked start at '+fmtTime(b.start)+' has passed.';
        return null;
    }

    /**
     * @summary invalid Booking for this Watchroom module.
     * @param {*} args The args used by this operation.
     */
    static invalidBooking(options) {return Boolean(Shift.bookingProblem({s: options}))}

    /**
     * @summary work Queue for this Watchroom module.
     * @param {*} s The s used by this operation.
     */
    static workQueue(s) {
        return definition(s.scenario).mission.map(m=>{
            let task = s.tasks[m.id], problem=Shift.bookingProblem({s,m,t: task,b: task.booking});
            return {...m,...task,end:Shift.endLimit(s,m),needsReplan:Boolean(problem),problem};
        });
    }

    /**
     * @summary observation for this Watchroom module.
     * @param {*} task The task used by this operation.
     */
    static observation(task) {
        return {reading:task?.field?.readings.at(-1)??null,returned:task?.status==='complete',crew:task?.booking?.crew??null};
    }

    /**
     * @summary decision Facts for this Watchroom module.
     * @param {*} s The s used by this operation.
     */
    static decisionFacts(s) {
        let spec           = definition(s.scenario), paired=spec.evidence==='pair';
        let jetty          = Shift.observation(s.tasks['j-oxy']), reference=Shift.observation(s.tasks['e-ref']);
        let latest         = jetty.reading, bothRead=latest!==null&&reference.reading!==null;
        let differentCrews = Boolean(jetty.crew&&reference.crew&&jetty.crew!==reference.crew);
        let gap            = bothRead?Math.abs(latest.value-reference.reading.value):null;
        let jettyOk        = jetty.returned&&latest!==null&&latest.value>=5;
        let referenceOk    = reference.returned&&reference.reading!==null&&reference.reading.value>=5;
        let verified       = jettyOk&&(!paired||(referenceOk&&differentCrews&&gap<=spec.pairTolerance+1e-10));
        let reason         = 'North Jetty needs a completed visit and a latest reading at or above 5.0 mg/L.';
        if (paired) {
            if (!jetty.returned||!reference.returned) reason='Fogline needs two returned visits: North Jetty and the Outer reference.';
            else if (!differentCrews) reason='Fogline needs independent crews. The same crew supplied both readings.';
            else if (!jettyOk||!referenceOk) reason='Both latest readings must reach 5.0 mg/L.';
            else if (!verified) reason='The two readings disagree by '+gap.toFixed(1)+' mg/L. Carry the alert if the pair cannot be verified.';
        }
        let remaining = Object.values(s.tasks).filter(task=>!Shift.terminal(task.status)).length;
        return {latest,verified,remaining,returned:jetty.returned,handoffTimeReached:s.minute>=spec.handoffAt,
            paired,jetty,reference,jettyOk,referenceOk,differentCrews,gap,reason,tolerance:spec.pairTolerance};
    }

    /**
     * @summary event for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.s The s used by this operation.
     * @param {*} options.key The key used by this operation.
     * @param {*} options.title The title used by this operation.
     * @param {*} options.detail The detail used by this operation.
     * @param {*} options.actor The actor used by this operation.
     */
    static event({s, key, title, detail, actor='Dispatch'}) {
        s.events.push({number:s.events.length+1,minute:s.minute,key,title,detail,actor});
    }

    /**
     * @summary booking For for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.s The s used by this operation.
     * @param {*} options.m The m used by this operation.
     * @param {*} options.command The command used by this operation.
     */
    static bookingFor({s, m, command}) {
        let {crew,start} = command, candidate=crewIndex[crew];
        if (!candidate || !candidate.skills.includes(m.skill)) return {error:'Choose a crew qualified for '+m.skill+'.',code:'qualification'};
        if (s.unavailable.includes(crew)) return {error:candidate.name+' is unavailable.',code:'unavailable'};
        if (!Number.isInteger(start) || start<Math.max(Shift.startLimit({s,m,c: crew}),s.minute) || start+m.duration>Shift.endLimit(s,m)) {
            return {error:'A '+m.duration+' min visit must fit inside the remaining '+fmtTime(Math.max(Shift.startLimit({s,m,c: crew}),s.minute))+'–'+fmtTime(Shift.endLimit(s,m))+' access window.',code:'window'};
        }
        let booking  = {crew,start,end:start+m.duration,pinned:false};
        let conflict = Object.values(s.tasks).find(other=>other.id!==m.id && (other.status==='planned'||other.status==='field') &&
            other.booking.crew===crew && Shift.overlaps(booking,other.booking));
        if (conflict) return {error:candidate.name+' overlaps '+Shift.mission(s,conflict.id).title+' at '+fmtTime(conflict.booking.start)+'.',code:'crew-conflict'};
        return {booking};
    }

    /**
     * @summary propose Slots for this Watchroom module.
     * @param {*} s The s used by this operation.
     * @param {*} id The id used by this operation.
     */
    static proposeSlots(s, id) {
        let m = Shift.mission(s,id);
        if (!m || s.handoff || Shift.terminal(s.tasks[id].status) || s.tasks[id].status==='field' || s.tasks[id].booking?.pinned) return [];
        return crews.flatMap(c=>{
            let openings = [];
            let first    = Math.ceil(Math.max(s.minute,Shift.startLimit({s,m,c: c.id}))/5)*5;
            for(let i=first;i+m.duration<=Shift.endLimit(s,m);i+=5){
                let result = Shift.bookingFor({s,m,command: {crew:c.id,start:i}});
                if(result.booking) {openings.push(result.booking);break}
            }
            return openings;
        }).sort((a,b)=>a.start-b.start||a.crew.localeCompare(b.crew));
    }

    /**
     * @summary apply Command for this Watchroom module.
     * @param {*} state The state used by this operation.
     * @param {*} command The command used by this operation.
     */
    static applyCommand(state, command) {
        if (!command || typeof command.type!=='string') return Shift.issue({s: state,detail: 'Unknown action.',code: 'bad-command'});
        if (command.expectedRevision!==undefined && command.expectedRevision!==state.revision) {
            return Shift.issue({s: state,detail: 'The board changed. Review the current revision before retrying.',code: 'stale-revision'});
        }
        if (state.handoff) return Shift.issue({s: state,detail: 'This shift has been handed off and is read-only.',code: 'sealed'});
        if (state.revision>=maxJournal) return Shift.issue({s: state,detail: 'The case journal reached its storage limit.',code: 'journal-limit'});
        let routine     = ['book','rebook-manual','pin','dispatch','sample'].includes(command.type);
        let firstSample = command.type==='sample'&&state.tasks[command.id]?.field?.readings.length===0;
        if(state.revision>=maxRoutine&&routine&&!firstSample) {
            return Shift.issue({s: state,detail: 'The journal is near its limit. Finish or carry the remaining visits and seal this watch.',code: 'journal-reserve'});
        }
        let s = {...state,tasks:structuredClone(state.tasks),events:[...state.events],journal:[...state.journal],
            disruptions:[...state.disruptions],unavailable:[...state.unavailable]};
        let spec = definition(s.scenario), m=Shift.mission(s,command.id), t=m?s.tasks[m.id]:null;
        let fail = (detail,code='guard')=>Shift.issue({s: state,detail,code});
        switch(command.type) {
            case 'advance': {
                if (!Number.isInteger(command.to) || command.to<=s.minute || command.to>spec.end) return fail('Advance to a later minute, up to '+fmtTime(spec.end)+'.','clock');
                let prior = s.minute;
                for(let change of spec.disruptions.filter(row=>row.at>prior&&row.at<=command.to)){
                    s.minute=change.at;
                    s.disruptions.push(change.id);
                    if(change.unavailable && !s.unavailable.includes(change.unavailable)) s.unavailable.push(change.unavailable);
                    Shift.event({s,key: change.id,title: change.title,detail: change.detail,actor: 'Scenario'});
                }
                s.minute=command.to;
                Shift.event({s,key: 'clock',title: 'Scenario clock advanced',detail: fmtTime(prior)+' → '+fmtTime(s.minute)});
                break;
            }
            case 'rebook-manual':
            case 'book': {
                if (!t || !['unplanned','planned'].includes(t.status)) return fail('Only work not yet started can be booked.');
                if (t.booking?.pinned) return fail('This visit is pinned. Release the pin before changing it.','pinned');
                let result = Shift.bookingFor({s,m,command});
                if (!result.booking) return fail(result.error,result.code);
                let old    = t.booking;
                let manual = command.type==='rebook-manual', reason=typeof command.reason==='string'?command.reason.trim():'';
                if(manual&&(!old||t.status!=='planned'))return fail('Only an existing, unstarted booking can be moved here.','no-booking');
                if(manual&&old.crew===command.crew&&old.start===command.start)return fail('That is already the committed slot.','unchanged-booking');
                if(manual&&reason.length<12)return fail('Write a decision reason of at least 12 characters.','note-required');
                t.booking=result.booking;
                t.status='planned';
                Shift.event({s,key: 'book',title: old?'Visit rescheduled':'Visit booked',detail: m.title+' · '+Shift.rowName(command.crew)+' '+fmtTime(command.start)+
                    (manual?' · '+reason.slice(0,200):'')});
                break;
            }
            case 'adopt-tide-plan': {
                if(command.baseRevision!==s.revision)return fail('The forecast was based on a different revision. Review the tide plans again.','stale-forecast');
                let prediction = tidePlans(s,command.crest), plan=prediction?.plans.find(p=>p.priority===command.priority);
                if(!plan)return fail(prediction?.blocked??'Select a valid Breakwater tide plan.','bad-tide-plan');
                if(plan.priority==='marsh'&&plan.ops.some(op=>op.id==='s-dup'&&op.kind==='carry'))
                    return fail('No safe marsh slot. Review the weir plan instead.','no-marsh-slot');
                if(prediction.oldCrest===command.crest)return fail('This crest is already in the live plan.','unchanged-forecast');
                let reason = typeof command.reason==='string'?command.reason.trim():'';
                if(reason.length<12)return fail('Explain the decision in at least 12 characters.','note-required');
                s.forecast={crest:command.crest,priority:command.priority};
                Shift.event({s,key: 'adopt-tide-plan',title: 'Tide plan released',
                    detail: fmtTime(prediction.oldCrest)+' → '+fmtTime(command.crest)+' crest · '+(command.priority==='marsh'?'Prioritize marsh evidence':'Keep the weir inspection')+' · '+reason.slice(0,200),actor: 'Dispatch'});
                for(let change of plan.ops){
                    let task = s.tasks[change.id], title=Shift.mission(s,change.id).title;
                    if(change.kind==='carry'){
                        task.status='carried';
                        task.carryReason='Tide plan · '+reason.slice(0,200);
                        Shift.event({s,key: 'carry',title: 'Visit carried forward',detail: title+' · '+task.carryReason,actor: 'Dispatch'});
                    } else if(change.kind==='move') {
                        task.booking=change.after;
                        Shift.event({s,key: 'book',title: 'Visit rescheduled',detail: title+' · '+Shift.rowName(change.after.crew)+' '+fmtTime(change.after.start),actor: 'Dispatch'});
                    }
                }
                break;
            }
            case 'publish-storm': {
                if(s.scenario!==stormglass||command.baseRevision!==s.revision||!stormWeather(command.weather))return fail('Weather draft does not match this live revision.','stale-weather');
                let reason = typeof command.reason==='string'?command.reason.trim():'';
                if(reason.length<12)return fail('Write a decision reason of at least 12 characters.','note-required');
                if(s.weather.observed&&['lead','rough','path'].some(k=>command.weather[k]!==s.weather[k]))
                    return fail('A published plan cannot rewrite observed weather. Record a new observation first.','observed-weather');
                let draft = stormDraft(s,command.weather);
                let plan  = adjustStorm({s,w: command.weather,plan: draft?.plans.find(p=>p.goal===command.goal),edit: command.edit});
                if(!plan)return fail(draft?.blocked??'That plan or adjustment is no longer valid.','invalid-storm-plan');
                let {lead,rough,path} = command.weather;
                s.weather={lead,rough,path,goal:plan.goal,...(s.weather.observed?{observed:true}:{})};
                Shift.event({s,key: 'storm-published',title: 'Storm plan published',detail: plan.goal+' · '+stormPaths.find(p=>p.id===path).label+' · '+reason.slice(0,200)});
                for(let change of plan.changes){
                    let task = s.tasks[change.id], title=Shift.mission(s,change.id).title;
                    if(change.kind==='carry'){
                        task.booking=null;
                        task.status='unplanned';
                        Shift.event({s,key: 'storm-unscheduled',title: 'Visit needs a new slot',detail: title+' · Not included in this release.',actor: 'Dispatch'});
                    }else if(change.kind==='move'||change.kind==='book'){
                        task.booking=change.after;
                        task.status='planned';
                        Shift.event({s,key: 'book',title: change.kind==='move'?'Visit rescheduled':'Visit booked',detail: title+' · '+Shift.rowName(change.after.crew)+' '+fmtTime(change.after.start)});
                    }
                }
                break;
            }
            case 'observe-storm': {
                if(s.scenario!==stormglass||!s.weather?.goal||command.baseRevision!==s.revision)return fail('Publish a storm plan and use the current watch revision.','stale-weather');
                let path = stormPaths.find(p=>p.id===command.path);
                if(!path||path.id===s.weather.path||Object.values(s.tasks).some(t=>t.status==='field'))
                    return fail('Choose a different weather track while all crews are ashore.','invalid-weather-observation');
                s.weather={...s.weather,path:path.id,observed:true};
                let affected = Shift.workQueue(s).filter(q=>q.needsReplan).length;
                Shift.event({s,key: 'storm-observed',title: 'Weather observation supersedes forecast',detail: path.label+' · '+affected+' visit'+(affected===1?'':'s')+' need replanning.',actor: 'Station desk'});
                break;
            }
            case 'pin': {
                if (!t || t.status!=='planned' || t.booking.pinned || Shift.invalidBooking({s,m,t,b:t.booking})) return fail('Only a current valid booking can be pinned.');
                t.booking.pinned=true;
                Shift.event({s,key: 'pin',title: 'Booking protected',detail: m.title+' · '+Shift.rowName(t.booking.crew)});
                break;
            }
            case 'unpin': {
                if (!t || t.status!=='planned' || !t.booking.pinned) return fail('That booking is not pinned.');
                t.booking.pinned=false;
                Shift.event({s,key: 'unpin',title: 'Booking pin released',detail: m.title});
                break;
            }
            case 'dispatch': {
                if (!t || t.status!=='planned' || Shift.invalidBooking({s,m,t,b:t.booking}) || s.minute!==t.booking.start) return fail('Dispatch at the booked start time with a valid crew and access window.');
                let other = Object.values(s.tasks).find(row=>row.status==='field'&&row.booking.crew===t.booking.crew);
                if (other) return fail('This crew is still in the field on another job.','crew-busy');
                t.status='field';
                t.field={dispatched:s.minute, readings:[], returned:null};
                Shift.event({s,key: 'dispatch',title: 'Crew dispatched',detail: m.title+' · '+Shift.rowName(t.booking.crew)});
                break;
            }
            case 'sample': {
                if (!t || t.status!=='field' || !m.reading) return fail('Choose a dispatched sampling visit.');
                if (!Shift.withinSamplingWindow(s,{...m,booking:t.booking})) return fail('The booked field window has closed. Return the crew and replan as needed.','window-closed');
                if (!Number.isFinite(command.value) || command.value<0 || command.value>20) return fail('Enter a synthetic oxygen reading from 0 to 20 mg/L.','range');
                let p = command.proof;
                if (m.instrument&&(p?.asset!==m.instrument||p.crew!==Shift.rowName(t.booking.crew)||
                    !/^L-\d+$/.test(p.loan??'')||!/^C-\d+$/.test(p.calibration??'')||!Number.isInteger(p.officeRevision)||p.officeRevision<2)) {
                    return fail('This visit needs recorded custody of its calibrated instrument.','custody');
                }
                t.field.readings.push({minute:s.minute,value:command.value,...(m.instrument?{proof:p}:{})});
                Shift.event({s,key: 'sample',title: 'Field reading logged',detail: m.title+' · '+command.value.toFixed(1)+' mg/L'+(p?' · '+p.asset+' / '+p.loan:''),actor: Shift.rowName(t.booking.crew)});
                break;
            }
            case 'return': {
                if (!t || t.status!=='field' || (m.reading && !t.field.readings.length)) return fail('A sampling visit needs at least one observation before return.');
                if (s.minute<t.booking.end) return fail('The field visit has not reached its booked end time.','visit-in-progress');
                t.status='complete';
                t.field.returned=s.minute;
                Shift.event({s,key: 'return',title: 'Crew returned',detail: m.title,actor: Shift.rowName(t.booking.crew)});
                break;
            }
            case 'return-without-sample': {
                let reason = typeof command.reason==='string'?command.reason.trim():'';
                if (!t || t.status!=='field' || !m.reading || t.field.readings.length || reason.length<12) {
                    return fail('Return an active sampling visit with no reading and explain what happened (at least 12 characters).','no-sample-reason');
                }
                if (s.minute<t.booking.end) return fail('Wait until the booked return time.','visit-in-progress');
                t.status='carried';
                t.carryReason=reason.slice(0,240);
                t.field.returned=s.minute;
                Shift.event({s,key: 'return-without-sample',title: 'Crew returned without a sample',detail: m.title+' · '+t.carryReason,actor: Shift.rowName(t.booking.crew)});
                break;
            }
            case 'clear-alert': {
                if (s.alert.status!=='open') return fail('That alert already has a decision.');
                let evidence = Shift.decisionFacts(s);
                if (!evidence.verified) return fail(evidence.reason,'evidence');
                s.alert={status:'cleared',reason:null};
                Shift.event({s,key: 'clear',title: 'North Jetty alert cleared',detail: evidence.paired?
                    'Two independently returned readings agree within '+evidence.tolerance.toFixed(1)+' mg/L.':
                    'Verified completed visit and qualifying handheld reading.',actor: 'Supervisor'});
                break;
            }
            case 'carry-task': {
                let reason = typeof command.reason==='string'?command.reason.trim():'';
                if (!t || Shift.terminal(t.status) || t.status==='field' || t.booking?.pinned || reason.length<12) return fail('Carry only non-dispatched, unpinned work with a reason of at least 12 characters.');
                t.status='carried';
                t.carryReason=reason.slice(0,240);
                Shift.event({s,key: 'carry',title: 'Visit carried forward',detail: m.title+' · '+t.carryReason,actor: 'Supervisor'});
                break;
            }
            case 'seal': {
                if (s.minute<spec.handoffAt) return fail('The shift cannot be sealed before the '+fmtTime(spec.handoffAt)+' decision point.','early-handoff');
                if (Object.values(s.tasks).some(row=>!Shift.terminal(row.status))) return fail('Return, complete or explicitly carry every visit before the handoff.','unresolved-work');
                let reason = typeof command.reason==='string'?command.reason.trim():'';
                if (reason.length<12) return fail('Write a handoff note of at least 12 characters.','note-required');
                if (s.alert.status==='open') {
                    if (!command.carryAlert) return fail('Keep the open North Jetty alert explicit in the handoff.','open-alert');
                    s.alert={status:'carried',reason:reason.slice(0,240)};
                }
                s.handoff={minute:s.minute,note:reason.slice(0,600),openAlert:s.alert.status==='carried'};
                Shift.event({s,key: 'seal',title: 'Shift sealed',detail: s.handoff.note,actor: 'Supervisor'});
                break;
            }
            default: return fail('Unknown action.','bad-command');
        }
        s.revision++;
        let journalEntry = command.type==='publish-storm'?{type:command.type,baseRevision:command.baseRevision,goal:command.goal,weather:{lead:command.weather.lead,rough:command.weather.rough,path:command.weather.path},reason:command.reason.trim().slice(0,200),...(command.edit?{edit:{id:command.edit.id,start:command.edit.start}}:{})}:command.type==='rebook-manual'?{type:command.type,id:command.id,crew:command.crew,start:command.start,reason:command.reason.trim().slice(0,200)}:command.type==='adopt-tide-plan'?{type:command.type,baseRevision:command.baseRevision,crest:command.crest,priority:command.priority,reason:command.reason.trim().slice(0,200)}:{...command};
        delete journalEntry.expectedRevision;
        s.journal.push(journalEntry);
        return {ok:true,state:s,detail:s.events.at(-1).title,code:'ok'};
    }

    /**
     * @summary replay for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.commands The commands used by this operation.
     * @param {*} options.limit The limit used by this operation.
     * @param {*} options.id The id used by this operation.
     */
    static replay({commands, limit=commands?.length, id=scenario}) {
        if (!Array.isArray(commands)||commands.length>maxJournal||!Number.isInteger(limit)||limit<0||limit>commands.length) throw new RangeError('Invalid shift journal.');
        return commands.slice(0,limit).reduce((state,entry,index)=>{
            let result = Shift.applyCommand(state,entry);
            if (!result.ok) throw new Error('Invalid command '+(index+1)+': '+result.detail);
            return result.state;
        },Shift.newShift(id));
    }
}
Neo.setupClass(Shift);

export const {newShift, withinSamplingWindow, workQueue, decisionFacts, proposeSlots, applyCommand, replay} = Shift;

export const maxJournal=640;
const maxRoutine = 460;

const crewIndex = Object.fromEntries(crews.map(row=>[row.id,row]));

/** Applies one command atomically; denials leave all state (including the audit journal) unchanged. */
