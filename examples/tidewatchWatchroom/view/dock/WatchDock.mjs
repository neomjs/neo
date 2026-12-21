
import Container from '../../../../src/container/Base.mjs';

import ThemeSwitcher from '../../../../src/button/ThemeSwitcher.mjs';

import ShiftLedger from '../../shift/ShiftLedger.mjs';

import VisitInspector from './VisitInspector.mjs';
import Workbench      from './Workbench.mjs';
import DockHeader     from './DockHeader.mjs';

/**
 * @summary Owns watch dock in the Tidewatch Watchroom.
 * @class Neo.examples.tidewatchWatchroom.view.dock.WatchDock
 */
class WatchDock extends Container {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.WatchDock',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-dock-shell'],
        /**
         * @member {Array} items Child components or their declarative configs.
         */
        items:[{module:DockHeader,flex:'none'},{module:VisitInspector,reference:'visit-inspector',flex:'none',listeners:{visitPick:'up.onInspectorPick'}},
            {module:ThemeSwitcher,cls:['tw-dock-theme'],showText:false,useViewTransition:false}],
        /**
         * @member {Object} layout Layout used by the child views.
         */
        layout:{ntype:'vbox',align:'stretch'}
    };
    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v The v used by this operation.
     * @param {*} o The o used by this operation.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v)ShiftLedger.restore(this.windowId)}

    /**
     * @summary Initializes the component after its base has been constructed.
     */
    async onConstructed(){
        super.onConstructed();
        let me           = this;
        let {innerWidth} = await Neo.Main.getWindowData({windowId:me.windowId});
        if(me.isDestroyed)return;
        me.workbench=me.add({module:Workbench,listeners:{visitPick:({id})=>{me.items[1].visitId=id}},...(innerWidth<760&&{enableDockTearOutLifecycle:false,compact:true,
            zones:{center:{items:['schedule','map','notes','routes','board','status']}}})});
    }

    /**
     * @summary On inspector pick for this watch dock.
     * @param {Object} options Inputs for this operation.
     */
    onInspectorPick({id}){this.items[1].visitId=id;this.workbench?.pick(id)}
}
export default Neo.setupClass(WatchDock);
