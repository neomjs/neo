import Component from '../../../src/component/Base.mjs';

/**
 * @summary A sentence about a number, said in the voice the page is set to.
 *
 * The sentence is a VDOM `i18n` node: the message `key` names it, the `count` picks its plural form and fills
 * `{count}`, and `{total}` carries the same number in the voice's own digit grouping, 28,920 or 28.920. The sentence
 * says itself again when the number or the voice changes, and the numeral in it is the only thing that is not a word.
 *
 * @class Neo.examples.theme.daybook.Sentence
 * @extends Neo.component.Base
 */
class Sentence extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.daybook.Sentence'
         * @protected
         */
        className: 'Neo.examples.theme.daybook.Sentence',
        /**
         * The number the sentence is about.
         * @member {Number} count_=0
         * @reactive
         */
        count_: 0,
        /**
         * The key of the message, `daybook.sum` for example.
         * @member {String|null} key_=null
         * @reactive
         */
        key_: null,
        /**
         * @member {Boolean} localized=true
         */
        localized: true,
        /**
         * @member {String} tag='span'
         */
        tag: 'span'
    }

    /**
     * @summary Says the sentence again for a new number.
     * @param {Number} value    The new number
     * @param {Number} oldValue The number it replaces
     * @protected
     */
    afterSetCount(value, oldValue) {
        this.isConstructed && this.syncSentence()
    }

    /**
     * @summary Says the sentence again for a new message.
     * @param {String|null} value    The new key
     * @param {String|null} oldValue The key it replaces
     * @protected
     */
    afterSetKey(value, oldValue) {
        this.isConstructed && this.syncSentence()
    }

    /**
     * @summary Says the sentence for the first time, once the number and the voice are known.
     */
    onConstructed() {
        super.onConstructed();
        this.syncSentence()
    }

    /**
     * @summary Says the sentence again in the new voice, with the number in its digit grouping.
     * @param {Object} payload What the provider says about the change
     * @protected
     */
    onLocaleChange(payload) {
        this.syncSentence()
    }

    /**
     * @summary Declares the sentence for the current number and voice, and renders it.
     */
    syncSentence() {
        let me      = this,
            {count} = me,
            locale  = me.getLocaleProvider()?.getLocale();

        me.vdom.i18n = {text: {count, key: me.key, params: {count, total: new Intl.NumberFormat(locale).format(count)}}};
        me.update()
    }
}

export default Neo.setupClass(Sentence);
