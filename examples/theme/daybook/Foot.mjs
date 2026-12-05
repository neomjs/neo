import Button    from '../../../src/button/Base.mjs';
import Component from '../../../src/component/Base.mjs';
import Container from '../../../src/container/Base.mjs';
import Sentence  from './Sentence.mjs';

/**
 * @summary The foot of the sheet: what is kept and what is in pencil, one note below that, and the two things a
 * visitor does about it.
 *
 * The sentences count what the state provider holds: `kept`, `pencil`, `total` and `refused`, the lines that Keep
 * refused for want of a source. The note has one place and says one thing at a time: why a line stayed in pencil
 * after a refused Keep, else what pencil is while a line is in pencil, else how many commits stand behind the kept
 * lines. Keep is the one primary action of the page. Erase takes the pencil off.
 *
 * @class Neo.examples.theme.daybook.Foot
 * @extends Neo.container.Base
 */
class Foot extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.daybook.Foot'
         * @protected
         */
        className: 'Neo.examples.theme.daybook.Foot',
        /**
         * @member {String[]} cls=['daybook-foot']
         */
        cls: ['daybook-foot'],
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Container,
            cls   : ['daybook-tally'],
            layout: 'base',

            items: [{
                module: Sentence,
                bind  : {count: 'kept'},
                cls   : ['daybook-tally-kept'],
                key   : 'daybook.tally.kept'
            }, {
                module: Sentence,
                bind  : {count: 'pencil'},
                cls   : ['daybook-tally-pencil'],
                key   : 'daybook.tally.pencil'
            }]
        }, {
            module: Sentence,
            bind  : {count: 'total', hidden: data => data.pencil > 0 || !!data.refused},
            cls   : ['daybook-sum'],
            key   : 'daybook.sum'
        }, {
            module: Component,
            bind  : {hidden: data => !data.pencil || !!data.refused},
            cls   : ['daybook-pencil-note'],
            vdom  : {tag: 'p', i18n: {text: 'daybook.pencilNote'}}
        }, {
            module: Sentence,
            bind  : {count: 'refused', hidden: data => !data.refused},
            cls   : ['daybook-refusal'],
            key   : 'daybook.refusal'
        }, {
            module: Container,
            cls   : ['daybook-actions'],
            layout: 'base',

            items: [{
                module   : Button,
                handler  : 'onEraseClick',
                reference: 'erase'
            }, {
                module   : Button,
                handler  : 'onKeepClick',
                reference: 'keep',
                ui       : 'primary'
            }]
        }],
        /**
         * @member {String} layout='base'
         */
        layout: 'base',
        /**
         * @member {Boolean} localized=true
         */
        localized: true,
        /**
         * @member {String} tag='footer'
         */
        tag: 'footer'
    }

    /**
     * @summary Sets the two buttons in the voice of the page.
     */
    applyVoice() {
        let me = this;

        me.getItem('erase').text = me.t('daybook.erase');
        me.getItem('keep').text  = me.t('daybook.keep')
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
}

export default Neo.setupClass(Foot);
