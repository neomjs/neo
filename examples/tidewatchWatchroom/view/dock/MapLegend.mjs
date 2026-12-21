import Component from '../../../../src/component/Base.mjs';
import {fmtTime} from '../../shift/Scenario.mjs';
import {d, e}    from '../Views.mjs';

/** @summary Map Legend for the Tidewatch Watchroom. */
class MapLegend extends Component {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.MapLegend',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-map-legend'],
        /**
         * @member {*} summary Configures summary for map legend.
         * @reactive
         */
        summary_:null
    };
    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v The v used by this operation.
     * @param {*} o The o used by this operation.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v)this.paint()}

    /**
     * @summary After set summary for this map legend.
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
            e({tag: 'span',cls: 'tw-dock-kicker',content: 'WATCH '+x.watch+' / R'+x.revision+' · '+fmtTime(x.minute)+' UTC'}),
            e({tag: 'h2',cls: '',content: x.visit.title}),
            e({tag: 'p',cls: x.visit.needsReplan?'tw-visit-risk':'',content: x.visit.problem||x.visit.marginText}),
            d('tw-map-keys',e({tag: 'span',cls: '',content: x.count+' need attention'}),
                e({tag: 'span',cls: '',content: x.live+' in the field'})),
            e({tag: 'p',cls: 'tw-map-caption',content: 'Illustrative terrain. Routes show assignments, not navigation.'})
        ];
        me.update();
    }
}

export default Neo.setupClass(MapLegend);
