import BaseModel from './BaseModel.mjs';

/**
 * @summary Grid selection model for one column at a time: a click toggles it, Left and Right move it.
 * @class Neo.selection.grid.ColumnModel
 * @extends Neo.selection.grid.BaseModel
 */
class ColumnModel extends BaseModel {
    static config = {
        /**
         * @member {String} className='Neo.selection.grid.ColumnModel'
         * @protected
         */
        className: 'Neo.selection.grid.ColumnModel',
        /**
         * @member {String} ntype='selection-grid-columnmodel'
         * @protected
         */
        ntype: 'selection-grid-columnmodel',
        /**
         * @member {String} cls='neo-selection-columnmodel'
         * @protected
         */
        cls: 'neo-selection-columnmodel',
        /**
         * @member {Boolean} selectsColumns=true
         * @protected
         */
        selectsColumns: true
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
     * @param args
     */
    destroy(...args) {
        let me            = this,
            {view}        = me,
            {parent}      = view,
            gridContainer = view.gridContainer || parent;

        gridContainer.un('cellClick', me.onCellClick, me);

        super.destroy(...args)
    }

    /**
     * @returns {Boolean}
     */
    hasSelection() {
        return this.selectedColumns.length > 0
    }

    /**
     * The View-owned model hears each click once, from whichever body received it.
     * @param {Object} data
     * @param {String} data.dataField
     */
    onCellClick({dataField}) {
        dataField && this.setSelectedColumns(this.isSelectedColumn(dataField) ? [] : [dataField])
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
    onKeyDownRight(data) {
        this.canNavigate(data) && this.onNavKeyColumn(1)
    }

    /**
     * @param {Number} step
     */
    onNavKeyColumn(step) {
        let me   = this,
            grid = me.view.gridContainer;

        me.stepSelectedColumn(step);
        if (me.selectedColumns.length) grid.scrollByColumns(grid.columns.indexOf(me.selectedColumns[0]), 0)
    }

    /**
     * @param {Neo.component.Base} component
     */
    register(component) {
        super.register(component);

        let {id, view} = this;

        view.keys?._keys.push(
            {fn: 'onKeyDownLeft',  key: 'Left',  scope: id},
            {fn: 'onKeyDownRight', key: 'Right', scope: id}
        )
    }

    /**
     *
     */
    unregister() {
        let {id, view} = this;

        view.keys?.removeKeys([
            {fn: 'onKeyDownLeft',  key: 'Left',  scope: id},
            {fn: 'onKeyDownRight', key: 'Right', scope: id}
        ]);

        super.unregister()
    }
}

export default Neo.setupClass(ColumnModel);
