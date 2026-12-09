import BaseViewport       from '../../../src/container/Viewport.mjs';
import Button             from '../../../src/button/Base.mjs';
import Component          from '../../../src/component/Base.mjs';
import ComponentManager   from '../../../src/manager/Component.mjs';
import Container          from '../../../src/container/Base.mjs';
import Label              from '../../../src/component/Label.mjs';
import ThemeSwitcher      from '../../../src/button/ThemeSwitcher.mjs';
import ViewportController from './ViewportController.mjs';
import Workspace          from './Workspace.mjs';

/**
 * @summary Main viewport for The Glass House — live A2UI 1.0 and Neural Link multi-agent possession studio.
 *
 * Mounts the studio header bar and dockable `Workspace` in the primary window. Tear-out windows opened
 * with `?tearout=<itemId>` stay empty render targets receiving the live torn-out pane from the SharedWorker.
 *
 * @class Neo.examples.dashboard.glassHouse.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.dashboard.glassHouse.Viewport'
         * @protected
         */
        className: 'Neo.examples.dashboard.glassHouse.Viewport',
        /**
         * Shared dashboard palette consumed by the studio stylesheet in both light and dark themes.
         * @member {String[]} additionalThemeFiles=['Neo.examples.dashboard.Palette']
         */
        additionalThemeFiles: ['Neo.examples.dashboard.Palette'],
        /**
         * @member {String[]} cls=['neo-example-glasshouse']
         * @reactive
         */
        cls: ['neo-example-glasshouse'],
        /**
         * @member {Neo.controller.Component} controller=ViewportController
         * @reactive
         */
        controller: ViewportController,
        /**
         * @member {Object} layout={align:'stretch',ntype:'vbox'}
         * @reactive
         */
        layout: {align: 'stretch', ntype: 'vbox'}
    }

    /**
     * Marks `?tearout=` render-target viewports so secondary tear-outs still bind to the primary studio window.
     * @member {Boolean} isTearOutTarget=false
     * @protected
     */
    isTearOutTarget = false

    /**
     * @summary Propagates theme changes across all open tear-out windows of The Glass House.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetTheme(value, oldValue) {
        super.afterSetTheme(value, oldValue);

        let me = this;

        if (me.isConstructed && value) {
            ComponentManager.find({appName: me.appName, ntype: 'viewport'}).forEach(viewport => {
                if (viewport !== me && !viewport.isDestroyed && viewport.theme !== value) {
                    viewport.theme = value
                }
            })
        }
    }

    /**
     * @summary Detects `?tearout=` windows vs the primary studio window and boots the live studio.
     */
    async onConstructed() {
        super.onConstructed();

        let me      = this,
            sibling = ComponentManager.find({appName: me.appName, ntype: 'viewport'})
                .find(vp => vp !== me && !vp.isDestroyed && !vp.isTearOutTarget),
            url     = await Neo.Main.getByPath({path: 'document.URL', windowId: me.windowId});

        if (me.isDestroyed) {
            return
        }

        if (sibling) {
            me.theme = sibling.getTheme()
        }

        let parsedUrl = new URL(url);

        if (parsedUrl.searchParams.has('tearout')) {
            me.isTearOutTarget = true;
            me.addCls('tear-out-target');

            if (sibling?.controller && me.controller) {
                me.controller.delegateTo = sibling.controller
            }

            return
        }

        me.initialHash = parsedUrl.hash || '';

        me.add([{
            module: Container,
            cls   : ['neo-example-glasshouse-header'],
            flex  : 'none',
            layout: {align: 'center', ntype: 'hbox', wrap: 'wrap'},
            items : [{
                module: Component,
                cls   : ['neo-example-glasshouse-brand'],
                flex  : 1,
                html  : '<b>The Glass House</b> <span>A2UI 1.0 &times; Neural Link possession. Pop any pane out &mdash; state stays live.</span>'
            }, {
                module   : Button,
                cls      : ['neo-example-glasshouse-play-btn'],
                flex     : 'none',
                handler  : 'onPlayChoreography',
                reference: 'play-btn',
                text     : 'Play Choreography'
            }, {
                module   : Button,
                flex     : 'none',
                handler  : 'onStepNext',
                reference: 'step-btn',
                text     : 'Step 2/6'
            }, {
                module   : Button,
                flex     : 'none',
                handler  : 'onResetSession',
                reference: 'reset-btn',
                text     : 'Reset'
            }, {
                module   : Label,
                cls      : ['neo-example-glasshouse-pill'],
                flex     : 'none',
                reference: 'permanence-pill',
                text     : 'Remounts: 0'
            }, {
                module   : Label,
                cls      : ['neo-example-glasshouse-pill'],
                flex     : 'none',
                reference: 'lock-pill',
                text     : 'Locks: 0'
            }, {
                module: ThemeSwitcher,
                flex  : 'none'
            }]
        }, {
            module   : Workspace,
            flex     : 1,
            listeners: {
                studioReady: 'onStudioReady'
            },
            reference: 'workspace'
        }])
    }
}

export default Neo.setupClass(Viewport);
