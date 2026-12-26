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
         * Opts into `Neo.button.Base#syncToneUiCls` so toned appearances reuse `neo-button-<ui>` while untoned
         * buttons preserve their subclass-only fallback styling.
         * @member {Boolean} mapToneUiCls=true
         * @protected
         */
        mapToneUiCls: true,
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

/**
 * Fires after the operator value changed and the button text was updated.
 * @event change
 * @param {Object}                           data
 * @param {Neo.filter.ToggleOperatorsButton} data.component This button
 * @param {String|null}                      data.oldValue  The previous operator
 * @param {String|null}                      data.value     The new operator
 */

export default Neo.setupClass(ToggleOperatorsButton);
