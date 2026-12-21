import Component from '../../../../src/component/Base.mjs';
import {d, e}    from '../Views.mjs';

/** @summary Timeline Readout for the Tidewatch Watchroom. */
class TimelineReadout extends Component {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.TimelineReadout',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-route-readout'],
        /**
         * @member {*} view Configures view for timeline readout.
         * @reactive
         */
        view_:null
    };
    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v The v used by this operation.
     * @param {*} o The o used by this operation.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v)this.paint()}

    /**
     * @summary After set view for this timeline readout.
     */
    afterSetView(){if(this.mounted)this.paint()}

    /**
     * @summary Updates the rendered projection from the current inputs.
     */
    paint(){
        let me = this;

        let model = me.view;
        if(!model)return;
        me.vdom.cn=[
            d('',e({tag: 'span',cls: 'tw-route-eyebrow',content: 'ROUTE TIMELINE / R'+model.revision}),
                e({tag: 'h2',cls: '',content: model.visit.title})),
            d('tw-route-readout-focus',e({tag: 'span',cls: '',content: model.visit.booked}),
                e({tag: 'strong',cls: model.visit.needsReplan?'tw-visit-risk':'',content: model.visit.problem||model.visit.marginText})),
            d('tw-route-key',e({tag: 'span',cls: 'tw-key-access',content: 'Open access'}),e({tag: 'span',cls: 'tw-key-cutoff',content: 'Access cutoff'}))
        ];
        me.update();
    }
}

export default Neo.setupClass(TimelineReadout);
