import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import BaseViewport              from '../../../src/container/Viewport.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import ControlsContainer         from './ControlsContainer.mjs';
import PantsCanvas               from './PantsCanvas.mjs';
import ViewportController        from './ViewportController.mjs';
import ViewportStateProvider     from './ViewportStateProvider.mjs';

/**
 * @summary Interactive dual-plate Hyperbolic Pair of Pants showcase coupling the Universal Cover
 * Coxeter tiling (`P~ subset D`), Zoomed Quotient Hexagon (`H`), Keen–Buser collars, concurrent altitudes,
 * and live Mirzakhani–McShane orthogonal geodesic partition identity (`D + B_2 + B_3 = l_1`).
 *
 * Uses declarative `[isDescriptor]`/`[mergeFrom]` child configuration hooks (`headerConfig_`, `controlsConfig_`,
 * `canvasConfig_`, `telemetryConfig_`), {@link Neo.examples.component.hyperbolicPants.ViewportStateProvider},
 * and {@link Neo.examples.component.hyperbolicPants.ViewportController}.
 *
 * @class Neo.examples.component.hyperbolicPants.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.hyperbolicPants.Viewport'
         * @protected
         */
        className: 'Neo.examples.component.hyperbolicPants.Viewport',
        /**
         * Optional overrides merged into the hosted `PantsCanvas` child.
         * @member {Object|null} canvasConfig_=null
         * @reactive
         */
        canvasConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * @member {String[]} cls=['neo-hyperbolic-pants-example']
         * @reactive
         */
        cls: ['neo-hyperbolic-pants-example'],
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
                cls: ['neo-hyperbolic-pants-header']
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
                        cls   : ['neo-hyperbolic-pants-heading'],
                        layout: 'base',

                        items: [{
                            module: Component,
                            cls   : ['neo-hyperbolic-pants-title'],
                            tag   : 'h1',
                            text  : 'Hyperbolic Pair of Pants · Mirzakhani–McShane Atlas'
                        }, {
                            module: Component,
                            bind  : {text: 'presetSummary'},
                            cls   : ['neo-hyperbolic-pants-subtitle'],
                            tag   : 'p'
                        }]
                    }, {
                        module     : ControlsContainer,
                        [mergeFrom]: 'controlsConfig',
                        reference  : 'controls'
                    }]
                },
                telemetry: {
                    module     : Component,
                    [mergeFrom]: 'telemetryConfig',
                    bind       : {text: 'telemetryText'},
                    cls        : ['neo-hyperbolic-pants-telemetry'],
                    reference  : 'telemetry',
                    weight     : 20
                },
                announcer: {
                    module   : Component,
                    bind     : {text: 'announcementText'},
                    cls      : ['neo-hyperbolic-pants-sr-only'],
                    reference: 'announcer',
                    role     : 'status',
                    weight   : 25
                },
                canvas: {
                    module     : PantsCanvas,
                    [mergeFrom]: 'canvasConfig',
                    bind       : {
                        l1           : 'l1',
                        l2           : 'l2',
                        l3           : 'l3',
                        preset       : 'preset',
                        showAltitudes: 'showAltitudes',
                        showCollars  : 'showCollars',
                        showTiling   : 'showTiling',
                        sweeping     : 'sweeping'
                    },
                    listeners: {
                        keyaction      : 'onCanvasKeyAction',
                        pointerinteract: 'onCanvasPointerInteract',
                        telemetry      : 'onTelemetry'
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
