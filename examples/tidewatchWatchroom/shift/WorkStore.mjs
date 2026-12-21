import Store     from '../../../src/data/Store.mjs';
import WorkOrder from './WorkOrder.mjs';

/**
 * @summary A read projection for the dispatch desk; edits travel through ShiftLedger.
 * @class Neo.examples.tidewatchWatchroom.shift.WorkStore
 */
class WorkStore extends Store {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className  : 'Neo.examples.tidewatchWatchroom.shift.WorkStore',
        /**
         * @member {String} keyProperty Configures key property for work store.
         */
        keyProperty: 'id',
        /**
         * @member {*} model Configures model for work store.
         */
        model      : WorkOrder
    }
}
export default Neo.setupClass(WorkStore);
