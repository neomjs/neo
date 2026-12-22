
import Container                                from '../../../../src/container/Base.mjs';
import StationDirectory, {stations}             from '../../model/StationDirectory.mjs';
import Scenario, {stormglass}                   from '../../shift/Scenario.mjs';
import Shift                                    from '../../shift/Shift.mjs';
import ShiftLedger                              from '../../shift/ShiftLedger.mjs';
import StormModel, {defaultWeather, stormPaths} from '../../shift/StormModel.mjs';

import EstuaryCanvas from './EstuaryCanvas.mjs';

import StormControls from './StormControls.mjs';

/** @summary Owns the operations for StormRoom. */

const names      = Object.fromEntries(Scenario.definition(stormglass).mission.map(({id,station})=>[id,StationDirectory.site(station).name]));
const objectives = {protect:['Shield the plan','Most visits survive the worst path.'],deliver:['Fill today’s board','Most work under the chosen filing conditions.'],hold:['Keep commitments','Move the fewest existing bookings.']};

/**
 * @summary Plans a forecast response without mutating the committed watch until release.
 * @class Neo.examples.tidewatchWatchroom.view.shift.StormRoom
 */
class StormRoom extends Container{
    static config={
        /**
         * @member {String} className
         */
        className:'Neo.examples.tidewatchWatchroom.view.shift.StormRoom',
        /**
         * @member {Boolean} active Whether this view is currently active.
         * @reactive
         */
        active_:false,
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['storm-room'],
        /**
         * @member {*} focusedStation
         * @reactive
         */
        focusedStation_:null,
        /**
         * @member {Array} items Child components or their declarative configs.
         */
        items:[{module:EstuaryCanvas,reference:'front',cls:['storm-canvas'],hidden:true},
            {module:StormControls,reference:'storm-controls'}],
        /**
         * @member {*} live
         * @reactive
         */
        live_:null,
        /**
         * @member {Boolean} ready
         * @reactive
         */
        ready_:false,
        /**
         * @member {*} storage
         * @reactive
         */
        storage_:null,
        /**
         * @member {Boolean} wall
         * @reactive
         */
        wall_:false
    };
    base=null;
    draft=null;
    inspected=null;
    inspectId=null;
    goal='protect';
    editId=null;
    edit=null;
    invalidTime=null;
    weather={...defaultWeather,lead:5};
    reason='';
    busy=false;
    still=false;
    notice='';
    /**
     * @summary Stale for this storm room.
     */
    get stale(){
        let me = this;
        return me.base&&me.live&&(me.live.revision!==me.base.revision||me.live.watch!==me.base.watch||me.live.scenario!==me.base.scenario)}

    /**
     * @summary Adjusted for this storm room.
     */
    get adjusted(){
        let me = this;

        let p = me.draft?.plans.find(q=>q.goal===me.goal);
        return (me.base&&StormModel.adjustStorm({s: me.base,w: me.weather,plan: p,edit: me.edit}))??null;
    }

    /**
     * @summary Wall score for this storm room.
     */
    get wallScore(){
        if(this.live?.scenario!==stormglass)return null;
        let state = this.live,slots=Object.fromEntries(Object.entries(state.tasks).map(([id,t])=>[id,['planned','field'].includes(t.status)?t.booking:null]));
        return {slots,score:StormModel.assessStorm({s: state,slots,w: state.weather})};
    }

    /**
     * @summary Wall look for this storm room.
     */
    get wallLook(){return this.inspected}

    /**
     * @summary Act for this storm room.
     * @param {String} action Action identifier from a visible control.
     */
    async act(action){
        let me = this;

        if(!action)return;
        if(action==='bridge')return Neo.Main.windowOpen({url:'#/dock',windowId:me.windowId,
            windowName:'tidewatch-bridge',windowFeatures:'popup,width=1120,height=900'});
        if(action==='wall')return Neo.Main.windowOpen({url:'#/storm-wall',windowId:me.windowId,windowName:'tidewatch-storm-wall',windowFeatures:'popup,width=1000,height=860'});
        if(action==='still'){me.still=!me.still;me.refresh();return}
        if(action.startsWith('jump:')){
            let suffix = action.slice(5);
            if(['radar','resolution','timeline','publish'].includes(suffix))return Neo.main.DomAccess.scrollIntoView({
                querySelector:'.storm-room .storm-'+(suffix==='radar'?'radar-head':suffix),behavior:'auto',windowId:me.windowId});
        }
        if(action.startsWith('path:')){me.inspected=action.slice(5);me.inspectId=null;me.refresh();return}
        if(action.startsWith('cell:')){let [,path,id]=action.split(':');me.inspected=path;me.inspectId=id;me.refresh();return}
        if(me.wall||me.busy)return;
        if(action==='start'){
            me.busy=true;me.refresh();
            let r = await ShiftLedger.selectExercise(stormglass);
            if(me.isDestroyed)return;
            me.busy=false;me.notice=r.detail;me.refresh();return;
        }
        if(action==='rebase'){
            me.set({
                base   : me.live,
                weather: {...me.live.weather},
                editId : null,
                reason : ''
            });me.recompute();
            me.notice='Draft rebased on live R'+me.live.revision+'. Review the options again.';me.refresh();return;
        }
        if(action==='basis'&&me.inspected&&!me.live.weather.observed){me.weather={...me.weather,path:me.inspected};me.recompute()}
        if(action.startsWith('lead:')&&!me.live.weather.observed){me.weather={...me.weather,lead:Number(action.slice(5))};me.recompute()}
        if(action.startsWith('rough:')&&!me.live.weather.observed){me.weather={...me.weather,rough:Number(action.slice(6))};me.recompute()}
        if(action.startsWith('goal:')){me.set({
            goal       : action.slice(5),
            editId     : null,
            edit       : null,
            invalidTime: null
        });}
        if(action.startsWith('job:')){me.set({
            editId     : action.slice(4),
            edit       : null,
            invalidTime: null
        });}
        if(action==='reset'){me.edit=null;me.invalidTime=null}
        if((action==='publish'||action==='observe')&&me.base&&me.storage==='local'){
            let publishing = action==='publish', anchor=publishing?me.base:me.live;
            if(publishing&&(me.stale||me.invalidTime!==null||!me.adjusted||me.reason.trim().length<12)){
                me.notice='Review a current plan and record a reason of at least 12 characters.';me.refresh();return;
            }
            me.busy=true;me.refresh();
            let params = publishing?{type:'publish-storm',weather:me.weather,goal:me.goal,edit:me.edit,reason:me.reason}:
                {type:'observe-storm',path:me.inspected};
            let response = await ShiftLedger.commit({...params,baseRevision:anchor.revision,expectedRevision:anchor.revision,
                expectedScenario:stormglass,expectedWatch:anchor.watch});
            if(response.ok)await ShiftLedger.saveQueue;
            if(me.isDestroyed)return;
            me.busy=false;
            if(response.ok){
                me.base=ShiftLedger.snapshot;me.set({
                    weather: {...me.base.weather},
                    reason : '',
                    editId : null
                });me.recompute();
                me.notice=(publishing?'Plan published.':'Observation logged. '+Shift.workQueue(me.base).filter(x=>x.needsReplan).length+' visits need replanning.')+
                    (ShiftLedger.storage==='local'?' Saved revision R'+me.base.revision+'.':' Session only; storage did not confirm.');
            }else me.notice=response.detail;
        }
        me.refresh();
    }

