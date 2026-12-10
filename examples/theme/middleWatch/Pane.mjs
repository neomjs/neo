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
         * The theme this pane takes while it is lit: the lamp. At night the desk names its theme's light sibling, so
         * the pane the watchkeeper is in is paper inside the dark wall. Null leaves a lit pane in the desk's theme.
         * @member {String|null} lamp_=null
         * @reactive
         */
        lamp_: null,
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
     * Triggered after the lamp config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetLamp(value, oldValue) {
        this.syncLamp()
    }

    /**
     * Triggered after the lit config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetLit(value, oldValue) {
        this.toggleCls('mw-lit', value);
        this.syncLamp()
    }

    /**
     * @summary Reports a pointer or the keyboard focus entering this pane.
     * @protected
     */
    onEnter() {
        this.fire('paneEnter', {pane: this})
    }

    /**
     * @summary Puts this pane under the lamp or back into the wall. A lit pane takes the lamp's theme as its own, so
     * its children and their pickers follow and the desk's scheme changes pass it by; any other pane releases a theme
     * it took and reads the desk's again. The state adds the `mw-lamp` class: what the lamp's paper looks like is the
     * theme's.
     * @protected
     */
    syncLamp() {
        let me   = this,
            lamp = me.lit && me.lamp || null;

        me.toggleCls('mw-lamp', !!lamp);

        if (lamp) {
            me.theme = lamp
        } else if (me.ownsTheme) {
            me.theme = null
        }
    }
}

export default Neo.setupClass(Pane);
