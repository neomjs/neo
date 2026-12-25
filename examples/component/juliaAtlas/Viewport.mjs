import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import AtlasCanvas               from './AtlasCanvas.mjs';
import BaseViewport              from '../../../src/container/Viewport.mjs';
import Button                    from '../../../src/button/Base.mjs';
import ComplexDynamics           from './ComplexDynamics.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import Segmented                 from '../../../src/button/Segmented.mjs';
import StateProvider             from '../../../src/state/Provider.mjs';
import ThemeSwitcher             from '../../../src/button/ThemeSwitcher.mjs';
import Toolbar                   from '../../../src/toolbar/Base.mjs';
import ViewportController        from './ViewportController.mjs';

const
    DEFAULT_LANDMARK       = ComplexDynamics.getLandmark('rabbit'),
    DEFAULT_CLASSIFICATION = ComplexDynamics.classifyParameter({ci: DEFAULT_LANDMARK.ci, cr: DEFAULT_LANDMARK.cr, maxIter: 180}),
    LANDMARK_ITEMS         = ComplexDynamics.landmarks.map(item => ({
        module    : Button,
        bind      : {pressed: data => data.activeLandmark === item.id},
        handler   : 'onLandmarkClick',
        landmarkId: item.id,
        text      : item.name
    })),
    PALETTE_CHOICES        = [
        {text: 'Campanile', value: 'campanile'},
        {text: 'Blueprint', value: 'blueprint'},
        {text: 'Copperplate', value: 'ink'}
    ],
    ITER_CHOICES           = [
        {text: '96', value: '96'},
        {text: '180', value: '180'},
        {text: '320', value: '320'}
    ];

