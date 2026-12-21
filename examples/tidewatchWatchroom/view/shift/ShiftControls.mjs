import Component                                                               from '../../../../src/component/Base.mjs';
import ShiftLedger                                                             from '../../shift/ShiftLedger.mjs';
import {breakwater, crews, definition, fogline, fmtTime, scenario, stormglass} from '../../shift/Scenario.mjs';
import {decisionFacts, proposeSlots, replay, withinSamplingWindow, workQueue}  from '../../shift/Shift.mjs';
import {stormPaths}                                                            from '../../shift/StormModel.mjs';

import {btn, d, e}        from '../Views.mjs';
import ShiftControlsLogic from './ShiftControlsLogic.mjs';

/** @summary Owns the operations for ShiftControls. */

/**
 * @summary Selects shift visits and presents their dispatch controls.
 * @class Neo.examples.tidewatchWatchroom.view.shift.ShiftControls
 */
class ShiftControls extends Component {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.shift.ShiftControls',
        /**
         * @member {Boolean} available Configures available for shift controls.
         * @reactive
         */
        available_:false,
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['shift-controls'],
        /**
         * @member {Array} domListeners Configures dom listeners for shift controls.
         */
        domListeners:[
            {click:'onAction',delegate:'.tw-action'},
            {input:'onField',delegate:'.shift-field'},
            {change:'onField',delegate:'.shift-field'}
        ],
        /**
         * @member {*} fieldVisitId Configures field visit id for shift controls.
         * @reactive
         */
        fieldVisitId_:null,
        /**
         * @member {String} mode Configures mode for shift controls.
         * @reactive
         */
        mode_:'dispatch',
        /**
         * @member {*} snapshot Latest committed ledger, used by subscribed views.
         * @reactive
         */
        snapshot_:null,
        /**
         * @member {String} storage Configures storage for shift controls.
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
    position = null;
    archiveNumber = null;
    ackAlert = false;
    crewDraft = 'heron';
    timeDraft = '';

    /**
     * @summary After set available for this shift controls.
     */
    afterSetAvailable() {if (this.mounted) this.renderControls()}

    /**
     * @summary After set field visit id for this shift controls.
     */
    afterSetFieldVisitId(){
        let me = this;
        if(me.mounted&&me.mode==='field')me.renderControls()}

