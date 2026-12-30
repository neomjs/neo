import GridContainer from '../../../src/grid/Container.mjs';
import RowModel      from '../../../src/selection/grid/RowModel.mjs';

/**
 * @summary The list beside the picture: every watched component as a row, the rows hand their component to the
 * watcher's mark and selection when hovered or selected.
 * @class Neo.examples.worker.insideNeo.WatcherGrid
 * @extends Neo.grid.Container
 */
class WatcherGrid extends GridContainer {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.insideNeo.WatcherGrid'
         * @protected
         */
        className: 'Neo.examples.worker.insideNeo.WatcherGrid',
        /**
         * @member {String[]} cls=['inside-neo-grid']
         * @reactive
         */
        cls: ['inside-neo-grid'],
        /**
         * @member {Object} columnDefaults
         */
        columnDefaults: {columnMenu: false, sortable: false},
        /**
         * @member {Object[]} columns
         * @reactive
         */
        columns: [
            {dataField: 'className', flex: 1, minWidth: 120, text: 'Class'},
            {dataField: 'name',      width: 110,             text: 'Name'},
            {dataField: 'windowLabel', width: 82,            text: 'Window'}
        ],
        /**
         * @member {Number} rowHeight=28
         * @reactive
         */
        rowHeight: 28,
        /**
         * @member {Object} view
         */
        view: {selectionModel: {module: RowModel, singleSelect: true}}
    }

    /**
     * @summary Subscribes to the row selection once the view exists.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.view?.on('select', me.onRowSelect, me)
    }

    /**
     * @param {Object} data
     * @param {Object} data.record The selected component row
     */
    onRowSelect({record}) {
        record?.id && this.setState('marked', {id: record.id, windowId: record.windowId})
    }
}

export default Neo.setupClass(WatcherGrid);
