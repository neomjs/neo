import Component from '../../../../src/component/Base.mjs';
import Scenario  from '../../shift/Scenario.mjs';
import Views     from '../Views.mjs';

/** @summary Map Legend for the Tidewatch Watchroom. */
class MapLegend extends Component {
    static config={
        /**
         * @member {String} className
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.MapLegend',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-map-legend'],
        /**
         * @member {*} summary
         * @reactive
         */
        summary_:null
    };
    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v
     * @param {*} o Previous mounted value.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v)this.paint()}

    /**
     * @summary Update the mounted legend when its map summary changes.
     */
    afterSetSummary(){if(this.mounted)this.paint()}

    /**
     * @summary Updates the rendered projection from the current inputs.
     */
    paint(){
        let me = this;

        let x = me.summary;
        if(!x)return;
        me.vdom.cn=[
            Views.e({tag: 'span',cls: 'tw-dock-kicker',content: 'WATCH '+x.watch+' / R'+x.revision+' · '+Scenario.fmtTime(x.minute)+' UTC'}),
            Views.e({tag: 'h2',cls: '',content: x.visit.title}),
            Views.e({tag: 'p',cls: x.visit.needsReplan?'tw-visit-risk':'',content: x.visit.problem||x.visit.marginText}),
            Views.d('tw-map-keys',Views.e({tag: 'span',cls: '',content: x.count+' need attention'}),
                Views.e({tag: 'span',cls: '',content: x.live+' in the field'})),
            Views.e({tag: 'p',cls: 'tw-map-caption',content: 'Illustrative terrain. Routes show assignments, not navigation.'})
        ];
        me.update();
    }
}

export default Neo.setupClass(MapLegend);
