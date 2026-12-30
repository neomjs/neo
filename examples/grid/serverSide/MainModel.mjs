import Model from '../../../src/data/Model.mjs';

/**
 * @summary One fictional order received from the simulated server.
 * @class Neo.examples.grid.serverSide.MainModel
 * @extends Neo.data.Model
 */
class MainModel extends Model {
    static config = {
        /**
         * @member {String} className='Neo.examples.grid.serverSide.MainModel'
         * @protected
         */
        className: 'Neo.examples.grid.serverSide.MainModel',
        /**
         * One order: numeric `id` and `amount`, string `customer` and `country`.
         * @member {Object[]} fields
         */
        fields   : [
            {name: 'id', type: 'Integer'},
            {name: 'customer', type: 'String'},
            {name: 'country', type: 'String'},
            {name: 'amount', type: 'Integer'}
        ]
    }
}

export default Neo.setupClass(MainModel);
