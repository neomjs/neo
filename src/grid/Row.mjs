import AbstractComponent     from '../component/Abstract.mjs';
import Component             from '../component/Base.mjs';
import ComponentManager      from '../manager/Component.mjs';
import NeoArray              from '../util/Array.mjs';
import {resolveCellRenderer} from '../util/CellRenderer.mjs';

/**
 * @summary Represents a single visible row in the Grid.
 *
 * `Neo.grid.Row` is a specialized component designed for the **Row Pooling** architecture.
 * It is NOT destroyed when a record scrolls off-screen. Instead, it is **recycled**:
 * its `record` and `rowIndex` configs are updated to display new data.
 *
 * **Full Pool Rendering Strategy:**
 * To ensure O(1) scrolling performance and eliminate Garbage Collection (GC) pauses, this class
 * implements a "Full Pool Rendering" strategy for cell content. It renders a stable, fixed-size
 * array of cell nodes matching `gridBody.cellPoolSize`.
 *
 * - **Active Cells:** Cells corresponding to visible columns are rendered with content.
 * - **Inactive Cells:** Slots in the pool not currently needed by a column are rendered as
 *   lightweight placeholders (`display: none`).
 *
 * This guarantees that the VDOM structure (the number and order of child nodes) *never changes*
 * during horizontal scrolling. The browser only processes efficient attribute updates (style, content),
 * with **zero** DOM node insertions, removals, or reordering operations.
 *
 * **Split Dataset Strategy:**
 * To support the Fixed-DOM-Order strategy and robust event delegation, this class renders split data attributes
 * instead of composite IDs:
 *
 * - `data-record-id`: The stable ID of the record currently bound to this row.
 * - `data-field`: The data field name of the column (for cells).
 *
 * This avoids the need for fragile string parsing (e.g. `split('__')`) in event handlers.
 *
 * Key Responsibilities:
 * -   **Cell Rendering:** Generates the VDOM for all cells in the row based on the columns config.
 * -   **Granular Updates:** When a bound record changes, only this specific Row instance updates its VDOM, avoiding a full Grid re-render.
 * -   **Component Management:** Manages the lifecycle of cell components (e.g., Sparklines, Widgets) defined in `Neo.grid.column.Component`.
 * -   **Edit Projection:** Embeds the editor of `Neo.grid.plugin.CellEditing`'s active session into the cell rendering that
 *     session's record and column, on every render — the Row, not the plugin, decides where an edit is visible.
 *
 * @class Neo.grid.Row
 * @extends Neo.component.Base
 * @see Neo.grid.Body
 */
class Row extends Component {
    static config = {
        /**
         * @member {String} className='Neo.grid.Row'
         * @protected
         */
        className: 'Neo.grid.Row',
        /**
         * @member {String} ntype='grid-row'
         * @protected
         */
        ntype: 'grid-row',
        /**
         * @member {String[]} baseCls=['neo-grid-row']
         * @protected
         */
        baseCls: ['neo-grid-row'],
        /**
         * @member {Object|null} record=null
         */
        record: null,
        /**
         * @member {Number|null} rowIndex=null
         */
        rowIndex: null,
        /**
         * @member {Object} _vdom
         */
        _vdom: {cn: []}
    }

    /**
     * Last locale change payload applied to this row, deduplicating notifications when both
     * {@link Neo.grid.View#onLocaleChange} and the locale provider visit this row in the same tick.
     * @member {Object|null} #lastLocalePayload=null
     * @private
     */
    #lastLocalePayload = null
    /**
     * The view's page offset this row last rendered with, see {@link Neo.grid.View#pageOffset}
     * @member {Number} renderedPageOffset=0
     * @protected
     */
    renderedPageOffset = 0
    /**
     * The record version this row last painted, so silent record updates invalidate recycled rows.
     * @member {Number|null} renderedRecordVersion=null
     * @protected
     */
    renderedRecordVersion = null

    /**
     * Gives a recycled cell the id of its new slot. A content-sized text container inside it takes the matching
     * id, so no two elements of a row share one.
     * @param {Object} cell The cell's vdom
     * @param {String} id
     */
    static setCellId(cell, id) {
        let text = cell.cn?.[0];

        cell.id = id;

        if (text?.cls?.includes('neo-grid-cell-text')) {
            text.id = `${id}__text`
        }
    }

