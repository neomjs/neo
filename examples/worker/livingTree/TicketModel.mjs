import Model from '../../../src/data/Model.mjs';

/**
 * @summary Compact record schema for one issue or pull request light in the Living Tree.
 *
 * Intentionally omits issue titles and bodies so cache entries, Data Worker transfers and
 * in-memory store records stay lightweight even across tens of thousands of entries.
 *
 * @class Neo.examples.worker.livingTree.TicketModel
 * @extends Neo.data.Model
 */
class TicketModel extends Model {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.livingTree.TicketModel'
         * @protected
         */
        className: 'Neo.examples.worker.livingTree.TicketModel',
        /**
         * @member {Object[]} fields
         * @reactive
         */
        fields: [{
            name: 'author',
            type: 'String'
        }, {
            name: 'closed',
            type: 'Integer'
        }, {
            name: 'closedAt',
            type: 'String'
        }, {
            name: 'createdAt',
            type: 'String'
        }, {
            name: 'id',
            type: 'Integer'
        }, {
            name: 'kind',
            type: 'String'
        }, {
            name: 'number',
            type: 'Integer'
        }, {
            name: 'opened',
            type: 'Integer'
        }, {
            name: 'state',
            type: 'String'
        }, {
            name: 'subs',
            type: 'Integer'
        }],
        /**
         * @member {String} keyProperty='id'
         * @reactive
         */
        keyProperty: 'id'
    }
}

export default Neo.setupClass(TicketModel);
