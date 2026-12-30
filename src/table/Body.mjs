import AbstractComponent     from '../component/Abstract.mjs';
import ClassSystemUtil       from '../util/ClassSystem.mjs';
import Component             from '../component/Base.mjs';
import NeoArray              from '../util/Array.mjs';
import RowModel              from '../selection/table/RowModel.mjs';
import VDomUtil              from '../util/VDom.mjs';
import {resolveCellRenderer} from '../util/CellRenderer.mjs';

/**
 * @summary Renders table rows and keeps their cells synchronized with store changes.
 *
 * Store row batches rebuild the affected rendered rows together, preserving the scroll position.
 * @class Neo.table.Body
 * @extends Neo.component.Base
 */
class TableBody extends Component {
    static config = {
        /**
         * @member {String} className='Neo.table.Body'
         * @protected
         */
        className: 'Neo.table.Body',
        /**
         * @member {String} ntype='table-body'
         * @protected
         */
        ntype: 'table-body',
        /**
         * @member {String[]} baseCls=['neo-table-body']
         */
        baseCls: ['neo-table-body'],
        /**
         * Define which model field contains the value of colspan definitions
         * @member {String} colspanField='colspan'
         */
        colspanField: 'colspan',
        /**
         * @member {String|null} containerId=null
         * @protected
         */
        containerId: null,
        /**
         * @member {Boolean} highlightModifiedCells_=false
         * @reactive
         */
        highlightModifiedCells_: false,
        /**
         * Additional used keys for the selection model
         * @member {Object} keys
         */
        keys: {},
        /**
         * @member {Object} recordVnodeMap={}
         */
        recordVnodeMap: {},
        /**
         * @member {String} selectedRecordField='annotations.selected'
         */
        selectedRecordField: 'annotations.selected',
        /**
         * @member {Neo.selection.Model} selectionModel_=null
         * @reactive
         */
        selectionModel_: null,
        /**
         * @member {Neo.data.Store|null} store_=null
         * @reactive
         */
        store_: null,
        /**
         * @member {Boolean} useInternalId=true
         */
        useInternalId: true,
        /**
         * @member {Boolean} useRowRecordIds=true
         */
        useRowRecordIds: true,
        /**
         * @member {Object} _vdom={tag:'tbody',tabIndex:-1,cn:[]}
         */
        _vdom:
        {tag: 'tbody', tabIndex: -1, cn: []}
    }

    /**
     * Component instances created by this body from cell renderer config descriptors, keyed by cell ID.
     * @member {Map<String, Neo.core.Base>|null} createdCellComponents=null
     * @protected
     */
    createdCellComponents = null
    /**
     * Cell IDs visited during an active `createViewData()` pass to purge stale `createdCellComponents`.
     * @member {Set<String>|null} renderedCellIds=null
     * @protected
     */
    renderedCellIds = null

    /**
     * @member {String[]} selectedRows
     */
    get selectedRows() {
        if (this.selectionModel.ntype === 'selection-table-rowmodel') {
            return this.selectionModel.items
        }

        return []
    }

    /**
     * @param config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([{
            click   : me.onCellClick,
            dblclick: me.onCellDoubleClick,
            delegate: '.neo-table-cell',
            scope   : me
        }, {
            click   : me.onRowClick,
            dblclick: me.onRowDoubleClick,
            delegate: '.neo-table-row',
            scope   : me
        }])
    }

    /**
     * @summary Relays the mounted state to all body-owned cell components.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);
        this.createdCellComponents?.forEach(component => component.mounted = value)
    }

    /**
     * @summary Registers a newly assigned selection model once the body is constructed.
     * @param {Neo.selection.Model|null} value    The new selection model instance
     * @param {Neo.selection.Model|null} oldValue The previous selection model instance
     * @protected
     */
    afterSetSelectionModel(value, oldValue) {
        this.isConstructed && value?.register(this)
    }

