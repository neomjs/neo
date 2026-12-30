import {isDescriptor} from '../../../core/ConfigSymbols.mjs';
import Component      from '../../../component/Base.mjs';
import NeoArray       from '../../../util/Array.mjs';

/**
 * @summary Base class for inline action triggers rendered inside form fields.
 * @class Neo.form.field.trigger.Base
 * @extends Neo.component.Base
 */
class Base extends Component {
    /**
     * Valid values for align
     * @member {String[]} alignValues=['end','start']
     * @protected
     * @static
     */
    static alignValues = ['end', 'start']

    static config = {
        /**
         * @member {String} className='Neo.form.field.trigger.Base'
         * @protected
         */
        className: 'Neo.form.field.trigger.Base',
        /**
         * @member {String} ntype='trigger'
         * @protected
         */
        ntype: 'trigger',
        /**
         * @member {String} align='end'
         * @reactive
         */
        align: 'end',
        /**
         * @member {String[]} baseCls=['neo-field-trigger']
         */
        baseCls: ['neo-field-trigger'],
        /**
         * @member {Neo.form.field.Base|null} field_=null
         * @reactive
         */
        field_: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * @member {String|null} iconCls_=null
         * @reactive
         */
        iconCls_: null,
        /**
         * @member {Boolean} isHovered={[isDescriptor]: true, blueprint: false, value: false}
         * @reactive
         */
        isHovered: {[isDescriptor]: true, blueprint: false, value: false},
        /**
         * The scope of the trigger handler
         * @member {Neo.core.Base|null} scope=null
         */
        scope: null,
        /**
         * @member {Boolean} showOnHover=false
         */
        showOnHover: false,
        /**
         * Internal flag used by field.getTrigger()
         * @member {String} type='base'
         * @protected
         */
        type: 'base',
        /**
         * @member {Number} weight_=10
         * @reactive
         */
        weight_: 10
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners(
            {click: me.onTriggerClick, scope: me}
        );

        if (me.showOnHover) {
            me.hidden = true;
            me.attachHoverListeners(me.field)
        }
    }

    /**
     * Triggered after the align config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetAlign(value, oldValue) {
        let cls = this.cls;

        NeoArray[value === 'start' ? 'add' : 'remove'](cls, 'neo-align-start');
        this.cls = cls
    }

    /**
     * Triggered after the field config got changed
     * @param {Neo.form.field.Base|null} value
     * @param {Neo.form.field.Base|null} oldValue
     * @protected
     */
    afterSetField(value, oldValue) {
        let me = this;

        (me.vdom.data || (me.vdom.data = {})).focus = value?.getInputElId();

        if (me.showOnHover) {
            me.detachHoverListeners(oldValue);
            me.attachHoverListeners(value)
        }
    }

    /**
     * Triggered after the hidden config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetHidden(value, oldValue) {
        let {style} = this;

        style.display = value ? 'none' : 'inherit';
        this.style = style
    }

    /**
     * Triggered after the iconCls config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetIconCls(value, oldValue) {
        let {cls} = this;

        NeoArray.remove(cls, oldValue?.split(' '));

        if (value && value !== '') {
            NeoArray.add(cls, value?.split(' '))
        }

        this.cls = cls
    }

    /**
     * Attaches hover DOM listeners to the owning field when showOnHover is enabled.
     * @param {Neo.form.field.Base|null} field
     * @protected
     */
    attachHoverListeners(field) {
        let me = this;

        if (!me.showOnHover || !field || me.hoverListenersAttachedField === field) {
            return
        }

        me.detachHoverListeners(me.hoverListenersAttachedField);
        me.hoverListenersAttachedField = field;

        let addListeners = () => {
            if (me.isDestroyed || me.field !== field) {
                return
            }

            me.hoverDomListeners = [
                {mouseenter: me.onMouseEnter, scope: me},
                {mouseleave: me.onMouseLeave, scope: me}
            ];

            field.addDomListeners(me.hoverDomListeners)
        };

        if (field.isConstructed) {
            addListeners()
        } else {
            me.onFieldConstructedListener = addListeners;
            field.on('constructed', addListeners, me)
        }
    }

    /**
     * Triggered before the align config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetAlign(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'align', 'alignValues')
    }

    /**
     * @param {Boolean} updateParentVdom
     * @param {Boolean} silent
     */
    destroy(updateParentVdom, silent) {
        let me = this;

        me.detachHoverListeners(me.hoverListenersAttachedField || me.field);

        me.removeDomListeners(
            {click: me.onTriggerClick, scope: me}
        );

        delete me.field;

        super.destroy(updateParentVdom, silent)
    }

    /**
     * Removes hover DOM listeners and any pending constructed listener from a field.
     * @param {Neo.form.field.Base|null} field
     * @protected
     */
    detachHoverListeners(field) {
        let me = this;

        if (!field) {
            return
        }

        if (me.onFieldConstructedListener) {
            field.un?.('constructed', me.onFieldConstructedListener, me);
            me.onFieldConstructedListener = null
        }

        if (me.hoverDomListeners) {
            field.removeDomListeners?.(me.hoverDomListeners);
            me.hoverDomListeners = null
        }

        if (me.hoverListenersAttachedField === field) {
            me.hoverListenersAttachedField = null
        }
    }

    /**
     * @summary The hidden flag somebody wrote. A trigger with `showOnHover` hides itself while the pointer is away, so
     * its own `hidden` stands in the way, and the data says only what somebody chose.
     * @param {Boolean|null} value
     * @returns {Boolean|undefined} `undefined` leaves the key out
     * @protected
     */
    getAuthoredHidden(value) {
        if (this.showOnHover) {
            return
        }

        return value
    }

    /**
     * @summary The style somebody chose, without the `display` that `hidden` writes back and forth.
     * @param {Object|null} value
     * @returns {Object}
     * @protected
     */
    getAuthoredStyle(value) {
        let display = value?.display;

        if (display === 'none' || display === 'inherit') {
            let written = this.originalConfig?.style?.display;

            if (display === written) {
                return {...value, display}
            }

            let {["display"]: _, ...rest} = value || {};

            return rest
        }

        return value
    }

    /**
     * @summary The class names without the `neo-` prefix that this class adds to `cls` by itself.
     * @returns {String[]}
     * @protected
     */
    getStateCls() {
        let cls = this.iconCls?.split(' ') || [];

        return cls.filter(name => !name.startsWith('neo-'))
    }

    /**
     * @summary Reveals a hover trigger unless its owning field is disabled or read-only.
     * @protected
     */
    onMouseEnter() {
        let me = this;

        if (me.field?.disabled || me.field?.readOnly) {
            return
        }

        me.isHovered = true;
        me.hidden    = false
    }

    /**
     *
     */
    onMouseLeave() {
        this.isHovered = false;
        this.hidden    = true
    }

    /**
     * @summary Invokes the trigger handler on click unless its owning field is disabled or read-only.
     * @param {Object} data Click event payload
     * @protected
     */
    onTriggerClick(data) {
        let me    = this,
            scope = me.scope || me;

        if (me.field?.disabled || me.field?.readOnly) {
            return
        }

        if (me.handler) {
            scope[me.handler].call(scope)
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
            iconCls    : me.iconCls,
            showOnHover: me.showOnHover,
            type       : me.type,
            weight     : me.weight
        }
    }
}

export default Neo.setupClass(Base);
