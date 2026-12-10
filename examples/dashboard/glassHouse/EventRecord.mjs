import Model from '../../../src/data/Model.mjs';

/**
 * @summary Record model for the live A2UI / Neural Link / WriteGuard possession tape in The Glass House.
 * @class Neo.examples.dashboard.glassHouse.EventRecord
 * @extends Neo.data.Model
 */
class EventRecord extends Model {
    static config = {
        /**
         * @member {String} className='Neo.examples.dashboard.glassHouse.EventRecord'
         * @protected
         */
        className: 'Neo.examples.dashboard.glassHouse.EventRecord',
        /**
         * @member {Object[]} fields
         */
        fields: [
            {name: 'cls',    type: 'Array'},
            {name: 'id',     type: 'String'},
            {name: 'kind',   type: 'String'},
            {name: 'text',   type: 'String'},
            {name: 'writer', type: 'String'}
        ]
    }
}

export default Neo.setupClass(EventRecord);
