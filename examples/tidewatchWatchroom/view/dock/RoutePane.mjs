
import Container from '../../../../src/container/Base.mjs';

import ShiftLedger from '../../shift/ShiftLedger.mjs';
import {project}   from './Projection.mjs';

import RouteGantt      from './RouteGantt.mjs';
import TimelineReadout from './TimelineReadout.mjs';

/**
 * @summary Owns route pane in the Tidewatch Watchroom.
 * @class Neo.examples.tidewatchWatchroom.view.dock.RoutePane
 */
class RoutePane extends Container {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.RoutePane',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-route-pane'],
        /**
         * @member {Array} items Child components or their declarative configs.
         */
        items:[{module:TimelineReadout,flex:'none'},{module:RouteGantt,flex:1,listeners:{visitPick:'up.forwardVisit'}}],
        /**
         * @member {Object} layout Layout used by the child views.
         */
        layout:{ntype:'vbox',align:'stretch'},
        /**
         * @member {String} visitId The selected visit; changes refresh the projection.
         * @reactive
         */
        visitId_:'j-oxy'
    };
    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v The v used by this operation.
     * @param {*} o The o used by this operation.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v)this.paint()}

    /**
     * @summary Updates the projection for the newly selected visit.
     */
    afterSetVisitId(){if(this.mounted)this.paint()}

    /**
     * @summary Forward visit for this route pane.
     * @param {Object} options Inputs for this operation.
     */
    forwardVisit({id}){this.fire('visitPick',{id})}

    /**
     * @summary Attaches the listeners needed by this view.
     */
    onAfterConstructed(){
        super.onAfterConstructed();
        this.observeConfig(ShiftLedger,'snapshot',()=>this.paint());
    }

    /**
     * @summary Updates the rendered projection from the current inputs.
     */
    paint(){
        let me = this;

        let state = ShiftLedger.snapshot, rows=project(state), visit=rows.find(row=>row.id===me.visitId)??rows[0];
        if(me.items[0])me.items[0].view={revision:state.revision,visit};
        if(me.items[1])me.items[1].visitId=visit.id;
    }
}
export default Neo.setupClass(RoutePane);
