import Container from '../container/Base.mjs'
import NeoArray  from '../util/Array.mjs';
import Plugin    from './Base.mjs';

/**
 * @summary Popover usable as tooltip.
 * @class Neo.plugin.Popover
 * @extends Neo.plugin.Base
 *
 * @example
 *     module : Button,
 *     width  : 200,
 *     text   : 'Click Me',
 *     plugins: [{
 *         module: PopoverPlugin,
 *         align : 'bc-tc',
 *         items : [{
 *             ntype  : 'panel',
 *             headers: [{
 *                 dock: 'top',
 *                 text: 'HEADER'
 *             }],
 *             items  : [{
 *                 text: 'This is a comment about the button'
 *             }]
 *         }]
 *     }]
 */
class Popover extends Plugin {
    /**
     * Valid values for align
     * @member {String[]} alignValues=['bc-tc','tc-bc','tl-tr','tr-tl','cl-cr','cr-cl',null]
     * @protected
     * @static
     *
     * todo: add more
     */
    static alignValues = ['bc-tc', 'tc-bc', 'tl-tr', 'tr-tl', 'cl-cr', 'cr-cl', null]

    static config = {
        /**
         * @member {String} className='Neo.plugin.Popover'
         * @protected
         */
        className: 'Neo.plugin.Popover',
        /**
         * @member {String} ntype='plugin-popover'
         * @protected
         */
        ntype: 'plugin-popover',
        /**
         * Define popover to popover target alignment
         * Defaults to bottom center of popover is aligned to top center of owner
         * @member {String} align_='bc-tc'
         * @reactive
         */
        align_: 'bc-tc',
        /**
         * The content of the popover. {@link #toConfig} says what the popover holds now.
         * @member {Object[]|null} items=null
         */
        items: null,
        /**
         * Custom cls to add to the owner component
         * @member {String} popoverBaseCls='neo-popover'
         */
        popoverBaseCls: 'neo-popover',
        /**
         * Custom cls to add to the owner component
         * @member {String} popovertargetCls='neo-popover-target'
         */
        popovertargetCls: 'neo-popover-target'
    }

    #domListeners = null

    /**
     * @param {Object} config
     */
    construct(config) {
        let me = this;

        super.construct(config);

        me.popoverId = Neo.getId('popover');

        // prepare owner
        me.preparePopoverTarget();
        me.addPopover();

        me.addListeners()
    }

    /**
     * @protected
     */
    addListeners() {
        let me = this;

        me.#domListeners = [
            {mouseover: me.onTargetMouseOver, scope: me},
            {mouseout : me.onTargetMouseOut,  scope: me}
        ];

        me.owner.addDomListeners(me.#domListeners)
    }

    /**
     * Create the popover and add it to the parent component of the owner. CSS anchor positioning places it against
     * the anchor its owner names ({@link #getAnchorName}), on the side its align class picks.
     * A no-op when the owner has no parent yet (deferred to {@link #onOwnerMounted}) or the popover already exists.
     * @returns {Boolean} true when the sibling popover got created
     * @protected
     */
    addPopover() {
        let me     = this,
            parent = Neo.get(me.owner.parentId);

        // Plugin.Base#construct() fires onOwnerMounted() during super.construct() when the owner is
        // already mounted, before Popover#construct() initialized popoverId: creating the sibling
        // then would mint a ghost container with a "--undefined" anchor that destroy() cannot track.
        if (!me.popoverId || !parent || Neo.getComponent(me.popoverId)) {
            return false
        }

        parent.add({
            module      : Container,
            id          : me.popoverId,
            isPluginItem: true,

            baseCls: [me.popoverBaseCls],
            cls    : [me.align],

            layout: 'base',
            items : me.items || [],
            style : {positionAnchor: me.getAnchorName()},

            vdom: {
                // Possible Values are auto, manual.
                popover: 'auto'
            }
        });

        return true
    }

    /**
     * Triggered after the align config got changed: the popover takes the class of its new side
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetAlign(value, oldValue) {
        let popover = oldValue !== undefined && Neo.getComponent(this.popoverId),
            cls;

        if (popover) {
            cls = popover.cls;
            NeoArray.removeAdd(cls, oldValue, value);
            popover.cls = cls
        }
    }

    /**
     * Checks if the new value for "align" is valid
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     * @returns {String|null} value
     */
    beforeSetAlign(value, oldValue) {
        return this.testInputValue(value, oldValue, 'alignValues', 'align')
    }

