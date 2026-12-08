import Button                  from '../../../src/button/Base.mjs';
import Component               from '../../../src/component/Base.mjs';
import Container               from '../../../src/container/Base.mjs';
import Label                   from '../../../src/component/Label.mjs';
import MainContainerController from './MainContainerController.mjs';
import ThemeSwitcher           from '../../../src/button/ThemeSwitcher.mjs';
import Viewport                from '../../../src/container/Viewport.mjs';

/**
 * @summary Demonstrates ResizeObserver delivery in a hidden browser tab driven by HiddenTick.
 *
 * Mounts an observed resize target alongside a delivery history log so visitors can trigger armed
 * hidden-tab resizes and immediate visible resizes.
 *
 * @class Neo.examples.worker.hiddenResize.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.hiddenResize.MainContainer'
         * @protected
         */
        className: 'Neo.examples.worker.hiddenResize.MainContainer',
        /**
         * @member {String[]} cls=['neo-hidden-resize-example']
         * @reactive
         */
        cls: ['neo-hidden-resize-example'],
        /**
         * @member {Neo.controller.Component} controller=MainContainerController
         * @reactive
         */
        controller: MainContainerController,
        /**
         * @member {Object[]} items
         * @reactive
         */
        items: [{
            module: Container,
            cls   : ['neo-hidden-resize-header'],
            flex  : 'none',
            layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
            items : [{
                module: Component,
                flex  : 1,
                tag   : 'h1',
                text  : 'Resize while a tab is hidden'
            }, {
                module: ThemeSwitcher
            }]
        }, {
            module: Component,
            flex  : 'none',
            tag   : 'p',
            text  : '1. Click "Arm resize (3s)" and immediately switch to another browser tab. 2. Wait 4 seconds, then switch back. 3. Check whether ResizeObserver delivered the size change while the tab was hidden or only after you returned.'
        }, {
            module: Container,
            cls   : ['neo-hidden-resize-controls'],
            flex  : 'none',
            layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
            items : [{
                module   : Button,
                handler  : 'onArmResizeClick',
                reference: 'arm-resize',
                text     : 'Arm resize (3s)',
                ui       : 'primary'
            }, {
                module   : Button,
                handler  : 'onVisibleResizeClick',
                reference: 'visible-resize',
                text     : 'Resize now (visible)'
            }, {
                module   : Button,
                handler  : 'onResetClick',
                reference: 'reset',
                text     : 'Reset'
            }]
        }, {
            module: Container,
            cls   : ['neo-hidden-resize-card'],
            flex  : 'none',
            layout: {ntype: 'vbox', align: 'stretch'},
            items : [{
                module   : Label,
                cls      : ['neo-hidden-resize-status'],
                reference: 'status',
                role     : 'status',
                text     : 'Ready. Arm a resize and switch tabs, or run a visible resize control.'
            }, {
                module   : Label,
                cls      : ['neo-hidden-resize-readout'],
                reference: 'visibility-readout',
                text     : 'Window visibility: visible'
            }, {
                module   : Label,
                cls      : ['neo-hidden-resize-readout'],
                reference: 'observed-size',
                text     : 'Observed size: awaiting initial measurement…'
            }, {
                module   : Label,
                cls      : ['neo-hidden-resize-readout'],
                reference: 'delivery-summary',
                text     : 'Last delivery: none yet'
            }]
        }, {
            module: Container,
            cls   : ['neo-hidden-resize-grid'],
            flex  : 1,
            layout: null,
            items : [{
                module: Container,
                cls   : ['neo-hidden-resize-card'],
                layout: {ntype: 'vbox', align: 'start'},
                items : [{
                    module: Component,
                    tag   : 'h2',
                    text  : 'Observed target'
                }, {
                    module      : Component,
                    cls         : ['neo-hidden-resize-target'],
                    domListeners: [{resize: 'onTargetResize'}],
                    reference   : 'resize-target',
                    style       : {height: '120px', width: '240px'},
                    text        : '240 × 120 px'
                }]
            }, {
                module: Container,
                cls   : ['neo-hidden-resize-card'],
                layout: {ntype: 'vbox', align: 'stretch'},
                items : [{
                    module: Component,
                    tag   : 'h2',
                    text  : 'Observation history'
                }, {
                    module   : Component,
                    cls      : ['neo-hidden-resize-readout'],
                    reference: 'history-empty',
                    tag      : 'p',
                    text     : 'No resize observations recorded since last reset.'
                }, {
                    module   : Component,
                    cls      : ['neo-hidden-resize-history'],
                    reference: 'history-list',
                    vdom     : {tag: 'ul', cn: []}
                }]
            }]
        }],
        /**
         * @member {Object} layout
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * @member {Object} listeners
         */
        listeners: {mounted: 'onMounted'}
    }
}

export default Neo.setupClass(MainContainer);
