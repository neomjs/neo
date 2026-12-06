import Button        from '../../../src/button/Base.mjs';
import Component     from '../../../src/component/Base.mjs';
import Container     from '../../../src/container/Base.mjs';
import Deposit       from './Deposit.mjs';
import FormContainer from '../../../src/form/Container.mjs';
import Note          from './Note.mjs';
import TextField     from '../../../src/form/field/Text.mjs';

/**
 * @summary The deposit slip: seven fields and, under its actions, the note that says how to mend each failing one.
 *
 * The slip shows the record's rules ({@link Neo.examples.theme.seedLibrary.Deposit.rules Deposit.rules}) as fields
 * that say how to mend them. A returned slip arrives with the values it was written with, and the form's `validate()`
 * shows every failing field at once: the same values the ledger shows as cracks, since both read one table. Every
 * field but From is required, and From says so. The number fields are text fields with validators, not
 * `form.field.Number`: a Number field clamps its value into range when it loses focus, and a value the page corrects
 * by itself is a repair nobody made. What the visitor does with the slip belongs to
 * {@link Neo.examples.theme.seedLibrary.ViewportController}.
 * @class Neo.examples.theme.seedLibrary.Slip
 * @extends Neo.form.Container
 */
class Slip extends FormContainer {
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
         * The heading, the seven fields, the actions and the note
         * @member {Object[]} items
         */
        items: [{
            module: Component,
            bind  : {text: data => data.slipTitle},
            cls   : ['seed-library-slip-title'],
            tag   : 'h2'
        }, {
            module               : TextField,
            clearable            : false,
            errorPositionAbsolute: true,
            errorTextRequired    : 'Name the variety.',
            labelPosition        : 'top',
            labelText            : 'Variety',
            name                 : 'variety',
            required             : true
        }, {
            module               : TextField,
            clearable            : false,
            errorPositionAbsolute: true,
            errorTextRequired    : 'Name the kind.',
            labelPosition        : 'top',
            labelText            : 'Kind',
            name                 : 'kind',
            required             : true
        }, {
            module: Container,
            cls   : ['seed-library-slip-row'],
            layout: 'base',

            items: [{
                module               : TextField,
                clearable            : false,
                errorPositionAbsolute: true,
                errorTextRequired    : 'A harvest year from 2000 to this year.',
                labelPosition        : 'top',
                labelText            : 'Harvested',
                name                 : 'harvested',
                required             : true,
                validator            : 'up.validateHarvested'
            }, {
                module               : TextField,
                clearable            : false,
                errorPositionAbsolute: true,
                errorTextRequired    : 'How many of 100 seeds sprouted: 0 to 100.',
                labelPosition        : 'top',
                labelText            : 'Germination',
                name                 : 'germination',
                required             : true,
                validator            : 'up.validateGermination'
            }, {
                module               : TextField,
                clearable            : false,
                errorPositionAbsolute: true,
                errorTextRequired    : 'At least one packet.',
                labelPosition        : 'top',
                labelText            : 'Packets',
                name                 : 'packets',
                required             : true,
                validator            : 'up.validatePackets'
            }]
        }, {
            module: Container,
            cls   : ['seed-library-slip-row'],
            layout: 'base',

            items: [{
                module               : TextField,
                clearable            : false,
                errorPositionAbsolute: true,
                errorTextRequired    : 'A letter A to F, a dash, two digits: B\u{2011}04.',
                labelPosition        : 'top',
                labelText            : 'Drawer',
                name                 : 'drawer',
                required             : true,
                validator            : 'up.validateDrawer'
            }, {
                module          : TextField,
                clearable       : false,
                cls             : ['seed-library-from'],
                labelPosition   : 'top',
                labelText       : 'From',
                name            : 'source',
                showOptionalText: true
            }]
        }, {
            module: Container,
            cls   : ['seed-library-slip-actions'],
            layout: 'base',

            items: [{
                module   : Button,
                bind     : {hidden: data => data.returned < 1},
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
        }, {
            module   : Note,
            bind     : {count: data => data.note, errors: data => data.errors},
            reference: 'slip-note'
        }],
        /**
         * @member {String} layout='base'
         */
        layout: 'base'
    }

    /**
     * @summary Shows a record as the slip it was written on: each field takes the record's value of its name.
     * @param {Neo.examples.theme.seedLibrary.Deposit} record
     * @returns {Promise<void>}
     */
    async showRecord(record) {
        await this.reset(Object.fromEntries((await this.getFields()).map(field => [field.name, record[field.name]])))
    }

    /**
     * @summary A drawer is named by a letter A to F, a dash and two digits. The example's hyphen does not break, so
     * the note never splits it across two lines.
     * @param {Neo.form.field.Text} field
     * @returns {Boolean|String} true, or the sentence that says how to mend the field
     */
    validateDrawer(field) {
        return Deposit.rules.drawer(field.value) || 'A letter A to F, a dash, two digits: B\u{2011}04.'
    }

    /**
     * @summary Germination is the share of a hundred seeds that sprouted in the library's test.
     * @param {Neo.form.field.Text} field
     * @returns {Boolean|String} true, or the sentence that says how to mend the field
     */
    validateGermination(field) {
        return Deposit.rules.germination(field.value) || 'How many of 100 seeds sprouted: 0 to 100.'
    }

    /**
     * @summary A harvest year lies between the library's first and this year.
     * @param {Neo.form.field.Text} field
     * @returns {Boolean|String} true, or the sentence that says how to mend the field
     */
    validateHarvested(field) {
        return Deposit.rules.harvested(field.value) || 'A harvest year from 2000 to this year.'
    }

    /**
     * @summary A deposit holds at least one packet.
     * @param {Neo.form.field.Text} field
     * @returns {Boolean|String} true, or the sentence that says how to mend the field
     */
    validatePackets(field) {
        return Deposit.rules.packets(field.value) || 'At least one packet.'
    }
}

export default Neo.setupClass(Slip);
