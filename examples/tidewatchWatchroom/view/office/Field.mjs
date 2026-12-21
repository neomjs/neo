import WatchroomBase                                                                             from '../../../../src/core/Base.mjs';
import {crews,fmtTime}                                                                           from '../../shift/Scenario.mjs';
import {workQueue}                                                                               from '../../shift/Shift.mjs';
import {site,stations}                                                                           from '../../office/Directory.mjs';
import {badge,card,columns,d,e,empty,field,link,metric,options,row,select,stat,table,text,tiles} from './Ui.mjs';

/** @summary Owns the operations for Field. */
class Field extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.view.office.Field'
    };

    /**
     * @summary crew Name for this Watchroom module.
     * @param {*} id The id used by this operation.
     */
    static crewName(id) {return (crews.find(row=>row.id===id)?.name??'Unassigned')}

    /**
     * @summary field Rows for this Watchroom module.
     * @param {*} s The s used by this operation.
     */
    static fieldRows(s) {return (workQueue(s).filter(task=>task.status==='field'))}

    /**
     * @summary fmt Booking for this Watchroom module.
     * @param {*} task The task used by this operation.
     */
    static fmtBooking(task) {return (task.booking?fmtTime(task.booking.start)+'–'+fmtTime(task.booking.end):'Not booked')}
}
Neo.setupClass(Field);

const checks = ['Kit checked','Route confirmed','Brief accepted'];

