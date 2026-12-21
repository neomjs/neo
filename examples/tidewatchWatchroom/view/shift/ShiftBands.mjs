import Component             from '../../../../src/component/Base.mjs';
import {definition, fmtTime} from '../../shift/Scenario.mjs';
import {workQueue}           from '../../shift/Shift.mjs';
import {byStation}           from '../../model/Mission.mjs';
import {btn, d, e}           from '../Views.mjs';
import ShiftBandsLogic       from './ShiftBandsLogic.mjs';

/** @summary Owns the operations for ShiftBands. */

const start = 450;
const end   = 610;

/**
 * @summary Compares planned crew visits with the available access windows.
 * @class Neo.examples.tidewatchWatchroom.view.shift.ShiftBands
 */
class ShiftBands extends Component {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.shift.ShiftBands',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['shift-bands'],
        /**
         * @member {Array} domListeners Configures dom listeners for shift bands.
         */
        domListeners:[{click:'onSelection',delegate:'.shift-band-select'}],
        /**
         * @member {*} selected Configures selected for shift bands.
         * @reactive
         */
        selected_:null,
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
        if (value) this.renderBands();
    }

    /**
     * @summary After set selected for this shift bands.
     */
    afterSetSelected() {if (this.mounted) this.renderBands()}

    /**
     * @summary After set snapshot for this shift bands.
     */
    afterSetSnapshot() {if (this.mounted) this.renderBands()}

    /**
     * @summary On selection for this shift bands.
     * @param {Object} options Inputs for this operation.
     */
    onSelection({target,path}) {
        let action = target?.data?.action??path?.find(row=>row.data?.action)?.data.action;
        if (action) this.fire('workSelected',{id:action});
    }

    /**
     * @summary Render bands for this shift bands.
     */
    renderBands() {
        let me = this;
        let s  = me.snapshot;
        if(!s) return;
        let rows = workQueue(s);
        me.vdom.cn=[
            d('shift-band-head',d('',e({tag: 'span',cls: 'eyebrow',content: 'ACCESS / RESOURCE PLAN'}),e({tag: 'h2',cls: '',content: 'Tide windows'})),
              d('shift-legend',e({tag: 'span',cls: 'access-key',content: 'Access'}),e({tag: 'span',cls: 'booking-key',content: 'Booking'}),e({tag: 'span',cls: 'clock-key',content: 'Now'}))),
            d('shift-band-axis',e({tag: 'span',cls: '', content: 'Station'}),d('shift-axis-inner',
                ...[450,480,510,540,570,600].map(n=>e({tag: 'time',cls: '',content: fmtTime(n),attrs: {style:{left:ShiftBandsLogic.track(n)}}})))),
            ...rows.map(row=>{
                let station   = byStation(row.station);
                let selection = btn({label: row.station,action: row.id,cls: 'shift-band-select'+(row.id===me.selected?' selected':''),attrs: {'aria-label':'Select '+station.name,'aria-pressed':String(row.id===me.selected)}});
                return d('shift-band-row',selection,d('shift-track',
                    ...[480,510,540,570].map(n=>e({tag: 'span',cls: 'shift-tick',content: '',attrs: {style:{left:ShiftBandsLogic.track(n)},'aria-hidden':'true'}})),
                    ShiftBandsLogic.band({from: row.start,to: row.end,cls: 'shift-access',attrs: {role:'img','aria-label':station.name+' access '+fmtTime(row.start)+' to '+fmtTime(row.end)}}),
                    row.booking?ShiftBandsLogic.band({from: row.booking.start,to: row.booking.end,cls: 'shift-booking'+(row.needsReplan?' warning':'')+(row.booking.pinned?' pinned':''),attrs: {
                        role:'img','aria-label':'Booked '+fmtTime(row.booking.start)+' to '+fmtTime(row.booking.end)+(row.needsReplan?', needs replanning':'')
                    }}):null,
                    e({tag: 'span',cls: 'shift-needle',content: '',attrs: {style:{left:ShiftBandsLogic.track(s.minute)},'aria-hidden':'true'}})));
            }),
            d('shift-disruptions',...definition(s.scenario).disruptions.map(change=>e({tag: 'span',cls: s.disruptions.includes(change.id)?'seen':'forecast',content: fmtTime(change.at)+'  '+change.title})))
        ];
        me.update();
    }
}
export default Neo.setupClass(ShiftBands);

export {start, end};