    /**
     * Triggered after the store config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetStore(value, oldValue) {
        let me        = this,
            listeners = {
                filter              : me.onStoreFilter,
                load                : me.onStoreLoad,
                recordBaselineChange: me.onStoreRecordBaselineChange,
                recordChange        : me.onStoreRecordChange,
                rowsChange          : me.onStoreRowsChange,
                scope               : me
            };

        oldValue?.un(listeners);
        value   ?.on(listeners);
    }

    /**
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetTheme(value, oldValue) {
        super.afterSetTheme(value, oldValue);
        this.createdCellComponents?.forEach(component => {
            if (component.applyParentTheme) {
                component.applyParentTheme(value)
            } else {
                component.theme = value
            }
        })
    }

    /**
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);
        value && this.createdCellComponents?.forEach(component => component.windowId = value)
    }

    /**
     * @summary Builds a `<td>` VDOM config from a column renderer's output.
     *
     * A column renderer may return a primitive (`String`, `Number`, `Date`), `{html|text, cls}`, a VDOM
     * child config object, a `Neo.component.Abstract` / `Neo.core.Base` instance, or a Neo config
     * descriptor (`{module}`, `{ntype}`, or `{className}`). Config-created instances belong to the body
     * (`createdCellComponents`) and are destroyed when their cell stops rendering them or the body is
     * destroyed, while returned instances stay the caller's.
     *
     * @param {Object}              data
     * @param {String}              [data.cellId]
     * @param {Object}              data.column
     * @param {Number}              data.columnIndex
     * @param {Object}              data.record
     * @param {Number}              data.rowIndex
     * @param {Neo.table.Container} data.tableContainer
     * @returns {Object}
     */
    applyRendererOutput({cellId, column, columnIndex, record, rowIndex, tableContainer}) {
        let me          = this,
            cellCls     = ['neo-table-cell'],
            colspan     = record[me.colspanField],
            {dataField} = column,
            {model}     = me.store,
            fieldValue  = record[dataField],
            hasStore    = !!model, // todo: remove as soon as all tables use stores (examples table)
            {vdom}      = me,
            cellConfig, rendererOutput;

        if (!model?.getField(dataField)) {
            let nsArray   = dataField.split('.'),
                fieldName = nsArray.pop();

            fieldValue = Neo.ns(nsArray, false, record[Symbol.for('data')])?.[fieldName]
        }

        if (fieldValue === null || fieldValue === undefined) {
            fieldValue = ''
        }

        if (!cellId) {
            // todo: remove the else part as soon as all tables use stores (examples table)
            if (hasStore) {
                cellId = me.getCellId(record, column.dataField)
            } else {
                cellId = vdom.cn[rowIndex]?.cn[me.getColumn(column.dataField, true)]?.id || Neo.getId('td')
            }
        }

        let renderer = Neo.isString(column.renderer) ? resolveCellRenderer(column) : column.renderer;

        rendererOutput = renderer ? renderer.call(column.rendererScope || tableContainer, {
            column,
            columnIndex,
            component: me.createdCellComponents?.get(cellId),
            dataField,
            record,
            rowIndex,
            tableContainer,
            value    : fieldValue
        }) : fieldValue;

        if (Neo.typeOf(rendererOutput) === 'Object' && (rendererOutput.className || rendererOutput.module || rendererOutput.ntype)) {
            let instance = me.createdCellComponents?.get(cellId);

            if (
                instance &&
                !instance.isDestroyed &&
                (!rendererOutput.className || instance.className   === rendererOutput.className) &&
                (!rendererOutput.module    || instance.constructor === rendererOutput.module) &&
                (!rendererOutput.ntype     || instance.ntype       === rendererOutput.ntype)
            ) {
                let config = {...rendererOutput};
                delete config.className;
                delete config.module;
                delete config.ntype;

                instance.set(config)
            } else {
                instance?.destroy();

                instance = ClassSystemUtil.beforeSetInstance(rendererOutput, null, {
                    appName        : me.appName,
                    mounted        : me.mounted,
                    parentComponent: me,
                    parentId       : me.id,
                    theme          : me.theme,
                    windowId       : me.windowId
                });

                (me.createdCellComponents ??= new Map()).set(cellId, instance)
            }

            me.renderedCellIds?.add(cellId);
            rendererOutput = instance
        } else if (me.createdCellComponents?.has(cellId)) {
            me.createdCellComponents.get(cellId).destroy();
            me.createdCellComponents.delete(cellId)
        }

        switch (Neo.typeOf(rendererOutput)) {
            case 'NeoInstance': {
                me.updateDepth = -1;
                rendererOutput = [rendererOutput instanceof AbstractComponent ? rendererOutput.createVdomReference() : rendererOutput.vdom];
                break
            }
            case 'Object': {
                if (Object.hasOwn(rendererOutput, 'html') || Object.hasOwn(rendererOutput, 'text')) {
                    rendererOutput.cls && cellCls.push(...rendererOutput.cls);
                } else {
                    rendererOutput = [rendererOutput];
                }
                break
            }
            case 'Date':
            case 'Number':
            case 'String': {
                rendererOutput = {
                    cls : cellCls,
                    html: rendererOutput?.toString()
                };
                break
            }
        }

        if (rendererOutput === null || rendererOutput === undefined) {
            rendererOutput = ''
        }

        if (column.cellAlign !== 'left') {
            cellCls.push('neo-' + column.cellAlign)
        }

        if (me.highlightModifiedCells) {
            if (record.isModifiedField(dataField)) {
                cellCls.push('neo-is-modified')
            }
        }

        cellConfig = {
            tag  : 'td',
            id   : cellId,
            cls  : cellCls,
            style: Neo.isObject(rendererOutput.style) ? {...rendererOutput.style} : (rendererOutput.style || {})
        };

        if (colspan && Object.keys(colspan).includes(dataField)) {
            cellConfig.colspan = colspan[dataField]
        }

        if (Neo.typeOf(rendererOutput) === 'Object') {
            if (Object.hasOwn(rendererOutput, 'html')) {
                cellConfig.html = String(rendererOutput.html ?? '')
            } else {
                cellConfig.text = String(rendererOutput.text ?? '')
            }
        } else {
            cellConfig.cn = rendererOutput
        }

        return cellConfig
    }

