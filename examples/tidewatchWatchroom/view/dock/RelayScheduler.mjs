
import Container from '../../../../src/container/Base.mjs';

import {applyCommand,workQueue} from '../../shift/Shift.mjs';
import ShiftLedger              from '../../shift/ShiftLedger.mjs';

import CrewScheduler       from './CrewScheduler.mjs';
import {project}           from './Projection.mjs';
import RelaySchedulerLogic from './RelaySchedulerLogic.mjs';
import MoveDraft           from './MoveDraft.mjs';

/** @summary Owns the operations for RelayScheduler. */

class RelayScheduler extends Container {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.RelayScheduler',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-relay-scheduler'],
        /**
         * @member {Array} items Child components or their declarative configs.
         */
        items:[{module:MoveDraft,flex:'none'},{module:CrewScheduler,flex:1,
            listeners:{visitPick:'up.forwardVisit',proposeMove:'up.stage'}}],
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
    draft=null;
    reason='';
    notice='';
    busy=false;
    /**
     * @summary Act for this relay scheduler.
     * @param {*} action The action used by this operation.
     */
    async act(action){
        let me = this;

        if(me.busy)return;
        if(action==='open'){
            let row = workQueue(ShiftLedger.snapshot).find(row=>row.id===me.visitId);
            if(row?.booking)me.stage({id:row.id,crew:row.booking.crew,start:row.booking.start+5});
        }
        if(action==='discard'){me.set({
            draft : null,
            reason: '',
            notice: ''
        });me.paint()}
        if(action!=='file'||!me.draft||ShiftLedger.storage!=='local'||me.reason.trim().length<12)return;
        let d = me.draft, guard=me.validate(d);
        if(!guard.ok){me.notice=guard.detail;me.paint();return}
        me.busy=true;me.paint();
        try{
            let r = await ShiftLedger.commit({...RelaySchedulerLogic.decision(d),expectedWatch:d.watch,expectedScenario:d.scenario,reason:me.reason.trim()});
            if(r.ok){me.set({
                draft : null,
                notice: 'Move filed at R'+r.state.revision+'.',
                reason: ''
            });}
            else me.notice=r.detail;
        }finally{me.busy=false;me.paint()}
    }

    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v The v used by this operation.
     * @param {*} o The o used by this operation.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v)this.paint()}

    /**
     * @summary Updates the projection for the newly selected visit.
     * @param {*} id The id used by this operation.
     */
    afterSetVisitId(id){
        let me = this;
        if(me.items?.[1])me.items[1].visitId=id;me.paint()}

    /**
     * @summary Edit for this relay scheduler.
     * @param {*} field The field used by this operation.
     * @param {*} value The value used by this operation.
     */
    edit(field,value){
        let me = this;

        if(!me.draft||me.busy)return;
        if(field==='crew'&&RelaySchedulerLogic.crewName(value))me.draft.crew=value;
        if(field==='start'&&RelaySchedulerLogic.readTime(value)!==null)me.draft.start=RelaySchedulerLogic.readTime(value);
        if(field==='reason')me.reason=String(value??'');
        me.paint();
    }

    /**
     * @summary Forward visit for this relay scheduler.
     * @param {Object} options Inputs for this operation.
     */
    forwardVisit({id}){this.fire('visitPick',{id})}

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
     * @summary Stage for this relay scheduler.
     * @param {Object} options Inputs for this operation.
     */
    stage({id,crew,start}){
        let me = this;

        if(me.busy)return;
        let s = ShiftLedger.snapshot,row=project(s).find(row=>row.id===id);
        if(!row||!Number.isInteger(start))return;
        me.fire('visitPick',{id});
        me.set({
            draft : {id,crew,start,watch:s.watch,revision:s.revision,scenario:s.scenario,title:row.title,before:row.booked},
            reason: '',
            notice: ''
        });
        me.paint();
    }

    /**
     * @summary Validate for this relay scheduler.
     * @param {*} draft The draft used by this operation.
     */
    validate(draft){
        let s = ShiftLedger.snapshot;
        if(draft.watch!==s.watch||draft.scenario!==s.scenario||draft.revision!==s.revision)
            return {ok:false,detail:'The watch changed. Discard this draft and review the current booking.'};
        return applyCommand(s,{...RelaySchedulerLogic.decision(draft),reason:'Preview only, not a journal entry.'});
    }
}
export default Neo.setupClass(RelayScheduler);
