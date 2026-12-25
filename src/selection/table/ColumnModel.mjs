import BaseModel from './BaseModel.mjs';
import VDomUtil  from '../../util/VDom.mjs';

/**
 * @summary Table selection model for one column at a time: a click selects it, Left and Right move it.
 * @class Neo.selection.table.ColumnModel
 * @extends Neo.selection.table.BaseModel
 */
class ColumnModel extends BaseModel {
    static config = {
        /**
         * @member {String} className='Neo.selection.table.ColumnModel'
         * @protected
         */
        className: 'Neo.selection.table.ColumnModel',
        /**
         * @member {String} ntype='selection-table-columnmodel'
         * @protected
         */
        ntype: 'selection-table-columnmodel',
        /**
         * @member {String} cls='neo-selection-columnmodel'
         * @protected
         */
        cls: 'neo-selection-columnmodel'
    }

    /**
     *
     */
    addDomListener() {
        let me = this;

        me.view.parent.on('cellClick', me.onCellClick, me)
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

            me.select(columnNodeIds)
        }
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
     * @param {Number} step
     */
    onNavKeyColumn(step) {
        let me     = this,
            {view} = me,
            columnNodeIds, currentIndex, dataFields, index;

        if (!view?.vdom) {
            return
        }

        dataFields = me.dataFields;

        if (!dataFields.length) {
            return
        }

        currentIndex = me.hasSelection() ? dataFields.indexOf(view.getDataField(me.items[0])) : 0;
        index        = currentIndex < 0 ? 0 : (currentIndex + step) % dataFields.length;

        while (index < 0) {
            index += dataFields.length
        }

        columnNodeIds = VDomUtil.getColumnNodesIds(view.vdom, index);

        columnNodeIds.length && me.select(columnNodeIds)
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
     * @summary Detaches the table container's `cellClick` listener and key bindings before delegating to `Model#unregister`.
     */
    unregister() {
        let me         = this,
            {id, view} = me;

        if (view) {
            view.parent?.un('cellClick', me.onCellClick, me);

            view.keys?.removeKeys([
                {fn: 'onKeyDownLeft',  key: 'Left',  scope: id},
                {fn: 'onKeyDownRight', key: 'Right', scope: id}
            ])
        }

        super.unregister()
    }
}

export default Neo.setupClass(ColumnModel);
