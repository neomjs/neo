import Component    from '../component/Base.mjs';
import NeoArray     from "../util/Array.mjs";
import ToastManager from '../manager/Toast.mjs';

/**
 * @summary A short message that floats at an edge of the window and closes itself after a few seconds.
 *
 * Import the module and call `Neo.toast()` with `msg`, `appName` and `windowId`. Only three show per position, and the
 * others wait. `closable` adds a close button, and `removeDelay: 0` keeps the toast until it is closed.
 * @class Neo.component.Toast
 * @extends Neo.component.Base
 *
 * @example
        Neo.toast({
            // mandatory
            appName : this.component.appName,
            msg     : 'Alarm was set to 11:30 for journey into Neo development',
            windowId: this.component.windowId,
            // optional                        defaults
            closable      : true,         // false
            iconCls       : 'fa fa-bell', // null
            maxWidth      : 300,          // 320
            position      : 'bottom-end', // 'top-end'
            slideDirection: 'end',        // 'end'
            title         : 'Alarm Clock' // null
        })
 */
class Toast extends Component {
    /**
     * Valid values for positions
     * @member {String[]} positions=['bottom-center','bottom-end','bottom-start','top-center','top-end','top-start']
     * @protected
     * @static
     */
    static positions = ['bottom-center', 'bottom-end', 'bottom-start', 'top-center', 'top-end', 'top-start']
    /**
     * Valid values for slideDirections
     * @member {String[]} slideDirections=['down','end','start','up']
     * @static
     */
    static slideDirections = ['down', 'end', 'start', 'up']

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
         * False, since a toast appears on its own: its action must not take the next key of somebody who is typing.
         * @member {Boolean} focusOnMount=false
         */
        focusOnMount: false,
        /**
         * If set, it shows this icon in front of the text
         * e.g. 'fa fa-cog'
         * @member {String|null} iconCls_=null
         * @reactive
         */
        iconCls_: null,
        /**
         * Limits the width of the Toast. 320 fits a one-line message of about forty characters at the toast's own
         * size; a title-less toast shows its message at that size.
         * @member {Number} maxWidth=320
         * @reactive
         */
        maxWidth: 320,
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
         * Describes the logical position of the toast, e.g. `top-end` (top-right in LTR, top-left in RTL).
         * Applies `neo-toast-${position}`.
         * @member {'bottom-center'|'bottom-end'|'bottom-start'|'top-center'|'top-end'|'top-start'} position_='top-end'
         * @reactive
         */
        position_: 'top-end',
        /**
         * Describes the logical side from which the toast slides in (`start` / `end` mirror in RTL).
         * Applies `neo-toast-slide-${direction}-in`.
         * @member {'down'|'end'|'start'|'up'} slideDirection_='end'
         * @reactive
         */
        slideDirection_: 'end',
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
        let button = this.getVdomInner().cn[3],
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
        let {action} = this;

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
        let vdom      = this.getVdomInner().cn[0],
            {cls}     = vdom,
            normalize = val => Array.isArray(val) ? val : (typeof val === 'string' ? val.trim().split(/\s+/).filter(Boolean) : []),
            newCls    = normalize(value);

        NeoArray.remove(cls, normalize(oldValue));
        NeoArray.add(cls, newCls);
        vdom.removeDom = newCls.length < 1;
        this.update()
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
     * @summary Applies the logical position class, clears an obsolete vertical offset, and notifies `ToastManager` to reflow stacks on live moves.
     * @param {String} value
     * @param {String} oldValue
     */
    afterSetPosition(value, oldValue) {
        let me = this;

        me.removeAddCls(oldValue ? `neo-toast-${oldValue}` : null, value ? `neo-toast-${value}` : null);

        if (oldValue !== undefined && value && value !== oldValue) {
            let oldEdge = oldValue.startsWith('top-') ? 'top' : 'bottom',
                newEdge = value.startsWith('top-')    ? 'top' : 'bottom';

            if (oldEdge !== newEdge) {
                me.style = {...me.style, [oldEdge]: null}
            }

            if (me.running) {
                ToastManager.repositionToast({newPosition: value, oldPosition: oldValue, toast: me})
            }
        }
    }

    /**
     * Apply a cls, based on the slideDirection
     * @param {String} value
     * @param {String} oldValue
     */
    afterSetSlideDirection(value, oldValue) {
        this.removeAddCls(
            oldValue ? `neo-toast-slide-${oldValue}-in` : null,
            value ? `neo-toast-slide-${value}-in` : null
        )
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
     * @param {Boolean} [silent=false] Whether to update the parent VDOM silently.
     */
    async destroy(updateParentVdom=true, silent=false) {
        let me = this;

        if (me.isDestroyed || me.cls.includes('neo-toast-fade-out')) {
            return
        }

        if (!me.mounted) {
            ToastManager.removeToast(me.id);
            ToastManager.unregister(me);
            super.destroy(updateParentVdom, silent);
            return
        }

        let superDestroy = super.destroy.bind(me);

        me.addDomListeners({
            animationend() {
                if (me.isDestroyed) {
                    return
                }
                ToastManager.removeToast(me.id);
                ToastManager.unregister(me);
                superDestroy(updateParentVdom, silent);
            }
        });

        me.addCls('neo-toast-fade-out')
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
