import {isDescriptor}             from '../../../src/core/ConfigSymbols.mjs';
import AgentWall                  from './AgentWall.mjs';
import Button                     from '../../../src/button/Base.mjs';
import Component                  from '../../../src/component/Base.mjs';
import Container                  from '../../../src/container/Base.mjs';
import MainContainerController    from './MainContainerController.mjs';
import MainContainerStateProvider from './MainContainerStateProvider.mjs';
import SliderField                from '../../../src/form/field/Slider.mjs';
import Stat                       from './Stat.mjs';
import ThemeSwitcher              from '../../../src/button/ThemeSwitcher.mjs';
import ThreadList                 from '../../../src/chat/ThreadList.mjs';
import Viewport                   from '../../../src/container/Viewport.mjs';

/**
 * @summary Fifty agents write at once: a list of all, a wall with the end of each answer, one conversation in full, and
 * a meter which measures this page while it runs.
 *
 * The place of each part comes from the CSS, because a phone shows the list and one conversation instead of a wall.
 *
 * @class Neo.examples.chat.fiftyAgents.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.chat.fiftyAgents.MainContainer'
         * @protected
         */
        className: 'Neo.examples.chat.fiftyAgents.MainContainer',
        /**
         * @member {String[]} cls=['fifty-agents']
         * @reactive
         */
        cls: ['fifty-agents'],
        /**
         * @member {Neo.controller.Component} controller=MainContainerController
         */
        controller: MainContainerController,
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
                    module: Container,
                    cls   : ['fifty-agents-header'],
                    layout: 'base',
                    tag   : 'header',
                    items : {
                        intro: {
                            module: Container,
                            cls   : ['fifty-agents-intro'],
                            layout: 'base',
                            items : {
                                title: {
                                    module: Component,
                                    bind  : {text: ({count}) => count === 1 ? 'One agent' : `${count} agents at once`},
                                    tag   : 'h1'
                                },
                                note: {
                                    module: Component,
                                    tag   : 'p',
                                    text  : 'The night shift of a small lamp shop. The answers are recorded, no model is connected. ' +
                                            'What’s real: every word is streamed, drawn and measured in your browser.'
                                }
                            }
                        },
                        count: {
                            module    : SliderField,
                            bind      : {labelText: ({count}) => `Agents: ${count}`},
                            cls       : ['fifty-agents-count'],
                            labelWidth: 76,
                            listeners : {change: 'onCountChange'},
                            maxValue  : 200,
                            minValue  : 1,
                            value     : 50
                        },
                        pause: {
                            module: Button,
                            bind  : {
                                iconCls: ({paused}) => paused ? 'fa fa-play' : 'fa fa-pause',
                                text   : ({paused}) => paused ? 'Go on' : 'Pause'
                            },
                            cls    : ['fifty-agents-pause'],
                            handler: 'onPauseClick',
                            ui     : 'secondary'
                        },
                        theme: {
                            module: ThemeSwitcher
                        }
                    }
                },
                meter: {
                    module: Container,
                    cls   : ['fifty-agents-meter'],
                    layout: 'base',
                    items : {
                        stats: {
                            module      : Container,
                            cls         : ['fifty-agents-stats'],
                            itemDefaults: {module: Stat},
                            layout      : 'base',
                            tag         : 'dl',
                            items       : {
                                running       : {bind: {value: ({running})        => running},        label: 'Running'},
                                waiting       : {bind: {value: ({waiting})        => waiting},        label: 'Waiting for you'},
                                idle          : {bind: {value: ({idle})           => idle},           label: 'Idle'},
                                wordsPerSecond: {bind: {value: ({wordsPerSecond}) => wordsPerSecond}, label: 'Words per second'},
                                slowestFrame  : {bind: {value: ({slowestFrame})   => slowestFrame},   label: 'Slowest frame'},
                                longTasks     : {bind: {value: ({longTasks})      => longTasks},      label: 'Long tasks'},
                                measuredFor   : {bind: {value: ({measuredFor})    => measuredFor},    label: 'Measured for'}
                            }
                        },
                        reset: {
                            module : Button,
                            handler: 'onMeterResetClick',
                            size   : 'small',
                            text   : 'Measure again',
                            ui     : 'secondary'
                        }
                    }
                },
                body: {
                    module: Container,
                    cls   : ['fifty-agents-body'],
                    layout: 'base',
                    tag   : 'main',
                    items : {
                        list: {
                            module   : ThreadList,
                            actions  : false,
                            bind     : {store: 'stores.threads'},
                            listeners: {itemClick: 'onAgentClick'},
                            reference: 'list'
                        },
                        wall: {
                            module   : AgentWall,
                            bind     : {store: 'stores.agents'},
                            listeners: {answer: 'onWallAnswer', itemClick: 'onAgentClick'},
                            reference: 'wall'
                        },
                        conversations: {
                            module   : Container,
                            cls      : ['fifty-agents-conversations'],
                            layout   : 'base',
                            reference: 'conversations'
                        }
                    }
                }
            }
        },
        /**
         * @member {String} layout='base'
         */
        layout: 'base',
        /**
         * @member {Neo.state.Provider} stateProvider=MainContainerStateProvider
         */
        stateProvider: MainContainerStateProvider
    }
}

export default Neo.setupClass(MainContainer);
