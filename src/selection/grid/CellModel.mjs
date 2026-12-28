import BaseModel from './BaseModel.mjs';

/**
 * @summary Grid selection model for cells: a click toggles a cell, the arrow keys move the selection.
 *
 * Set it with `view: {selectionModel: CellModel}` on a {@link Neo.grid.Container}. The grid's default is
 * {@link Neo.selection.grid.RowModel}.
 * @class Neo.selection.grid.CellModel
 * @extends Neo.selection.grid.BaseModel
 */
class CellModel extends BaseModel {
    static config = {
        /**
         * @member {String} className='Neo.selection.grid.CellModel'
         * @protected
         */
        className: 'Neo.selection.grid.CellModel',
        /**
         * @member {String} ntype='selection-grid-cellmodel'
         * @protected
         */
        ntype: 'selection-grid-cellmodel',
        /**
         * @member {String} cls='neo-selection-cellmodel'
         * @protected
         */
        cls: 'neo-selection-cellmodel',
        /**
         * @member {Boolean} selectsCells=true
         * @protected
         */
        selectsCells: true,
        /**
         * @member {String} workerKeys='Ctrl+End Ctrl+Home End Home PageDown PageUp'
         * @protected
         */
        workerKeys: 'Ctrl+End Ctrl+Home End Home PageDown PageUp'
    }

    /**
     *
     */
    addDomListener() {
        let me            = this,
            {view}        = me,
            {parent}      = view,
            gridContainer = view.gridContainer || parent, // Fallback if no specific Multi-Body structure
            listener      = {cellClick: me.onCellClick, scope: me};

        gridContainer.on(listener)
    }

    /**
     * @summary Returns the index of the row a key moves from: the selected cell's, and without one the base answer.
     * @returns {Number} -1 for a cell whose row the store no longer holds
     * @protected
     */
    getNavigationIndex() {
        let me = this;

        return me.hasSelection() ? me.view.store.indexOf(me.getRecord(me.items[0])) : super.getNavigationIndex()
    }

    /**
     * Resolves a record from a logical cell ID, through the lookup a DOM event takes, so an integer key resolves too.
     * @param {String} logicalId
     * @returns {Neo.data.Record|null}
     */
    getRecord(logicalId) {
        return this.view.getRecordFromLogicalId(logicalId)
    }

    /**
     * Toggles the clicked cell. A model that {@link #selectsColumns} toggles the cell's column with it.
     * @param {Object} data
     */
    onCellClick(data) {
        let me                  = this,
            {view}              = me,
            {dataField, record} = data,
            logicalId;

        // The single View-owned model listens once on the gridContainer, so each cell click is
        // processed exactly once regardless of which body fired it.

        if (record && dataField) {
            logicalId = view.getLogicalCellId(record, dataField);

            me.selectsColumns && me.setSelectedColumns(me.isSelected(logicalId) ? [] : [dataField]);
            me.toggleSelection(logicalId)
        }
    }

    /**
     * @param {Object} data
     */
    onKeyDownDown(data) {
        this.canNavigate(data) && this.onNavKeyRow(1)
    }

    /**
     * The last cell of the row, with `Ctrl` of the last row
     * @param {Object} data
     */
    onKeyDownEnd(data) {
        let me = this;

        me.canJump(data) && me.onNavKeyRow(data.ctrlKey ? me.getRowStep(Infinity) : 0, me.dataFields.at(-1))
    }

    /**
     * The first cell of the row, with `Ctrl` of the first row
     * @param {Object} data
     */
    onKeyDownHome(data) {
        let me = this;

        me.canJump(data) && me.onNavKeyRow(data.ctrlKey ? me.getRowStep(-Infinity) : 0, me.dataFields[0])
    }

    /**
     * @param {Object} data
     */
    onKeyDownLeft(data) {
        this.canNavigate(data) && this.onNavKeyColumn(-1)
    }

    /**
     * @param {Object} data
     */
    onKeyDownPageDown(data) {
        this.canJump(data) && this.onNavKeyPage(1)
    }

