import Button        from '../../../src/button/Base.mjs';
import Component     from '../../../src/component/Base.mjs';
import FormContainer from '../../../src/form/Container.mjs';
import TextArea      from '../../../src/form/field/TextArea.mjs';
import TextField     from '../../../src/form/field/Text.mjs';

/**
 * @summary The slip a new line is written on, before it is pencilled in: what it says and where it comes from.
 *
 * A line needs an entry; the source is optional here, and a line without one is pencilled in anyway. The labels, the
 * placeholder, the button and the refusal of an empty entry are the voice, and are set in the language of the page.
 * What is typed is the record, and keeps its own face.
 *
 * @class Neo.examples.theme.daybook.Slip
 * @extends Neo.form.Container
 */
class Slip extends FormContainer {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.daybook.Slip'
         * @protected
         */
        className: 'Neo.examples.theme.daybook.Slip',
        /**
         * @member {String[]} cls=['daybook-slip']
         */
        cls: ['daybook-slip'],
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Component,
            vdom  : {tag: 'h2', i18n: {text: 'daybook.slip.title'}}
        }, {
            module       : TextArea,
            labelPosition: 'top',
            name         : 'entry',
            reference    : 'entry',
            required     : true
        }, {
            module       : TextField,
            clearable    : false,
            labelPosition: 'top',
            name         : 'source',
            reference    : 'source'
        }, {
            module   : Button,
            flex     : 'none',
            handler  : 'onPencilClick',
            reference: 'pencil'
        }, {
            module: Component,
            cls   : ['daybook-hint'],
            vdom  : {tag: 'p', i18n: {text: 'daybook.slip.hint'}}
        }],
        /**
         * @member {Boolean} localized=true
         */
        localized: true
    }

    /**
     * @summary Sets the labels, the placeholder, the button and the refusal in the voice of the page.
     */
    applyVoice() {
        let me     = this,
            entry  = me.getItem('entry'),
            source = me.getItem('source');

        entry.errorTextRequired = me.t('daybook.slip.entryRequired');
        entry.labelText         = me.t('daybook.slip.entry');
        entry.error && entry.validate(false);

        source.set({labelText: me.t('daybook.slip.source'), placeholderText: me.t('daybook.slip.sourcePlaceholder')});

        me.getItem('pencil').text = me.t('daybook.slip.add')
    }

    /**
     * @summary Sets the voice for the first time.
     */
    onConstructed() {
        super.onConstructed();
        this.applyVoice()
    }

    /**
     * @summary Sets the voice anew.
     * @param {Object} payload What the provider says about the change
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);
        this.applyVoice()
    }

    /**
     * @summary Takes the line off the slip and clears it. A slip without an entry keeps what it holds and says that a
     * line needs one.
     * @returns {{entry: String, source: String|null}|null} The line, or null for a slip without an entry
     */
    take() {
        let me     = this,
            entry  = me.getItem('entry'),
            source = me.getItem('source'),
            line;

        if (!entry.validate(false)) {
            entry.focus();
            return null
        }

        line = {entry: entry.value, source: source.value};

        entry.reset();
        source.reset();

        return line
    }
}

export default Neo.setupClass(Slip);
