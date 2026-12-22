import Store     from '../../../src/data/Store.mjs';
import WorkOrder from './WorkOrder.mjs';

/**
 * @summary A read projection for the dispatch desk; edits travel through ShiftLedger.
 * @class Neo.examples.tidewatchWatchroom.shift.WorkStore
 */
class WorkStore extends Store {
    static config = {
        /**
         * @member {String} className
         */
        className  : 'Neo.examples.tidewatchWatchroom.shift.WorkStore',
        /**
         * @member {String} keyProperty
         */
        keyProperty: 'id',
        /**
         * @member {*} model
         */
        model      : WorkOrder
    }
}
export default Neo.setupClass(WorkStore);