    /**
     * Triggered before the selectionModel config gets changed.
     * @param {Neo.selection.Model} value
     * @param {Neo.selection.Model} oldValue
     * @protected
     */
    beforeSetSelectionModel(value, oldValue) {
        oldValue?.destroy();

        return ClassSystemUtil.beforeSetInstance(value, RowModel)
    }

    /**
     * @summary Builds a `<tr>` VDOM node for a record, applying column renderers, colspans, flex widths, and sticky left/right dock offsets.
     * @param {Object} opts            Row creation options
     * @param {Object} opts.record     The record to render
     * @param {Number} [opts.rowIndex] Optional row index in the bound store
     * @returns {Object}
     */
    createRow({record, rowIndex}) {
        if (!Neo.isNumber(rowIndex)) {
            rowIndex = this.store.indexOf(record)
        }

        let me               = this,
            tableContainer   = me.parent,
            colspan          = record[me.colspanField],
            colspanKeys      = colspan && Object.keys(colspan),
            columns          = tableContainer.items[0].items,
            colCount         = columns.length,
            dockLeftMargin   = 0,
            dockRightMargin  = 0,
            id               = me.getRowId(record, rowIndex),
            rightDockedByEnd = [],
            {selectedRows}   = me,
            trCls            = me.getTrClass(record, rowIndex),
            config, column, endIndex, i, span, tableRow;

        me.recordVnodeMap[id] = rowIndex;

        if (selectedRows && record[me.selectedRecordField]) {
            NeoArray.add(selectedRows, id)
        }

        if (selectedRows?.includes(id)) {
            trCls.push('neo-selected');

            me.parent.fire('select', {
                record
            })
        }

        tableRow = {
            tag: 'tr',
            id,
            cls: trCls,
            cn : []
        };

        for (i=0; i < colCount; i++) {
            column = columns[i];
            config = me.applyRendererOutput({column, columnIndex: i, record, rowIndex, tableContainer});
            span   = colspanKeys?.includes(column.dataField) ? Math.max(0, colspan[column.dataField] - 1) : 0;

            if (column.dock) {
                config.cls = ['neo-locked', ...config.cls || []];

                if (column.dock === 'left') {
                    config.style.left = dockLeftMargin + 'px';
                    dockLeftMargin += (column.width + 1) // todo: borders fix
                } else if (column.dock === 'right') {
                    endIndex = Math.min(colCount - 1, i + span);
                    rightDockedByEnd[endIndex] = config
                }
            }

            if (column.flex) {
                config.style.width = '100%'
            }

            tableRow.cn.push(config);

            if (span > 0) {
                for (let k = 1; k <= span; k++) {
                    let skippedColumn = columns[i + k];

                    if (skippedColumn) {
                        if (skippedColumn.dock === 'left') {
                            dockLeftMargin += (skippedColumn.width + 1) // todo: borders fix
                        }

                        if (me.createdCellComponents?.size > 0 && me.store?.model) {
                            let skippedCellId = me.getCellId(record, skippedColumn.dataField);

                            if (me.createdCellComponents.has(skippedCellId)) {
                                me.createdCellComponents.get(skippedCellId).destroy();
                                me.createdCellComponents.delete(skippedCellId)
                            }
                        }
                    }
                }

                i += span
            }
        }

        for (i = colCount - 1; i >= 0; i--) {
            if (rightDockedByEnd[i]) {
                rightDockedByEnd[i].style.right = dockRightMargin + 'px'
            }

            if (columns[i].dock === 'right') {
                dockRightMargin += (columns[i].width + 1) // todo: borders fix
            }
        }

        // the dock margins are the same for each row. A single set() lets the container sync its scrollbar rule once.
        rowIndex === 0 && tableContainer.set({dockLeftMargin, dockRightMargin});

        return tableRow
    }

