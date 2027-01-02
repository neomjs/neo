import Example from '../model/Example.mjs';
import Store   from '../../../src/data/Store.mjs';

/**
 * @summary Store of the portal example catalog, grouped by category for the examples view.
 * @class Portal.store.Examples
 * @extends Neo.data.Store
 */
class Examples extends Store {
    static config = {
        /**
         * @member {String} className='Portal.store.Examples'
         * @protected
         */
        className: 'Portal.store.Examples',
        /**
         * @member {String} keyProperty='id'
         */
        keyProperty: 'id',
        /**
         * @member {Neo.data.Model} model=Example
         * @reactive
         */
        model: Example
    }
}

export default Neo.setupClass(Examples);