/**
 * @summary Standalone viewport hosting the Dual Mandelbrot–Julia Parameter–Dynamical Atlas on Theme Julia ("Campanile").
 *
 * Exposes declarative `[isDescriptor]`/`[mergeFrom]` child customization hooks (`headerConfig_`, `stageConfig_`,
 * `controlsConfig_`), binds live holomorphic telemetry via `Neo.state.Provider`, and pairs `AtlasCanvas` with
 * keyboard-accessible segmented controls for landmarks, palettes, iteration depth, orbits, filaments, Hover Scrub,
 * Boundary Walk, and SharedWorker multi-window Julia plane detachment.
 *
 * @class Neo.examples.component.juliaAtlas.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.juliaAtlas.Viewport'
         * @protected
         */
        className: 'Neo.examples.component.juliaAtlas.Viewport',
        /**
         * @member {String[]} cls=['neo-julia-atlas-viewport']
         * @reactive
         */
        cls: ['neo-julia-atlas-viewport'],
        /**
         * @member {Neo.controller.Component} controller=ViewportController
         * @reactive
         */
        controller: ViewportController,
        /**
         * Optional overrides merged into the lower controls container.
         * @member {Object} controlsConfig_
         * @reactive
         */
        controlsConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                cls: ['neo-julia-atlas-controls']
            }
        },
        /**
         * Optional overrides merged into the header container.
         * @member {Object} headerConfig_
         * @reactive
         */
        headerConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                cls: ['neo-julia-atlas-header']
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
                        cls   : ['neo-julia-atlas-brand'],
                        layout: 'base',

                        items: [{
                            module: Component,
                            cls   : ['neo-julia-atlas-title'],
                            tag   : 'h1',
                            text  : 'Julia Atlas'
                        }, {
                            module: Component,
                            cls   : ['neo-julia-atlas-subtitle'],
                            tag   : 'p',
                            text  : 'f_c(z) = z² + c · Parameter & Dynamical Planes'
                        }]
                    }, {
                        module: Container,
                        cls   : ['neo-julia-atlas-telemetry'],
                        layout: 'base',

                        items: [{
                            module: Component,
                            bind  : {
                                cls : data => [
                                    'neo-julia-atlas-status',
                                    data.connected === true
                                        ? 'is-connected'
                                        : data.connected === false
                                            ? 'is-dust'
                                            : 'is-undetermined'
                                ],
                                text: data => data.classification
                            },
                            reference: 'status-pill',
                            tag      : 'span'
                        }, {
                            module   : Component,
                            bind     : {text: data => `${data.cLabel}  ·  ${data.zoomLabel}`},
                            cls      : ['neo-julia-atlas-coords'],
                            reference: 'coords-readout',
                            tag      : 'span'
                        }]
                    }, {
                        module: ThemeSwitcher,
                        cls   : ['neo-julia-atlas-theme-switcher'],
                        themes: ['neo-theme-julia-dark', 'neo-theme-julia-light']
                    }]
                },
                stage: {
                    module     : Container,
                    [mergeFrom]: 'stageConfig',
                    layout     : 'base',
                    reference  : 'stage',
                    tag        : 'main',
                    weight     : 20,

                    items: [{
                        module   : AtlasCanvas,
                        bind     : {hoverScrub: data => data.hoverScrub},
                        listeners: {
                            canvasReady: 'onCanvasReady',
                            interaction: 'onInteraction'
                        },
                        reference: 'atlas-canvas'
                    }]
                },
                controls: {
                    module     : Container,
                    [mergeFrom]: 'controlsConfig',
                    layout     : 'base',
                    reference  : 'controls',
                    tag        : 'footer',
                    weight     : 30,

                    items: [{
                        module: Container,
                        cls   : ['neo-julia-atlas-row', 'neo-julia-atlas-landmarks-row'],
                        layout: 'base',

                        items: [{
                            module: Component,
                            cls   : ['neo-julia-atlas-label'],
                            tag   : 'span',
                            text  : 'Landmarks'
                        }, {
                            module            : Toolbar,
                            cls               : ['neo-segmented-button', 'neo-julia-atlas-segmented'],
                            items             : LANDMARK_ITEMS,
                            keyboardNavigation: true,
                            reference         : 'landmark-picker',
                            vdom              : {'aria-label': 'Curated landmarks'}
                        }]
                    }, {
                        module: Container,
                        cls   : ['neo-julia-atlas-row', 'neo-julia-atlas-tools-row'],
                        layout: 'base',

                        items: [{
                            module: Container,
                            cls   : ['neo-julia-atlas-group'],
                            layout: 'base',

                            items: [{
                                module: Component,
                                cls   : ['neo-julia-atlas-label'],
                                tag   : 'span',
                                text  : 'Palette'
                            }, {
                                module   : Segmented,
                                ariaLabel: 'Color palette',
                                bind     : {value: data => data.palette},
                                choices  : PALETTE_CHOICES,
                                cls      : ['neo-julia-atlas-segmented'],
                                listeners: {change: 'onPaletteChange'},
                                reference: 'palette-picker'
                            }]
                        }, {
                            module: Container,
                            cls   : ['neo-julia-atlas-group'],
                            layout: 'base',

                            items: [{
                                module: Component,
                                cls   : ['neo-julia-atlas-label'],
                                tag   : 'span',
                                text  : 'Depth'
                            }, {
                                module   : Segmented,
                                ariaLabel: 'Iteration depth',
                                bind     : {value: data => String(data.maxIter)},
                                choices  : ITER_CHOICES,
                                cls      : ['neo-julia-atlas-segmented'],
                                listeners: {change: 'onIterationsChange'},
                                reference: 'iterations-picker'
                            }]
                        }, {
                            module: Container,
                            cls   : ['neo-julia-atlas-actions'],
                            layout: 'base',

                            items: [{
                                module : Button,
                                bind   : {ui: data => data.showOrbits ? 'primary' : 'ghost'},
                                handler: 'onOrbitToggle',
                                text   : 'Orbits'
                            }, {
                                module : Button,
                                bind   : {ui: data => data.showDistance ? 'primary' : 'ghost'},
                                handler: 'onDistanceToggle',
                                text   : 'Filaments'
                            }, {
                                module: Button,
                                bind  : {
                                    pressed: data => data.hoverScrub,
                                    ui     : data => data.hoverScrub ? 'primary' : 'ghost'
                                },
                                handler  : 'onHoverScrubToggle',
                                reference: 'hover-scrub-btn',
                                text     : 'Hover Scrub'
                            }, {
                                module: Button,
                                bind  : {
                                    text: data => data.walking ? 'Pause Walk' : 'Walk ∂M',
                                    ui  : data => data.walking ? 'primary' : 'ghost'
                                },
                                handler: 'onWalkToggle'
                            }, {
                                module: Button,
                                bind  : {
                                    hidden: data => !data.canDetach,
                                    text  : data => data.detached ? 'Re-dock Julia' : 'Detach Julia Plane',
                                    ui    : data => data.detached ? 'primary' : 'ghost'
                                },
                                handler  : 'onDetachToggle',
                                reference: 'detach-btn'
                            }, {
                                module : Button,
                                handler: 'onResetViews',
                                text   : 'Reset Views',
                                ui     : 'ghost'
                            }]
                        }]
                    }, {
                        module: Container,
                        cls   : ['neo-julia-atlas-row', 'neo-julia-atlas-note-row'],
                        layout: 'base',

                        items: [{
                            module   : Component,
                            bind     : {text: data => data.landmarkNote ? `${data.landmarkNote}  ·  ${data.probeLabel}` : data.probeLabel},
                            cls      : ['neo-julia-atlas-note'],
                            reference: 'landmark-note',
                            tag      : 'span'
                        }, {
                            module: Component,
                            bind  : {
                                hidden: data => !data.launchHint,
                                text  : data => data.launchHint
                            },
                            cls      : ['neo-julia-atlas-launch-hint'],
                            reference: 'launch-hint',
                            tag      : 'span'
                        }, {
                            module: Component,
                            bind  : {
                                text: data => data.detached
                                    ? (data.hoverScrub
                                        ? 'Hover M: scrub c live · Click: pin · Scroll: zoom · Shift-drag: pan'
                                        : 'Drag M: sweep c · Scroll: zoom · Shift-drag: pan · Julia live in window B')
                                    : (data.hoverScrub
                                        ? 'Hover left: scrub c · Drag right: trace z₀ · Scroll: zoom · Shift-drag: pan'
                                        : 'Drag left: sweep c · Drag right: trace z₀ · Scroll: zoom · Shift-drag: pan')
                            },
                            cls: ['neo-julia-atlas-hint'],
                            tag: 'span'
                        }]
                    }]
                }
            }
        },
        /**
         * @member {Object|String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * Initial curated landmark slug requested via URL query.
         * @member {String} openingLandmark_='rabbit'
         * @reactive
         */
        openingLandmark_: 'rabbit',
        /**
         * True to start with Boundary Walk active.
         * @member {Boolean} openingWalk_=false
         * @reactive
         */
        openingWalk_: false,
        /**
         * Optional overrides merged into the central canvas stage container.
         * @member {Object} stageConfig_
         * @reactive
         */
        stageConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                cls: ['neo-julia-atlas-stage']
            }
        },
        /**
         * Reactive view telemetry bound to header badges, note line, and controls.
         * @member {Object} stateProvider
         * @reactive
         */
        stateProvider: {
            module: StateProvider,
            data  : {
                activeLandmark: DEFAULT_LANDMARK.id,
                cLabel        : ComplexDynamics.formatComplex({im: DEFAULT_LANDMARK.ci, prefix: 'c', re: DEFAULT_LANDMARK.cr}),
                canDetach     : false,
                classification: DEFAULT_CLASSIFICATION.summary,
                connected     : DEFAULT_CLASSIFICATION.connected,
                detached      : false,
                hoverScrub    : false,
                landmarkNote  : DEFAULT_LANDMARK.note,
                launchHint    : '',
                maxIter       : 180,
                palette       : 'campanile',
                probeLabel    : 'z₀ = 0.28 + 0.32i · bounded',
                showDistance  : true,
                showOrbits    : true,
                walking       : false,
                zoomLabel     : 'M 1.0× · J 1.0×'
            }
        }
    }
}

export default Neo.setupClass(Viewport);
