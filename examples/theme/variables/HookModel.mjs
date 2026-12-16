import Model from '../../../src/data/Model.mjs';

/**
 * @summary Defines the data fields for a component theme hook.
 * @class Neo.examples.theme.variables.HookModel
 * @extends Neo.data.Model
 */
class HookModel extends Model {
    static config = {
        /**
         * @member {String} className
         * @protected
         */
        className: 'Neo.examples.theme.variables.HookModel',
        /**
         * @member {Object[]} fields
         * @protected
         */
        fields: [
            {name: 'id',         type: 'Int'},
            {name: 'component',  type: 'String'},
            {name: 'name',       type: 'String'},
            {name: 'roles',      type: 'auto'},
            {name: 'declaredIn', type: 'auto'},
            {name: 'readers',    type: 'auto'}
        ],
        /**
         * @member {String} keyProperty
         * @protected
         */
        keyProperty: 'id'
    };
}

export default Neo.setupClass(HookModel);
