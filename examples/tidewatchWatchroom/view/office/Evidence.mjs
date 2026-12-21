import WatchroomBase                                                                                     from '../../../../src/core/Base.mjs';
import {crews,definition,fmtTime}                                                                        from '../../shift/Scenario.mjs';
import {decisionFacts}                                                                                   from '../../shift/Shift.mjs';
import {matchSignals,readingsFromShift,start,telemetry}                                                  from '../../shift/SignalSeries.mjs';
import {assets,site,stations}                                                                            from '../../office/Directory.mjs';
import {assetState}                                                                                      from '../../office/Office.mjs';
import {badge, card, columns, d, e, field, link, metric, options, row, select, stat, table, text, tiles} from './Ui.mjs';

/** @summary Owns the operations for Evidence. */
class Evidence extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.view.office.Evidence'
    };

    /**
     * @summary name for this Watchroom module.
     * @param {*} id The id used by this operation.
     */
    static name(id) {return (crews.find(person=>person.id===id)?.name??'—')}

    /**
     * @summary ts for this Watchroom module.
     * @param {*} minute The minute used by this operation.
     */
    static ts(minute) {return (fmtTime(Math.floor(minute))+(Number.isInteger(minute)?'':':30'))}

    /**
     * @summary sample Text for this Watchroom module.
     * @param {*} reading The reading used by this operation.
     */
    static sampleText(reading) {return (reading?reading.value.toFixed(1)+' mg/L at '+fmtTime(reading.minute):'No reading')}

    /**
     * @summary history for this Watchroom module.
     * @param {*} shift The shift used by this operation.
     */
    static history(shift) {
        if(lastClock!==shift.minute) {lastClock=shift.minute;pool=telemetry(lastClock)}
        return pool;
    }
}
Neo.setupClass(Evidence);

const label = {oxygen:'Oxygen',salinity:'Salinity',temperature:'Temperature'};
const units = {oxygen:'mg/L',salinity:'PSU',temperature:'°C'};

const siteOptions = stations.map(row=>[row.id,row.name]);
const group       = new Map(stations.map(st=>[st.id,st]));
const instruments = assets.filter(asset=>asset.needsCalibration);

let lastClock = null,pool=[];

