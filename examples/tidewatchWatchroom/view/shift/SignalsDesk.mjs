import Container   from '../../../../src/container/Base.mjs';
import Grid        from '../../../../src/grid/Container.mjs';
import Signal      from '../../shift/Signal.mjs';
import ShiftLedger from '../../shift/ShiftLedger.mjs';

import {matchSignals,readingsFromShift,start,telemetry} from '../../shift/SignalSeries.mjs';
import SignalChart                                      from './SignalChart.mjs';
import SignalsDeskLogic                                 from './SignalsDeskLogic.mjs';

/** @summary Owns the operations for SignalsDesk. */

const options = {
    type   : ['station','metric','quality','range'],
    station: ['All','NJ','SB','OE','MC','SW','LG'],
    metric : ['oxygen','salinity','temperature'],
    quality: ['All','Usable','Withheld','Calibration','Review'],
    range  : ['All shift','Last 30m','Last 60m']
};

const unit = {oxygen:'mg/L',salinity:'PSU',temperature:'°C'};

/**
 * @summary Inspects station observations and compares the available signal series.
 * @class Neo.examples.tidewatchWatchroom.view.shift.SignalsDesk
 */
class SignalsDesk extends Container {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.shift.SignalsDesk',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['signals-desk'],
        /**
         * @member {Array} items Child components or their declarative configs.
         */
        items:[{
            module:SignalChart,
            reference:'chart',
            flex:'none'
        },{
            module:Grid,
            reference:'readings',
            cls:['signals-grid'],
            flex:1,
            minHeight:240,
            rowHeight:37,
            store:{model:Signal},
            columns:[
                {dataField:'time',text:'Local time',width:95},
                {dataField:'station',text:'Site',width:68},
                {dataField:'metric',text:'Measure',width:105},
                {dataField:'value',text:'Reading / units',width:125},
                {dataField:'quality',text:'Quality',width:115},
                {dataField:'source',text:'Source',width:95}
            ]
        }],
        /**
         * @member {Object} layout Layout used by the child views.
         */
        layout:{ntype:'vbox',align:'stretch'}
    };

    query = {station:'All',metric:'oxygen',quality:'All',range:'All shift'};

    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} value The value used by this operation.
     * @param {*} oldValue The old value used by this operation.
     */
    afterSetMounted(value,oldValue) {
        super.afterSetMounted(value,oldValue);
        let me = this;
        if(value && !me.listening) {
            me.listening=true;
            let chart = me.getReference('chart'), grid=me.getReference('readings');
            chart.on('changeQuery',({type,value})=>{
                if(!options.type.includes(type)||!options[type].includes(value)) return;
                me.query[type]=value;
                chart.focus=null;
                me.refreshProjection();
            },me);
            grid.view.selectionModel.on('selectionChange',({records})=>{
                chart.focus=me.recordIndex?.get(records?.[0]?.id)??null;
            },me);
            me.observeConfig(ShiftLedger,'snapshot',()=>me.refreshProjection());
            me.refreshProjection();
        }
    }

    /**
     * @summary Refresh projection for this signals desk.
     */
    refreshProjection() {
        let me    = this;
        let state = ShiftLedger.snapshot;
        if(!state) return;
        let {station,metric,quality,range} = me.query;
        let to                             = state.minute, from=range==='Last 30m'?Math.max(start,to-30):range==='Last 60m'?Math.max(start,to-60):start;
        if (me.lastMinute!==to) {
            me.lastMinute=to;
            me.pool=telemetry(to);
        }
        let records  = me.pool.concat(readingsFromShift(state));
        let rows     = matchSignals(records,{station:station==='All'?'':station,metric,quality:quality==='All'?'':quality,from,to});
        let plotRows = rows.filter(r=>r.station===(station==='All'?'NJ':station));
        me.recordIndex=new Map(rows.map(row=>[row.id,row]));
        let chart = me.getReference('chart');
        if(chart.focus&&!me.recordIndex.has(chart.focus.id)) chart.focus=null;
        chart.frame={station,metric,quality,range,from,to,rows,plotRows};
        me.getReference('readings').store.data=rows.slice().reverse().map(row=>({
            id:row.id,station:row.station,metric:row.metric,time:SignalsDeskLogic.tick(row.minute),quality:row.quality,
            value:row.value===null?'— (withheld)':row.value.toFixed(2)+' '+unit[row.metric],source:row.source
        }));
    }
}
export default Neo.setupClass(SignalsDesk);
