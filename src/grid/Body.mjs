import Collection     from '../collection/Base.mjs';
import Component      from '../component/Base.mjs';
import Performance    from '../util/Performance.mjs';
import Row            from './Row.mjs';
import VDomUtil       from '../util/VDom.mjs';
import VNodeUtil      from '../util/VNode.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

/**
 * @summary Manages the scrollable viewport and row rendering for the Grid.
 *
 * `Neo.grid.Body` is the engine behind the Grid's virtual scrolling. It extends {@link Neo.component.Base} rather than
 * `Neo.container.Base` to enforce a strict **Row Pooling** architecture.
 *
 * **Why Component and not Container?**
 * Since the Grid uses a **Fixed-DOM-Order** strategy, the standard Container APIs (`add`, `remove`, `move`) are
 * fundamentally incompatible with the row pooling logic. By extending `Component`, we hide these unsafe methods
 * while manually implementing the necessary config propagation (theme, appName, windowId) to the managed Row instances.
 *
 * **Row Pooling:**
 * Instead of creating a component for every record in the store, it uses a pool:
 *
 * 1.  It creates a fixed pool of {@link Neo.grid.Row} components based on the visible height + a buffer.
 * 2.  As the user scrolls, these Row instances are recycled. Their `record` and `rowIndex` configs are updated via
 *     {@link Neo.grid.Row#updateContent}, triggering a lightweight VDOM update.
 * 3.  It calculates the `mountedRows` (rendered DOM nodes) and `visibleRows` (viewport intersection) to optimize rendering.
 *
 * This architecture ensures O(1) performance for record updates and constant memory usage regardless of dataset size.
 *
 * **Fixed-DOM-Order Strategy:**
 * To maximize scrolling performance, `Body` uses a "recycling in place" strategy. The Row components in the `items`
 * array and the corresponding DOM nodes in `vdom.cn` **never change their order**.
 *
 * - When a row scrolls off the top, it remains the "first" child in the DOM but is visually repositioned
 *   to the bottom via CSS transform (`translate3d`) and updated with new record content.
 * - This approach eliminates `moveNode`, `insertNode`, and `removeNode` operations, resulting in
 *   zero layout thrashing during scrolling.
 *
 * @class Neo.grid.Body
 * @extends Neo.component.Base
 * @see Neo.grid.Row
 * @see Neo.grid.Container
 */
class GridBody extends Component {
    static config = {
        /**
         * @member {String} className='Neo.grid.Body'
         * @protected
         */
        className: 'Neo.grid.Body',
        /**
         * @member {String} ntype='grid-body'
         * @protected
         */
        ntype: 'grid-body',
        /**
         * Internal flag. Gets calculated after mounting grid.Body rows
         * @member {Number} availableWidth_=0
         * @reactive
         */
        availableWidth_: 0,
        /**
         * @member {String[]} baseCls=['neo-grid-body']
         * @protected
         */
        baseCls: ['neo-grid-body'],
        /**
         * The number of columns (cells) to paint before the first and after the last visible column,
         * to enhance the scrolling performance
         * @member {Number} bufferColumnRange_=0
         * @reactive
         */
        bufferColumnRange_: 0,
        /**
         * The pool size for recyclable cells.
         * Auto-calculated based on mounted columns range.
         * @member {Number|null} cellPoolSize_=null
         * @protected
         * @reactive
         */
        cellPoolSize_: null,
        /**
         * Define which model field contains the value of colspan definitions
         * @member {String} colspanField='colspan'
         */
        colspanField: 'colspan',
        /**
         * @member {Neo.collection.Base|null} columnPositions_=null
         * @protected
         * @reactive
         */
        columnPositions_: null,
        /**
         * Internal flag. Gets calculated after mounting grid.Body rows
         * @member {Number} containerWidth_=0
         * @reactive
         */
        containerWidth_: 0,
        /**
         * @member {Neo.grid.Container|null} gridContainer=null
         * @protected
         */
        gridContainer: null,
        /**
         * Shows the modified-cell corner for tracked fields. A theme can also set
         * `--neo-grid-cell-color-modified` and `--neo-grid-cell-font-style-modified` to style the value.
         * @member {Boolean} highlightModifiedCells_=false
         * @reactive
         */
        highlightModifiedCells_: false,
        /**
         * @member {Boolean} isScrolling_=false
         * @reactive
         */
        isScrolling_: false,
        /**
         * Additional used keys for the selection model
         * @member {Object} keys
         */
        keys: {},
        /**
         * Stores the indexes of the first & last mounted columns, including bufferColumnRange.
         *
         * **Assign this, never write it by index** — {@link #afterSetMountedColumns} delegates to
         * {@link Neo.grid.View#createViewData} so the assignment is the repaint trigger.
         * @member {Number[]} mountedColumns_=[0,0]
         * @protected
         * @reactive
         */
        mountedColumns_: {
            [isDescriptor]: true,
            clone         : 'shallow',
            cloneOnGet    : 'none',
            value         : [0, 0]
        },
        /**
         * The grid region this body renders (`'start'`, `'center'`, or `'end'`), set by {@link Neo.grid.View}.
         * @member {'start'|'center'|'end'} region='center'
         */
        region: 'center',
        /**
         * @member {String} role='rowgroup'
         * @reactive
         */
        role: 'rowgroup',
        /**
         * @member {Number} scrollLeft_=0
         * @protected
         * @reactive
         */
        scrollLeft_: 0,
        /**
         * Gives even rows a different background-color. {@link Neo.grid.View#stripedRows} owns it and sets every
         * body's: a value set on one body is lost when a lock change re-creates the bodies, and a body config's value
         * seeds the View's.
         * @member {Boolean} stripedRows_=true
         * @reactive
         */
        stripedRows_: true,
        /**
         * @member {Boolean} useInternalId=true
         */
        useInternalId: true,
        /**
         * @member {Boolean} useRowRecordIds=true
         */
        useRowRecordIds: true,
        /**
         * Stores the indexes of the first & last painted columns.
         * Written through by index; uses `clone: 'shallow'` and `cloneOnGet: 'none'`.
         * @member {Number[]} visibleColumns_=[0,0]
         * @protected
         * @reactive
         */
        visibleColumns_: {
            [isDescriptor]: true,
            clone         : 'shallow',
            cloneOnGet    : 'none',
            value         : [0, 0]
        },
        /**
         * @member {String[]|null} wrapperCls=null
         * @reactive
         */
        wrapperCls: null,
        /**
         * @member {Object} _vdom
         */
        _vdom: {cn: []}
    }

