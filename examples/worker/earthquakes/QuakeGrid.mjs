import RowModel      from '../../../src/selection/grid/RowModel.mjs';
import GridContainer from '../../../src/grid/Container.mjs';

const timeFormat = new Intl.DateTimeFormat('en-GB', {day: 'numeric', hour: '2-digit', minute: '2-digit', month: 'short', timeZone: 'UTC'});

/**
 * @summary The same earthquakes of the month as a grid: the store is the provider's, so the strength filter and the
 * chosen quake are shared with the globe. A chosen row scrolls into view and selects; a row click or keyboard
 * selection writes the chosen quake back to the provider.
 * @class Neo.examples.worker.earthquakes.QuakeGrid
 * @extends Neo.grid.Container
 */
class QuakeGrid extends GridContainer {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.earthquakes.QuakeGrid'
         * @protected
         */
        className: 'Neo.examples.worker.earthquakes.QuakeGrid',
        /**
         * @member {Object} bind
         */
        bind: {
            chosen: data => data.chosen,
            store : 'stores.quakes'
        },
        /**
         * The chosen quake's id, kept in step with the provider and the globe.
         * @member {String|null} chosen_=null
         * @reactive
         */
        chosen_: null,
        /**
         * @member {String[]} cls=['earthquakes-grid']
         * @reactive
         */
        cls: ['earthquakes-grid'],
        /**
         * @member {Object[]} columns
         * @reactive
         */
        columns: [{
            dataField: 'time',
            flex     : 1,
            minWidth : 116,
            renderer : ({value}) => timeFormat.format(value),
            text     : 'Time (UTC)'
        }, {
            cellAlign: 'right',
            dataField: 'mag',
            renderer : ({value}) => value.toFixed(1),
            text     : 'Magnitude',
            width    : 92
        }, {
            cellAlign: 'right',
            dataField: 'depth',
            renderer : ({value}) => `${Math.round(value)} km`,
            text     : 'Depth',
            width    : 78
        }, {
            dataField: 'place',
            flex     : 2,
            minWidth : 150,
            text     : 'Place'
        }],
        /**
         * @member {String} keyProperty='id'
         */
        keyProperty: 'id',
        /**
         * @member {Number} rowHeight=30
         * @reactive
         */
        rowHeight: 30,
        /**
         * @member {Object} view
         */
        view: {selectionModel: {module: RowModel, singleSelect: true}}
    }

    /**
     * @summary Selects the chosen row here, once the view and the store are known.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetChosen(value, oldValue) {
        this.syncSelection()
    }

    /**
     * @param {Neo.data.Store|null} value
     * @param {Neo.data.Store|null} oldValue
     * @protected
     */
    afterSetStore(value, oldValue) {
        super.afterSetStore(value, oldValue);
        this.syncSelection()
    }

    /**
     * @summary Subscribes to the row selection the View owns.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.view.on({deselect: me.onRowDeselect, select: me.onRowSelect, scope: me});
        me.syncSelection()
    }

    /**
     * @summary A row clicked off clears the chosen quake, unless the provider already chose another.
     * @param {Object} data
     * @param {Neo.data.Model} data.record
     * @protected
     */
    onRowDeselect({record}) {
        record && record.id === this.chosen && this.setState('chosen', null)
    }

    /**
     * @summary A row click writes its quake's id to the provider.
     * @param {Object} data
     * @param {Neo.data.Model} data.record
     * @protected
     */
    onRowSelect({record}) {
        record && this.setState('chosen', record.id)
    }

    /**
     * @summary Keeps the selection in step after a filter pass, which can leave or bring back the chosen row.
     * @param {Object} data
     * @protected
     */
    onStoreFilter(data) {
        super.onStoreFilter(data);
        this.syncSelection()
    }

    /**
     * @summary Selects the chosen quake's row and scrolls it into view, without firing a selection back.
     * @protected
     */
    syncSelection() {
        let me = this, {chosen, store, view} = me, selectionModel = view?.selectionModel;

        if (!store || !selectionModel) {
            return
        }

        let record = chosen ? store.get(chosen) : null;

        if (!record) {
            selectionModel.selectedRows?.length && selectionModel.deselectAllRows();

            return
        }

        let recordId = view.getRecordId(record),
            index    = store.indexOf(record);

        if (!selectionModel.isSelectedRow(recordId)) {
            selectionModel.silently(() => selectionModel.selectRow(recordId))
        }

        index > -1 && view.scrollByRows(index, 0)
    }
}

export default Neo.setupClass(QuakeGrid);
