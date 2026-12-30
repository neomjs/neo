import Model from '../../../src/data/Model.mjs';

/**
 * @summary Order record model for `examples/grid/localFirstDesk` using pure `calculate` fields with explicit
 * `depends` so `OrderStore` runs in Turbo Mode (`autoInitRecords: false`) over 50k–100k raw rows while
 * recalculating `lineTotal` reactively on inline quantity edits.
 *
 * @class Neo.examples.grid.localFirstDesk.OrderModel
 * @extends Neo.data.Model
 */
class OrderModel extends Model {
    static config = {
        /**
         * @member {String} className='Neo.examples.grid.localFirstDesk.OrderModel'
         * @protected
         */
        className: 'Neo.examples.grid.localFirstDesk.OrderModel',
        /**
         * @member {Object[]} fields
         */
        fields: [{
            name: 'orderId',
            type: 'String'
        }, {
            name: 'account',
            type: 'String'
        }, {
            name: 'region',
            type: 'String'
        }, {
            name: 'sku',
            type: 'String'
        }, {
            name: 'item',
            type: 'String'
        }, {
            name: 'quantity',
            type: 'Int'
        }, {
            name: 'unitPrice',
            type: 'Float'
        }, {
            name: 'status',
            type: 'String'
        }, {
            name: 'shipDate',
            type: 'Date'
        }, {
            calculate: data => Math.round(Math.max(0, data.quantity) * data.unitPrice * 100) / 100,
            depends  : ['quantity', 'unitPrice'],
            name     : 'lineTotal',
            type     : 'Float'
        }],
        /**
         * @member {String} keyProperty='orderId'
         */
        keyProperty: 'orderId'
    }
}

export default Neo.setupClass(OrderModel);
