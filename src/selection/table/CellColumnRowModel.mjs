import {isDescriptor} from '../../core/ConfigSymbols.mjs';
import CellRowModel   from './CellRowModel.mjs';
import VDomUtil       from '../../util/VDom.mjs';

/**
 * @summary Table selection model that selects the clicked cell together with its row and column.
 * @class Neo.selection.table.CellColumnRowModel
 * @extends Neo.selection.table.CellRowModel
 */
class CellColumnRowModel extends CellRowModel {
    static config = {
        /**
         * @member {String} className='Neo.selection.table.CellColumnRowModel'
         * @protected
         */
        className: 'Neo.selection.table.CellColumnRowModel',
        /**
         * @member {String} ntype='selection-table-cellcolumnrowmodel'
         * @protected
         */
        ntype: 'selection-table-cellcolumnrowmodel',
        /**
         * @member {String} cls='neo-selection-cellcolumnrowmodel'
         * @protected
         */
        cls: 'neo-selection-cellcolumnrowmodel',
        /**
         * @member {String} selectedColumnCellCls='selected-column-cell'
         * @protected
         */
        selectedColumnCellCls: 'selected-column-cell',
        /**
         * The column cell ids this model holds selected — a descriptor, so the default is per instance
         * and the in-place writes land ({@link Neo.selection.grid.BaseModel#selectedRows_} says why).
         * @member {String[]} selectedColumnCellIds_=[]
         * @protected
         * @reactive
         */
        selectedColumnCellIds_: {
            [isDescriptor]: true,
            clone         : 'shallow',
            cloneOnGet    : 'none',
            value         : []
        }
    }

    /**
     * @summary Clears all selected column cells, updating the view unless silent or detached.
     * @param {Boolean} [silent] true to prevent a vdom update
     */
    deselectAllCells(silent) {
        let me      = this,
            cellIds = [...me.selectedColumnCellIds],
            {view}  = me;

        if (view) {
            cellIds.forEach(cellId => {
                me.deselect(cellId, true, me.selectedColumnCellIds, me.selectedColumnCellCls)
            });

            !silent && view.update()
        } else {
            me.selectedColumnCellIds.length = 0
        }
    }

    /**
     * @param {Object} data
     */
    onCellClick(data) {
        let me     = this,
            {view} = me,
            cellId = data.data.currentTarget,
            columnNodeIds, dataField, index;

        if (cellId) {
            dataField     = view.getDataField(cellId);
            index         = view.getColumn(dataField, true);
            columnNodeIds = VDomUtil.getColumnNodesIds(view.vdom, index);

            me.deselectAllCells(true);
            me.select(columnNodeIds, me.selectedColumnCellIds, me.selectedColumnCellCls)
        }

        super.onCellClick(data)
    }

    /**
     * @param {Object} cell
     * @protected
     */
    selectNavCell(cell) {
        let me     = this,
            {view} = me;

        if (cell.updateColumn && view.vdom) {
            let columnNodeIds = VDomUtil.getColumnNodesIds(view.vdom, cell.columnIndex);

            me.deselectAllCells(true);
            me.select(columnNodeIds, me.selectedColumnCellIds, me.selectedColumnCellCls)
        }

        super.selectNavCell(cell)
    }

    /**
     * @returns {Object}
     */
    toJSON() {
        return {
            ...super.toJSON(),
            selectedColumnCellCls: this.selectedColumnCellCls,
            selectedColumnCellIds: this.selectedColumnCellIds
        }
    }

    /**
     * @summary Clears selected column cells (skipping view updates when detached or destroying) before delegating to `CellRowModel#unregister`.
     */
    unregister() {
        let me     = this,
            {view} = me;

        if (view && !view.isDestroying) {
            me.deselectAllCells()
        } else {
            me.selectedColumnCellIds.length = 0
        }

        super.unregister()
    }
}

export default Neo.setupClass(CellColumnRowModel);
