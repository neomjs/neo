import WatchroomBase                                                                                            from '../../../../src/core/Base.mjs';
import {crews,definition,fmtTime}                                                                               from '../../shift/Scenario.mjs';
import {decisionFacts,workQueue}                                                                                from '../../shift/Shift.mjs';
import {assets,site,stations}                                                                                   from '../../office/Directory.mjs';
import {assetState}                                                                                             from '../../office/Office.mjs';
import {badge, card, columns, d, e, empty, field, link, metric, options, row, select, stat, table, text, tiles} from './Ui.mjs';

/** @summary Owns the operations for Operations. */
class Operations extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.view.office.Operations'
    };

    /**
     * @summary crew Name for this Watchroom module.
     * @param {*} id The id used by this operation.
     */
    static crewName(id) {return (crews.find(person=>person.id===id)?.name??'—')}

    /**
     * @summary state Of for this Watchroom module.
     * @param {*} work The work used by this operation.
     */
    static stateOf(work) {return (work.needsReplan?'Needs replan':work.status==='field'?'In field':work.status==='complete'?'Returned':work.status)}

    /**
     * @summary window Text for this Watchroom module.
     * @param {*} work The work used by this operation.
     */
    static windowText(work) {return (fmtTime(work.start)+'–'+fmtTime(work.end))}

    /**
     * @summary exceptions for this Watchroom module.
     * @param {*} shift The shift used by this operation.
     * @param {*} office The office used by this operation.
     */
    static exceptions(shift, office) {
        return [
            ...workQueue(shift).filter(task=>task.needsReplan).map(task=>({
                id:task.id,type:'Dispatch',title:task.title,reason:task.problem,to:'shift/'+task.station
            })),
            ...office.maintenance.filter(task=>task.priority==='Urgent'&&task.status==='Open').map(task=>({
                id:task.id,type:'Assets',title:task.title,reason:task.asset+' is held pending review.',to:'office/maintenance'
            })),
            ...(shift.alert.status==='open'?[{id:'jetty-alert',type:'Evidence',title:'North Jetty alert',reason:decisionFacts(shift).reason,to:'office/paired-review'}]:[])
        ];
    }
}
Neo.setupClass(Operations);

