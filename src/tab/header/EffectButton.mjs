import EffectButton    from '../../button/Effect.mjs';
import HeaderBlueprint from './Blueprint.mjs';
import {isDescriptor}  from '../../core/ConfigSymbols.mjs';

/**
 * @summary Effect-button variant of the semantic tab header button (`role="tab"`).
 *
 * @class Neo.tab.header.EffectButton
 * @extends Neo.button.Effect
 */
class EffectTabButton extends EffectButton {
    static config = {
        /**
         * @member {String} className='Neo.tab.header.EffectButton'
         * @protected
         */
        className: 'Neo.tab.header.EffectButton',
        /**
         * @member {String} ntype='tab-header-effect-button'
         * @protected
         */
        ntype: 'tab-header-effect-button',
        /**
         * @member {String[]} baseCls=['neo-tab-header-button','neo-button']
         */
        baseCls: ['neo-tab-header-button', 'neo-button'],
        /**
         * The id of the card this tab shows, rendered as `aria-controls`. `tab.Container` keeps it in
         * sync; `null` while the card is a lazy config that has not loaded yet.
         * @member {String|null} cardId_=null
         * @reactive
         */
        cardId_: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * Opts this tab into pointer and Delete-key closing through its TabContainer.
         * @member {Boolean} closable_=false
         * @reactive
         */
        closable_: false,
        /**
         * The close mark's tooltip (defaults to `'Close tab'`); the mark is hidden from the tab's accessible name.
         * @member {String} closeText_
         * @reactive
         */
        closeText_: 'Close tab',
        /**
         * Specify a role tag attribute for the vdom root.
         * @member {String|null} role='tab'
         * @reactive
         */
        role: 'tab',
        /**
         * @member {Boolean} useActiveTabIndicator_=true
         * @reactive
         */
        useActiveTabIndicator_: true
    }

    /**
     * Keeps the generated indicator child in sync when the toolbar changes this config at runtime.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetUseActiveTabIndicator(value, oldValue) {
        this.updateUseActiveTabIndicator()
    }

    /**
     * @summary The root markup without the selection, close control and other structure this button renders.
     * @param {Object} value
     * @returns {Object|undefined}
     * @protected
     */
    getAuthoredVdom(value) {
        let me = this;

        return HeaderBlueprint.owns(me)
            ? HeaderBlueprint.root(me, value, me.getVdomChildren().length, {type: me._url || !me._editRoute && me._route ? null : 'button'})
            : super.getAuthoredVdom(value)
    }

    /**
     * @summary Compares a header's shorthand with the form its configs actually store.
     * @param {Object} [config]
     * @returns {Object}
     * @protected
     */
    getBlueprintBaseline(config) {
        return HeaderBlueprint.baseline(this, super.getBlueprintBaseline(config))
    }

    /**
     * Builds the array of child nodes (the 'cn' property).
     * @returns {Object[]}
     * @protected
     */
    getVdomChildren() {
        let me       = this,
            children = super.getVdomChildren();

        children.push({
            cls      : ['neo-tab-button-indicator'],
            removeDom: !me.useActiveTabIndicator
        }, {
            tag          : 'span',
            cls          : ['neo-tab-close'],
            id           : `${me.id}__close`,
            text         : '×',
            title        : me.closeText,
            'aria-hidden': true,
            removeDom    : !me.closable
        });

        return children
    }

    /**
     * Builds the top-level VDOM object.
     * @returns {Object}
     * @protected
     */
    getVdomConfig() {
        let me         = this,
            vdomConfig = super.getVdomConfig();

        vdomConfig.role             = me.role;
        vdomConfig['aria-selected'] = me.pressed === true;
        // ARIA does not allow aria-pressed on role="tab": selection is stated through aria-selected
        delete vdomConfig['aria-pressed'];
        vdomConfig['aria-keyshortcuts'] = me.closable ? 'Delete' : null;

        if (me.cardId) {
            vdomConfig['aria-controls'] = me.cardId
        }

        return vdomConfig
    }

    /**
     * @summary Identifies a close-mark click independently of generated header children.
     * @param {Object} data Serialized DOM event.
     * @returns {Boolean}
     */
    isCloseTarget(data) {
        return this.closable && data.path?.some(node => node.id === `${this.id}__close`)
    }

    /**
     * @summary Leaves close intent to the TabContainer without running button handlers, routes or ripples.
     * @param {Object} data Serialized DOM event.
     */
    onClick(data) {
        !this.isCloseTarget(data) && super.onClick(data)
    }

    /**
     * @param {Object} data
     */
    showRipple(data) {
        !this.pressed && super.showRipple(data)
    }

    /**
     * Updates the generated indicator child.
     * @param {Boolean} [silent=false]
     */
    updateUseActiveTabIndicator(silent=false) {
        let me        = this,
            indicator = me.vdom?.cn?.find(item => item.cls?.includes('neo-tab-button-indicator'));

        if (indicator) {
            indicator.removeDom = !me.useActiveTabIndicator;
            !silent && me.update()
        }
    }
}

export default Neo.setupClass(EffectTabButton);
