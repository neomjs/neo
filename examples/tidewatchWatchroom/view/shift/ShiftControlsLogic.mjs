import WatchroomBase     from '../../../../src/core/Base.mjs';
import Scenario, {crews} from '../../shift/Scenario.mjs';
import Mission           from '../../model/Mission.mjs';
import Views             from '../Views.mjs';

/** @summary Shift Controls Logic for the Tidewatch Watchroom. */
class ShiftControlsLogic extends WatchroomBase {
    static config = {
        /**
         * @member {String} className
         */
        className: 'Neo.examples.tidewatchWatchroom.view.shift.ShiftControlsLogic'
    };

    /**
     * @param {*} name
     * @param {*} bits
     */
    static panel(name, ...bits) {return (Views.e({tag: 'section',cls: 'shift-panel',content: [Views.e({tag: 'h2',cls: '',content: name}),...bits]}))}

    /**
     * @param {*} text
     */
    static say(text) {return (Views.e({tag: 'p',cls: 'shift-muted',content: text}))}

    /**
     * @param {String} id Stable item identifier.
     */
    static name(id) {return (Mission.byStation(id)?.name??id)}


    /**
     * @param {String} id Stable item identifier.
     */
    static formatCrew(id) {return (crews.find(c=>c.id===id)?.name??'No crew')}

    /**
     * @param {String} id Stable item identifier.
     * @param {*} min
     */
    static when(id, min) {return (id+' · '+Scenario.fmtTime(min))}

    /**
     * @param {Object} options
     */
    static cue({label, text, tone=''}) {return (Views.d('shift-cue '+tone,Views.e({tag: 'strong',cls: '',content: label}),ShiftControlsLogic.say(text)))}

    /**
     * @param {*} nodes
     * @param {Object} options
     */
    static stampActions(nodes, {watch,revision,scenario}) {
        for (let node of nodes) {
            if (node.data?.action) Object.assign(node.data,{watch,revision,scenario});
            if (node.cn) ShiftControlsLogic.stampActions(node.cn,{watch,revision,scenario});
        }
    }

    /**
     * @param {Object} options
     */
    static dispatchCue({row, s, slots}) {
        if (row.problem) return ShiftControlsLogic.cue({label: 'Replan this visit',text: row.problem+(row.booking.pinned?' Release the pin before choosing a replacement.':' Choose a new slot.'),tone: 'warning'});
        if (row.status==='unplanned') return slots.length?
            ShiftControlsLogic.cue({label: 'Book a qualified crew',text: 'Suggested slots fit the access window and the crew’s other bookings.'}):
            ShiftControlsLogic.cue({label: 'No eligible slot',text: 'No qualified and available crew fits the remaining access window. Check another visit or carry this one with a reason.',tone: 'warning'});
        if (row.status==='planned') return ShiftControlsLogic.cue({label: s.minute===row.booking.start?'Ready to dispatch':'Wait for the booked start',
            text: s.minute===row.booking.start?'The field handset will pick up this visit as soon as you dispatch.':'Dispatch at '+Scenario.fmtTime(row.booking.start)+'; moving past that time makes the booking stale.'});
        if (row.status==='field') return ShiftControlsLogic.cue({label: 'Crew in the field',text: 'Use the Field view to record observations and return the crew.'});
        if (row.status==='carried') return ShiftControlsLogic.cue({label: 'Passed to the next watch',text: row.carryReason});
        return ShiftControlsLogic.cue({label: 'Visit returned',text: 'Field observations are preserved in Signals and Replay.'});
    }
}
Neo.setupClass(ShiftControlsLogic);

export default ShiftControlsLogic;
