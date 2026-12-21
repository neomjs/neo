import Component from '../../../../src/component/Base.mjs';
import Container from '../../../../src/container/Base.mjs';

const load = {
    timeline:()=>import('./RoutePane.mjs'),
    visits:()=>import('./VisitBoard.mjs')
};

/**
 * @summary A cheap window-capable shell defers the native pane until a user actually sees it.
 * @class Neo.examples.tidewatchWatchroom.view.dock.LazyPane
 */
class LazyPane extends Container {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.LazyPane',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-lazy-pane'],
        /**
         * @member {Boolean} eager Configures eager for lazy pane.
         */
        eager:false,
        /**
         * @member {Array} items Child components or their declarative configs.
         */
        items:[{module:Component,cls:['tw-lazy-pane-loading'],text:'Opening the live visit view…'}],
        /**
         * @member {Object} layout Layout used by the child views.
         */
        layout:{ntype:'fit'},
        /**
         * @member {*} paneKind Configures pane kind for lazy pane.
         */
        paneKind:null,
        /**
         * @member {*} visitId The selected visit; changes refresh the projection.
         * @reactive
         */
        visitId_:null
    };
    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} v The v used by this operation.
     * @param {*} o The o used by this operation.
     */
    afterSetMounted(v,o){super.afterSetMounted(v,o);if(v&&this.eager)this.open()}

    /**
     * @summary Updates the projection for the newly selected visit.
     * @param {*} id The id used by this operation.
     */
    afterSetVisitId(id){if(this.content)this.content.visitId=id}

    /**
     * @summary After set window id for this lazy pane.
     * @param {*} v The v used by this operation.
     * @param {*} o The o used by this operation.
     */
    afterSetWindowId(v,o){
        super.afterSetWindowId(v,o);
        if(v&&o&&v!==o)this.open();
    }

    /**
     * @summary Forward visit for this lazy pane.
     * @param {Object} options Inputs for this operation.
     */
    forwardVisit({id}){this.fire('visitPick',{id})}

    /**
     * @summary Open for this lazy pane.
     */
    async open(){
        let me = this;

        if(me.content||me.opening||!load[me.paneKind])return;
        me.opening=true;
        try{
            let {default:module} = await me.trap(load[me.paneKind]());
            me.remove(me.items[0],true);
            me.content=me.add({module,visitId:me.visitId,listeners:{visitPick:'up.forwardVisit'}});
        }catch(error){
            if(error!==Neo.isDestroyed&&!me.isDestroyed&&me.items[0])
                me.items[0].text='The live view could not open. Switch tabs and retry.';
        }finally{if(!me.isDestroyed)me.opening=false}
    }
}
export default Neo.setupClass(LazyPane);