    /**
     * Pool length last materialized into `vdomRoot.cn`, so unchanged scroll passes skip rebuilding `cn`.
     * @member {Number} #cnPoolSize=-1
     */
    #cnPoolSize = -1
    /**
     * Internal cache for the last mountedColumns state.
     * Used to detect horizontal scrolling/resizing to force row updates.
     * @member {Number[]|null} #lastMountedColumns=null
     */
    #lastMountedColumns = null
    /**
     * Last {@link #rowMeasureVdom} materialized into `vdomRoot.cn`.
     * @member {Object|null} #lastRowMeasureVdom=null
     */
    #lastRowMeasureVdom = null
    /**
     * @member {Object[]} items=[]
     */
    items = []
    /**
     * Style-scoped hidden text projection owned by the View. Its identity never enters the physical row pool.
     * @member {Object|null} rowMeasureVdom=null
     */
    rowMeasureVdom = null

    /**
     * @summary Whether this body's rows are the grid's ARIA rows: true for the first region present, which is
     * `start` when the grid has locked-start columns and `center` otherwise. The rows of the other regions take
     * `role="none"`, and {@link Neo.grid.View#getAriaRowOwns} assigns ownership.
     * @member {Boolean} isAriaLeadRegion
     */
    get isAriaLeadRegion() {
        let me = this;

        return me.region === 'start' || (me.region === 'center' && !me.gridContainer?.lockedStartColumns?.length)
    }

    /**
     * The view's page offset: 0 unless fixed rows scroll in pages, see {@link Neo.grid.View#pageOffset}
     * @member {Number} pageOffset
     */
    get pageOffset() {
        return this.gridContainer?.view?.pageOffset || 0
    }

    /**
     * The view's row geometry in content-sized mode, else `null`: a fixed-height body positions rows by
     * `index × rowHeight`. All three bodies of a view read the same instance.
     * @member {Neo.grid.RowGeometry|null} rowGeometry
     */
    get rowGeometry() {
        return this.gridContainer?.view?.rowGeometry || null
    }

    /**
     * Configured fixed row height in px from the owning {@link Neo.grid.Container}.
     * @member {Number} rowHeight
     */
    get rowHeight() {
        return this.gridContainer?.rowHeight || 0
    }

    /**
     * A body configures, instantiates, holds and exposes no selection model: the grid's one model is
     * {@link Neo.grid.View#selectionModel}, and a row paints the View's projected selection. The
     * setter is the migration guard — a leftover `body: {selectionModel}` fails loudly here.
     * @param {*} value
     */
    set selectionModel(value) {
        throw new Error('grid.Body carries no selection model: configure it on the View — grid.Container#view.selectionModel, or grid.view.selectionModel at runtime')
    }

    /**
     * The owning grid's store, subscribed to once by {@link Neo.grid.View}.
     * @member {Neo.data.Store|Neo.data.TreeStore|null} store
     */
    get store() {
        return this.gridContainer?.store || null
    }

