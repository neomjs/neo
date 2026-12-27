import Button        from '../../../../../src/button/Base.mjs';
import GridContainer from '../../../../../src/grid/Container.mjs';
import Store         from '../../../../../src/data/Store.mjs';
import Viewport      from '../../../../../src/container/Viewport.mjs';

/**
 * @summary A market of twelve symbols, all on the screen, which gives each a new price and sorts by it again and again.
 * @class Neo.LiveGridTest.Grid
 * @extends Neo.grid.Container
 */
class Grid extends GridContainer {
    static config = {
        className: 'Neo.LiveGridTest.Grid',
        columns  : [
            {dataField: 'symbol', text: 'Symbol', width: 100},
            {dataField: 'price',  text: 'Price',  width: 100},
            {
                component: ({gridContainer, record}) => ({
                    module : Button,
                    handler: ({timeStamp}) => gridContainer.orders.push({symbol: record.symbol, timeStamp}),
                    text   : record.symbol
                }),
                dataField: 'id',
                text     : 'Buy',
                width    : 150
            }
        ],
        /**
         * Time in ms from one sort to the next, `null` for a market that is closed
         * @member {Number|null} interval_=null
         */
        interval_: null
    }

    /**
     * What the handlers of the buttons have bought, with the time stamp of the click
     * @member {Object[]} orders=[]
     */
    orders = []
    /**
     * @member {Number} sorts=0
     */
    sorts = 0

    /**
     * @param {Number|null} value
     * @param {Number|null} oldValue
     */
    afterSetInterval(value, oldValue) {
        value && !oldValue && this.trade()
    }

    /**
     * @summary Runs until the interval is `null`.
     */
    async trade() {
        let me = this;

        while (me.interval) {
            me.store.items.forEach(record => record.setSilent({price: Math.round(Math.random() * 1000)}));
            me.store.doSort();
            me.sorts++;
            await me.timeout(me.interval)
        }
    }
}

Grid = Neo.setupClass(Grid);

export const onStart = () => Neo.app({
    name    : 'LiveGridTestApp',
    mainView: {
        module: Viewport, layout: 'fit',
        items : [{
            module: Grid, id: 'live-grid',
            store : {
                module : Store,
                data   : Array.from({length: 12}, (_, id) => ({id, price: id, symbol: `S${id}`})),
                model  : {fields: [{name: 'id', type: 'Integer'}, {name: 'price', type: 'Float'}, {name: 'symbol', type: 'String'}]},
                sorters: [{direction: 'DESC', property: 'price'}]
            }
        }]
    }
});
