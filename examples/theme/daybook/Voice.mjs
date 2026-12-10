import Component     from '../../../src/component/Base.mjs';
import Container     from '../../../src/container/Base.mjs';
import Segmented     from '../../../src/button/Segmented.mjs';
import ThemeSwitcher from '../../../src/button/ThemeSwitcher.mjs';

/**
 * @summary The voice the page speaks in, what a change of voice changes, and the scheme switch.
 *
 * The picker names each voice in its own language and names itself in the voice that is set. The sentence below it is
 * the theme's law in the page's words: what is said changes with the voice, what is kept does not.
 *
 * @class Neo.examples.theme.daybook.Voice
 * @extends Neo.container.Base
 */
class Voice extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.daybook.Voice'
         * @protected
         */
        className: 'Neo.examples.theme.daybook.Voice',
        /**
         * @member {String[]} cls=['daybook-voice']
         */
        cls: ['daybook-voice'],
        /**
         * @member {Object[]} items
         */
        items: [{
            module     : ThemeSwitcher,
            themeLabels: {'neo-theme-clio-dark': 'In Order Dark', 'neo-theme-clio-light': 'In Order Light'}
        }, {
            module: Component,
            cls   : ['daybook-caption'],
            vdom  : {tag: 'span', i18n: {text: 'daybook.voice.label'}}
        }, {
            module   : Segmented,
            choices  : [{text: 'English', value: 'en'}, {text: 'Deutsch', value: 'de'}, {text: 'Denglisch', value: 'de-x-clio'}],
            listeners: {change: 'onVoiceChange'},
            reference: 'voice'
        }, {
            module: Component,
            cls   : ['daybook-hint'],
            vdom  : {tag: 'p', i18n: {text: 'daybook.voice.hint'}}
        }],
        /**
         * @member {String} layout='base'
         */
        layout: 'base',
        /**
         * @member {Boolean} localized=true
         */
        localized: true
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

export default Neo.setupClass(Voice);
