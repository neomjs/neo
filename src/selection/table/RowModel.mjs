import BaseModel from './BaseModel.mjs';

/**
 * @summary Row selection model for Neo.table.Body.
 *
 * Row selection model for `Neo.table.Body`. When {@link #modifierClickEvents} is `true`, modifier clicks fire
 * `altSelect` > `ctrlSelect` > `metaSelect` > `shiftSelect` on `view` with `{data, record}` instead of toggling.
 * @class Neo.selection.table.RowModel
 * @extends Neo.selection.table.BaseModel
 */
class RowModel extends BaseModel {
    static config = {
        /**
         * @member {String} className='Neo.selection.table.RowModel'
         * @protected
         */
        className: 'Neo.selection.table.RowModel',
        /**
         * @member {String} ntype='selection-table-rowmodel'
         * @protected
         */
        ntype: 'selection-table-rowmodel',
        /**
         * @member {String} cls='neo-selection-rowmodel'
         * @protected
         */
        cls: 'neo-selection-rowmodel',
        /**
         * @member {Boolean} modifierClickEvents=false
         */
        modifierClickEvents: false
    }

    /**
     * @param {Record} record
     * @returns {Boolean}
     */
    hasAnnotations(record) {
        return !!Object.getOwnPropertyDescriptor(record.__proto__, this.view.selectedRecordField)
    }

    /**
     *
     */
    addDomListener() {
        let me = this;

        me.view.parent.on('rowClick', me.onRowClick, me)
    }

    /**
     * Resolves a rendered row id and checks that its index still belongs to that row.
     * @param {String} rowId
     * @returns {Neo.data.Record|null}
     * @protected
     */
    getRenderedRowRecord(rowId) {
        let {view} = this,
            record = view.getRecordByRowId(rowId);

        return record && view.getRowId(record) === rowId ? record : null
    }

    /**
     * @summary Resolves a row id to its record so the select event carries the record itself.
     * @param {Object|Number|String} item
     * @returns {Object|Number|String}
     */
    getSelectionRecord(item) {
        if (!Neo.isObject(item)) {
            let record = this.view?.getRecord?.(item);

            if (record) {
                return record
            }
        }

        return super.getSelectionRecord(item)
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
    onKeyDownUp(data) {
        this.onNavKeyRow(-1)
    }

    /**
     * @param {Number} step
     */
    onNavKeyRow(step) {
        let me           = this,
            {view}       = me,
            store        = view?.store,
            countRecords = store?.getCount() ?? 0,
            currentIndex = 0,
            newIndex, record, rowId;

        // An empty store has no row to move to: the modulo below would be NaN and store.getAt(0) undefined
        if (countRecords < 1) {
            return
        }

        if (me.hasSelection()) {
            rowId        = me.items[0];
            record       = me.getRowRecord(rowId) ?? me.getRenderedRowRecord(rowId);
            currentIndex = store.indexOf(record)
        }

        newIndex = currentIndex < 0 ? 0 : (currentIndex + step) % countRecords;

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
            rowId = view.getRowId(record);

            if (rowId) {
                me.select(rowId)
            }
        }
    }

    /**
     * @summary Fires modifier-key select events when `modifierClickEvents` is enabled, or toggles row selection.
     * @param {Object} data
     */
    onRowClick(data) {
        let me        = this,
            eventData = data.data,
            id        = eventData.currentTarget,
            {view}    = me,
            isSelected, record;

        if (id) {
            record = data.record || view.getRecord(id);

            if (me.modifierClickEvents && eventData.altKey) {
                view.fire('altSelect', {data: eventData, record})
            } else if (me.modifierClickEvents && eventData.ctrlKey) {
                view.fire('ctrlSelect', {data: eventData, record})
            } else if (me.modifierClickEvents && eventData.metaKey) {
                view.fire('metaSelect', {data: eventData, record})
            } else if (me.modifierClickEvents && eventData.shiftKey) {
                view.fire('shiftSelect', {data: eventData, record})
            } else if (me.hasAnnotations(record)) {
                me.updateAnnotations(record)
            } else {
                me.toggleSelection(id);

                isSelected = me.isSelected(id);

                if (!isSelected) {
                    view.onDeselect?.(record);
                    view.fire('deselect', {record})
                }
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
            {fn: 'onKeyDownDown', key: 'Down', scope: id},
            {fn: 'onKeyDownUp',   key: 'Up',   scope: id}
        )
    }

    /**
     * @summary Detaches the table container's `rowClick` listener and key bindings before delegating to `Model#unregister`.
     */
    unregister() {
        let me         = this,
            {id, view} = me;

        if (view) {
            view.parent?.un('rowClick', me.onRowClick, me);

            view.keys?.removeKeys([
                {fn: 'onKeyDownDown', key: 'Down', scope: id},
                {fn: 'onKeyDownUp',   key: 'Up',   scope: id}
            ])
        }

        super.unregister()
    }

    /**
     * @param {Record} record
     */
    updateAnnotations(record) {
        let me               = this,
            {view}           = me,
            rowId            = view.getRowId(record),
            isSelected       = me.isSelected(rowId),
            annotationsField = view.selectedRecordField;

        if (me.singleSelect) {
            if (isSelected) {
                record[annotationsField] = false
            } else {
                me.items.forEach(rowId => {
                    // We can use setSilent(), since the last change will trigger a view update
                    me.getRenderedRowRecord(rowId)?.setSilent({[annotationsField]: false})
                });

                record[annotationsField] = true
            }
        } else {
            record[annotationsField] = !record[annotationsField]
        }
    }
}

export default Neo.setupClass(RowModel);
