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
        let me                  = this,
            {view}              = me,
            {dataField, record} = data,
            logicalId;

        if (record && dataField) {
            logicalId = view.getLogicalCellId(record, dataField);

            if (me.hasAnnotations(record)) {
                me.updateAnnotations(record, !me.isSelected(logicalId))
            } else {
                me[me.isSelected(logicalId) ? 'deselectRow' : 'selectRow'](view.getRecordId(record))
            }
        }

        super.onCellClick(data)
    }
}

export default Neo.setupClass(CellRowModel);
