import Button        from '../../../src/button/Base.mjs';
import Component     from '../../../src/component/Base.mjs';
import Container     from '../../../src/container/Base.mjs';
import FormContainer from '../../../src/form/Container.mjs';
import TextField     from '../../../src/form/field/Text.mjs';

/**
 * @summary The deposit slip: seven fields, each with the sentence that says how to mend it.
 *
 * The slip owns its rules. A returned slip arrives with the values it was written with, and the form's `validate()`
 * shows every failing field at once. The number fields are text fields with validators, not `form.field.Number`:
 * a Number field clamps its value into range when it loses focus, and a value the page corrects by itself is a repair
 * nobody made. What the visitor does with the slip belongs to {@link Neo.examples.theme.seedLibrary.ViewportController}.
 * @class Neo.examples.theme.seedLibrary.Slip
 * @extends Neo.form.Container
 */
class Slip extends FormContainer {
    /**
     * The earliest harvest year the library takes
     * @member {Number} firstHarvest=2000
     * @static
     */
    static firstHarvest = 2000

    static config = {
        /**
         * @member {String} className='Neo.examples.theme.seedLibrary.Slip'
         * @protected
         */
        className: 'Neo.examples.theme.seedLibrary.Slip',
        /**
         * @member {String[]} cls=['seed-library-slip']
         */
        cls: ['seed-library-slip'],
        /**
         * The heading, the seven fields, the note and the actions
         * @member {Object[]} items
         */
        items: [{
            module: Component,
            bind  : {text: data => data.slipTitle},
            cls   : ['seed-library-slip-title'],
            tag   : 'h2'
        }, {
            module           : TextField,
            clearable        : false,
            errorTextRequired: 'Name the variety.',
            labelPosition    : 'top',
            labelText        : 'Variety',
            name             : 'variety',
            required         : true
        }, {
            module           : TextField,
            clearable        : false,
            errorTextRequired: 'Name the kind.',
            labelPosition    : 'top',
            labelText        : 'Kind',
            name             : 'kind',
            required         : true
        }, {
            module: Container,
            cls   : ['seed-library-slip-row'],
            layout: 'base',

            items: [{
                module           : TextField,
                clearable        : false,
                errorTextRequired: 'A harvest year from 2000 to this year.',
                labelPosition    : 'top',
                labelText        : 'Harvested',
                name             : 'harvested',
                required         : true,
                validator        : 'up.validateHarvested'
            }, {
                module           : TextField,
                clearable        : false,
                errorTextRequired: 'How many of 100 seeds sprouted: 0 to 100.',
                labelPosition    : 'top',
                labelText        : 'Germination',
                name             : 'germination',
                required         : true,
                validator        : 'up.validateGermination'
            }, {
                module           : TextField,
                clearable        : false,
                errorTextRequired: 'At least one packet.',
                labelPosition    : 'top',
                labelText        : 'Packets',
                name             : 'packets',
                required         : true,
                validator        : 'up.validatePackets'
            }]
        }, {
            module: Container,
            cls   : ['seed-library-slip-row'],
            layout: 'base',

            items: [{
                module               : TextField,
                clearable            : false,
                errorTextInputPattern: () => 'A letter A to F, a dash, two digits: B-04.',
                errorTextRequired    : 'A letter A to F, a dash, two digits: B-04.',
                inputPattern         : /^[A-F]-\d{2}$/,
                labelPosition        : 'top',
                labelText            : 'Drawer',
                name                 : 'drawer',
                required             : true
            }, {
                module       : TextField,
                clearable    : false,
                cls          : ['seed-library-from'],
                labelPosition: 'top',
                labelText    : 'From',
                name         : 'source'
            }]
        }, {
            module   : Component,
            bind     : {text: data => data.note},
            cls      : ['seed-library-slip-note'],
            reference: 'slip-note'
        }, {
            module: Container,
            cls   : ['seed-library-slip-actions'],
            layout: 'base',

            items: [{
                module   : Button,
                bind     : {disabled: data => data.returned < 1},
                handler  : 'onNextReturnedClick',
                reference: 'next-returned-button',
                text     : 'Next returned slip',
                ui       : 'secondary'
            }, {
                module   : Button,
                handler  : 'onNewSlipClick',
                reference: 'new-slip-button',
                text     : 'New slip',
                ui       : 'tertiary'
            }, {
                module   : Button,
                handler  : 'onDepositClick',
                reference: 'deposit-button',
                text     : 'Deposit',
                ui       : 'primary'
            }]
        }],
        /**
         * @member {String} layout='base'
         */
        layout: 'base'
    }

    /**
     * @summary Whether a field's value is a whole number inside a range: the number fields' one rule.
     * @param {Number|String|null} value The field's value, a number from a record or the text the visitor typed
     * @param {Number}             min   The smallest whole number allowed
     * @param {Number}             max   The largest whole number allowed
     * @returns {Boolean}
     */
    isWholeNumberWithin(value, min, max) {
        let text = String(value ?? '').trim();

        return /^-?\d+$/.test(text) && +text >= min && +text <= max
    }

    /**
     * @summary Germination is the share of a hundred seeds that sprouted in the library's test.
     * @param {Neo.form.field.Text} field
     * @returns {Boolean|String} true, or the sentence that says how to mend the field
     */
    validateGermination(field) {
        return this.isWholeNumberWithin(field.value, 0, 100) || 'How many of 100 seeds sprouted: 0 to 100.'
    }

    /**
     * @summary A harvest year lies between the library's first and this year.
     * @param {Neo.form.field.Text} field
     * @returns {Boolean|String} true, or the sentence that says how to mend the field
     */
    validateHarvested(field) {
        return this.isWholeNumberWithin(field.value, Slip.firstHarvest, new Date().getFullYear()) ||
            'A harvest year from 2000 to this year.'
    }

    /**
     * @summary A deposit holds at least one packet.
     * @param {Neo.form.field.Text} field
     * @returns {Boolean|String} true, or the sentence that says how to mend the field
     */
    validatePackets(field) {
        return this.isWholeNumberWithin(field.value, 1, Number.MAX_SAFE_INTEGER) || 'At least one packet.'
    }
}

export default Neo.setupClass(Slip);
