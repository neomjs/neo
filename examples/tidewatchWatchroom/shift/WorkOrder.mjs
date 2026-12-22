import Model from '../../../src/data/Model.mjs';

/**
 * @summary A planned crew visit shown in the shift work-order store.
 * @class Neo.examples.tidewatchWatchroom.shift.WorkOrder
 */
class WorkOrder extends Model {
    static config = {
        /**
         * @member {String} className
         */
        className  : 'Neo.examples.tidewatchWatchroom.shift.WorkOrder',
        /**
         * @member {Array} fields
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
         * @member {String} keyProperty
         */
        keyProperty: 'id'
    }
}
export default Neo.setupClass(WorkOrder);
