import BaseModel from './BaseModel.mjs';

/**
 * @summary Row selection model for Neo.grid.View.
 *
 * Row selection model for `Neo.grid.View`. When {@link #modifierClickEvents} is `true`, modifier clicks fire
 * `altSelect` > `ctrlSelect` > `metaSelect` > `shiftSelect` on `view` with `{data, record}` instead of toggling.
 * @class Neo.selection.grid.RowModel
 * @extends Neo.selection.grid.BaseModel
 */
class RowModel extends BaseModel {
    static config = {
        /**
         * @member {String} className='Neo.selection.grid.RowModel'
         * @protected
         */
        className: 'Neo.selection.grid.RowModel',
        /**
         * @member {String} ntype='selection-grid-rowmodel'
         * @protected
         */
        ntype: 'selection-grid-rowmodel',
        /**
         * @member {String} cls='neo-selection-rowmodel'
         * @protected
         */
        cls: 'neo-selection-rowmodel',
        /**
         * @member {Boolean} modifierClickEvents=false
         */
        modifierClickEvents: false,
        /**
         * @member {Boolean} selectsRows=true
         * @protected
         */
        selectsRows: true,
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
        let me     = this,
            target = me.view.gridContainer || me.view.parent;

        target.on('rowClick', me.onRowClick, me)
    }

    /**
     * @param {Object} data
     */
    onKeyDownDown(data) {
        this.canNavigate(data) && this.onNavKeyRow(1)
    }

    /**
     * The last row, with `Ctrl` as well
     * @param {Object} data
     */
    onKeyDownEnd(data) {
        let me = this;

        me.canJump(data) && me.onNavKeyRow(me.getRowStep(Infinity))
    }

    /**
     * The first row, with `Ctrl` as well
     * @param {Object} data
     */
    onKeyDownHome(data) {
        let me = this;

        me.canJump(data) && me.onNavKeyRow(me.getRowStep(-Infinity))
    }

    /**
     * WAI-ARIA treegrid: `Left` collapses the selected, expanded parent row
     * @param {Object} data
     */
    onKeyDownLeft(data) {
        this.canNavigate(data) && this.toggleSelectedTreeNode(false)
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
     * WAI-ARIA treegrid: `Right` expands the selected, collapsed parent row
     * @param {Object} data
     */
    onKeyDownRight(data) {
        this.canNavigate(data) && this.toggleSelectedTreeNode(true)
    }

    /**
     * @param {Object} data
     */
    onKeyDownUp(data) {
        this.canNavigate(data) && this.onNavKeyRow(-1)
    }

    /**
     * Moves the row selection `step` rows along. A key which stays on its row, such as `End` on the last one, scrolls
     * the row into view and fires nothing.
     * @param {Number} step
     */
    onNavKeyRow(step) {
        let me       = this,
            previous = [...me.selectedRows],
            record   = me.stepRow(step);

        if (record && !me.hasAnnotations(record) && !Neo.isEqual(previous, me.selectedRows)) {
            me.view.fire('select', {record});
            me.fireRowSelectionChange()
        }
    }

    /**
     * @summary Fires modifier-key select events when `modifierClickEvents` is enabled, or toggles row selection.
     * @param {Object} event
     */
    onRowClick(event) {
        let me     = this,
            {view} = me,
            {data} = event,
            record = event.record || me.getRecord(data.path),
            recordId;

        // The single View-owned model listens once on the gridContainer, so each row click is
        // processed exactly once regardless of which body fired it.

        if (record) {
            if (me.modifierClickEvents && data.altKey) {
                view.fire('altSelect', {data, record})
            } else if (me.modifierClickEvents && data.ctrlKey) {
                view.fire('ctrlSelect', {data, record})
            } else if (me.modifierClickEvents && data.metaKey) {
                view.fire('metaSelect', {data, record})
            } else if (me.modifierClickEvents && data.shiftKey) {
                view.fire('shiftSelect', {data, record})
            } else if (me.hasAnnotations(record)) {
                me.updateAnnotations(record)
            } else {
                recordId = view.getRecordId(record);

                me.toggleRowSelection(recordId);

                view.fire(me.isSelectedRow(recordId) ? 'select' : 'deselect', {record});
                me.fireRowSelectionChange()
            }
        }
    }

    /**
     * @param {Neo.component.Base} component
     */
    register(component) {
        super.register(component);

        let {id, view} = this;

        view.keys?._keys.push(
            {fn: 'onKeyDownDown',     key: 'Down',     scope: id},
            {fn: 'onKeyDownEnd',      key: 'End',      scope: id},
            {fn: 'onKeyDownHome',     key: 'Home',     scope: id},
            {fn: 'onKeyDownLeft',     key: 'Left',     scope: id},
            {fn: 'onKeyDownPageDown', key: 'PageDown', scope: id},
            {fn: 'onKeyDownPageUp',   key: 'PageUp',   scope: id},
            {fn: 'onKeyDownRight',    key: 'Right',    scope: id},
            {fn: 'onKeyDownUp',       key: 'Up',       scope: id}
        )
    }

    /**
     * Hands the single selected row of a tree grid to {@link Neo.grid.Container#toggleTreeNode}.
     * Nothing happens outside a tree grid, with no or more than one selected row, on a leaf, or when the row
     * already is in the requested state. The selection stays as it is in every case.
     * @param {Boolean} expand `true` to expand, `false` to collapse
     * @returns {Boolean} `true` if the row changed its expansion state
     * @protected
     */
    toggleSelectedTreeNode(expand) {
        let me             = this,
            gridContainer  = me.view?.gridContainer,
            {selectedRows} = me;

        if (!gridContainer?.isTreeGrid || selectedRows.length !== 1) {
            return false
        }

        return gridContainer.toggleTreeNode(me.getRowRecord(selectedRows[0]), expand)
    }

    /**
     * @summary Detaches the grid container's `rowClick` listener and key bindings before delegating to `BaseModel#unregister`.
     */
    unregister() {
        let me         = this,
            {id, view} = me;

        (view.gridContainer || view.parent)?.un('rowClick', me.onRowClick, me);

        view.keys?.removeKeys([
            {fn: 'onKeyDownDown',     key: 'Down',     scope: id},
            {fn: 'onKeyDownEnd',      key: 'End',      scope: id},
            {fn: 'onKeyDownHome',     key: 'Home',     scope: id},
            {fn: 'onKeyDownLeft',     key: 'Left',     scope: id},
            {fn: 'onKeyDownPageDown', key: 'PageDown', scope: id},
            {fn: 'onKeyDownPageUp',   key: 'PageUp',   scope: id},
            {fn: 'onKeyDownRight',    key: 'Right',    scope: id},
            {fn: 'onKeyDownUp',       key: 'Up',       scope: id}
        ]);

        super.unregister()
    }
}

export default Neo.setupClass(RowModel);
