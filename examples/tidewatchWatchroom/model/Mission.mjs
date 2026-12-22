import WatchroomBase from '../../../src/core/Base.mjs';
/** @summary Owns the operations for Mission. */
class Mission extends WatchroomBase {
    static config = {
        /** @member {String} className */
        className: 'Neo.examples.tidewatchWatchroom.model.Mission'
    };

    /**
     * @summary Finds the estuary station with the specified code.
     * @param {String} id Station code.
     * @returns {Object|undefined}
     */
    static byStation(id) {
        return stations.find(station => station.id === id)
    }
}

Neo.setupClass(Mission);

export default Mission;

export const stations = [
    {id:'NJ', name:'North Jetty', zone:'Tidal inlet', x:24, y:24, oxygen:4.2, salinity:29.2, temp:13.6, status:'Alert', history:[7.4,7.2,7.5,6.8,6.4,5.7,4.4,4.2]},
    {id:'SB', name:'Sedge Basin', zone:'Restored marsh', x:37, y:65, oxygen:6.4, salinity:19.1, temp:14.2, status:'Watch', history:[7.1,6.9,7.1,6.5,6.7,6.5,6.6,6.4]},
    {id:'OE', name:'Outer Estuary', zone:'Open channel', x:72, y:49, oxygen:8.1, salinity:31.5, temp:13.1, status:'Clear', history:[7.3,7.3,7.7,7.4,7.8,8,7.8,8.1]},
    {id:'MC', name:'Morrow Creek', zone:'Freshwater reach', x:78, y:21, oxygen:7.6, salinity:8.2, temp:14.8, status:'Clear', history:[7.8,7.7,7.6,7.8,7.5,7.3,7.5,7.6]},
    {id:'SW', name:'South Weir', zone:'Controlled outflow', x:56, y:81, oxygen:7.2, salinity:16.5, temp:14.5, status:'Clear', history:[7.3,7.1,7.6,7.2,7.1,6.9,7,7.2]},
    {id:'LG', name:'Lantern Gauge', zone:'Reference buoy', x:60, y:31, oxygen:7.8, salinity:30.1, temp:13.8, status:'Clear', history:[7.5,7.6,7.4,7.5,7.8,7.7,7.9,7.8]}
];
