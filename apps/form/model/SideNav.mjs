import Model from '../../../src/data/Model.mjs';

/**
 * @summary Data model of a step in the form demo's side navigation: its number, name and validation state.
 *
 * @class Form.model.SideNav
 * @extends Neo.data.Model
 */
class SideNav extends Model {
    static config = {
        /**
         * @member {String} className='Form.model.SideNav'
         * @protected
         */
        className: 'Form.model.SideNav',
        /**
         * @member {Object[]} fields
         */
        fields: [{
            name: 'cardIndex',
            type: 'Integer'
        }, {
            name        : 'formState',
            type        : 'String',
            defaultValue: 'clean'
        }, {
            name: 'id',
            type: 'String'
        }, {
            name: 'name',
            type: 'String'
        }]
    }
}

export default Neo.setupClass(SideNav);