    /**
     * @param {Object} data
     */
    onKeyDownPageUp(data) {
        this.canJump(data) && this.onNavKeyPage(-1)
    }

    /**
     * @param {Object} data
     */
    onKeyDownRight(data) {
        this.canNavigate(data) && this.onNavKeyColumn(1)
    }

    /**
     * @param {Object} data
     */
    onKeyDownUp(data) {
        this.canNavigate(data) && this.onNavKeyRow(-1)
    }

    /**
     * Moves the cell selection `step` columns along. A model that {@link #selectsColumns} moves the column with it.
     * @param {Number} step
     */
    onNavKeyColumn(step) {
        let me                 = this,
            {dataFields, view} = me,
            {store}            = view,
            currentColumn, currentIndex, newIndex, record;

        me.selectsColumns && me.stepSelectedColumn(step);

        if (me.hasSelection()) {
            currentColumn = view.getDataField(me.items[0]);
            record        = me.getRecord(me.items[0])
        } else {
            currentColumn = dataFields[0];
            record        = store.getAt(0)
        }

        if (!record || !dataFields.length) {
            return
        }

        currentIndex = dataFields.indexOf(currentColumn);
        newIndex     = (currentIndex + step) % dataFields.length;

        while (newIndex < 0) {
            newIndex += dataFields.length
        }

        me.select(view.getLogicalCellId(record, dataFields[newIndex]));

        view.gridContainer.scrollByColumns(view.gridContainer.columns.indexOf(dataFields[newIndex]), 0)
    }

    /**
     * Moves the cell selection `step` rows along, in its column or to the given one. A model that
     * {@link #selectsColumns} moves the column with it.
     * @param {Number} step
     * @param {String} [toField] The dataField of another column to move to
     */
    onNavKeyRow(step, toField) {
        let me              = this,
            {view}          = me,
            {gridContainer} = view,
            dataField       = toField ?? (me.hasSelection() ? view.getDataField(me.items[0]) : me.dataFields[0]),
            record          = me.stepRow(step);

        if (!record || dataField == null) {
            return
        }

        if (toField != null) {
            me.selectsColumns && me.setSelectedColumns([toField]);
            gridContainer.scrollByColumns(gridContainer.columns.indexOf(toField), 0)
        }

        me.select(view.getLogicalCellId(record, dataField))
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
            {fn: 'onKeyDownDown'     ,key: 'Down'     ,scope},
            {fn: 'onKeyDownEnd'      ,key: 'End'      ,scope},
            {fn: 'onKeyDownHome'     ,key: 'Home'     ,scope},
            {fn: 'onKeyDownLeft'     ,key: 'Left'     ,scope},
            {fn: 'onKeyDownPageDown' ,key: 'PageDown' ,scope},
            {fn: 'onKeyDownPageUp'   ,key: 'PageUp'   ,scope},
            {fn: 'onKeyDownRight'    ,key: 'Right'    ,scope},
            {fn: 'onKeyDownUp'       ,key: 'Up'       ,scope}
        )
    }

    /**
     * @summary Detaches the grid container's `cellClick` listener and key bindings before delegating to `BaseModel#unregister`.
     */
    unregister() {
        let me         = this,
            {id, view} = me;

        (view.gridContainer || view.parent)?.un('cellClick', me.onCellClick, me);

        view.keys?.removeKeys([
            {fn: 'onKeyDownDown'     ,key: 'Down'     ,scope: id},
            {fn: 'onKeyDownEnd'      ,key: 'End'      ,scope: id},
            {fn: 'onKeyDownHome'     ,key: 'Home'     ,scope: id},
            {fn: 'onKeyDownLeft'     ,key: 'Left'     ,scope: id},
            {fn: 'onKeyDownPageDown' ,key: 'PageDown' ,scope: id},
            {fn: 'onKeyDownPageUp'   ,key: 'PageUp'   ,scope: id},
            {fn: 'onKeyDownRight'    ,key: 'Right'    ,scope: id},
            {fn: 'onKeyDownUp'       ,key: 'Up'       ,scope: id}
        ]);

        super.unregister()
    }
}

export default Neo.setupClass(CellModel);
