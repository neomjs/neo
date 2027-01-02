import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import BaseViewport              from '../../../src/container/Viewport.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import ControlsContainer         from './ControlsContainer.mjs';
import HopfCanvas                from './HopfCanvas.mjs';
import ThemeSwitcher             from '../../../src/button/ThemeSwitcher.mjs';
import ViewportController        from './ViewportController.mjs';
import ViewportStateProvider     from './ViewportStateProvider.mjs';

/**
 * @summary Interactive dual-plate Hopf Fibration (`S³ → S²`) showcase coupling the orthographic `S²`
 * Base Sphere (Left Plate) with the depth-sorted stereographic `R³` Villarceau tori & `SO(4)` isoclinic
 * flow bundle `σ(S³)` (Right Plate).
 *
 * Uses declarative `[isDescriptor]`/`[mergeFrom]` child configuration hooks (`headerConfig_`, `controlsConfig_`,
 * `canvasConfig_`, `telemetryConfig_`), {@link Neo.examples.component.hopfFibration.ViewportStateProvider},
 * and {@link Neo.examples.component.hopfFibration.ViewportController}.
 *
 * @class Neo.examples.component.hopfFibration.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.hopfFibration.Viewport'
         * @protected
         */
        className: 'Neo.examples.component.hopfFibration.Viewport',
        /**
         * Optional overrides merged into the hosted `HopfCanvas` child.
         * @member {Object|null} canvasConfig_=null
         * @reactive
         */
        canvasConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * @member {String[]} cls=['neo-hopf-fibration-example']
         * @reactive
         */
        cls: ['neo-hopf-fibration-example'],
        /**
         * @member {Neo.controller.Component} controller=ViewportController
         * @reactive
         */
        controller: ViewportController,
        /**
         * Optional overrides merged into the controls container inside the header.
         * @member {Object|null} controlsConfig_=null
         * @reactive
         */
        controlsConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Optional overrides merged into the header toolbar container.
         * @member {Object} headerConfig_
         * @reactive
         */
        headerConfig_: {
            [isDescriptor]: true,
            merge         : 'deepArrays',
            value         : {
                cls: ['neo-hopf-fibration-header']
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
                        cls   : ['neo-hopf-fibration-heading'],
                        layout: 'base',

                        items: [{
                            module: Component,
                            cls   : ['neo-hopf-fibration-title'],
                            tag   : 'h1',
                            text  : 'Hopf Fibration · S³ → S²'
                        }, {
                            module: Component,
                            bind  : {text: 'presetSummary'},
                            cls   : ['neo-hopf-fibration-subtitle'],
                            tag   : 'p'
                        }]
                    }, {
                        module     : ControlsContainer,
                        [mergeFrom]: 'controlsConfig',
                        reference  : 'controls'
                    }, {
                        module  : ThemeSwitcher,
                        cls     : ['neo-hopf-fibration-theme-switcher'],
                        showText: false
                    }]
                },
                telemetry: {
                    module     : Component,
                    [mergeFrom]: 'telemetryConfig',
                    cls        : ['neo-hopf-fibration-telemetry'],
                    reference  : 'telemetry',
                    vdom       : {
                        cn: [{
                            cls : ['neo-hopf-fibration-telemetry-item'],
                            tag : 'span',
                            text: 'Initializing CanvasWorker Hopf Fibration (S³ → S²)...'
                        }]
                    },
                    weight: 20
                },
                announcer: {
                    module   : Component,
                    bind     : {text: 'announcementText'},
                    cls      : ['neo-hopf-fibration-sr-only'],
                    reference: 'announcer',
                    role     : 'status',
                    weight   : 25
                },
                canvas: {
                    module     : HopfCanvas,
                    [mergeFrom]: 'canvasConfig',
                    bind       : {
                        flow4d   : 'flow4d',
                        paintMode: 'paintMode',
                        preset   : 'preset',
                        psiDeg   : 'psiDeg',
                        showTorus: 'showTorus',
                        spin3d   : 'spin3d',
                        thetaDeg : 'thetaDeg'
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
         * @member {Neo.state.Provider} stateProvider=ViewportStateProvider
         * @reactive
         */
        stateProvider: ViewportStateProvider,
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