    /**
     *
     */
    createViewData() {
        let me                    = this,
            {selectedRows, store} = me,
            countRecords          = store.getCount(),
            i                     = 0,
            rows                  = [];

        me.renderedCellIds = new Set();

        for (; i < countRecords; i++) {
            rows.push(me.createRow({record: store.getAt(i), rowIndex: i}))
        }

        // Without a row 0, createRow() never reports the dock margins, so derive them from the columns
        countRecords === 0 && me.parent.set(me.getDockMargins());

        if (me.createdCellComponents?.size > 0) {
            for (const [cellId, instance] of me.createdCellComponents) {
                if (!me.renderedCellIds.has(cellId)) {
                    instance.destroy();
                    me.createdCellComponents.delete(cellId)
                }
            }
        }

        me.renderedCellIds = null;

        me.vdom.cn = rows;

        me.promiseUpdate().then(() => {
            if (selectedRows?.length > 0) {
                // this logic only works for selection.table.RowModel
                Neo.main.DomAccess.scrollToTableRow({id: selectedRows[0], windowId: me.windowId})
            }
        })
    }

    /**
     * @summary Tears down body-owned cell components, selection model, and store listeners before component destruction.
     * @param {...*} args Arguments forwarded to `super.destroy`
     */
    destroy(...args) {
        let me = this;

        me.destroyCreatedCellComponents();
        me.selectionModel?.destroy?.();
        me.store = null;
        super.destroy(...args)
    }

    /**
     * Destroys all body-owned cell components stored in `createdCellComponents` and clears the map.
     * @protected
     */
    destroyCreatedCellComponents() {
        let {createdCellComponents} = this;

        if (createdCellComponents?.size > 0) {
            createdCellComponents.forEach(instance => instance.destroy());
            createdCellComponents.clear()
        }
    }

