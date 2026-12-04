import Component     from '../../../src/component/Base.mjs';
import Container     from '../../../src/container/Base.mjs';
import Day           from './Day.mjs';
import Segmented     from '../../../src/button/Segmented.mjs';
import ThemeSwitcher from '../../../src/button/ThemeSwitcher.mjs';

/**
 * @summary The head of the page: its name, its one rule and what its lines are, the day said and the day kept, the
 * voice picker and the scheme switch.
 *
 * What is said is the voice and changes with the language: the title, the rule, the day in words and the captions.
 * What is kept does not: the day as `YYYY-MM-DD`. The picker names each voice in its own language and names itself in
 * the voice that is set.
 *
 * @class Neo.examples.theme.daybook.Head
 * @extends Neo.container.Base
 */
class Head extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.daybook.Head'
         * @protected
         */
        className: 'Neo.examples.theme.daybook.Head',
        /**
         * @member {String[]} cls=['daybook-head']
         */
        cls: ['daybook-head'],
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Container,
            cls   : ['daybook-name'],
            layout: 'base',

            items: [{
                module: Component,
                vdom  : {tag: 'h1', i18n: {text: 'daybook.title'}}
            }, {
                module: Component,
                cls   : ['daybook-rule'],
                vdom  : {tag: 'p', i18n: {text: 'daybook.rule'}}
            }, {
                module: Component,
                cls   : ['daybook-lede'],
                vdom  : {tag: 'p', i18n: {text: 'daybook.lede'}}
            }]
        }, {
            module: Container,
            cls   : ['daybook-days'],
            layout: 'base',

            items: [{
                module: Component,
                cls   : ['daybook-caption'],
                vdom  : {tag: 'span', i18n: {text: 'daybook.head.said'}}
            }, {
                module: Day,
                bind  : {day: 'today'},
                cls   : ['daybook-said']
            }, {
                module: Component,
                cls   : ['daybook-caption'],
                vdom  : {tag: 'span', i18n: {text: 'daybook.head.kept'}}
            }, {
                module: Component,
                bind  : {text: 'today'},
                cls   : ['daybook-kept'],
                tag   : 'span'
            }]
        }, {
            module: Container,
            cls   : ['daybook-voice'],
            layout: 'base',

            items: [{
                module: Component,
                cls   : ['daybook-caption'],
                vdom  : {tag: 'span', i18n: {text: 'daybook.voice.label'}}
            }, {
                module   : Segmented,
                choices  : [{text: 'English', value: 'en'}, {text: 'Deutsch', value: 'de'}, {text: 'Denglisch', value: 'de-x-clio'}],
                listeners: {change: 'onVoiceChange'},
                reference: 'voice'
            }]
        }, {
            module     : ThemeSwitcher,
            themeLabels: {'neo-theme-clio-dark': 'In Order Dark', 'neo-theme-clio-light': 'In Order Light'}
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
         * @member {String} tag='header'
         */
        tag: 'header'
    }

    /**
     * @summary Names the picker in the voice that is set, and shows that voice chosen.
     */
    applyVoice() {
        let me = this;

        me.getItem('voice').set({ariaLabel: me.t('daybook.voice.label'), value: me.getLocaleProvider()?.getLocale()})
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

export default Neo.setupClass(Head);
