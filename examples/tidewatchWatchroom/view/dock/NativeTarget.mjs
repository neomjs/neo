import BaseViewport from '../../../../src/container/Viewport.mjs';

/**
 * @summary The native window is only a render target. It never constructs a second ledger or workspace.
 * @class Neo.examples.tidewatchWatchroom.view.dock.NativeTarget
 */
class NativeTarget extends BaseViewport{
    static config={
        /**
         * @member {String} className
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.NativeTarget',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-dock-vessel'],
        /**
         * @member {Object} layout Layout used by the child views.
         */
        layout:{ntype:'vbox',align:'stretch'}
    };

    /**
     * @summary Wears the theme of the Watchroom whose pane this window shows, now and whenever it changes.
     * @param {Neo.container.Viewport} owner
     */
    followTheme(owner) {
        let me = this;

        me.theme = owner.getTheme();
        me.observeConfig(owner, 'theme', theme => {me.theme = theme})
    }

    /**
     * @summary Initializes the component after its base has been constructed.
     */
    async onConstructed(){
        super.onConstructed();
        let me            = this;
        let {nativeRoute} = await Neo.Main.getWindowData({windowId:me.windowId});
        if(me.isDestroyed||nativeRoute?.targetWindowId!==me.windowId)return;
        let owner = Neo.apps[nativeRoute.ownerWindowId]?.mainView;
        if(owner)me.followTheme(owner);
    }
}
export default Neo.setupClass(NativeTarget);
