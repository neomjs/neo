
import Container from '../../../../src/container/Base.mjs';

import ThemeSwitcher from '../../../../src/button/ThemeSwitcher.mjs';

import ShiftLedger from '../../shift/ShiftLedger.mjs';

import Workbench  from './Workbench.mjs';
import DockHeader from './DockHeader.mjs';

/**
 * @summary Shows the workbench under the watch header. After a reload it takes back the one that kept running while
 * one of its panes was in another window.
 * @class Neo.examples.tidewatchWatchroom.view.dock.WatchDock
 */
class WatchDock extends Container {
    static config={
        /**
         * @member {String} className
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.WatchDock',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-dock-shell'],
        /**
         * @member {Array} items Child components or their declarative configs.
         */
        items:[{module:DockHeader,flex:'none'},{module:ThemeSwitcher,cls:['tw-dock-theme'],showText:false,useViewTransition:false}],
        /**
         * @member {Object} layout Layout used by the child views.
         */
        layout:{ntype:'vbox',align:'stretch'}
    };
    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v
     * @param {*} o Previous mounted value.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v)ShiftLedger.restore()}

    /**
     * @summary Initializes the component after its base has been constructed.
     */
    async onConstructed(){
        super.onConstructed();
        let me           = this;
        let {innerWidth} = await Neo.Main.getWindowData({windowId:me.windowId});
        if(me.isDestroyed)return;

        let workbench = Workbench.takeRetained(me.windowId);

        workbench?.nativeWindows.ownerEntries(workbench.id).forEach(([, {windowId}]) =>
            Neo.apps[windowId]?.mainView.followTheme(me.app.mainView));

        me.add(workbench??{module:Workbench,...(innerWidth<760&&{enableDockTearOutLifecycle:false,compact:true,
            zones:{center:{items:['schedule','map','notes','routes','board','status']}}})});
    }
}
export default Neo.setupClass(WatchDock);