    /**
     * The owning {@link Neo.grid.View} that orchestrates this body's row window and flushes.
     * @member {Neo.grid.View|null} view
     */
    get view() {
        return this.gridContainer?.view || null
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([{
            click   : me.onCellClick,
            dblclick: me.onCellDoubleClick,
            delegate: '.neo-grid-cell',
            scope   : me
        }, {
            click      : me.onRowClick,
            contextmenu: me.onRowContextMenu,
            dblclick   : me.onRowDoubleClick,
            delegate   : '.neo-grid-row',
            scope      : me
        }])
    }

    /**
     * Optional hook triggered after a VDOM update completes (including Main thread paint).
     * Used by `Neo.grid.ScrollManager` to measure the real-time VDOM worker pipeline roundtrip
     * latency (RTT) during active scrolling, enabling Predictive Delta Injection.
     * Content-sized rows measure the rows the update rendered.
     * @protected
     */
    afterExecuteVdomUpdate() {
        let me = this;

        if (me.isScrolling) {
            Performance.markEnd('grid.scroll:' + me.id)
        }

        me.rowGeometry && me.gridContainer.view.fire('rowMeasureRequest')
    }

    /**
     * Triggered after the appName config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetAppName(value, oldValue) {
        let me = this;

        super.afterSetAppName(value, oldValue);

        if (value) {
            for (let i = 0, len = me.items.length; i < len; i++) {
                me.items[i].appName = value
            }
        }
    }

    /**
     * Triggered after the availableWidth config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetAvailableWidth(value, oldValue) {
        if (value > 0) {
            let me              = this,
                {gridContainer} = me,
                scrollbar       = gridContainer?.horizontalScrollbar;

            me.vdom.width = value + 'px';
            me.update();

            // Per-region sync into the horizontal scrollbar: the center feeds the spacer (the
            // scrollable content), the locked bodies feed the flanking margins which scope the
            // scrollbar's scrollport to the center clip width — keeping its scrollLeft range
            // identical to the center toolbar's, so the addon's verbatim copy stays exact.
            if (scrollbar) {
                if      (me.region === 'center') {scrollbar.centerWidth = value}
                else if (me.region === 'start')  {scrollbar.startWidth  = value}
                else if (me.region === 'end')    {scrollbar.endWidth    = value}
            }
        }
    }

    /**
     * Triggered after the bufferColumnRange config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetBufferColumnRange(value, oldValue) {
        if (oldValue !== undefined) {
            this.refreshColumns(true)
        }
    }

    /**
     * Triggered after the containerWidth config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetContainerWidth(value, oldValue) {
        if (value > 0 && !this.view?.sizingBodies) {
            // A width-invariant region — e.g. a single-column locked-end body whose mounted range is
            // always [0, 0] regardless of width — would never render its rows once measured if we
            // relied on the mounted-range side effect. refreshColumns() guarantees the repaint.
            this.refreshColumns()
        }
    }

    /**
     * Triggered after the isScrolling config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetIsScrolling(value, oldValue) {
        this.toggleCls('neo-is-scrolling', value);
        this.fire('isScrollingChange', {value})
    }

    /**
     * Triggered after the mounted config got changed.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        if (oldValue !== undefined) {
            let i = 0, len = this.items.length, item;
            for (; i < len; i++) {
                item = this.items[i];
                if (!item.vdom.removeDom) {
                    item.mounted = value
                }
            }
        }
    }

    /**
     * Triggered after the mountedColumns config got changed
     * @param {Number[]} value
     * @param {Number[]} oldValue
     * @protected
     */
    afterSetMountedColumns(value, oldValue) {
        oldValue && this.view?.createViewData()
    }

    /**
     * Triggered after the scrollLeft config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetScrollLeft(value, oldValue) {
        this.updateMountedAndVisibleColumns()
    }

    /**
     * Refreshes rows via the owning View after a direct stripe change.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetStripedRows(value, oldValue) {
        if (oldValue !== undefined) {
            this.view?.createViewData(false, true)
        }
    }

    /**
     * Triggered after the theme config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetTheme(value, oldValue) {
        let me = this;

        super.afterSetTheme(value, oldValue);

        if (value) {
            for (let i = 0, len = me.items.length; i < len; i++) {
                me.items[i].theme = value
            }
        }
    }

    /**
     * Triggered after the windowId config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        let me = this;

        super.afterSetWindowId(value, oldValue);

        if (value) {
            for (let i = 0, len = me.items.length; i < len; i++) {
                me.items[i].windowId = value
            }
        }
    }

    /**
     * Optional hook triggered right before the VDOM payload is dispatched to the worker.
     * Starts the RTT measurement timer.
     * @protected
     */
    beforeExecuteVdomUpdate() {
        if (this.isScrolling) {
            Performance.markStart('grid.scroll:' + this.id)
        }
    }

