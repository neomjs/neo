import Component    from '../../../../src/component/Base.mjs';
import {project}    from './Projection.mjs';
import {stormglass} from '../../shift/Scenario.mjs';
import ShiftLedger  from '../../shift/ShiftLedger.mjs';
import {btn, d, e}  from '../Views.mjs';

/** @summary Visit Inspector for the Tidewatch Watchroom. */
class VisitInspector extends Component {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.VisitInspector',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-visit-inspector'],
        /**
         * @member {Array} domListeners Configures dom listeners for visit inspector.
         */
        domListeners:[{delegate:'.tw-action',click:'selectVisit'}],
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

        let rows = project(ShiftLedger.snapshot), visit=rows.find(row=>row.id===me.visitId)??rows[0];
        let link = visit.status==='field'?['Open field visit','#/field/'+visit.station]:
            [visit.needsReplan?'Review weather and repair':'Open this visit in Dispatch',visit.needsReplan&&ShiftLedger.snapshot.scenario===stormglass?'#/stormglass/'+visit.station:'#/shift/'+visit.station];
        me.vdom.cn=[
            d('tw-visit-selector',...rows.map(row=>btn({label: row.title,action: row.id,cls: 'tw-choose-visit',attrs: {'aria-pressed':String(row.id===visit.id)}}))),
            d('tw-visit-detail',d('',e({tag: 'span',cls: 'tw-dock-kicker',content: visit.pinned?'PROTECTED BOOKING':'VISIT FOCUS'}),e({tag: 'h2',cls: '',content: visit.title}),
                e({tag: 'p',cls: '',content: visit.description})),d('tw-visit-facts',e({tag: 'span',cls: '',content: visit.booked}),e({tag: 'span',cls: '',content: 'Access '+visit.window}),
                e({tag: 'strong',cls: visit.needsReplan?'tw-visit-risk':'',content: visit.problem||visit.marginText})),
                d('tw-visit-actions',e({tag: 'a',cls: 'tw-visit-link',content: link[0],attrs: {href:link[1]}}),
                    visit.status==='field'?btn({label: 'Open handset window',action: 'handset:'+visit.station,cls: 'tw-field-launch'}):null))

        ];
        me.update();
    }

    /**
     * @summary Select visit for this visit inspector.
     * @param {Object} options Inputs for this operation.
     */
    selectVisit({target,path}) {
        let id = target?.data?.action??path?.find(row=>row.data?.action)?.data?.action;
        if(id?.startsWith('handset:')){
            let station = id.slice(8);
            return Neo.Main.windowOpen({url:'#/field/'+station,windowId:this.windowId,
                windowName:'tidewatch-field-'+station,windowFeatures:'popup,width=410,height=850'});
        }
        if(id)this.fire('visitPick',{id});
    }
}

export default Neo.setupClass(VisitInspector);
