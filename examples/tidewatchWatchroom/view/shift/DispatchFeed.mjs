import Component from '../../../../src/component/Base.mjs';
import {fmtTime} from '../../shift/Scenario.mjs';
import {d,e}     from '../Views.mjs';

/**
 * @summary Lists time-ordered watch and dispatch receipts.
 * @class Neo.examples.tidewatchWatchroom.view.shift.DispatchFeed
 */
class DispatchFeed extends Component {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.shift.DispatchFeed',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['dispatch-feed'],
        /**
         * @member {*} snapshot Latest committed ledger, used by subscribed views.
         * @reactive
         */
        snapshot_:null
    };

    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} value The value used by this operation.
     * @param {*} oldValue The old value used by this operation.
     */
    afterSetMounted(value,oldValue) {
        super.afterSetMounted(value,oldValue);
        if (value) this.paintFeed();
    }

    /**
     * @summary After set snapshot for this dispatch feed.
     */
    afterSetSnapshot() {if (this.mounted) this.paintFeed()}

    /**
     * @summary Paint feed for this dispatch feed.
     */
    paintFeed() {
        let me = this;

        let s = me.snapshot;
        if(!s) return;
        let recent = s.events.filter(row=>row.key!=='clock').slice(-3).reverse();
        me.vdom.cn=[
            d('dispatch-feed-head',d('',e({tag: 'span',cls: 'eyebrow',content: 'WATCH '+s.watch+' / CHANGE LOG'}),e({tag: 'h2',cls: '',content: 'Latest decisions'})),
                e({tag: 'span',cls: 'dispatch-revision',content: 'R'+s.revision})),
            recent.length?e({tag: 'ol',cls: 'dispatch-feed-list',content: recent.map(event=>e({tag: 'li',cls: 'dispatch-feed-item',content: [
                e({tag: 'time',cls: '',content: fmtTime(event.minute)}),
                d('',e({tag: 'strong',cls: '',content: event.title}),e({tag: 'span',cls: 'dispatch-detail',content: event.detail})),
                e({tag: 'span',cls: 'dispatch-actor',content: event.actor})
            ]}))}):e({tag: 'p',cls: 'shift-muted',content: 'No decisions recorded. Book a visit or advance the watch.'})
        ];
        me.update();
    }
}
export default Neo.setupClass(DispatchFeed);
