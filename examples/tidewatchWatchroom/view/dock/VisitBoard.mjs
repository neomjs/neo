
import Board               from '../../../../src/board/Container.mjs';
import CardItems           from '../../../../src/board/CardItems.mjs';
import ShiftLedger         from '../../shift/ShiftLedger.mjs';
import Projection, {lanes} from './Projection.mjs';
import ReadOnlyCard        from './ReadOnlyCard.mjs';

CardItems.registerCardItem('tidewatch-visit-detail',record=>({cls:['tw-route-card-meta'],cn:[
    {tag:'span',text:record.bookingLabel},{tag:'span',text:record.detail}
]}));

/**
 * @summary Projects visit workflow lanes from the filed ledger without enabling board writes.
 * @class Neo.examples.tidewatchWatchroom.view.dock.VisitBoard
 */
class VisitBoard extends Board {
    static config={
        /**
         * @member {String} className
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.VisitBoard',
        /**
         * @member {String} ariaLabel
         */
        ariaLabel:'Visit workflow board',
        /**
         * @member {Array} cardItems
         */
        cardItems:[{type:'title'},{type:'tidewatch-visit-detail'}],
        /**
         * @member {*} cardModule
         */
        cardModule:ReadOnlyCard,
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-native-board'],
        /**
         * @member {*} columns
         */
        columns:lanes,
        /**
         * @member {Boolean} columnsResortable
         */
        columnsResortable:false,
        /**
         * @member {Boolean} dragResortable
         */
        dragResortable:false,
        /**
         * @member {Object} selectionModel
         */
        selectionModel:{ntype:'selection-board',singleSelect:true},
        /**
         * @member {Object} store
         */
        store:{model:{fields:['id','title','status','order','bookingLabel','detail'].map(name=>({name}))},data:[]},
        /**
         * @member {*} visitId The selected visit; changes refresh the projection.
         * @reactive
         */
        visitId_:null
    };
    /**
     * @summary Updates the projection for the newly selected visit.
     * @param {String} id Stable item identifier.
     */
    afterSetVisitId(id){this.selectionModel?.setSelection(id?[id]:[],true)}

    /**
     * @summary The board mirrors filed changes; dragging a card cannot write the ledger.
     */
    moveCard(){return null}

    /**
     * @summary Attaches the listeners needed by this view.
     */
    onAfterConstructed(){
        let me = this;

        super.onAfterConstructed();
        me.on('selectionChange',({selection})=>{if(selection[0])me.fire('visitPick',{id:selection[0]})});
        me.observeConfig(ShiftLedger,'snapshot',state=>me.syncLedger(state));
        me.syncLedger(ShiftLedger.snapshot);
    }

    /**
     * @summary Keep write controls out of the committed board projection.
     */
    openCardEditor(){return null}

    /**
     * @summary Projects the current committed ledger into the visible store.
     * @param {*} state
     */
    syncLedger(state){
        let me = this;

        if(!state||!me.store)return;
        me.store.data=Projection.project(state).map(row=>({id:row.id,title:row.title,status:row.phase,order:row.order,
            bookingLabel:row.booked,detail:row.problem||row.marginText}));
        me.afterSetVisitId(me.visitId);
    }
}
export default Neo.setupClass(VisitBoard);
