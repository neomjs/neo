import Base     from './Base.mjs';
import NeoArray from '../../../util/Array.mjs';

/**
 * @summary Inline trigger button that clears the value of a `Neo.form.field.Text` or subclass.
 * @class Neo.form.field.trigger.Clear
 * @extends Neo.form.field.trigger.Base
 */
class Clear extends Base {
    static config = {
        /**
         * @member {String} className='Neo.form.field.trigger.Clear'
         * @protected
         */
        className: 'Neo.form.field.trigger.Clear',
        /**
         * @member {String} ntype='trigger-clear'
         * @protected
         */
        ntype: 'trigger-clear',
        /**
         * @member {String[]} baseCls=['neo-field-trigger','neo-trigger-clear']
         */
        baseCls: ['neo-field-trigger', 'neo-trigger-clear'],
        /**
         * Icon CSS class for the clear trigger (defaults to `'fa fa-times'`).
         * @member {String|null} iconCls
         * @reactive
         */
        iconCls: 'fa fa-times',
        /**
         * Internal flag used by field.getTrigger()
         * @member {String} type='clear'
         * @protected
         */
        type: 'clear',
        /**
         * @member {Number} weight_=20
         * @reactive
         */
        weight: 20
    }

    /**
     * Triggered after the hidden config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetHidden(value, oldValue) {
        let {cls} = this;

        NeoArray[value ? 'add' : 'remove'](cls, 'neo-is-hidden');
        this.cls = cls;
    }

    /**
     * Triggered before the hidden config gets changed.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    beforeSetHidden(value, oldValue) {
        if (this.showOnHover && !this.isHovered) {
            return true
        }

        return value
    }

    /**
     * @summary Unregisters field change listeners before destroying the trigger.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.field.un({
            change                    : me.onFieldChange,
            changeClearToOriginalValue: me.onFieldChange,
            scope                     : me
        });

        super.destroy(...args)
    }

    /**
     * @summary Returns true when the clear trigger should be hidden (read-only or empty / at original value).
     * @returns {Boolean} true in case the trigger should be hidden
     */
    getHiddenState() {
        let me      = this,
            {field} = me,
            {value} = field;

        if (field.readOnly) {
            return true
        }

        if (field.clearToOriginalValue) {
            return value === field.getOriginalValue();
        } else {
            if (value === 0) {
                value = '0'
            }

            return !value || value.toString().length < 1
        }
    }

    /**
     *
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.field.on({
            change                    : me.onFieldChange,
            changeClearToOriginalValue: me.onFieldChange,
            scope                     : me
        });

        me.hidden = me.getHiddenState()
    }

    /**
     * @param {Object} opts
     */
    onFieldChange(opts) {
        this.hidden = this.getHiddenState()
    }

    /**
     * @summary Updates hover state and visibility unless the owning field is disabled or read-only.
     * @override
     */
    onMouseEnter() {
        let me = this;

        if (me.field?.disabled || me.field?.readOnly) {
            return
        }

        me.isHovered = true;
        me.hidden    = me.getHiddenState()
    }

    /**
     * @summary Clears the owning field on trigger click unless it is disabled or read-only.
     * @param {Object} data Click event payload
     */
    onTriggerClick(data) {
        let {field} = this;

        if (field.disabled || field.readOnly) {
            return
        }

        field.clear()
    }
}

export default Neo.setupClass(Clear);
