import Model from '../../../src/data/Model.mjs';

/**
 * @summary A timestamped sample from a synthetic estuary monitoring station.
 * @class Neo.examples.tidewatchWatchroom.shift.Signal
 */
class Signal extends Model {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.shift.Signal',
        /**
         * @member {Array} fields Configures fields for signal.
         */
        fields:[
            {name:'id',type:'String'}, {name:'station',type:'String'}, {name:'metric',type:'String'},
            {name:'time',type:'String'}, {name:'value',type:'String'}, {name:'quality',type:'String'},
            {name:'source',type:'String'}
        ],
        /**
         * @member {String} keyProperty Configures key property for signal.
         */
        keyProperty:'id'
    }
}
export default Neo.setupClass(Signal);
