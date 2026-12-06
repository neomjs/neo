import BaseViewport                    from '../../../src/container/Viewport.mjs';
import Button                          from '../../../src/button/Base.mjs';
import Component                       from '../../../src/component/Base.mjs';
import Container                       from '../../../src/container/Base.mjs';
import KeptList                        from './KeptList.mjs';
import Pane                            from './Pane.mjs';
import RecordPane                      from './RecordPane.mjs';
import StateProvider                   from '../../../src/state/Provider.mjs';
import ThemeSwitcher                   from '../../../src/button/ThemeSwitcher.mjs';
import ThreadGrid                      from './ThreadGrid.mjs';
import ThreadStore                     from './ThreadStore.mjs';
import ViewportController              from './ViewportController.mjs';
import WatchTimeline                   from './WatchTimeline.mjs';
import {now, position, relief, vessel} from './logbook.mjs';

/**
 * @summary Middle Watch: a ship's night watch, 00:00 to 04:00, and its handover.
 *
 * The desk shows one record four ways: the open threads as an editable tree grid, the selected thread as a form
 * with its readings and log, the watch's four hours as a timeline, and what was tied as a quiet list. The night
 * scheme is the watch being stood; the day scheme is the relieving officer reading the same record as paper. With
 * `running`, the ship's clock stands the last 48 minutes by itself: checks fall due, readings are written, a limit
 * trips, and at 04:00 the day rises over the desk. One primary action, "Hand over the watch", does the same at once:
 * it keeps what is open and turns night into day.
 *
 * @class Neo.examples.theme.middleWatch.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.middleWatch.Viewport'
         * @protected
         */
        className: 'Neo.examples.theme.middleWatch.Viewport',
        /**
         * @member {String[]} cls=['middle-watch']
         */
        cls: ['middle-watch'],
        /**
         * @member {Neo.controller.Component} controller=ViewportController
         */
        controller: ViewportController,
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Container,
            cls   : ['mw-header'],
            layout: 'base',
            tag   : 'header',

            itemDefaults: {
                module: Component
            },

            items: [{
                cls: ['mw-mark']
            }, {
                cls : ['mw-title'],
                tag : 'h1',
                text: 'Middle Watch'
            }, {
                bind: {text: data => `${vessel} · 00:00 to ${relief} · ${data.day ? 'handover to the morning watch' : position}`},
                cls : ['mw-caps', 'mw-where']
            }, {
                bind: {text: 'clock'},
                cls : ['mw-clock']
            }, {
                bind: {text: data => data.day ? 'read before you take her' :
                    `relief at ${relief}, in ${(WatchTimeline.at(relief) - WatchTimeline.at(data.clock)) / 60000} min`},
                cls : ['mw-relief']
            }, {
                module: Button,
                bind  : {
                    hidden : data => data.day,
                    iconCls: data => data.running ? 'fa fa-pause' : 'fa fa-play',
                    text   : data => data.running ? 'Hold' : 'Run'
                },
                cls    : ['mw-run'],
                handler: 'onRunToggle',
                ui     : 'ghost'
            }, {
                module : Button,
                bind   : {hidden: data => !data.lampSibling, pressed: 'lampOn'},
                cls    : ['mw-lamp-switch'],
                handler: 'onLampToggle',
                text   : 'Lamp',
                ui     : 'ghost'
            }, {
                module  : ThemeSwitcher,
                showText: false
            }, {
                module : Button,
                bind   : {text: data => data.day ? 'Accept the handover' : 'Hand over the watch'},
                cls    : ['mw-handover'],
                handler: 'onHandoverClick',
                ui     : 'primary'
            }]
        }, {
            module: Container,
            cls   : ['mw-desk'],
            layout: 'base',
            tag   : 'main',

            items: [{
                module   : Pane,
                bind     : {lamp: 'lamp', lit: data => data.lit === 'threads'},
                listeners: {paneEnter: 'onPaneEnter'},
                reference: 'threads',

                items: [{
                    module: Container,
                    cls   : ['mw-head'],
                    layout: 'base',

                    items: [{
                        module: Component,
                        tag   : 'h2',
                        text  : 'Open threads'
                    }, {
                        module: Component,
                        bind  : {text: 'counts'},
                        cls   : ['mw-count']
                    }]
                }, {
                    module   : ThreadGrid,
                    bind     : {store: 'stores.threads'},
                    reference: 'thread-grid'
                }]
            }, {
                module   : RecordPane,
                bind     : {lamp: 'lamp', lit: data => data.lit === 'record'},
                listeners: {paneEnter: 'onPaneEnter'},
                reference: 'record'
            }, {
                module: Container,
                cls   : ['mw-side'],
                layout: 'base',

                items: [{
                    module   : Pane,
                    bind     : {lamp: 'lamp', lit: data => data.lit === 'watch'},
                    listeners: {paneEnter: 'onPaneEnter'},
                    reference: 'watch',

                    items: [{
                        module: Container,
                        cls   : ['mw-head'],
                        layout: 'base',

                        items: [{
                            module: Component,
                            tag   : 'h2',
                            text  : 'The watch'
                        }, {
                            module: Component,
                            bind  : {text: 'watchNote'},
                            cls   : ['mw-count']
                        }]
                    }, {
                        module   : WatchTimeline,
                        listeners: {barPick: 'onBarPick'},
                        reference: 'timeline'
                    }]
                }, {
                    module   : Pane,
                    bind     : {lamp: 'lamp', lit: data => data.lit === 'kept'},
                    listeners: {paneEnter: 'onPaneEnter'},
                    reference: 'kept',

                    items: [{
                        module: Container,
                        cls   : ['mw-head'],
                        layout: 'base',

                        items: [{
                            module: Component,
                            tag   : 'h2',
                            text  : 'Kept tonight'
                        }, {
                            module: Component,
                            bind  : {text: 'keptCount'},
                            cls   : ['mw-count']
                        }]
                    }, {
                        module: KeptList,
                        bind  : {store: 'stores.kept'}
                    }, {
                        module: Component,
                        cls   : ['mw-kept-foot'],
                        text  : 'Kept things stay here until the relief has read them.'
                    }]
                }]
            }]
        }],
        /**
         * @member {String} layout='base'
         */
        layout: 'base',
        /**
         * How long one minute on the ship's clock takes, in milliseconds. The watch's last 48 minutes take a minute.
         * @member {Number} minuteMs=1250
         */
        minuteMs: 1250,
        /**
         * How long a new watch stands still at 03:12 before its first minute, in milliseconds. The visitor reads the
         * desk before it moves, and the frame a visitor lands on, which a cover photographs, is the still.
         * @member {Number} restMs=4000
         */
        restMs: 4000,
        /**
         * True lets the ship's clock run from 03:12 to the relief once the watch opens, and again with each new
         * watch. The desk stays the still at 03:12 without it.
         * @member {Boolean} running=false
         */
        running: false,
        /**
         * @member {Object} stateProvider
         */
        stateProvider: {
            module: StateProvider,

            data: {
                breached   : false,
                canCarry   : false,
                canTie     : false,
                clock      : now,
                counts     : '',
                day        : false,
                hasReadings: false,
                heading    : '',
                hint       : '',
                keptCount  : '',
                kicker     : '',
                lampOn     : true,
                lampSibling: null,
                lastReading: '',
                limit      : null,
                limitText  : '',
                lit        : 'record',
                opened     : '',
                readingAt  : [],
                readings   : [],
                running    : false,
                trendLabel : '',
                unit       : '',
                watchNote  : ''
            },

            formulas: {
                // The lamp the panes take: the sibling the theme offers, while the lamp is on
                lamp: data => data.lampOn && data.lampSibling || null
            },

            stores: {
                kept: {
                    model: {
                        fields: [{
                            name: 'id',
                            type: 'String'
                        }, {
                            name: 'keptAs',
                            type: 'String'
                        }, {
                            name: 'tiedAt',
                            type: 'String'
                        }]
                    }
                },
                log: {
                    model: {
                        fields: [{
                            name: 'breached',
                            type: 'Boolean'
                        }, {
                            name: 'id',
                            type: 'String'
                        }, {
                            name: 'next',
                            type: 'Boolean'
                        }, {
                            name: 'text',
                            type: 'String'
                        }, {
                            name: 'time',
                            type: 'String'
                        }, {
                            name: 'value',
                            type: 'String'
                        }]
                    }
                },
                threads: ThreadStore
            }
        }
    }

    /**
     * Triggered after the theme config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetTheme(value, oldValue) {
        super.afterSetTheme(value, oldValue);

        if (value && oldValue !== undefined) {
            this.controller.onThemeChange(value, oldValue)
        }
    }

    /**
     * @summary Opens the watch once the desk and its stores exist.
     */
    onConstructed() {
        super.onConstructed();
        this.controller.openWatch()
    }
}

export default Neo.setupClass(Viewport);
