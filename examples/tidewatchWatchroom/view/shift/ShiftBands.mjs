import Component       from '../../../../src/component/Base.mjs';
import Scenario        from '../../shift/Scenario.mjs';
import Shift           from '../../shift/Shift.mjs';
import Mission         from '../../model/Mission.mjs';
import Views           from '../Views.mjs';
import ShiftBandsLogic from './ShiftBandsLogic.mjs';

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
         * @member {String} className
         */
        className:'Neo.examples.tidewatchWatchroom.view.shift.ShiftBands',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['shift-bands'],
        /**
         * @member {Array} domListeners
         */
        domListeners:[{click:'onSelection',delegate:'.shift-band-select'}],
        /**
         * @member {*} selected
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
     * @param {*} value
     * @param {*} oldValue Previous config value.
     */
    afterSetMounted(value,oldValue) {
        super.afterSetMounted(value,oldValue);
        if (value) this.renderBands();
    }

    /**
     * @summary Update the selected access row only while mounted.
     */
    afterSetSelected() {if (this.mounted) this.renderBands()}

    /**
     * @summary Redraw the access and booking bands when a committed snapshot arrives.
     */
    afterSetSnapshot() {if (this.mounted) this.renderBands()}

    /**
     * @param {Object} options Click target and ancestor path carrying a visit ID.
     */
    onSelection({target,path}) {
        let action = target?.data?.action??path?.find(row=>row.data?.action)?.data.action;
        if (action) this.fire('workSelected',{id:action});
    }

    /**
     * @summary Plot access, booked time, and the watch clock on the same UTC axis.
     */
    renderBands() {
        let me = this;
        let s  = me.snapshot;
        if(!s) return;
        let rows = Shift.workQueue(s);
        me.vdom.cn=[
            Views.d('shift-band-head',Views.d('',Views.e({tag: 'span',cls: 'eyebrow',content: 'ACCESS / RESOURCE PLAN'}),Views.e({tag: 'h2',cls: '',content: 'Tide windows'})),
              Views.d('shift-legend',Views.e({tag: 'span',cls: 'access-key',content: 'Access'}),Views.e({tag: 'span',cls: 'booking-key',content: 'Booking'}),Views.e({tag: 'span',cls: 'clock-key',content: 'Now'}))),
            Views.d('shift-band-axis',Views.e({tag: 'span',cls: '', content: 'Station'}),Views.d('shift-axis-inner',
                ...[450,480,510,540,570,600].map(n=>Views.e({tag: 'time',cls: '',content: Scenario.fmtTime(n),attrs: {style:{left:ShiftBandsLogic.track(n)}}})))),
            ...rows.map(row=>{
                let station   = Mission.byStation(row.station);
                let selection = Views.btn({label: row.station,action: row.id,cls: 'shift-band-select'+(row.id===me.selected?' selected':''),attrs: {'aria-label':'Select '+station.name,'aria-pressed':String(row.id===me.selected)}});
                return Views.d('shift-band-row',selection,Views.d('shift-track',
                    ...[480,510,540,570].map(n=>Views.e({tag: 'span',cls: 'shift-tick',content: '',attrs: {style:{left:ShiftBandsLogic.track(n)},'aria-hidden':'true'}})),
                    ShiftBandsLogic.band({from: row.start,to: row.end,cls: 'shift-access',attrs: {role:'img','aria-label':station.name+' access '+Scenario.fmtTime(row.start)+' to '+Scenario.fmtTime(row.end)}}),
                    row.booking?ShiftBandsLogic.band({from: row.booking.start,to: row.booking.end,cls: 'shift-booking'+(row.needsReplan?' warning':'')+(row.booking.pinned?' pinned':''),attrs: {
                        role:'img','aria-label':'Booked '+Scenario.fmtTime(row.booking.start)+' to '+Scenario.fmtTime(row.booking.end)+(row.needsReplan?', needs replanning':'')
                    }}):null,
                    Views.e({tag: 'span',cls: 'shift-needle',content: '',attrs: {style:{left:ShiftBandsLogic.track(s.minute)},'aria-hidden':'true'}})));
            }),
            Views.d('shift-disruptions',...Scenario.definition(s.scenario).disruptions.map(change=>Views.e({tag: 'span',cls: s.disruptions.includes(change.id)?'seen':'forecast',content: Scenario.fmtTime(change.at)+'  '+change.title})))
        ];
        me.update();
    }
}
export default Neo.setupClass(ShiftBands);

export {start, end};
