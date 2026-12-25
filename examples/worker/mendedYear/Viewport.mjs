import {isDescriptor, mergeFrom} from '../../../src/core/ConfigSymbols.mjs';
import BaseViewport              from '../../../src/container/Viewport.mjs';
import BowlCanvas                from './BowlCanvas.mjs';
import BugCard                   from './BugCard.mjs';
import Button                    from '../../../src/button/Base.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import SearchField               from '../../../src/form/field/Search.mjs';
import Slider                    from '../../../src/component/Slider.mjs';
import ThemeSwitcher             from '../../../src/button/ThemeSwitcher.mjs';
import ViewportController        from './ViewportController.mjs';
import ViewportStateProvider     from './ViewportStateProvider.mjs';

/**
 * @summary The Mended Year: one bowl, and in it a crack for every bug, filled with gold once it was fixed.
 *
 * The bowl stands on a wheel, and one turn of the wheel is the year. The canvas worker breaks it with the bugs of the year and mends
 * it with their fixes. The page says how many there are on the day that is shown, and what the crack under the pointer is about.
 *
 * What moves is one number, `date`, in the state provider, and all the rest is bound to it.
 * @class Neo.examples.worker.mendedYear.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.mendedYear.Viewport'
         * @protected
         */
        className: 'Neo.examples.worker.mendedYear.Viewport',
        /**
         * Optional overrides for the bowl.
         * @member {Object|null} bowlConfig_=null
         * @reactive
         */
        bowlConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * @member {String[]} cls=['mended-year']
         * @reactive
         */
        cls: ['mended-year'],
        /**
         * @member {Neo.controller.Component} controller=ViewportController
         * @reactive
         */
        controller: ViewportController,
        /**
         * Optional overrides for the controls under the bowl.
         * @member {Object} controlsConfig_
         * @reactive
         */
        controlsConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {cls: ['mended-year-controls']}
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
                bowl: {
                    module     : BowlCanvas,
                    [mergeFrom]: 'bowlConfig',
                    listeners  : {grab: 'onGrab', stand: 'onStand', unsupported: 'onUnsupported'},
                    reference  : 'bowl',
                    weight     : 10,

                    bind: {
                        chosen : {key: 'chosen', twoWay: true},
                        cuts   : 'cuts',
                        date   : 'date',
                        days   : 'days',
                        found  : 'found',
                        hidden : ({hasBowl}) => !hasBowl,
                        pointed: {key: 'pointed', twoWay: true},
                        running: 'playing',
                        year   : 'year'
                    }
                },
                story: {
                    module     : Container,
                    [mergeFrom]: 'storyConfig',
                    bind       : {hidden: ({total}) => !total},
                    layout     : 'base',
                    tag        : 'header',
                    weight     : 20,

                    items: [{
                        module: Component,
                        tag   : 'h1',
                        text  : 'The Mended Year'
                    }, {
                        module: Component,
                        bind  : {
                            text: ({days, end, leftText, totalText, year}) =>
                                `${end < days ? `So far in ${year}, people and AI agents have` : `In ${year}, people and AI agents`} found ` +
                                `${totalText} bugs in Neo.mjs, the software that runs this page, and mended all but ${leftText}.`
                        },
                        tag   : 'p'
                    }, {
                        module: Component,
                        bind  : {hidden: ({hasBowl}) => !hasBowl},
                        tag   : 'p',
                        text  : 'Each one is a crack in this bowl, placed on the day it was found. Once around the bowl is one year.'
                    }, {
                        module: Component,
                        bind  : {hidden: ({hasBowl}) => !hasBowl},
                        cls   : ['mended-year-width-note'],
                        tag   : 'p',
                        text  : 'The wider a crack, the longer the bug was open.'
                    }, {
                        module: Component,
                        bind  : {hidden: ({hasBowl}) => !hasBowl},
                        cls   : ['mended-year-gold-note'],
                        tag   : 'p',
                        text  : 'Red is open, and gold is mended, as in kintsugi, the Japanese art of letting a repair show.'
                    }, {
                        module: Component,
                        bind  : {hidden: 'hasBowl'},
                        tag   : 'p',
                        text  : 'Here would be a bowl with a crack for each of them, but this browser has no WebGL 2 to draw it. The search still finds every bug.'
                    }, {
                        module: Container,
                        cls   : ['mended-year-count'],
                        layout: 'base',

                        items: [{
                            module: Component,
                            bind  : {text: ({dateText}) => `As of ${dateText}`},
                            cls   : ['mended-year-date']
                        }, {
                            module: Component,
                            bind  : {text: 'mendedText'},
                            cls   : ['mended-year-number']
                        }, {
                            module: Component,
                            cls   : ['mended-year-gold'],
                            tag   : 'span',
                            text  : 'mended'
                        }, {
                            module: Component,
                            bind  : {text: 'openText'},
                            cls   : ['mended-year-number']
                        }, {
                            module: Component,
                            cls   : ['mended-year-red'],
                            tag   : 'span',
                            text  : 'open'
                        }]
                    }, {
                        module: BugCard
                    }]
                },
                themes: {
                    module     : ThemeSwitcher,
                    cls        : ['mended-year-themes'],
                    showText   : false,
                    themeLabels: {
                        'neo-theme-vega-dark' : 'Night',
                        'neo-theme-vega-light': 'Day'
                    },
                    weight     : 25
                },
                controls: {
                    module     : Container,
                    [mergeFrom]: 'controlsConfig',
                    layout     : 'base',
                    tag        : 'footer',
                    weight     : 30,

                    items: [{
                        module : Button,
                        handler: 'onPlayClick',

                        bind: {
                            iconCls: ({playing}) => playing ? 'fa fa-pause' : 'fa fa-play',
                            text   : ({playing}) => playing ? 'Pause' : 'Play the year'
                        }
                    }, {
                        module   : Slider,
                        ariaLabel: 'Day of the year',
                        largeStep: 30,
                        snapMode : 'continuous',
                        step     : 1,

                        bind: {
                            marks   : 'months',
                            maxValue: 'end',
                            value   : {key: 'date', twoWay: true}
                        },

                        valueTextFormatter: ({component, value}) => component.getStateProvider().dayText(value)
                    }, {
                        module: Container,
                        cls   : ['mended-year-search'],
                        layout: 'base',

                        items: [{
                            module         : SearchField,
                            domListeners   : [{keydown: 'onWordKeyDown'}],
                            labelText      : 'Search the bugs',
                            listeners      : {change: 'onWordChange'},
                            placeholderText: 'Search the bugs'
                        }, {
                            module: Component,
                            bind  : {text: 'foundText'},
                            role  : 'status',
                            tag   : 'span'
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
         * @member {Neo.state.Provider} stateProvider=ViewportStateProvider
         * @reactive
         */
        stateProvider: ViewportStateProvider,
        /**
         * Optional overrides for the words beside the bowl.
         * @member {Object} storyConfig_
         * @reactive
         */
        storyConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {cls: ['mended-year-story']}
        }
    }
}

export default Neo.setupClass(Viewport);
