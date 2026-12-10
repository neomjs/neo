import Text from './Text.mjs';

/**
 * @summary Text field configured for email input with client-side address validation.
 * @class Neo.form.field.Email
 * @extends Neo.form.field.Text
 */
class Email extends Text {
    /**
     * See: https://html.spec.whatwg.org/multipage/input.html#valid-e-mail-address
     * @member {RegExp} emailRegex
     * @protected
     * @static
     */
    static emailRegex = /^[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i

    static config = {
        /**
         * @member {String} className='Neo.form.field.Email'
         * @protected
         */
        className: 'Neo.form.field.Email',
        /**
         * @member {String} ntype='emailfield'
         * @protected
         */
        ntype: 'emailfield',
        /**
         * Error message shown when the value is not a valid email address (defaults to `'Not a valid email address'`).
         * @member {String} errorTextValidEmail
         */
        errorTextValidEmail: 'Not a valid email address',
        /**
         * @member {String} inputType='email'
         * @reactive
         */
        inputType: 'email'
    }

    /**
     * Checks for client-side field errors
     * @param {Boolean} silent=true
     * @returns {Boolean} Returns true in case there are no client-side errors
     */
    validate(silent=true) {
        let me          = this,
            returnValue = super.validate(silent),
            {value}     = me;

        if (returnValue) {
            if (value && !Email.emailRegex.test(value)) {
                me._error = me.errorTextValidEmail;
                returnValue = false
            }
        }

        !returnValue && !me.clean && me.updateError(me._error, silent);

        return returnValue
    }
}

export default Neo.setupClass(Email);
