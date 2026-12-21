
import Container        from '../../../../src/container/Base.mjs';
import {projectEstuary} from '../shift/EstuaryStage.mjs';
import EstuaryCanvas    from '../shift/EstuaryCanvas.mjs';
import ShiftLedger      from '../../shift/ShiftLedger.mjs';

import {project} from './Projection.mjs';
import Markers   from './Markers.mjs';
import MapLegend from './MapLegend.mjs';

/**
 * @summary Owns watch map in the Tidewatch Watchroom.
 * @class Neo.examples.tidewatchWatchroom.view.dock.WatchMap
 */
class WatchMap extends Container {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.WatchMap',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-dock-map'],
        /**
         * @member {Array} items Child components or their declarative configs.
         */
        items:[{module:Container,cls:['tw-dock-map-stage'],style:{backgroundImage:`url("${new URL('../../resources/coast.svg', import.meta.url)}")`},flex:'none',layout:{ntype:'fit'},items:[
            {module:EstuaryCanvas},
            {module:Markers,listeners:{visitPick:'up.forwardVisit'}}
        ]},{module:MapLegend,flex:'none'}],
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
     * @summary Forward visit for this watch map.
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

        let s       = ShiftLedger.snapshot, rows=project(s), visit=rows.find(row=>row.id===me.visitId)??rows[0],
              scene = projectEstuary(s,visit.station),[canvas,markers]=me.items[0].items;
        canvas.scene=scene;
        markers.set({visitId:visit.id,pins:rows.map(row=>{
            let pin = scene.stations.find(pin=>pin.id===row.station);
            return {...row,x:pin.x,y:pin.y};
        })});
        me.items[1].summary={watch:s.watch,revision:s.revision,minute:s.minute,visit,
            count:rows.filter(row=>row.phase==='attention').length,live:rows.filter(row=>row.phase==='field').length};
    }
}
export default Neo.setupClass(WatchMap);
