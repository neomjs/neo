import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import Button                    from '../../../src/button/Base.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import ModularSurface            from './ModularSurface.mjs';
import ModuliCanvas              from './ModuliCanvas.mjs';
import Segmented                 from '../../../src/button/Segmented.mjs';
import StateProvider             from '../../../src/state/Provider.mjs';
import ThemeSwitcher             from '../../../src/button/ThemeSwitcher.mjs';
import BaseViewport              from '../../../src/container/Viewport.mjs';
import ViewportController        from './ViewportController.mjs';

/**
 * @summary Interactive dual-plate showcase pairing a unit-area flat torus (`R^2 / Lambda_tau`) with its
 * moduli point and live Teichmüller geodesic flow on the modular surface (`H^2 / SL(2, Z)`).
 *
 * Uses declarative `[isDescriptor]`/`[mergeFrom]` child configuration hooks (`headerConfig_`, `canvasConfig_`,
 * `telemetryConfig_`), a `Neo.state.Provider` for reactive bindings, and `ViewportController` for toolbar actions.
 *
 * @class Neo.examples.component.modularTorus.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.modularTorus.Viewport'
         * @protected
         */
        className: 'Neo.examples.component.modularTorus.Viewport',
        /**
         * Optional overrides merged into the hosted `ModuliCanvas` child.
         * @member {Object|null} canvasConfig_=null
         * @reactive
         */
        canvasConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * @member {String[]} cls=['neo-modular-torus-example']
         * @reactive
         */
        cls: ['neo-modular-torus-example'],
        /**
         * @member {Neo.controller.Component} controller=ViewportController
         * @reactive
         */
        controller: ViewportController,
        /**
         * Optional overrides merged into the header toolbar container.
         * @member {Object} headerConfig_
         * @reactive
         */
        headerConfig_: {
            [isDescriptor]: true,
            merge         : 'deepArrays',
            value         : {
                cls: ['neo-modular-torus-header']
            }
        },
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                header: {
                    module     : Container,
                    [mergeFrom]: 'headerConfig',
                    layout     : 'base',
                    reference  : 'header',
                    tag        : 'header',
                    weight     : 10,

                    items: [{
                        module: Container,
                        cls   : ['neo-modular-torus-heading'],
                        layout: 'base',

                        items: [{
                            module: Component,
                            cls   : ['neo-modular-torus-title'],
                            tag   : 'h1',
                            text  : 'Flat Torus ↔ Moduli Space ℍ² / SL(2,ℤ)'
                        }, {
                            module: Component,
                            bind  : {text: 'presetSummary'},
                            cls   : ['neo-modular-torus-subtitle'],
                            tag   : 'p'
                        }]
                    }, {
                        module: Container,
                        cls   : ['neo-modular-torus-controls'],
                        layout: 'base',

                        items: [{
                            module   : Segmented,
                            ariaLabel: 'Modular torus geodesic preset',
                            bind     : {value: 'preset'},
                            choices  : ModularSurface.presets.map(({id, label}) => ({text: label, value: id})),
                            cls      : ['neo-modular-torus-segmented'],
                            listeners: {change: 'onPresetChange'},
                            reference: 'preset-switcher'
                        }, {
                            module: Button,
                            bind  : {
                                pressed: 'playing',
                                text   : data => data.playing ? 'Pause' : 'Flow'
                            },
                            handler  : 'onToggleFlow',
                            reference: 'toggle-flow',
                            ui       : 'secondary'
                        }, {
                            module   : Button,
                            handler  : 'onApplyT',
                            reference: 'apply-t',
                            text     : 'T (τ+1)',
                            ui       : 'secondary'
                        }, {
                            module   : Button,
                            handler  : 'onApplyS',
                            reference: 'apply-s',
                            text     : 'S (−1/τ)',
                            ui       : 'secondary'
                        }, {
                            module   : Button,
                            bind     : {pressed: 'showVoronoi'},
                            handler  : 'onToggleVoronoi',
                            reference: 'toggle-voronoi',
                            text     : 'Voronoi',
                            ui       : 'secondary'
                        }, {
                            module   : Button,
                            bind     : {pressed: 'showFordCircles'},
                            handler  : 'onToggleFordCircles',
                            reference: 'toggle-ford',
                            text     : 'Ford',
                            ui       : 'secondary'
                        }, {
                            module   : Button,
                            bind     : {pressed: 'showSaddles'},
                            handler  : 'onToggleSaddles',
                            reference: 'toggle-saddles',
                            text     : 'Saddles',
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
                    }]
                },
                telemetry: {
                    module     : Component,
                    [mergeFrom]: 'telemetryConfig',
                    bind       : {text: 'telemetryText'},
                    cls        : ['neo-modular-torus-telemetry'],
                    reference  : 'telemetry',
                    tag        : 'div',
                    weight     : 20
                },
                announcer: {
                    module   : Component,
                    bind     : {text: 'announcementText'},
                    cls      : ['neo-modular-torus-sr-only'],
                    reference: 'announcer',
                    role     : 'status',
                    tag      : 'div',
                    weight   : 25
                },
                canvas: {
                    module     : ModuliCanvas,
                    [mergeFrom]: 'canvasConfig',
                    bind       : {
                        playing         : 'playing',
                        preset          : 'preset',
                        showFordCircles : 'showFordCircles',
                        showSaddles     : 'showSaddles',
                        showTessellation: 'showTessellation',
                        showVoronoi     : 'showVoronoi'
                    },
                    listeners: {
                        keyaction: 'onCanvasKeyAction',
                        telemetry: 'onTelemetry'
                    },
                    reference: 'canvas',
                    weight   : 30
                }
            }
        },
        /**
         * @member {String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * @member {Object} stateProvider
         * @reactive
         */
        stateProvider: {
            module: StateProvider,
            data  : {
                announcementText: '',
                playing         : ModularSurface.presets[0].playing,
                preset          : ModularSurface.presets[0].id,
                presetSummary   : ModularSurface.presets[0].summary,
                showFordCircles : true,
                showSaddles     : true,
                showTessellation: true,
                showVoronoi     : true,
                telemetryText   : 'Initializing CanvasWorker moduli space…'
            }
        },
        /**
         * Optional overrides merged into the telemetry readout bar.
         * @member {Object|null} telemetryConfig_=null
         * @reactive
         */
        telemetryConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        }
    }
}

export default Neo.setupClass(Viewport);
