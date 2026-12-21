import WatchroomBase from '../../../src/core/Base.mjs';
/** Synthetic district register. IDs remain stable across exercises and office records. */
/** @summary Owns the operations for Directory. */
class Directory extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.office.Directory'
    };

    /**
     * @summary site for this Watchroom module.
     * @param {*} id The id used by this operation.
     */
    static site(id) {return (stations.find(row=>row.id===id))}

    /**
     * @summary item for this Watchroom module.
     * @param {*} id The id used by this operation.
     */
    static item(id) {return (assets.find(row=>row.id===id))}
}
Neo.setupClass(Directory);

export const {site, item} = Directory;

export const stations=[
    {id:'NJ',name:'North Jetty',zone:'North shore',access:'Shore',walk:9,depth:3.1,risk:'Slippery landing',x:59,y:24},
    {id:'SB',name:'Sedge Basin',zone:'West marsh',access:'Shore',walk:17,depth:0.9,risk:'Early closure',x:27,y:51},
    {id:'OE',name:'Outer Estuary',zone:'Seaward bar',access:'Boat',walk:21,depth:8.4,risk:'Reduced visibility',x:83,y:59},
    {id:'MC',name:'Morrow Creek',zone:'East tributary',access:'Boat',walk:26,depth:2.6,risk:'Restricted turning',x:69,y:72},
    {id:'SW',name:'South Weir',zone:'South embankment',access:'Shore',walk:14,depth:1.6,risk:'Narrow passage',x:39,y:82},
    {id:'LG',name:'Lantern Gate',zone:'Inner harbor',access:'Shore',walk:6,depth:4.7,risk:'Shared access',x:54,y:44}
];

export const assets=[
    {id:'O2-17',name:'Handheld oxygen meter',type:'Instrument',station:'NJ',owner:'Tern',needsCalibration:true},
    {id:'O2-26',name:'Independent oxygen reference',type:'Instrument',station:'OE',owner:'Murre',needsCalibration:true},
    {id:'CT-12',name:'Conductivity probe',type:'Instrument',station:'SB',owner:'Heron',needsCalibration:true},
    {id:'TH-04',name:'Temperature logger',type:'Instrument',station:'MC',owner:'Tern',needsCalibration:true},
    {id:'GB-02',name:'Reference buoy',type:'Sensor',station:'OE',owner:'Tern'},
    {id:'LL-08',name:'Weir access marker',type:'Sensor',station:'SW',owner:'Heron'},
    {id:'RN-05',name:'Range beacon',type:'Sensor',station:'MC',owner:'Murre'},
    {id:'RK-01',name:'Marsh sampling kit',type:'Kit',station:'SB',owner:'Heron'},
    {id:'RK-07',name:'Jetty sampling kit',type:'Kit',station:'NJ',owner:'Tern'},
    {id:'BC-31',name:'Dry transit case',type:'Kit',station:'LG',owner:'Murre'},
    {id:'TR-12',name:'Tern launch',type:'Launch',station:'LG',owner:'Tern'},
    {id:'MR-22',name:'Murre launch',type:'Launch',station:'LG',owner:'Murre'}
];

export const parts=[
    {id:'CELL',name:'Field battery pack',qty:8,reorder:3},
    {id:'PROBE',name:'Probe cap',qty:3,reorder:2},
    {id:'TAG',name:'Sample label roll',qty:19,reorder:6},
    {id:'TAPE',name:'Access marker tape',qty:2,reorder:3},
    {id:'SEAL',name:'Transit case seal',qty:7,reorder:4}
];
