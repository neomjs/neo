import BaseViewport  from '../../../src/container/Viewport.mjs';
import MainContainer from './MainContainer.mjs';

/**
 * @summary Hosts the galaxy workspace or an empty tear-out vessel.
 * @class Neo.examples.worker.dependencyGalaxy.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className
         */
        className: 'Neo.examples.worker.dependencyGalaxy.Viewport',
        /**
         * @member {Object} layout
         */
        layout: {ntype: 'vbox', align: 'stretch'}
    }

    /**
     * @summary Mounts the workspace only in a regular window.
     */
    async onConstructed() {
        super.onConstructed();

        let me = this;

        let url = await Neo.Main.getByPath({
            path    : 'document.URL',
            windowId: me.windowId
        });

        if (me.isDestroyed) {

            return

        }

        if (new URL(url).searchParams.has('tearout')) {
            me.addCls('tear-out-target');
            return
        }

        let dimensions = await Neo.Main.getWindowData({
            windowId: me.windowId
        });

        if (me.isDestroyed) {

            return

        }

        me.add(MainContainer.takeRetained(me.windowId) ?? {
            module                    : MainContainer,
            flex                      : 1,
            activePerspective         : dimensions.innerWidth < 720 ? 'compact' : 'desktop',
            enableDockTearOutLifecycle: dimensions.innerWidth >= 720
        })
    }
}

export default Neo.setupClass(Viewport);
