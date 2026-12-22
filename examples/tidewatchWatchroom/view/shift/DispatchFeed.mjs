import Component from '../../../../src/component/Base.mjs';
import Scenario  from '../../shift/Scenario.mjs';
import Views     from '../Views.mjs';

/**
 * @summary Lists time-ordered watch and dispatch receipts.
 * @class Neo.examples.tidewatchWatchroom.view.shift.DispatchFeed
 */
class DispatchFeed extends Component {
    static config={
        /**
         * @member {String} className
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
     * @param {*} value
     * @param {*} oldValue Previous config value.
     */
    afterSetMounted(value,oldValue) {
        super.afterSetMounted(value,oldValue);
        if (value) this.paintFeed();
    }

    /**
     * @summary Defer the receipt repaint until the feed is mounted.
     */
    afterSetSnapshot() {if (this.mounted) this.paintFeed()}

    /**
     * @summary Show committed receipts in newest-first order.
     */
    paintFeed() {
        let me = this;

        let s = me.snapshot;
        if(!s) return;
        let recent = s.events.filter(row=>row.key!=='clock').slice(-3).reverse();
        me.vdom.cn=[
            Views.d('dispatch-feed-head',Views.d('',Views.e({tag: 'span',cls: 'eyebrow',content: 'WATCH '+s.watch+' / CHANGE LOG'}),Views.e({tag: 'h2',cls: '',content: 'Latest decisions'})),
                Views.e({tag: 'span',cls: 'dispatch-revision',content: 'R'+s.revision})),
            recent.length?Views.e({tag: 'ol',cls: 'dispatch-feed-list',content: recent.map(event=>Views.e({tag: 'li',cls: 'dispatch-feed-item',content: [
                Views.e({tag: 'time',cls: '',content: Scenario.fmtTime(event.minute)}),
                Views.d('',Views.e({tag: 'strong',cls: '',content: event.title}),Views.e({tag: 'span',cls: 'dispatch-detail',content: event.detail})),
                Views.e({tag: 'span',cls: 'dispatch-actor',content: event.actor})
            ]}))}):Views.e({tag: 'p',cls: 'shift-muted',content: 'No decisions recorded. Book a visit or advance the watch.'})
        ];
        me.update();
    }
}
export default Neo.setupClass(DispatchFeed);
