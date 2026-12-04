import Container from '../../../src/container/Base.mjs';

/**
 * @summary One pane of the desk. The pane the watchkeeper is in is the lit one.
 *
 * A pane reports that it was entered, by a pointer or by keyboard focus, with a `paneEnter` event; the desk decides
 * which single pane is `lit`. The state only adds the `mw-lit` class: what a lit pane looks like is the theme's.
 *
 * @class Neo.examples.theme.middleWatch.Pane
 * @extends Neo.container.Base
 */
class Pane extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.middleWatch.Pane'
         * @protected
         */
        className: 'Neo.examples.theme.middleWatch.Pane',
        /**
         * @member {String[]} baseCls=['mw-pane','neo-container']
         * @protected
         */
        baseCls: ['mw-pane', 'neo-container'],
        /**
         * @member {String} layout='base'
         */
        layout: 'base',
        /**
         * True marks this pane as the one the watchkeeper is in.
         * @member {Boolean} lit_=false
         * @reactive
         */
        lit_: false
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners({click: me.onEnter, scope: me});
        me.on('focusEnter', me.onEnter, me)
    }

    /**
     * Triggered after the lit config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetLit(value, oldValue) {
        this.toggleCls('mw-lit', value)
    }

    /**
     * @summary Reports a pointer or the keyboard focus entering this pane.
     * @protected
     */
    onEnter() {
        this.fire('paneEnter', {pane: this})
    }
}

export default Neo.setupClass(Pane);
