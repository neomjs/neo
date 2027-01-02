import Base from './Base.mjs';

/**
 * @summary Trigger which decreases the value of a NumberField.
 * @class Neo.form.field.trigger.SpinDown
 * @extends Neo.form.field.trigger.Base
 */
class SpinDown extends Base {
    static config = {
        /**
         * @member {String} className='Neo.form.field.trigger.SpinDown'
         * @protected
         */
        className: 'Neo.form.field.trigger.SpinDown',
        /**
         * @member {String} ntype='trigger-spindown'
         * @protected
         */
        ntype: 'trigger-spindown',
        /**
         * @member {String} align='start'
         * @reactive
         */
        align: 'start',
        /**
         * @member {String|null} iconCls='fa fa-chevron-left'
         * @reactive
         */
        iconCls: 'fa fa-chevron-left',
        /**
         * Internal flag used by field.getTrigger()
         * @member {String} type='spindown'
         * @protected
         */
        type: 'spindown'
    }

    /**
     * @param {Object} data
     */
    onTriggerClick(data) {
        this.field.onSpinButtonDownClick()
    }
}

export default Neo.setupClass(SpinDown);
