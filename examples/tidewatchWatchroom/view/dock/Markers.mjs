import Component from '../../../../src/component/Base.mjs';
import Views     from '../Views.mjs';

/** @summary Markers for the Tidewatch Watchroom. */
class Markers extends Component {
    static config={
        /**
         * @member {String} className
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.MapMarkers',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-map-markers'],
        /**
         * @member {Array} domListeners
         */
        domListeners:[{delegate:'.tw-action',click:'selectVisit'}],
        /**
         * @member {*} pins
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
     * @param {*} v
     * @param {*} o Previous mounted value.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v)this.paint()}

    /**
     * @summary Refreshes station controls when a filed revision changes the map pins.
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

        me.vdom.cn=(me.pins??[]).map(row=>Views.btn({label: row.station,action: row.id,cls: 'tw-station-marker '+row.phase,
            attrs: {'aria-label':row.title+' on map','aria-pressed':String(row.id===me.visitId),
                style:{left:row.x/6+'%',top:row.y/3+'%'}}}));
        me.update();
    }

    /**
     * @param {Object} options
     */
    selectVisit({target,path}) {
        let id = target?.data?.action??path?.find(row=>row.data?.action)?.data?.action;
        if(id)this.fire('visitPick',{id});
    }
}

export default Neo.setupClass(Markers);
