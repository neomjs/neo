import WatchroomBase from '../../../src/core/Base.mjs';
import {stations}    from '../model/Mission.mjs';
import {definition}  from './Scenario.mjs';

/** @summary Owns the operations for SignalSeries. */
class SignalSeries extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.shift.SignalSeries'
    };

    /**
     * @summary noise for this Watchroom module.
     * @param {*} value The value used by this operation.
     * @param {*} seed The seed used by this operation.
     */
    static noise(value, seed) {
        return ((Math.sin(value*12.9898+seed*78.233)*43758.5453)%1)*.26;
    }

    /**
     * @summary status for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.metric The metric used by this operation.
     * @param {*} options.station The station used by this operation.
     * @param {*} options.index The index used by this operation.
     */
    static status({metric, station, index}) {
        if (station==='NJ' && metric==='oxygen' && index>=160 && index<178) return 'Withheld';
        if (station==='LG' && index>=228 && index<290) return 'Calibration';
        if (station==='SB' && metric==='salinity' && index%57===0) return 'Review';
        return 'Usable';
    }

    /**
     * @summary telemetry for this Watchroom module.
     * @param {*} until The until used by this operation.
     */
    static telemetry(until=end) {
        let rows = [];
        for(let [index,station] of stations.entries()){
            for(let i=0,startIndex=0,minute=start;minute<=Math.min(until,end);minute+=step,i++){
                for(let metric of metrics){
                    let quality = SignalSeries.status({metric,station: station.id,index: i});
                    let phase   = (minute-start)/(end-start);
                    let curve   = Math.sin(phase*Math.PI*2+index*.8);
                    let value   = metric==='oxygen'?
                        station.oxygen+curve*.36+SignalSeries.noise(i,index)+(station.id==='NJ'?phase*2.35+.66:0):
                        metric==='salinity'?station.salinity+curve*1.1+SignalSeries.noise(i,index):
                        station.temp+curve*.31+SignalSeries.noise(i,index);
                    rows.push({id:station.id+'-'+metric+'-'+i,station:station.id,minute,metric,
                        value:quality==='Withheld'?null:Number(value.toFixed(2)),quality,source:'Telemetry',sequence:startIndex+i});
                }
            }
        }
        return rows;
    }

    /**
     * @summary readings From Shift for this Watchroom module.
     * @param {*} state The state used by this operation.
     */
    static readingsFromShift(state) {
        let map = Object.fromEntries(definition(state.scenario).mission.map(m=>[m.id,m.station]));
        return Object.values(state.tasks).flatMap(row=>row.field?.readings.map((sample,i)=>({
            id:'field-'+row.id+'-'+i, station:map[row.id],task:row.id,crew:row.booking?.crew,proof:sample.proof,
            minute:sample.minute, metric:'oxygen', value:sample.value, quality:'Usable', source:'Field', sequence:i
        }))??[]).filter(row=>row.station);
    }

    /**
     * @summary match Signals for this Watchroom module.
     * @param {*} rows The rows used by this operation.
     * @param {Object} options Inputs for this operation.
     */
    static matchSignals(rows, {station,metric,quality,from,to}) {
        return rows.filter(r=>(!station||r.station===station)&&(!metric||r.metric===metric)&&
            (!quality||r.quality===quality)&&r.minute>=from&&r.minute<=to)
            .sort((a,b)=>a.minute-b.minute||a.id.localeCompare(b.id));
    }

    /**
     * @summary reading Summary for this Watchroom module.
     * @param {*} rows The rows used by this operation.
     */
    static readingSummary(rows) {
        let valid = rows.filter(row=>row.quality==='Usable'&&Number.isFinite(row.value));
        return {
            all:rows.length,
            usable:valid.length,
            withheld:rows.filter(r=>r.quality==='Withheld').length,
            last:valid.at(-1)?.value??null,
            field:valid.filter(r=>r.source==='Field').length
        };
    }
}
Neo.setupClass(SignalSeries);

export const {telemetry, readingsFromShift, matchSignals, readingSummary} = SignalSeries;

export const start = 6*60;
export const end = 10*60;
const step    = .5;
const metrics = ['oxygen','salinity','temperature'];
