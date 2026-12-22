import BaseViewport     from '../../../src/container/Viewport.mjs';
import ComponentManager from '../../../src/manager/Component.mjs';
import Workspace        from './Workspace.mjs';

/**
 * @summary Main viewport for The Glass House — live A2UI 1.0 and Neural Link multi-agent possession studio.
 *
 * Mounts the dockable `Workspace` in the primary window. After a reload it takes back the one that kept running while
 * one of its panes was in another window. Tear-out windows opened with `?tearout=<itemId>` stay empty render targets
 * receiving the live torn-out pane from the SharedWorker.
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
            return
        }

        me.add(Workspace.takeRetained(me.windowId) ?? {
            module     : Workspace,
            flex       : 1,
            initialHash: parsedUrl.hash
        })
    }
}

export default Neo.setupClass(Viewport);
