import Component from '../../../src/component/Base.mjs';
import Notation  from './Notation.mjs';

/**
 * @summary Two pans for the two runs of Note G, at the same size and weight. A pan holds the B₇ its table computed
 * once that table ran to the end. The balance judges only when both pans are loaded: ✓ marks the value that
 * equals −1/30, which is B₈ in today's numbering, and ✗ the other.
 * @class Neo.examples.theme.noteG.Balance
 * @extends Neo.component.Base
 */
class Balance extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.noteG.Balance'
         * @protected
         */
        className: 'Neo.examples.theme.noteG.Balance',
        /**
         * @member {String[]} cls=['noteg-balance']
         */
        cls: ['noteg-balance'],
        /**
         * The B₇ the table as corrected computed, null until it ran to the end.
         * @member {String|null} corrected_=null
         * @reactive
         */
        corrected_: null,
        /**
         * The B₇ a correct run computes.
         * @member {String} expected='−1/30'
         */
        expected: '−1/30',
        /**
         * The pans from left to right, each naming the config that holds its value.
         * @member {Object[]} pans
         */
        pans: [{key: 'printed', label: 'As printed (1843)'}, {key: 'corrected', label: 'As corrected'}],
        /**
         * The B₇ the table as printed computed, null until it ran to the end.
         * @member {String|null} printed_=null
         * @reactive
         */
        printed_: null,
        /**
         * @member {Object} _vdom
         */
        _vdom: {'aria-live': 'polite', cn: []}
    }

    /**
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetCorrected(value, oldValue) {
        this.renderPans()
    }

    /**
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetPrinted(value, oldValue) {
        this.renderPans()
    }

    /**
     * @param {String|null} value   The pan's value
     * @param {Boolean}     loaded  True once both pans hold a value
     * @returns {String}
     */
    describePan(value, loaded) {
        let {expected} = this;

        if (value === null) {
            return 'Run this table to B₇.'
        }

        if (!loaded) {
            return 'Waiting for the other pan.'
        }

        return value === expected ? '✓ equals ' + expected : '✗ is not ' + expected
    }

    /**
     * @summary Renders the beam and both pans. A pan gets its verdict class only when both pans are loaded.
     */
    renderPans() {
        let me     = this,
            loaded = me.pans.every(({key}) => me[key] !== null);

        me.vdom.cn = [{cls: ['noteg-beam'], 'aria-hidden': true}, {
            cls: ['noteg-pans'],
            cn : me.pans.map(({key, label}) => {
                let value = me[key];

                return {
                    tag: 'section',
                    cls: ['noteg-pan', 'noteg-pan-' + key, ...(loaded ? [value === me.expected ? 'noteg-true' : 'noteg-false'] : [])],
                    cn : [{cls: ['noteg-pan-label'], text: label}, {
                        cls: ['noteg-pan-value'],
                        cn : [
                            {...Notation.typeset('B₇ ='), cls: ['noteg-pan-symbol']},
                            {tag: 'span', cls: ['noteg-pan-number'], text: value ?? '?'}
                        ]
                    }, {
                        cls : ['noteg-pan-verdict'],
                        text: me.describePan(value, loaded)
                    }]
                }
            })
        }];

        me.update()
    }
}

export default Neo.setupClass(Balance);
