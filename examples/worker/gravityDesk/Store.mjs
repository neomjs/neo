import BodyModel from './Model.mjs';
import Store     from '../../../src/data/Store.mjs';

/**
 * @summary Keeps the ephemeris records stable between changes to the list of bodies.
 * @class Neo.examples.worker.gravityDesk.Store
 * @extends Neo.data.Store
 */
class BodyStore extends Store {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.Store'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.Store',
        /**
         * @member {Neo.data.Model} model=BodyModel
         * @reactive
         */
        model: BodyModel
    }

    /**
     * @summary Publishes one batch per tick. Only a launch, merger, deletion or reset
     * replaces the record set.
     * @param {Object[]} rows
     */
    syncBodies(rows) {
        let me = this;

        if (rows.length === me.count && rows.every((row, index) => row.id === me.getAt(index).id)) {
            me.updateRecords(rows)
        } else {
            me.data = rows
        }
    }
}

export default Neo.setupClass(BodyStore);
