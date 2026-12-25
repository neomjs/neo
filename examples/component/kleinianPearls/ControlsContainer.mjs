import Button        from '../../../src/button/Base.mjs';
import Component     from '../../../src/component/Base.mjs';
import Container     from '../../../src/container/Base.mjs';
import KleinianMath  from './KleinianMath.mjs';
import Segmented     from '../../../src/button/Segmented.mjs';
import Slider        from '../../../src/component/Slider.mjs';
import ThemeSwitcher from '../../../src/button/ThemeSwitcher.mjs';

/**
 * @summary Toolbar container hosting the Indra's Pearls continuous real/imaginary parameter sliders,
 * 6-preset segmented switcher, orbit play/pause button, nested pearls and isometric circle toggles,
 * preset reset, and theme switcher.
 *
 * Binds declaratively to {@link Neo.examples.component.kleinianPearls.ViewportStateProvider} and routes
 * all interactions to {@link Neo.examples.component.kleinianPearls.ViewportController}.
 *
 * @class Neo.examples.component.kleinianPearls.ControlsContainer
 * @extends Neo.container.Base
 */
class ControlsContainer extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.kleinianPearls.ControlsContainer'
         * @protected
         */
        className: 'Neo.examples.component.kleinianPearls.ControlsContainer',
        /**
         * @member {String[]} cls=['neo-kleinian-pearls-controls']
         * @reactive
         */
        cls: ['neo-kleinian-pearls-controls'],
        /**
         * @member {Object[]} items
         * @reactive
         */
        items: [{
            module: Container,
            cls   : ['neo-kleinian-pearls-sliders'],
            layout: 'base',

            items: [{
                module: Container,
                cls   : ['neo-kleinian-pearls-slider-group', 'neo-kp-axis-re'],
                layout: 'base',

                items: [{
                    module: Component,
                    bind  : {text: 'reLabel'},
                    cls   : ['neo-kleinian-pearls-slider-label'],
                    tag   : 'span'
                }, {
                    module     : Slider,
                    bind       : {ariaLabel: 'reAriaLabel', maxValue: 'reMax', minValue: 'reMin', value: 'paramRe'},
                    cls        : ['neo-kleinian-pearls-slider'],
                    listeners  : {change: 'onParamSliderChange', drag: 'onParamSliderDrag'},
                    maxValue   : KleinianMath.bounds.grandma.reMax,
                    minValue   : KleinianMath.bounds.grandma.reMin,
                    paramKey   : 'paramRe',
                    reference  : 'slider-re',
                    snapMode   : 'continuous',
                    step       : 0.01,
                    tooltipMode: 'active'
                }]
            }, {
                module: Container,
                cls   : ['neo-kleinian-pearls-slider-group', 'neo-kp-axis-im'],
                layout: 'base',

                items: [{
                    module: Component,
                    bind  : {text: 'imLabel'},
                    cls   : ['neo-kleinian-pearls-slider-label'],
                    tag   : 'span'
                }, {
                    module     : Slider,
                    bind       : {ariaLabel: 'imAriaLabel', maxValue: 'imMax', minValue: 'imMin', value: 'paramIm'},
                    cls        : ['neo-kleinian-pearls-slider'],
                    listeners  : {change: 'onParamSliderChange', drag: 'onParamSliderDrag'},
                    maxValue   : KleinianMath.bounds.grandma.imMax,
                    minValue   : KleinianMath.bounds.grandma.imMin,
                    paramKey   : 'paramIm',
                    reference  : 'slider-im',
                    snapMode   : 'continuous',
                    step       : 0.01,
                    tooltipMode: 'active'
                }]
            }]
        }, {
            module: Container,
            cls   : ['neo-kleinian-pearls-actions'],
            layout: 'base',

            items: [{
                module   : Segmented,
                ariaLabel: 'Kleinian limit set preset',
                bind     : {value: 'preset'},
                choices  : KleinianMath.presets.map(({id, label}) => ({text: label, value: id})),
                cls      : ['neo-kleinian-pearls-segmented'],
                listeners: {change: 'onPresetChange'},
                reference: 'preset-switcher'
            }, {
                module: Button,
                bind  : {
                    pressed: 'playing',
                    text   : data => data.playing ? 'Pause' : 'Play'
                },
                handler  : 'onTogglePlay',
                reference: 'toggle-play',
                ui       : 'secondary'
            }, {
                module   : Button,
                bind     : {pressed: 'showPearls'},
                handler  : 'onTogglePearls',
                reference: 'toggle-pearls',
                text     : 'Pearls',
                ui       : 'secondary'
            }, {
                module   : Button,
                bind     : {pressed: 'showLimit'},
                handler  : 'onToggleLimit',
                reference: 'toggle-limit',
                text     : 'Limit Curve',
                ui       : 'secondary'
            }, {
                module   : Button,
                bind     : {pressed: 'showIsometric'},
                handler  : 'onToggleIsometric',
                reference: 'toggle-isometric',
                text     : 'Isometric',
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
