import WatchroomBase    from '../../../../src/core/Base.mjs';
import {crews, fmtTime} from '../../shift/Scenario.mjs';
import {byStation}      from '../../model/Mission.mjs';
import {d, e}           from '../Views.mjs';

/** @summary Shift Controls Logic for the Tidewatch Watchroom. */
class ShiftControlsLogic extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.view.shift.ShiftControlsLogic'
    };

    /**
     * @summary panel for this Watchroom module.
     * @param {*} name The name used by this operation.
     * @param {*} bits The bits used by this operation.
     */
    static panel(name, ...bits) {return (e({tag: 'section',cls: 'shift-panel',content: [e({tag: 'h2',cls: '',content: name}),...bits]}))}

    /**
     * @summary say for this Watchroom module.
     * @param {*} text The text used by this operation.
     */
    static say(text) {return (e({tag: 'p',cls: 'shift-muted',content: text}))}

    /**
     * @summary name for this Watchroom module.
     * @param {*} id The id used by this operation.
     */
    static name(id) {return (byStation(id)?.name??id)}

    /**
     * @summary status for this Watchroom module.
     * @param {*} row The row used by this operation.
     */
    static status(row) {return (row.needsReplan?'Needs replan':row.status)}

    /**
     * @summary format Crew for this Watchroom module.
     * @param {*} id The id used by this operation.
     */
    static formatCrew(id) {return (crews.find(c=>c.id===id)?.name??'No crew')}

    /**
     * @summary when for this Watchroom module.
     * @param {*} id The id used by this operation.
     * @param {*} min The min used by this operation.
     */
    static when(id, min) {return (id+' · '+fmtTime(min))}

    /**
     * @summary cue for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.label The label used by this operation.
     * @param {*} options.text The text used by this operation.
     * @param {*} options.tone The tone used by this operation.
     */
    static cue({label, text, tone=''}) {return (d('shift-cue '+tone,e({tag: 'strong',cls: '',content: label}),ShiftControlsLogic.say(text)))}

    /**
     * @summary stamp Actions for this Watchroom module.
     * @param {*} nodes The nodes used by this operation.
     * @param {Object} options Inputs for this operation.
     */
    static stampActions(nodes, {watch,revision,scenario}) {
        for (let node of nodes) {
            if (node.data?.action) Object.assign(node.data,{watch,revision,scenario});
            if (node.cn) ShiftControlsLogic.stampActions(node.cn,{watch,revision,scenario});
        }
    }

    /**
     * @summary row Instrument for this Watchroom module.
     * @param {*} id The id used by this operation.
     */
    static rowInstrument(id) {return (d('shift-cue',e({tag: 'strong',cls: '',content: id+' custody required'}),ShiftControlsLogic.say('Office calibration and checkout must match this crew. The journal keeps the proof.'),
    e({tag: 'a',cls: 'tw-action quiet shift-work-link',content: 'Open equipment custody',attrs: {href:'#/office/custody/'+id}})))}

    /**
     * @summary dispatch Cue for this Watchroom module.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.row The row used by this operation.
     * @param {*} options.s The s used by this operation.
     * @param {*} options.slots The slots used by this operation.
     */
    static dispatchCue({row, s, slots}) {
        if (row.problem) return ShiftControlsLogic.cue({label: 'Replan this visit',text: row.problem+(row.booking.pinned?' Release the pin before choosing a replacement.':' Choose a new slot.'),tone: 'warning'});
        if (row.status==='unplanned') return slots.length?
            ShiftControlsLogic.cue({label: 'Book a qualified crew',text: 'Suggested slots fit the access window and the crew’s other bookings.'}):
            ShiftControlsLogic.cue({label: 'No eligible slot',text: 'No qualified and available crew fits the remaining access window. Check another visit or carry this one with a reason.',tone: 'warning'});
        if (row.status==='planned') return ShiftControlsLogic.cue({label: s.minute===row.booking.start?'Ready to dispatch':'Wait for the booked start',
            text: s.minute===row.booking.start?'The field handset will pick up this visit as soon as you dispatch.':'Dispatch at '+fmtTime(row.booking.start)+'; moving past that time makes the booking stale.'});
        if (row.status==='field') return ShiftControlsLogic.cue({label: 'Crew in the field',text: 'Use the Field view to record observations and return the crew.'});
        if (row.status==='carried') return ShiftControlsLogic.cue({label: 'Passed to the next watch',text: row.carryReason});
        return ShiftControlsLogic.cue({label: 'Visit returned',text: 'Field observations are preserved in Signals and Replay.'});
    }
}
Neo.setupClass(ShiftControlsLogic);

export default ShiftControlsLogic;