    /**
     * Triggered before the columnPositions config gets read
     * @param {Neo.collection.Base|null} value
     * @returns {Neo.collection.Base}
     * @protected
     */
    beforeGetColumnPositions(value) {
        if (!value) {
            this._columnPositions = value = Neo.create({
                keyProperty: 'dataField',
                module     : Collection
            })
        }

        return value
    }

    /**
     * @summary Projects `{record.<field>}` token values for the rows currently rendered in {@link #items}.
     *
     * Walks only the live row pool (`this.items`), never `store.getAt(0..count)`, so lazy records outside
     * the rendered viewport window stay unhydrated. Keys the map strictly by each rendered row's stable
     * `data-record-id` (`String(this.getRecordId(row.record))`), never by the pooled DOM slot id (`__row-N`).
     * @override
     * @returns {Object|undefined}
     * @protected
     */
    buildNativeDragZoneRecords() {
        let me     = this,
            fields = me.getNativeDragZoneRecordFields(),
            key, record, records, row;

        if (!fields.length) {
            return me.nativeDragZone?.records
        }

        records = {...me.nativeDragZone?.records};

        for (row of me.items) {
            record = row?.record;

            if (record) {
                key = me.getRecordId(record);

                if (key !== undefined && key !== null && key !== '') {
                    records[String(key)] = Object.fromEntries(fields.map(field => {
                        let value = typeof record.get === 'function' ? record.get(field) : record[field];
                        return [field, value === undefined || value === null ? '' : String(value)]
                    }))
                }
            }
        }

        return records
    }

    /**
     * @summary Sizes this body's pooled {@link Neo.grid.Row} array to `needed`, rebuilding `vdomRoot.cn` only when
     * the pool length or {@link #rowMeasureVdom} actually changed.
     * @param {Number} [needed=this.items.length] Target pool size computed by {@link Neo.grid.View}.
     * @returns {Boolean} True when `vdomRoot.cn` was updated.
     * @protected
     */
    createRowPool(needed=this.items.length) {
        let me      = this,
            current = me.items.length,
            delta   = needed - current,
            measure = me.rowMeasureVdom ?? null,
            i;

        if (delta > 0) {
            // One push per row, never a spread of the batch: a row registers its id as it is created
            for (i = 0; i < delta; i++) {
                me.items.push(Neo.create({
                    module       : Row,
                    appName      : me.appName,
                    gridContainer: me.gridContainer,
                    id           : `${me.id}__row-${current + i}`,
                    parentId     : me.id,
                    record       : null,
                    rowIndex     : -1,
                    theme        : me.theme,
                    windowId     : me.windowId
                }))
            }
        } else if (delta < 0) {
            let retired = {};

            for (i = current - 1; i >= needed; i--) {
                let row = me.items.pop();

                retired[row.id] = row.vnode;
                row.destroy()
            }

            me.vnode && VNodeUtil.unlinkRetiredReferences(me.vnode, retired)
        }

        if (delta !== 0 || me.#cnPoolSize !== needed || me.#lastRowMeasureVdom !== measure) {
            let vdomRoot = me.getVdomRoot();

            vdomRoot.cn = me.items.map(item => item.createVdomReference());
            measure && vdomRoot.cn.push(measure);

            me.#cnPoolSize         = needed;
            me.#lastRowMeasureVdom = measure;
            return true
        }

        return false
    }

    /**
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        for (let i = 0, len = me.items.length; i < len; i++) {
            me.items[i].destroy()
        }

        super.destroy(...args)
    }

    /**
     * @param {Object} data
     * @param {String} eventName
     */
    fireCellEvent(data, eventName) {
        let me = this,
            id = data.currentTarget,
            dataField, record, recordId, target;

        for (target of data.path) {
            if (target.data?.field) {
                dataField = target.data.field;
                recordId  = target.data.recordId;
                record    = me.getRecord(recordId);
                break
            }
        }

        if (!dataField) {
            dataField = me.getCellDataField(id);
            record    = me.getRecord(id)
        }

        // The record can be gone before its event arrives
        if (record || !recordId) {
            me.gridContainer.fire(eventName, {body: me, data, dataField, record})
        }
    }

    /**
     * @param {Object} data
     * @param {String} eventName
     */
    fireRowEvent(data, eventName) {
        let me = this,
            id = data.currentTarget,
            record, recordId, target;

        for (target of data.path) {
            if (target.cls?.includes('neo-grid-row') && target.data?.recordId) {
                recordId = target.data.recordId;
                // The row id is the id getRecordId wrote: it resolves in the identity mode that produced it, or a
                // business key equal to a live internal id would hand the row's event to the namesake record.
                record   = me.gridContainer?.getRecordById?.(recordId) ?? me.getRecord(recordId);
                break
            }
        }

        if (!recordId) {
            record = me.getRecord(id)
        }

        if (record || !recordId) {
            me.gridContainer.fire(eventName, {body: me, data, record})
        }
    }

