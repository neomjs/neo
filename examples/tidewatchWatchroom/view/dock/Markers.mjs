import Component from '../../../../src/component/Base.mjs';
import {btn}     from '../Views.mjs';

/** @summary Markers for the Tidewatch Watchroom. */
class Markers extends Component {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.MapMarkers',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-map-markers'],
        /**
         * @member {Array} domListeners Configures dom listeners for markers.
         */
        domListeners:[{delegate:'.tw-action',click:'selectVisit'}],
        /**
         * @member {*} pins Configures pins for markers.
         * @reactive
         */
        pins_:null,
        /**
         * @member {*} visitId The selected visit; changes refresh the projection.
         * @reactive
         */
        visitId_:null
    };
    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v The v used by this operation.
     * @param {*} o The o used by this operation.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v)this.paint()}

    /**
     * @summary After set pins for this markers.
     */
    afterSetPins(){if(this.mounted)this.paint()}

    /**
     * @summary Updates the projection for the newly selected visit.
     */
    afterSetVisitId(){if(this.mounted)this.paint()}

    /**
     * @summary Updates the rendered projection from the current inputs.
     */
    paint(){
        let me = this;

        me.vdom.cn=(me.pins??[]).map(row=>btn({label: row.station,action: row.id,cls: 'tw-station-marker '+row.phase,
            attrs: {'aria-label':row.title+' on map','aria-pressed':String(row.id===me.visitId),
                style:{left:row.x/6+'%',top:row.y/3+'%'}}}));
        me.update();
    }

    /**
     * @summary Select visit for this markers.
     * @param {Object} options Inputs for this operation.
     */
    selectVisit({target,path}) {
        let id = target?.data?.action??path?.find(row=>row.data?.action)?.data?.action;
        if(id)this.fire('visitPick',{id});
    }
}

export default Neo.setupClass(Markers);
