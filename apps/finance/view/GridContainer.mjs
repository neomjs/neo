import BaseGridContainer from '../../../src/grid/Container.mjs';
import RowModel          from '../../../src/selection/grid/RowModel.mjs';

/**
 * @summary Searchable watchlist with animated prices, signed day returns and keyboard instrument selection.
 * @class Finance.view.GridContainer
 * @extends Neo.grid.Container
 */
class GridContainer extends BaseGridContainer {
    static config = {
        /**
         * @member {String} className='Finance.view.GridContainer'
         * @protected
         */
        className: 'Finance.view.GridContainer',
        /**
         * @member {Object} bind
         */
        bind: {
            selectedSymbol: data => data.selectedSymbol,
            store         : 'stores.companies'
        },
        /**
         * @member {String[]} cls=['finance-grid']
         * @reactive
         */
        cls: ['finance-grid'],
        /**
         * @member {Object[]} columns
         */
        columns: [{
            dataField: 'symbol',
            flex     : 1,
            minWidth : 126,
            text     : 'Instrument',
            renderer : ({record, value}) => ({
                cls: ['finance-equity'], title: record.name,
                cn : [{tag: 'strong', text: value}, {tag: 'span', text: record.name}]
            })
        }, {
            cellAlign   : 'right',
            compareField: 'tickDelta',
            dataField   : 'value',
            locale      : 'en-US',
            text        : 'Price',
            type        : 'animatedCurrency',
            width       : 96
        }, {
            cellAlign: 'right',
            dataField: 'changePercent',
            text     : 'Day %',
            width    : 104,
            /**
             * @summary Formats signed percent deltas with tabular semantic styling.
             * @param {Object} data
             * @param {Number} data.value
             * @returns {Object|String}
             */
            renderer : ({value}) => {
                if (value == null || Number.isNaN(value)) {
                    return ''
                }

                let sign = value > 0 ? '+' : '';

                return {
                    cls : [value > 0 ? 'finance-positive' : value < 0 ? 'finance-negative' : 'finance-flat'],
                    text: `${sign}${value.toFixed(2)}%`
                }
            }
        }],
        /** @member {Number} flex=1 */
        flex: 1,
        /** @member {Finance.view.WorkspaceStateProvider|null} market The desk's market, borrowed by the watchlist. */
        market: null,
        /** @member {Number} rowHeight=40 Space for company and ticker on a narrow watchlist. */
        rowHeight: 40,
        /**
         * @member {String|null} selectedSymbol_=null Follows selections from both the tape and the watchlist.
         * @reactive
         */
        selectedSymbol_: null,
        /** @member {Boolean} useInternalId=false Row selection uses the market's symbol key. */
        useInternalId: false,
        /** @member {Object} view Pointer and keyboard select one instrument. */
        view: {selectionModel: {module: RowModel, singleSelect: true}}
    }

    /**
     * @summary Selects the same equity when another pane changes the active instrument.
     * @param {String|null} value
     * @protected
     */
    afterSetSelectedSymbol(value) {
        let model = this.isConstructed && this.view.selectionModel;
        if (value && model && !model.isSelectedRow(value)) model.selectRow(value)
    }

    /**
     * @summary Links pointer and keyboard row selection to the same instrument, including from a detached watchlist.
     * @protected
     */
    onConstructed() {
        super.onConstructed();
        let me    = this,
            model = me.view.selectionModel;
        if (me.selectedSymbol) model.selectRow(me.selectedSymbol);
        model.on('selectionChange', ({selection}) => {
            if (!selection.length && me.selectedSymbol) model.selectRow(me.selectedSymbol);
            else if (selection[0] && selection[0] !== me.selectedSymbol) me.market.selectSymbol(selection[0])
        }, me)
    }
}

export default Neo.setupClass(GridContainer);
