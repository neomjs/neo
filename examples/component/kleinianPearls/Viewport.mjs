import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import BaseViewport              from '../../../src/container/Viewport.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import ControlsContainer         from './ControlsContainer.mjs';
import KleinianCanvas            from './KleinianCanvas.mjs';
import ViewportController        from './ViewportController.mjs';
import ViewportStateProvider     from './ViewportStateProvider.mjs';

/**
 * @summary Interactive dual-plate Indra's Pearls showcase pairing the Kleinian Parameter Slice Atlas
 * (Grandma trace plane and exact Farey Maskit slice `dM`) with the live Riemann Sphere `C hat` fractal
 * limit set `Lambda(Gamma)` and nested Hermitian pearls in `SL(2, C)`.
 *
 * Exposes declarative `[isDescriptor]`/`[mergeFrom]` child configuration hooks (`headerConfig_`,
 * `controlsConfig_`, `canvasConfig_`, `telemetryConfig_`), {@link Neo.examples.component.kleinianPearls.ViewportStateProvider},
 * and {@link Neo.examples.component.kleinianPearls.ViewportController}.
 *
 * @class Neo.examples.component.kleinianPearls.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.kleinianPearls.Viewport'
         * @protected
         */
        className: 'Neo.examples.component.kleinianPearls.Viewport',
        /**
         * Optional overrides merged into the hosted `KleinianCanvas` child.
         * @member {Object|null} canvasConfig_=null
         * @reactive
         */
        canvasConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * @member {String[]} cls=['neo-kleinian-pearls-example']
         * @reactive
         */
        cls: ['neo-kleinian-pearls-example'],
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
                cls: ['neo-kleinian-pearls-header']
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
                        cls   : ['neo-kleinian-pearls-heading'],
                        layout: 'base',

                        items: [{
                            module: Component,
                            cls   : ['neo-kleinian-pearls-title'],
                            tag   : 'h1',
                            text  : "Indra's Pearls · Kleinian Limit Sets & Quasi-Fuchsian Bending"
                        }, {
                            module: Component,
                            bind  : {text: 'presetSummary'},
                            cls   : ['neo-kleinian-pearls-subtitle'],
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
                    cls        : ['neo-kleinian-pearls-telemetry'],
                    reference  : 'telemetry',
                    weight     : 20
                },
                announcer: {
                    module   : Component,
                    bind     : {text: 'announcementText'},
                    cls      : ['neo-kleinian-pearls-sr-only'],
                    reference: 'announcer',
                    role     : 'status',
                    weight   : 25
                },
                canvas: {
                    module     : KleinianCanvas,
                    [mergeFrom]: 'canvasConfig',
                    bind       : {
                        mode         : 'mode',
                        paramIm      : 'paramIm',
                        paramRe      : 'paramRe',
                        playing      : 'playing',
                        preset       : 'preset',
                        showIsometric: 'showIsometric',
                        showLimit    : 'showLimit',
                        showPearls   : 'showPearls'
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
