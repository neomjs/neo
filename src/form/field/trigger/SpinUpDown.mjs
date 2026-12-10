import Base from './Base.mjs';

/**
 * @summary Inline trigger combining spin-up and spin-down increment buttons for numeric fields.
 * @class Neo.form.field.trigger.SpinUpDown
 * @extends Neo.form.field.trigger.Base
 */
class SpinUpDown extends Base {
    static config = {
        /**
         * @member {String} className='Neo.form.field.trigger.SpinUpDown'
         * @protected
         */
        className: 'Neo.form.field.trigger.SpinUpDown',
        /**
         * @member {String} ntype='trigger-spinupdown'
         * @protected
         */
        ntype: 'trigger-spinupdown',
        /**
         * @member {String[]} baseCls=['neo-field-trigger','neo-spin-buttons']
         */
        baseCls: ['neo-field-trigger', 'neo-spin-buttons'],
        /**
         * Icon CSS class for the decrement spin button (defaults to `'fa fa-chevron-down'`).
         * @member {String} spinButtonDownIconCls
         */
        spinButtonDownIconCls: 'fa fa-chevron-down',
        /**
         * Icon CSS class for the increment spin button (defaults to `'fa fa-chevron-up'`).
         * @member {String} spinButtonUpIconCls
         */
        spinButtonUpIconCls: 'fa fa-chevron-up',
        /**
         * Internal flag used by field.getTrigger()
         * @member {String} type='spinupdown'
         * @protected
         */
        type: 'spinupdown'
    }

    /**
     *
     */
    onConstructed() {
        let me = this;

        me.vdom.cn = [
            {cls: ['neo-spin-button', 'neo-up',   ...me.spinButtonUpIconCls  .split(' ')]},
            {cls: ['neo-spin-button', 'neo-down', ...me.spinButtonDownIconCls.split(' ')]}
        ];

        me.update();

        super.onConstructed()
    }

    /**
     * @param {Object} data
     */
    onTriggerClick(data) {
        let me     = this,
            target = data.path[0],
            cls    = target.cls.join(' ');

        if (cls.includes('neo-down')) {
            me.field.onSpinButtonDownClick()
        } else if (cls.includes('neo-up')) {
            me.field.onSpinButtonUpClick()
        }
    }

    /**
     * Serializes the trigger into a JSON-compatible object.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            spinButtonDownIconCls: me.spinButtonDownIconCls,
            spinButtonUpIconCls  : me.spinButtonUpIconCls
        }
    }
}

export default Neo.setupClass(SpinUpDown);
