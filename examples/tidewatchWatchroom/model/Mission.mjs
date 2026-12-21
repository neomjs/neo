import WatchroomBase from '../../../src/core/Base.mjs';
/** @summary Owns the operations for Mission. */
class Mission extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.model.Mission'
    };

    /**
     * @summary copy for this Watchroom module.
     * @param {*} x The x used by this operation.
     */
    static copy(x) {return (structuredClone(x))}

    /**
     * @summary by Station for this Watchroom module.
     * @param {*} id The id used by this operation.
     */
    static byStation(id) {return (stations.find(station => station.id === id))}

    /**
     * @summary record Sample for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.state The state used by this operation.
     * @param {*} options.station The station used by this operation.
     * @param {*} options.value The value used by this operation.
     * @param {*} options.time The time used by this operation.
     */
    static recordSample({state, station, value, time}) {
        if (!Mission.byStation(station) || !Number.isFinite(value) || value < 0 || value > 20) return false;
        state.samples.unshift({id:'S-'+(102+state.samples.filter(s=>s.id.startsWith('S-')).length-3), station, metric:'Dissolved oxygen', value, unit:'mg/L', time, quality:'Handheld'});
        state.history.unshift({time, title:'Handheld sample recorded', detail:Mission.byStation(station).name+' · '+value+' mg/L dissolved oxygen', tone:value < 5 ? 'Alert':'Clear'});
        return true;
    }

    /**
     * @summary advance for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.state The state used by this operation.
     * @param {*} options.id The id used by this operation.
     * @param {*} options.action The action used by this operation.
     * @param {*} options.time The time used by this operation.
     */
    static advance({state, id, action, time}) {
        let item = state.incidents.find(i=>i.id===id);
        if (!item) return 'That incident was not found.';
        if (action === 'claim' && item.state === 'Open') {
            item.state='Assigned'; item.owner='Field desk';
        } else if (action === 'resolve' && item.state === 'Assigned') {
            if (item.severity === 'High') {
                let sample = state.samples.find(s => s.station===item.station && s.quality==='Handheld' && s.metric==='Dissolved oxygen');
                if (!sample) return 'Record a handheld oxygen sample for this station before clearing the alert.';
                if (sample.value < 5) return 'The latest handheld sample is still below the 5.0 mg/L training threshold. Keep the alert open.';
            }
            item.state='Resolved';
        } else return 'That action is not available in this state.';
        state.history.unshift({time, title:item.state==='Resolved'?'Incident resolved':'Incident assigned', detail:item.id+' · '+item.name, tone:item.state==='Resolved'?'Clear':'Watch'});
        return null;
    }

    /**
     * @summary toggle Booking for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.state The state used by this operation.
     * @param {*} options.id The id used by this operation.
     * @param {*} options.time The time used by this operation.
     */
    static toggleBooking({state, id, time}) {
        let next = windows.find(w=>w.id===id);
        if (!next) return 'That field window no longer exists.';
        let booked   = state.bookings??=[];
        let existing = booked.indexOf(id);
        if (existing===-1) {
            let conflict = windows.find(w=>booked.includes(w.id) && next.start<w.end && w.start<next.end);
            if (conflict) return 'The field crew is already booked at '+Mission.byStation(conflict.station).name+' '+conflict.start+'–'+conflict.end+'. Choose a later window or release that slot.';
            if (windows.some(w=>booked.includes(w.id) && next.station===w.station)) return 'That station already has a visit planned. Release it before booking a new time.';
            booked.push(id);
        } else booked.splice(existing,1);
        state.history.unshift({time,title:existing===-1?'Field visit scheduled':'Field visit released',
            detail:Mission.byStation(next.station).name+' · '+next.start+'–'+next.end,tone:existing===-1?'Clear':'Watch'});
        return null;
    }
}
Neo.setupClass(Mission);

export const {copy, byStation, recordSample, advance, toggleBooking} = Mission;