    /**
     * @param {String} cellId
     * @returns {String}
     */
    getCellDataField(cellId) {
        return this.getDataField(cellId)
    }

    /**
     * Resolves the physical cell id for a rowIndex / dataField pair. Pooled cells (`hideMode ===
     * 'removeDom'` and not locked — mirroring {@link Neo.grid.Row#createVdom}) resolve through the
     * MATERIALIZED slot binding: Row stamps `data.field` into every rendered cell, and pool slots
     * keep that render-time binding even while `columnPositions` gets re-ordered mid-drag
     * (`switchItems` moves the collection per switch). Index math over a live collection goes stale
     * one switch in; reading the rendered binding cannot. Falls back to the region-local
     * `columnPositions` index only before the first render pass.
     * @param {Number} rowIndex
     * @param {String} dataField
     * @returns {String}
     */
    getCellId(rowIndex, dataField) {
        let me            = this,
            column        = me.getColumn(dataField),
            rowId         = me.getRowId(rowIndex),
            firstRowCells = me.items?.[0]?.vdom?.cn,
            columnIndex, i, len, node, poolIndex;

        if (column?.hideMode === 'removeDom' && !column.locked) {
            if (firstRowCells) {
                for (i = 0, len = firstRowCells.length; i < len; i++) {
                    node = firstRowCells[i];

                    if (node.data?.field === dataField && node.id?.includes('__cell-')) {
                        poolIndex = node.id.split('__cell-')[1];
                        return `${rowId}__cell-${poolIndex}`
                    }
                }
            }

            columnIndex = me.columnPositions.indexOf(dataField);

            if (columnIndex > -1) {
                return `${rowId}__cell-${columnIndex % me.cellPoolSize}`
            }
        }

        return `${rowId}__${dataField}`
    }

    /**
     * Get a grid column or column index by a given field name
     * @param {String} field
     * @param {Boolean} [returnIndex=false]
     * @returns {Object|Number|null}
     */
    getColumn(field, returnIndex=false) {
        let {columns} = this.gridContainer,
            column    = columns.get(field);

        if (column) {
            return returnIndex ? columns.indexOf(column) : column
        }

        return null
    }

    /**
     * Get all painted column cells (visible + buffer range)
     * @param {String} dataField
     * @returns {Object[]}
     */
    getColumnCells(dataField) {
        let me          = this,
            cells       = [],
            columnIndex = -1,
            firstRow    = me.items[0].vdom,
            i           = 0,
            len         = firstRow.cn.length,
            cell;

        // Columns might get moved via drag&drop, so let's check for the current match
        for (; i < len; i++) {
            if (dataField === me.getDataField(firstRow.cn[i].id)) {
                columnIndex = i;
                break
            }
        }

        if (columnIndex > -1) {
            for (i = 0, len = me.items.length; i < len; i++) {
                cell = me.items[i].vdom.cn[columnIndex];
                cell && cells.push(cell)
            }
        }

        return cells
    }

    /**
     * Resolves the dataField for a physical cell id — the inverse of {@link #getCellId}.
     * Pooled cell ids resolve through the MATERIALIZED slot binding ({@link Neo.grid.Row#createVdom}
     * stamps `data.field` into every rendered cell): pool slots keep their render-time column
     * binding even while `columnPositions` gets re-ordered mid-drag, so index math over the live
     * collection goes stale one switch in. Falls back to the region-local index math only before
     * the first render pass.
     * @param {String} cellId
     * @returns {String}
     */
    getDataField(cellId) {
        if (cellId.includes('__cell-')) {
            let me                                              = this,
                poolIndex                                       = cellId.split('__cell-')[1],
                firstRowCells                                   = me.items?.[0]?.vdom?.cn,
                columns                                         = me.gridContainer.columns,
                {cellPoolSize, columnPositions, mountedColumns} = me,
                column, dataField, i, len, node;

            if (firstRowCells) {
                for (i = 0, len = firstRowCells.length; i < len; i++) {
                    node = firstRowCells[i];

                    if (node.id?.split('__cell-')[1] === poolIndex && node.data?.field) {
                        return node.data.field
                    }
                }
            }

            poolIndex = parseInt(poolIndex);

            for (i = mountedColumns[0], len = mountedColumns[1]; i <= len; i++) {
                if (i % cellPoolSize === poolIndex) {
                    dataField = columnPositions.getAt(i)?.dataField;
                    column    = dataField && columns.get(dataField);

                    // Sanity check: ensure this column is actually pooled
                    if (column && column.hideMode === 'removeDom' && !column.locked) {
                        return column.dataField
                    }
                }
            }
        }

        return cellId.split('__').pop()
    }

