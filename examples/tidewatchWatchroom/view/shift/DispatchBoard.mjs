import Container    from '../../../../src/container/Base.mjs';
import DispatchFeed from './DispatchFeed.mjs';
import Grid         from '../../../../src/grid/Container.mjs';
import ShiftBands   from './ShiftBands.mjs';
import ShiftLedger  from '../../shift/ShiftLedger.mjs';

/**
 * @summary Shows the shift desk’s recorded work orders and crew status.
 * @class Neo.examples.tidewatchWatchroom.view.shift.DispatchBoard
 */
class DispatchBoard extends Container {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.shift.DispatchBoard',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['dispatch-board'],
        /**
         * @member {Array} items Child components or their declarative configs.
         */
        items:[
            {module:ShiftBands,reference:'bands',flex:'none'},
            {
                module:Grid,
                reference:'orders',
                cls:['shift-grid'],
                flex:1,
                rowHeight:42,
                columns:[
                    {dataField:'station',text:'Site',width:65},
                    {dataField:'title',text:'Work order',width:215},
                    {dataField:'status',text:'Status',width:115},
                    {dataField:'crew',text:'Crew',width:82},
                    {dataField:'access',text:'Access',width:115},
                    {dataField:'visit',text:'Booking',width:150}
                ]
            },
            {module:DispatchFeed,reference:'feed',flex:'none'}
        ],
        /**
         * @member {Object} layout Layout used by the child views.
         */
        layout:{ntype:'vbox',align:'stretch'},
        /**
         * @member {*} selected Configures selected for dispatch board.
         * @reactive
         */
        selected_:null
    };

    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} value The value used by this operation.
     * @param {*} oldValue The old value used by this operation.
     */
    afterSetMounted(value,oldValue) {
        let me = this;

        super.afterSetMounted(value,oldValue);
        if (!value || me.listening) return;
        me.listening=true;
        let grid = me.getReference('orders'), bands=me.getReference('bands'), feed=me.getReference('feed');
        grid.store=ShiftLedger.orders;
        bands.set({snapshot:ShiftLedger.snapshot,selected:me.selected});
        feed.snapshot=ShiftLedger.snapshot;
        bands.on('workSelected',({id})=>me.fire('workSelected',{id}),me);
        grid.view.selectionModel.on('selectionChange',({records})=>{
            if (records?.length) me.fire('workSelected',{id:records[0].id});
        },me);
        me.observeConfig(ShiftLedger,'snapshot',snapshot=>{
            bands.set({snapshot});
            feed.snapshot=snapshot;
        });
    }

    /**
     * @summary After set selected for this dispatch board.
     * @param {*} value The value used by this operation.
     */
    afterSetSelected(value) {
        let bands = this.getReference('bands');
        if (bands) bands.selected=value;
    }
}
export default Neo.setupClass(DispatchBoard);
