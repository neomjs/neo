import Component   from '../../../../src/component/Base.mjs';
import Scenario    from '../../shift/Scenario.mjs';
import Shift       from '../../shift/Shift.mjs';
import ShiftLedger from '../../shift/ShiftLedger.mjs';
import Views       from '../Views.mjs';

/** @summary Watch Pulse for the Tidewatch Watchroom. */
class WatchPulse extends Component {
    static config={
        /**
         * @member {String} className
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.WatchPulse',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-dock-pulse']
    };
    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v
     * @param {*} o Previous mounted value.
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
        let state = ShiftLedger.snapshot, rows=Shift.workQueue(state), changes=state.events.slice(-4).reverse();
        this.vdom.cn=[
            Views.e({tag: 'span',cls: 'tw-dock-kicker',content: 'LIVE WATCH '+state.watch+' / R'+state.revision}),
            Views.e({tag: 'h2',cls: '',content: Scenario.definition(state.scenario).title}),
            Views.e({tag: 'p',cls: '',content: rows.filter(row=>row.needsReplan).length+' flagged for replan · '+Scenario.fmtTime(state.minute)+' exercise time'}),
            ...changes.map(event=>Views.d('tw-dock-event',Views.e({tag: 'strong',cls: '',content: event.title}),Views.e({tag: 'p',cls: '',content: event.detail})))
        ];
        this.update();
    }
}

export default Neo.setupClass(WatchPulse);
