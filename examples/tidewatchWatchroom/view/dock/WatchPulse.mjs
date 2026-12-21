import Component             from '../../../../src/component/Base.mjs';
import {definition, fmtTime} from '../../shift/Scenario.mjs';
import {workQueue}           from '../../shift/Shift.mjs';
import ShiftLedger           from '../../shift/ShiftLedger.mjs';
import {d, e}                from '../Views.mjs';

/** @summary Watch Pulse for the Tidewatch Watchroom. */
class WatchPulse extends Component {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.WatchPulse',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-dock-pulse']
    };
    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v The v used by this operation.
     * @param {*} o The o used by this operation.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v)this.paint()}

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
        let state = ShiftLedger.snapshot, rows=workQueue(state), changes=state.events.slice(-4).reverse();
        this.vdom.cn=[
            e({tag: 'span',cls: 'tw-dock-kicker',content: 'LIVE WATCH '+state.watch+' / R'+state.revision}),
            e({tag: 'h2',cls: '',content: definition(state.scenario).title}),
            e({tag: 'p',cls: '',content: rows.filter(row=>row.needsReplan).length+' flagged for replan · '+fmtTime(state.minute)+' exercise time'}),
            ...changes.map(event=>d('tw-dock-event',e({tag: 'strong',cls: '',content: event.title}),e({tag: 'p',cls: '',content: event.detail})))
        ];
        this.update();
    }
}

export default Neo.setupClass(WatchPulse);
