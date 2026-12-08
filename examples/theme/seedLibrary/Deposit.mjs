import Model from '../../../src/data/Model.mjs';

/**
 * @summary One line of the Seed Library's ledger: a packet on the shelves, or a slip that came back.
 *
 * `status` reads Returned while a slip waits for a mend and Deposited once it has landed. `landed` marks the latest
 * landing until the visitor's next act. A returned slip keeps the values it was written with, even where they break
 * the slip's rules: the slip says what is wrong, the record does not correct it. The record holds those rules
 * ({@link Neo.examples.theme.seedLibrary.Deposit.rules rules}), so `cracks` is calculated from its own values: while
 * the slip waits, each field whose value breaks a rule, mapped to that value. It stays true whatever writes the
 * record, and the ledger shows a crack under each. The deposit keeps them in `mended`: the ledger keeps a seam where
 * each crack was, and the seam says what it mended.
 * @class Neo.examples.theme.seedLibrary.Deposit
 * @extends Neo.data.Model
 */
class Deposit extends Model {
    /**
     * The earliest harvest year the library takes
     * @member {Number} firstHarvest=2000
     * @static
     */
    static firstHarvest = 2000
    /**
     * The slip's rules, one per field a slip requires: a value that is empty or fails its test breaks the slip. The
     * record's `cracks` and the slip's fields read this one table
     * @member {Object} rules
     * @static
     */
    static rules = {
        drawer     : value => /^[A-F]-\d{2}$/.test(value),
        germination: value => Deposit.isWholeNumberWithin({max: 100, min: 0, value}),
        harvested  : value => Deposit.isWholeNumberWithin({max: new Date().getFullYear(), min: Deposit.firstHarvest, value}),
        kind       : () => true,
        packets    : value => Deposit.isWholeNumberWithin({max: Number.MAX_SAFE_INTEGER, min: 1, value}),
        variety    : () => true
    }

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
            name     : 'cracks',
            type     : 'Object',
            calculate: data => data.status === 'Returned' ? Deposit.getCracks(data) : null
        }, {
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
            type        : 'Object',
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

    /**
     * @summary Whether a value breaks a field's rule: empty, as a required field reads it, or failing its test.
     * @param {String} field A key of {@link #rules}
     * @param {*}      value
     * @returns {Boolean}
     */
    static breaks(field, value) {
        return (value !== 0 && !value) || !Deposit.rules[field](value)
    }

    /**
     * @summary A slip's cracks: each field whose value breaks its rule, mapped to that value.
     * @param {Object} data A record's values
     * @returns {Object} Empty for a slip that breaks no rule
     */
    static getCracks(data) {
        return Object.fromEntries(Object.keys(Deposit.rules)
            .filter(field => Deposit.breaks(field, data[field]))
            .map(field => [field, data[field]]))
    }

    /**
     * @summary Whether a value is a whole number inside a range: the number fields' one rule.
     * @param {Object}             data
     * @param {Number}             data.max   The largest whole number allowed
     * @param {Number}             data.min   The smallest whole number allowed
     * @param {Number|String|null} data.value A number from a record or the text the visitor typed
     * @returns {Boolean}
     */
    static isWholeNumberWithin({max, min, value}) {
        let text = String(value ?? '').trim();

        return /^-?\d+$/.test(text) && +text >= min && +text <= max
    }
}

export default Neo.setupClass(Deposit);