    /**
     * @param {Object} record
     * @param {String} dataField
     * @returns {String}
     */
    getLogicalCellId(record, dataField) {
        return `${this.getRecordId(record)}__${dataField}`
    }

    /**
     * Get the matching record by passing a row id, a cell id or an id inside a grid cell.
     * Limited to mounted rows (must be inside the vdom).
     * @param {String} nodeId
     * @returns {Object|null}
     */
    getRecord(nodeId) {
        let me     = this,
            record = me.getRecordByRowId(nodeId),
            node, parentNodes;

        if (record) {
            return record
        }

        // Check if nodeId is a recordId (internalId or PK). A DOM dataset delivers every id as a string,
        // so an integer-keyed store gets its number back.
        record = me.store.get(nodeId) ||
            (me.store.getKeyType()?.startsWith('int') && /^-?\d+$/.test(nodeId) ? me.store.get(Number(nodeId)) : null);

        if (record) {
            return record
        }

        parentNodes = VDomUtil.getParentNodes(me.vdom, nodeId);

        for (node of parentNodes || []) {
            record = me.getRecordByRowId(node.componentId || node.id);

            if (record) {
                return record
            }
        }

        return null
    }

    /**
     * @summary The record a row shows, read from the row's own `rowIndex`. A row outside the lead region carries no
     * `aria-rowindex`, so ARIA stays write-only for the engine.
     * @param {String} rowId
     * @returns {Record|null}
     */
    getRecordByRowId(rowId) {
        let rowIndex = Neo.getComponent(rowId)?.rowIndex;

        return Neo.isNumber(rowIndex) && rowIndex > -1 ? this.store.getAt(rowIndex) : null
    }

    /**
     * @param {String} logicalId
     * @returns {Neo.data.Model|null}
     */
    getRecordFromLogicalId(logicalId) {
        let dataField = this.getDataField(logicalId);

        return this.gridContainer?.getRecordById(logicalId.substring(0, logicalId.length - dataField.length - 2)) ?? null
    }

    /**
     * @param {Object} record
     * @returns {String|Number}
     */
    getRecordId(record) {
        let me = this;

        return me.useInternalId ? me.store.getInternalId(record) : me.store.getKey(record)
    }

    /**
     * @param {Object} record
     * @returns {Neo.grid.Row|null}
     */
    getRow(record) {
        let me          = this,
            mountedRows = me.view?.mountedRows,
            rowIndex    = me.store.indexOf(record);

        if (mountedRows && me.items.length > 0 && rowIndex > -1 && rowIndex >= mountedRows[0] && rowIndex < mountedRows[1]) {
            return me.items[rowIndex % me.items.length]
        }

        return null
    }

    /**
     * @summary Returns the CSS class list for a rendered grid row, merging any container-supplied row classes.
     * Override this method or implement `getRowClass(record, rowIndex)` on the owning grid container for custom row classes.
     * @param {Object} record
     * @param {Number} rowIndex
     * @returns {String[]}
     */
    getRowClass(record, rowIndex) {
        let extra = this.gridContainer?.getRowClass?.(record, rowIndex);

        return extra?.length ? ['neo-grid-row', ...extra] : ['neo-grid-row']
    }

    /**
     * @param {Number} rowIndex
     * @returns {String}
     */
    getRowId(rowIndex) {
        let me       = this,
            poolSize = me.view?.rowPoolSize || me.items.length;

        return `${me.id}__row-${poolSize ? rowIndex % poolSize : rowIndex}`
    }

    /**
     * @returns {Object[]} The new vdom items root
     */
    getVdomItemsRoot() {
        return this.vdom
    }

    /**
     * @override
     * @returns {*}
     */
    getVdomRoot() {
        return this.vdom
    }

    /**
     * @override
     * @returns {Neo.vdom.VNode}
     */
    getVnodeRoot() {
        return this.vnode
    }

