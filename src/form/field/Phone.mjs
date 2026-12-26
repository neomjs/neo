import Text from './Text.mjs';

/**
 * @summary An extended form.field.Text which uses an input type 'tel'.
 * @class Neo.form.field.Phone
 * @extends Neo.form.field.Text
 */
class Phone extends Text {
    static config = {
        /**
         * @member {String} className='Neo.form.field.Phone'
         * @protected
         */
        className: 'Neo.form.field.Phone',
        /**
         * @member {String} ntype='phonefield'
         * @protected
         */
        ntype: 'phonefield',
        /**
         * data passes inputPattern, maxLength, minLength & valueLength properties
         * @member {Function} errorTextInputPattern=data=>`Not a valid phone number``
         */
        errorTextInputPattern: data => `Not a valid phone number`,
        /**
         * Accepts formatted numbers with an optional leading plus and balanced digit-only parentheses.
         * Digit groups may follow a country code; spaces, dots, hyphens and slashes retain their existing use.
         * This checks input syntax, not whether a phone number is allocated or reachable.
         * @member {RegExp|null} inputPattern
         * @reactive
         */
        inputPattern: /^\+?(?:[0-9]|\([0-9]+\))(?:[0-9/]|[-\s.](?=[0-9/(])|\([0-9]+\))*$/,
        /**
         * @member {Boolean} inputPatternDOM=false
         * @reactive
         */
        inputPatternDOM: false,
        /**
         * Value for the inputType_ textfield config
         * @member {String} inputType='tel'
         * @reactive
         */
        inputType: 'tel'
    }
}

export default Neo.setupClass(Phone);