    /**
     * Triggered after an update of this row landed in the DOM, e.g. for a changed record. Content-sized rows
     * measure what it rendered.
     * @protected
     */
    afterExecuteVdomUpdate() {
        let gridBody = this.parent;

        gridBody?.rowGeometry && gridBody.gridContainer.view.fire('rowMeasureRequest')
    }

    /**
     * Triggered after the mounted config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);
        this.forwardToCells('mounted', value)
    }

    /**
     * Triggered after the theme config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetTheme(value, oldValue) {
        super.afterSetTheme(value, oldValue);
        this.forwardToCells('theme', value)
    }

    /**
     * Triggered after the windowId config got changed. A pooled cell that was created in one
     * window must follow the row into the next one: a canvas cell re-transfers its node to the
     * main thread of the window it believes it is in, and only the current id reaches a node.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);
        value && this.forwardToCells('windowId', value)
    }

    /**
     * @summary Generates the VDOM configuration for a single cell.
     *
     * @param {Object}  data                Cell render context
     * @param {Object}  data.cache          Shared row render state
     * @param {String}  [data.cellId]       Physical cell id
     * @param {Object}  data.column         Column to render
     * @param {Number}  data.columnIndex    Column position in this body
     * @param {Boolean} [data.force=false]  Refresh component configs even when the record is unchanged.
     * @param {Boolean} [data.isLastColumn] True for the visually last column (for border styling).
     * @param {Object}  data.record         Current row record
     * @param {Number}  data.rowIndex       Store index of the record
     * @param {Boolean} [data.silent]       Defer component updates to the grid flush.
     * @returns {Object|null} VDOM object for the cell
     */
    applyRendererOutput({cache, cellId, column, columnIndex, force=false, isLastColumn, record, rowIndex, silent}) {
        let {cellSelectionModel, colspanField, editsCells, gridBody, gridContainer, highlightModifiedCells, selectionModel, store} = cache;

        // Premeasurement projects declared text only, without constructing component cells or an edit surface. A
        // component column declares its cells' depth, also when it builds them from `defaults` like column.Tree.
        if (cache.measureOnly && column.cellDepth) {
            return null
        }

        let me          = this,
            cellCls     = ['neo-grid-cell'],
            colspan     = record[colspanField],
            {dataField} = column,
            recordId    = gridBody.getRecordId(record),
            fieldValue  = record.get(dataField),
            cellConfig, rendererOutput;

        if (fieldValue === null || fieldValue === undefined) {
            fieldValue = ''
        }

        let valueBandsMap = store.valueBandsMap;

        if (column.useValueBanding && valueBandsMap) {
            let bands = valueBandsMap.get(store.getKey(record));

            if (bands && bands[dataField] !== undefined) {
                cellCls.push(bands[dataField] ? 'neo-value-band-1' : 'neo-value-band-2')
            }
        }

        if (column.rendererScope === 'me' || column.rendererScope === 'this') {
            column.rendererScope = column;
        }

        let rendererConfig = {
            column,
            columnIndex,
            component: me.components?.[column.dataField],
            dataField,
            force,
            gridContainer,
            record,
            row      : me,
            rowIndex,
            silent,
            store,
            value    : fieldValue
        };

        let renderer = Neo.isString(column.renderer) ? resolveCellRenderer(column) : column.renderer;

        rendererOutput = renderer ? renderer.call(column.rendererScope || gridContainer, rendererConfig) : fieldValue;

        if (cache.measureOnly && !(typeof rendererOutput === 'string' || typeof rendererOutput === 'number' ||
            rendererOutput instanceof Date || rendererOutput == null ||
            (Neo.typeOf(rendererOutput) === 'Object' && ('html' in rendererOutput || 'text' in rendererOutput)))) {
            return null
        }

        if (column.cellCls) {
            let extraCls = column.cellCls;

            if (Neo.typeOf(extraCls) === 'Function') {
                extraCls = extraCls.call(column.rendererScope || gridContainer, rendererConfig)
            }

            if (extraCls) {
                NeoArray.add(cellCls, extraCls)
            }
        }

        // A column whose cells carry state, like AnimatedChange's change marks, renders it with every pass
        let stateCls = column.getCellStateCls?.(rendererConfig);

        if (stateCls) {
            NeoArray.add(cellCls, stateCls)
        }

        if (rendererOutput instanceof AbstractComponent) {
            me.components ??= {};

            if (!me.components[column.dataField]) {
                me.components[column.dataField] = rendererOutput
            }

            rendererOutput = rendererOutput.createVdomReference()
        }

        switch (Neo.typeOf(rendererOutput)) {
            case 'Object': {
                if (rendererOutput.html || rendererOutput.text) {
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

        if (column.cellAlign && column.cellAlign !== 'left') {
            cellCls.push('neo-' + column.cellAlign)
        }

        if (highlightModifiedCells) {
            if (record.isModifiedField(dataField)) {
                cellCls.push('neo-is-modified')
            }
        }

        if (!cellId) {
            cellId = me.getCellId(column.dataField)
        }

        if (selectionModel?.selectedColumns?.length > 0 && selectionModel.selectedColumns.includes(dataField)) {
            NeoArray.add(cellCls, selectionModel.selectedColumnCellCls || 'neo-selected')
        }

        if (isLastColumn) {
            cellCls.push(column.locked === 'start' ? 'neo-locked-start-last-column' : 'neo-last-column')
        }

        if (column.locked === 'start') {
            cellCls.push('neo-locked-start')
        } else if (column.locked === 'end') {
            cellCls.push('neo-locked-end');

            if (columnIndex === 0) {
                cellCls.push('neo-locked-end-first-column')
            }
        }

        cellConfig = {
            // 1 based, counting the columns of the regions before this one (Neo.grid.Container#getAriaColumnOffset)
            'aria-colindex': column.ariaColumnIndex ?? columnIndex + 1 + (cache.ariaColumnOffset || 0),
            cls            : cellCls,
            data           : {field: dataField, recordId},
            id             : cellId,
            role           : 'gridcell',
            style          : rendererOutput.style || {}
        };

        cellSelectionModel?.applyCellSelection(cellConfig, record, dataField);

        // Only a grid that edits has cells to tell apart: while its editing is on, the others are read-only
        if (editsCells && !column.editable) {
            cellConfig['aria-readonly'] = true
        }

        if (column.width) {
            cellConfig.style.width = `${column.width}px`
        }

        if (colspan && Object.keys(colspan).includes(dataField)) {
            cellConfig.colspan = colspan[dataField]
        }

        if (Neo.typeOf(rendererOutput) === 'Object') {
            let content = Object.hasOwn(rendererOutput, 'html') ? {html: rendererOutput.html || ''} : {text: rendererOutput.text || ''};

            // Content-sized rows: the text of a wrapText column wraps in a block container, which the view measures
            if (column.wrapText && gridBody.rowGeometry) {
                cellConfig.cn = [{cls: ['neo-grid-cell-text'], id: `${cellId}__text`, ...content}]
            } else {
                Object.assign(cellConfig, content)
            }
        } else {
            cellConfig.cn = rendererOutput
        }

        // The cell of the active edit embeds its editor instead of the value, unless a lock change holds it. The
        // editor's parent follows the Row rendering it, so a pool rebinding that drops the cell unmounts the editor,
        // and the next render embeds it again.
        if (
            cache.editSession?.dataField === dataField &&
            cache.editSession.recordId === recordId &&
            !cache.editSession.held
        ) {
            let {editor} = cache.editSession;

            editor.parentId !== me.id && (editor.parentId = me.id);

            delete cellConfig.html;
            delete cellConfig.text;
            cellConfig.cn = [editor.createVdomReference()]
        }

        return cellConfig
    }

    /**
     * Generates the VDOM for the row.
     *
     * This method implements the **Full Pool Rendering** strategy.
     * It iterates through two passes:
     *
     * 1.  **Pooled Cells (O(1) Stability):**
     *     - Iterates through the currently `mountedColumns`.
     *     - Maps each column to a fixed slot in the `pooledCells` array based on `poolIndex = columnIndex % cellPoolSize`.
     *     - Fills any unused slots in the `pooledCells` array with hidden placeholders.
     *     - Appends the *entire* dense `pooledCells` array to the VDOM.
     *     - This ensures the VDOM children list length and IDs remain constant during horizontal scrolling,
     *       resulting in zero structural deltas (no `moveNode`, `insertNode`, or `removeNode`).
     *
     *     **Cell Recycling (Horizontal Scroll Optimization):**
     *     If `recycle=true`, the method attempts to reuse existing VDOM nodes for cells that are still visible
     *     but have moved to a new pool index (due to horizontal scroll).
     *     - It captures the previous VDOM children (`oldCn`) into a Map keyed by `dataField`.
     *     - If a match is found for the current column and record, the old node is reused directly.
     *     - This skips the expensive `applyRendererOutput` and `updateCellComponents` calls, ensuring O(1) performance for horizontal scrolling.
     *
     * 2.  **Permanent Cells:**
     *     - Appends cells that opt-out of pooling (e.g., complex components like Charts/Canvas).
     *     - These are always rendered to preserve their internal state (e.g. Canvas context).
     *
     * @param {Boolean} [silent=false]
     * @param {Boolean} [recycle=true] True to attempt reusing existing cell VDOMs.
     */
    createVdom(silent=false, recycle=true) {
        let me            = this,
            record        = me.record,
            rowIndex      = me.rowIndex,
            gridBody      = me.parent, // The Row is an item of Body
            gridContainer = gridBody.gridContainer,
            vdom          = me.vdom,
            {columns}     = gridContainer,
            cellConfig, column, columnPosition, i, isMounted, lastColumnIndex, oldCn, poolIndex, poolSize, pooledCells;

        if (!record) {
            // Only the record claim goes, never the `data` object: `rowId` identifies the pool
            // SLOT, which the row still is once its record is gone, and pooled updates need it.
            // Withdraw only what selection writers painted so hidden pool slots never match
            // `.neo-selected` or report `aria-selected="true"` while renderer classes stay intact.
            // Staged either way — under `silent`, nothing below reaches the browser from here.
            let view               = gridContainer?.view,
                selectionModel     = view?.selectionModel ?? null,
                cellSelectionModel = view?.cellSelectionModel ?? null,
                selectedColumns    = selectionModel?.selectedColumns,
                selectedColCls     = selectionModel?.selectedColumnCellCls || 'neo-selected';

            delete vdom.data?.recordId;
            me.renderedRecordVersion = null;

            view?.rowSelectionModel ? view.rowSelectionModel.applyRowSelection(me, null) : delete vdom['aria-selected'];

            if (Array.isArray(vdom.cn)) {
                for (let cell of vdom.cn) {
                    if (cell) {
                        let field = cell.data?.field;

                        cellSelectionModel?.applyCellSelection(cell, null, field);

                        if (Array.isArray(cell.cls) && selectedColumns?.includes(field)) {
                            NeoArray.remove(cell.cls, selectedColCls)
                        }
                    }
                }
            }

            vdom.style = {display: 'none'};
            if (!silent) {
                if (me.components && Object.keys(me.components).length > 0) {
                    me.updateDepth = -1
                }

                me.update()
            }
            return
        }

        let {
                cellPoolSize, columnPositions, colspanField, highlightModifiedCells,
                mountedColumns, store
            }                  = gridBody,
            // selection is the View's: a row paints its projection and never holds or mutates it
            view               = gridContainer?.view,
            cellSelectionModel = view?.cellSelectionModel ?? null,
            selectionModel     = view?.selectionModel ?? null,
            recordId           = gridBody.getRecordId(record),
            countColumns       = columns.getCount(),
            cellEditing        = gridContainer.getPlugin('grid-cell-editing'),
            editSession        = cellEditing?.session ?? null,
            editsCells         = !!cellEditing && !cellEditing.disabled,
            ariaColumnOffset   = gridContainer.getAriaColumnOffset(gridBody.region),
            ariaRow            = gridBody.isAriaLeadRegion,
            cache              = {ariaColumnOffset, cellSelectionModel, colspanField, columnPositions, editSession, editsCells, gridBody, gridContainer, highlightModifiedCells, selectionModel, store},
            rowHeight;

        me.renderedPageOffset    = gridBody.pageOffset;
        me.renderedRecordVersion = record.version ?? null;
        rowHeight                = me.getRowHeight(rowIndex) + 'px';

        Object.assign(vdom, {
            data : {recordId, rowId: rowIndex},
            // Content-sized rows take height and offset from the view's geometry, fixed rows multiply
            style: {
                display                     : null, // Reset display in case it was hidden
                height                      : rowHeight,
                '--neo-grid-row-cell-height': rowHeight,
                transform                   : me.getRowTransform(view.getRowOffset(rowIndex))
            }
        });

        // One ARIA row per record: the lead region's row carries the row semantics and owns the rows the other
        // regions render for the same record, which leave the accessibility tree as `role="none"`
        if (ariaRow) {
            let owns = view.getAriaRowOwns(gridBody, rowIndex);

            vdom['aria-rowindex'] = rowIndex + 1 + gridContainer.headerRowCount; // body rows follow the header rows
            vdom.role             = 'row';
            owns ? (vdom['aria-owns'] = owns) : delete vdom['aria-owns']
        } else {
            ['aria-expanded', 'aria-level', 'aria-owns', 'aria-posinset', 'aria-rowindex', 'aria-setsize'].forEach(key => delete vdom[key]);
            vdom.role = 'none'
        }

        if (gridContainer.isTreeGrid && ariaRow) {
            if (!record.isLeaf) {
                // TreeModel's expansion state is `collapsed`, which TreeStore defaults to true
                vdom['aria-expanded'] = record.collapsed === false;
            } else {
                delete vdom['aria-expanded'];
            }

            vdom['aria-level']    = (record.depth || 0) + 1;
            vdom['aria-posinset'] = record.siblingIndex || 1;
            vdom['aria-setsize']  = record.siblingCount || 1;
        }

        // Capture previous children for recycling check
        oldCn   = vdom.cn;
        vdom.cn = [];

        let oldCellMap = null;

        if (recycle && oldCn) {
            oldCellMap = new Map();
            // Map existing cells by dataField for robust retrieval regardless of pool index changes
            for (let i = 0, len = oldCn.length; i < len; i++) {
                let node = oldCn[i];
                if (node?.data?.field) {
                    oldCellMap.set(node.data.field, node)
                }
            }
        }

        let rowCls = gridBody.getRowClass(record, rowIndex);

        if (gridBody.stripedRows && rowIndex % 2 !== 0) {
            rowCls.push('neo-even')
        }

        vdom.cls = rowCls;

        // The View's row model writes its own answer, as on a granular repaint
        view?.rowSelectionModel ? view.rowSelectionModel.applyRowSelection(me, record) : delete vdom['aria-selected'];

        let countPositions      = columnPositions.getCount(),
            columnItems         = columns._items,
            hasPermanentColumns = true;

        lastColumnIndex = countPositions - 1;
        poolSize        = cellPoolSize;
        pooledCells     = new Array(poolSize);

        if (columnItems) {
            hasPermanentColumns = false;

            for (i = 0; i < countColumns; i++) {
                column = columnItems[i];

                if (column && (column.hideMode !== 'removeDom' || column.locked)) {
                    hasPermanentColumns = true;
                    break
                }
            }
        }

        // Pass 1: Render Pooled Cells (hideMode === 'removeDom' && !locked)
        // We render the FULL pool to ensure stable VDOM structure (0 inserts/moves).
        for (i = mountedColumns[0]; i <= mountedColumns[1]; i++) {
            columnPosition = columnPositions.getAt(i);

            if (!columnPosition) {
                continue
            }

            column = columnItems?.[i]?.dataField === columnPosition.dataField
                ? columnItems[i]
                : columns.get(columnPosition.dataField);

            // Sanity check for bounds (e.g. if column count changed)
            if (!column) {
                continue
            }

            if (column.hideMode === 'removeDom' && !column.locked) {
                poolIndex = i % poolSize;

                // Cell Recycling: Reuse existing VDOM if record and column match
                if (recycle && oldCellMap) {
                    let oldNode = oldCellMap.get(column.dataField);

                    if (oldNode && oldNode.data?.recordId === recordId) {
                        // We must update the ID and colindex to match the new physical slot
                        Row.setCellId(oldNode, `${me.id}__cell-${poolIndex}`);
                        oldNode['aria-colindex'] = column.ariaColumnIndex ?? i + 1 + ariaColumnOffset;

                        // Update position
                        if (columnPosition) {
                            oldNode.style.insetInlineStart = columnPosition.x + 'px';
                            oldNode.style.width            = columnPosition.width + 'px';
                            // Reset visibility in case it was hidden by drag
                            if (!columnPosition.hidden) {
                                oldNode.style.visibility = null
                            }
                        }

                        pooledCells[poolIndex] = oldNode;
                        continue
                    }
                }

                cellConfig = me.applyRendererOutput({
                    cache,
                    cellId      : `${me.id}__cell-${poolIndex}`,
                    column,
                    columnIndex : i,
                    force       : !recycle,
                    isLastColumn: i === lastColumnIndex,
                    record,
                    rowIndex,
                    silent
                });

                if (!columnPosition) {
                    continue
                }

                cellConfig.style = {
                    ...cellConfig.style,
                    insetInlineStart: columnPosition.x     + 'px',
                    width           : columnPosition.width + 'px'
                };

                // Happens during a column header drag OP, when leaving the painted range
                if (columnPosition.hidden) {
                    cellConfig.style.visibility = 'hidden'
                }

                pooledCells[poolIndex] = cellConfig
            }
        }

        // Fill gaps with placeholders to maintain O(1) stability
        for (i = 0; i < poolSize; i++) {
            if (!pooledCells[i]) {
                pooledCells[i] = {
                    id   : `${me.id}__cell-${i}`,
                    style: {display: 'none'}
                }
            }
        }

        vdom.cn.push(...pooledCells);

        // Pass 2: Render Permanent Cells (hideMode !== 'removeDom' || locked)
        // We MUST render these even if they are off-screen to preserve their DOM state (e.g. Canvas context).
        // This loop is O(TotalColumns), but typically few columns use this mode.
        if (hasPermanentColumns) {
            for (i = 0; i < countPositions; i++) {
                columnPosition = columnPositions.getAt(i);

                if (!columnPosition) {
                    continue
                }

                column = columnItems?.[i]?.dataField === columnPosition.dataField
                    ? columnItems[i]
                    : columns.get(columnPosition.dataField);

                // Sanity check
                if (!column) {
                    continue
                }

                if (column.hideMode !== 'removeDom' || column.locked) {
                    isMounted = i >= mountedColumns[0] && i <= mountedColumns[1];

                    // Cell Recycling for Permanent Cells
                    if (recycle && oldCellMap) {
                        let oldNode = oldCellMap.get(column.dataField);

                        if (oldNode && oldNode.data?.recordId === recordId) {
                            // Identity-migration symmetry with the Pass 1 recycle: this node may have
                            // been rendered POOLED (id `…__cell-N`) before the column flipped into
                            // permanent territory (e.g. `locked` changed on a mounted row via a
                            // cross-region drag re-home). Pass 1's placeholder loop has already
                            // re-issued that pool id — keeping it here puts two nodes with one id
                            // into a single row, and id-based diffing collapses (id-less insert
                            // storms, the DOM accumulating both generations).
                            Row.setCellId(oldNode, `${me.id}__${column.dataField}`);
                            oldNode['aria-colindex'] = column.ariaColumnIndex ?? i + 1 + ariaColumnOffset;

                            if (columnPosition) {
                                oldNode.style.insetInlineStart = columnPosition.x + 'px';
                                oldNode.style.width            = columnPosition.width + 'px';

                                if (isMounted || column.locked) {
                                    if (columnPosition.hidden) {
                                        oldNode.style.visibility = 'hidden'
                                    } else {
                                        oldNode.style.visibility = null;
                                        oldNode.style.display = null;
                                    }
                                } else {
                                    if (column.hideMode === 'visibility') {
                                        oldNode.style.visibility = 'hidden'
                                    } else if (column.hideMode === 'display') {
                                        oldNode.style.display = 'none'
                                    }
                                }
                            }
                            vdom.cn.push(oldNode);
                            continue;
                        }
                    }

                    cellConfig = me.applyRendererOutput({
                        cache,
                        cellId      : `${me.id}__${column.dataField}`,
                        column,
                        columnIndex : i,
                        force       : !recycle,
                        isLastColumn: i === lastColumnIndex,
                        record,
                        rowIndex,
                        silent
                    });

                    if (!columnPosition) {
                        continue
                    }

                    cellConfig.style = {
                        ...cellConfig.style,
                        insetInlineStart: columnPosition.x     + 'px',
                        width           : columnPosition.width + 'px'
                    };

                    // Visibility Logic
                    if (isMounted || column.locked) {
                        if (columnPosition.hidden) {
                            cellConfig.style.visibility = 'hidden'
                        }
                    } else {
                        if (column.hideMode === 'visibility') {
                            cellConfig.style.visibility = 'hidden'
                        } else if (column.hideMode === 'display') {
                            cellConfig.style.display = 'none'
                        }
                    }

                    vdom.cn.push(cellConfig)
                }
            }
        }

        if (!silent) {
            if (me.components && Object.keys(me.components).length > 0) {
                me.updateDepth = -1
            }

            me.update()
        }
    }

    /**
     * @param {Boolean} [updateParentVdom=false]
     * @param {Boolean} [silent=false]
     */
    destroy(updateParentVdom=false, silent=false) {
        let me = this;

        if (me.components) {
            for (let key in me.components) {
                me.components[key].destroy()
            }
        }

        super.destroy(updateParentVdom, silent)
    }

    /**
     * @summary Leads an event to the row that shows its record now.
     *
     * This row is a slot, so it may have another record by the time an event from the page arrives. The path then gets the
     * ids of the row and the cell component that took the record over. The id is `null` if no row has the record, or if the
     * component is disabled or hidden by now: no component in here gets an event that was not meant for it, and the grid
     * still learns about the click. An open editor moves with its record, so it keeps its id.
     * @param {Object} data     The event with the path it took in the page
     * @param {String} recordId The record that this row showed there
     * @returns {Object} `data` itself while nothing has changed
     */
    followRecord(data, recordId) {
        let me       = this,
            {parent} = me,
            row      = parent.items.find(({record}) => record && String(parent.getRecordId(record)) === recordId),
            field    = data.path.find(({data}) => data?.field && data.recordId)?.data.field,
            ids      = [[me.id, row?.id], ...me.pairIds(me.components?.[field], row?.components?.[field])],
            follow;

        if (ids.every(([from, to]) => from === to)) {
            return data
        }

        follow = node => {
            let [from, to] = ids.find(([id]) => node?.id === id || node?.id?.startsWith(`${id}__`)) || [];

            return from ? {...node, id: to ? to + node.id.slice(from.length) : null} : node
        };

        return {...data, path: data.path.map(follow), target: follow(data.target)}
    }

    /**
     * Relays one lifecycle config to every cell component this row owns. A row is a component,
     * not a container, so the cascade `container.Base` performs for its items is done here by hand
     * for the configs a pooled cell depends on: `mounted`, `theme` and `windowId`.
     * @param {String} key
     * @param {*} value
     * @protected
     */
    forwardToCells(key, value) {
        let {components} = this;

        if (components) {
            for (let cellKey in components) {
                let component = components[cellKey];

                if (key === 'theme' && component.applyParentTheme) {
                    component.applyParentTheme(value)
                } else {
                    component[key] = value
                }
            }
        }
    }

    /**
     * @param {String} dataField
     * @returns {String}
     */
    getCellId(dataField) {
        return `${this.id}__${dataField}`
    }

    /**
     * The height in px this row renders at an index: the grid's `rowHeight`, or in content-sized mode the view's
     * geometry height without the extra height. The extra is room below the row inside its slot, so the cells
     * keep the row's own height and a click there does not reach the row.
     * @param {Number} rowIndex
     * @returns {Number}
     * @protected
     */
    getRowHeight(rowIndex) {
        let {rowGeometry, rowHeight} = this.parent;

        return rowGeometry ? rowGeometry.heightAt(rowIndex) - rowGeometry.extraHeightAt(rowIndex) : rowHeight
    }

    /**
     * The transform that places this row at an offset in px. `--neo-grid-row-pin-offset` is the scroll pinning
     * delta of the `GridRowScrollPinning` main-thread addon.
     * @param {Number} offset
     * @returns {String}
     */
    getRowTransform(offset) {
        return `translate3d(0px, calc(${offset}px + var(--neo-grid-row-pin-offset, 0px)), 0px)`
    }

    /**
     * Rows move while their record and index stay the same: every row when the view crosses into another scroll page,
     * and a content-sized row when a row above it changes its height. True if the page offset, height or offset this
     * row rendered no longer matches the view's. A change of only its extra height leaves the row itself current.
     * @returns {Boolean}
     * @protected
     */
    hasStaleGeometry() {
        let me            = this,
            gridBody      = me.parent,
            view          = gridBody.view,
            {rowGeometry} = gridBody,
            {rowIndex}    = me,
            {style}       = me.vdom;

        return !!me.record && (me.renderedPageOffset !== gridBody.pageOffset || !!rowGeometry && (
            style.height    !== me.getRowHeight(rowIndex) + 'px' ||
            style.transform !== me.getRowTransform(view.getRowOffset(rowIndex))
        ))
    }

    /**
     * @summary Handles locale-provider notifications on a pooled row: shared View-level providers flush through
     * {@link Neo.grid.View#onLocaleChange}; body- or row-scoped providers and direct row overrides/owner switches
     * route into the View's owning flush.
     * @param {Object} payload Locale change payload from the owning `Neo.localization.Provider`
     * @protected
     */
    onLocaleChange(payload) {
        let me       = this,
            gridBody = me.parent,
            view     = gridBody?.view,
            provider = payload?.provider,
            reason   = payload?.reason;

        if (payload && me.#lastLocalePayload === payload) {
            return
        }

        // Direct silent call (no payload) or shared provider on/above View: View#onLocaleChange owns the single batch
        if (!payload || (provider && reason !== 'overrides' && reason !== 'owner' && view?.localized && view.getLocaleProvider() === provider)) {
            me.refreshLocaleVdom(payload);
            return
        }

        // Body-scoped provider notifications (below View) flush that whole body once through View
        if (view && provider && reason !== 'overrides' && reason !== 'owner' && gridBody?.getLocaleProvider() === provider) {
            view.onLocaleChange(payload, gridBody);
            return
        }

        // Row-scoped provider, direct i18nOverrides, or owner switch (including detach to null): flush through View
        if (me.refreshLocaleVdom(payload) && view?.vnodeInitialized) {
            view.flushRowUpdates({includeComponents: true, rows: [me]})
        } else if (!view) {
            super.onLocaleChange(payload)
        }
    }

    /**
     * @summary Pairs the ids in a cell component with those of the same cell in another row.
     *
     * Both cells come from one column, so their children match one by one. A child that finds another class there, or
     * something disabled or hidden, gets no partner: an event reaches the right component or none.
     * @param {Neo.component.Abstract} [from]
     * @param {Neo.component.Abstract} [to]
     * @returns {Array<Array<String>>} The id of a component in `from`, and the one of its partner if there is one
     * @protected
     */
    pairIds(from, to) {
        if (!from) {
            return []
        }

        let partner  = to?.disabled || to?.hidden ? null : to,
            children = partner ? ComponentManager.getDirectChildren(partner.id) : [];

        return [[from.id, partner?.id], ...ComponentManager.getDirectChildren(from.id).flatMap((child, index) =>
            this.pairIds(child, children[index]?.constructor === child.constructor ? children[index] : null))]
    }

    /**
     * @summary Re-renders this pooled row silently against its bound record on a locale change, deduplicating per payload.
     * @param {Object} [payload] Locale change payload from the owning `Neo.localization.Provider`
     * @returns {Boolean} True when this row rendered a fresh VDOM for `payload`
     * @protected
     */
    refreshLocaleVdom(payload) {
        let me = this;

        if (payload && me.#lastLocalePayload === payload) {
            return false
        }

        if (payload) {
            me.#lastLocalePayload = payload
        }

        if (me.record) {
            me.createVdom(true, false);
            return true
        }

        return false
    }

    /**
     * Updates components inside the row matching a specific identifier (ntype, className or Class)
     * @param {String|Neo.core.Base} identifier
     * @param {Object} config
     */
    updateCellComponents(identifier, config) {
        let me = this,
            isString, proto;

        if (me.components) {
            isString = Neo.isString(identifier);

            if (!isString) {
                proto      = identifier.prototype;
                identifier = proto.ntype || proto.className
            }

            for (let key in me.components) {
                let component = me.components[key];

                if (isString ? (component.ntype === identifier || component.className === identifier) : (component instanceof identifier)) {
                    component.set(config)
                }
            }
        }
    }

    /**
     * @summary Updates this pooled row to display a record, refreshing cells when the record identity, row index,
     * geometry, or record version changes.
     *
     * This is the core method of the Row Pooling architecture. It is called by `Neo.grid.Body`
     * during scrolling or rendering. It updates the internal state (`record`, `rowIndex`)
     * and triggers a VDOM update to reflect the new data.
     *
     * @param {Object}  data
     * @param {Boolean} [data.force=false]  True to force a VDOM update even if record, version, and rowIndex are unchanged.
     * @param {Object}  data.record         The new record to display.
     * @param {Boolean} [data.recycle=true] True to reuse cell VDOMs only while retaining the same record instance and version.
     * @param {Number}  data.rowIndex       The new row index.
     * @param {Boolean} [data.silent=false] True to prevent an immediate VDOM update (useful for batching).
     * @returns {Boolean} True when this row's VDOM was updated, false when skipped.
     */
    updateContent({force=false, record, recycle=true, rowIndex, silent=false}) {
        let me          = this,
            sameVersion = me.renderedRecordVersion === (record?.version ?? null);

        // Optimization: Skip VDOM generation if the state hasn't changed.
        // This prevents thousands of redundant updates during simple scrolling.
        if (!force && me.record === record && me.rowIndex === rowIndex && sameVersion && !me.hasStaleGeometry()) {
            return false
        }

        recycle     = recycle && me.record === record && sameVersion;
        me.record   = record;
        me.rowIndex = rowIndex;

        me.createVdom(silent, recycle);
        return true
    }
}

export default Neo.setupClass(Row);
