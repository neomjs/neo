import Component from '../../../src/component/Base.mjs';
import Notation  from './Notation.mjs';

/**
 * @summary The Engine's variables that Note G uses, in the plate's three groups: the data V1 to V3, the working
 * variables V4 to V13 and the result variables V21 to V24, which hold B1, B3, B5 and B7.
 * The variables the last operation wrote carry a mark.
 * @class Neo.examples.theme.noteG.Variables
 * @extends Neo.component.Base
 */
class Variables extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.noteG.Variables'
         * @protected
         */
        className: 'Neo.examples.theme.noteG.Variables',
        /**
         * @member {String[]} cls=['noteg-variables']
         */
        cls: ['noteg-variables'],
        /**
         * The plate's column groups, each with a title and the numbers of the variables it shows.
         * @member {Object[]} groups
         */
        groups: [
            {title: 'Data',              variables: [1, 2, 3]},
            {title: 'Working variables', variables: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13]},
            {title: 'Result variables',  variables: [21, 22, 23, 24]}
        ],
        /**
         * The names the plate gives a variable besides its number.
         * @member {Object} names={21:'B₁',22:'B₃',23:'B₅',24:'B₇'}
         */
        names: {21: 'B₁', 22: 'B₃', 23: 'B₅', 24: 'B₇'},
        /**
         * Formatted values, indexed by variable number.
         * @member {String[]|null} values_=null
         * @reactive
         */
        values_: null,
        /**
         * The numbers of the variables the last operation wrote.
         * @member {Number[]} written_=[]
         * @reactive
         */
        written_: [],
        /**
         * @member {Object} _vdom
         */
        _vdom: {cn: []}
    }

    /**
     * @param {String[]|null} value
     * @param {String[]|null} oldValue
     * @protected
     */
    afterSetValues(value, oldValue) {
        this.renderVariables()
    }

    /**
     * @param {Number[]} value
     * @param {Number[]} oldValue
     * @protected
     */
    afterSetWritten(value, oldValue) {
        this.renderVariables()
    }

    /**
     * @summary The label of a variable, e.g. 'V₂₁ · B₁'.
     * @param {Number} index The variable number
     * @returns {String}
     */
    nameVariable(index) {
        let me   = this,
            name = 'V' + String(index).replace(/\d/g, digit => '₀₁₂₃₄₅₆₇₈₉'[digit]);

        return me.names[index] ? name + ' · ' + me.names[index] : name
    }

    /**
     * @summary Renders one cell per variable. A zero reads quieter than a value.
     */
    renderVariables() {
        let me       = this,
            {values} = me,
            written  = new Set(me.written);

        if (!values) return;

        me.vdom.cn = me.groups.map(({title, variables}) => ({
            tag: 'section',
            cls: ['noteg-variable-group'],
            cn : [{tag: 'h3', text: title}, {
                cls: ['noteg-variable-cells'],
                cn : variables.map(index => ({
                    cls: [
                        'noteg-variable',
                        ...(written.has(index)    ? ['noteg-written'] : []),
                        ...(values[index] === '0' ? ['noteg-zero']    : [])
                    ],
                    data: {variable: String(index)},
                    cn  : [
                        {...Notation.typeset(me.nameVariable(index)), cls: ['noteg-variable-name']},
                        {tag: 'span', cls: ['noteg-variable-value'], text: values[index]}
                    ]
                }))
            }]
        }));

        me.update()
    }
}

export default Neo.setupClass(Variables);
