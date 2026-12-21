import WatchroomBase                                                                                                 from '../../../../src/core/Base.mjs';
import {definition,fmtTime}                                                                                          from '../../shift/Scenario.mjs';
import {decisionFacts,replay,workQueue}                                                                              from '../../shift/Shift.mjs';
import {assetState}                                                                                                  from '../../office/Office.mjs';
import {assets}                                                                                                      from '../../office/Directory.mjs';
import {badge, button, card, columns, e, empty, field, link, metric, options, row, select, stat, table, text, tiles} from './Ui.mjs';

/** @summary Owns the operations for Governance. */
class Governance extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.view.office.Governance'
    };

    /**
     * @summary archived Rows for this Watchroom module.
     * @param {*} c The c used by this operation.
     */
    static archivedRows(c) {return ([...c.archives.map(entry=>({...entry,active:false})),
    {number:c.shift.watch,scenario:c.shift.scenario,minute:c.shift.handoff?.minute,alert:c.shift.alert.status,
        revision:c.shift.revision,note:c.shift.handoff?.note,active:true}])}
}
Neo.setupClass(Governance);

export const views={
    'review-inbox'(c) {
        const {shift,office} = c, recent=office.review.findLast(row=>row.watch===shift.watch);
        return [
            columns(
                card('Handoff disposition',row({title: 'Readiness',copy: shift.handoff?'Sealed with a published handoff note.':'The live case has not been sealed.',
                    tail: stat(shift.handoff?'Ready':'Blocked')}),
                    shift.handoff?e({tag: 'blockquote',cls: 'office-quote',content: shift.handoff.note}):link({route: 'shift',label: 'Open live Dispatch'}),
                    row({title: 'Latest office review',copy: recent?.note??'No supervisor decision yet.',tail: stat(recent?.decision??'Pending')})),
                card('Record supervisor review',text('Accept only after Dispatch seals. An escalation records concern without altering the shift.'),
                    c.form({key: 'review',command: 'review',label: 'Record supervisor decision',fields: [
                        select({key: 'value',label: 'Disposition',options: options(['Accept','Escalate'])}),field({key: 'detail',label: 'Reason or acceptance note',type: 'textarea'})
                    ]}))),
            card('Prior reviews',table({caption: 'Supervisor decisions',headers: ['Review','Watch','Time','Disposition','Reason'],
                rows: office.review.slice().reverse().map(row=>[row.id,row.watch,fmtTime(row.minute),stat(row.decision),row.note])}))
        ];
    },
    'handoff-library'(c) {
        const rows = Governance.archivedRows(c), entry=rows.find(row=>String(row.number)===c.picked)??rows.at(-1);
        return [
            card('Browse watches',c.pick(rows.map(row=>[String(row.number),'Watch '+row.number]),String(entry.number))),
            columns(
                card('Watch '+entry.number+' · '+definition(entry.scenario).title,
                    row({title: 'Handoff time',copy: entry.minute?fmtTime(entry.minute):'Not sealed',tail: stat(entry.active?'Live watch':'Archived')}),
                    row({title: 'Alert disposition',copy: entry.note?'Recorded at seal':'Current decision',tail: stat(entry.alert)}),
                    entry.note?e({tag: 'blockquote',cls: 'office-quote',content: entry.note}):empty('The live case has not been handed off.'),
                    entry.note?button({label: 'Download handoff JSON',action: 'download-watch',attrs: {data:{action:'download-watch',id:entry.number}}}):null,
                    link({route: entry.active?'replay':'replay/watch/'+entry.number,label: entry.active?'Replay live case':'Replay this archive'})),
                card('Watch library',table({caption: 'Handoff library',headers: ['Watch','Exercise','Handoff','Alert'],rows: rows.map(row=>[
                    String(row.number),definition(row.scenario).title,row.minute?fmtTime(row.minute):'—',stat(row.alert)
                ])})))
        ];
    },
    'run-comparison'(c) {
        const rows = Governance.archivedRows(c), data=rows.map(row=>{
            const saved = !row.active?c.archive(row.number):null;
            const state = saved?replay({commands: saved.journal,limit: undefined,id: saved.scenario}):c.shift;
            const queue = workQueue(state), gates=decisionFacts(state);
            return [String(row.number)+(row.active?' (live)':''),definition(row.scenario).title,state.revision,
                queue.filter(task=>task.status==='complete').length,queue.filter(task=>task.status==='carried').length,
                state.events.filter(event=>event.key==='sample').length,stat(state.alert.status),gates.verified?'Sufficient':'Not sufficient'];
        });
        return [
            tiles(metric({label: 'Sealed archives',value: c.archives.length,detail: 'Stored on this browser'}),metric({label: 'Live revision',value: c.shift.revision,detail: 'One active practice case'}),
                metric({label: 'Exercise families',value: '2',detail: 'Single-source and paired evidence'})),
            card('Compare decisions, not scores',text('A carried case can be the correct outcome. This table compares factual results and does not rank operators.'),
                table({caption: 'Watch comparison',headers: ['Watch','Exercise','Revisions','Returned','Carried','Samples','Alert','Evidence'],rows: data})),
            card('Inspect the underlying journals',link({route: 'office/handoff-library',label: 'Open the handoff library'}),link({route: 'replay',label: 'Open Replay'}))
        ];
    },
    'audit-log'(c) {
        const query = (c.query??c.picked??'').trim().toLowerCase(), fields=[
            ...c.shift.events.map(row=>({id:'S-'+row.number,minute:row.minute,watch:c.shift.watch,
                actor:row.actor,summary:row.title,note:row.detail,source:'Dispatch'})),
            ...c.office.audit.map(row=>({...row,source:'Office'}))
        ].sort((a,b)=>b.watch-a.watch||b.minute-a.minute);
        const shown = fields.filter(row=>[row.id,row.actor,row.summary,row.source,row.note].join(' ').toLowerCase().includes(query));
        return [
            tiles(metric({label: 'Dispatch events',value: c.shift.events.length,detail: 'Live shift only'}),metric({label: 'Office actions',value: c.office.audit.length,detail: 'Includes prior watches'}),
                metric({label: 'Matching',value: shown.length,detail: 'Latest 100 displayed'})),
            card('Joined decision trail',c.queryBox('Search action, origin, actor or note'),
                table({caption: 'Audit entries',headers: ['Entry','Watch / time','Origin','Actor','Action','Note'],rows: shown.slice(0,100).map(row=>[
                    row.id,row.watch+' / '+fmtTime(row.minute),badge(row.source),row.actor,row.summary,row.note
                ]),emptyMessage: 'No matching events.'})),
            card('Scope',text('Same-minute rows from the two ledgers are not a total event order. Replay supplies authoritative sequence for the active or archived shift.'),link({route: 'replay',label: 'Open authoritative shift replay'}))
        ];
    },
    controls(c) {
        const {shift,office} = c, evidence=decisionFacts(shift), work=workQueue(shift),
              checks         = [
                ['Scheduling','Valid booking','Qualified crew, access fits and no overlap',work.some(row=>row.needsReplan)?'Blocked':'No stale bookings','shift'],
                ['Scheduling','Pins','Explicit release before reassignment',work.some(row=>row.booking?.pinned)?'Protected':'No protected slots','shift'],
                ['Evidence','Clear alert',definition(shift.scenario).proofText,evidence.verified?'Ready':'Blocked','office/paired-review'],
                ['Evidence','Withheld samples','Missing telemetry is not counted as usable','Enforced','office/data-gaps'],
                ['Assets','Custody holds','No checkout with an urgent service, calibration or inspection hold',
                    assets.filter(item=>assetState(office,item.id).status==='Held').length+' held','office/custody'],
                ['Assets','Stock floor','Issues cannot reduce stock below zero','Enforced','office/parts'],
                ['Governance','Seal shift','Wait for the decision point, account for every visit and record the alert outcome',
                    shift.handoff?'Sealed':evidence.handoffTimeReached&&!evidence.remaining?'Ready for note':'Pending','shift'],
                ['Governance','Supervisor acceptance','Only after sealing the live watch',shift.handoff?'Ready':'Blocked','office/review-inbox']
            ], filter=c.query??'All';
        return [
            card('Decision guard catalogue',c.filter(options(['All','Scheduling','Evidence','Assets','Governance']),filter),
                table({caption: 'Decision controls',headers: ['Control','Area','Requirement','Live status','Entry point'],
                    rows: checks.filter(row=>filter==='All'||row[0]===filter).map(([group,title,requirement,status,to])=>[
                        title,group,requirement,stat(status),link({route: to,label: 'Inspect'})
                    ])})),
            card('Training scope',text('These are transparent application rules in a fictional simulation, not safety procedures, regulatory standards or access permissions.'))
        ];
    }
};
