import Base from '../../../src/core/Base.mjs';

export const stations = [
    {id:'NJ',name:'North Jetty',zone:'North shore',access:'Shore',walk:9,depth:3.1,risk:'Slippery landing',x:59,y:24},
    {id:'SB',name:'Sedge Basin',zone:'West marsh',access:'Shore',walk:17,depth:0.9,risk:'Early closure',x:27,y:51},
    {id:'OE',name:'Outer Estuary',zone:'Seaward bar',access:'Boat',walk:21,depth:8.4,risk:'Reduced visibility',x:83,y:59},
    {id:'MC',name:'Morrow Creek',zone:'East tributary',access:'Boat',walk:26,depth:2.6,risk:'Restricted turning',x:69,y:72},
    {id:'SW',name:'South Weir',zone:'South embankment',access:'Shore',walk:14,depth:1.6,risk:'Narrow passage',x:39,y:82},
    {id:'LG',name:'Lantern Gate',zone:'Inner harbor',access:'Shore',walk:6,depth:4.7,risk:'Shared access',x:54,y:44}
];

/**
 * @summary Station coordinates and display metadata shared by the map and visit panels.
 * @class Neo.examples.tidewatchWatchroom.model.StationDirectory
 */
class StationDirectory extends Base {
    static config = {
        /**
         * @member {String} className
         */
        className: 'Neo.examples.tidewatchWatchroom.model.StationDirectory'
    };

    /**
     * @param {String} id Station code, e.g. SB for Sedge Basin.
     */
    static site(id) {
        return stations.find(station => station.id === id)
    }
}
export default Neo.setupClass(StationDirectory);
