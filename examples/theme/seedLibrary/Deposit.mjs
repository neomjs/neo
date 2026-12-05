import Model from '../../../src/data/Model.mjs';

/**
 * @summary One line of the Seed Library's ledger: a packet on the shelves, or a slip that came back.
 *
 * `status` reads Returned while a slip waits for a mend and Deposited once it has landed. `landed` marks the latest
 * landing until the visitor's next act. A returned slip keeps the values it was written with, even where they break
 * the slip's rules: the slip says what is wrong, the record does not correct it. Once deposited, `mended` names the
 * fields whose values broke those rules, and the ledger keeps a seam under each.
 * @class Neo.examples.theme.seedLibrary.Deposit
 * @extends Neo.data.Model
 */
class Deposit extends Model {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.seedLibrary.Deposit'
         * @protected
         */
        className: 'Neo.examples.theme.seedLibrary.Deposit',
        /**
         * @member {Object[]} fields
         */
        fields: [{
            name: 'drawer',
            type: 'String'
        }, {
            name: 'germination',
            type: 'Integer'
        }, {
            name: 'harvested',
            type: 'Integer'
        }, {
            name: 'id',
            type: 'Integer'
        }, {
            name: 'kind',
            type: 'String'
        }, {
            name        : 'landed',
            type        : 'Boolean',
            defaultValue: false
        }, {
            name        : 'mended',
            type        : 'Array',
            defaultValue: null
        }, {
            name: 'packets',
            type: 'Integer'
        }, {
            name: 'source',
            type: 'String'
        }, {
            name: 'status',
            type: 'String'
        }, {
            name: 'variety',
            type: 'String'
        }]
    }
}

export default Neo.setupClass(Deposit);
