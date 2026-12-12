import Store        from '../../../src/data/Store.mjs';
import HookModel    from './HookModel.mjs';

/**
 * @summary Stores component theme hook records for the Explorer Grid.
 * @class Neo.examples.theme.variables.HookStore
 * @extends Neo.data.Store
 */
class HookStore extends Store {
    static config = {
        /**
         * @member {String} className
         * @protected
         */
        className: 'Neo.examples.theme.variables.HookStore',
        /**
         * @member {Boolean} autoInitRecords
         * @protected
         */
        autoInitRecords: false,
        /**
         * @member {String} keyProperty
         * @protected
         */
        keyProperty: 'id',
        /**
         * @member {Neo.data.Model} model
         * @protected
         */
        model: HookModel
    };
}

export default Neo.setupClass(HookStore);
