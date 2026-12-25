import {isDescriptor} from '../../core/ConfigSymbols.mjs';
import CellModel      from './CellModel.mjs';
import NeoArray       from '../../util/Array.mjs';

/**
 * @summary Table selection model that selects the clicked cell together with its row.
 * @class Neo.selection.table.CellRowModel
 * @extends Neo.selection.table.CellModel
 */
class CellRowModel extends CellModel {
    static config = {
        /**
         * @member {String} className='Neo.selection.table.CellRowModel'
         * @protected
         */
        className: 'Neo.selection.table.CellRowModel',
        /**
         * @member {String} ntype='selection-table-cellrowmodel'
         * @protected
         */
        ntype: 'selection-table-cellrowmodel',
        /**
         * @member {String} cls='neo-selection-cellrowmodel'
         * @protected
         */
        cls: 'neo-selection-cellrowmodel',
        /**
         * The row ids this model holds selected — a descriptor, so the default is per instance and the
         * in-place writes land ({@link Neo.selection.grid.BaseModel#selectedRows_} says why).
         * @member {String[]} selectedRowIds_=[]
         * @protected
         * @reactive
         */
        selectedRowIds_: {
            [isDescriptor]: true,
            clone         : 'shallow',
            cloneOnGet    : 'none',
            value         : []
        }
    }

    /**
     * @param {Boolean} [silent] true to prevent a vdom update
     */
    deselectAllRows(silent) {
        let me     = this,
            rowIds = [...me.selectedRowIds],
            {view} = me;

        rowIds.forEach(rowId => {
            me.deselectRow(rowId, true)
        });

        !silent && view.update()
    }

    /**
     * @param {String} rowId
     * @param {Boolean} [silent] true to prevent a vdom update
     */
    deselectRow(rowId, silent) {
        let me     = this,
            {view} = me,
            node   = view.getVdomChild(rowId),
            cls;

        if (node) {
            cls = node.cls || [];
            NeoArray.remove(cls, me.selectedCls);
            node.cls = cls
        }

        NeoArray.remove(me.selectedRowIds, rowId);

        !silent && view.update()
    }

    /**
     * @param {Object} data
     */
    onCellClick(data) {
        let me     = this,
            record = me.view.getRecord(data.data.currentTarget),
            rowId  = me.view.getRowId(record);

        if (rowId) {
            me.deselectAllRows(true);
            me.selectRow(rowId)
        }

        super.onCellClick(data)
    }

    /**
     * @param {Object} cell
     * @protected
     */
    selectNavCell(cell) {
        let me = this;

        super.selectNavCell(cell);

        if (cell.updateRow) {
            me.deselectAllRows(true);
            me.selectRow(me.view.getRowId(cell.record))
        }
    }

    /**
     * @param {String} id
     * @param {Boolean} [silent]
     */
    selectRow(id, silent) {
        let me       = this,
            {view}   = me,
            vdomNode = id && view.getVdomChild(id),
            cls;

        if (vdomNode) {
            cls = vdomNode.cls || [];
            NeoArray.add(cls, me.selectedCls);
            vdomNode.cls = cls;

            me.selectedRowIds.push(id)
        }

        !silent && view.update()
    }

    /**
     * @returns {Object}
     */
    toJSON() {
        return {
            ...super.toJSON(),
            selectedRowIds: this.selectedRowIds
        }
    }

    /**
     * @summary Clears selected rows, skipping view updates while the view is destroying, before delegating to `CellModel#unregister`.
     */
    unregister() {
        let me = this;

        if (me.view.isDestroying) {
            me.selectedRowIds.length = 0
        } else {
            me.deselectAllRows()
        }

        super.unregister()
    }
}

export default Neo.setupClass(CellRowModel);
