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
 * scheme is the watch being stood; the day scheme is the relieving officer reading the same record as paper. One
 * primary action, "Hand over the watch", keeps what is open and turns night into day.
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
                bind: {text: data => data.day ? 'Morning Watch' : 'Middle Watch'},
                cls : ['mw-title'],
                tag : 'h1'
            }, {
                bind: {text: data => data.day
                    ? `${vessel} · ${relief} to 08:00 · handover of the middle watch`
                    : `${vessel} · 00:00 to ${relief} · ${position}`},
                cls : ['mw-caps', 'mw-where']
            }, {
                bind: {text: data => data.day ? relief : now},
                cls : ['mw-clock']
            }, {
                bind: {text: data => data.day ? 'read before you take her' : `relief at ${relief}, in 48 min`},
                cls : ['mw-relief']
            }, {
                module  : ThemeSwitcher,
                showText: false
            }, {
                module : Button,
                bind   : {text: data => data.day ? 'Accept the watch' : 'Hand over the watch'},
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
                bind     : {lit: data => data.lit === 'threads'},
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
                bind     : {lit: data => data.lit === 'record'},
                listeners: {paneEnter: 'onPaneEnter'},
                reference: 'record'
            }, {
                module: Container,
                cls   : ['mw-side'],
                layout: 'base',

                items: [{
                    module   : Pane,
                    bind     : {lit: data => data.lit === 'watch'},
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
                    bind     : {lit: data => data.lit === 'kept'},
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
         * @member {Object} stateProvider
         */
        stateProvider: {
            module: StateProvider,

            data: {
                breached   : false,
                canCarry   : false,
                canTie     : false,
                counts     : '',
                day        : false,
                hasReadings: false,
                heading    : '',
                hint       : '',
                keptCount  : '',
                kicker     : '',
                lastReading: '',
                limit      : null,
                limitText  : '',
                lit        : 'record',
                opened     : '',
                readingAt  : [],
                readings   : [],
                trendLabel : '',
                unit       : '',
                watchNote  : ''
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
