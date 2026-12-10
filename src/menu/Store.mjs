import Model     from './Model.mjs';
import BaseStore from '../../src/data/Store.mjs';

/**
 * @summary Store managing Neo.menu.Model records for flat menu hierarchies.
 * @class Neo.menu.Store
 * @extends Neo.data.Store
 */
class Store extends BaseStore {
    static config = {
        /**
         * @member {String} className='Neo.menu.Store'
         * @protected
         */
        className: 'Neo.menu.Store',
        /**
         * @member {Neo.menu.Model} model=Model
         * @reactive
         */
        model: Model
    }
}

export default Neo.setupClass(Store);
