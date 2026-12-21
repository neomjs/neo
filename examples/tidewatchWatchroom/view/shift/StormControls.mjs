import Component                         from '../../../../src/component/Base.mjs';
import {definition, fmtTime, stormglass} from '../../shift/Scenario.mjs';
import {workQueue}                       from '../../shift/Shift.mjs';
import {stormSpan, weatherLimits}        from '../../shift/StormModel.mjs';
import {btn, d, e}                       from '../Views.mjs';
import StormRoomLogic                    from './StormRoomLogic.mjs';
import {names}                           from './StormRoom.mjs';
import {objectives}                      from './StormRoom.mjs';

/** @summary Storm Controls for the Tidewatch Watchroom. */
class StormControls extends Component{
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.shift.StormControls',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['storm-controls'],
        /**
         * @member {Array} domListeners Configures dom listeners for storm controls.
         */
        domListeners:[{click:'onAction',delegate:'.tw-action'},{input:'onField',delegate:'.storm-reason'},{input:'onSlide',delegate:'.storm-slot-range'}]
    };
    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v The v used by this operation.
     * @param {*} o The o used by this operation.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v)this.paint()}

    /**
     * @summary Explanation for this storm controls.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.analysis The analysis used by this operation.
     * @param {*} options.plan The plan used by this operation.
     * @param {*} options.weather The weather used by this operation.
     */
    explanation({analysis, plan, weather}){
        let id = this.parent.inspectId, result=analysis?.results.find(x=>x.id===id), slot=plan?.slots[id];
        if(!result||!slot)return null;
        let copy = slot.start<result.start?'The launch cannot depart until '+fmtTime(result.start)+'. The plan starts it at '+fmtTime(slot.start)+'.':
            slot.end>result.end?'The booking returns at '+fmtTime(slot.end)+', '+(slot.end-result.end)+' minutes after access closes.':
            'The booking fits the '+fmtTime(result.start)+'–'+fmtTime(result.end)+' access window.';
        return d('storm-cell-proof',e({tag: 'strong',cls: '',content: StormRoomLogic.nameOf(weather.path)+' / '+names[id]}),e({tag: 'p',cls: '',content: copy}));
    }

    /**
     * @summary Lane for this storm controls.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.job The job used by this operation.
     * @param {*} options.plan The plan used by this operation.
     * @param {*} options.baseline The baseline used by this operation.
     * @param {*} options.weather The weather used by this operation.
     * @param {*} options.editable The editable used by this operation.
     */
    lane({job, plan, baseline, weather, editable}){
        let booking = plan.slots[job.id], old=baseline?.slots[job.id], limits=weatherLimits({m: job,w: weather,crew: booking?.crew}),
              bad   = booking&&(booking.start<limits.start||booking.end>limits.end);
        let box  = (value,cls,label)=>e({tag: 'span',cls: 'storm-bar '+cls,content: label,attrs: {style:{left:StormRoomLogic.percent(value.start)+'%',width:(StormRoomLogic.percent(value.end)-StormRoomLogic.percent(value.start))+'%'}}});
        let room = this.parent, held=(room.wall?room.live:room.base)?.tasks[job.id].booking?.pinned,
              editing=editable&&booking&&room.editId===job.id&&!held;
        return d('storm-lane'+(editing?' editing':''),
            d('storm-lane-title',e({tag: 'strong',cls: '',content: names[job.id]}),e({tag: 'span',cls: '',content: held?'PINNED · '+StormRoomLogic.bookingText(booking):StormRoomLogic.bookingText(booking)})),
            d('storm-lane-track',e({tag: 'span',cls: 'storm-closed',content: '',attrs: {style:{left:StormRoomLogic.percent(limits.end)+'%'}}}),
                e({tag: 'span',cls: 'storm-route-open',content: '',attrs: {style:{left:StormRoomLogic.percent(limits.start)+'%',width:(StormRoomLogic.percent(limits.end)-StormRoomLogic.percent(limits.start))+'%'}}}),
                old&&(old.start!==booking?.start||old.crew!==booking?.crew)?box(old,'filed',''):null,
                booking?box(booking,bad?'bad':held?'held':'proposed',''):null,
                editing?e({tag: 'input',cls: 'storm-slot-range',content: '',attrs: {type:'range',min:stormSpan.start,max:stormSpan.end,step:5,
                    value:String(room.invalidTime??booking.start),'aria-label':'Move '+names[job.id]+' start',
                    'aria-valuetext':fmtTime(room.invalidTime??booking.start)}}):null),
            d('storm-lane-meta',e({tag: 'span',cls: '',content: bad?'Misses operating access':'Access '+fmtTime(limits.start)+'–'+fmtTime(limits.end)}),
                editable&&booking&&!held&&plan.changes?.some(m=>m.id===job.id)?
                    btn({label: 'Move '+names[job.id],action: 'job:'+job.id,cls: 'storm-action',attrs: {'aria-pressed':String(this.parent.editId===job.id)}}):null));
    }

    /**
     * @summary Matrix for this storm controls.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.score The score used by this operation.
     * @param {*} options.selected The selected used by this operation.
     * @param {*} options.liveOnly The live only used by this operation.
     */
    matrix({score, selected, liveOnly}){
        let header = e({tag: 'tr',cls: '',content: [e({tag: 'th',cls: '',content: 'Weather path',attrs: {scope:'col'}}),...Object.values(names).map(n=>e({tag: 'th',cls: '',content: n,attrs: {scope:'col'}})),e({tag: 'th',cls: '',content: 'Fits',attrs: {scope:'col'}})]});
        return e({tag: 'div',cls: 'storm-matrix-wrap',content: [e({tag: 'table',cls: 'storm-matrix',content: [
            e({tag: 'caption',cls: 'storm-sr',content: liveOnly?'Filed plan tested against seven paths':'Selected draft tested against seven paths'}),
            e({tag: 'thead',cls: '',content: [header]}),
            e({tag: 'tbody',cls: '',content: score.cases.map(p=>e({tag: 'tr',cls: p.id===selected?'storm-path-selected':'',content: [
                e({tag: 'th',cls: '',content: [btn({label: StormRoomLogic.nameOf(p.id),action: 'path:'+p.id,cls: 'storm-case',attrs: {'aria-pressed':String(selected===p.id)}})],attrs: {scope:'row'}}),
                ...p.results.map(r=>e({tag: 'td',cls: r.ok?'fit':r.booked?'miss':'empty',content: [
                    r.booked?btn({label: r.ok?'Fit':'Miss',action: 'cell:'+p.id+':'+r.id,cls: 'storm-cell-btn',attrs: {'aria-label':StormRoomLogic.nameOf(p.id)+' / '+names[r.id]+' / '+(r.ok?'fits':'misses'),
                        'aria-pressed':String(this.parent.inspected===p.id&&this.parent.inspectId===r.id)}}):e({tag: 'span',cls: '',content: '—'})
                ]})),e({tag: 'td',cls: 'storm-count',content: p.count+'/5'})
            ]}))})
        ]})]});
    }

    /**
     * @summary On action for this storm controls.
     * @param {Object} options Inputs for this operation.
     */
    onAction({target,path}){this.parent.act(target?.data?.action??path?.find(row=>row.data?.action)?.data?.action)}

    /**
     * @summary On field for this storm controls.
     * @param {Object} options Inputs for this operation.
     */
    onField({value}){this.parent.reason=String(value??'')}

    /**
     * @summary On slide for this storm controls.
     * @param {Object} options Inputs for this operation.
     */
    onSlide({value}){this.parent.adjust(Number(value))}

    /**
     * @summary Updates the rendered projection from the current inputs.
     */
    paint(){
        let me = this;

        let r = me.parent,s=r?.live;
        if(!r)return;
        let yes         = s?.scenario===stormglass, ready=r.ready, stale=r.stale, draft=r.draft,
              display   = r.wall&&yes?{...s.weather,path:r.wallLook??s.weather.path}:r.weather,
              compare   = r.wall&&yes?r.wallScore:r.adjusted,
              current   = s?.weather, canPublish=!r.busy&&!stale&&r.storage==='local'&&Boolean(compare)&&!s?.handoff,
              draftRev  = r.base?.revision??0, jobs=yes?definition(stormglass).mission:[],
              focus     = jobs.find(j=>j.id===r.editId), focused=focus&&compare?.slots[focus.id],
              riskCount = yes?workQueue(s).filter(q=>q.needsReplan).length:0;
        let kicker = (n,t)=>e({tag: 'span',cls: 'storm-kicker',content: n+' / '+t});
        me.vdom.cn=[
            e({tag: 'header',cls: 'storm-head',content: [
                d('storm-mast',kicker('04','WREN ESTUARY'),e({tag: 'span',cls: 'storm-revision',content: 'WATCH '+(s?.watch??'—')+' · LIVE R'+(s?.revision??0)}),
                    !r.wall?e({tag: 'a',cls: 'storm-link',content: 'Dispatch bridge',attrs: {href:'#/dock'}}):null,
                    !r.wall?btn({label: 'Open Bridge alongside',action: 'bridge',cls: 'storm-action storm-companion'}):null,
                    r.wall?e({tag: 'a',cls: 'storm-link',content: 'Back to planning desk',attrs: {href:'#/stormglass'}}):btn({label: 'Open weather wall',action: 'wall',cls: 'storm-action'}),
                    btn({label: r.still?'Resume motion':'Pause motion',action: 'still',cls: 'storm-action',attrs: {'aria-pressed':String(r.still)}})),
                e({tag: 'h1',cls: '',content: r.wall?'Weather wall':'Stormglass'}),
                e({tag: 'p',cls: '',content: r.wall?'Inspect the filed plan against any path. This window cannot publish or change the weather.':
                    'The same watch, seven different mornings. Decide what to protect before the weather chooses for you.'}),
                yes?d('storm-jump',btn({label: 'Weather',action: 'jump:radar',cls: 'storm-action'}),btn({label: 'Case matrix',action: 'jump:resolution',cls: 'storm-action'}),
                    btn({label: 'Crew timeline',action: 'jump:timeline',cls: 'storm-action'}),!r.wall?btn({label: 'Release desk',action: 'jump:publish',cls: 'storm-action'}):null):null
            ]}),
            !yes?e({tag: 'section',cls: 'storm-launch',content: [e({tag: 'h2',cls: '',content: 'Start the Stormglass watch'}),
                e({tag: 'p',cls: '',content: 'Five visits, three crews, one protected booking. The map, timeline and weather matrix are different views of the same decision.'}),
                !r.wall?btn({label: 'Start Stormglass exercise',action: 'start',cls: 'storm-primary',attrs: {disabled:!ready||r.busy||Boolean(s?.revision)}}):
                    e({tag: 'a',cls: 'storm-link',content: 'Open planning desk',attrs: {href:'#/stormglass'}}),
                s?.revision?e({tag: 'p',cls: '',content: 'The current exercise has journal entries; seal it before changing exercises.'}):null]}):null,
            yes?e({tag: 'section',cls: 'storm-radar-head',content: [kicker('01','WEATHER MODEL'),e({tag: 'h2',cls: '',content: 'Seven ways the front can arrive'}),
                e({tag: 'p',cls: '',content: 'Illustrative terrain. Paths are test cases, not probability forecasts.'})]}):null,
            yes?d('storm-map-fallback',e({tag: 'img',cls: '',content: '',attrs: {src:'./resources/coast.svg',alt:''}})):null,
            yes?e({tag: 'section',cls: 'storm-weather-controls',content: [
                d('storm-readout',e({tag: 'span',cls: '',content: 'Inspecting '+StormRoomLogic.nameOf(r.inspected??display.path)}),e({tag: 'span',cls: '',content: 'Filed: '+StormRoomLogic.nameOf(current.path)})),
                ...(!r.wall&&!current.observed?[
                    d('storm-switch',e({tag: 'strong',cls: '',content: 'Front shift'}),...([0,5,10,20].map(v=>btn({label: v?v+' min earlier':'No shift',action: 'lead:'+v,cls: 'storm-action',attrs: {'aria-pressed':String(r.weather.lead===v)}})))),
                    d('storm-switch',e({tag: 'strong',cls: '',content: 'Outer wind'}),...(['Baseline','Stronger','Severe'].map((v,i)=>btn({label: v,action: 'rough:'+i,cls: 'storm-action',attrs: {'aria-pressed':String(r.weather.rough===i)}})))),
                    btn({label: 'Use inspected path for dispatch',action: 'basis',cls: 'storm-action',attrs: {'aria-pressed':String(r.weather.path===r.inspected),disabled:r.weather.path===r.inspected}})
                ]:[]),
                e({tag: 'p',cls: '',content: r.wall?'Only the view changes here. Plans and revisions come from the dispatch desk.':
                    current.observed?'The observed path is locked for dispatch. You can still inspect the alternatives.':
                    'Inspecting does not rebase or change the filed watch. Choose the operating path explicitly.'})
            ]}):null,
            yes?e({tag: 'section',cls: 'storm-resolution',content: [
                d('storm-subhead',d('',kicker('02',r.wall?'FILED WORK':'DECISION BOARD'),e({tag: 'h2',cls: '',content: r.wall?'What would this weather break?':'Which work survives?'})),
                    e({tag: 'span',cls: 'storm-stamp',content: r.wall?'READ ONLY':stale?'STALE DRAFT · R'+draftRev:'DRAFT BASE · R'+draftRev})),
                current?.goal?d('storm-current',e({tag: 'strong',cls: '',content: (current.observed?'Observed: ':'Filed: ')+StormRoomLogic.nameOf(current.path)}),
                    e({tag: 'span',cls: '',content: riskCount?riskCount+' visit'+(riskCount===1?' needs':'s need')+' replanning':'No live booking needs replan'}),
                    e({tag: 'a',cls: 'storm-link',content: 'Open Dispatch',attrs: {href:'#/shift'}})):null,
                stale&&!r.wall?d('storm-alert',e({tag: 'span',cls: '',content: 'Live work changed. Your draft is still pinned to the earlier revision.'}),btn({label: 'Rebase draft',action: 'rebase',cls: 'storm-primary'})):null,
                !r.wall&&draft?.blocked?e({tag: 'p',cls: 'storm-alert',content: draft.blocked}):null,
                !r.wall&&draft?.plans.length?d('storm-options',...draft.plans.map(p=>{
                    let [title,subtitle] = objectives[p.goal], held=p.changes.filter(x=>x.kind==='keep').length;
                    return d('storm-option '+(r.goal===p.goal?'selected':''),
                        btn({label: title,action: 'goal:'+p.goal,cls: 'storm-choice',attrs: {'aria-pressed':String(r.goal===p.goal)}}),e({tag: 'p',cls: '',content: subtitle}),
                        e({tag: 'strong',cls: '',content: p.score.floor+'/5 worst · '+p.score.center+'/5 operating'}),
                        e({tag: 'small',cls: '',content: held+' bookings untouched'}));
                })):null,
                compare?me.matrix({score: compare.score,selected: r.inspected??display.path,liveOnly: r.wall}):null,
                r.inspectId&&yes?e({tag: 'p',cls: 'storm-caption',content: 'Inspecting '+names[r.inspectId]+'. The reasoning below uses the '+(r.wall?'filed plan.':'selected draft, not the filed booking.')}):null,
                compare?me.explanation({analysis: compare.score.cases.find(p=>p.id===(r.inspected??display.path)),plan: compare,weather: {...display,path:r.inspected??display.path}}):null,
                compare?e({tag: 'p',cls: 'storm-caption',content: 'Fit means the scheduled interval satisfies forecast access. An unbooked visit is not a failure. The matrix shows alternatives, not odds.'}):null
            ]}):null,
            yes&&compare?e({tag: 'section',cls: 'storm-timeline',content: [
                kicker('03','CREW TIMELINE'),e({tag: 'h2',cls: '',content: 'The actual visits'}),
                e({tag: 'p',cls: '',content: 'Solid: '+(r.wall?'filed plan':'candidate')+' · Outline: earlier booking · Hatched: after access closes'}),
                d('storm-axis',...([475,505,535,565,595].map(t=>e({tag: 'span',cls: '',content: fmtTime(t)})))),
                ...jobs.map(job=>me.lane({job,plan: compare,baseline: draft?.baseline,weather: {...display,path:r.inspected??display.path},editable: !r.wall&&!stale})),
                focused&&!r.wall?d('storm-adjust',
                    e({tag: 'strong',cls: '',content: 'Drag the handle or use arrow keys to move '+names[focus.id]+' in five-minute steps.'}),
                    e({tag: 'span',cls: '',content: fmtTime(focused.start)}),
                    btn({label: 'Reset move',action: 'reset',cls: 'storm-action'}),
                    r.invalidTime!==null?e({tag: 'p',cls: 'storm-alert',content: 'That start breaks a crew or access rule under the operating forecast. It cannot be published.'}):null):null
            ]}):null,
            yes&&!r.wall&&compare?e({tag: 'section',cls: 'storm-publish',content: [
                kicker('04','AUTHORIZE'),e({tag: 'h2',cls: '',content: 'Move the watch forward'}),
                e({tag: 'label',cls: '',content: 'Release reason',attrs: {'for':'storm-reason'}}),
                e({tag: 'textarea',cls: 'storm-reason',content: '',attrs: {id:'storm-reason',rows:2,maxLength:200,value:r.reason}}),
                btn({label: 'Publish storm plan',action: 'publish',cls: 'storm-primary',attrs: {disabled:!canPublish||r.invalidTime!==null}}),
                current?.goal&&r.inspected&&r.inspected!==current.path?btn({label: 'Log '+StormRoomLogic.nameOf(r.inspected)+' observation',action: 'observe',cls: 'storm-action',attrs: {disabled:r.busy||r.storage!=='local'||Boolean(s.handoff)}}):null,
                e({tag: 'p',cls: '',content: 'Publishing changes bookings. Logging an observed path instead keeps bookings and exposes failures.'}),
                current?.observed?d('storm-receipt-actions',btn({label: 'Download watch receipt',action: 'receipt-file',cls: 'storm-action',attrs: {disabled:r.busy||r.storage!=='local'}}),
                    e({tag: 'a',cls: 'storm-link',content: 'Review a saved receipt',attrs: {href:'#/breakwater-proof'}})):null
            ]}):null,
            r.notice?e({tag: 'p',cls: 'storm-result',content: r.notice,attrs: {role:'status'}}):null
        ];
        me.update();
    }
}

export default Neo.setupClass(StormControls);
