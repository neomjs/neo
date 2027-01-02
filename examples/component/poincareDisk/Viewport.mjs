import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import AtlasCanvas               from './AtlasCanvas.mjs';
import Button                    from '../../../src/button/Base.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import HyperbolicAtlas           from './HyperbolicAtlas.mjs';
import Segmented                 from '../../../src/button/Segmented.mjs';
import StateProvider             from '../../../src/state/Provider.mjs';
import ThemeSwitcher             from '../../../src/button/ThemeSwitcher.mjs';
import BaseViewport              from '../../../src/container/Viewport.mjs';
import ViewportController        from './ViewportController.mjs';

/**
 * @summary Interactive dual-projection hyperbolic geometry showcase pairing the conformal Poincaré Disk (`D`)
 * and projective Beltrami–Klein Disk (`K`) inside a single `CanvasWorker` `OffscreenCanvas`.
 *
 * Uses declarative `[isDescriptor]`/`[mergeFrom]` child configuration hooks (`headerConfig_`, `canvasConfig_`,
 * `telemetryConfig_`), a `Neo.state.Provider` for reactive bindings, and `ViewportController` for toolbar actions.
 *
 * @class Neo.examples.component.poincareDisk.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.poincareDisk.Viewport'
         * @protected
         */
        className: 'Neo.examples.component.poincareDisk.Viewport',
        /**
         * Optional overrides merged into the hosted `AtlasCanvas` child.
         * @member {Object|null} canvasConfig_=null
         * @reactive
         */
        canvasConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * @member {String[]} cls=['neo-poincare-atlas-example']
         * @reactive
         */
        cls: ['neo-poincare-atlas-example'],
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
                cls: ['neo-poincare-atlas-header']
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
                        cls   : ['neo-poincare-atlas-heading'],
                        layout: 'base',

                        items: [{
                            module: Component,
                            cls   : ['neo-poincare-atlas-title'],
                            tag   : 'h1',
                            text  : 'Poincaré ↔ Beltrami–Klein Hyperbolic Atlas'
                        }, {
                            module: Component,
                            bind  : {text: 'presetSummary'},
                            cls   : ['neo-poincare-atlas-subtitle'],
                            tag   : 'p'
                        }]
                    }, {
                        module: Container,
                        cls   : ['neo-poincare-atlas-controls'],
                        layout: 'base',

                        items: [{
                            module   : Segmented,
                            ariaLabel: 'Hyperbolic Coxeter tiling',
                            bind     : {value: 'tiling'},
                            choices  : HyperbolicAtlas.presets.map(({id, label}) => ({text: label, value: id})),
                            cls      : ['neo-poincare-atlas-segmented'],
                            listeners: {change: 'onTilingChange'},
                            reference: 'tiling-switcher'
                        }, {
                            module   : Segmented,
                            ariaLabel: 'Pointer interaction mode',
                            bind     : {value: 'interactionMode'},
                            choices  : [
                                {text: 'Route S→T', value: 'explore'},
                                {text: 'Cut Tile',  value: 'cut'}
                            ],
                            cls      : ['neo-poincare-atlas-segmented'],
                            listeners: {change: 'onInteractionModeChange'},
                            reference: 'mode-switcher'
                        }, {
                            module   : Button,
                            bind     : {pressed: 'showCurvature'},
                            handler  : 'onToggleCurvature',
                            reference: 'toggle-curvature',
                            text     : 'Ric_B Heat',
                            ui       : 'secondary'
                        }, {
                            module   : Button,
                            bind     : {pressed: 'showDualGraph'},
                            handler  : 'onToggleDualGraph',
                            reference: 'toggle-dual',
                            text     : 'Dual Graph',
                            ui       : 'secondary'
                        }, {
                            module   : Button,
                            bind     : {pressed: 'showGeodesics'},
                            handler  : 'onToggleGeodesics',
                            reference: 'toggle-geodesics',
                            text     : 'P₁ / P₂',
                            ui       : 'secondary'
                        }, {
                            module   : Button,
                            handler  : 'onRecenterClick',
                            reference: 'recenter',
                            text     : 'Recenter',
                            ui       : 'ghost'
                        }, {
                            module   : Button,
                            bind     : {disabled: data => data.blockedCount === 0},
                            handler  : 'onResetObstaclesClick',
                            reference: 'clear-cuts',
                            text     : 'Clear Cuts',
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
                    cls        : ['neo-poincare-atlas-telemetry'],
                    reference  : 'telemetry',
                    role       : 'status',
                    tag        : 'div',
                    weight     : 20
                },
                canvas: {
                    module     : AtlasCanvas,
                    [mergeFrom]: 'canvasConfig',
                    bind       : {
                        interactionMode: 'interactionMode',
                        showCurvature  : 'showCurvature',
                        showDualGraph  : 'showDualGraph',
                        showGeodesics  : 'showGeodesics',
                        tiling         : 'tiling'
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
                blockedCount   : 0,
                interactionMode: 'explore',
                presetSummary  : HyperbolicAtlas.presets[0].summary,
                showCurvature  : true,
                showDualGraph  : true,
                showGeodesics  : true,
                telemetryText  : 'Initializing CanvasWorker hyperbolic tessellation…',
                tiling         : '7-3'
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
