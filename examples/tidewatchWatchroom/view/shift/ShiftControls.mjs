import Component                     from '../../../../src/component/Base.mjs';
import ShiftLedger                   from '../../shift/ShiftLedger.mjs';
import Scenario, {crews, stormglass} from '../../shift/Scenario.mjs';
import Shift                         from '../../shift/Shift.mjs';
import {stormPaths}                  from '../../shift/StormModel.mjs';

import Views              from '../Views.mjs';
import ShiftControlsLogic from './ShiftControlsLogic.mjs';

/** @summary Owns the operations for ShiftControls. */

/**
 * @summary Selects shift visits and presents their dispatch controls.
 * @class Neo.examples.tidewatchWatchroom.view.shift.ShiftControls
 */
class ShiftControls extends Component {
    static config = {
        /**
         * @member {String} className
         */
        className:'Neo.examples.tidewatchWatchroom.view.shift.ShiftControls',
        /**
         * @member {Boolean} available
         * @reactive
         */
        available_:false,
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['shift-controls'],
        /**
         * @member {Array} domListeners
         */
        domListeners:[
            {click:'onAction',delegate:'.tw-action'},
            {input:'onField',delegate:'.shift-field'},
            {change:'onField',delegate:'.shift-field'}
        ],
        /**
         * @member {*} fieldVisitId
         * @reactive
         */
        fieldVisitId_:null,
        /**
         * @member {String} mode
         * @reactive
         */
        mode_:'dispatch',
        /**
         * @member {*} snapshot Latest committed ledger, used by subscribed views.
         * @reactive
         */
        snapshot_:null,
        /**
         * @member {String} storage
         * @reactive
         */
        storage_:'pending'
    };
    selected = 'j-oxy';
    reading = '';
    readingGeneration = 0;
    reason = '';
    samplingReason = '';
    report = '';
    reportTone = 'info';
    ackAlert = false;
    crewDraft = 'heron';
    timeDraft = '';

    /**
     * @summary Update the mounted view when restore makes the ledger available.
     */
    afterSetAvailable() {if (this.mounted) this.renderControls()}

    /**
     * @summary Refresh the pinned visit only in field mode.
     */
    afterSetFieldVisitId(){
        let me = this;
        if(me.mounted&&me.mode==='field')me.renderControls()}

