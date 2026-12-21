import WatchroomBase                  from '../../../src/core/Base.mjs';
import {stations, byStation, windows} from '../model/Mission.mjs';

/** @summary Owns the operations for Views. */
class Views extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.view.Views'
    };

    /**
     * @summary e for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.tag The tag used by this operation.
     * @param {*} options.cls The cls used by this operation.
     * @param {*} options.content The content used by this operation.
     * @param {*} options.attrs The attrs used by this operation.
     */
    static e({tag, cls, content, attrs = {}}) {
        return {tag, ...(cls ? {cls:cls.split(' ')} : {}), ...(Array.isArray(content) ? {cn:content.filter(Boolean)} : {text:String(content ?? '')}), ...attrs};
    }

    /**
     * @summary d for this Watchroom module.
     * @param {*} cls The cls used by this operation.
     * @param {*} nodes The nodes used by this operation.
     */
    static d(cls, ...nodes) {return (Views.e({tag: 'div',cls,content: nodes}))}

    /**
     * @summary btn for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.label The label used by this operation.
     * @param {*} options.action The action used by this operation.
     * @param {*} options.cls The cls used by this operation.
     * @param {*} options.attrs The attrs used by this operation.
     */
    static btn({label, action, cls='quiet', attrs={}}) {return (Views.e({tag: 'button',cls: 'tw-action '+cls,content: label,attrs: {type:'button',data:{action},...attrs}}))}

    /**
     * @summary title for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.kicker The kicker used by this operation.
     * @param {*} options.headline The headline used by this operation.
     * @param {*} options.text The text used by this operation.
     */
    static title({kicker, headline, text}) {return (Views.d('view-intro',Views.e({tag: 'span',cls: 'eyebrow',content: kicker}),Views.e({tag: 'h1',cls: '',content: headline}),Views.e({tag: 'p',cls: 'muted',content: text})))}

    /**
     * @summary badge for this Watchroom module.
     * @param {*} value The value used by this operation.
     */
    static badge(value) {return (Views.e({tag: 'span',cls: 'badge '+(value=== 'High' || value=== 'Alert' ? 'alert' : /Medium|Watch|Assigned/.test(value) ? 'watch':'clear'),content: value}))}

    /**
     * @summary head for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.kicker The kicker used by this operation.
     * @param {*} options.heading The heading used by this operation.
     * @param {*} options.end The end used by this operation.
     */
    static head({kicker, heading, end=null}) {return (Views.d('panel-head',Views.d('',Views.e({tag: 'span',cls: 'eyebrow',content: kicker}),Views.e({tag: 'h2',cls: '',content: heading})),end))}

    /**
     * @summary fmt for this Watchroom module.
     * @param {*} x The x used by this operation.
     */
    static fmt(x) {return (x.toFixed(1))}

    /**
     * @summary panel for this Watchroom module.
     * @param {*} content The content used by this operation.
     */
    static panel(...content) {return (Views.e({tag: 'section',cls: 'panel',content}))}

    /**
     * @summary item for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.label The label used by this operation.
     * @param {*} options.val The val used by this operation.
     * @param {*} options.desc The desc used by this operation.
     * @param {*} options.tone The tone used by this operation.
     */
    static item({label, val, desc, tone=''}) {return (Views.d('metric '+tone,Views.e({tag: 'span',cls: 'eyebrow',content: label}),Views.e({tag: 'strong',cls: 'metric-value',content: val}),Views.e({tag: 'span',cls: 'muted',content: desc})))}

    /**
     * @summary incident Count for this Watchroom module.
     * @param {*} state The state used by this operation.
     */
    static incidentCount(state) {return (state.incidents.filter(x=>x.state!=='Resolved').length)}

    /**
     * @summary map for this Watchroom module.
     * @param {*} station The station used by this operation.
     */
    static map(station) {
        return Views.d('station-map',Views.e({tag: 'img',cls: 'basemap',content: '',attrs: {src:'./resources/coast.svg',alt:'',draggable:false}}),
            Views.e({tag: 'span',cls: 'map-label',content: 'WREN ESTUARY'}), Views.e({tag: 'span',cls: 'north',content: 'N ↑'}), Views.e({tag: 'span',cls: 'scale',content: '0 ━ 1 km'}),
            ...stations.map(s=>Views.btn({label: s.id,action: 'station:'+s.id,cls: 'map-pin '+s.status.toLowerCase()+(s===station?' active':''),attrs: {
                style:{left:s.x+'%',top:s.y+'%'}, 'aria-label':s.name+', '+s.status,'aria-pressed':String(s===station)
            }})));
    }

    /**
     * @summary trend for this Watchroom module.
     * @param {*} station The station used by this operation.
     */
    static trend(station) {
        let poly = station.history.map((v,i)=>[10+i*40,90-(v-3)*13].join(',')).join(' ');
        return Views.d('trend',Views.e({tag: 'img',cls: '', content: '',attrs: {alt:station.history.join(', ')+' mg/L over 8 readings',
          src:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 92" preserveAspectRatio="none"><path d="M0 25H300M0 50H300M0 75H300" stroke="#32545a" stroke-dasharray="3 5"/><path d="M0 64H300" stroke="#d4aa67" stroke-dasharray="4 5"/><polyline fill="none" stroke="'+(station.status==='Alert'?'#ff9b7c':'#82e1be')+'" stroke-width="2.8" points="'+poly+'"/></svg>')}}),
          Views.d('trend-label',Views.e({tag: 'span',cls: '',content: '00:00'}),Views.e({tag: 'span',cls: '',content: '8 READINGS · mg/L'}),Views.e({tag: 'span',cls: '',content: '07:00'})));
    }

    /**
     * @summary station Panel for this Watchroom module.
     * @param {*} s The s used by this operation.
     * @param {*} showSample The show sample used by this operation.
     */
    static stationPanel(s, showSample=true) {
        return Views.panel(Views.head({kicker: 'STATION / '+s.id,heading: s.name,end: Views.badge(s.status)}),Views.e({tag: 'p',cls: 'muted',content: s.zone+' · Most recent modeled observation'}),
           Views.d('reading',Views.e({tag: 'strong',cls: '',content: Views.fmt(s.oxygen)}),Views.e({tag: 'span',cls: 'muted',content: 'mg/L dissolved oxygen'})),Views.trend(s),
           Views.d('reading-pair',Views.item({label: 'SALINITY',val: Views.fmt(s.salinity)+' PSU',desc: ''}),Views.item({label: 'WATER TEMP',val: Views.fmt(s.temp)+' °C',desc: ''})),
           showSample ? Views.btn({label: '＋ Log handheld sample',action: 'go:samples',cls: 'primary'}):null);
    }

    /**
     * @summary events for this Watchroom module.
     * @param {*} state The state used by this operation.
     * @param {*} short The short used by this operation.
     */
    static events(state, short=false) {
        return Views.d('event-list',...state.history.slice(0,short?3:40).map(x=>Views.d('event',
             Views.e({tag: 'span',cls: 'event-dot '+x.tone.toLowerCase(),content: ''}),Views.d('',Views.e({tag: 'strong',cls: '',content: x.title}),Views.e({tag: 'p',cls: 'muted',content: x.detail})),Views.e({tag: 'time',cls: 'muted',content: x.time}))));
    }

    /**
     * @summary overview for this Watchroom module.
     * @param {*} c The c used by this operation.
     */
    static overview(c) {
        let {state,station} = c, low=stations.reduce((a,b)=>a.oxygen<b.oxygen?a:b);
        return [
            Views.title({kicker: 'WREN ESTUARY / MORNING WATCH',headline: 'Estuary overview',text: 'Survey stations, verify observations, and hand off the next field decision.'}),
            Views.d('metrics',Views.item({label: 'ACTIVE STATIONS',val: '06',desc: 'Along the Wren transect'}),Views.item({label: 'OPEN INCIDENTS',val: String(Views.incidentCount(state)).padStart(2,'0'),desc: 'Across the current watch',tone: 'warm'}),
                Views.item({label: 'LOWEST OXYGEN',val: Views.fmt(low.oxygen)+' mg/L',desc: low.name+' · modeled reading',tone: 'warm'}),Views.item({label: 'NEXT HIGH TIDE',val: '10:24',desc: 'Training schedule · local time'})),
            Views.d('two-col',Views.panel(Views.head({kicker: '01 / SITUATION',heading: 'Station map',end: Views.btn({label: 'All stations',action: 'go:stations'})}),Views.map(station)),Views.stationPanel(station)),
            Views.d('two-col lower',Views.panel(Views.head({kicker: '02 / ACTION',heading: 'Priority queue',end: Views.btn({label: 'Open queue',action: 'go:incidents'})}),
                Views.d('queue-mini',...state.incidents.filter(i=>i.state!=='Resolved').map(i=>Views.d('queue-line',Views.badge(i.severity),Views.d('',Views.e({tag: 'strong',cls: '',content: i.name}),Views.e({tag: 'p',cls: 'muted',content: byStation(i.station).name+' · due '+i.due})),Views.btn({label: 'Review',action: 'incident:'+i.id}))),
                !Views.incidentCount(state)?Views.e({tag: 'p',cls: 'muted',content: 'No open incidents.'}):null)),Views.panel(Views.head({kicker: '03 / LOG',heading: 'Recent activity'}),Views.events(state,true)))
        ];
    }

    /**
     * @summary station View for this Watchroom module.
     * @param {Object} options Inputs for this operation.
     */
    static stationView({station}) {
        return [
          Views.title({kicker: 'OBSERVATION NETWORK',headline: 'Stations',text: 'Choose a station on the chart or from the station register.'}),
          Views.d('two-col',Views.panel(Views.head({kicker: 'SITUATION',heading: 'Wren Estuary'}),Views.map(station)),Views.stationPanel(station)),
          Views.panel(Views.head({kicker: 'STATION REGISTER',heading: 'All stations'}),Views.d('station-list',...stations.map(s=>Views.btn({label: s.name+'  ·  '+Views.fmt(s.oxygen)+' mg/L',action: 'station:'+s.id,cls: 'station-card '+(s===station?'active':''),attrs: {'aria-pressed':String(s===station)}}))))
        ];
    }

    /**
     * @summary incidents for this Watchroom module.
     * @param {Object} options Inputs for this operation.
     */
    static incidents({state,filter,incident,message}) {
        let subset = state.incidents.filter(x=>filter==='All'||(filter==='Resolved'?x.state==='Resolved':x.state!=='Resolved'));
        return [
            Views.title({kicker: 'RESPONSE DESK',headline: 'Incidents',text: 'Triage the watch queue. High-severity alerts require a handheld oxygen sample before resolution.'}),
            Views.d('two-col',Views.panel(Views.head({kicker: 'INCIDENT QUEUE',heading: 'Watch list'}),
                Views.d('filters',...['Open','Resolved','All'].map(f=>Views.btn({label: f,action: 'filter:'+f,cls: f===filter?'selected':'quiet',attrs: {'aria-pressed':String(f===filter)}}))),
                Views.d('queue-mini',...subset.map(i=>Views.d('queue-line',Views.badge(i.severity),Views.d('',Views.e({tag: 'strong',cls: '',content: i.name}),Views.e({tag: 'p',cls: 'muted',content: i.id+' · '+i.state+' · due '+i.due})),Views.btn({label: 'View',action: 'incident:'+i.id,cls: i===incident?'selected':'quiet'}))),
                !subset.length?Views.e({tag: 'p',cls: 'muted',content: 'No incidents under this filter.'}):null)),
                Views.panel(Views.head({kicker: incident.id,heading: incident.name,end: Views.badge(incident.state)}),Views.e({tag: 'p',cls: 'muted',content: incident.detail}),
                    Views.d('reading-pair',Views.item({label: 'STATION',val: byStation(incident.station).name,desc: ''}),Views.item({label: 'OWNER',val: incident.owner,desc: ''})),
                    Views.d('filters',incident.state==='Open'?Views.btn({label: 'Assign to field desk',action: 'claim',cls: 'primary'}):null,incident.state==='Assigned'?Views.btn({label: 'Resolve incident',action: 'resolve',cls: 'primary'}):null,
                       Views.btn({label: 'Log sample',action: 'sampleFor:'+incident.station}),state.undo?Views.btn({label: 'Undo last incident change',action: 'undo'}):null),
                    message ? Views.e({tag: 'p',cls: 'message',content: message,attrs: {role:'status'}}):null))
        ];
    }

    /**
     * @summary samples for this Watchroom module.
     * @param {Object} options Inputs for this operation.
     */
    static samples({state,station,message,sampleInput}) {
        return [
          Views.title({kicker: 'LAB & FIELD',headline: 'Samples',text: 'Compare modeled telemetry with handheld observations. Values here are training data.'}),
          Views.d('two-col sample-cols',Views.panel(Views.head({kicker: 'OBSERVATION LOG',heading: 'Sample register'}),
            Views.d('sample-list',...state.samples.map(s=>Views.d('sample-row',Views.d('',Views.e({tag: 'strong',cls: '',content: s.id+' · '+byStation(s.station).name}),Views.e({tag: 'p',cls: 'muted',content: s.metric+' · '+s.time})),
               Views.d('sample-value',Views.e({tag: 'strong',cls: '',content: s.value+' '+s.unit}),Views.e({tag: 'span',cls: 'muted',content: s.quality})))))),
            Views.panel(Views.head({kicker: 'FIELD ENTRY',heading: 'Log a handheld reading'}),Views.e({tag: 'p',cls: 'muted',content: 'Dissolved oxygen only. Valid training range: 0–20 mg/L.'}),
              Views.e({tag: 'label',cls: 'field-label',content: 'Station',attrs: {for:'tw-sample-station'}}),
              Views.e({tag: 'select',cls: 'tw-field',content: stations.map(s=>Views.e({tag: 'option',cls: '',content: s.name,attrs: {value:s.id,selected:s===station}})),attrs: {id:'tw-sample-station'}}),
              Views.e({tag: 'label',cls: 'field-label',content: 'Oxygen (mg/L)',attrs: {for:'tw-sample-value'}}),
              Views.e({tag: 'input',cls: 'tw-field',content: '',attrs: {id:'tw-sample-value',type:'number',min:0,max:20,step:0.1,inputmode:'decimal',placeholder:'e.g. 4.7',value:sampleInput}}),
              Views.btn({label: 'Save observation',action: 'saveSample',cls: 'primary'}),message?Views.e({tag: 'p',cls: 'message',content: message,attrs: {role:'status'}}):null))
        ];
    }

    /**
     * @summary planned Visits for this Watchroom module.
     * @param {*} state The state used by this operation.
     */
    static plannedVisits(state) {
        let items = windows.filter(w=>state.bookings?.includes(w.id));
        return items.length ? Views.d('sample-list',...items.map(w=>Views.d('sample-row',Views.d('',Views.e({tag: 'strong',cls: '',content: byStation(w.station).name}),Views.e({tag: 'p',cls: 'muted',content: w.aim})),Views.e({tag: 'span',cls: 'window-time',content: w.start+'–'+w.end})))) :
            Views.e({tag: 'p',cls: 'muted',content: 'No field visits booked yet.'});
    }

    /**
     * @summary plan for this Watchroom module.
     * @param {Object} options Inputs for this operation.
     */
    static plan({state,message}) {
        return [
            Views.title({kicker: 'FIELD CREW / ACCESS WINDOWS',headline: 'Field plan',text: 'Build a non-overlapping route for the one available crew. All times are local to the training scenario.'}),
            Views.d('two-col sample-cols',Views.panel(Views.head({kicker: 'ACCESS BOARD',heading: 'Available windows'}),
                ...windows.map(w=>{
                    let booked = state.bookings?.includes(w.id);
                    return Views.d('slot',Views.e({tag: 'span',cls: 'window-time',content: w.start+'–'+w.end}),Views.d('',Views.e({tag: 'strong',cls: '',content: byStation(w.station).name}),Views.e({tag: 'p',cls: 'muted',content: w.access+' · '+w.aim})),
                        Views.btn({label: booked?'Release':'Book',action: 'booking:'+w.id,cls: booked?'selected':'quiet',attrs: {'aria-label':(booked?'Release ':'Book ')+byStation(w.station).name+' at '+w.start}}));
                })),
                Views.panel(Views.head({kicker: 'CREW / 01',heading: 'Confirmed visits'}),Views.plannedVisits(state),message?Views.e({tag: 'p',cls: 'message',content: message,attrs: {role:'status'}}):null))
        ];
    }

    /**
     * @summary handoff for this Watchroom module.
     * @param {Object} options Inputs for this operation.
     */
    static handoff({state,message}) {
        return [
           Views.title({kicker: 'SHIFT CHANGE',headline: 'Handoff',text: 'Leave the next watch a clear record of what changed and what still needs attention.'}),
           Views.d('metrics compact',Views.item({label: 'UNRESOLVED',val: Views.incidentCount(state),desc: 'Incidents to carry forward',tone: 'warm'}),Views.item({label: 'FIELD READINGS',val: state.samples.filter(x=>x.quality==='Handheld').length,desc: 'Handheld observations'}),Views.item({label: 'LOG ENTRIES',val: state.history.length,desc: 'Watch activity'})),
           Views.d('two-col',Views.panel(Views.head({kicker: 'NEXT VISITS',heading: 'Field itinerary'}),Views.plannedVisits(state),Views.head({kicker: 'AUDIT TRAIL',heading: 'Activity'}),Views.events(state)),
           Views.panel(Views.head({kicker: 'NEXT WATCH',heading: 'Shift note'}),Views.e({tag: 'p',cls: 'muted',content: 'Saved to this browser. No network sync or team account is required.'}),
              Views.e({tag: 'label',cls: 'field-label',content: 'Message for the next watch',attrs: {for:'tw-note'}}),
              Views.e({tag: 'textarea',cls: 'tw-field',content: '',attrs: {id:'tw-note',rows:5,maxlength:600,placeholder:'What should the next watch do first?',value:state.note}}),
              Views.btn({label: 'Save handoff note',action: 'saveNote',cls: 'primary'}), message?Views.e({tag: 'p',cls: 'message',content: message,attrs: {role:'status'}}):null))
        ];
    }
}
Neo.setupClass(Views);

export const {e, d, btn} = Views;

export const routes = [
    ['overview','◉','Overview'],['stations','⌖','Stations'],['incidents','◇','Incidents'],
    ['samples','⊞','Samples'],['plan','▤','Plan'],['handoff','≡','Handoff']
];

export const views = {overview: Views.overview,stations:Views.stationView,incidents: Views.incidents,samples: Views.samples,plan: Views.plan,handoff: Views.handoff};
