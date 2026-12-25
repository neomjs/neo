import BaseModel from './BaseModel.mjs';

/**
 * @summary Table selection model for cells: a click toggles a cell, the arrow keys move the selection.
 *
 * Set it with `bodyConfig: {selectionModel: CellModel}` on a {@link Neo.table.Container}. The table's default is
 * {@link Neo.selection.table.RowModel}.
 * @class Neo.selection.table.CellModel
 * @extends Neo.selection.table.BaseModel
 */
class CellModel extends BaseModel {
    static config = {
        /**
         * @member {String} className='Neo.selection.table.CellModel'
         * @protected
         */
        className: 'Neo.selection.table.CellModel',
        /**
         * @member {String} ntype='selection-table-cellmodel'
         * @protected
         */
        ntype: 'selection-table-cellmodel',
        /**
         * @member {String} cls='neo-selection-cellmodel'
         * @protected
         */
        cls: 'neo-selection-cellmodel'
    }

    /**
     *
     */
    addDomListener() {
        let me = this;

        me.view.parent.on('cellClick', me.onCellClick, me)
    }

    /**
     * Resolves the next cell against the current store and columns.
     * @param {Number} step
     * @param {Boolean} moveRow
     * @returns {Object|null} the record, data field, and row and column highlights to update
     * @protected
     */
    getNavCell(step, moveRow) {
        let me           = this,
            {view}       = me,
            store        = view?.store,
            countRecords = store?.getCount() ?? 0,
            columnIndex, currentCell, dataFields, record, recordIndex, recover;

        if (countRecords < 1) {
            return null
        }

        dataFields = me.dataFields;

        if (!dataFields.length) {
            return null
        }

        currentCell = me.items[0];
        record      = currentCell ? me.getRecord(currentCell) : store.getAt(0);
        columnIndex = currentCell ? dataFields.indexOf(view.getDataField(currentCell)) : 0;
        recover     = !record || columnIndex < 0;

        if (recover) {
            record    ||= store.getAt(0);
            columnIndex = Math.max(0, columnIndex)
        } else if (moveRow) {
            recordIndex = (store.indexOf(record) + step) % countRecords;
            record      = store.getAt(recordIndex < 0 ? recordIndex + countRecords : recordIndex)
        } else {
            columnIndex = (columnIndex + step) % dataFields.length;
            columnIndex < 0 && (columnIndex += dataFields.length)
        }

        return {
            columnIndex,
            record,
            dataField   : dataFields[columnIndex],
            updateRow   : moveRow || recover,
            updateColumn: !moveRow || recover
        }
    }

    /**
     * Resolves a record from a logical cell ID.
     * @param {String} logicalId
     * @returns {Neo.data.Record|null}
     */
    getRecord(logicalId) {
        let {store}  = this.view,
            recordId = logicalId.split('__')[1];

        return store.get(recordId)
    }

    /**
     * @param {Object} data
     */
    onCellClick(data) {
        this.toggleSelection(data.data.currentTarget)
    }

    /**
     * @param {Object} data
     */
    onKeyDownDown(data) {
        this.onNavKeyRow(1)
    }

    /**
     * @param {Object} data
     */
    onKeyDownLeft(data) {
        this.onNavKeyColumn(-1)
    }

    /**
     * @param {Object} data
     */
    onKeyDownRight(data) {
        this.onNavKeyColumn(1)
    }

    /**
     * @param {Object} data
     */
    onKeyDownUp(data) {
        this.onNavKeyRow(-1)
    }

    /**
     * @param {Number} step
     */
    onNavKeyColumn(step) {
        let cell = this.getNavCell(step, false);

        cell && this.selectNavCell(cell)
    }

    /**
     * @param {Number} step
     */
    onNavKeyRow(step) {
        let cell = this.getNavCell(step, true);

        cell && this.selectNavCell(cell)
    }

    /**
     * @param {Neo.component.Base} component
     */
    register(component) {
        super.register(component);

        let me         = this,
            {id, view} = me,
            scope      = id;

        view.keys?._keys.push(
            {fn: 'onKeyDownDown'  ,key: 'Down'  ,scope},
            {fn: 'onKeyDownLeft'  ,key: 'Left'  ,scope},
            {fn: 'onKeyDownRight' ,key: 'Right' ,scope},
            {fn: 'onKeyDownUp'    ,key: 'Up'    ,scope}
        )
    }

    /**
     * Selects the resolved cell. Combined selection models also update their highlights.
     * @param {Object} cell
     * @param {Neo.data.Record} cell.record
     * @param {String} cell.dataField
     * @protected
     */
    selectNavCell({record, dataField}) {
        this.select(this.view.getCellId(record, dataField))
    }

    /**
     * @summary Detaches the table container's `cellClick` listener and key bindings before delegating to `Model#unregister`.
     */
    unregister() {
        let me         = this,
            {id, view} = me;

        if (view) {
            view.parent?.un('cellClick', me.onCellClick, me);

            view.keys?.removeKeys([
                {fn: 'onKeyDownDown'  ,key: 'Down'  ,scope: id},
                {fn: 'onKeyDownLeft'  ,key: 'Left'  ,scope: id},
                {fn: 'onKeyDownRight' ,key: 'Right' ,scope: id},
                {fn: 'onKeyDownUp'    ,key: 'Up'    ,scope: id}
            ])
        }

        super.unregister()
    }
}

export default Neo.setupClass(CellModel);