    /**
     * @param {Object} data
     * @param {String} eventName
     */
    fireCellEvent(data, eventName) {
        let me        = this,
            id        = data.currentTarget,
            dataField = me.getCellDataField(id),
            record    = me.getRecord(id);

        me.parent.fire(eventName, {body: me, data, dataField, record})
    }

    /**
     * @param {Object} data
     * @param {String} eventName
     */
    fireRowEvent(data, eventName) {
        let me     = this,
            id     = data.currentTarget,
            record = me.getRecord(id);

        me.parent.fire(eventName, {body: me, data, record})
    }

    /**
     * @param {String} cellId
     * @returns {String}
     */
    getCellDataField(cellId) {
        return cellId.split('__')[2]
    }

    /**
     * @param {Object} record
     * @param {String} dataField
     * @returns {String}
     */
    getCellId(record, dataField) {
        return this.id + '__' + this.getRecordId(record) + '__' + dataField
    }

    /**
     * Get a table column or column index by a given field name
     * @param {String} field
     * @param {Boolean} returnIndex=false
     * @returns {Object|Number|null}
     */
    getColumn(field, returnIndex=false) {
        let container = this.parent,
            columns   = container.headerToolbar.items,
            i         = 0,
            len       = columns.length,
            column;

        for (; i < len; i++) {
            column = columns[i];

            if (column.dataField === field) {
                return returnIndex ? i : column
            }
        }

        return null
    }

    /**
     * @param {String} cellId
     * @returns {String}
     */
    getDataField(cellId) {
        return cellId.split('__')[2]
    }

    /**
     * @summary Sums the widths of the left and right docked columns, matching the offsets {@link #createRow} computes.
     * @returns {{dockLeftMargin: Number, dockRightMargin: Number}}
     * @protected
     */
    getDockMargins() {
        let dockLeftMargin  = 0,
            dockRightMargin = 0;

        (this.parent.items?.[0]?.items || []).forEach(column => {
            if (column.dock === 'left') {
                dockLeftMargin += (column.width + 1) // todo: borders fix
            } else if (column.dock === 'right') {
                dockRightMargin += (column.width + 1) // todo: borders fix
            }
        });

        return {dockLeftMargin, dockRightMargin}
    }

    /**
     * Get the matching record by passing a row id, a cell id or an id inside a table cell.
     * @param {String} nodeId
     * @returns {Object|null}
     */
    getRecord(nodeId) {
        let me     = this,
            record = me.getRecordByRowId(nodeId),
            node, parentNodes;

        if (record) {
            return record;
        }

        // Check if nodeId is a recordId
        record = me.store.get(nodeId);
        if (record) return record;

        parentNodes = VDomUtil.getParentNodes(me.vdom, nodeId);

        for (node of parentNodes) {
            record = me.getRecordByRowId(node.id);

            if (record) {
                return record
            }
        }

        return null
    }

    /**
     * @param {String} rowId
     * @returns {Object}
     */
    getRecordByRowId(rowId) {
        return this.store.getAt(this.recordVnodeMap[rowId])
    }

    /**
     * @param {Object} record
     * @returns {String|Number}
     */
    getRecordId(record) {
        let me      = this,
            {store} = me;

        return me.useInternalId ? store.getInternalId(record) : store.getKey(record)
    }

    /**
     * @param {Object} record
     * @param {Number} [index]
     * @returns {String}
     */
    getRowId(record, index) {
        let me      = this,
            {store} = me;

        if (me.useRowRecordIds) {
            return `${me.id}__tr__${me.getRecordId(record)}`
        } else {
            index = Neo.isNumber(index) ? index : store.indexOf(record);
            return me.vdom.cn[index]?.id || Neo.getId('tr')
        }
    }

