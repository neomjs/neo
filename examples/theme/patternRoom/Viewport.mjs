import Button        from '../../../src/button/Base.mjs';
import Chip          from '../../../src/component/Chip.mjs';
import Component     from '../../../src/component/Base.mjs';
import Container     from '../../../src/container/Base.mjs';
import Range         from '../../../src/form/field/Range.mjs';
import Segmented     from '../../../src/button/Segmented.mjs';
import StateProvider from '../../../src/state/Provider.mjs';
import Swatch        from './Swatch.mjs';
import SwitchField   from '../../../src/form/field/Switch.mjs';
import ThemeSwitcher from '../../../src/button/ThemeSwitcher.mjs';
import Viewport      from '../../../src/container/Viewport.mjs';

const weaves = {
    plain : {name: 'Plain weave', draft: '1010010110100101'},
    twill : {name: '2/2 twill',   draft: '1100011000111001'},
    basket: {name: 'Basket weave', draft: '1100110000110011'}
};

/**
 * @summary A weaving workbench: each of the sixteen crossing buttons controls a warp thread on every
 * repeat of the large fabric sample. Presets replace the repeat while keeping the yarn and spacing choices.
 * @class Neo.examples.theme.patternRoom.Viewport
 * @extends Neo.container.Viewport
 */
class PatternRoom extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.patternRoom.Viewport'
         * @protected
         */
        className: 'Neo.examples.theme.patternRoom.Viewport',
        /**
         * @member {String[]} cls=['pattern-room']
         */
        cls: ['pattern-room'],
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Container,
            cls   : ['pattern-mast'],
            layout: 'base',
            items : [{
                module: Component,
                tag   : 'h1',
                text  : 'Pattern Room'
            }, {
                module     : ThemeSwitcher,
                themeLabels: {'neo-theme-emmy-light': 'Amber Thread Light', 'neo-theme-emmy-dark': 'Amber Thread Dark'}
            }]
        }, {
            module: Container,
            cls   : ['pattern-workspace'],
            layout: 'base',
            items : [{
                module: Container,
                cls   : ['pattern-specimen'],
                layout: 'base',
                items : [{
                    module: Component,
                    cls   : ['pattern-caption'],
                    text  : 'Cloth sample'
                }, {
                    module: Component,
                    tag   : 'h2',
                    bind  : {text: data => (data.draft === weaves[data.weave].draft ? '' : 'Edited · ') + weaves[data.weave].name}
                }, {
                    module: Container,
                    cls   : ['pattern-board'],
                    layout: 'base',
                    items : [{module: Swatch, bind: {draft: 'draft', pitch: 'pitch', reversed: 'reversed'}}]
                }, {
                    module: Container,
                    bind  : {cls: data => ['pattern-specimen-foot', ...(data.reversed ? ['pattern-yarns-reversed'] : [])]},
                    layout: 'base',
                    items : [{
                        module: Component,
                        cls   : ['pattern-yarn-key', 'pattern-warp-key'],
                        text  : 'Warp yarn'
                    }, {
                        module: Component,
                        cls   : ['pattern-yarn-key', 'pattern-weft-key'],
                        text  : 'Weft yarn'
                    }, {
                        module: Component,
                        cls   : ['pattern-yarn-key', 'pattern-tracer-key'],
                        text  : 'Tracer yarn'
                    }]
                }]
            }, {
                module: Container,
                cls   : ['pattern-editor'],
                layout: 'base',
                items : [{
                    module: Component, tag: 'h2', text: 'Weave draft'
                }, {
                    module   : Segmented,
                    ariaLabel: 'Starting weave',
                    bind     : {value: 'weave'},
                    choices  : [{value: 'plain', text: 'Plain'}, {value: 'twill', text: 'Twill'}, {value: 'basket', text: 'Basket'}],
                    listeners: {change: 'up.onWeaveChange'}
                }, {
                    module: Component,
                    cls   : ['pattern-instruction'],
                    text  : 'Columns are warp threads. Each filled cell lifts the warp over that row’s weft.'
                }, {
                    module: Container,
                    cls   : ['pattern-repeat'],
                    layout: 'base',
                    items : Array.from({length: 16}, (_, index) => ({
                        module   : Button,
                        ariaLabel: `Pick ${Math.floor(index / 4) + 1}, warp ${index % 4 + 1}`,
                        bind     : {pressed: data => data.draft[index] === '1'},
                        cls      : ['pattern-crossing'],
                        handler  : ({component}) => component.up('viewport').toggleCrossing(index),
                        ui       : 'ghost'
                    }))
                }, {
                    module: Container,
                    cls   : ['pattern-draft-actions'],
                    layout: 'base',
                    items : [{
                        module  : Chip,
                        bind    : {text: data => `${data.draft.split('1').length - 1} of 16 raised`},
                        closable: false,
                        role    : 'status'
                    }, {
                        module : Button,
                        bind   : {disabled: data => data.draft === weaves[data.weave].draft},
                        handler: ({component}) => component.up('viewport').restoreDraft(),
                        text   : 'Restore draft',
                        ui     : 'ghost'
                    }]
                }, {
                    module           : Range,
                    labelPosition    : 'top',
                    labelText        : 'Thread spacing (px)',
                    bind             : {value: 'pitch'},
                    listeners        : {change: 'up.onPitchChange'},
                    minValue         : 4,
                    maxValue         : 14,
                    showResultInLabel: true,
                    stepSize         : 1
                }, {
                    module    : SwitchField,
                    bind      : {checked: 'reversed'},
                    valueLabel: 'Reverse warp and weft colors',
                    hideLabel : true,
                    listeners : {change: 'up.onYarnChange'}
                }]
            }]
        }],
        /**
         * @member {String} layout='base'
         */
        layout: 'base',
        /**
         * @member {Object} stateProvider
         */
        stateProvider: {
            module: StateProvider,
            data  : {weave: 'twill', draft: weaves.twill.draft, pitch: 8, reversed: false}
        }
    }

    /**
     * @param {Object} data
     */
    onWeaveChange({value}) {
        const provider = this.getStateProvider();
        if (value !== provider.getData('weave')) {
            provider.setData({weave: value, draft: weaves[value].draft})
        }
    }

    /**
     * @param {Object} data
     */
    onPitchChange({value}) {
        this.getStateProvider().setData('pitch', value)
    }

    /**
     * @param {Object} data
     */
    onYarnChange({component}) {
        this.getStateProvider().setData('reversed', component.checked)
    }

    /**
     * @summary Restores the selected base weave while retaining the spacing and yarn order.
     */
    restoreDraft() {
        const provider = this.getStateProvider();
        provider.setData('draft', weaves[provider.getData('weave')].draft)
    }

    /**
     * @param {Number} index Crossing in the 4 × 4 repeat, in reading order
     */
    toggleCrossing(index) {
        const provider = this.getStateProvider(),
              draft    = provider.getData('draft'),
              crossing = draft[index] === '1' ? '0' : '1';

        provider.setData('draft', draft.slice(0, index) + crossing + draft.slice(index + 1))
    }
}

export default Neo.setupClass(PatternRoom);