    /**
     * @summary Returns true when {@link #mountedColumns} differs from the column window last painted by {@link #renderWindow}.
     * @returns {Boolean}
     * @protected
     */
    hasMountedColumnsChanged() {
        return !Neo.isEqual(this.mountedColumns, this.#lastMountedColumns)
    }

    /**
     * @summary Reproject retained rows on the next ready render when this region gains or loses ARIA row ownership.
     * @protected
     */
    invalidateRowProjection() {
        this.#lastMountedColumns = null
    }

    /**
     * Whether a DOM event happened inside a cell editor (`neo-grid-editor`, the class the Main thread and the
     * selection models also key on). Such a pointer event belongs to the editor: it neither focuses the View nor
     * reaches cell or row listeners, so a click in the input places the caret instead of selecting a cell.
     * @param {Object} data
     * @param {Object[]} data.path
     * @returns {Boolean}
     */
    isEditorEvent({path}) {
        return path.some(node => node.cls?.includes('neo-grid-editor'))
    }

    /**
     * @param {Object} data
     */
    onCellClick(data) {
        !this.isEditorEvent(data) && this.fireCellEvent(data, 'cellClick')
    }

    /**
     * @param {Object} data
     */
    onCellDoubleClick(data) {
        !this.isEditorEvent(data) && this.fireCellEvent(data, 'cellDoubleClick')
    }

    /**
     *
     */
    onConstructed() {
        super.onConstructed()
    }

    /**
     * @param {Object} data
     */
    onRowClick(data) {
        let me     = this,
            {view} = me.gridContainer;

        if (me.isEditorEvent(data)) {
            return
        }

        // Focus the View, not this physical body: a row activation in ANY body resolves to one
        // View-owned focus state (bodies are render/event delegates). preventScroll keeps the
        // row-click from moving the scroll position; the View's `keys` still catch Up/Down from here.
        // 'pointer' modality suppresses the accidental focus ring — a click is not a keyboard focus.
        view.focus({modality: 'pointer', preventScroll: true});
        me.fireRowEvent(data, 'rowClick')
    }

    /**
     * @summary Fires `rowContextMenu` for a right-clicked grid row unless an inline editor owns the target.
     * @param {Object} data
     */
    onRowContextMenu(data) {
        !this.isEditorEvent(data) && this.fireRowEvent(data, 'rowContextMenu')
    }

    /**
     * @param {Object} data
     */
    onRowDoubleClick(data) {
        !this.isEditorEvent(data) && this.fireRowEvent(data, 'rowDoubleClick')
    }

    /**
     * @summary Recomputes the mounted/visible column range silently and asks the owning View to repaint once.
     * @param {Boolean} [force=false] True when column geometry changed (widths / positions), disabling cell recycling.
     */
    refreshColumns(force=false) {
        let me = this;

        me.updateMountedAndVisibleColumns(force, true);
        me.view?.createViewData(false, force)
    }

    /**
     * @summary Projects the View-supplied vertical row window onto this region's row pool for its current columns.
     * Never flushes, never touches sibling bodies, and allocates no per-pass `usedMap` array.
     * @param {Object}  options
     * @param {Boolean} [options.force=false]  True to re-render rows even when record and index did not change.
     * @param {Number}  options.mountedEnd     Exclusive upper row index owned by {@link Neo.grid.View}.
     * @param {Number}  options.mountedStart   Inclusive lower row index owned by {@link Neo.grid.View}.
     * @param {Number}  options.poolSize       Shared row pool size owned by {@link Neo.grid.View}.
     * @returns {Boolean} True when this body's pool or any row's VDOM mutated.
     */
    renderWindow({force=false, mountedEnd, mountedStart, poolSize}) {
        let me      = this,
            {store} = me,
            recycle = true,
            dirty   = false,
            count, i, item, itemIndex, offset;

        if (me.isScrolling) {
            Performance.markStart('grid.createViewData:' + me.id)
        }

        // Auto-detect if columns changed (horizontal scroll or resize)
        if (!force && me.hasMountedColumnsChanged()) {
            force = true
        } else if (force) {
            recycle = false
        }

        me.#lastMountedColumns = [...me.mountedColumns];

        if (me.createRowPool(poolSize)) {
            dirty = true
        }

        poolSize = me.items.length;
        count    = mountedEnd - mountedStart;

        for (i = mountedStart; i < mountedEnd; i++) {
            itemIndex = i % poolSize;
            item      = me.items[itemIndex];

            if (item.updateContent({
                force,
                record  : store.getAt(i),
                recycle,
                rowIndex: i,
                silent  : true
            })) {
                dirty = true
            }
        }

        // Hide unused pool slots without allocating a per-pass usedMap array
        if (count < poolSize) {
            for (i = 0; i < poolSize; i++) {
                offset = count > 0 ? ((i - mountedStart) % poolSize + poolSize) % poolSize : poolSize;

                if (offset >= count) {
                    item = me.items[i];

                    if (item.record && item.updateContent({
                        record  : null,
                        rowIndex: -1,
                        silent  : true
                    })) {
                        dirty = true
                    }
                }
            }
        }

        dirty && me.nativeDragZone && me.refreshNativeDragZoneRecords();

        if (me.isScrolling) {
            Performance.markEnd('grid.createViewData:' + me.id)
        }

        return dirty
    }

    /**
     * @summary Updates this body's scroll height VDOM attribute without flushing.
     * @param {String|null} height Height CSS string (e.g. `'3200px'`), or null to drop it so CSS `height: 100%` applies.
     * @returns {Boolean} True when `vdom.height` changed.
     * @protected
     */
    setScrollHeight(height) {
        let {vdom} = this;

        if (height == null) {
            if (vdom.height === undefined) {
                return false
            }

            delete vdom.height;
            return true
        }

        if (vdom.height !== height) {
            vdom.height = height;
            return true
        }

        return false
    }

    /**
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            bufferColumnRange     : me.bufferColumnRange,
            colspanField          : me.colspanField,
            highlightModifiedCells: me.highlightModifiedCells,
            region                : me.region
        }
    }

    /**
     * @summary Lightweight live column-resize pass (`drag:move`) that writes updated `width` and `left` geometry
     * across active row VDOMs and ships them densely (`denseUpdate = true`) so concurrent row updates cannot skip
     * non-merged rows. Keeps its own body-level update because a column's width belongs to one region and no sibling
     * body's rows change during a resize. It moves the `columnPositions` entries in place, which the collection does
     * not announce, so it fires `cellPositionsChange` for anything else drawn from them.
     * @param {String} dataField The dataField of the resized column
     * @param {Number} newWidth The new width in pixels
     */
    updateCellPositions(dataField, newWidth) {
        let me              = this,
            columnPositions = me.columnPositions,
            colPos          = columnPositions.get(dataField),
            deltaWidth      = newWidth - colPos.width,
            count           = columnPositions.getCount(),
            isFollowing     = false,
            i, pos;

        if (deltaWidth === 0) {
            return
        }

        // 1. Update the JS config caches strictly by array order
        for (i = 0; i < count; i++) {
            pos = columnPositions.getAt(i);

            if (pos.dataField === dataField) {
                pos.width   = newWidth;
                isFollowing = true
            } else if (isFollowing) {
                pos.x += deltaWidth
            }
        }

        me.setSilent({
            availableWidth: me.availableWidth + deltaWidth
        });

        me.vdom.width = me.availableWidth + 'px';

        // 2. Update the VDOM of all active rows
        me.items.forEach(row => {
            let cells = row.vdom.cn,
                j     = 0,
                len   = cells.length,
                cell, field;

            for (; j < len; j++) {
                cell  = cells[j];
                field = cell.data?.field;

                if (field) {
                    if (field === dataField) {
                        cell.style.width = newWidth + 'px'
                    } else {
                        pos = columnPositions.get(field);

                        if (pos) {
                            cell.style.insetInlineStart = pos.x + 'px'
                        }
                    }
                }
            }
        });

        me.updateDepth = 2;
        me.denseUpdate = true;
        me.update();

        me.fire('cellPositionsChange', {dataField, width: newWidth})
    }

    /**
     * @param {Boolean} [force=false]
     * @param {Boolean} [silent=false] True to write `mountedColumns` / `cellPoolSize` without triggering a repaint.
     */
    updateMountedAndVisibleColumns(force=false, silent=false) {
        let me                                                                                 = this,
            {bufferColumnRange, cellPoolSize, columnPositions, mountedColumns, visibleColumns} = me,
            i                                                                                  = 0,
            countColumns                                                                       = columnPositions.getCount(),
            endIndex                                                                           = countColumns - 1,
            x                                                                                  = Math.abs(me.scrollLeft || 0),
            column, newPoolSize, startIndex = 0;

        if (countColumns < 1) {
            return
        }

        for (; i < countColumns; i++) {
            column = columnPositions.getAt(i);

            if (x >= column.x && x <= column.x + column.width) {
                startIndex = i
            }

            if (me.containerWidth + x < column.x) {
                endIndex = i - 1;
                break
            }
        }

        visibleColumns[0] = startIndex;
        visibleColumns[1] = endIndex;

        if (force || visibleColumns[0] <= mountedColumns[0] || visibleColumns[1] >= mountedColumns[1] || cellPoolSize === null) {
            startIndex = Math.max(0, visibleColumns[0] - bufferColumnRange);
            endIndex   = Math.min(countColumns - 1, visibleColumns[1] + bufferColumnRange);

            newPoolSize = endIndex - startIndex + 1;

            if (!force && cellPoolSize !== null) {
                newPoolSize = Math.max(cellPoolSize, newPoolSize)
            }

            if (silent) {
                if (newPoolSize !== cellPoolSize) {
                    me._cellPoolSize = newPoolSize
                }

                me._mountedColumns = [startIndex, endIndex]
            } else if (newPoolSize !== cellPoolSize) {
                me.set({
                    cellPoolSize  : newPoolSize,
                    mountedColumns: [startIndex, endIndex]
                })
            } else {
                me.mountedColumns = [startIndex, endIndex]
            }
        }
    }
}

/**
 * Fires after the body's `isScrolling` config changes.
 * @event isScrollingChange
 * @param {Object}  data
 * @param {Boolean} data.value The new scrolling state
 */

/**
 * Fires after a live column resize updates cell widths and positions in this body.
 * @event cellPositionsChange
 * @param {Object} data
 * @param {String} data.dataField The data field of the resized column
 * @param {Number} data.width     The new column width in pixels
 */

export default Neo.setupClass(GridBody);
