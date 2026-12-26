import Component from '../../../../src/component/Base.mjs';
import Views     from '../Views.mjs';

/** @summary Timeline Readout for the Tidewatch Watchroom. */
class TimelineReadout extends Component {
    static config={
        /**
         * @member {String} className
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.TimelineReadout',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-route-readout'],
        /**
         * @member {*} view
         * @reactive
         */
        view_:null
    };
    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v
     * @param {*} o Previous mounted value.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v)this.paint()}

    /**
     * @summary Repaint the changed access readout only while mounted.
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
            Views.d('',Views.e({tag: 'span',cls: 'tw-route-eyebrow',content: 'ROUTE TIMELINE / R'+model.revision}),
                Views.e({tag: 'h2',cls: '',content: model.visit.title})),
            Views.d('tw-route-readout-focus',Views.e({tag: 'span',cls: '',content: model.visit.booked}),
                Views.e({tag: 'strong',cls: model.visit.needsReplan?'tw-visit-risk':'',content: model.visit.problem||model.visit.marginText})),
            Views.d('tw-route-key',Views.e({tag: 'span',cls: 'tw-key-access',content: 'Open access'}),Views.e({tag: 'span',cls: 'tw-key-cutoff',content: 'Access cutoff'}))
        ];
        me.update();
    }
}

export default Neo.setupClass(TimelineReadout);
