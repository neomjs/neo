import BaseViewport               from '../../../src/container/Viewport.mjs';
import Button                     from '../../../src/button/Base.mjs';
import Calendar                   from '../../../src/calendar/view/MainContainer.mjs';
import Component                  from '../../../src/component/Base.mjs';
import MarkOverlay                from './MarkOverlay.mjs';
import State                      from './WatcherState.mjs';
import ThemeSwitcher              from '../../../src/button/ThemeSwitcher.mjs';
import Toolbar                    from '../../../src/toolbar/Base.mjs';
import WatchedViewportController  from './WatchedViewportController.mjs';
import {calendars, createEvents}  from '../../calendar/basic/teamWeek.mjs';

/**
 * @summary The watched app's viewport: the real Calendar running in the shared workers the watcher joins, an
 * outline around the component the watcher marks, and the buttons to open the watcher and another window.
 *
 * The Calendar itself is unchanged; the only additions are the toolbar buttons, the shared root provider so the
 * watcher's mark reaches every window, and the outline overlay bound to it.
 *
 * @class Neo.examples.worker.insideNeo.WatchedViewport
 * @extends Neo.container.Viewport
 */
class WatchedViewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.insideNeo.WatchedViewport'
         * @protected
         */
        className: 'Neo.examples.worker.insideNeo.WatchedViewport',
        /**
         * @member {String[]} cls=['inside-neo-watched']
         * @reactive
         */
        cls: ['inside-neo-watched'],
        /**
         * @member {Neo.controller.Component} controller=WatchedViewportController
         * @reactive
         */
        controller: WatchedViewportController,
        /**
         * @member {Object[]} items
         * @reactive
         */
        items: [{
            module: Toolbar,
            cls   : ['inside-neo-watched-toolbar'],
            flex  : 'none',
            items : [{
                module: Component,
                cls   : ['inside-neo-watched-brand'],
                html  : '<i class="fa fa-calendar"></i>neo.mjs Calendar'
            }, {
                module: Component,
                cls   : ['inside-neo-watched-hint'],
                text  : 'The watched app. Double-click an event to open its editor; Open another window adds a second window to the watcher.'
            }, '->', {
                module  : ThemeSwitcher,
                showText: false
            }, {
                module   : Button,
                handler  : 'onOpenWatcherClick',
                iconCls  : 'fa fa-eye',
                reference: 'open-watcher',
                text     : 'Watch from the inside'
            }, {
                module   : Button,
                handler  : 'onOpenDialogClick',
                iconCls  : 'fa fa-window-maximize',
                reference: 'open-dialog',
                text     : 'Open a dialog'
            }, {
                module   : Button,
                handler  : 'onOpenAnotherWindowClick',
                iconCls  : 'fa fa-window-restore',
                reference: 'open-another-window',
                text     : 'Open another window'
            }]
        }, {
            module   : Calendar,
            flex     : 1,
            reference: 'calendar',

            calendarStoreConfig: {data: calendars},
            eventStoreConfig   : {data: createEvents()},
            modelData          : {endTime: '19:00', startTime: '08:00'}
        }, {
            module: MarkOverlay,
            bind  : {marked: 'marked'}
        }],
        /**
         * @member {Object} layout={ntype:'vbox', align:'stretch'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * The shared root provider, so the watcher's mark reaches every watched window.
         * @member {Object} stateProvider
         */
        stateProvider: {parent: State},
        /**
         * @member {String} theme='neo-theme-neo-light'
         */
        theme: 'neo-theme-neo-light'
    }
}

export default Neo.setupClass(WatchedViewport);