export const stations = [
    {id:'NJ', name:'North Jetty', zone:'Tidal inlet', x:24, y:24, oxygen:4.2, salinity:29.2, temp:13.6, status:'Alert', history:[7.4,7.2,7.5,6.8,6.4,5.7,4.4,4.2]},
    {id:'SB', name:'Sedge Basin', zone:'Restored marsh', x:37, y:65, oxygen:6.4, salinity:19.1, temp:14.2, status:'Watch', history:[7.1,6.9,7.1,6.5,6.7,6.5,6.6,6.4]},
    {id:'OE', name:'Outer Estuary', zone:'Open channel', x:72, y:49, oxygen:8.1, salinity:31.5, temp:13.1, status:'Clear', history:[7.3,7.3,7.7,7.4,7.8,8,7.8,8.1]},
    {id:'MC', name:'Morrow Creek', zone:'Freshwater reach', x:78, y:21, oxygen:7.6, salinity:8.2, temp:14.8, status:'Clear', history:[7.8,7.7,7.6,7.8,7.5,7.3,7.5,7.6]},
    {id:'SW', name:'South Weir', zone:'Controlled outflow', x:56, y:81, oxygen:7.2, salinity:16.5, temp:14.5, status:'Clear', history:[7.3,7.1,7.6,7.2,7.1,6.9,7,7.2]},
    {id:'LG', name:'Lantern Gauge', zone:'Reference buoy', x:60, y:31, oxygen:7.8, salinity:30.1, temp:13.8, status:'Clear', history:[7.5,7.6,7.4,7.5,7.8,7.7,7.9,7.8]}
];

export const initial = {
    incidents:[
        {id:'TW-014', station:'NJ', severity:'High', name:'Oxygen below threshold', state:'Open', time:'06:42', due:'08:15', owner:'Unassigned', detail:'The last two passes fell below the 5.0 mg/L training threshold. Cross-check with a handheld sample before making a field call.'},
        {id:'TW-013', station:'SB', severity:'Medium', name:'Sampling window closing', state:'Open', time:'06:20', due:'09:10', owner:'Unassigned', detail:'The incoming tide narrows access to the west transect. Collect a duplicate before the window closes.'},
        {id:'TW-012', station:'LG', severity:'Low', name:'Reference probe checked', state:'Resolved', time:'05:56', due:'06:15', owner:'Lab desk', detail:'The calibration check came back within the training tolerance.'}
    ],
    samples:[
        {id:'S-101', station:'NJ', metric:'Dissolved oxygen', value:4.2, unit:'mg/L', time:'06:40', quality:'Telemetry'},
        {id:'S-100', station:'SB', metric:'Salinity', value:19.1, unit:'PSU', time:'06:15', quality:'Handheld'},
        {id:'S-099', station:'OE', metric:'Temperature', value:13.1, unit:'°C', time:'05:45', quality:'Telemetry'}
    ],
    history:[
        {time:'06:42', title:'Alert opened', detail:'North Jetty · two low oxygen observations', tone:'Alert'},
        {time:'06:20', title:'Field window posted', detail:'Sedge Basin · west transect accessible until 09:10', tone:'Watch'},
        {time:'05:56', title:'Calibration cleared', detail:'Lantern Gauge · reference check complete', tone:'Clear'}
    ], note:'', undo:null, bookings:[]
};

export const windows = [
    {id:'W1', station:'NJ', start:'07:40', end:'08:15', access:'Jetty stairs', aim:'Confirm oxygen recovery'},
    {id:'W2', station:'SB', start:'08:00', end:'09:10', access:'West transect', aim:'Collect duplicate sample'},
    {id:'W3', station:'SB', start:'08:25', end:'09:10', access:'West transect', aim:'Collect duplicate sample'},
    {id:'W4', station:'OE', start:'09:25', end:'10:05', access:'Launch ramp', aim:'Run reference check'}
];
