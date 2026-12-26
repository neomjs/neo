import Component               from '../../../../src/component/Base.mjs';
import Scenario, {stormglass}  from '../../shift/Scenario.mjs';
import Shift                   from '../../shift/Shift.mjs';
import StormModel, {stormSpan} from '../../shift/StormModel.mjs';
import Views                   from '../Views.mjs';
import StormRoomLogic          from './StormRoomLogic.mjs';
import {names}                 from './StormRoom.mjs';
import {objectives}            from './StormRoom.mjs';

/** @summary Storm Controls for the Tidewatch Watchroom. */
class StormControls extends Component{
    static config={
        /**
         * @member {String} className
         */
        className:'Neo.examples.tidewatchWatchroom.view.shift.StormControls',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['storm-controls'],
        /**
         * @member {Array} domListeners
         */
        domListeners:[{click:'onAction',delegate:'.tw-action'},{input:'onField',delegate:'.storm-reason'},{input:'onSlide',delegate:'.storm-slot-range'}]
    };
    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v
     * @param {*} o Previous mounted value.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v)this.paint()}

    /**
     * @summary Keep the panel's DOM nodes through a repaint: a drag of the time slider goes on, a pressed button keeps the focus.
     * @protected
     */
    ensureStableIds(){
        super.ensureStableIds();
        this.nameNodes(this.vdom)
    }

    /**
     * @summary Show how the selected booking meets or misses the weather-adjusted access window.
     * @param {Object} options Weather path, score row and planned slots used to explain the selected visit.
     */
    explanation({analysis, plan, weather}){
        let id = this.parent.inspectId, result=analysis?.results.find(x=>x.id===id), slot=plan?.slots[id];
        if(!result||!slot)return null;
        let copy = slot.start<result.start?'The launch cannot depart until '+Scenario.fmtTime(result.start)+'. The plan starts it at '+Scenario.fmtTime(slot.start)+'.':
            slot.end>result.end?'The booking returns at '+Scenario.fmtTime(slot.end)+', '+(slot.end-result.end)+' minutes after access closes.':
            'The booking fits the '+Scenario.fmtTime(result.start)+'–'+Scenario.fmtTime(result.end)+' access window.';
        return Views.d('storm-cell-proof',Views.e({tag: 'strong',cls: '',content: StormRoomLogic.nameOf(weather.path)+' / '+names[id]}),Views.e({tag: 'p',cls: '',content: copy}));
    }

    /**
     * @summary Keep pinned bookings visible for comparison without enabling their time editor.
     * @param {Object} options Visit, proposed and baseline plans, weather, and permission to edit.
     */
    lane({job, plan, baseline, weather, editable}){
        let me      = this,
            booking = plan.slots[job.id], old=baseline?.slots[job.id], limits=StormModel.weatherLimits({m: job,w: weather,crew: booking?.crew}),
              bad   = booking&&(booking.start<limits.start||booking.end>limits.end);
        let box  = (value,cls,label)=>Views.e({tag: 'span',cls: 'storm-bar '+cls,content: label,attrs: {style:{left:StormRoomLogic.percent(value.start)+'%',width:(StormRoomLogic.percent(value.end)-StormRoomLogic.percent(value.start))+'%'}}});
        let room = me.parent, held=(room.wall?room.live:room.base)?.tasks[job.id].booking?.pinned,
              editing=editable&&booking&&room.editId===job.id&&!held;
        return Views.d('storm-lane'+(editing?' editing':''),
            Views.d('storm-lane-title',Views.e({tag: 'strong',cls: '',content: names[job.id]}),Views.e({tag: 'span',cls: '',content: held?'PINNED · '+StormRoomLogic.bookingText(booking):StormRoomLogic.bookingText(booking)})),
            Views.d('storm-lane-track',Views.e({tag: 'span',cls: 'storm-closed',content: '',attrs: {style:{left:StormRoomLogic.percent(limits.end)+'%'}}}),
                Views.e({tag: 'span',cls: 'storm-route-open',content: '',attrs: {style:{left:StormRoomLogic.percent(limits.start)+'%',width:(StormRoomLogic.percent(limits.end)-StormRoomLogic.percent(limits.start))+'%'}}}),
                old&&(old.start!==booking?.start||old.crew!==booking?.crew)?box(old,'filed',''):null,
                booking?box(booking,bad?'bad':held?'held':'proposed',''):null,
                editing?Views.e({tag: 'input',cls: 'storm-slot-range',content: '',attrs: {type:'range',id:me.id+'-slot-'+job.id,min:stormSpan.start,max:stormSpan.end,step:5,
                    value:String(room.invalidTime??booking.start),'aria-label':'Move '+names[job.id]+' start',
                    'aria-valuetext':Scenario.fmtTime(room.invalidTime??booking.start)}}):null),
            Views.d('storm-lane-meta',Views.e({tag: 'span',cls: '',content: bad?'Misses operating access':'Access '+Scenario.fmtTime(limits.start)+'–'+Scenario.fmtTime(limits.end)}),
                editable&&booking&&!held&&plan.changes?.some(m=>m.id===job.id)?
                    Views.btn({label: 'Move '+names[job.id],action: 'job:'+job.id,cls: 'storm-action',attrs: {'aria-pressed':String(me.parent.editId===job.id)}}):null));
    }

    /**
     * @summary Mark unscheduled visits separately from bookings that miss the tested path.
     * @param {Object} options Scenario score, inspected path and whether to show the committed plan.
     */
    matrix({score, selected, liveOnly}){
        let header = Views.e({tag: 'tr',cls: '',content: [Views.e({tag: 'th',cls: '',content: 'Weather path',attrs: {scope:'col'}}),...Object.values(names).map(n=>Views.e({tag: 'th',cls: '',content: n,attrs: {scope:'col'}})),Views.e({tag: 'th',cls: '',content: 'Fits',attrs: {scope:'col'}})]});
        return Views.e({tag: 'div',cls: 'storm-matrix-wrap',content: [Views.e({tag: 'table',cls: 'storm-matrix',content: [
            Views.e({tag: 'caption',cls: 'storm-sr',content: liveOnly?'Filed plan tested against seven paths':'Selected draft tested against seven paths'}),
            Views.e({tag: 'thead',cls: '',content: [header]}),
            Views.e({tag: 'tbody',cls: '',content: score.cases.map(p=>Views.e({tag: 'tr',cls: p.id===selected?'storm-path-selected':'',content: [
                Views.e({tag: 'th',cls: '',content: [Views.btn({label: StormRoomLogic.nameOf(p.id),action: 'path:'+p.id,cls: 'storm-case',attrs: {'aria-pressed':String(selected===p.id)}})],attrs: {scope:'row'}}),
                ...p.results.map(r=>Views.e({tag: 'td',cls: r.ok?'fit':r.booked?'miss':'empty',content: [
                    r.booked?Views.btn({label: r.ok?'Fit':'Miss',action: 'cell:'+p.id+':'+r.id,cls: 'storm-cell-btn',attrs: {'aria-label':StormRoomLogic.nameOf(p.id)+' / '+names[r.id]+' / '+(r.ok?'fits':'misses'),
                        'aria-pressed':String(this.parent.inspected===p.id&&this.parent.inspectId===r.id)}}):Views.e({tag: 'span',cls: '',content: '—'})
                ]})),Views.e({tag: 'td',cls: 'storm-count',content: p.count+'/5'})
            ]}))})
        ]})]});
    }

    /**
     * @summary Name the nodes below a named one by their place. A node with an id of its own keeps it.
     * @param {Object} node
     */
    nameNodes(node){
        node.cn?.forEach((child, index) => {
            if (child) {
                child.id ??= node.id + '-' + index;
                this.nameNodes(child)
            }
        })
    }

    /**
     * @param {Object} options Delegated event target and ancestor path carrying the action.
     */
    onAction({target,path}){this.parent.act(target?.data?.action??path?.find(row=>row.data?.action)?.data?.action)}

    /**
     * @param {Object} options Input event containing the draft reason.
     */
    onField({value}){this.parent.reason=String(value??'')}

    /**
     * @param {Object} options Native range event carrying the proposed UTC minute.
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
              draftRev  = r.base?.revision??0, jobs=yes?Scenario.definition(stormglass).mission:[],
              focus     = jobs.find(j=>j.id===r.editId), focused=focus&&compare?.slots[focus.id],
              riskCount = yes?Shift.workQueue(s).filter(q=>q.needsReplan).length:0;
        let kicker = (n,t)=>Views.e({tag: 'span',cls: 'storm-kicker',content: n+' / '+t});
        me.vdom.cn=[
            Views.e({tag: 'header',cls: 'storm-head',content: [
                Views.d('storm-mast',kicker('04','WREN ESTUARY'),Views.e({tag: 'span',cls: 'storm-revision',content: 'WATCH '+(s?.watch??'—')+' · LIVE R'+(s?.revision??0)}),
                    !r.wall?Views.e({tag: 'a',cls: 'storm-link',content: 'Dispatch bridge',attrs: {href:'#/dock'}}):null,
                    !r.wall?Views.btn({label: 'Open Bridge alongside',action: 'bridge',cls: 'storm-action storm-companion'}):null,
                    r.wall?Views.e({tag: 'a',cls: 'storm-link',content: 'Back to planning desk',attrs: {href:'#/stormglass'}}):Views.btn({label: 'Open weather wall',action: 'wall',cls: 'storm-action'}),
                    Views.btn({label: r.still?'Resume motion':'Pause motion',action: 'still',cls: 'storm-action',attrs: {'aria-pressed':String(r.still)}})),
                Views.e({tag: 'h1',cls: '',content: r.wall?'Weather wall':'Stormglass'}),
                Views.e({tag: 'p',cls: '',content: r.wall?'Inspect the filed plan against any path. This window cannot publish or change the weather.':
                    'The same watch, seven different mornings. Decide what to protect before the weather chooses for you.'}),
                yes?Views.d('storm-jump',Views.btn({label: 'Weather',action: 'jump:radar',cls: 'storm-action'}),Views.btn({label: 'Case matrix',action: 'jump:resolution',cls: 'storm-action'}),
                    Views.btn({label: 'Crew timeline',action: 'jump:timeline',cls: 'storm-action'}),!r.wall?Views.btn({label: 'Release desk',action: 'jump:publish',cls: 'storm-action'}):null):null
            ]}),
            !yes?Views.e({tag: 'section',cls: 'storm-launch',content: [Views.e({tag: 'h2',cls: '',content: 'Start the Stormglass watch'}),
                Views.e({tag: 'p',cls: '',content: 'Five visits, three crews, one protected booking. The map, timeline and weather matrix are different views of the same decision.'}),
                !r.wall?Views.btn({label: 'Start Stormglass exercise',action: 'start',cls: 'storm-primary',attrs: {disabled:!ready||r.busy||Boolean(s?.revision)}}):
                    Views.e({tag: 'a',cls: 'storm-link',content: 'Open planning desk',attrs: {href:'#/stormglass'}}),
                s?.revision?Views.e({tag: 'p',cls: '',content: 'The current exercise has journal entries; seal it before changing exercises.'}):null]}):null,
            yes?Views.e({tag: 'section',cls: 'storm-radar-head',content: [kicker('01','WEATHER MODEL'),Views.e({tag: 'h2',cls: '',content: 'Seven ways the front can arrive'}),
                Views.e({tag: 'p',cls: '',content: 'Illustrative terrain. Paths are test cases, not probability forecasts.'})]}):null,
            yes?Views.d('storm-map-fallback',Views.e({tag: 'img',cls: '',content: '',attrs: {src:'./resources/coast.svg',alt:''}})):null,
            yes?Views.e({tag: 'section',cls: 'storm-weather-controls',content: [
                Views.d('storm-readout',Views.e({tag: 'span',cls: '',content: 'Inspecting '+StormRoomLogic.nameOf(r.inspected??display.path)}),Views.e({tag: 'span',cls: '',content: 'Filed: '+StormRoomLogic.nameOf(current.path)})),
                ...(!r.wall&&!current.observed?[
                    Views.d('storm-switch',Views.e({tag: 'strong',cls: '',content: 'Front shift'}),...([0,5,10,20].map(v=>Views.btn({label: v?v+' min earlier':'No shift',action: 'lead:'+v,cls: 'storm-action',attrs: {'aria-pressed':String(r.weather.lead===v)}})))),
                    Views.d('storm-switch',Views.e({tag: 'strong',cls: '',content: 'Outer wind'}),...(['Baseline','Stronger','Severe'].map((v,i)=>Views.btn({label: v,action: 'rough:'+i,cls: 'storm-action',attrs: {'aria-pressed':String(r.weather.rough===i)}})))),
                    Views.btn({label: 'Use inspected path for dispatch',action: 'basis',cls: 'storm-action',attrs: {'aria-pressed':String(r.weather.path===r.inspected),disabled:r.weather.path===r.inspected}})
                ]:[]),
                Views.e({tag: 'p',cls: '',content: r.wall?'Only the view changes here. Plans and revisions come from the dispatch desk.':
                    current.observed?'The observed path is locked for dispatch. You can still inspect the alternatives.':
                    'Inspecting does not rebase or change the filed watch. Choose the operating path explicitly.'})
            ]}):null,
            yes?Views.e({tag: 'section',cls: 'storm-resolution',content: [
                Views.d('storm-subhead',Views.d('',kicker('02',r.wall?'FILED WORK':'DECISION BOARD'),Views.e({tag: 'h2',cls: '',content: r.wall?'What would this weather break?':'Which work survives?'})),
                    Views.e({tag: 'span',cls: 'storm-stamp',content: r.wall?'READ ONLY':stale?'STALE DRAFT · R'+draftRev:'DRAFT BASE · R'+draftRev})),
                current?.goal?Views.d('storm-current',Views.e({tag: 'strong',cls: '',content: (current.observed?'Observed: ':'Filed: ')+StormRoomLogic.nameOf(current.path)}),
                    Views.e({tag: 'span',cls: '',content: riskCount?riskCount+' visit'+(riskCount===1?' needs':'s need')+' replanning':'No live booking needs replan'}),
                    Views.e({tag: 'a',cls: 'storm-link',content: 'Open Dispatch',attrs: {href:'#/shift'}})):null,
                stale&&!r.wall?Views.d('storm-alert',Views.e({tag: 'span',cls: '',content: 'Live work changed. Your draft is still pinned to the earlier revision.'}),Views.btn({label: 'Rebase draft',action: 'rebase',cls: 'storm-primary'})):null,
                !r.wall&&draft?.blocked?Views.e({tag: 'p',cls: 'storm-alert',content: draft.blocked}):null,
                !r.wall&&draft?.plans.length?Views.d('storm-options',...draft.plans.map(p=>{
                    let [title,subtitle] = objectives[p.goal], held=p.changes.filter(x=>x.kind==='keep').length;
                    return Views.d('storm-option '+(r.goal===p.goal?'selected':''),
                        Views.btn({label: title,action: 'goal:'+p.goal,cls: 'storm-choice',attrs: {'aria-pressed':String(r.goal===p.goal)}}),Views.e({tag: 'p',cls: '',content: subtitle}),
                        Views.e({tag: 'strong',cls: '',content: p.score.floor+'/5 worst · '+p.score.center+'/5 operating'}),
                        Views.e({tag: 'small',cls: '',content: held+' bookings untouched'}));
                })):null,
                compare?me.matrix({score: compare.score,selected: r.inspected??display.path,liveOnly: r.wall}):null,
                r.inspectId&&yes?Views.e({tag: 'p',cls: 'storm-caption',content: 'Inspecting '+names[r.inspectId]+'. The reasoning below uses the '+(r.wall?'filed plan.':'selected draft, not the filed booking.')}):null,
                compare?me.explanation({analysis: compare.score.cases.find(p=>p.id===(r.inspected??display.path)),plan: compare,weather: {...display,path:r.inspected??display.path}}):null,
                compare?Views.e({tag: 'p',cls: 'storm-caption',content: 'Fit means the scheduled interval satisfies forecast access. An unbooked visit is not a failure. The matrix shows alternatives, not odds.'}):null
            ]}):null,
            yes&&compare?Views.e({tag: 'section',cls: 'storm-timeline',content: [
                kicker('03','CREW TIMELINE'),Views.e({tag: 'h2',cls: '',content: 'The actual visits'}),
                Views.e({tag: 'p',cls: '',content: 'Solid: '+(r.wall?'filed plan':'candidate')+' · Outline: earlier booking · Hatched: after access closes'}),
                Views.d('storm-axis',...([475,505,535,565,595].map(t=>Views.e({tag: 'span',cls: '',content: Scenario.fmtTime(t)})))),
                ...jobs.map(job=>me.lane({job,plan: compare,baseline: draft?.baseline,weather: {...display,path:r.inspected??display.path},editable: !r.wall&&!stale})),
                focused&&!r.wall?Views.d('storm-adjust',
                    Views.e({tag: 'strong',cls: '',content: 'Drag the handle or use arrow keys to move '+names[focus.id]+' in five-minute steps.'}),
                    Views.e({tag: 'span',cls: '',content: Scenario.fmtTime(focused.start)}),
                    Views.btn({label: 'Reset move',action: 'reset',cls: 'storm-action'}),
                    r.invalidTime!==null?Views.e({tag: 'p',cls: 'storm-alert',content: 'That start breaks a crew or access rule under the operating forecast. It cannot be published.'}):null):null
            ]}):null,
            yes&&!r.wall&&compare?Views.e({tag: 'section',cls: 'storm-publish',content: [
                kicker('04','AUTHORIZE'),Views.e({tag: 'h2',cls: '',content: 'Move the watch forward'}),
                Views.e({tag: 'label',cls: '',content: 'Release reason',attrs: {'for':'storm-reason'}}),
                Views.e({tag: 'textarea',cls: 'storm-reason',content: '',attrs: {id:'storm-reason',rows:2,maxLength:200,value:r.reason}}),
                Views.btn({label: 'Publish storm plan',action: 'publish',cls: 'storm-primary',attrs: {disabled:!canPublish||r.invalidTime!==null}}),
                current?.goal&&r.inspected&&r.inspected!==current.path?Views.btn({label: 'Log '+StormRoomLogic.nameOf(r.inspected)+' observation',action: 'observe',cls: 'storm-action',attrs: {disabled:r.busy||r.storage!=='local'||Boolean(s.handoff)}}):null,
                Views.e({tag: 'p',cls: '',content: 'Publishing changes bookings. Logging an observed path instead keeps bookings and exposes failures.'})
            ]}):null,
            r.notice?Views.e({tag: 'p',cls: 'storm-result',content: r.notice,attrs: {role:'status'}}):null
        ];
        me.update();
    }
}

export default Neo.setupClass(StormControls);