export const views={
    workspace(c) {
        const {shift,office} = c, works=workQueue(shift), flags=Operations.exceptions(shift,office);
        const map            = d('office-map office-command-map',
            e({tag: 'img',cls: '',content: '',attrs: {src:'./resources/coast.svg',alt:'Chart of the fictional Wren estuary'}}),
            e({tag: 'span',cls: 'office-chart-north',content: '↑ N',attrs: {'aria-hidden':'true'}}),
            ...stations.map(st=>{
                const task = works.find(work=>work.station===st.id), status=task?Operations.stateOf(task):'Monitoring only',
                    alert  = st.id==='NJ'&&shift.alert.status==='open';
                return e({tag: 'a',cls: 'office-map-pin '+(alert||task?.needsReplan?'caution':task?.status==='field'?'active':''),
                    content: [e({tag: 'span',cls: 'office-pin-dot',content: '',attrs: {'aria-hidden':'true'}}),e({tag: 'span',cls: '',content: st.name})],
                    attrs  : {href:alert?'#/office/paired-review':task?'#/shift/'+st.id:'#/office/network/'+st.id,
                        style:{left:st.x+'%',top:st.y+'%'},'aria-label':st.name+' · '+(alert?'Open alert':status),title:st.name+' · '+status}});
            }),
            d('office-chart-caption',e({tag: 'span',cls: 'eyebrow',content: 'WREN ESTUARY'}),e({tag: 'strong',cls: '',content: definition(shift.scenario).title+' / '+fmtTime(shift.minute)})));
        return [
            d('office-command-deck',
                e({tag: 'section',cls: 'office-chart-room',content: [
                    d('office-command-head',e({tag: 'h2',cls: '',content: 'District watch map'}),e({tag: 'span',cls: 'office-mono',content: 'DISTRICT 06 / SIMULATION'})),
                    map,
                    d('office-map-legend',badge('Monitored station'),badge('Active field work','success'),badge('Needs attention','caution'))
                ]}),
                e({tag: 'section',cls: 'office-attention',content: [
                    d('office-command-head',e({tag: 'h2',cls: '',content: 'Needs attention'}),e({tag: 'span',cls: 'office-attention-count',content: String(flags.length)})),
                    ...flags.slice().sort((a,b)=>a.type==='Evidence'?-1:b.type==='Evidence'?1:0).slice(0,4).map(flag=>
                        e({tag: 'a',cls: 'office-exception-link',content: [
                            d('',e({tag: 'span',cls: 'office-exception-type',content: flag.type}),e({tag: 'strong',cls: '',content: flag.title}),text(flag.reason)),
                            e({tag: 'span',cls: 'office-exception-arrow',content: '↗',attrs: {'aria-hidden':'true'}})
                        ],attrs: {href:'#/'+flag.to}})),
                    !flags.length?empty('No operating exceptions on this watch.'):null,
                    link({route: 'office/exceptions',label: 'See exception board'})
                ]})),
            d('office-watch-summary',
                metric({label: 'Live case',value: definition(shift.scenario).title,detail: 'Simulation clock '+fmtTime(shift.minute)}),
                metric({label: 'Open exceptions',value: flags.length,detail: 'Dispatch, evidence and assets'}),
                metric({label: 'Field visits',value: works.filter(task=>task.status==='field').length,detail: 'Crew progress this watch'}),
                metric({label: 'Equipment held',value: assets.filter(asset=>assetState(office,asset.id).status==='Held').length,detail: 'Blocked from checkout'})),
            card('Work in motion',...works.map(task=>row({title: task.title,copy: site(task.station).name+' · '+Operations.windowText(task),tail: stat(Operations.stateOf(task))})),
                link({route: 'shift',label: 'Open live Dispatch',cls: 'primary'}))
        ];
    },
    exceptions(c) {
        const {shift,office} = c, data=Operations.exceptions(shift,office), categories=['All','Dispatch','Evidence','Assets'], selected=c.query??'All';
        const rows           = data.filter(item=>selected==='All'||item.type===selected);
        return [
            card('Queue',c.filter(options(categories),selected),...rows.map(item=>{
                const ack = office.acknowledged.find(r=>r.id===item.id&&r.watch===shift.watch);
                return row({title: item.title,copy: item.type+' · '+item.reason,tail: d('office-row-tail',stat(ack?'Acknowledged':'Open'),link({route: item.to,label: 'Inspect'}))});
            }),!rows.length?empty('No exception in this queue.'):null),
            card('Acknowledge, do not clear',text('Acknowledgement records ownership; it does not change Dispatch, lend held equipment or clear an alert.'),
                rows.some(item=>!office.acknowledged.some(ack=>item.id===ack.id&&ack.watch===shift.watch))?
                    c.form({key: 'exception',command: 'acknowledge',label: 'Record acknowledgement',fields: [
                        select({key: 'id',label: 'Exception',options: rows.filter(item=>!office.acknowledged.some(ack=>item.id===ack.id&&ack.watch===shift.watch)).map(item=>[item.id,item.title])}),
                        field({key: 'detail',label: 'Ownership note',type: 'textarea'})
                    ]}):empty('All visible exceptions are acknowledged.'))
        ];
    },
    'crew-board'(c) {
        const {shift,office} = c, tasks=workQueue(shift), selected=c.picked??'tern', chosen=crews.find(crew=>crew.id===selected)??crews[0];
        return [
            tiles(...crews.map(crew=>{
                const bookings = tasks.filter(task=>task.booking?.crew===crew.id&&task.status!=='carried');
                return metric({label: crew.name,value: shift.unavailable.includes(crew.id)?'Unavailable':bookings.length+' visits',
                    detail: crew.skills.join(' + ')+' · '+bookings.reduce((sum,task)=>sum+task.duration,0)+' min booked'});
            })),
            columns(
                card('Crew assignments',c.pick(crews.map(crew=>[crew.id,crew.name]),chosen.id),
                    table({caption: 'Assignments for '+chosen.name,headers: ['Work order','Station','Booking','State'],
                        rows: tasks.filter(task=>task.booking?.crew===chosen.id).map(task=>[
                            task.title,task.station,fmtTime(task.booking.start)+'–'+fmtTime(task.booking.end),stat(Operations.stateOf(task))
                        ])}),link({route: 'shift',label: 'Replan on Dispatch'})),
                card('Crew handback',...office.checkins.filter(check=>check.crew===chosen.name).slice(-5).reverse().map(check=>
                    row({title: check.status,copy: check.task+' · '+check.note,tail: badge(fmtTime(check.minute))})),
                    !office.checkins.some(check=>check.crew===chosen.name)?empty('No handset check-ins from this crew.'):null,
                    link({route: 'office/check-ins',label: 'Open crew check-ins'}))
            )
        ];
    },
    access(c) {
        const {office,shift} = c, tasks=workQueue(shift);
        return [
            card('Station access at '+fmtTime(shift.minute),
                table({caption: 'Station access windows and supervisor notes',headers: ['Station','Mode','Planned window','Advisory','Note'],rows: stations.map(st=>{
                    const task = tasks.find(work=>work.station===st.id), note=office.clearances[st.id];
                    return [st.name,st.access,task?Operations.windowText(task):'Not scheduled',stat(note?.status??'Not reviewed'),note?.note??st.risk];
                })})),
            card('Log an advisory',text('A training supervisor note appears on the field work packet. It does not override the simulator’s hard access window.'),
                c.form({key: 'access',command: 'clearance',label: 'Save access note',fields: [
                    select({key: 'id',label: 'Station',options: stations.map(st=>[st.id,st.name])}),select({key: 'value',label: 'Advisory',options: options(['Open','Hold'])}),
                    field({key: 'detail',label: 'Reason',type: 'textarea'})
                ]}),link({route: 'office/work-packets',label: 'Review departure packets'}))
        ];
    },
    forecast(c) {
        const {shift} = c, spec=definition(shift.scenario), work=workQueue(shift), style=minute=>(minute-spec.start)/(spec.end-spec.start)*100;
        return [
            card('Windows and visits',text('Grey is station access. Sea green is a planned visit. Amber flags a booking that now needs a replan.'),
                d('office-forecast',...work.map(task=>d('office-forecast-row',
                    link({route: 'shift/'+task.station,label: task.station}),d('office-track',
                        e({tag: 'span',cls: 'office-access',content: '',attrs: {style:{left:Math.max(0,style(task.start))+'%',width:(style(task.end)-style(task.start))+'%'}}}),
                        task.booking?e({tag: 'span',cls: 'office-window'+(task.needsReplan?' caution':''),content: '',attrs: {
                            style:{left:Math.max(0,style(task.booking.start))+'%',width:(style(task.booking.end)-style(task.booking.start))+'%'}
                        }}):null,
                        e({tag: 'span',cls: 'office-now',content: '',attrs: {style:{left:style(shift.minute)+'%'}}})),
                    e({tag: 'span',cls: 'office-mono',content: Operations.windowText(task)})))),
                d('office-axis',e({tag: 'span',cls: '',content: fmtTime(spec.start)}),e({tag: 'span',cls: '',content: fmtTime(shift.minute)+' now'}),e({tag: 'span',cls: '',content: fmtTime(spec.end)}))),
            card('Scenario notices',...spec.disruptions.map(change=>row({title: fmtTime(change.at)+' · '+change.title,copy: change.detail,
                tail: stat(shift.disruptions.includes(change.id)?'Active now':'Upcoming')})))
        ];
    }
};