    /**
     * @summary Defer the mode change repaint until the view is mounted.
     */
    afterSetMode() {if (this.mounted) this.renderControls()}

    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} value
     * @param {*} oldValue Previous config value.
     */
    afterSetMounted(value,oldValue) {
        super.afterSetMounted(value,oldValue);
        if (value) this.renderControls();
    }

    /**
     * @summary Clear visit-scoped inputs on a new watch or exercise, not on every revision.
     * @param {*} value    Current committed watch.
     * @param {*} oldValue Previous committed watch.
     */
    afterSetSnapshot(value,oldValue) {
        let me = this;

        if (oldValue?.watch!==undefined && (value?.watch!==oldValue.watch||value?.scenario!==oldValue.scenario)) {
            me.set({
                selected      : 'j-oxy',
                reading       : '',
                reason        : '',
                samplingReason: '',
                timeDraft     : '',
                crewDraft     : 'heron',
                ackAlert      : false,
                report        : ''
            });
            me.fire('workSelected',{id:me.selected});
        }
        if (me.mounted) me.renderControls();
    }

    /**
     * @summary Refresh the mounted status and storage-gated actions.
     */
    afterSetStorage() {if (this.mounted) this.renderControls()}

    /**
     * @summary Replace dispatch controls with the archive action once the watch is sealed.
     * @param {Object} s Current watch or drawing state.
     */
    dispatchPanel(s) {
        let me = this;

        if (s.handoff) return [ShiftControlsLogic.panel('Watch sealed',
            ShiftControlsLogic.say('This watch is read-only. Starting another preserves the sealed journal in Replay.'),
            Views.e({tag: 'blockquote',cls: 'shift-note',content: s.handoff.note}),
            Views.btn({label: 'Archive and open next watch',action: 'new-watch',cls: 'primary',attrs: {disabled:me.storage!=='local'}}))];
        let facts            = Shift.decisionFacts(s);
        let latestDisruption = s.events.findLast(row=>row.actor==='Scenario');
        let rows             = Shift.workQueue(s);
        let focus            = rows.find(row=>row.id===me.selected)??rows[0];
        let spec             = Scenario.definition(s.scenario);
        let minutes          = [...new Set([...spec.disruptions.map(change=>change.at),...rows.flatMap(row=>row.booking?[row.booking.start,row.booking.end]:[]),560,spec.end])].filter(m=>m>s.minute).sort((a,b)=>a-b);
        let slots            = Shift.proposeSlots(s,focus.id).filter(slot=>slot.crew!==focus.booking?.crew||slot.start!==focus.booking?.start);
        let crewsLine        = crews.map(crew=>Views.d('shift-crew',Views.e({tag: 'strong',cls: '',content: crew.name}),ShiftControlsLogic.say(s.unavailable.includes(crew.id)?'Unavailable':crew.role)));
        return [
            ShiftControlsLogic.panel('Clock & crews',s.scenario===stormglass?Views.d('shift-cue',
                Views.e({tag: 'strong',cls: '',content: (s.weather.observed?'Observed weather: ':'Operating forecast: ')+stormPaths.find(p=>p.id===s.weather.path).label}),
                ShiftControlsLogic.say(rows.filter(r=>r.needsReplan).length+' visits need replanning. The weather wall does not change bookings.'),
                Views.e({tag: 'a',cls: 'tw-action quiet shift-work-link',content: 'Open Stormglass planning',attrs: {href:'#/stormglass'}})):null,latestDisruption?ShiftControlsLogic.cue({label: Scenario.fmtTime(latestDisruption.minute)+' · '+latestDisruption.title,text: latestDisruption.detail,tone: 'warning'}):null,Views.d('shift-row',...minutes.slice(0,5).map(m=>Views.btn({label: '→ '+Scenario.fmtTime(m),action: 'advance:'+m})),!minutes.length?ShiftControlsLogic.say('End of watch.'):null),Views.d('shift-crews',...crewsLine)),
            ShiftControlsLogic.panel('Dispatch queue',Views.d('shift-row',...rows.map(row=>Views.btn({label: ShiftControlsLogic.name(row.station),action: 'select:'+row.id,cls: row.id===focus.id?'selected':'quiet',attrs: {'aria-pressed':String(row.id===focus.id)}}))),
                Views.e({tag: 'h3',cls: '',content: focus.title}),ShiftControlsLogic.say(Shift.statusLabel(focus)+' · '+focus.skill+' qualification · '+focus.duration+' min · access '+Scenario.fmtTime(focus.start)+'–'+Scenario.fmtTime(focus.end)),
                ShiftControlsLogic.dispatchCue({row: focus,s,slots}),
                focus.booking?ShiftControlsLogic.say(ShiftControlsLogic.formatCrew(focus.booking.crew)+' '+Scenario.fmtTime(focus.booking.start)+'–'+Scenario.fmtTime(focus.booking.end)+(focus.booking.pinned?' · pinned':'')):null,
                Views.d('shift-row',...slots.map(b=>Views.btn({label: 'Book '+ShiftControlsLogic.when(ShiftControlsLogic.formatCrew(b.crew),b.start),action: 'book:'+b.crew+':'+b.start,cls: 'primary'}))),
                !s.handoff && !['field','complete','carried'].includes(focus.status)?Views.d('shift-manual',
                    Views.d('',Views.e({tag: 'label',cls: 'field-label',content: 'Crew',attrs: {for:'tw-crew'}}),
                        Views.e({tag: 'select',cls: 'shift-field',content: crews.map(c=>Views.e({tag: 'option',cls: '',content: c.name,attrs: {value:c.id,selected:c.id===me.crewDraft}})),attrs: {id:'tw-crew',data:{field:'crew'}}})),
                    Views.d('',Views.e({tag: 'label',cls: 'field-label',content: 'Start time',attrs: {for:'tw-visit-time'}}),
                        Views.e({tag: 'input',cls: 'shift-field',content: '',attrs: {type:'time',id:'tw-visit-time',data:{field:'time'},value:me.timeDraft}})),
                    Views.btn({label: 'Try this slot',action: 'manual'})):null,
                Views.d('shift-row',
                    focus.status==='planned'?Views.btn({label: focus.booking.pinned?'Release pin':'Pin visit',action: focus.booking.pinned?'unpin':'pin'}):null,
                    focus.status==='planned'?Views.btn({label: 'Dispatch crew',action: 'dispatch',cls: !focus.problem&&s.minute===focus.booking.start?'primary':'quiet'}):null,
                    !['complete','carried','field'].includes(focus.status)?Views.btn({label: 'Carry selected visit',action: 'carry-task'}):null)),
            ShiftControlsLogic.panel('Decision & handoff',
                ShiftControlsLogic.cue({label: 'North Jetty alert: '+s.alert.status,
                    text: s.alert.status!=='open'?'The decision is recorded in the watch.':
                    facts.verified?'Qualifying observation and crew return recorded. You can clear the alert.':
                    !facts.latest?'No handheld evidence yet. A returned visit and latest reading ≥ 5.0 mg/L are required.':
                    'Latest: '+facts.latest.value.toFixed(1)+' mg/L · '+(facts.returned?'crew returned.':'crew not yet returned.'),
                    tone: s.alert.status==='open'&&!facts.verified?'warning':''}),
                ShiftControlsLogic.say((facts.remaining===0?'All visits accounted for.':facts.remaining+' visit'+(facts.remaining===1?'':'s')+' still open.')+
                    (facts.handoffTimeReached?'':' The handoff opens at '+Scenario.fmtTime(spec.handoffAt)+'.')),
                Views.d('shift-row',s.alert.status==='open'?Views.btn({label: 'Clear North Jetty alert',action: 'clear-alert'}):null,Views.btn({label: 'Seal the shift',action: 'seal',cls: 'primary'})),
                Views.e({tag: 'label',cls: 'field-label',content: 'Reason or handoff note',attrs: {for:'tw-shift-reason'}}),
                Views.e({tag: 'textarea',cls: 'shift-field',content: '',attrs: {id:'tw-shift-reason',data:{field:'reason'},rows:3,maxlength:600,value:me.reason}}),
                s.alert.status==='open'?Views.e({tag: 'label',cls: 'shift-check',content: [Views.e({tag: 'input',cls: 'shift-field',content: '',attrs: {type:'checkbox',data:{field:'carry'},checked:me.ackAlert}}),Views.e({tag: 'span',cls: '',content: 'Carry the open alert explicitly'})]}):null)
        ];
    }

    /**
     * @summary Offer input only for released visits; a direct link never opens an inactive visit for writing.
     * @param {Object} s Current watch or drawing state.
     */
    fieldPanel(s) {
        let me = this;

        let all = Shift.workQueue(s), pinned=all.find(row=>row.id===me.fieldVisitId);
        if(pinned&&pinned.status!=='field'){
            let message = pinned.status==='complete'?'The crew has already returned. No field entry is open.':
                pinned.status==='carried'?'This visit was carried. No field entry is open.':
                'Dispatch has not released this visit to a crew. No field entry is open.';
            return [ShiftControlsLogic.panel(ShiftControlsLogic.name(pinned.station),ShiftControlsLogic.say(message),
                Views.e({tag: 'a',cls: 'tw-action quiet shift-work-link',content: 'See active field work',attrs: {href:'#/field'}}))];
        }
        let rows = all.filter(row=>row.status==='field'&&(!pinned||row.id===pinned.id));
        if (!rows.length) return [ShiftControlsLogic.panel('No crew in the field',ShiftControlsLogic.say(s.handoff?'This watch has been sealed. The handset is read-only.':
            Object.values(s.tasks).some(task=>task.status==='complete')?'Return recorded. This handset will pick up the next dispatched visit.':
                'The dispatch board has not released a visit yet. A field handset shows active work only.'))];
        let focus            = rows.find(row=>row.id===me.selected)??rows[0];
        let readingId        = me.id+'-reading-'+focus.id+'-'+me.readingGeneration;
        let canReturn        = s.minute>=focus.booking.end && (!focus.reading || focus.field.readings.length>0);
        let missedSample     = focus.reading&&!focus.field.readings.length&&s.minute>=focus.booking.end;
        let noSampleReasonId = me.id+'-missing-sample-note';
        let samplingOpen     = Shift.withinSamplingWindow(s,focus);
        if (me.selected!==focus.id) {
            me.set({
                selected      : focus.id,
                reading       : '',
                samplingReason: ''
            });
        }
        return [Views.e({tag: 'section',cls: 'shift-panel field-mission',content: [
            Views.e({tag: 'h2',cls: 'field-section-label',content: 'Active field work'}),
            pinned?Views.e({tag: 'a',cls: 'tw-action quiet shift-work-link',content: 'See active field work',attrs: {href:'#/field'}}):null,
            rows.length>1?Views.d('shift-row',...rows.map(row=>Views.btn({label: ShiftControlsLogic.name(row.station),action: 'select:'+row.id,cls: row.id===focus.id?'selected':'quiet'}))):null,
            Views.e({tag: 'h3',cls: 'field-station',content: ShiftControlsLogic.name(focus.station)}),
            Views.e({tag: 'p',cls: 'field-job',content: focus.title}),
            Views.d('field-facts',Views.e({tag: 'span',cls: '',content: ShiftControlsLogic.formatCrew(focus.booking.crew)}),Views.e({tag: 'span',cls: '',content: 'Return from '+Scenario.fmtTime(focus.booking.end)})),
            focus.reading&&samplingOpen?Views.d('field-entry',
                Views.e({tag: 'label',cls: 'field-label',content: 'Handheld oxygen (mg/L)',attrs: {for:readingId}}),
                Views.e({tag: 'input',cls: 'shift-field',content: '',attrs: {id:readingId,type:'number',inputmode:'decimal',min:0,max:20,step:0.1,data:{field:'reading'},value:me.reading}}),
                Views.btn({label: 'Log observation',action: 'sample',cls: 'primary'})):null,
            focus.field.readings.length?Views.d('field-readings',Views.e({tag: 'h4',cls: '',content: 'Recorded readings'}),
                ...focus.field.readings.map(sample=>Views.d('field-reading',Views.e({tag: 'time',cls: '',content: Scenario.fmtTime(sample.minute)+' · '}),Views.e({tag: 'strong',cls: '',content: sample.value.toFixed(1)+' mg/L'})))):null,
            missedSample?Views.d('shift-gap-note',
                Views.e({tag: 'label',cls: 'field-label',content: 'Why was no sample collected?',attrs: {for:noSampleReasonId}}),
                Views.e({tag: 'textarea',cls: 'shift-field',content: '',attrs: {id:noSampleReasonId,data:{field:'samplingReason'},rows:2,maxlength:240}}),
                Views.btn({label: 'Return without a sample',action: 'return-without-sample'})):null,
            Views.d('field-return',
                ShiftControlsLogic.say(missedSample?'Record why you could not take a reading before returning.':canReturn?'All return requirements met.':
                    s.minute<focus.booking.end?'Return becomes available at '+Scenario.fmtTime(focus.booking.end)+'.':'Log an observation before returning.'),
                Views.btn({label: 'Mark crew returned',action: 'return',cls: 'quiet',attrs: {disabled:!canReturn}}))
        ]})];
    }

    /**
     * @summary Use the watch and revision stamped on the clicked control to reject stale actions.
     * @param {Object} options Click target and ancestor path carrying the stamped action.
     */
    async onAction({target,path}) {
        let me = this;

        let payload = target?.data?.action?target.data:path?.find(row=>row.data?.action)?.data;
        let action  = payload?.action;
        if (!action) return;
        let [type,a,b] = action.split(':');
        if (type==='manual') {
            let [hour,minute] = me.timeDraft.split(':').map(Number);
            [type,a,b]=['book',me.crewDraft,hour*60+minute];
        }
        if (type==='select') {
            me.selectWork(a);
        } else if (type==='new-watch' && me.available) {
            let result = await ShiftLedger.startNext({watch: Number(payload.watch),revision: Number(payload.revision),id: a,expectedScenario: payload.scenario});
            if (me.isDestroyed) return;
            me.report=result.detail;
            me.reportTone=result.ok?'info':'warning';
        } else if (me.available) {
            let command = {type,id:me.selected,expectedWatch:Number(payload.watch),expectedScenario:payload.scenario,expectedRevision:Number(payload.revision)};
            if (type==='advance') command.to=Number(a);
            if (type==='book') Object.assign(command,{crew:a,start:Number(b)});
            if (type==='sample') command.value=me.reading===''?NaN:Number(me.reading);
            if (['carry-task','seal'].includes(type)) command.reason=me.reason;
            if (type==='return-without-sample') command.reason=me.samplingReason;
            if (type==='seal') command.carryAlert=me.ackAlert;
            let result = await ShiftLedger.commit(command);
            if (me.isDestroyed) return;
            me.report=result.detail;
            me.reportTone=result.ok?'info':'warning';
            if(result.ok && type==='sample') {
                me.reading='';
                me.readingGeneration++;
            }
        }
        me.renderControls();
    }

    /**
     * @summary Keep input local until an explicit action files it.
     * @param {Object} options Input target carrying the field name and the new local draft value.
     */
    onField({target,value}) {
        let me = this;

        if (target.data?.field==='reading') me.reading=value;
        if (target.data?.field==='reason') me.reason=value;
        if (target.data?.field==='samplingReason') me.samplingReason=value;
        if (target.data?.field==='carry') me.ackAlert=target.checked;
        if (target.data?.field==='crew') me.crewDraft=value;
        if (target.data?.field==='time') me.timeDraft=value;
    }

    /**
     * @summary Stamp both views’ actions with the exact ledger snapshot they display.
     */
    renderControls() {
        let me = this;
        let s  = me.snapshot;
        if (!s||!me.available) {
            me.vdom.cn=[ShiftControlsLogic.say('Restoring the field ledger…')];
        } else {
            let header       = me.statusLine(s);
            let announcement = Views.e({tag: 'p',cls: 'shift-result '+me.reportTone+(me.report?'':' empty'),content: me.report,attrs: {role:'status','aria-atomic':'true'}});
            let body         = me.mode==='field'?me.fieldPanel(s):me.dispatchPanel(s);
            let title        = me.mode==='field'?'Field handset':Scenario.definition(s.scenario).title+' dispatch';
            let subtitle     = me.mode==='field'?'One active job at a time. The desk sees committed observations immediately.':
                'Keep the right crew, evidence and access window aligned as the tide changes.';
            let intro = Views.d('shift-intro'+(me.mode==='field'?' field-intro':''),Views.e({tag: 'span',cls: 'eyebrow',content: 'WREN ESTUARY / TRAINING SIMULATION'}),Views.e({tag: 'h1',cls: '',content: title}),me.mode==='field'?null:ShiftControlsLogic.say(subtitle));
            me.vdom.cn=(me.mode==='field'?[intro,announcement,...body,header]:[intro,header,announcement,...body]).filter(Boolean);
            ShiftControlsLogic.stampActions(me.vdom.cn,s);
        }
        me.update();
    }

    /**
     * @summary Clear the old visit’s observations and draft inputs before switching.
     * @param {String} id Stable item identifier.
     */
    selectWork(id) {
        let me = this;
        if (!Scenario.definition(me.snapshot?.scenario).mission.some(m=>m.id===id) || id===me.selected) return;
        me.set({
            selected      : id,
            reading       : '',
            reason        : '',
            samplingReason: '',
            timeDraft     : '',
            report        : ''
        });
        me.fire('workSelected',{id});
        if (me.mounted) me.renderControls();
    }

    /**
     * @summary Distinguish a local save from a saving, conflicted, or session-only watch.
     * @param {Object} s Current watch or drawing state.
     */
    statusLine(s) {
        let me = this;

        return Views.d('shift-status',
            Views.d('',Views.e({tag: 'span',cls: 'eyebrow',content: 'SIMULATED CLOCK'}),Views.e({tag: 'strong',cls: 'shift-time',content: Scenario.fmtTime(s.minute)})),
            Views.d('',Views.e({tag: 'span',cls: 'eyebrow',content: 'WATCH '+s.watch}),Views.e({tag: 'strong',cls: '',content: s.revision?'R'+s.revision:'R0'}),
                Views.e({tag: 'small',cls: 'shift-storage',content: me.storage==='local'?'Saved locally':me.storage==='saving'?'Saving…':me.storage==='conflict'?'Save conflict':'Session only'})),
            Views.d('',Views.e({tag: 'span',cls: 'eyebrow',content: 'NORTH JETTY'}),Views.e({tag: 'strong',cls: 'shift-alert-'+s.alert.status,content: s.alert.status})));
    }
}
export default Neo.setupClass(ShiftControls);