    /**
     * Symmetric teardown of {@link #construct}: removes the sibling popover Container, detaches the owner's DOM
     * listeners and restores the owner's target class, `popovertarget` vdom attribute and `anchor-name` style.
     * @param {Array} args
     */
    destroy(...args) {
        let me      = this,
            owner   = me.owner,
            popover = Neo.getComponent(me.popoverId),
            parent;

        if (popover && !popover.isDestroying && !popover.isDestroyed) {
            parent = Neo.get(popover.parentId);

            if (parent && !parent.isDestroying && !parent.isDestroyed) {
                parent.remove(popover, true)
            } else {
                popover.destroy()
            }
        }

        if (owner && !owner.isDestroying && !owner.isDestroyed) {
            if (me.#domListeners) {
                owner.removeDomListeners(me.#domListeners);
                me.#domListeners = null
            }

            owner.removeCls(me.popovertargetCls);

            if (owner.vdom.popovertarget === me.popoverId) {
                delete owner.vdom.popovertarget
            }

            if (owner.style?.anchorName === me.getAnchorName()) {
                owner.removeStyle('anchorName')
            }

            owner.update()
        }

        super.destroy(...args)
    }

    /**
     * The CSS anchor name the owner carries and the popover is positioned against
     * @returns {String}
     */
    getAnchorName() {
        return '--' + this.popoverId
    }

    /**
     * @summary What the popover holds now, as its container says it. Before the popover exists, the `items` it got.
     *
     * A popover that was written without content and still has none stays without `items`.
     * @param {Object[]|null} value
     * @returns {Object[]|null}
     * @protected
     */
    getAuthoredItems(value) {
        let popover = Neo.getComponent(this.popoverId),
            items   = popover?.getAuthoredItems(popover.items);

        return !popover || (!value && !items?.length) ? value : items
    }

    /**
     * @summary The styles this plugin writes into its owner, see {@link Neo.mixin.Blueprint#getAuthoredStyle}
     * @returns {Object}
     * @protected
     */
    getOwnerStyle() {
        return {anchorName: this.getAnchorName()}
    }

    /**
     * Creates the sibling popover once the owner is mounted and has a parent, when construct() could not.
     * @protected
     */
    onOwnerMounted() {
        this.addPopover()
    }

    /**
     * @summary Forwards the owner's `windowId` when hiding the popover on mouseout.
     * @param {Object} data
     * @protected
     */
    onTargetMouseOut(data) {
        let me = this;

        if (me.isDestroying || me.isDestroyed || !data?.component?.id) return;

        Neo.main.addon.Popover.hide({id: data.component.id, windowId: me.windowId})
    }

    /**
     * @summary Forwards the owner's `windowId` when showing the popover on mouseover.
     * @param {Object} data
     * @protected
     */
    onTargetMouseOver(data) {
        let me = this;

        if (me.isDestroying || me.isDestroyed || !data?.component?.id) return;

        Neo.main.addon.Popover.show({id: data.component.id, windowId: me.windowId})
    }

    /**
     * Makes the owner the popover's invoker (`popovertarget`) and its anchor (`anchor-name`)
     * @protected
     */
    preparePopoverTarget() {
        let me     = this,
            target = me.owner;

        target.addCls(me.popovertargetCls);
        target.vdom.popovertarget = me.popoverId;
        target.style = {...target.style, anchorName: me.getAnchorName()}
    }

    /**
     * Checks if the new value for propertyName is valid
     * @param {String|null} value
     * @param {String|null} oldValue
     * @param {String} validValuesName
     * @param {String} propertyName
     * @protected
     * @returns {String|null} value
     */
    testInputValue(value, oldValue, validValuesName, propertyName) {
        let validValues = this.getStaticConfig(validValuesName);

        if (!NeoArray.hasItem(validValues, value)) {
            Neo.logError(this.id + ' -> layout: supported values for "' + propertyName + '" are', validValues);
            return oldValue
        }

        return value
    }
}

export default Neo.setupClass(Popover);
