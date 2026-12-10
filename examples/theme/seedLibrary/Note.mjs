import Component from '../../../src/component/Base.mjs';

/**
 * @summary What the slip says under its actions: why each failing field fails, and after a refused deposit how
 * many still do.
 *
 * The note stands below Deposit, so whatever it says, nothing above it moves and Deposit stays where the pointer
 * left it. Each failing field reads on its own full-width line, label first, at the size of the text around it. A
 * field keeps its own sentence in the page's reading order but does not show it: the note is where an error reads.
 * What the note says belongs to {@link Neo.examples.theme.seedLibrary.ViewportController}.
 * @class Neo.examples.theme.seedLibrary.Note
 * @extends Neo.component.Base
 */
class Note extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.seedLibrary.Note'
         * @protected
         */
        className: 'Neo.examples.theme.seedLibrary.Note',
        /**
         * @member {String[]} cls=['seed-library-slip-note']
         */
        cls: ['seed-library-slip-note'],
        /**
         * The sentence a refused deposit leaves: how many fields still need mending
         * @member {String|null} count_=null
         * @reactive
         */
        count_: null,
        /**
         * The errors the slip's fields show, in the slip's order
         * @member {Object[]|null} errors_=null
         * @reactive
         */
        errors_: null,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cn: [
            {tag: 'p', cls: ['seed-library-slip-count'], removeDom: true},
            {tag: 'ul', cls: ['seed-library-slip-errors'], removeDom: true, cn: []}
        ]}
    }

    /**
     * Triggered after the count config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetCount(value, oldValue) {
        let node = this.vdom.cn[0];

        node.removeDom = !value;
        node.text      = value || '';

        this.update()
    }

    /**
     * Triggered after the errors config got changed. A sentence's example follows its last colon ("…two digits:
     * B-04.") and stays on one line without its full stop, so it never splits at its hyphen and a visitor can copy it
     * back into the field as written.
     * @param {Object[]|null} value `{label, text}` per failing field
     * @param {Object[]|null} oldValue
     * @protected
     */
    afterSetErrors(value, oldValue) {
        let list = this.vdom.cn[1];

        list.cn = (value || []).map(({label, text}) => {
            let index = text.lastIndexOf(': ') + 1,
                cn    = [{tag: 'span', cls: ['seed-library-slip-error-label'], text: label}],
                stop;

            if (index) {
                stop = text.endsWith('.') ? '.' : '';

                cn.push(
                    {tag: 'span', text: ` ${text.slice(0, index)} `},
                    {tag: 'span', cls: ['seed-library-slip-example'], text: text.slice(index + 1, text.length - stop.length)},
                    {tag: 'span', text: stop}
                )
            } else {
                cn.push({tag: 'span', text: ` ${text}`})
            }

            return {tag: 'li', cn}
        });

        list.removeDom = !list.cn.length;

        this.update()
    }
}

export default Neo.setupClass(Note);
