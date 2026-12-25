import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import BaseViewport              from '../../../src/container/Viewport.mjs';
import Button                    from '../../../src/button/Base.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import Segmented                 from '../../../src/button/Segmented.mjs';
import SkyCanvas                 from './SkyCanvas.mjs';
import Slider                    from '../../../src/component/Slider.mjs';
import StarNames                 from './StarNames.mjs';
import ThemeSwitcher             from '../../../src/button/ThemeSwitcher.mjs';
import ViewportController        from './ViewportController.mjs';
import ViewportStateProvider     from './ViewportStateProvider.mjs';

/**
 * @summary From Vega to Vega: the sky turns around one point, that point moves, and so the north star changes.
 *
 * One lap of the pole, from the time Vega was north to the time she will be again. The canvas worker draws the stars as trails
 * around the pole of the chosen year. The page says who is north then, or that nobody is.
 *
 * What moves is one number, `year`, in the state provider. The canvas, the slider, the names on the ring and the running clock
 * write it, and all the rest is bound to it.
 * @class Neo.examples.worker.northStar.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.northStar.Viewport'
         * @protected
         */
        className: 'Neo.examples.worker.northStar.Viewport',
        /**
         * Optional overrides for what stands in the middle of the ring.
         * @member {Object} captionConfig_
         * @reactive
         */
        captionConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {cls: ['north-star-caption']}
        },
        /**
         * @member {String[]} cls=['north-star']
         * @reactive
         */
        cls: ['north-star'],
        /**
         * @member {Neo.controller.Component} controller=ViewportController
         * @reactive
         */
        controller: ViewportController,
        /**
         * Optional overrides for the controls under the ring.
         * @member {Object} controlsConfig_
         * @reactive
         */
        controlsConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {cls: ['north-star-controls']}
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
                sky: {
                    module     : SkyCanvas,
                    [mergeFrom]: 'skyConfig',
                    listeners  : {grab: 'onGrab'},
                    reference  : 'sky',
                    weight     : 10,

                    bind: {
                        ages    : 'ages',
                        exposure: ({exposure}) => Number(exposure),
                        frame   : {key: 'frame', twoWay: true},
                        from    : 'from',
                        store   : 'stores.stars',
                        to      : 'to',
                        year    : {key: 'year', twoWay: true}
                    }
                },
                header: {
                    module: Container,
                    cls   : ['north-star-header'],
                    layout: 'base',
                    tag   : 'header',
                    weight: 20,

                    items: [{
                        module: Component,
                        tag   : 'h1',
                        text  : 'From Vega to Vega'
                    }, {
                        module: Component,
                        tag   : 'p',
                        text  : 'The sky turns around its pole, and the pole walks. Take hold of it.'
                    }, {
                        module     : ThemeSwitcher,
                        showText   : false,
                        themeLabels: {
                            'neo-theme-vega-dark' : 'Night',
                            'neo-theme-vega-light': 'Day'
                        }
                    }]
                },
                ring: {
                    module: Container,
                    bind  : {style: ({frame: {scale, x, y}}) => ({'--middle-x': `${x}px`, '--middle-y': `${y}px`, '--unit': `${scale}px`})},
                    cls   : ['north-star-ring'],
                    layout: 'base',
                    weight: 30,

                    items: [{
                        module     : Container,
                        [mergeFrom]: 'captionConfig',
                        layout     : 'base',

                        items: [{
                            module: Component,
                            bind  : {text: 'yearText'},
                            cls   : ['north-star-year'],
                            tag   : 'p'
                        }, {
                            module: Component,
                            bind  : {text: 'northText'},
                            cls   : ['north-star-north'],
                            tag   : 'p'
                        }, {
                            module: Component,
                            bind  : {text: 'distanceText'},
                            cls   : ['north-star-distance'],
                            tag   : 'p'
                        }]
                    }, {
                        module   : StarNames,
                        bind     : {ages: 'ages'},
                        reference: 'names'
                    }]
                },
                controls: {
                    module     : Container,
                    [mergeFrom]: 'controlsConfig',
                    layout     : 'base',
                    tag        : 'footer',
                    weight     : 40,

                    items: [{
                        module: Component,
                        bind  : {text: 'noteText'},
                        cls   : ['north-star-note'],
                        tag   : 'p'
                    }, {
                        module   : Slider,
                        ariaLabel: 'Year',
                        largeStep: 1000,
                        listeners: {dragStart: 'onGrab'},
                        reference: 'years',
                        showFill : false,
                        snapMode : 'continuous',
                        step     : 50,

                        bind: {
                            marks   : 'ages',
                            maxValue: 'to',
                            minValue: 'from',
                            value   : {key: 'year', twoWay: true}
                        },

                        valueTextFormatter: ({component, value}) => component.getStateProvider().describe(value)
                    }, {
                        module: Container,
                        cls   : ['north-star-actions'],
                        layout: 'base',

                        items: [{
                            module : Button,
                            handler: 'onPlayClick',

                            bind: {
                                iconCls: ({playing}) => playing ? 'fa fa-pause' : 'fa fa-play',
                                text   : ({playing}) => playing ? 'Hold the pole' : 'Let the pole walk'
                            }
                        }, {
                            module : Button,
                            handler: 'onTodayClick',
                            text   : 'Today',
                            ui     : 'ghost'
                        }, {
                            module   : Segmented,
                            ariaLabel: 'How long the shutter is open',
                            bind     : {value: 'exposure'},
                            choices  : [
                                {text: 'A moment',   value: '0'},
                                {text: 'Four hours', value: '4'},
                                {text: 'One night',  value: '10'}
                            ],
                            listeners: {change: 'onExposureChange'}
                        }]
                    }]
                }
            }
        },
        /**
         * @member {String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * Optional overrides for the canvas.
         * @member {Object|null} skyConfig_=null
         * @reactive
         */
        skyConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * @member {Neo.state.Provider} stateProvider=ViewportStateProvider
         * @reactive
         */
        stateProvider: ViewportStateProvider
    }
}

export default Neo.setupClass(Viewport);
