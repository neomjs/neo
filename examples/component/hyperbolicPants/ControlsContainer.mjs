import Button        from '../../../src/button/Base.mjs';
import Component     from '../../../src/component/Base.mjs';
import Container     from '../../../src/container/Base.mjs';
import PantsMath     from './PantsMath.mjs';
import Segmented     from '../../../src/button/Segmented.mjs';
import Slider        from '../../../src/component/Slider.mjs';
import ThemeSwitcher from '../../../src/button/ThemeSwitcher.mjs';

/**
 * @summary Toolbar container hosting the Hyperbolic Pair of Pants preset switcher, continuous cuff-length
 * sliders (`β₁`, `β₂`, `β₃`), sweep toggle, geometric overlay toggles (`Collars`, `Tiling`, `Altitudes`),
 * preset reset, and theme switcher.
 *
 * Binds declaratively to {@link Neo.examples.component.hyperbolicPants.ViewportStateProvider} and routes all
 * user interactions to {@link Neo.examples.component.hyperbolicPants.ViewportController}.
 *
 * @class Neo.examples.component.hyperbolicPants.ControlsContainer
 * @extends Neo.container.Base
 */
class ControlsContainer extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.hyperbolicPants.ControlsContainer'
         * @protected
         */
        className: 'Neo.examples.component.hyperbolicPants.ControlsContainer',
        /**
         * @member {String[]} cls=['neo-hyperbolic-pants-controls']
         * @reactive
         */
        cls: ['neo-hyperbolic-pants-controls'],
        /**
         * @member {Object[]} items
         * @reactive
         */
        items: [{
            module: Container,
            cls   : ['neo-hyperbolic-pants-sliders'],
            layout: 'base',

            items: [{
                module: Container,
                cls   : ['neo-hyperbolic-pants-slider-group', 'neo-hp-cuff-1'],
                layout: 'base',

                items: [{
                    module: Component,
                    bind  : {text: 'l1Label'},
                    cls   : ['neo-hyperbolic-pants-slider-label'],
                    tag   : 'span'
                }, {
                    module     : Slider,
                    ariaLabel  : 'Cuff beta 1 length',
                    bind       : {value: 'l1'},
                    cls        : ['neo-hyperbolic-pants-slider'],
                    cuffKey    : 'l1',
                    listeners  : {change: 'onCuffSliderChange', drag: 'onCuffSliderDrag'},
                    maxValue   : PantsMath.CLAMP_MAX,
                    minValue   : PantsMath.CLAMP_MIN,
                    reference  : 'slider-l1',
                    snapMode   : 'continuous',
                    step       : 0.05,
                    tooltipMode: 'active'
                }]
            }, {
                module: Container,
                cls   : ['neo-hyperbolic-pants-slider-group', 'neo-hp-cuff-2'],
                layout: 'base',

                items: [{
                    module: Component,
                    bind  : {text: 'l2Label'},
                    cls   : ['neo-hyperbolic-pants-slider-label'],
                    tag   : 'span'
                }, {
                    module     : Slider,
                    ariaLabel  : 'Cuff beta 2 length',
                    bind       : {value: 'l2'},
                    cls        : ['neo-hyperbolic-pants-slider'],
                    cuffKey    : 'l2',
                    listeners  : {change: 'onCuffSliderChange', drag: 'onCuffSliderDrag'},
                    maxValue   : PantsMath.CLAMP_MAX,
                    minValue   : PantsMath.CLAMP_MIN,
                    reference  : 'slider-l2',
                    snapMode   : 'continuous',
                    step       : 0.05,
                    tooltipMode: 'active'
                }]
            }, {
                module: Container,
                cls   : ['neo-hyperbolic-pants-slider-group', 'neo-hp-cuff-3'],
                layout: 'base',

                items: [{
                    module: Component,
                    bind  : {text: 'l3Label'},
                    cls   : ['neo-hyperbolic-pants-slider-label'],
                    tag   : 'span'
                }, {
                    module     : Slider,
                    ariaLabel  : 'Cuff beta 3 length',
                    bind       : {value: 'l3'},
                    cls        : ['neo-hyperbolic-pants-slider'],
                    cuffKey    : 'l3',
                    listeners  : {change: 'onCuffSliderChange', drag: 'onCuffSliderDrag'},
                    maxValue   : PantsMath.CLAMP_MAX,
                    minValue   : PantsMath.CLAMP_MIN,
                    reference  : 'slider-l3',
                    snapMode   : 'continuous',
                    step       : 0.05,
                    tooltipMode: 'active'
                }]
            }]
        }, {
            module: Container,
            cls   : ['neo-hyperbolic-pants-actions'],
            layout: 'base',

            items: [{
                module   : Segmented,
                ariaLabel: 'Hyperbolic pair of pants preset',
                bind     : {value: 'preset'},
                choices  : PantsMath.presets.map(({id, label}) => ({text: label, value: id})),
                cls      : ['neo-hyperbolic-pants-segmented'],
                listeners: {change: 'onPresetChange'},
                reference: 'preset-switcher'
            }, {
                module: Button,
                bind  : {
                    pressed: 'sweeping',
                    text   : data => data.sweeping ? 'Pause' : 'Sweep'
                },
                handler  : 'onToggleSweep',
                reference: 'toggle-sweep',
                ui       : 'secondary'
            }, {
                module   : Button,
                bind     : {pressed: 'showCollars'},
                handler  : 'onToggleCollars',
                reference: 'toggle-collars',
                text     : 'Collars',
                ui       : 'secondary'
            }, {
                module   : Button,
                bind     : {pressed: 'showTiling'},
                handler  : 'onToggleTiling',
                reference: 'toggle-tiling',
                text     : 'Tiling',
                ui       : 'secondary'
            }, {
                module   : Button,
                bind     : {pressed: 'showAltitudes'},
                handler  : 'onToggleAltitudes',
                reference: 'toggle-altitudes',
                text     : 'Altitudes',
                ui       : 'secondary'
            }, {
                module   : Button,
                handler  : 'onResetClick',
                reference: 'reset-preset',
                text     : 'Reset',
                ui       : 'secondary'
            }, {
                module  : ThemeSwitcher,
                showText: false
            }]
        }],
        /**
         * @member {String} layout='base'
         * @reactive
         */
        layout: 'base'
    }
}

export default Neo.setupClass(ControlsContainer);
