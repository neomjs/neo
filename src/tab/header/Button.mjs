import BaseButton      from '../../button/Base.mjs';
import HeaderBlueprint from './Blueprint.mjs';
import {isDescriptor}  from '../../core/ConfigSymbols.mjs';

/**
 * @summary Semantic tab header button (`role="tab"`) with optional close control and active-tab indicator.
 *
 * @class Neo.tab.header.Button
 * @extends Neo.button.Base
 */
class Button extends BaseButton {
    static config = {
        /**
         * @member {String} className='Neo.tab.header.Button'
         * @protected
         */
        className: 'Neo.tab.header.Button',
        /**
         * @member {String} ntype='tab-header-button'
         * @protected
         */
        ntype: 'tab-header-button',
        /**
         * @member {String[]} baseCls=['neo-button','neo-tab-button']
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
        useActiveTabIndicator_: true,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'button', cn: [
            {tag: 'span', cls: ['neo-button-glyph']},
            {tag: 'span', cls: ['neo-button-text']},
            {cls: ['neo-button-badge']},
            {cls: ['neo-button-ripple-wrapper'], cn: [
                    {cls: ['neo-button-ripple']}
                ]},
            {cls: ['neo-tab-button-indicator']},
            {tag: 'span', cls: ['neo-tab-close'], text: '×', 'aria-hidden': true, removeDom: true}
        ]}
    }

    /**
     * Triggered after the cardId config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetCardId(value, oldValue) {
        this.changeVdomRootKey('aria-controls', value)
    }

    /**
     * @summary Synchronizes the opt-in close mark and keyboard shortcut.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetClosable(value, oldValue) {
        this.updateCloseControl()
    }

    /**
     * @summary Updates the close tooltip without changing the tab's accessible name.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetCloseText(value, oldValue) {
        this.updateCloseControl()
    }

    /**
     * Triggered after the pressed config got changed. A tab header states its selection through
     * `aria-selected` and never renders `aria-pressed`, which ARIA only allows on `role="button"`.
     * Every tab states its selection, so an inactive tab reads `aria-selected="false"` rather than
     * nothing, and an untouched tab (`pressed` is `null`) reads `false` as well.
     * @param {Boolean|null} value
     * @param {Boolean|null} oldValue
     * @protected
     */
    afterSetPressed(value, oldValue) {
        let me = this;

        me.vdom['aria-selected'] = value === true;

        me.updatePressedCls(value === true)
    }

    /**
     * Triggered after the useActiveTabIndicator config got changed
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
            ? HeaderBlueprint.root(me, value, me.constructor.config._vdom?.cn?.length || 0)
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
     * @summary Identifies a close-mark click independently of its position among other header children.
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
     * @summary Presents closing as a pointer mark and the tab's Delete shortcut, with no nested button.
     */
    updateCloseControl() {
        let me   = this,
            node = me.vdom.cn.find(item => item.cls?.includes('neo-tab-close'));

        node.id        = `${me.id}__close`;
        node.removeDom = !me.closable;
        node.title     = me.closeText;
        me.changeVdomRootKey('aria-keyshortcuts', me.closable ? 'Delete' : null)
    }

    /**
     * @param {Boolean} silent=false
     */
    updateUseActiveTabIndicator(silent=false) {
        let me = this;

        me.vdom.cn[4].removeDom = !me.useActiveTabIndicator;
        !silent && me.update()
    }
}

export default Neo.setupClass(Button);
