
import Board           from '../../../../src/board/Container.mjs';
import CardItems       from '../../../../src/board/CardItems.mjs';
import ShiftLedger     from '../../shift/ShiftLedger.mjs';
import {lanes,project} from './Projection.mjs';
import ReadOnlyCard    from './ReadOnlyCard.mjs';

CardItems.registerCardItem('tidewatch-visit-detail',record=>({cls:['tw-route-card-meta'],cn:[
    {tag:'span',text:record.bookingLabel},{tag:'span',text:record.detail}
]}));

/**
 * @summary Owns visit board in the Tidewatch Watchroom.
 * @class Neo.examples.tidewatchWatchroom.view.dock.VisitBoard
 */
class VisitBoard extends Board {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.VisitBoard',
        /**
         * @member {String} ariaLabel Configures aria label for visit board.
         */
        ariaLabel:'Visit workflow board',
        /**
         * @member {Array} cardItems Configures card items for visit board.
         */
        cardItems:[{type:'title'},{type:'tidewatch-visit-detail'}],
        /**
         * @member {*} cardModule Configures card module for visit board.
         */
        cardModule:ReadOnlyCard,
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-native-board'],
        /**
         * @member {*} columns Configures columns for visit board.
         */
        columns:lanes,
        /**
         * @member {Boolean} columnsResortable Configures columns resortable for visit board.
         */
        columnsResortable:false,
        /**
         * @member {Boolean} dragResortable Configures drag resortable for visit board.
         */
        dragResortable:false,
        /**
         * @member {Object} selectionModel Configures selection model for visit board.
         */
        selectionModel:{ntype:'selection-board',singleSelect:true},
        /**
         * @member {Object} store Configures store for visit board.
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
     * @param {*} id The id used by this operation.
     */
    afterSetVisitId(id){this.selectionModel?.setSelection(id?[id]:[],true)}

    /**
     * @summary Move card for this visit board.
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
     * @summary Open card editor for this visit board.
     */
    openCardEditor(){return null}

    /**
     * @summary Projects the current committed ledger into the visible store.
     * @param {*} state The state used by this operation.
     */
    syncLedger(state){
        let me = this;

        if(!state||!me.store)return;
        me.store.data=project(state).map(row=>({id:row.id,title:row.title,status:row.phase,order:row.order,
            bookingLabel:row.booked,detail:row.problem||row.marginText}));
        me.afterSetVisitId(me.visitId);
    }
}
export default Neo.setupClass(VisitBoard);
