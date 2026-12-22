import Text from './Text.mjs';

/**
 * @summary A text field which masks what is typed, using the browser's password input.
 * @class Neo.form.field.Password
 * @extends Neo.form.field.Text
 */
class Password extends Text {
    static config = {
        /**
         * @member {String} className='Neo.form.field.Password'
         * @protected
         */
        className: 'Neo.form.field.Password',
        /**
         * @member {String} ntype='passwordfield'
         * @protected
         */
        ntype: 'passwordfield',
        /**
         * Value for the inputType_ textfield config
         * @member {String} inputType='password'
         * @reactive
         */
        inputType: 'password'
    }
}

export default Neo.setupClass(Password);
