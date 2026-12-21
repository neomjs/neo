import Model from '../../../src/data/Model.mjs';

/**
 * @summary A planned crew visit shown in the shift work-order store.
 * @class Neo.examples.tidewatchWatchroom.shift.WorkOrder
 */
class WorkOrder extends Model {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className  : 'Neo.examples.tidewatchWatchroom.shift.WorkOrder',
        /**
         * @member {Array} fields Configures fields for work order.
         */
        fields     : [
            {name:'id',type:'String'},
            {name:'title',type:'String'},
            {name:'station',type:'String'},
            {name:'status',type:'String'},
            {name:'crew',type:'String'},
            {name:'access',type:'String'},
            {name:'visit',type:'String'}
        ],
        /**
         * @member {String} keyProperty Configures key property for work order.
         */
        keyProperty: 'id'
    }
}
export default Neo.setupClass(WorkOrder);
