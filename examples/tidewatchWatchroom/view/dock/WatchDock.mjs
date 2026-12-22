
import Container from '../../../../src/container/Base.mjs';

import Provider      from '../../../../src/state/Provider.mjs';
import ThemeSwitcher from '../../../../src/button/ThemeSwitcher.mjs';

import ShiftLedger from '../../shift/ShiftLedger.mjs';

import VisitInspector from './VisitInspector.mjs';
import Workbench      from './Workbench.mjs';
import DockHeader     from './DockHeader.mjs';
import Projection     from './Projection.mjs';

/**
 * @summary Owns the selection and draft for a single Watchroom and its detached panes.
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
        items:[{module:DockHeader,flex:'none'},{module:VisitInspector,reference:'visit-inspector',flex:'none',bind:{visitId: data => data.watchroomVisit},listeners:{visitPick:'up.selectVisit'}},
            {module:ThemeSwitcher,cls:['tw-dock-theme'],showText:false,useViewTransition:false}],
        /**
         * @member {Object} layout Layout used by the child views.
         */
        layout:{ntype:'vbox',align:'stretch'},
        /**
         * @member {Object} stateProvider Owns selection and the one unfiled booking for this Watchroom.
         */
        stateProvider: {
            module: Provider,
            data  : {watchroomVisit: 'j-oxy', watchroomDraft: [], watchroomReason: ''}
        }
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
        me.add({module:Workbench,...(innerWidth<760&&{enableDockTearOutLifecycle:false,compact:true,
            zones:{center:{items:['schedule','map','notes','routes','board','status']}}})});
    }

    /**
     * @summary Applies a visit selection to every pane owned by this Watchroom.
     * @param {{id: String}} selection Selected work order.
     */
    selectVisit({id}) {
        if (Projection.project(ShiftLedger.snapshot).some(row => row.id === id)) {
            this.setState({watchroomVisit: id})
        }
    }
}
export default Neo.setupClass(WatchDock);
