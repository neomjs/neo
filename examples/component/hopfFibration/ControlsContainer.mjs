import Button    from '../../../src/button/Base.mjs';
import Component from '../../../src/component/Base.mjs';
import Container from '../../../src/container/Base.mjs';
import HopfMath  from './HopfMath.mjs';
import Segmented from '../../../src/button/Segmented.mjs';
import Slider    from '../../../src/component/Slider.mjs';

/**
 * @summary Toolbar container hosting the 6-preset Hopf Fibration segmented switcher, continuous `ψ` (4D flow)
 * and `θ` (latitude) sliders, `3D Spin`, `4D Flow`, `Torus`, and `Paint S²` toggle buttons, visual action
 * separator, `Clear`, and `Reset`.
 *
 * Binds declaratively to {@link Neo.examples.component.hopfFibration.ViewportStateProvider} and routes all
 * user interactions to {@link Neo.examples.component.hopfFibration.ViewportController}.
 *
 * @class Neo.examples.component.hopfFibration.ControlsContainer
 * @extends Neo.container.Base
 */
class ControlsContainer extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.hopfFibration.ControlsContainer'
         * @protected
         */
        className: 'Neo.examples.component.hopfFibration.ControlsContainer',
        /**
         * @member {String[]} cls=['neo-hopf-fibration-controls']
         * @reactive
         */
        cls: ['neo-hopf-fibration-controls'],
        /**
         * @member {Object[]} items
         * @reactive
         */
        items: [{
            module: Container,
            cls   : ['neo-hopf-fibration-sliders'],
            layout: 'base',

            items: [{
                module: Container,
                cls   : ['neo-hopf-fibration-slider-group', 'neo-hf-axis-psi'],
                layout: 'base',
                vdom  : {
                    cn   : [],
                    title: '4D left-isoclinic flow angle ψ (0°–180°): everts Clifford tori through stereographic infinity'
                },

                items: [{
                    module: Component,
                    bind  : {text: 'psiLabel'},
                    cls   : ['neo-hopf-fibration-slider-label'],
                    vdom  : {
                        tag  : 'span',
                        title: '4D left-isoclinic flow angle ψ (0°–180°): everts Clifford tori through stereographic infinity'
                    }
                }, {
                    module   : Slider,
                    angleKey : 'psiDeg',
                    ariaLabel: '4D isoclinic flow angle psi (0 to 180 degrees): everts Clifford tori through infinity',
                    bind     : {value: 'psiDeg'},
                    cls      : ['neo-hopf-fibration-slider'],
                    listeners: {change: 'onAngleSliderChange', drag: 'onAngleSliderDrag'},
                    maxValue : 180,
                    minValue : 0,
                    reference: 'slider-psi',
                    snapMode : 'continuous',
                    step     : 1
                }]
            }, {
                module: Container,
                bind  : {
                    cls: data => data.preset === 'hopfLink'
                        ? ['neo-hopf-fibration-slider-group', 'neo-hf-axis-theta', 'neo-hf-disabled']
                        : ['neo-hopf-fibration-slider-group', 'neo-hf-axis-theta']
                },
                cls   : ['neo-hopf-fibration-slider-group', 'neo-hf-axis-theta'],
                layout: 'base',
                vdom  : {
                    cn   : [],
                    title: 'Base sphere colatitude θ (18°–156°): shifts Villarceau torus latitude rings on S²'
                },

                items: [{
                    module: Component,
                    bind  : {text: 'thetaLabel'},
                    cls   : ['neo-hopf-fibration-slider-label'],
                    vdom  : {
                        tag  : 'span',
                        title: 'Base sphere colatitude θ (18°–156°): shifts Villarceau torus latitude rings on S²'
                    }
                }, {
                    module   : Slider,
                    angleKey : 'thetaDeg',
                    ariaLabel: 'Base sphere colatitude theta (18 to 156 degrees): shifts latitude rings on S2',
                    bind     : {disabled: 'thetaDisabled', value: 'thetaDeg'},
                    cls      : ['neo-hopf-fibration-slider'],
                    listeners: {change: 'onAngleSliderChange', drag: 'onAngleSliderDrag'},
                    maxValue : HopfMath.THETA_MAX,
                    minValue : HopfMath.THETA_MIN,
                    reference: 'slider-theta',
                    snapMode : 'continuous',
                    step     : 1
                }]
            }]
        }, {
            module: Container,
            cls   : ['neo-hopf-fibration-actions'],
            layout: 'base',

            items: [{
                module   : Segmented,
                ariaLabel: 'Hopf fibration preset',
                bind     : {value: 'preset'},
                choices  : HopfMath.presets.map(({id, label}) => ({text: label, value: id})),
                cls      : ['neo-hopf-fibration-segmented'],
                listeners: {change: 'onPresetChange'},
                reference: 'preset-switcher'
            }, {
                module: Component,
                cls   : ['neo-hopf-fibration-divider'],
                tag   : 'span'
            }, {
                module   : Button,
                bind     : {pressed: 'spin3d'},
                cls      : ['neo-hopf-fibration-toggle'],
                handler  : 'onToggleSpin3d',
                reference: 'toggle-spin3d',
                text     : '3D Spin',
                ui       : 'secondary'
            }, {
                module   : Button,
                bind     : {pressed: 'flow4d'},
                cls      : ['neo-hopf-fibration-toggle'],
                handler  : 'onToggleFlow4d',
                reference: 'toggle-flow4d',
                text     : '4D Flow',
                ui       : 'secondary'
            }, {
                module   : Button,
                bind     : {pressed: 'showTorus'},
                cls      : ['neo-hopf-fibration-toggle'],
                handler  : 'onToggleTorus',
                reference: 'toggle-torus',
                text     : 'Torus',
                ui       : 'secondary'
            }, {
                module   : Button,
                bind     : {pressed: 'paintMode'},
                cls      : ['neo-hopf-fibration-toggle'],
                handler  : 'onTogglePaintMode',
                reference: 'toggle-paint',
                text     : 'Paint S²',
                ui       : 'secondary'
            }, {
                module: Component,
                cls   : ['neo-hopf-fibration-divider'],
                tag   : 'span'
            }, {
                module   : Button,
                cls      : ['neo-hopf-fibration-action-btn'],
                handler  : 'onClearPainted',
                reference: 'clear-painted',
                text     : 'Clear',
                ui       : 'secondary'
            }, {
                module   : Button,
                cls      : ['neo-hopf-fibration-action-btn'],
                handler  : 'onResetClick',
                reference: 'reset-preset',
                text     : 'Reset',
                ui       : 'secondary'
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
