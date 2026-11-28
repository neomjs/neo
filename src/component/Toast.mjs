import Component    from '../component/Base.mjs';
import NeoArray     from "../util/Array.mjs";
import ToastManager from '../manager/Toast.mjs';

/**
 * @class Neo.component.Toast
 * @extends Neo.component.Base
 *
 * @example
        Neo.toast({
            // mandatory
            appName         : this.component.appName,
            msg             : 'Alarm was set to 11:30 for journey into Neo development',
            windowId        : this.component.windowId
            // optional                        defaults
            closable        : true,         // false
            iconCls         : 'fa fa-bell', // null
            maxWidth        : 300,          // 250
            position        : 'br',         // 'tr'
            slideDirection  : 'right',      // 'right'
            title           : 'Alarm Clock' // null
        })
 */
class Toast extends Component {
    /**
     * Valid values for positions
     * @member {String[]} positions = ['tl','tc','tr','bl','bc','br']
     * @protected
     * @static
     */
    static positions = ['tl', 'tc', 'tr', 'bl', 'bc', 'br']
    /**
     * True automatically applies the core/Observable.mjs mixin
     * @member {String[]} slideDirections = ['down','up','left','right']
     * @static
     */
    static slideDirections = ['down', 'up', 'left', 'right']

    static config = {
        /**
         * @member {String} className='Neo.component.Toast'
         * @protected
         */
        className: 'Neo.component.Toast',
        /**
         * @member {String} ntype='toast'
         * @protected
         */
        ntype: 'toast',
        /**
         * Optional native action. The callback is consumed once and the toast closes after activation.
         * @member {Object|null} action_=null
         * @reactive
         */
        action_: null,
        /**
         * @member {String[]} baseCls=['neo-toast']
         * @protected
         */
        baseCls: ['neo-toast'],
        /**
         * True renders a close icon so the user can dismiss the toast manually.
         * Auto-dismissal after mount is controlled independently by {@link #removeDelay}.
         * @member {Boolean} closable_=false
         * @reactive
         */
        closable_: false,
        /**
         * @member {Boolean} floating=true
         */
        floating: true,
        /**
         * If set, it shows this icon in front of the text
         * e.g. 'fa fa-cog'
         * @member {String|null} iconCls_=null
         * @reactive
         */
        iconCls_: null,
        /**
         * Limits the width of the Toast
         * @member {Number} maxWidth=250
         * @reactive
         */
        maxWidth: 250,
        /**
         * Sets the minimum height of the Toast
         * @member {Number} minHeight=50
         * @reactive
         */
        minHeight: 50,
        /**
         * Your message. You can also pass in an iconCls
         * @member {String|null} msg_=null
         * @reactive
         */
        msg_: null,
        /**
         * Describes the position of the toast, e.g. bl=bottom-left
         * This creates a cls `noe-toast-position`
         * @member {'tl'|'tc'|'tr'|'bl'|'bc'|'br'} position_='tr'
         * @reactive
         */
        position_: 'tr',
        /**
         * Describes which direction from which side the toasts slides-in
         * This creates a cls `neo-toast-slide-${direction}-in`
         * @member {'down'|'up'|'left'|'right'} slideDirection_='right'
         * @reactive
         */
        slideDirection_: 'right',
        /**
         * Adds a title to the toast
         * @member {Number} title_=null
         * @reactive
         */
        title_: null,
        /**
         * @member {String|null} title=null
         * @reactive
         */
        vdom:
        {cn: [
            {cls: 'neo-toast-inner', cn: [
                {cls: ['neo-toast-icon'], removeDom: true},
                {cls: 'neo-toast-text', cn: [
                    {cls: ['neo-toast-title'], removeDom: true},
                    {cls: 'neo-toast-msg'}
                ]},
                {cls: ['neo-toast-close', 'fa', 'fa-close'], removeDom: true},
                {tag: 'button', type: 'button', cls: ['neo-toast-action'], removeDom: true}
            ]}
        ]}
    }

    /**
     * Timeout in ms after which a mounted toast is automatically dismissed.
     * Set to `0` or `null` to disable auto-dismissal (sticky toast).
     * @member {Number|null} removeDelay=3000
     */
    removeDelay = 3000
    /**
     * Used by the ToastManager
     * @member {Boolean} running=false
     * @private
     */
    running = false

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([
            {click: {fn: me.destroy, delegate: '.neo-toast-close', scope: me}},
            {click: {fn: me.onToastAction, delegate: '.neo-toast-action', scope: me}}
        ]);

