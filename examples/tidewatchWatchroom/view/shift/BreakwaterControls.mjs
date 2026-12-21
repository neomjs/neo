import Component                                         from '../../../../src/component/Base.mjs';
import {breakwater, definition, fmtTime}                 from '../../shift/Scenario.mjs';
import {crestRange, forecastSpan, tideHeight, tidePlans} from '../../shift/TideModel.mjs';
import {btn, d, e}                                       from '../Views.mjs';
import BreakwaterRoomLogic                               from './BreakwaterRoomLogic.mjs';
import {choices}                                         from './BreakwaterRoom.mjs';
import {names}                                           from './BreakwaterRoom.mjs';
import {shifts}                                          from './BreakwaterRoom.mjs';

/** @summary Breakwater Controls for the Tidewatch Watchroom. */
class BreakwaterControls extends Component {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.shift.BreakwaterControls',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['breakwater-controls'],
        /**
         * @member {Array} domListeners Configures dom listeners for breakwater controls.
         */
        domListeners:[{click:'onAction',delegate:'.tw-action'},{input:'onNote',delegate:'.breakwater-note'},{input:'onScrub',delegate:'.breakwater-range'},{input:'onClock',delegate:'.breakwater-time-range'}]
    };
    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} value The value used by this operation.
     * @param {*} old The old used by this operation.
     */
    afterSetMounted(value,old){super.afterSetMounted(value,old);if(value)this.paint()}

    /**
     * @summary Branch for this breakwater controls.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.s The s used by this operation.
     * @param {*} options.plan The plan used by this operation.
     * @param {*} options.close The close used by this operation.
     * @param {*} options.selected The selected used by this operation.
     * @param {*} options.inactive The inactive used by this operation.
     */
    branch({s, plan, close, selected, inactive}) {
        let [letter,title,summary] = choices[plan.priority];
        let unavailable            = plan.priority==='marsh'&&plan.ops.some(op=>op.id==='s-dup'&&op.kind==='carry');
        let description            = plan.ops.length===0?'No shore bookings remain to move.':
            (plan.priority==='marsh'&&plan.ops.some(op=>op.id==='s-dup'&&op.kind==='carry'))?'No safe marsh slot. This devolves to the weir plan.':
            (plan.priority==='weir'&&plan.ops.some(op=>op.id==='w-ins'&&op.kind==='carry'))?'No safe weir slot. The inspection must carry.':summary;
        return e({tag: 'article',cls: 'breakwater-branch branch-'+plan.priority+(selected?' chosen':''),content: [
            d('breakwater-branch-top',e({tag: 'span',cls: 'breakwater-letter',content: letter}),d('',e({tag: 'h3',cls: '',content: title}),e({tag: 'p',cls: '',content: description}))),
            this.timeline({s,plan,close}),
            btn({label: selected?'Reviewing plan '+letter:'Review plan '+letter,action: 'select:'+plan.priority,cls: 'breakwater-pick',attrs: {'aria-pressed':String(selected),disabled:inactive||unavailable}})
        ]});
    }

    /**
     * @summary On action for this breakwater controls.
     * @param {Object} options Inputs for this operation.
     */
    onAction({target,path}) {this.parent.act(target?.data?.action??path?.find(x=>x.data?.action)?.data?.action)}

    /**
     * @summary On clock for this breakwater controls.
     * @param {Object} options Inputs for this operation.
     */
    onClock({value}) {this.parent.seekTime(Number(value))}

    /**
     * @summary On note for this breakwater controls.
     * @param {Object} options Inputs for this operation.
     */
    onNote({value}) {this.parent.reason=String(value??'')}

    /**
     * @summary On scrub for this breakwater controls.
     * @param {Object} options Inputs for this operation.
     */
    onScrub({value}) {this.parent.setCrest(Number(value))}

    /**
     * @summary Updates the rendered projection from the current inputs.
     */
    paint() {
        let me = this;

        let room = me.parent;
        if(!room)return;
        let {live,base,crest,priority,message,busy,stopped,previewTime,playing} = room, initialized=live?.scenario===breakwater;
        let decision                                                            = room.prediction, p=decision?.access[0], stale=room.stale;
        let sameRevision                                                        = initialized&&live?.revision===base?.revision&&live?.watch===base?.watch;
        let selectedPlan                                                        = priority&&decision?.plans.find(plan=>plan.priority===priority);
        let needsExplain                                                        = selectedPlan&&!(priority==='marsh'&&selectedPlan.ops.some(op=>op.id==='s-dup'&&op.kind==='carry'));
        let liveClose                                                           = live&&initialized?tidePlans(live,live.forecast.crest)?.access[0]?.before??null:null;
        let openAt                                                              = definition(breakwater).mission.find(m=>m.id==='s-dup').start;
        let previousRelease                                                     = live?.events.findLast(event=>event.key==='adopt-tide-plan');
        let aux                                                                 = d('breakwater-meta',e({tag: 'span',cls: 'breakwater-kicker',content: 'WREN ESTUARY / EXERCISE 03'}),
            d('breakwater-tabs',e({tag: 'span',cls: 'breakwater-live',content: 'LIVE · '+(live?'WATCH '+live.watch+' / R'+live.revision:'CONNECTING')}),
                e({tag: 'a',cls: 'breakwater-link',content: 'Review a proof',attrs: {href:'#/breakwater-proof'}}),btn({label: 'Open separate window',action: 'pop',cls: 'breakwater-minor'}),btn({label: stopped?'Resume motion':'Pause motion',action: 'motion',cls: 'breakwater-minor',attrs: {'aria-pressed':String(stopped)}})));
        let launch = initialized?null:e({tag: 'section',cls: 'breakwater-empty',content: [
            e({tag: 'span',cls: 'breakwater-kicker',content: 'BEFORE THE SURGE'}),e({tag: 'h2',cls: '',content: 'Start the Breakwater watch'}),
            e({tag: 'p',cls: '',content: 'Five ready-to-work orders, one protected booking, and an approaching surge. Try the draft without changing the shift clock.'}),
            btn({label: 'Start Breakwater exercise',action: 'begin',cls: 'breakwater-release',attrs: {disabled:busy||!room.ready||Boolean(live?.revision)}}),
            live?.revision?e({tag: 'p',cls: 'breakwater-warn',content: 'The current watch has activity. Seal it in Replay before opening Breakwater.'}):null,
            e({tag: 'a',cls: 'breakwater-link',content: 'Return to briefing',attrs: {href:'#/briefing'}})
        ]});
        me.vdom.cn=[
            e({tag: 'header',cls: 'breakwater-heading',content: [aux,e({tag: 'h1',cls: '',content: 'Breakwater'}),
                e({tag: 'p',cls: 'breakwater-deck',content: 'Rehearse a tide that hasn’t happened. Release the plan that can survive it.'})]}),
            launch,
            initialized&&base&&p?e({tag: 'section',cls: 'breakwater-forecast',content: [
                d('breakwater-forecast-top',d('',e({tag: 'span',cls: 'breakwater-kicker',content: '01 / FORECAST TO ACCESS'}),
                    e({tag: 'h2',cls: '',content: 'How early does the marsh close?'})),
                    d('breakwater-closure-readout',e({tag: 'span',cls: '',content: 'SEDGE ACCESS CLOSES'}),
                        e({tag: 's',cls: '',content: fmtTime(p.before)}),e({tag: 'strong',cls: '',content: fmtTime(p.after)}),e({tag: 'span',cls: '',content: p.after===p.before?'unchanged':Math.abs(p.after-p.before)+' min '+(p.after<p.before?'earlier':'later')}))),
            ]}):null,
            initialized&&base&&p?d('breakwater-chart-spot',e({tag: 'img',cls: 'breakwater-fallback',content: '',attrs: {src:BreakwaterRoomLogic.fallback({crest,baseline: decision.oldCrest,closure: p.after}),alt:''}})):null,
            initialized&&base&&p?e({tag: 'section',cls: 'breakwater-inputs',content: [
                d('breakwater-legend',e({tag: 'span',cls: 'live-line',content: 'Filed forecast'}),e({tag: 'span',cls: 'draft-line',content: 'Draft forecast'}),
                    e({tag: 'span',cls: 'tide-line',content: 'Sedge limit: 1.75 m'}),e({tag: 'span',cls: '',content: 'Synthetic water levels'})),
                d('breakwater-scrub',e({tag: 'label',cls: 'breakwater-scrub-label',content: 'Draft crest arrival',attrs: {'for':'breakwater-tide-slider'}}),
                    e({tag: 'output',cls: 'breakwater-crest',content: fmtTime(crest),attrs: {'for':'breakwater-tide-slider'}}),
                    e({tag: 'input',cls: 'breakwater-range',content: '',attrs: {id:'breakwater-tide-slider',type:'range',min:crestRange.start,max:crestRange.end,step:crestRange.step,
                        value:String(crest),'aria-valuetext':fmtTime(crest),disabled:busy||Boolean(live.handoff)}}),
                    d('breakwater-presets',...shifts.map(([label,value])=>btn({label,action: 'crest:'+value,cls: 'breakwater-minor',attrs: {'aria-pressed':String(value===crest),disabled:busy||Boolean(live.handoff)}})))),
                d('breakwater-time-readout',e({tag: 'span',cls: 'breakwater-kicker',content: 'REHEARSAL CLOCK'}),e({tag: 'strong',cls: '',content: fmtTime(previewTime)}),
                    e({tag: 'span',cls: previewTime>=p.after?'closed':previewTime<openAt?'':'open',content: previewTime>=p.after?'Sedge closed for this watch':previewTime<openAt?'Sedge not yet open':'Sedge access open'}),
                    e({tag: 'span',cls: '',content: tideHeight(previewTime,crest).toFixed(2)+' m'})),
                d('breakwater-scrub breakwater-clock',e({tag: 'label',cls: 'breakwater-scrub-label',content: 'Rehearsal time',attrs: {'for':'breakwater-time-slider'}}),
                    e({tag: 'input',cls: 'breakwater-time-range',content: '',attrs: {id:'breakwater-time-slider',type:'range',min:forecastSpan.start,max:forecastSpan.end,step:1,
                        value:String(previewTime),'aria-valuetext':fmtTime(previewTime)}}),
                    btn({label: playing?'Pause rehearsal':'Play rehearsal',action: 'play',cls: 'breakwater-minor'}),
                    btn({label: 'Jump to cutoff',action: 'cutoff',cls: 'breakwater-minor'}))
            ]}):null,
            initialized&&base&&p?e({tag: 'section',cls: 'breakwater-decisions',content: [
                d('breakwater-decision-head',d('',e({tag: 'span',cls: 'breakwater-kicker',content: '02 / OPERATIONAL CONSEQUENCES'}),e({tag: 'h2',cls: '',content: 'One crew, two obligations'})),
                    e({tag: 'span',cls: 'breakwater-stamp',content: (stale?'STALE DRAFT':'PRIVATE DRAFT')+' · BASE R'+base.revision})),
                stale?d('breakwater-stale',e({tag: 'p',cls: '',content: 'The live desk moved to R'+live.revision+'. Your preview is pinned at R'+base.revision+'; it cannot be released.'}),
                    btn({label: 'Rebase draft on live watch',action: 'rebase',cls: 'breakwater-release',attrs: {disabled:busy}})):null,
                decision.blocked?e({tag: 'p',cls: 'breakwater-warn',content: decision.blocked}):null,
                e({tag: 'article',cls: 'breakwater-original',content: [
                    d('breakwater-original-copy',e({tag: 'span',cls: 'breakwater-kicker',content: 'ORIGINAL BOOKINGS'}),
                        e({tag: 'strong',cls: '',content: decision.impacted.length?'The waterline breaks the plan':'No booking misses this waterline'}),
                        e({tag: 'p',cls: '',content: decision.impacted.length?'A booked return now falls after Sedge access closes. The dotted marker is the same across all three views.':'The tide constraint and remaining crew commitments still apply.'})),
                    me.timeline({s: base,plan: null,close: p.after})
                ]}),
                d('breakwater-branch-grid',...decision.plans.map(plan=>me.branch({s: base,plan,close: p.after,selected: priority===plan.priority,inactive: busy||stale}))),
                d('breakwater-protected',e({tag: 'strong',cls: '',content: 'Not on the bargaining table'}),e({tag: 'span',cls: '',
                    content: base.tasks['j-oxy'].booking?.pinned?'North Jetty is pinned at '+BreakwaterRoomLogic.bookingText(base.tasks['j-oxy'].booking)+'.':'North Jetty stays unchanged.'}),
                    e({tag: 'span',cls: '',content: 'Unrelated visits and field readings never change in a draft.'}))
            ]}):null,
            initialized&&live?.forecast?.priority?d('breakwater-receipt',e({tag: 'span',cls: 'breakwater-kicker',content: 'RELEASED TO LIVE DISPATCH'}),
                e({tag: 'strong',cls: '',content: choices[live.forecast.priority][1]+' · crest '+fmtTime(live.forecast.crest)+(liveClose===null?'':' · Sedge access to '+fmtTime(liveClose))}),
                previousRelease?e({tag: 'p',cls: 'breakwater-release-reason',content: previousRelease.detail}):null,
                d('breakwater-tabs',e({tag: 'a',cls: 'breakwater-link',content: 'Open dispatch',attrs: {href:'#/shift'}}),e({tag: 'a',cls: 'breakwater-link',content: 'Inspect audit replay',attrs: {href:'#/replay'}}),
                    btn({label: 'Download decision proof',action: 'proof-file',cls: 'breakwater-minor',attrs: {disabled:busy||room.storage!=='local'}}))):null,
            needsExplain?e({tag: 'section',cls: 'breakwater-confirm',content: [
                d('',e({tag: 'span',cls: 'breakwater-kicker',content: '03 / RELEASE PLAYBOOK '+choices[priority][0]}),
                    e({tag: 'h2',cls: '',content: 'Publish one choice'}),e({tag: 'p',cls: '',content: 'Your preview is isolated. Release writes one guarded decision to the shared watch and records your reason.'})),
                d('breakwater-note-group',e({tag: 'label',cls: '',content: 'Reason for dispatch',attrs: {'for':'breakwater-reason'}}),
                    e({tag: 'textarea',cls: 'breakwater-note',content: '',attrs: {id:'breakwater-reason',value:room.reason,rows:2,maxLength:200,placeholder:'Why this tradeoff?'}}),
                    btn({label: 'Release plan '+choices[priority][0],action: 'commit',cls: 'breakwater-release',attrs: {disabled:!sameRevision||busy||stale||crest===decision.oldCrest||live.handoff||room.storage!=='local'}}))
            ]}):null,
            message?e({tag: 'p',cls: 'breakwater-message',content: message,attrs: {role:'status'}}):null,
            initialized&&live?.handoff?e({tag: 'p',cls: 'breakwater-message',content: 'This watch is sealed. Review its committed decisions in Replay.'}):null
        ];
        me.update();
    }

    /**
     * @summary Timeline for this breakwater controls.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.s The s used by this operation.
     * @param {*} options.plan The plan used by this operation.
     * @param {*} options.close The close used by this operation.
     */
    timeline({s, plan, close}) {
        let minute = this.parent.previewTime;
        let rows   = ['s-dup','w-ins'].map(id=>{
            let op      = plan?.ops.find(item=>item.id===id);
            let task    = s.tasks[id], booking=op?op.after:task.booking;
            let carried = op?.kind==='carry'||task.status==='carried';
            let danger  = id==='s-dup'&&booking&&booking.end>close&&!carried;
            let start   = booking?BreakwaterRoomLogic.pos(booking.start):0, finish=booking?BreakwaterRoomLogic.pos(booking.end):0;
            let phase   = carried?'Carried':!booking?'Unscheduled':minute<booking.start?'Waiting':minute>=booking.end?'Return due':danger&&minute>=close?'Over access limit':'In field';
            return d('breakwater-rail-row',
                d('breakwater-rail-copy',e({tag: 'strong',cls: '',content: names[id]}),e({tag: 'span',cls: '',content: carried?'Carry to next watch':BreakwaterRoomLogic.bookingText(booking)})),
                d('breakwater-rail',e({tag: 'span',cls: 'breakwater-rail-zero',content: ''}),
                    e({tag: 'span',cls: 'breakwater-playhead',content: '',attrs: {style:{left:BreakwaterRoomLogic.pos(minute)+'%'},'aria-hidden':'true'}}),id==='s-dup'?e({tag: 'span',cls: 'breakwater-closure',content: '',attrs: {style:{left:BreakwaterRoomLogic.pos(close)+'%'},'aria-hidden':'true'}}):null,
                    booking&&!carried?e({tag: 'span',cls: 'breakwater-slot '+(danger?'conflict':op?.kind==='move'?'moved':''),content: '',attrs: {style:{left:start+'%',width:(finish-start)+'%'},'aria-hidden':'true'}}):null,
                    carried?e({tag: 'span',cls: 'breakwater-carry-mark',content: 'CARRY',attrs: {'aria-hidden':'true'}}):null),
                d('breakwater-phase '+(phase==='Over access limit'?'unsafe':phase==='In field'?'afield':''),e({tag: 'span',cls: '',content: phase})));
        });
        return d('breakwater-timeline',...rows,d('breakwater-axis',...[480,525,570,615].map(t=>e({tag: 'span',cls: '',content: fmtTime(t),attrs: {style:{left:BreakwaterRoomLogic.pos(t)+'%'}}}))));
    }
}

export default Neo.setupClass(BreakwaterControls);
