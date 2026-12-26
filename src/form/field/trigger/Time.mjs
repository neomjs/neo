import Clock  from '../../../component/Clock.mjs';
import Picker from './Picker.mjs';

/**
 * @summary The trigger used by form.field.Time.
 * @class Neo.form.field.trigger.Time
 * @extends Neo.form.field.trigger.Picker
 */
class Time extends Picker {
    static config = {
        /**
         * @member {String} className='Neo.form.field.trigger.Time'
         * @protected
         */
        className: 'Neo.form.field.trigger.Time',
        /**
         * @member {String} ntype='trigger-time'
         * @protected
         */
        ntype: 'trigger-time',
        /**
         * @member {String[]} baseCls=['neo-timefield-trigger','neo-field-trigger']
         */
        baseCls: ['neo-timefield-trigger', 'neo-field-trigger'],
        /**
         * @member {Neo.component.Clock|null} clock=null
         * @protected
         */
        clock: null,
        /**
         * @member {Object|null} clockConfig=null
         */
        clockConfig: null,
        /**
         * @member {String|null} iconCls=null
         * @reactive
         */
        iconCls: null,
        /**
         * Internal flag used by field.getTrigger()
         * @member {String} type='time'
         */
        type: 'time',
        /**
         * Format: hh:mm
         * @member {String|null} value_=null
         * @reactive
         */
        value_: null
    }

    /**
     * @summary Creates the clock after super.construct so construct-time config hooks can guard on it
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.clock = Neo.create({
            module  : Clock,
            appName : me.appName,
            fontSize: .6,
            parentId: me.id,
            showDisc: false,
            size    : null,
            time    : me.value,
            windowId: me.windowId,
            ...(me.clockConfig || {})
        });

        me.vdom.cn = [me.clock.createVdomReference()];
        me.update()
    }

    /**
     * Triggered after the appName config got changed
     * @param {String} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetAppName(value, oldValue) {
        super.afterSetAppName(value, oldValue);

        if (value) {
            this.clock && (this.clock.appName = value)
        }
    }

    /**
     * @summary Keeps the clock button in the field's focus hierarchy with its own activation target.
     * Focusing the native time input from a tap would open the platform's own picker beside the list.
     * @param {Neo.form.field.Base|null} value
     * @protected
     */
    afterSetField(value) {
        this.parentComponent = value
    }

    /**
     * Triggered after the value config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetValue(value, oldValue) {
        if (value) {
            this.clock && (this.clock.time = value)
        }
    }

    /**
     * Triggered after the windowId config got changed
     * @param {Number} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        if (value) {
            this.clock && (this.clock.windowId = value)
        }
    }

    /**
     * @summary Releases the clock child component created in `construct()`.
     * @param {Array} args
     */
    destroy(...args) {
        let {clock} = this;

        super.destroy(...args);

        if (clock && !clock.isDestroyed) {
            clock.destroy()
        }
    }
}

export default Neo.setupClass(Time);