    /**
     * Override this method to apply custom CSS rules to table rows
     * @param {Object} record
     * @param {Number} rowIndex
     * @returns {String[]}
     */
    getTrClass(record, rowIndex) {
        return ['neo-table-row']
    }

    /**
     * @param {Object} data
     */
    onCellClick(data) {
        this.fireCellEvent(data, 'cellClick')
    }

    /**
     * @param {Object} data
     */
    onCellDoubleClick(data) {
        this.fireCellEvent(data, 'cellDoubleClick')
    }

    /**
     *
     */
    onConstructed() {
        super.onConstructed();
        this.selectionModel?.register(this)
    }

    /**
     * @param {Object} data
     */
    onRowClick(data) {
        this.fireRowEvent(data, 'rowClick')
    }

    /**
     * @param {Object} data
     */
    onRowDoubleClick(data) {
        this.fireRowEvent(data, 'rowDoubleClick')
    }

    /**
     *
     */
    onStoreFilter() {
        this.onStoreLoad()
    }

    /**
     * @param {Object}   data
     * @param {Object[]} data.items
     * @param {Number}   [data.total]
     * @protected
     *
     * The scroll-to-top nudge is a detached dispatch: it fires 50ms after the mount check, so by
     * the time the message is sent the body may be destroyed (`core.Base#destroy` rejects pending
     * timeouts with `Neo.isDestroyed`) or the destination window may be gone (`worker.Base`
     * rejects with `code: 'NEO_DEAD_PORT'`). Both are expected outcomes of a scroll into somewhere
     * that no longer exists, not failures to report — and because a store load runs on every
     * collection mutation, leaving either unhandled turns a ticking feed into one uncaught
     * rejection per tick. Anything else IS a live failure, and this chain has no caller to
     * propagate to, so the console is the honest terminal surface.
     */
    onStoreLoad(data) {
        let me         = this,
            {windowId} = me,
            vdomRoot;

        /*
         * Fast path to handle clearing all rows (e.g., store.removeAll()).
         * A full vdom diff against all existing rows is a performance bottleneck.
         * This logic bypasses the standard update() cycle by directly clearing the vdom,
         * vnode cache and the real DOM via textContent.
         */
        if (data?.items.length < 1) {
            me.destroyCreatedCellComponents();

            vdomRoot = me.getVdomRoot();

            // No change, opt out
            if (vdomRoot.cn.length < 1) {
                return
            }

            vdomRoot.cn = [];

            if (me.getVnodeRoot()) {
                me.getVnodeRoot().childNodes = [];

                Neo.applyDeltas(windowId, {
                    id         : vdomRoot.id,
                    textContent: ''
                })
            }

            return
        }

        me.createViewData();

        if (me.mounted) {
            me.timeout(50)
                .then(() => Neo.main.DomAccess.scrollTo({
                    direction: 'top',
                    id       : me.vdom.id,
                    value    : 0,
                    windowId
                }))
                .catch(reason => {
                    reason !== Neo.isDestroyed && !Neo.currentWorker?.isDeparture?.(reason, windowId) &&
                        console.error('table.Body: scroll-to-top dispatch failed', {reason, windowId})
                })
        }
    }

    /**
     * @summary Repaints tracking indicators after a reset. A value-change repaint covers only the cells it edited.
     * @param {Object} data
     * @param {Neo.data.Record} data.record
     * @protected
     */
    onStoreRecordBaselineChange({record}) {
        let me = this;

        if (me.highlightModifiedCells) {
            me.onStoreRowsChange({keys: [me.store.getKey(record)]})
        }
    }

