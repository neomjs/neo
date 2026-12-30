import ComponentController from '../../../src/controller/Component.mjs';
import WatchedDialog      from './WatchedDialog.mjs';

/**
 * @summary What the watched app's toolbar does: open another window of the same app and theme.
 * @class Neo.examples.worker.insideNeo.WatchedViewportController
 * @extends Neo.controller.Component
 */
class WatchedViewportController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.insideNeo.WatchedViewportController'
         * @protected
         */
        className: 'Neo.examples.worker.insideNeo.WatchedViewportController'
    }

    /**
     * @summary Clears the dialog reference after it closed and destroyed its components.
     */
    onDialogClosed() {
        this.dialog = null
    }

    /**
     * @summary Opens another window of the watched app beside this one, so the watcher gains a bough.
     * @returns {Promise<void>}
     */
    async onOpenAnotherWindowClick() {
        let me         = this,
            {windowId} = me.component,
            winData    = await Neo.Main.getWindowData({windowId}),
            screen     = winData?.screen || {},
            width      = Math.max(420, Math.min(760, (winData?.innerWidth || 900) - 40)),
            height     = Math.max(420, Math.min(860, (winData?.innerHeight || 700) - 40)),
            left       = Math.min((screen.availLeft ?? 0) + (screen.availWidth ?? 1440) - width,
                                  (winData?.screenLeft ?? 0) + (winData?.outerWidth ?? width) + 16),
            top        = Math.max(screen.availTop ?? 0,
                                  (winData?.screenTop ?? 0) + 24);

        await Neo.Main.windowOpen({
            url           : `index.html?theme=${encodeURIComponent(me.component.getTheme() || 'neo-theme-neo-light')}`,
            windowFeatures: `popup=yes,width=${Math.round(width)},height=${Math.round(height)},left=${Math.round(left)},top=${Math.round(top)}`,
            windowId,
            windowName    : `insideNeoWatched_${windowId}_${Date.now()}`
        })
    }

    /**
     * @summary Opens or closes a dialog in the watched app, so the watcher sees its components come and go.
     */
    onOpenDialogClick() {
        let me = this;

        if (me.dialog && !me.dialog.isDestroyed) {
            me.dialog.close();
            return
        }

        me.dialog = Neo.create(WatchedDialog, {
            appName      : me.component.appName,
            listeners    : {close: me.onDialogClosed, scope: me},
            stateProvider: me.getStateProvider(),
            theme        : me.component.getTheme(),
            windowId     : me.component.windowId
        })
    }

    /**
     * @summary Opens the watcher window beside this one, if it is not already open.
     * @returns {Promise<void>}
     */
    async onOpenWatcherClick() {
        let me       = this,
            {windowId} = me.component,
            theme    = me.component.getTheme() || 'neo-theme-neo-light';

        await Neo.Main.windowOpen({
            url           : `index.html?watch=1&theme=${encodeURIComponent(theme)}`,
            windowFeatures: 'popup=yes,width=900,height=700',
            windowId,
            windowName    : 'insideNeoWatcher'
        })
    }
}

export default Neo.setupClass(WatchedViewportController);
