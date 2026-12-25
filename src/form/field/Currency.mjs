import Number from './Number.mjs';

/**
 * @summary A number field for money amounts, which reads and shows them with two decimals.
 *
 * {@link #maxValue} is 1,000,000 by default and the inherited minimum stays 0, so negative amounts need a lower
 * `minValue`. It adds no currency symbol. With {@link #useLocalizedFormat}, it reads and shows the decimal separator of
 * the field's locale.
 * @class Neo.form.field.Currency
 * @extends Neo.form.field.Number
 */
class Currency extends Number {
    static config = {
        /**
         * @member {String} className='Neo.form.field.Currency'
         * @protected
         */
        className: 'Neo.form.field.Currency',
        /**
         * @member {String} ntype='currencyfield'
         * @protected
         */
        ntype: 'currencyfield',
        /**
         * The highest amount the field accepts, so a higher one changes to it when the focus leaves the field
         * @member {Number} maxValue=1000000
         * @reactive
         */
        maxValue: 1000000,
        /**
         * @member {Number} stepSize=0.01
         * @reactive
         */
        stepSize: 0.01
    }

    /**
     * @member {Number} minFractionDigits=2
     * @protected
     */
    minFractionDigits = 2

    /**
     * @param {String|null} value
     * @returns {Number}
     */
    inputValueAdjustor(value) {
        if (this.useLocalizedFormat) {
            value = super.inputValueAdjustor(value);

            return value === null ? null : +value.toFixed(2)
        }

        if (value === '') {
            return null
        }

        if (Neo.isString(value)) {
            value = parseFloat(value).toFixed(2);

            return parseInt(value.replace('.', '')) / 100
        }

        return value
    }

    /**
     * @param {Number|null} value
     * @returns {String}
     */
    inputValueRenderer(value) {
        if (this.useLocalizedFormat) {
            return super.inputValueRenderer(value)
        }

        if (value === null) {
            return null
        }

        return value.toFixed(2)
    }
}

export default Neo.setupClass(Currency);
