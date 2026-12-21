
import Container                             from '../../../../src/container/Base.mjs';
import ShiftLedger                           from '../../shift/ShiftLedger.mjs';
import {makeProof}                           from '../../shift/DecisionProof.mjs';
import {breakwater}                          from '../../shift/Scenario.mjs';
import {forecastSpan, tidePlans, validCrest} from '../../shift/TideModel.mjs';

import EstuaryCanvas from './EstuaryCanvas.mjs';

import BreakwaterControls from './BreakwaterControls.mjs';

/** @summary Owns the operations for BreakwaterRoom. */

const choices = {marsh:['A','Protect the sample','Take Heron to Sedge before access closes.'],weir:['B','Keep the inspection','Leave Heron on the weir; hand over the missing evidence.']};
const names   = {'s-dup':'Sedge sample','w-ins':'Weir inspection'};
const shifts  = [['10:00 reference',600],['40 min early',560],['60 min early',540]];

/**
 * @summary Owns breakwater room in the Tidewatch Watchroom.
 * @class Neo.examples.tidewatchWatchroom.view.shift.BreakwaterRoom
 */
class BreakwaterRoom extends Container {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.shift.BreakwaterRoom',
        /**
         * @member {Boolean} active Whether this view is currently active.
         * @reactive
         */
        active_:false,
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['breakwater-room'],
        /**
         * @member {Array} items Child components or their declarative configs.
         */
        items:[
            {module:EstuaryCanvas,reference:'tide-waterline',cls:['breakwater-waterline'],hidden:true},
            {module:BreakwaterControls,reference:'breakwater-controls'}
        ],
        /**
         * @member {*} live Configures live for breakwater room.
         * @reactive
         */
        live_:null,
        /**
         * @member {Boolean} ready Configures ready for breakwater room.
         * @reactive
         */
        ready_:false,
        /**
         * @member {*} storage Configures storage for breakwater room.
         * @reactive
         */
        storage_:null
    };
    crest=560;
    base=null;
    priority=null;
    reason='';
    prediction=null;
    message='';
    busy=false;
    stopped=false;
    previewTime=524;
    playing=false;
    timer=null;
    /**
     * @summary Stale for this breakwater room.
     */
    get stale(){
        let me = this;
        return me.base&&me.live&&(me.live.revision!==me.base.revision||me.live.watch!==me.base.watch||me.live.scenario!==me.base.scenario)}

    /**
     * @summary Act for this breakwater room.
     * @param {*} action The action used by this operation.
     */
    async act(action) {
        let me = this;

        if(action==='pop')return Neo.Main.windowOpen({url:'#/breakwater',windowId:me.windowId,windowName:'tidewatch-breakwater',windowFeatures:'popup,width=1120,height=900'});
        if(action==='play'&&me.prediction)return me.toggleRehearsal();
        if(action==='cutoff'&&me.prediction?.access[0])return me.seekTime(me.prediction.access[0].after);
        if(action==='motion'){me.stopped=!me.stopped;me.refresh();return}
        if(me.busy||!action)return;
        if(action==='proof-file'&&me.live?.forecast?.priority&&me.storage==='local'){
            me.busy=true;me.refresh();
            try{
                let live    = me.live, content=await me.trap(makeProof(live)),
                      addon = await me.trap(Neo.currentWorker.getAddon('FileDownload',me.windowId));
                await me.trap(addon.saveText({content,fileName:'breakwater-watch-'+live.watch+'-decision.json',mimeType:'application/json',windowId:me.windowId}));
                me.message='Decision proof saved. Open it in Review a proof, even from a fresh profile.';
            }catch(error){
                if(error===Neo.isDestroyed||me.isDestroyed)return;
                me.message='The decision proof could not be exported.';
            }
            me.busy=false;me.refresh();
        } else if(action==='begin'&&me.ready){
            me.busy=true;me.refresh();
            let r = await ShiftLedger.selectExercise(breakwater);
            if(me.isDestroyed)return;
            me.busy=false;me.message=r.ok?'Breakwater watch initialized. The 40-minute-early crest is a draft until released.':r.detail;
            me.refresh();
        } else if(action==='rebase'){
            me.set({
                base    : me.live,
                priority: null,
                message : 'Draft rebased. Review a plan again before release.'
            });
            me.evaluate();me.refresh();
        } else if(action.startsWith('crest:')){
            me.setCrest(Number(action.split(':')[1]));
        } else if(action.startsWith('select:')&&!me.stale){
            let priority = action.split(':')[1];
            if(me.prediction?.plans.some(p=>p.priority===priority)){me.priority=priority;me.message='';me.refresh()}
        } else if(action==='commit'&&me.base&&me.priority&&!me.stale&&me.storage==='local'){
            if(me.reason.trim().length<12){me.message='Add a decision reason of at least 12 characters.';me.refresh();return}
            me.busy=true;me.message='';me.refresh();
            let r = await ShiftLedger.commit({type:'adopt-tide-plan',crest:me.crest,priority:me.priority,reason:me.reason,
                baseRevision:me.base.revision,expectedRevision:me.base.revision,expectedWatch:me.base.watch,expectedScenario:breakwater});
            if(r.ok)await ShiftLedger.saveQueue;
            if(me.isDestroyed)return;
            me.busy=false;
            if(r.ok){
                me.set({
                    base    : ShiftLedger.snapshot,
                    priority: null,
                    reason  : ''
                });me.evaluate();
                me.message=ShiftLedger.storage==='local'?'Plan released and saved. Dispatch, Field and Replay share revision '+me.base.revision+'.':
                    'The plan changed in this session, but local storage could not confirm the write.';
            }else me.message=r.detail;
            me.refresh();
        }
    }

    /**
     * @summary Synchronizes the active view and its observers.
     * @param {*} active The active used by this operation.
     */
    afterSetActive(active){
        let me = this;
        if(!active)me.stopRehearsal();if(me.mounted)me.refresh()}

    /**
     * @summary After set live for this breakwater room.
     * @param {*} s The s used by this operation.
     * @param {*} old The old used by this operation.
     */
    afterSetLive(s,old){
        let me = this;

        if(!old||s?.scenario!==old.scenario||s?.watch!==old.watch){
            me.stopRehearsal();
            me.set({
                base    : s?.scenario===breakwater?s:null,
                priority: null,
                reason  : '',
                message : '',
                crest   : s?.forecast?.priority?s.forecast.crest:560
            });
            me.evaluate();
        }
        if(me.mounted)me.refresh();
    }

    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} value The value used by this operation.
     * @param {*} old The old used by this operation.
     */
    afterSetMounted(value,old){super.afterSetMounted(value,old);if(value){this.evaluate();this.refresh()}}

    /**
     * @summary After set ready for this breakwater room.
     */
    afterSetReady(){if(this.mounted)this.refresh()}

    /**
     * @summary After set storage for this breakwater room.
     */
    afterSetStorage(){if(this.mounted)this.refresh()}

    /**
     * @summary Releases resources owned by this component.
     * @param {*} args The args used by this operation.
     */
    destroy(...args){this.stopRehearsal();super.destroy(...args)}

    /**
     * @summary Evaluate for this breakwater room.
     */
    evaluate(){
        let me = this;
        me.prediction=me.base?tidePlans(me.base,me.crest):null}

    /**
     * @summary Refresh for this breakwater room.
     */
    refresh(){
        let me = this;

        let water = me.getReference('tide-waterline'), controls=me.getReference('breakwater-controls'),
              p   = me.prediction?.access[0];
        water?.set({hidden:!p,suspended:!me.active||me.stopped,...(p?{scene:{kind:'tide',
            baseline:me.prediction.oldCrest,crest:me.crest,closure:p.after,baselineClosure:p.before,
            minute:me.previewTime,revision:me.base.revision,flow:1}}:{})});
        controls?.paint();
    }

    /**
     * @summary Seek time for this breakwater room.
     * @param {*} value The value used by this operation.
     */
    seekTime(value){
        let me = this;

        if(!Number.isInteger(value)||value<forecastSpan.start||value>forecastSpan.end)return;
        me.stopRehearsal();
        me.previewTime=value;
        me.refresh();
    }

    /**
     * @summary Set crest for this breakwater room.
     * @param {*} value The value used by this operation.
     */
    setCrest(value){
        let me = this;

        if(!me.base||me.busy||!validCrest(value)||me.crest===value||me.live?.handoff)return;
        me.crest=value;
        me.evaluate();
        if(me.priority==='marsh'&&me.prediction?.plans[0]?.ops.some(op=>op.id==='s-dup'&&op.kind==='carry'))me.priority=null;
        me.refresh();
    }

    /**
     * @summary Stop rehearsal for this breakwater room.
     */
    stopRehearsal(){
        let me = this;

        if(me.timer!==null)clearTimeout(me.timer);
        me.timer=null;
        me.playing=false;
    }

    /**
     * @summary Toggle rehearsal for this breakwater room.
     */
    toggleRehearsal(){
        let me = this;

        if(me.playing){me.stopRehearsal();me.refresh();return}
        if(me.previewTime>=forecastSpan.end)me.previewTime=forecastSpan.start;
        me.playing=true;
        let step = ()=>{
            if(me.isDestroyed||!me.mounted||!me.active){me.stopRehearsal();return}
            me.previewTime=Math.min(forecastSpan.end,me.previewTime+1);
            if(me.previewTime>=forecastSpan.end)me.stopRehearsal();else me.timer=setTimeout(step,150);
            me.refresh();
        };
        me.timer=setTimeout(step,150);
        me.refresh();
    }
}
export default Neo.setupClass(BreakwaterRoom);

export {choices, names, shifts};
