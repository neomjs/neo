
import Container from '../../../../src/container/Base.mjs';

import Shift       from '../../shift/Shift.mjs';
import ShiftLedger from '../../shift/ShiftLedger.mjs';

import CrewScheduler       from './CrewScheduler.mjs';
import Projection          from './Projection.mjs';
import RelaySchedulerLogic from './RelaySchedulerLogic.mjs';
import MoveDraft           from './MoveDraft.mjs';

/** @summary Owns the operations for RelayScheduler. */

class RelayScheduler extends Container {
    static config={
        /**
         * @member {String} className
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.RelayScheduler',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-relay-scheduler'],
        /** @member {Function} getWatchState Resolves the originating Watchroom even after a cross-window move. */
        getWatchState: null,
        /**
         * @member {Array} items Child components or their declarative configs.
         */
        items:[{module:MoveDraft,flex:'none'},{module:CrewScheduler,flex:1,
            listeners:{visitPick:'up.chooseVisit',proposeMove:'up.stage'}}],
        /**
         * @member {Object} layout Layout used by the child views.
         */
        layout:{ntype:'vbox',align:'stretch'},
        /**
         * @member {String} visitId The selected visit; changes refresh the projection.
         * @reactive
         */
        visitId_:'j-oxy'

    };
    /**
     * @returns {Object|undefined} The single draft slot owned by the originating Watchroom.
     * @summary The provider replaces a whole slot; it never merges fields from a discarded draft.
     */
    get draft() {return this.getWatchState()?.getData('watchroomDraft')?.[0]}
    /**
     * @returns {String} The reason currently typed into that draft.
     */
    get reason() {return this.getWatchState()?.getData('watchroomReason') ?? ''}

    notice='';
    busy=false;
    /**
     * @summary File only a validated draft from a locally saved watch, then clear the shared slot.
     * @param {String} action Action identifier from a visible control.
     */
    async act(action){
        let me = this;

        if(me.busy)return;
        if(action==='open'){
            let row = Shift.workQueue(ShiftLedger.snapshot).find(row => row.id === me.getWatchState().getData('watchroomVisit'));
            if(row?.booking)me.stage({id:row.id,crew:row.booking.crew,start:row.booking.start+5});
        }
        if (action === 'discard') {
            me.getWatchState().setDataAtSameLevel({watchroomDraft: [], watchroomReason: ''});
            me.notice = '';
            me.paint()
        }
        if(action!=='file'||!me.draft||ShiftLedger.storage!=='local'||me.reason.trim().length<12)return;
        let d = me.draft, guard=me.validate(d);
        if(!guard.ok){me.notice=guard.detail;me.paint();return}
        me.busy=true;me.paint();
        try{
            let r = await ShiftLedger.commit({...RelaySchedulerLogic.decision(d),expectedWatch:d.watch,expectedScenario:d.scenario,reason:me.reason.trim()});
            if (r.ok) {
                me.getWatchState().setDataAtSameLevel({watchroomDraft: [], watchroomReason: ''});
                me.notice = 'Move filed at R' + r.state.revision + '.'
            }
            else me.notice=r.detail;
        }finally{me.busy=false;me.paint()}
    }

    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v
     * @param {*} o Previous mounted value.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v)this.paint()}

    /**
     * @summary Updates the projection for the newly selected visit.
     * @param {String} id Stable item identifier.
     */
    afterSetVisitId(id){
        let me = this;
        if(me.items?.[1])me.items[1].visitId=id;me.paint()}

    /**
     * @param {Object} options
     */
    chooseVisit({id}) {this.getWatchState().setDataAtSameLevel({watchroomVisit: id})}

    /**
     * @summary Replace the draft slot whole so detached panes cannot merge obsolete fields.
     * @param {String} field Name of the edited draft field.
     * @param {*}      value Proposed crew, start time, or reason.
     */
    edit(field,value){
        let me = this;

        if(!me.draft||me.busy)return;
        if (field === 'crew' && RelaySchedulerLogic.crewName(value)) {
            me.getWatchState().setDataAtSameLevel({watchroomDraft: [{...me.draft, crew: value}]})
        }
        if (field === 'start' && RelaySchedulerLogic.readTime(value) !== null) {
            me.getWatchState().setDataAtSameLevel({watchroomDraft: [{...me.draft, start: RelaySchedulerLogic.readTime(value)}]})
        }
        if (field === 'reason') {
            me.getWatchState().setDataAtSameLevel({watchroomReason: String(value ?? '')})
        }
        me.paint();
    }


    /**
     * @summary Attaches the listeners needed by this view.
     */
    onAfterConstructed(){
        let me = this;

        super.onAfterConstructed();
        me.observeConfig(ShiftLedger,'snapshot',()=>me.paint());
        me.observeConfig(ShiftLedger,'storage',()=>me.paint());
    }

    /**
     * @summary Updates the rendered projection from the current inputs.
     */
    paint(){if(this.mounted)this.items[0]?.paint()}

    /**
     * @summary Record the committed watch and revision with the proposed slot; do not move the booking yet.
     * @param {Object} options Visit identifier, crew identifier and proposed UTC start minute.
     */
    stage({id,crew,start}){
        let me = this;

        if(me.busy)return;
        let s = ShiftLedger.snapshot,row=Projection.project(s).find(row=>row.id===id);
        if(!row||!Number.isInteger(start))return;
        me.chooseVisit({id});
        me.getWatchState().setDataAtSameLevel({
            watchroomDraft : [{id, crew, start, watch: s.watch, revision: s.revision, scenario: s.scenario, title: row.title, before: row.booked}],
            watchroomReason: ''
        });
        me.notice = '';
        me.paint();
    }

    /**
     * @summary Reject stale drafts before previewing the command without a journal write.
     * @param {Object} draft Proposed change pinned to a watch and revision.
     */
    validate(draft){
        let s = ShiftLedger.snapshot;
        if(draft.watch!==s.watch||draft.scenario!==s.scenario||draft.revision!==s.revision)
            return {ok:false,detail:'The watch changed. Discard this draft and review the current booking.'};
        return Shift.applyCommand(s,{...RelaySchedulerLogic.decision(draft),reason:'Preview only, not a journal entry.'});
    }
}
export default Neo.setupClass(RelayScheduler);