        ToastManager.register(me)
    }

    /**
     * @summary Shows one native button only when the toast has an actionable label and callback.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetAction(value, oldValue) {
        const button = this.getVdomInner().cn[3],
              text   = typeof value?.text === 'string' ? value.text.trim() : '';

        button.text = text;
        button.removeDom = !text || typeof value.handler !== 'function';
        oldValue !== undefined && this.update()
    }

    /**
     * @summary Consumes the action before calling it so a repeated activation cannot run it twice.
     * @param {Object} data
     * @protected
     */
    onToastAction(data) {
        const {action} = this;

        if (typeof action?.handler !== 'function') return;

        this.action = null;

        try {
            action.handler(data)
        } finally {
            if (!this.isDestroyed) {
                this.destroy()
            }
        }
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     */
    afterSetClosable(value, oldValue) {
        let vdom = this.getVdomInner().cn[2];

        vdom.removeDom = !value;
        oldValue !== undefined && this.update()
    }

    /**
     * @param {String|null} value
     * @param {String|null} oldValue
     */
    afterSetIconCls(value, oldValue) {
        let vdom  = this.getVdomInner().cn[0],
            {cls} = vdom;

        vdom.removeDom = Neo.isEmpty(value);
        NeoArray[value ? 'add' : 'remove'](cls, value)
    }

    /**
     * Using the afterSetMsg to trigger the setup of the dom
     * A new container is added as an item.
     * We cannot use the vdom here.
     * @param {String|null} value
     * @param {String|null} oldValue
     */
    afterSetMsg(value, oldValue) {
        let vdom = this.getTextRootVdom().cn[1];

        vdom.text = value
    }

    /**
     * Apply a cls, based on the position
     * @param {String} value
     * @param {String} oldValue
     */
    afterSetPosition(value, oldValue) {
        value && this.addCls(`neo-toast-${value}`)
    }

    /**
     * Apply a cls, based on the slideDirection
     * @param {String} value
     * @param {String} oldValue
     */
    afterSetSlideDirection(value, oldValue) {
        value && this.addCls(`neo-toast-slide-${value}-in`)
    }

    /**
     * Automatically dismisses the toast after {@link #removeDelay} ms when mounted,
     * regardless of {@link #closable}, as long as `removeDelay > 0`.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        let me = this;

        if (value && me.removeDelay > 0) {
            me.trap(me.timeout(me.removeDelay)).then(() => {
                if (!me.isDestroyed && !me.isDestroying && !me.cls.includes('neo-toast-fade-out')) {
                    me.destroy(true)
                }
            }).catch(() => {})
        }
    }

    /**
     * @param {String|null} value
     * @param {String|null} oldValue
     */
    afterSetTitle(value, oldValue) {
        let vdom = this.getTextRootVdom().cn[0];

        vdom.removeDom = Neo.isEmpty(value);
        vdom.text      = value;
        NeoArray.toggle(vdom.cls, 'neo-toast-has-title', value);

        this.update()
    }

    /**
     * Triggered before the position config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetPosition(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'position')
    }

    /**
     * Triggered before the slideDirection config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetSlideDirection(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'slideDirection')
    }

    /**
     * @summary Fades the toast before unregistering it and removing it from the DOM.
     * Guards against duplicate invocations when manual close and {@link #removeDelay} overlap.
     * @param {Boolean} [updateParentVdom=true] Whether to remove the rendered node.
     * @param {Boolean} [silent=false]           Whether to update the parent VDOM silently.
     * @param {Boolean} [immediate=false]        True to skip the fade-out animation and remove immediately.
     */
    async destroy(updateParentVdom=true, silent=false, immediate=false) {
        let me = this,
            superDestroy;

        if (me.isDestroyed) {
            return
        }

        if (immediate) {
            ToastManager.removeToast(me.id);
            ToastManager.unregister(me);
            super.destroy(updateParentVdom, silent);
            return
        }

        if (me.cls.includes('neo-toast-fade-out')) {
            return
        }

        superDestroy = super.destroy.bind(me);

        me.addDomListeners({
            animationend() {
                ToastManager.removeToast(me.id);
                ToastManager.unregister(me);
                superDestroy(updateParentVdom, silent)
            }
        });

        me.addCls('neo-toast-fade-out');

        me.timeout(350).then(() => {
            if (!me.isDestroyed) {
                ToastManager.removeToast(me.id);
                ToastManager.unregister(me);
                superDestroy(updateParentVdom, silent)
            }
        })
    }

    /**
     * This is a dialog, so we have to add an item to be able to
     * @returns {Object} vdom
     */
    getTextRootVdom() {
        return this.getVdomInner().cn[1]
    }

    /**
     * This is a dialog, so we have to add an item to be able to
     * @returns {Object} vdom
     */
    getVdomInner() {
        return this.vdom.cn[0]
    }
}

export default Neo.setupClass(Toast);
