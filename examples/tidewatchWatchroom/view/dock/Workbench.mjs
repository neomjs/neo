import DockWorkspace  from '../../../../src/dashboard/dock/Workspace.mjs';
import LazyPane       from './LazyPane.mjs';
import {project}      from './Projection.mjs';
import WatchMap       from './WatchMap.mjs';
import RelayScheduler from './RelayScheduler.mjs';
import ShiftLedger    from '../../shift/ShiftLedger.mjs';
import WatchPulse     from './WatchPulse.mjs';
import Notes          from './Notes.mjs';

/** @summary Workbench for the Tidewatch Watchroom. */
class Workbench extends DockWorkspace {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.Workbench',
        /**
         * @member {Boolean} compact Configures compact for workbench.
         */
        compact:false,
        /**
         * @member {Boolean} enableDockTearOutLifecycle Configures enable dock tear out lifecycle for workbench.
         */
        enableDockTearOutLifecycle:true,
        /**
         * @member {Number} flex Configures flex for workbench.
         */
        flex:1,
        /**
         * @member {Object} panes Configures panes for workbench.
         */
        panes:{
            schedule:{module:RelayScheduler,header:{text:'Crew schedule'},closable:false},
            routes:{module:LazyPane,paneKind:'timeline',header:{text:'Route timeline'},closable:false},
            board:{module:LazyPane,paneKind:'visits',header:{text:'Visit board'},closable:false},
            map:{module:WatchMap,header:{text:'Live estuary'},closable:false},
            status:{module:WatchPulse,header:{text:'Live watch'},closable:false},
            notes:{module:Notes,header:{text:'Handoff notes'},closable:false}
        },
        /**
         * @member {String} visitId The selected visit; changes refresh the projection.
         * @reactive
         */
        visitId_:'j-oxy',
        /**
         * @member {Object} zones Configures zones for workbench.
         */
        zones:{center:{orientation:'horizontal',sizes:[.69,.31],children:[
            {orientation:'vertical',sizes:[.415,.585],children:[{items:['schedule']},{items:['routes','board']}]},{items:['map','status','notes']}
        ]}}
    };
    /**
     * @summary Updates the projection for the newly selected visit.
     * @param {*} id The id used by this operation.
     */
    afterSetVisitId(id){
        if(!this.dockModel)return;
        for(let key of ['schedule','routes','board','map']){
            let paneId = this.getPaneDeclaration(key)?.id;
            let pane   = paneId&&Neo.get(paneId);
            if(pane)pane.visitId=id;
        }
    }

    /**
     * @summary Get dock projection options for this workbench.
     */
    getDockProjectionOptions(){return {...super.getDockProjectionOptions(),crossWindowSortGroup:this.id}}

    /**
     * @summary Pick for this workbench.
     * @param {*} id The id used by this operation.
     */
    pick(id){
        let me = this;

        if(!project(ShiftLedger.snapshot).some(row=>row.id===id)||me.visitId===id)return;
        me.visitId=id;
        me.fire('visitPick',{id});
    }

    /**
     * @summary Project dock zone document for this workbench.
     * @param {*} document The document used by this operation.
     * @param {*} args The args used by this operation.
     */
    projectDockZoneDocument(document,...args){
        let me = this;

        return super.projectDockZoneDocument(document,...args).then(result=>{
            if(me.isDestroyed||me.dockModel!==document)return result;
            let active = new Set(Object.values(document?.nodes??{}).map(node=>node.activeItemId).filter(Boolean));
            for(let id of ['routes','board']){
                if(!active.has(id))continue;
                let paneId = me.getPaneDeclaration(id)?.id;
                let pane   = paneId&&Neo.get(paneId);
                if(pane&&!pane.isDestroyed)pane.open();
            }
            return result;
        });
    }

    /**
     * @summary Resolve pane for this workbench.
     * @param {*} key The key used by this operation.
     * @param {*} item The item used by this operation.
     */
    resolvePane(key,item){
        let me = this;

        let pane = super.resolvePane(key,item);
        if(['schedule','routes','board','map'].includes(key)&&pane&&(!pane.listeners||!pane.listeners.visitPick)&&Neo.typeOf(pane)!=='NeoInstance'){
            return {...pane,visitId:me.visitId,...(key==='routes'&&{eager:!me.compact}),listeners:{...pane.listeners,visitPick:({id})=>me.pick(id)}};
        }
        return pane;
    }
}

export default Neo.setupClass(Workbench);
