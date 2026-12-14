import Button from '../button/Base.mjs';
import Filter from '../collection/Filter.mjs';

/**
 * @summary Button that cycles through a configured list of filter comparison operators on click.
 * @class Neo.filter.ToggleOperatorsButton
 * @extends Neo.button.Base
 */
class ToggleOperatorsButton extends Button {
    static config = {
        /**
         * @member {String} className='Neo.filter.ToggleOperatorsButton'
         * @protected
         */
        className: 'Neo.filter.ToggleOperatorsButton',
        /**
         * @member {String} ntype='filter-toggleoperatorsbutton'
         * @protected
         */
        ntype: 'filter-toggleoperatorsbutton',
        /**
         * @member {String[]} operators_=['===','>','<']
         * @reactive
         */
        operators_: ['===', '>', '<'],
        /**
         * @member {String|null} value_=null
         * @reactive
         */
        value_: null
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.handler = me.onButtonClick;

        me.text = me.value || me.operators[0]
    }

    /**
     * @summary Reuses the Button skin corresponding to this subclass's configured UI.
     * @param {String|null} value    The new value of the ui config.
     * @param {String|null} oldValue The old value of the ui config.
     * @protected
     */
    afterSetUi(value, oldValue) {
        super.afterSetUi(value, oldValue);
        this.removeAddCls(oldValue ? `neo-button-${oldValue}` : [], value ? `neo-button-${value}` : [])
    }

    /**
     * @summary Paints the current operator, preserving the initial affordance when a projection resets to null.
     * @param {String|null} value
     * @param {String|null} oldValue
     */
    afterSetValue(value, oldValue) {
        if (oldValue !== undefined) {
            let me = this;

            me.text = value || me.operators[0];

            me.fire('change', {
                component: me,
                oldValue,
                value
            })
        }
    }

    /**
     * Triggered before the operators config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetOperators(value, oldValue) {
        if (Array.isArray(value)) {
            let i   = 0,
                len = value.length;

            for (; i < len; i++) {
                if (this.beforeSetEnumValue(value[i], oldValue, 'operators', Filter.operators) !== value[i]) {
                    return oldValue
                }
            }
        }

        return value
    }

    /**
     * @param {Object} data
     */
    onButtonClick(data) {
        let me    = this,
            index = (me.operators.indexOf(data.component.text) + 1) % me.operators.length;

        me.value = me.operators[index]
    }
}

export default Neo.setupClass(ToggleOperatorsButton);
