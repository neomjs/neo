import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import Button                    from '../../../src/button/Base.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import Segmented                 from '../../../src/button/Segmented.mjs';
import StateProvider             from '../../../src/state/Provider.mjs';
import SurfaceCanvas             from './SurfaceCanvas.mjs';
import ThemeSwitcher             from '../../../src/button/ThemeSwitcher.mjs';
import TranslationSurface        from './TranslationSurface.mjs';
import BaseViewport              from '../../../src/container/Viewport.mjs';
import ViewportController        from './ViewportController.mjs';

/**
 * @summary Interactive dual-plate showcase pairing rational polygonal billiards (`P`) with their exact
 * Katok–Zemlyakov unfolded flat translation surfaces (`M`) under live area-preserving `SL(2, R)` Teichmüller flow.
 *
 * Uses declarative `[isDescriptor]`/`[mergeFrom]` child configuration hooks (`headerConfig_`, `canvasConfig_`,
 * `telemetryConfig_`), a `Neo.state.Provider` for reactive bindings, and `ViewportController` for toolbar actions.
 *
 * @class Neo.examples.component.billiardSurface.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.billiardSurface.Viewport'
         * @protected
         */
        className: 'Neo.examples.component.billiardSurface.Viewport',
        /**
         * Optional overrides merged into the hosted `SurfaceCanvas` child.
         * @member {Object|null} canvasConfig_=null
         * @reactive
         */
        canvasConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * @member {String[]} cls=['neo-billiard-surface-example']
         * @reactive
         */
        cls: ['neo-billiard-surface-example'],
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
                cls: ['neo-billiard-surface-header']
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
                        cls   : ['neo-billiard-surface-heading'],
                        layout: 'base',

                        items: [{
                            module: Component,
                            cls   : ['neo-billiard-surface-title'],
                            tag   : 'h1',
                            text  : 'Polygonal Billiards ↔ Flat Translation Surface'
                        }, {
                            module: Component,
                            bind  : {text: 'presetSummary'},
                            cls   : ['neo-billiard-surface-subtitle'],
                            tag   : 'p'
                        }]
                    }, {
                        module: Container,
                        cls   : ['neo-billiard-surface-controls'],
                        layout: 'base',

                        items: [{
                            module   : Segmented,
                            ariaLabel: 'Rational billiard surface preset',
                            bind     : {value: 'preset'},
                            choices  : TranslationSurface.presets.map(({id, label}) => ({text: label, value: id})),
                            cls      : ['neo-billiard-surface-segmented'],
                            listeners: {change: 'onPresetChange'},
                            reference: 'preset-switcher'
                        }, {
                            module   : Button,
                            handler  : 'onPeriodicClick',
                            reference: 'snap-periodic',
                            text     : 'Periodic',
                            ui       : 'secondary'
                        }, {
                            module   : Button,
                            handler  : 'onErgodicClick',
                            reference: 'snap-ergodic',
                            text     : 'Ergodic',
                            ui       : 'secondary'
                        }, {
                            module   : Button,
                            bind     : {pressed: 'showHeatmap'},
                            handler  : 'onToggleHeatmap',
                            reference: 'toggle-heatmap',
                            text     : 'Density',
                            ui       : 'secondary'
                        }, {
                            module   : Button,
                            bind     : {pressed: 'showPortals'},
                            handler  : 'onTogglePortals',
                            reference: 'toggle-portals',
                            text     : 'Portals',
                            ui       : 'secondary'
                        }, {
                            module   : Button,
                            bind     : {pressed: 'showUnfoldingGrid'},
                            handler  : 'onToggleUnfoldingGrid',
                            reference: 'toggle-seams',
                            text     : 'Seams',
                            ui       : 'secondary'
                        }, {
                            module   : Button,
                            handler  : 'onResetFlowClick',
                            reference: 'reset-flow',
                            text     : 'Reset SL(2,ℝ)',
                            ui       : 'ghost'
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
                    cls        : ['neo-billiard-surface-telemetry'],
                    reference  : 'telemetry',
                    role       : 'status',
                    tag        : 'div',
                    weight     : 20
                },
                canvas: {
                    module     : SurfaceCanvas,
                    [mergeFrom]: 'canvasConfig',
                    bind       : {
                        preset           : 'preset',
                        showHeatmap      : 'showHeatmap',
                        showPortals      : 'showPortals',
                        showUnfoldingGrid: 'showUnfoldingGrid'
                    },
                    listeners: {telemetry: 'onTelemetry'},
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
                preset           : 'golden-l',
                presetSummary    : TranslationSurface.presets[0].summary,
                showHeatmap      : true,
                showPortals      : true,
                showUnfoldingGrid: true,
                telemetryText    : 'Initializing CanvasWorker flat translation surface…'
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
