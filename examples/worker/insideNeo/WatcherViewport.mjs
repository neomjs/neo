import BaseViewport    from '../../../src/container/Viewport.mjs';
import Button          from '../../../src/button/Base.mjs';
import Component       from '../../../src/component/Base.mjs';
import Container       from '../../../src/container/Base.mjs';
import State           from './WatcherState.mjs';
import ThemeSwitcher   from '../../../src/button/ThemeSwitcher.mjs';
import WatcherController from './WatcherController.mjs';
import WatcherCanvas   from './WatcherCanvas.mjs';
import WatcherGrid     from './WatcherGrid.mjs';
import WorkerRail      from './WorkerRail.mjs';

/**
 * @summary The watcher window: the picture, the list beside it, the worker places and the counters.
 *
 * It joins the watched app's shared workers, reads the same component manager memory, and never shows itself: the
 * page lines say how many watcher components are left out.
 *
 * @class Neo.examples.worker.insideNeo.WatcherViewport
 * @extends Neo.container.Viewport
 */
class WatcherViewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.insideNeo.WatcherViewport'
         * @protected
         */
        className: 'Neo.examples.worker.insideNeo.WatcherViewport',
        /**
         * @member {String[]} cls=['inside-neo']
         * @reactive
         */
        cls: ['inside-neo'],
        /**
         * @member {Neo.controller.Component} controller=WatcherController
         * @reactive
         */
        controller: WatcherController,
        /**
         * @member {Object[]} items
         * @reactive
         */
        items: [{
            module: Container,
            cls   : ['inside-neo-header'],
            flex  : 'none',
            layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
            items : [{
                module: Component,
                cls   : ['inside-neo-title'],
                vdom  : {tag: 'header', cn: [
                    {tag: 'h1', text: 'Inside Neo'},
                    {tag: 'p',   text: 'The running app from the inside: every light is a component, every bough a window, every place a worker.'}
                ]}
            }, '->', {
                module   : Component,
                bind     : {text: ({componentCount, excludedCount, windowCount}) => `${componentCount} lights · ${windowCount} window${windowCount === 1 ? '' : 's'} · ${excludedCount} watcher component${excludedCount === 1 ? '' : 's'} excluded`},
                cls      : ['inside-neo-counts'],
                reference: 'counts'
            }, {
                module   : Component,
                bind     : {text: ({domUpdates, messageCount}) => `${messageCount} message${messageCount === 1 ? '' : 's'} · ${domUpdates} DOM change${domUpdates === 1 ? '' : 's'}`},
                cls      : ['inside-neo-counters'],
                reference: 'counters'
            }, {
                module  : ThemeSwitcher,
                showText: false
            }]
        }, {
            module: Container,
            cls   : ['inside-neo-body'],
            flex  : 1,
            layout: {ntype: 'hbox', align: 'stretch'},
            items : [{
                module   : WatcherCanvas,
                bind     : {linksStore: 'stores.links', store: 'stores.components'},
                cls      : ['inside-neo-canvas'],
                flex     : 1,
                reference: 'canvas'
            }, {
                module: Container,
                cls   : ['inside-neo-aside'],
                flex  : 'none',
                width : 300,
                layout: {ntype: 'vbox', align: 'stretch'},
                items : [{
                    module   : Component,
                    cls      : ['inside-neo-selected'],
                    reference: 'selected',
                    bind     : {text: ({selected}) => selected?.id
                        ? `${selected.className} · window ${selected.windowId}`
                        : 'Hover a light to mark its component in the app; click to name its class.'},
                    flex     : 'none'
                }, {
                    module   : Button,
                    bind     : {
                        disabled: ({selected}) => !selected?.className,
                        url     : ({selected}) => selected?.className
                            ? `../../../docs/index.html#/reference/${encodeURIComponent(selected.className)}`
                            : null
                    },
                    cls      : ['inside-neo-docs-link'],
                    flex     : 'none',
                    reference: 'docs-link',
                    text     : 'Open class docs',
                    urlTarget: '_blank'
                }, {
                    module: WatcherGrid,
                    bind  : {store: 'stores.components'},
                    cls   : ['inside-neo-grid'],
                    flex  : 1
                }, {
                    module: WorkerRail,
                    flex  : 'none'
                }]
            }]
        }],
        /**
         * @member {Object} layout={ntype:'vbox', align:'stretch'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * @member {Object} stateProvider
         */
        stateProvider: {parent: State}
    }
}

export default Neo.setupClass(WatcherViewport);
