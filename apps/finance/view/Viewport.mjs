import BaseViewport from '../../../src/container/Viewport.mjs';
import Workspace    from './Workspace.mjs';

/**
 * @summary Shows the equity desk in its root window, and follows that desk's appearance in the window of a pane.
 *
 * It holds no state: header, market and panes belong to the workspace, which outlives a reload of this page while one
 * of its panes is in another window.
 * @class Finance.view.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /** @member {String} className='Finance.view.Viewport' */
        className: 'Finance.view.Viewport',
        /** @member {String[]} cls */
        cls      : ['finance-viewport'],
        /** @member {Object} layout */
        layout   : {ntype: 'vbox', align: 'stretch'},
        /** @member {Boolean} vessel True for a render target opened by the dock workspace. */
        vessel: false
    }

    /**
     * @summary Wears the theme of the desk whose pane this window shows, now and whenever it changes.
     * @param {Finance.view.Viewport} desk
     */
    followTheme(desk) {
        let me = this;

        me.theme = desk.getTheme();
        me.observeConfig(desk, 'theme', theme => { me.theme = theme })
    }

    /**
     * @summary Connects a vessel to its own root. A root takes back the desk that kept running without it, or selects
     * the opening layout of a new one from this window's dimensions.
     * @returns {Promise<void>}
     * @protected
     */
    async onConstructed() {
        super.onConstructed();
        let me                        = this,
            {windowId}                = me,
            {innerWidth, nativeRoute} = await Neo.Main.getWindowData({windowId});

        if (me.isDestroyed) return;

        if (me.vessel) {
            me.addCls('finance-vessel');
            let owner = nativeRoute?.targetWindowId === windowId && Neo.apps[nativeRoute.ownerWindowId]?.mainView;
            if (owner instanceof Viewport && !owner.vessel) me.followTheme(owner);
            return
        }

        let workspace = Workspace.takeRetained(windowId);

        workspace?.nativeWindows.ownerEntries(workspace.id).forEach(([, {windowId}]) =>
            Neo.apps[windowId]?.mainView.followTheme(me));

        me.add(workspace ?? {
            module: Workspace,
            ...(innerWidth < 800 && {
                activePerspective         : 'research',
                compact                   : true,
                enableDockTearOutLifecycle: false,
                perspectives              : {
                    overview: {center: {items: ['watchlist', 'instrument', 'tape'], activeItemId: 'watchlist'}},
                    research: {center: {items: ['instrument', 'tape', 'watchlist'], activeItemId: 'instrument'}}
                }
            })
        })
    }
}

export default Neo.setupClass(Viewport);