    /**
     * @summary Repaints an individual record edit while preserving docked/flex cell attributes, leaving batch repaints to {@link #onStoreRowsChange}.
     * E.g. myRecord.foo = 'bar';
     * @param {Object}         opts           Record change payload
     * @param {Object[]}       opts.fields    Each field object contains the keys: name, oldValue, value
     * @param {Boolean}        [opts.isBatch] True when part of a bulk store batch
     * @param {Neo.data.Model} opts.model     The model instance of the changed record
     * @param {Object}         opts.record    The modified record
     */
    onStoreRecordChange({fields, isBatch, record}) {
        let me                     = this,
            {selectionModel, vdom} = me,
            cellId, cellNode, cellVdom, column, columnIndex, fieldNames, needsUpdate, rowIndex, selected, slotIndex, tableContainer;

        if (isBatch) {
            selected = fields.find(field => field.name === me.selectedRecordField);

            if (selected && selectionModel?.ntype === 'selection-table-rowmodel') {
                selectionModel[selected.value ? 'select' : 'deselect'](me.getRowId(record))
            }
            return
        }

        fieldNames     = fields.map(field => field.name);
        needsUpdate    = false;
        rowIndex       = me.store.indexOf(record);
        tableContainer = me.parent;

        if (fieldNames.includes(me.colspanField)) {
            // A filtered record has no row
            if (rowIndex > -1) {
                me.vdom.cn[rowIndex] = me.createRow({record, rowIndex});
                me.update()
            }
        } else {
            fields.forEach(field => {
                if (field.name === me.selectedRecordField) {
                    if (selectionModel?.ntype === 'selection-table-rowmodel') {
                        selectionModel[field.value ? 'select' : 'deselect'](me.getRowId(record))
                    }
                } else {
                    cellId   = me.getCellId(record, field.name);
                    cellNode = VDomUtil.find(vdom, cellId);

                    // the vdom might not exist yet => nothing to do in this case
                    if (cellNode?.vdom) {
                        column = me.getColumn(field.name);

                        if (column) {
                            slotIndex   = cellNode.index;
                            columnIndex = me.getColumn(field.name, true);
                            needsUpdate = true;
                            cellVdom    = me.applyRendererOutput({cellId, column, columnIndex, record, rowIndex, tableContainer});

                            if (column.dock) {
                                NeoArray.unshift(cellVdom.cls, 'neo-locked');

                                if (column.dock === 'left' && cellNode.vdom.style?.left !== undefined) {
                                    cellVdom.style.left = cellNode.vdom.style.left
                                } else if (column.dock === 'right' && cellNode.vdom.style?.right !== undefined) {
                                    cellVdom.style.right = cellNode.vdom.style.right
                                }
                            }

                            if (column.flex) {
                                cellVdom.style.width = '100%'
                            }

                            cellNode.parentNode.cn[slotIndex] = cellVdom
                        }
                    }
                }
            })
        }

        needsUpdate && me.update()
    }

    /**
     * @summary Rebuilds the mounted rows changed by a store batch in one update, without a load or scroll reset.
     * Rows outside the rendered view are not read through a hydrating accessor.
     * @param {Object} data
     * @param {Array} data.keys The keys of the rows changed by {@link Neo.data.Store#updateRows}
     */
    onStoreRowsChange({keys}) {
        let me          = this,
            {store}     = me,
            needsUpdate = false,
            record, rowIndex;

        keys.forEach(key => {
            record   = store.getRow(key);
            rowIndex = store.indexOf(record);

            if (rowIndex >= 0 && me.vdom.cn[rowIndex]) {
                me.vdom.cn[rowIndex] = me.createRow({record, rowIndex});
                needsUpdate = true
            }
        });

        if (needsUpdate) {
            me.updateDepth = -1;
            me.update()
        }
    }
}

/**
 * Fires when a click deselects a row.
 * @event deselect
 * @param {Object}          data
 * @param {Neo.data.Record} data.record
 */

/**
 * Fires once when the selection changes to a row, by a click, an arrow key or code.
 * @event select
 * @param {Object}            data
 * @param {Neo.data.Record}   [data.record]  The selected row, when it is a single one
 * @param {Neo.data.Record[]} data.records   The newly selected rows
 * @param {String[]}          data.selection The ids of all selected rows
 */

export default Neo.setupClass(TableBody);