export const views={
    'field-inbox'(c) {
        const active = Field.fieldRows(c.shift), duties=workQueue(c.shift).filter(task=>task.status==='planned');
        return [
            tiles(metric({label: 'Active now',value: active.length,detail: 'Only released visits appear in Field'}),metric({label: 'Waiting for dispatch',value: duties.length,detail: 'Not editable from the handset'}),
                metric({label: 'Check-ins',value: c.office.checkins.filter(row=>row.watch===c.shift.watch&&row.exercise===c.shift.scenario).length,detail: 'Progress recorded during this watch'})),
            card('Released field visits',...active.map(task=>row({title: task.title,copy: Field.crewName(task.booking.crew)+' · '+Field.fmtBooking(task),tail: link({route: 'field',label: 'Open handset'})})),
                !active.length?empty('No crew is in the field. Dispatch a booked visit to open its handset checklist.'):null),
            card('Coming up',table({caption: 'Upcoming planned visits',headers: ['Work','Crew','Window','Status'],rows: duties.map(task=>[
                task.title,Field.crewName(task.booking.crew),Field.fmtBooking(task),stat(task.needsReplan?'Needs replan':'Booked')
            ])}),link({route: 'office/check-ins',label: 'Open crew check-ins'}))
        ];
    },
    'work-packets'(c) {
        const rows   = workQueue(c.shift), task=rows.find(item=>item.id===c.picked)??rows[0], location=site(task.station),
            reviewed = c.office.packets[c.shift.watch+':'+c.shift.scenario+':'+task.id]??[], access=c.office.clearances[task.station];
        return [
            card('Select a work packet',c.pick(rows.map(row=>[row.id,row.station+' · '+site(row.station).name]),task.id)),
            columns(
                card(task.title,row({title: 'Assigned crew',copy: Field.crewName(task.booking?.crew),tail: badge(Field.fmtBooking(task))}),
                    row({title: 'Station access',copy: location.access+' · '+location.risk,tail: stat(access?.status??'Not reviewed')}),
                    access?text(access.note):null,row({title: 'Qualification',copy: task.skill,tail: stat(task.reading?'Take sample':'Visual check')}),
                    link({route: 'shift/'+task.station,label: 'Open selected work order'})),
                card('Departure checklist',text('These preparations are recorded separately from an actual dispatch.'),
                    ...checks.map(check=>row({title: check,copy: reviewed.includes(check)?'Recorded':'Not yet recorded',
                        tail: c.commit({label: reviewed.includes(check)?'Uncheck':'Mark done',command: 'packet',data: {id:task.id,value:check}})})),
                    metric({label: 'Checklist',value: reviewed.length+' / '+checks.length,detail: 'Current watch only'}))
            )
        ];
    },
    'check-ins'(c) {
        const active = Field.fieldRows(c.shift), chosen=active.find(task=>task.id===c.picked), clock=c.shift.minute, entries=c.office.checkins.filter(row=>row.watch===c.shift.watch&&row.exercise===c.shift.scenario);
        return [
            columns(
                card('Send a simulated check-in',active.length?c.form({key: 'check-in',command: 'check-in',label: 'Record crew check-in',fields: [
                    select({key: 'id',label: 'Active visit',options: active.map(task=>[task.id,task.title])}),
                    select({key: 'actor',label: 'Crew',options: options([...new Set(active.map(task=>Field.crewName(task.booking.crew)))])}),
                    select({key: 'value',label: 'Progress',options: options(['Arrived','Delayed','Leaving'])}),field({key: 'detail',label: 'Position or note',type: 'textarea'})
                ],defaults: chosen?{id:chosen.id,actor:Field.crewName(chosen.booking.crew)}:{}}):empty('No active visit. Dispatch an order first.'),link({route: 'shift',label: 'Open Dispatch'})),
                card('Current watch',metric({label: 'Simulated clock',value: fmtTime(clock),detail: 'Progress is tied to a visit and watch, not a GPS feed.'}),
                    ...active.map(task=>row({title: task.title,copy: Field.crewName(task.booking.crew),tail: badge(Field.fmtBooking(task))})))),
            card('Check-in history',table({caption: 'Crew check-ins',headers: ['Time','Crew','Visit','Progress','Note'],
                rows: entries.slice().reverse().map(entry=>[fmtTime(entry.minute),entry.crew,entry.task,stat(entry.status),entry.note])}))
        ];
    },
    routes(c) {
        const {office} = c, location=site(c.picked)??stations[0];
        return [
            columns(
                card('District route chart',d('office-map',e({tag: 'img',cls: '',content: '',attrs: {src:'./resources/coast.svg',alt:'Map of the fictional Wren estuary'}}),
                    ...stations.map(st=>e({tag: 'a',cls: 'office-map-pin',content: st.id,attrs: {
                        href:'#/shift/'+st.id,style:{left:st.x+'%',top:st.y+'%'},'aria-label':'Open '+st.name+' work order'
                    }}))),text('Pins open the corresponding work order. The table below compares travel assumptions.')),
                card(location.name,c.pick(stations.map(st=>[st.id,st.id]),location.id),
                    row({title: 'Approach',copy: location.zone+' · '+location.access,tail: badge(location.walk+' min')}),
                    row({title: 'Watch out for',copy: location.risk,tail: stat(office.clearances[location.id]?.status??'Not reviewed')}),
                    link({route: 'office/access',label: 'Update access advisory'}),link({route: 'shift/'+location.id,label: 'Open station work'}))),
            card('Compare station approaches',table({caption: 'Approach estimates',headers: ['Station','Access','Travel estimate','Fixed hazard'],rows: stations.map(st=>[
                st.name,st.access,st.walk+' min',st.risk
            ])}))
        ];
    },
    debrief(c) {
        const ids = workQueue(c.shift), actions=c.office.debriefs, open=actions.filter(item=>item.status==='Open');
        return [
            columns(
                card('Record a corrective action',c.form({key: 'note',command: 'debrief',label: 'Add corrective action',fields: [
                    select({key: 'id',label: 'Reference',options: [['watch','Whole watch'],...ids.map(task=>[task.id,task.title])]}),
                    field({key: 'detail',label: 'What should change?',type: 'textarea'})
                ]})),
                card('Close the loop',open.length?c.form({key: 'finish',command: 'debrief-close',label: 'Close corrective action',fields: [
                    select({key: 'id',label: 'Open action',options: open.map(item=>[item.id,item.id+' · '+item.note])}),field({key: 'detail',label: 'What changed?',type: 'textarea'})
                ]}):empty('No open corrective action.'),link({route: 'office/audit-log',label: 'See the office audit trail'}))),
            card('Action register',table({caption: 'Corrective actions',headers: ['Reference','Watch','Observation','Status','Closure'],rows: actions.slice().reverse().map(item=>[
                item.id,item.watch,item.note,stat(item.status),item.resolution??'—'
            ])}))
        ];
    }
};