    /**
     * @summary Adjust for this storm room.
     * @param {Number} start Candidate start in UTC minutes.
     */
    adjust(start){
        let me = this;

        if(me.wall||me.stale||!me.editId||!me.base)return;
        let p = me.draft?.plans.find(item=>item.goal===me.goal), edit={id:me.editId,start};
        if(StormModel.adjustStorm({s: me.base,w: me.weather,plan: p,edit})){me.edit=edit;me.invalidTime=null}else me.invalidTime=start;
        me.refresh();
    }

    /**
     * @summary Synchronizes the active view and its observers.
     */
    afterSetActive(){if(this.mounted)this.refresh()}

    /**
     * @summary After set focused station for this storm room.
     */
    afterSetFocusedStation(){
        let me = this;
        me.focusLiveVisit();if(me.mounted)me.refresh()}

    /**
     * @summary After set live for this storm room.
     * @param {Object} s Current watch or drawing state.
     * @param {*} old
     */
    afterSetLive(s,old){
        let me = this;

        if(!old||s?.scenario!==old.scenario||s?.watch!==old.watch){
            me.set({
                base       : s?.scenario===stormglass?s:null,
                edit       : null,
                editId     : null,
                reason     : '',
                invalidTime: null,
                inspected  : null,
                weather    : s?.weather?.goal?{...s.weather}:{...defaultWeather,lead:5}
            });
            me.recompute();
        }
        if(me.focusedStation&&s?.scenario===stormglass&&!me.inspectId)me.focusLiveVisit();
        if(me.mounted)me.refresh();
    }

    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v
     * @param {*} o Previous mounted value.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v){this.recompute();this.refresh()}}

    /**
     * @summary After set ready for this storm room.
     */
    afterSetReady(){if(this.mounted)this.refresh()}

    /**
     * @summary After set storage for this storm room.
     */
    afterSetStorage(){if(this.mounted)this.refresh()}

    /**
     * @summary After set wall for this storm room.
     */
    afterSetWall(){if(this.mounted)this.refresh()}

    /**
     * @summary Focus live visit for this storm room.
     */
    focusLiveVisit(){
        let me = this;

        let selected = Scenario.definition(stormglass).mission.find(row=>row.station===me.focusedStation);
        if(!selected)return;
        me.inspectId=selected.id;
        me.inspected=me.live?.weather?.path??defaultWeather.path;
    }

    /**
     * @summary Recompute for this storm room.
     */
    recompute(){
        let me = this;
        me.set({
            draft      : me.base?StormModel.stormDraft(me.base,me.weather):null,
            edit       : null,
            invalidTime: null
        });}

    /**
     * @summary Refresh for this storm room.
     */
    refresh(){
        let me = this;

        let canvas = me.getReference('front'), ui=me.getReference('storm-controls'), yes=me.live?.scenario===stormglass,
              plan = me.wall?me.wallScore:me.adjusted, weather=me.wall?me.live?.weather:me.weather, selected=me.inspected??weather?.path;
        if(yes&&weather){
            let check = plan?.score.cases.find(p=>p.id===selected);
            let sites = Scenario.definition(stormglass).mission.map(m=>{
                let station = stations.find(s=>s.id===m.station);
                return {id:m.station,x:station.x,y:station.y,risk:Boolean(check?.loss.includes(m.id))};
            });
            canvas?.set({hidden:false,suspended:!me.active||me.still,
                scene:{kind:'storm',paths:stormPaths.map(({id,mark})=>({id,mark})),sites,selected,rough:weather.rough,lead:weather.lead,flow:1,
                    event:'storm/'+me.live.revision,revision:me.live.revision}});
        }else canvas?.set({hidden:true,suspended:true});
        ui?.paint();
    }
}
export default Neo.setupClass(StormRoom);

export {names, objectives};
