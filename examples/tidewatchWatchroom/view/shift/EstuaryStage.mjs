
import Container     from '../../../../src/container/Base.mjs';
import EstuaryCanvas from './EstuaryCanvas.mjs';

import {replay} from '../../shift/Shift.mjs';

import EstuaryStageLogic from './EstuaryStageLogic.mjs';
import Overlay           from './Overlay.mjs';

/** @summary Owns the operations for EstuaryStage. */

export const {projectEstuary} = EstuaryStageLogic;

const statusLabel = {alert:'Open alert',replan:'Needs replan',active:'Crew in field',planned:'Visit booked',returned:'Visit returned',idle:'Monitoring','tide-closed':'Tide access closed'};
const eventTypes  = ['sample','dispatch','return','clear','replan'];

/**
 * @summary Chart controls remain real DOM; the worker-painted map has no hidden click targets.
 * @class Neo.examples.tidewatchWatchroom.view.shift.EstuaryStage
 */
class EstuaryStage extends Container {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.shift.EstuaryStage',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['estuary-stage'],
        /**
         * @member {Boolean} compact Configures compact for estuary stage.
         * @reactive
         */
        compact_:false,
        /**
         * @member {*} cursor Configures cursor for estuary stage.
         * @reactive
         */
        cursor_:null,
        /**
         * @member {Array} items Child components or their declarative configs.
         */
        items:[{module:EstuaryCanvas,reference:'water'},
            {module:EstuaryCanvas,reference:'journal',cls:['estuary-canvas','estuary-journal'],hidden:true},
            {module:Overlay,reference:'chart-overlay'}],
        /**
         * @member {Boolean} live Configures live for estuary stage.
         * @reactive
         */
        live_:false,
        /**
         * @member {Boolean} playing Configures playing for estuary stage.
         * @reactive
         */
        playing_:false,
        /**
         * @member {String} selected Configures selected for estuary stage.
         * @reactive
         */
        selected_:'NJ',
        /**
         * @member {*} snapshot Latest committed ledger, used by subscribed views.
         * @reactive
         */
        snapshot_:null,
        /**
         * @member {Boolean} stopped Configures stopped for estuary stage.
         * @reactive
         */
        stopped_:false
    };
    /**
     * @summary After set cursor for this estuary stage.
     */
    afterSetCursor(){if(this.mounted)this.updateScene()}

    /**
     * @summary After set live for this estuary stage.
     * @param {*} value The value used by this operation.
     */
    afterSetLive(value){
        let me = this;
        if(!value)me.stopPlayback();if(me.mounted)me.updateScene()}

    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} value The value used by this operation.
     * @param {*} oldValue The old value used by this operation.
     */
    afterSetMounted(value,oldValue) {
        super.afterSetMounted(value,oldValue);
        if(value)this.updateScene();else this.stopPlayback();
    }

    /**
     * @summary After set playing for this estuary stage.
     */
    afterSetPlaying(){if(this.mounted)this.updateScene()}

    /**
     * @summary After set selected for this estuary stage.
     */
    afterSetSelected(){if(this.mounted)this.updateScene()}

    /**
     * @summary After set snapshot for this estuary stage.
     * @param {*} value The value used by this operation.
     * @param {*} oldValue The old value used by this operation.
     */
    afterSetSnapshot(value,oldValue){
        let me = this;

        if(oldValue&&value&&(oldValue.watch!==value.watch||oldValue.scenario!==value.scenario))me.goLive();
        if(me.mounted)me.updateScene();
    }

    /**
     * @summary After set stopped for this estuary stage.
     */
    afterSetStopped(){if(this.mounted)this.updateScene()}

    /**
     * @summary Releases resources owned by this component.
     * @param {*} args The args used by this operation.
     */
    destroy(...args){this.stopPlayback();super.destroy(...args)}

    /**
     * @summary Go live for this estuary stage.
     */
    goLive(){this.stopPlayback();this.cursor=null}

    /**
     * @summary Seek for this estuary stage.
     * @param {*} value The value used by this operation.
     */
    seek(value){
        let me = this;

        me.stopPlayback();
        if(Number.isFinite(value))me.cursor=Math.max(0,Math.min(me.snapshot?.journal.length??0,value));
    }

    /**
     * @summary Stop playback for this estuary stage.
     */
    stopPlayback(){
        let me = this;

        if(me.playTimer)clearTimeout(me.playTimer);
        me.playTimer=null;
        if(me.playing)me.playing=false;
    }

    /**
     * @summary Toggle playback for this estuary stage.
     */
    togglePlayback(){
        let me = this;

        if(me.playing){me.stopPlayback();return}
        let limit = me.snapshot?.journal.length??0;
        if(!limit)return;
        if(me.cursor===null||me.cursor>=limit)me.cursor=0;
        me.playing=true;
        let advance = ()=>{
            if(me.isDestroyed||!me.mounted||!me.live){me.stopPlayback();return}
            let last = me.snapshot?.journal.length??0;
            if(me.cursor>=last){me.stopPlayback();return}
            me.cursor+=1;
            me.playTimer=setTimeout(advance,900);
        };
        me.playTimer=setTimeout(advance,900);
    }

    /**
     * @summary Update scene for this estuary stage.
     */
    updateScene() {
        let me = this;

        let water      = me.getReference('water'), journal=me.getReference('journal'), overlay=me.getReference('chart-overlay');
        let live       = me.snapshot, historical=me.cursor!==null&&Boolean(live);
        let snapshot   = historical?{...replay({commands: live.journal,limit: me.cursor,id: live.scenario}),watch:live.watch}:live;
        let projection = {...EstuaryStageLogic.projectEstuary(snapshot,me.selected),historical,limit:live?.journal.length??0,playing:me.playing};
        water?.set({scene:projection,suspended:!me.live||me.stopped});
        if(journal&&!me.compact)journal.set({hidden:false,scene:{...projection,kind:'journal'},suspended:!me.live||me.stopped});
        overlay?.set({compact:me.compact,stopped:me.stopped,projection});
    }
}
export default Neo.setupClass(EstuaryStage);

export {eventTypes, statusLabel};
