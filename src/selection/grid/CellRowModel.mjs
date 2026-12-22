import CellModel from './CellModel.mjs';

/**
 * @summary Grid selection model that selects the clicked cell together with its row.
 * @class Neo.selection.grid.CellRowModel
 * @extends Neo.selection.grid.CellModel
 */
class CellRowModel extends CellModel {
    static config = {
        /**
         * @member {String} className='Neo.selection.grid.CellRowModel'
         * @protected
         */
        className: 'Neo.selection.grid.CellRowModel',
        /**
         * @member {String} ntype='selection-grid-cellrowmodel'
         * @protected
         */
        ntype: 'selection-grid-cellrowmodel',
        /**
         * @member {String} cls='neo-selection-cellrowmodel'
         * @protected
         */
        cls: 'neo-selection-cellrowmodel',
        /**
         * @member {Boolean} selectsRows=true
         * @protected
         */
        selectsRows: true
    }

    /**
     * @param {Object} data
     */
    onCellClick(data) {
        let me        = this,
            {view}    = me,
            {dataField, record} = data,
            logicalId;

        if (record && dataField) {
            logicalId = view.getLogicalCellId(record, dataField);

            if (me.hasAnnotations(record)) {
                me.updateAnnotations(record, !me.isSelected(logicalId))
            } else {
                me[me.isSelected(logicalId) ? 'deselectRow' : 'selectRow'](view.getRecordId(record), true)
            }
        }

        super.onCellClick(data)
    }

    /**
     * @param {Number} step
     */
    onNavKeyRow(step) {
        let me           = this,
            {view}       = me,
            {store}      = view,
            countRecords = store?.getCount() ?? 0,
            index, newIndex, record, recordId;

        // An empty store has no row to move to: the modulo below would be NaN and store.getAt(0) undefined
        if (countRecords < 1) {
            return
        }

        recordId = me.selectedRows[0] ?? view.getRecordId(store.getAt(0));
        record   = me.getRowRecord(recordId);
        index    = store.indexOf(record);
        newIndex = (index + step) % countRecords;

        while (newIndex < 0) {
            newIndex += countRecords
        }

        record = store.getAt(newIndex);

        if (!record) {
            return
        }

        if (me.hasAnnotations(record)) {
            me.updateAnnotations(record)
        } else {
            recordId = view.getRecordId(record);

            if (recordId != null) {
                me.selectRow(recordId, true) // silent
            }
        }

        super.onNavKeyRow(step)
    }
}

export default Neo.setupClass(CellRowModel);