export const views={
    network(c) {
        const {shift} = c, station=site(c.picked)??stations[0], records=Evidence.history(shift);
        const summary = stations.map(st=>{
            const rows = records.filter(row=>row.station===st.id);
            return [st.name,st.zone,st.depth.toFixed(1)+' m',rows.filter(row=>row.value!==null).length,rows.filter(row=>row.value===null).length];
        });
        return [
            columns(
                card('Coverage',table({caption: 'Coverage by monitoring site',headers: ['Station','Zone','Depth','Numeric','Missing'],rows: summary})),
                card(station.name,c.pick(stations.map(st=>[st.id,st.id]),station.id),
                    ...Object.keys(label).map(metric=>{
                        const r = records.findLast(row=>row.station===station.id&&row.metric===metric);
                        return row({title: label[metric],copy: r?'Last tick '+Evidence.ts(r.minute):'No tick',tail: stat(r?.value==null?'Withheld':r.value.toFixed(2)+' '+units[metric])});
                    }),link({route: 'signals',label: 'Open the virtual Signals grid'}))),
            card('Coverage is not clearance',text('The network log models sensor cadence. Only handheld evidence recorded against a dispatched visit can clear an alert.'))
        ];
    },
    'signal-records'(c) {
        const {shift} = c, station=c.params.station??'All', metricName=c.params.metric??'oxygen',
            quality   = c.params.quality??'All', records=Evidence.history(shift).concat(readingsFromShift(shift));
        const matched = matchSignals(records,{station:station==='All'?'':station,metric:metricName,
            quality:quality==='All'?'':quality,from:start,to:shift.minute}).reverse();
        const pageSize = 20, pages=Math.max(1,Math.ceil(matched.length/pageSize)),
            page       = Math.max(1,Math.min(pages,Number(c.params.page)||1)), first=(page-1)*pageSize;
        const choose = (param,entries,current)=>d('office-picks',...entries.map(([value,copy])=>
            c.setParam(param,value,copy,{'aria-pressed':String(value===current)})));
        return [
            card('Filter the register',
                choose('station',[['All','All stations'],...siteOptions],station),
                choose('metric',Object.entries(label),metricName),
                choose('quality',options(['All','Usable','Withheld','Calibration','Review']),quality),
                text('This bounded table is an alternative to the virtual Signals grid; it reads the same projection.')),
            card('Telemetry and field records',
                text(matched.length?'Showing '+(first+1)+'–'+Math.min(first+pageSize,matched.length)+' of '+matched.length+' records.':'No records match this filter.'),
                table({caption: 'Paged signal data',headers: ['Tick','Station','Reading','Quality','Source'],rows: matched.slice(first,first+pageSize).map(record=>[
                    Evidence.ts(record.minute),site(record.station)?.name??record.station,
                    record.value===null?'— (withheld)':record.value.toFixed(2)+' '+units[record.metric],stat(record.quality),record.source
                ])}),
                d('office-picks',c.setParam('page',String(page-1),'Previous page',{disabled:page===1}),
                    badge('Page '+page+' of '+pages),c.setParam('page',String(page+1),'Next page',{disabled:page===pages})),
                link({route: 'signals',label: 'Open the virtual Signals lab'}))
        ];
    },
    'sample-register'(c) {
        const {shift} = c, selected=c.query??'All';
        const records = readingsFromShift(shift).filter(r=>selected==='All'||r.station===selected);
        return [
            tiles(metric({label: 'Logged observations',value: records.length,detail: 'Handheld only; no modeled sensor values'}),
                metric({label: 'Live watch',value: shift.watch,detail: definition(shift.scenario).title}),metric({label: 'Origin',value: 'Field handset',detail: 'One shared App Worker'})),
            card('Observed samples',c.filter([['All','All stations'],...siteOptions],selected),
                table({caption: 'Handheld samples',headers: ['Recorded at','Station','Reading','Custody','Instrument proof','Status'],
                    rows: records.slice().reverse().map(r=>{
                        const task = shift.tasks[r.task];
                        return [Evidence.ts(r.minute),group.get(r.station)?.name??r.station,r.value.toFixed(1)+' mg/L',
                            Evidence.name(task?.booking?.crew),r.proof?link({route: 'office/audit-log/'+r.proof.asset,label: r.proof.asset+' · '+r.proof.loan+' / '+r.proof.calibration}):'Not required',stat(task?.status==='complete'?'Returned':'In field')];
                    }), emptyMessage: 'No field observations match. Dispatch a sampling visit and use the handset.'}),
                    link({route: 'field',label: 'Open handset'}))
        ];
    },
    'paired-review'(c) {
        const facts   = decisionFacts(c.shift), spec=definition(c.shift.scenario),
              pairGap = facts.gap===null?'No pair yet':facts.gap.toFixed(1)+' mg/L',
              cleared = c.shift.alert.status==='cleared',
              samples = [['North Jetty','NJ',facts.jetty],...(facts.paired?[['Outer reference','OE',facts.reference]]:[])],
              max     = Math.max(10,Math.ceil(Math.max(...samples.map(([, ,entry])=>entry.reading?.value??0))/5)*5);
        return [
            e({tag: 'section',cls: 'office-verdict '+(cleared||facts.verified?'verified':'blocked'),content: [
                d('',e({tag: 'span',cls: 'office-verdict-label',content: spec.title+' / North Jetty alert'}),
                    e({tag: 'h2',cls: '',content: cleared?'Alert cleared':facts.verified?'Ready for a decision':'Clearance blocked'}),
                    text(cleared?'Dispatch recorded the clearance. The evidence below shows why.':
                        facts.verified?'Both the evidence and return requirements are met. Dispatch still owns the decision.':facts.reason)),
                link({route: 'shift',label: 'Go to alert controls',cls: facts.verified&&!cleared?'primary':''})
            ]}),
            e({tag: 'section',cls: 'office-evidence-sheet',content: [
                d('office-command-head',e({tag: 'h2',cls: '',content: 'Handheld evidence'}),e({tag: 'span',cls: 'office-mono',content: facts.paired?'TWO-SOURCE RULE':'ONE-SOURCE RULE'})),
                ...samples.map(([label,station,entry])=>{
                    const reading = entry.reading, proof=reading?.proof;
                    return d('office-evidence-lane',
                        d('office-evidence-station',e({tag: 'strong',cls: '',content: label}),text(Evidence.name(entry.crew)+' · '+(entry.returned?'Returned':'Not returned'))),
                        d('office-evidence-measure',
                            d('office-evidence-plot',e({tag: 'span',cls: 'office-evidence-floor',content: '',attrs: {style:{left:(5/max*100)+'%'}}}),
                                reading?e({tag: 'span',cls: 'office-evidence-marker '+(reading.value<5?'below':''),content: '',attrs: {style:{left:(reading.value/max*100)+'%'}}}):null),
                            e({tag: 'span',cls: 'office-mono',content: reading?Evidence.sampleText(reading):'No reading'})),
                        d('office-evidence-proof',
                            proof?link({route: 'office/audit-log/'+proof.asset,label: proof.asset+' · '+proof.loan+' / '+proof.calibration}):null,
                            link({route: 'shift/'+station,label: station==='NJ'?'Open North Jetty work order':'Open Outer work order'})));
                }),
                d('office-evidence-scale',e({tag: 'span',cls: '',content: 'Scale: 0–'+max+' mg/L'}),e({tag: 'span',cls: '',content: 'Passing reading: ≥ 5.0 mg/L'}),
                    facts.paired?d('office-evidence-gap',e({tag: 'span',cls: '',content: 'Pair gap'}),e({tag: 'strong',cls: '',content: pairGap}),e({tag: 'span',cls: '',content: 'Max '+facts.tolerance.toFixed(1)+' mg/L'})):null)
            ]}),
            card('Decision checks',
                row({title: 'North Jetty returned with a passing sample',copy: 'At or above 5.0 mg/L.',tail: stat(facts.jettyOk?'Pass':'Pending')}),
                facts.paired?row({title: 'Independent custody',copy: Evidence.name(facts.jetty.crew)+' / '+Evidence.name(facts.reference.crew),tail: stat(facts.differentCrews?'Pass':'Not established')}):null,
                facts.paired?row({title: 'Outer reference returned with a passing sample',copy: 'At or above 5.0 mg/L.',tail: stat(facts.referenceOk?'Pass':'Pending')}):null,
                row({title: 'Outcome',copy: facts.verified?'The evidence is sufficient for the Dispatch decision.':facts.reason,tail: stat(facts.verified?'Ready':'Blocked')}))
        ];
    },
    calibration(c) {
        const {office} = c, rows=office.calibrations.slice().reverse(), picked=instruments.find(asset=>asset.id===c.picked);
        return [
            columns(
                card('Instrument readiness',...instruments.map(asset=>{
                    const calibration = assetState(office,asset.id).calibration;
                    return row({title: asset.name,copy: asset.id+' · '+(calibration?calibration.offset.toFixed(2)+' offset':'No calibration recorded'),tail: stat(calibration?.result??'Held')});
                })),
                card('Record a control reading',text('For this simulated register, an absolute offset over 0.25 marks the instrument held. An out-of-tolerance result is retained.'),
                    c.form({key: 'cal',command: 'calibrate',label: 'Record calibration',fields: [
                        select({key: 'id',label: 'Instrument',options: instruments.map(item=>[item.id,item.id+' · '+item.name])}),
                        field({key: 'value',label: 'Control offset',type: 'number',options: null,attrs: {step:.01,min:-5,max:5}}),field({key: 'detail',label: 'Reference batch or standard',type: 'text'})
                    ],defaults: picked?{id:picked.id}:{}}),link({route: picked?'office/custody/'+picked.id:'office/custody',label: 'Check equipment custody'}))),
            card('Calibration history',table({caption: 'Calibration history',headers: ['Record','Asset','Offset','Result','Reference'],rows: rows.map(item=>[
                item.id,item.asset,item.offset.toFixed(2),stat(item.result),item.note
            ])}))
        ];
    },
    'data-gaps'(c) {
        const records     = Evidence.history(c.shift), station=c.query??'All';
        const rows        = records.filter(r=>r.value===null&&(station==='All'||r.station===station));
        const latest      = rows.slice(-40).reverse();
        const stationRows = records.filter(r=>station==='All'||r.station===station);
        const usable      = stationRows.filter(r=>r.quality==='Usable'&&r.value!==null).length;
        const excluded    = stationRows.length-usable-rows.length;
        return [
            tiles(metric({label: 'Withheld',value: rows.length,detail: 'Values are missing, not zero'}),metric({label: 'Usable',value: usable,detail: 'Included in numeric summaries'}),
                metric({label: 'Other flagged',value: excluded,detail: 'Review or calibration; not usable'})),
            card('Missing data by station',c.filter([['All','All stations'],...siteOptions],station),
                table({caption: 'Withheld telemetry',headers: ['Last reported tick','Station','Measure','Value','Quality'],rows: latest.map(r=>[
                    Evidence.ts(r.minute),group.get(r.station)?.name??r.station,label[r.metric],'—',stat(r.quality)
                ]),emptyMessage: 'No withheld records in this range.'})),
            card('Follow-up',text('Use the station alert workflow for field verification. A model gap is not itself a field observation.'),link({route: 'office/paired-review',label: 'Inspect the clearance gate'}))
        ];
    }
};