    /**
     * @summary After set mode for this shift controls.
     */
    afterSetMode() {if (this.mounted) this.renderControls()}

    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} value The value used by this operation.
     * @param {*} oldValue The old value used by this operation.
     */
    afterSetMounted(value,oldValue) {
        super.afterSetMounted(value,oldValue);
        if (value) this.renderControls();
    }

    /**
     * @summary After set snapshot for this shift controls.
     * @param {*} value The value used by this operation.
     * @param {*} oldValue The old value used by this operation.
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
                report        : '',
                position      : null
            });
            me.fire('workSelected',{id:me.selected});
        }
        if (me.mounted) me.renderControls();
    }

    /**
     * @summary After set storage for this shift controls.
     */
    afterSetStorage() {if (this.mounted) this.renderControls()}

    /**
     * @summary Dispatch panel for this shift controls.
     * @param {*} s The s used by this operation.
     */
    dispatchPanel(s) {
        let me = this;

        if (s.handoff) return [ShiftControlsLogic.panel('Watch sealed',
            ShiftControlsLogic.say('This watch is read-only. Starting another preserves the sealed journal in Replay.'),
            e({tag: 'blockquote',cls: 'shift-note',content: s.handoff.note}),
            d('shift-row',btn({label: 'Archive and open next watch',action: 'new-watch',cls: 'primary',attrs: {disabled:me.storage!=='local'}}),
                btn({label: s.scenario===fogline?'Archive and start King Tide':'Archive and start Fogline',action: 'new-watch:'+(s.scenario===fogline?scenario:fogline),cls: 'quiet',attrs: {disabled:me.storage!=='local'}})))];
        let facts            = decisionFacts(s);
        let latestDisruption = s.events.findLast(row=>row.actor==='Scenario');
        let rows             = workQueue(s);
        let focus            = rows.find(row=>row.id===me.selected)??rows[0];
        let tideCutoff       = rows.find(row=>row.tideLimit)?.end;
        let spec             = definition(s.scenario);
        let minutes          = [...new Set([...spec.disruptions.map(change=>change.at),...rows.flatMap(row=>row.booking?[row.booking.start,row.booking.end]:[]),560,spec.end])].filter(m=>m>s.minute).sort((a,b)=>a-b);
        let slots            = proposeSlots(s,focus.id).filter(slot=>slot.crew!==focus.booking?.crew||slot.start!==focus.booking?.start);
        let crewsLine        = crews.map(crew=>d('shift-crew',e({tag: 'strong',cls: '',content: crew.name}),ShiftControlsLogic.say(s.unavailable.includes(crew.id)?'Unavailable':crew.role)));
        return [
            ShiftControlsLogic.panel('Clock & crews',s.scenario===stormglass?d('shift-cue',
                e({tag: 'strong',cls: '',content: (s.weather.observed?'Observed weather: ':'Operating forecast: ')+stormPaths.find(p=>p.id===s.weather.path).label}),
                ShiftControlsLogic.say(rows.filter(r=>r.needsReplan).length+' visits need replanning. The weather wall does not change bookings.'),
                e({tag: 'a',cls: 'tw-action quiet shift-work-link',content: 'Open Stormglass planning',attrs: {href:'#/stormglass'}})):null,s.scenario===breakwater?d('shift-cue',
                e({tag: 'strong',cls: '',content: 'Filed crest '+fmtTime(s.forecast.crest)+' · Sedge closes '+fmtTime(tideCutoff)}),
                ShiftControlsLogic.say('The filed forecast governs access. Private Breakwater drafts never move a booking.'),
                e({tag: 'a',cls: 'tw-action quiet shift-work-link',content: 'Open tide rehearsal',attrs: {href:'#/breakwater'}})):null,latestDisruption?ShiftControlsLogic.cue({label: fmtTime(latestDisruption.minute)+' · '+latestDisruption.title,text: latestDisruption.detail,tone: 'warning'}):null,d('shift-row',...minutes.slice(0,5).map(m=>btn({label: '→ '+fmtTime(m),action: 'advance:'+m})),!minutes.length?ShiftControlsLogic.say('End of watch.'):null),d('shift-crews',...crewsLine)),
            ShiftControlsLogic.panel('Dispatch queue',d('shift-row',...rows.map(row=>btn({label: ShiftControlsLogic.name(row.station),action: 'select:'+row.id,cls: row.id===focus.id?'selected':'quiet',attrs: {'aria-pressed':String(row.id===focus.id)}}))),
                e({tag: 'h3',cls: '',content: focus.title}),ShiftControlsLogic.say(ShiftControlsLogic.status(focus)+' · '+focus.skill+' qualification · '+focus.duration+' min · access '+fmtTime(focus.start)+'–'+fmtTime(focus.end)),
                ShiftControlsLogic.dispatchCue({row: focus,s,slots}),
                focus.booking?ShiftControlsLogic.say(ShiftControlsLogic.formatCrew(focus.booking.crew)+' '+fmtTime(focus.booking.start)+'–'+fmtTime(focus.booking.end)+(focus.booking.pinned?' · pinned':'')):null,
                d('shift-row',...slots.map(b=>btn({label: 'Book '+ShiftControlsLogic.when(ShiftControlsLogic.formatCrew(b.crew),b.start),action: 'book:'+b.crew+':'+b.start,cls: 'primary'}))),
                !s.handoff && !['field','complete','carried'].includes(focus.status)?d('shift-manual',
                    d('',e({tag: 'label',cls: 'field-label',content: 'Crew',attrs: {for:'tw-crew'}}),
                        e({tag: 'select',cls: 'shift-field',content: crews.map(c=>e({tag: 'option',cls: '',content: c.name,attrs: {value:c.id,selected:c.id===me.crewDraft}})),attrs: {id:'tw-crew',data:{field:'crew'}}})),
                    d('',e({tag: 'label',cls: 'field-label',content: 'Start time',attrs: {for:'tw-visit-time'}}),
                        e({tag: 'input',cls: 'shift-field',content: '',attrs: {type:'time',id:'tw-visit-time',data:{field:'time'},value:me.timeDraft}})),
                    btn({label: 'Try this slot',action: 'manual'})):null,
                d('shift-row',
                    focus.status==='planned'?btn({label: focus.booking.pinned?'Release pin':'Pin visit',action: focus.booking.pinned?'unpin':'pin'}):null,
                    focus.status==='planned'?btn({label: 'Dispatch crew',action: 'dispatch',cls: !focus.problem&&s.minute===focus.booking.start?'primary':'quiet'}):null,
                    !['complete','carried','field'].includes(focus.status)?btn({label: 'Carry selected visit',action: 'carry-task'}):null)),
            ShiftControlsLogic.panel('Decision & handoff',
                ShiftControlsLogic.cue({label: 'North Jetty alert: '+s.alert.status,
                    text: s.alert.status!=='open'?'The decision is recorded in Replay.':
                    facts.verified?'Qualifying observation and crew return recorded. You can clear the alert.':
                    facts.paired?facts.reason:
                    !facts.latest?'No handheld evidence yet. A returned visit and latest reading ≥ 5.0 mg/L are required.':
                    'Latest: '+facts.latest.value.toFixed(1)+' mg/L · '+(facts.returned?'crew returned.':'crew not yet returned.'),
                    tone: s.alert.status==='open'&&!facts.verified?'warning':''}),
                facts.paired?d('shift-proof-pair',...[
                    ['North Jetty',facts.jetty],['Outer reference',facts.reference]
                ].map(([label,proof])=>d('shift-cue',e({tag: 'strong',cls: '',content: label}),ShiftControlsLogic.say(
                    (proof.reading?proof.reading.value.toFixed(1)+' mg/L at '+fmtTime(proof.reading.minute):'No sample')+
                    ' · '+ShiftControlsLogic.formatCrew(proof.crew)+' · '+(proof.returned?'returned':'not returned'))))):null,
                ShiftControlsLogic.say((facts.remaining===0?'All visits accounted for.':facts.remaining+' visit'+(facts.remaining===1?'':'s')+' still open.')+
                    (facts.handoffTimeReached?'':' The handoff opens at '+fmtTime(spec.handoffAt)+'.')),
                d('shift-row',s.alert.status==='open'?btn({label: 'Clear North Jetty alert',action: 'clear-alert'}):null,btn({label: 'Seal the shift',action: 'seal',cls: 'primary'}),
                    e({tag: 'a',cls: 'tw-action quiet shift-work-link',content: 'Open evidence review',attrs: {href:'#/office/paired-review'}})),
                e({tag: 'label',cls: 'field-label',content: 'Reason or handoff note',attrs: {for:'tw-shift-reason'}}),
                e({tag: 'textarea',cls: 'shift-field',content: '',attrs: {id:'tw-shift-reason',data:{field:'reason'},rows:3,maxlength:600,value:me.reason}}),
                s.alert.status==='open'?e({tag: 'label',cls: 'shift-check',content: [e({tag: 'input',cls: 'shift-field',content: '',attrs: {type:'checkbox',data:{field:'carry'},checked:me.ackAlert}}),e({tag: 'span',cls: '',content: 'Carry the open alert explicitly'})]}):null)
        ];
    }

    /**
     * @summary Field panel for this shift controls.
     * @param {*} s The s used by this operation.
     */
    fieldPanel(s) {
        let me = this;

        let all = workQueue(s), pinned=all.find(row=>row.id===me.fieldVisitId);
        if(pinned&&pinned.status!=='field'){
            let message = pinned.status==='complete'?'The crew has already returned. No field entry is open.':
                pinned.status==='carried'?'This visit was carried. No field entry is open.':
                'Dispatch has not released this visit to a crew. No field entry is open.';
            return [ShiftControlsLogic.panel(ShiftControlsLogic.name(pinned.station),ShiftControlsLogic.say(message),
                e({tag: 'a',cls: 'tw-action quiet shift-work-link',content: 'See active field work',attrs: {href:'#/field'}}))];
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
        let samplingOpen     = withinSamplingWindow(s,focus);
        if (me.selected!==focus.id) {
            me.set({
                selected      : focus.id,
                reading       : '',
                samplingReason: ''
            });
        }
        return [e({tag: 'section',cls: 'shift-panel field-mission',content: [
            e({tag: 'h2',cls: 'field-section-label',content: 'Active field work'}),
            pinned?e({tag: 'a',cls: 'tw-action quiet shift-work-link',content: 'See active field work',attrs: {href:'#/field'}}):null,
            rows.length>1?d('shift-row',...rows.map(row=>btn({label: ShiftControlsLogic.name(row.station),action: 'select:'+row.id,cls: row.id===focus.id?'selected':'quiet'}))):null,
            e({tag: 'h3',cls: 'field-station',content: ShiftControlsLogic.name(focus.station)}),
            e({tag: 'p',cls: 'field-job',content: focus.title}),
            d('field-facts',e({tag: 'span',cls: '',content: ShiftControlsLogic.formatCrew(focus.booking.crew)}),e({tag: 'span',cls: '',content: focus.tideLimit?'Planned return '+fmtTime(focus.booking.end):'Return from '+fmtTime(focus.booking.end)}),
                focus.tideLimit?e({tag: 'strong',cls: 'field-tide-cutoff',content: 'Access cutoff '+fmtTime(focus.end)}):null),
            focus.instrument?ShiftControlsLogic.rowInstrument(focus.instrument):null,
            focus.reading&&samplingOpen?d('field-entry',
                e({tag: 'label',cls: 'field-label',content: 'Handheld oxygen (mg/L)',attrs: {for:readingId}}),
                e({tag: 'input',cls: 'shift-field',content: '',attrs: {id:readingId,type:'number',inputmode:'decimal',min:0,max:20,step:0.1,data:{field:'reading'},value:me.reading}}),
                btn({label: 'Log observation',action: 'sample',cls: 'primary'})):null,
            focus.field.readings.length?d('field-readings',e({tag: 'h4',cls: '',content: 'Recorded readings'}),
                ...focus.field.readings.map(sample=>d('field-reading',e({tag: 'time',cls: '',content: fmtTime(sample.minute)+' · '}),e({tag: 'strong',cls: '',content: sample.value.toFixed(1)+' mg/L'})))):null,
            missedSample?d('shift-gap-note',
                e({tag: 'label',cls: 'field-label',content: 'Why was no sample collected?',attrs: {for:noSampleReasonId}}),
                e({tag: 'textarea',cls: 'shift-field',content: '',attrs: {id:noSampleReasonId,data:{field:'samplingReason'},rows:2,maxlength:240}}),
                btn({label: 'Return without a sample',action: 'return-without-sample'})):null,
            d('field-return',
                ShiftControlsLogic.say(missedSample?'Record why you could not take a reading before returning.':canReturn?'All return requirements met.':
                    s.minute<focus.booking.end?'Return becomes available at '+fmtTime(focus.booking.end)+'.':'Log an observation before returning.'),
                btn({label: 'Mark crew returned',action: 'return',cls: 'quiet',attrs: {disabled:!canReturn}})),
            d('shift-row field-links',e({tag: 'a',cls: 'tw-action quiet shift-work-link',content: 'Work packet',attrs: {href:'#/office/work-packets/'+focus.id}}),
                e({tag: 'a',cls: 'tw-action quiet shift-work-link',content: 'Crew check-in',attrs: {href:'#/office/check-ins/'+focus.id}}))
        ]})];
    }

    /**
     * @summary On action for this shift controls.
     * @param {Object} options Inputs for this operation.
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
        } else if (type==='replay') {
            me.position=a==='latest'?null:Number(a);
        } else if (type==='archive') {
            me.archiveNumber=a==='live'?null:Number(a);
            me.position=null;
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
     * @summary On field for this shift controls.
     * @param {Object} options Inputs for this operation.
     */
    onField({target,value}) {
        let me = this;

        if (target.data?.field==='reading') me.reading=value;
        if (target.data?.field==='reason') me.reason=value;
        if (target.data?.field==='samplingReason') me.samplingReason=value;
        if (target.data?.field==='carry') me.ackAlert=target.checked;
        if (target.data?.field==='crew') me.crewDraft=value;
        if (target.data?.field==='time') me.timeDraft=value;
        if (target.data?.field==='revision') {
            me.position=Number(value);
            me.renderControls();
        }
    }

    /**
     * @summary Render controls for this shift controls.
     */
    renderControls() {
        let me = this;
        let s  = me.snapshot;
        if (!s||!me.available) {
            me.vdom.cn=[ShiftControlsLogic.say('Restoring the field ledger…')];
        } else {
            let header       = me.statusLine(s);
            let announcement = e({tag: 'p',cls: 'shift-result '+me.reportTone+(me.report?'':' empty'),content: me.report,attrs: {role:'status','aria-atomic':'true'}});
            let body         = me.mode==='field'?me.fieldPanel(s):me.mode==='replay'?me.replayPanel(s):me.dispatchPanel(s);
            let title        = me.mode==='field'?'Field handset':me.mode==='replay'?'Replay the shift':definition(s.scenario).title+' dispatch';
            let subtitle     = me.mode==='field'?'One active job at a time. The desk sees committed observations immediately.':
                me.mode==='replay'?'Revisit earlier decisions without changing the live shift.':
                'Keep the right crew, evidence and access window aligned as the tide changes.';
            let intro = d('shift-intro'+(me.mode==='field'?' field-intro':''),e({tag: 'span',cls: 'eyebrow',content: 'WREN ESTUARY / TRAINING SIMULATION'}),e({tag: 'h1',cls: '',content: title}),me.mode==='field'?null:ShiftControlsLogic.say(subtitle));
            me.vdom.cn=(me.mode==='field'?[intro,announcement,...body,header]:[intro,header,announcement,...body]).filter(Boolean);
            ShiftControlsLogic.stampActions(me.vdom.cn,s);
        }
        me.update();
    }

    /**
     * @summary Replay panel for this shift controls.
     * @param {*} s The s used by this operation.
     */
    replayPanel(s) {
        let me = this;

        let archived   = me.archiveNumber && ShiftLedger.archiveEntry(me.archiveNumber),
              journal  = archived?.journal??s.journal,
              limit    = me.position??journal.length,
              historic = replay({commands: journal,limit: Math.min(limit,journal.length),id: archived?.scenario??(archived?scenario:s.scenario)}),
              archives = ShiftLedger.archives;
        return [
            archives.length?ShiftControlsLogic.panel('Saved watches',ShiftControlsLogic.say('Open a sealed watch without changing the new live one.'),
                d('shift-row',btn({label: 'Live watch '+s.watch,action: 'archive:live',cls: archived?'quiet':'selected',attrs: {'aria-pressed':String(!archived)}}),
                    ...archives.map(watch=>btn({label: 'Watch '+watch.number+' · '+fmtTime(watch.minute),action: 'archive:'+watch.number,
                        cls  : me.archiveNumber===watch.number?'selected':'quiet',
                        attrs: {'aria-pressed':String(me.archiveNumber===watch.number)}})))):null,
            ShiftControlsLogic.panel('Review the decision trail',ShiftControlsLogic.say(archived?'Archived watch '+me.archiveNumber+' · read-only.':'Historical frames are read-only. Live work keeps its current revision.'),
                e({tag: 'h3',cls: '',content: 'Revision '+historic.revision+' · '+fmtTime(historic.minute)}),
                historic.forecast?ShiftControlsLogic.cue({label: 'Forecast in this frame',text: 'Crest '+fmtTime(historic.forecast.crest)+' · Sedge access to '+fmtTime(workQueue(historic).find(m=>m.tideLimit).end)}):null,
                ShiftControlsLogic.say('Live: watch '+s.watch+', R'+s.revision+' at '+fmtTime(s.minute)+' · Frame: '+workQueue(historic).filter(r=>r.status==='field').length+' visits in field · alert '+historic.alert.status),
                journal.length?d('shift-scrub',e({tag: 'label',cls: 'field-label',content: 'Journal revision',attrs: {for:'tw-replay-revision'}}),
                    e({tag: 'input',cls: 'shift-field',content: '',attrs: {type:'range',id:'tw-replay-revision',min:0,max:journal.length,step:1,value:limit,data:{field:'revision'},'aria-valuetext':'Revision '+limit+' of '+journal.length}})):null,
                d('shift-row',
                    limit>0?btn({label: 'Previous decision',action: 'replay:'+(limit-1)}):null,
                    limit<journal.length?btn({label: 'Next decision',action: 'replay:'+(limit+1)}):null,
                    btn({label: 'Latest',action: 'replay:latest'})),
                d('shift-events',...historic.events.slice().reverse().map(ev=>d('shift-event',e({tag: 'time',cls: '',content: fmtTime(ev.minute)}),d('',e({tag: 'strong',cls: '',content: ev.title}),ShiftControlsLogic.say(ev.actor+' · '+ev.detail)))))),
            historic.handoff?ShiftControlsLogic.panel('Sealed handoff',ShiftControlsLogic.say(historic.handoff.note)):null
        ].filter(Boolean);
    }

    /**
     * @summary Select work for this shift controls.
     * @param {*} id The id used by this operation.
     */
    selectWork(id) {
        let me = this;
        if (!definition(me.snapshot?.scenario).mission.some(m=>m.id===id) || id===me.selected) return;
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
     * @summary Status line for this shift controls.
     * @param {*} s The s used by this operation.
     */
    statusLine(s) {
        let me = this;

        return d('shift-status',
            d('',e({tag: 'span',cls: 'eyebrow',content: 'SIMULATED CLOCK'}),e({tag: 'strong',cls: 'shift-time',content: fmtTime(s.minute)})),
            d('',e({tag: 'span',cls: 'eyebrow',content: 'WATCH '+s.watch}),e({tag: 'strong',cls: '',content: s.revision?'R'+s.revision:'R0'}),
                e({tag: 'small',cls: 'shift-storage',content: me.storage==='local'?'Saved locally':me.storage==='saving'?'Saving…':me.storage==='conflict'?'Save conflict':'Session only'})),
            d('',e({tag: 'span',cls: 'eyebrow',content: 'NORTH JETTY'}),e({tag: 'strong',cls: 'shift-alert-'+s.alert.status,content: s.alert.status})));
    }
}
export default Neo.setupClass(ShiftControls);
