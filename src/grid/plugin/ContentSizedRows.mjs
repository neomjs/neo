import Base            from '../../plugin/Base.mjs';
import ClassSystemUtil from '../../util/ClassSystem.mjs';
import Row             from '../Row.mjs';
import RowGeometry     from '../RowGeometry.mjs';
import StringUtil      from '../../util/String.mjs';
import VNodeUtil       from '../../util/VNode.mjs';

/**
 * @summary Lazily imported `grid.View` plugin owning content-sized row geometry, measurement, and scroll anchoring.
 *
 * When a grid enables `contentSizedRows`, `grid.View` imports and attaches this plugin on demand so fixed-height grids
 * load neither this module nor {@link Neo.grid.RowGeometry}. Declaring the plugin directly in `view.plugins` activates
 * geometry synchronously during construction for the first frame.
 *
 * The plugin binds strictly to `grid.View`'s geometry, projection, and scroll-correction surface — never to `grid.Body`
 * internals — so row-window and flush ownership refactors do not invalidate plugin hooks.
 *
 * Records carrying a truthy `record.isPlaceholder` flag (such as unloaded slots returned by lazy or block-loaded
 * stores) are skipped by mounted measurement, ahead-of-viewport measurement, and `recordChange` invalidation so
 * placeholder text never enters {@link Neo.grid.RowGeometry} or poisons `measuredMean`.
 * @class Neo.grid.plugin.ContentSizedRows
 * @extends Neo.plugin.Base
 */
class ContentSizedRows extends Base {
    static config = {
        /**
         * @member {String} className='Neo.grid.plugin.ContentSizedRows'
         * @protected
         */
        className: 'Neo.grid.plugin.ContentSizedRows',
        /**
         * @member {String} ntype='plugin-grid-content-sized-rows'
         * @protected
         */
        ntype: 'plugin-grid-content-sized-rows',
        /**
         * Disabling retires the view's {@link Neo.grid.RowGeometry} and hidden measurement projection without destroying
         * the plugin instance, so re-enabling `contentSizedRows` reuses this instance.
         * @member {Boolean} disabled_=false
         * @reactive
         */
        disabled_: false,
        /**
         * Class, subclass, or config object used to instantiate the View's {@link Neo.grid.RowGeometry} when this
         * plugin activates. Changing it at runtime swaps the active geometry cleanly while preserving scroll anchor.
         * @member {Function|Object} rowGeometry_=RowGeometry
         * @reactive
         */
        rowGeometry_: RowGeometry
    }

    /**
     * One pending hidden measurement batch. Its slot is released on either terminal outcome.
     * @member {Promise|null} #aheadFlight=null
     */
    #aheadFlight = null
    /**
     * The padding and borders of a cell in px, per data field, as the last read found them. They differ by column:
     * a tree cell draws its helper lines without vertical padding.
     * @member {Map<String, Number>} #chromes
     */
    #chromes = new Map()
    /**
     * Fresh font measurements waiting to replace the retained geometry in one anchored mutation.
     * @member {Object|null} #fontRefresh=null
     */
    #fontRefresh = null
    /**
     * Estimate refinement held alongside a thumb drag's height batch.
     * @member {Boolean} #heldEstimate=false
     */
    #heldEstimate = false
    /**
     * Extra heights that arrived during a thumb drag, applied at its end.
     * @member {Map|null} #heldExtraHeights=null
     */
    #heldExtraHeights = null
    /**
     * Heights that arrived during a thumb drag, applied at its end.
     * @member {Map|null} #heldHeights=null
     */
    #heldHeights = null
    /**
     * Reset request held during a thumb drag, applied at its end.
     * @member {Boolean} #heldReset=false
     */
    #heldReset = false
    /**
     * Cell vdom nodes whose wrapped text was measured, with the width they had then. New content renders a new node;
     * a recycled node can change its width, which the stored one tells.
     * @member {WeakMap<Object, String>} #measuredCells
     */
    #measuredCells = new WeakMap()
    /**
     * Generation of the measurement rules; invalidates replies as well as retained values.
     * @member {Number} #measureGeneration=0
     */
    #measureGeneration = 0
    /**
     * Record/field rules whose text height is already known, shared by mounted and hidden passes.
     * @member {Map} #measureKeys
     */
    #measureKeys = new Map()
    /**
     * Last actual width/renderer signature for all height-driving columns.
     * @member {Object[]} #measureLayout
     */
    #measureLayout = []
    /**
     * Hidden projection's bounded renderer rows, keyed by region id, outside each region's visible row pool.
     * @member {Map<String, Neo.grid.Row>} #measureRows
     */
    #measureRows = new Map()
    /**
     * The row keyboard navigation scrolled to, `{edge, index, landed, scrollTop}`. Once its scroll lands, height
     * changes keep the row at its edge instead of the row at the top edge, until another scroll, load, or filter.
     * @member {Object|null} #navigationTarget=null
     */
    #navigationTarget = null
    /**
     * Content revisions of individual records; one edit does not discard another record's valid reply.
     * @member {Map} #recordVersions
     */
    #recordVersions = new Map()
    /**
     * The scheduled {@link #measureRowHeights} pass, while it is pending.
     * @member {Promise|null} #rowMeasure=null
     */
    #rowMeasure = null
    /**
     * Measured text height in px of each wrapText column, per record id. A row takes the tallest, so a column that
     * scrolled out horizontally keeps its share, and a column that left the grid drops it.
     * @member {Map<Number|String, Object>} #textHeights
     */
    #textHeights = new Map()
    /**
     * The data fields of the wrapText columns, as the last measurement pass found them.
     * @member {Set<String>|null} #wrapFields=null
     */
    #wrapFields = null

    /**
     * @summary Wires the plugin to its owning `grid.View`'s reactive scroll/drag configs and measurement events.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me      = this,
            {owner} = me;

        me.observeConfig(owner, 'isThumbDragging', value => {
            me.onThumbDraggingChange(value)
        });

        me.observeConfig(owner, 'scrollTop', value => {
            me.onScrollTopChange(value)
        });

        owner.on({
            rowMeasureRequest: me.onRowMeasureRequest,
            storeChange      : me.onStoreChange,
            storeFilter      : me.onStoreFilter,
            storeLoad        : me.onStoreLoad,
            storeRecordChange: me.onStoreRecordChange,
            scope            : me
        })
    }

    /**
     * Triggered after the disabled config got changed.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetDisabled(value, oldValue) {
        if (oldValue !== undefined && this.owner?.isConstructed) {
            this.updateRowGeometry()
        }
    }

    /**
     * Triggered after the rowGeometry config got changed.
     * @param {Function|Object} value
     * @param {Function|Object} oldValue
     * @protected
     */
    afterSetRowGeometry(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && !me.disabled && me.owner.isConstructed) {
            me.updateRowGeometry(true)
        }
    }

    /**
     * @summary Computes the scroll offset at which a row meets an edge of the view.
     * At the `top` edge its top meets the view's top. At the `bottom` edge its bottom meets the view's bottom,
     * unless the row is taller than the view, which shows its top.
     * @param {Object} target
     * @param {String} target.edge `'top'` or `'bottom'`
     * @param {Number} target.index
     * @returns {Number}
     * @protected
     */
    alignedScrollTop({edge, index}) {
        let {owner}       = this,
            {rowGeometry} = owner,
            available     = owner.getAvailableHeight(),
            top           = rowGeometry.offsetAt(index),
            bottom        = rowGeometry.offsetAt(index + 1) - available,
            target        = edge === 'top' ? top : Math.min(top, bottom),
            extent        = owner.getScrollExtent();

        if (extent > 0) {
            target = Math.min(target, Math.max(0, extent - available))
        }

        return Math.max(0, target)
    }

    /**
     * @summary Applies row-height mutations while anchoring visible rows on screen via the View's scroll correction.
     * The row at the scroll offset is the anchor: a change above it moves it, and the scroll offset moves along by the
     * same distance, which the next update hands to the main thread as `scrollCorrection`. After keyboard navigation,
     * its row is the anchor instead and keeps its edge, see {@link #scrollRowIntoView}.
     * @param {Function} change Changes the heights of the owner's `rowGeometry`, returns true if any changed
     * @param {Boolean} [force=false] Re-renders every row
     * @returns {Boolean} True if a height changed
     * @protected
     */
    changeRowHeights(change, force=false) {
        let me                       = this,
            {owner}                  = me,
            {rowGeometry, scrollTop} = owner,
            anchor                   = rowGeometry.indexAt(scrollTop),
            offset                   = rowGeometry.offsetAt(anchor),
            totalHeight              = rowGeometry.totalHeight,
            correction, target;

        if (!change()) {
            return false
        }

        target     = me.#navigationTarget;
        correction = target?.landed ? me.alignedScrollTop(target) - scrollTop : rowGeometry.offsetAt(anchor) - offset;

        if (
            correction !== 0 ||
            owner.paged ||
            owner.pageOffset > 0 ||
            (rowGeometry.totalHeight !== totalHeight && owner.getScrollExtent() > owner.maxScrollHeight)
        ) {
            // The target follows its own correction, so the new offset does not end it
            if (correction !== 0 && target?.landed) {
                target.scrollTop = scrollTop + correction
            }

            owner.applyScrollCorrection(correction)
        }

        owner.mounted && owner.refreshRowGeometry(force, rowGeometry.totalHeight < totalHeight);
        return true
    }

    /**
     * @summary Retires hidden projection rows and clears projection VDOM on source replacement, mode exit, or destroy.
     * @protected
     */
    clearMeasureProjection() {
        let me = this;

        me.#measureRows.forEach(row => row.destroy());
        me.#measureRows.clear();
        me.owner?.clearMeasureProjectionNodes()
    }

    /**
     * @summary Clears in-flight measurement generations, held thumb-drag batches, and navigation anchoring.
     * @protected
     */
    clearPendingState() {
        let me = this;

        me.#measureGeneration++;
        me.#fontRefresh      = null;
        me.#heldHeights      = null;
        me.#heldExtraHeights = null;
        me.#heldEstimate     = false;
        me.#heldReset        = false;
        me.#navigationTarget = null
    }

    /**
     * @summary Replaces fallback-font knowledge and the estimate only after a fresh hidden batch is ready.
     * During a thumb drag the old extent stays authoritative until release.
     * @protected
     */
    commitFontHeights() {
        let me      = this,
            {owner} = me,
            refresh = me.#fontRefresh;

        if (!refresh || owner.isThumbDragging || !owner.rowGeometry) {
            return
        }

        me.#fontRefresh = null;
        me.#textHeights = refresh.textHeights;

        me.changeRowHeights(() => {
            let rowHeight = owner.getRowHeight();

            owner.rowGeometry.clearHeights();
            owner.rowGeometry.setHeights(refresh.heights);
            owner.rowGeometry.estimate = Math.max(rowHeight, Math.round(owner.rowGeometry.measuredMean || rowHeight));
            return true
        })
    }

    /**
     * @summary Creates the {@link Neo.grid.RowGeometry} instance installed on the owning View.
     * Resolves {@link #rowGeometry} (class, subclass, or config object) with the View's `estimate`, `getRecordId`, and `store`.
     * @param {Object}              defaults             Default config values bound from the owning View
     * @param {Number}              defaults.estimate    Initial estimated row height in px from the View
     * @param {Function}            defaults.getRecordId Record-to-id resolver bound to the owning View
     * @param {Neo.data.Store|null} defaults.store       Store instance currently attached to the owning View
     * @returns {Neo.grid.RowGeometry}
     * @protected
     */
    createRowGeometry(defaults) {
        return ClassSystemUtil.beforeSetInstance(this.rowGeometry, RowGeometry, defaults)
    }

    /**
     * @summary Unsubscribes worker and view listeners, clears hidden projections, and retires owned row geometry.
     * @param {...*} args
     */
    destroy(...args) {
        let me      = this,
            {owner} = me;

        Neo.currentWorker.un('fontChange', me.onFontChange, me);

        if (owner && !owner.isDestroyed) {
            owner.un({
                rowMeasureRequest: me.onRowMeasureRequest,
                storeChange      : me.onStoreChange,
                storeFilter      : me.onStoreFilter,
                storeLoad        : me.onStoreLoad,
                storeRecordChange: me.onStoreRecordChange,
                scope            : me
            });

            me.clearMeasureProjection();

            if (owner.rowGeometry) {
                owner.rowGeometry.destroy();

                if (!owner.isDestroying) {
                    owner.setRowGeometry(null)
                } else {
                    owner.rowGeometry = null
                }
            }
        } else {
            me.#measureRows.forEach(row => row.destroy());
            me.#measureRows.clear()
        }

        super.destroy(...args)
    }

    /**
     * @summary Checks whether the row's last landed update rendered the cell as its vdom describes it.
     * Identical bytes render differently as HTML vs text. A pass can recycle a row while the view's update waits for
     * other rows', so only a cell whose landed vnode matches its vdom width and text is read.
     * @param {Neo.grid.Row} row
     * @param {Object} cell The cell's vdom
     * @returns {Boolean}
     * @protected
     */
    isShown(row, cell) {
        let me        = this,
            text      = cell.cn[0],
            cellVnode = VNodeUtil.getById(row.vnode, cell.id),
            textVnode = cellVnode?.childNodes[0],
            component;

        if (cellVnode?.style.width !== cell.style.width) {
            return false
        }

        if (text.componentId) {
            component = Neo.getComponent(text.componentId);

            // A tree cell's depth sets its root's indent, so the same label can wrap differently
            return textVnode?.componentId === text.componentId && !!component?.vnode &&
                Neo.isEqual(component.vnode.className, component.vdom.cls) &&
                Neo.isEqual(component.vnode.style, component.vdom.style) &&
                me.showsText(VNodeUtil.getById(component.vnode, component.textVdom.id), component.textVdom)
        }

        return textVnode?.id === text.id && me.showsText(textVnode, text)
    }

    /**
     * @summary Measures a bounded hidden projection beside the visible row pool (8 rows beyond each overscan edge).
     * Landed renders renew this range; there is no whole-store idle sweep. Only text output enters this projection.
     * @returns {Promise<void>}
     */
    measureAheadRows() {
        let me         = this,
            generation = me.#measureGeneration;

        return me.#aheadFlight ??= me.runAheadMeasure().finally(() => {
            me.#aheadFlight = null;

            if (!me.isDestroyed && !me.owner?.isDestroyed && me.owner?.rowGeometry && generation !== me.#measureGeneration) {
                me.scheduleRowMeasure()
            }
        })
    }

    /**
     * @summary Measures wrapped text of newly rendered wrapText cells in one batched read and feeds row heights to `rowGeometry`.
     * A row takes its tallest wrapText column plus the cell's padding and borders, never less than `rowHeight`.
     * @returns {Promise<void>}
     */
    async measureRowHeights() {
        let me          = this,
            {owner}     = me,
            measured    = me.#measuredCells,
            textHeights = me.#textHeights,
            heights     = new Map(),
            targets     = [],
            generation  = me.#measureGeneration,
            chrome, rects, wrapFields;

        // A render in flight may land before or after the read: the next landed update measures its rows
        if (me.disabled || !owner.rowGeometry || me.#fontRefresh || !owner.mounted || owner.isRowUpdatePending()) {
            return
        }

        wrapFields = owner.getWrapTextFields();

        if (me.#wrapFields?.size !== wrapFields.size || [...wrapFields].some(field => !me.#wrapFields.has(field))) {
            me.#wrapFields?.forEach(field => !wrapFields.has(field) && textHeights.forEach(fields => delete fields[field]));
            me.#wrapFields = wrapFields;
            me.refreshMeasuredHeights()
        }

        if (wrapFields.size > 0) {
            owner.getMountedRows().forEach(row => {
                row.record && !row.record.isPlaceholder && !row.isVdomUpdating && row.vdom.cn.forEach(cell => {
                    let text = cell.cn?.[0],
                        // A component cell names the vdom of its wrapped text, as grid.column.component.Tree does
                        textId = text?.cls?.includes('neo-grid-cell-text') ? text.id : row.components?.[cell.data?.field]?.textVdom?.id;

                    if (
                        wrapFields.has(cell.data?.field) && cell.style.display !== 'none' &&
                        textId && measured.get(cell) !== cell.style.width &&
                        me.isShown(row, cell)
                    ) {
                        targets.push({cell, record: row.record, row, textId, width: cell.style.width})
                    }
                })
            })
        }

        if (targets.length < 1) {
            return
        }

        // One cell per field: the padding and borders differ by column
        let chromeCells = [...new Map(targets.map(({cell}) => [cell.data.field, cell])).values()];

        [rects, ...chrome] = await Promise.all([
            Neo.main.DomAccess.getLayoutRect({id: targets.map(target => target.textId), windowId: owner.windowId}),
            ...chromeCells.map(cell => Neo.main.DomAccess.getComputedStyle({
                id      : cell.id,
                style   : ['border-bottom-width', 'border-top-width', 'padding-bottom', 'padding-top'],
                windowId: owner.windowId
            }))
        ]);

        if (me.isDestroyed || me.disabled || owner.isDestroyed || !owner.rowGeometry || generation !== me.#measureGeneration) {
            return
        }

        chromeCells.forEach((cell, index) => {
            me.#chromes.set(cell.data.field, Object.values(chrome[index]).reduce((sum, value) => sum + (parseFloat(value) || 0), 0))
        });

        targets.forEach(({cell, record, row, width}, index) => {
            let rect = rects[index],
                fields, recordId;

            if (!rect?.width || row.record !== record || !row.vdom.cn.includes(cell) || cell.style.width !== width) {
                return
            }

            recordId = owner.getRecordId(record);
            fields   = textHeights.get(recordId) || {};

            fields[cell.data.field] = rect.height;
            textHeights.set(recordId, fields);
            me.rememberMeasuredCell({field: cell.data.field, record, width});
            measured.set(cell, width);
            heights.set(recordId, me.measuredHeight(fields))
        });

        heights.size > 0 && owner.setRowHeights(heights)
    }

    /**
     * @summary Derives a row's measured height from its tallest wrapText column plus cell padding/borders, floored at `rowHeight`.
     * @param {Object} fields The row's text heights in px, by data field
     * @returns {Number}
     * @protected
     */
    measuredHeight(fields) {
        let chromes = this.#chromes;

        return Math.max(this.owner.getRowHeight(), ...Object.entries(fields).map(([field, height]) => height + (chromes.get(field) || 0)))
    }

    /**
     * @summary Re-measures this window's wrapped text while retaining the rendered geometry until its replacement is ready.
     * @param {Object} data
     * @param {String} data.windowId
     */
    onFontChange({windowId}) {
        let me      = this,
            {owner} = me;

        if (!me.disabled && windowId === owner.windowId && owner.rowGeometry && owner.getWrapTextFields().size > 0) {
            me.#measureGeneration++;
            // Only declared text has a hidden batch to replace the geometry with. Without one, e.g. when a tree
            // column is the only one that wraps, the rows measure again where they show.
            me.#fontRefresh   = owner.getMeasureColumns().length > 0 ? {heights: new Map(), textHeights: new Map()} : null;
            me.#measureKeys.clear();
            me.#measuredCells = new WeakMap();
            me.#heldHeights   = null;
            me.#heldEstimate  = false;
            me.#heldReset     = false;
            me.scheduleRowMeasure()
        }
    }

    /**
     * @summary Activates row geometry once the owning `grid.View` is constructed, enabling first-frame geometry when declared in `plugins`.
     */
    onOwnerConstructed() {
        super.onOwnerConstructed();

        if (!this.disabled) {
            this.updateRowGeometry()
        }
    }

    /**
     * @summary Handles the View's `rowMeasureRequest` event by scheduling a debounced measurement pass.
     */
    onRowMeasureRequest() {
        let me = this;

        if (!me.disabled && me.owner?.rowGeometry) {
            me.scheduleRowMeasure()
        }
    }

    /**
     * @summary Tracks keyboard-navigation anchor landing on `owner.scrollTop` changes.
     * @param {Number} value
     */
    onScrollTopChange(value) {
        let me     = this,
            target = me.#navigationTarget;

        if (target && Math.abs(value - target.scrollTop) < 1) {
            target.landed = true
        } else {
            me.#navigationTarget = null
        }
    }

    /**
     * @summary Rebinds `rowGeometry.store` and resets per-record measurement caches when the View binds a new store.
     * @param {Object} data
     * @param {Neo.data.Store|null} data.oldValue
     * @param {Neo.data.Store|null} data.value
     */
    onStoreChange({oldValue, value}) {
        let me      = this,
            {owner} = me;

        if (owner.rowGeometry) {
            owner.rowGeometry.store = value;

            // Like the geometry's heights, the measured texts belong to the old store's records
            if (oldValue) {
                me.#measureGeneration++;
                me.#fontRefresh   = null;
                me.#measuredCells = new WeakMap();
                me.#textHeights.clear();
                me.#measureKeys.clear();
                me.#recordVersions.clear();
                me.clearMeasureProjection();

                if (value && !owner.isDestroyed && !owner.isDestroying) {
                    me.changeRowHeights(() => {
                        owner.rowGeometry.estimate = owner.getRowHeight();
                        return true
                    }, true)
                }
            }
        }

        // Heights held during a thumb drag are keyed by the records of the old store
        if (oldValue) {
            me.#heldHeights      = null;
            me.#heldExtraHeights = null;
            me.#heldEstimate     = false;
            me.#heldReset        = false
        }
    }

    /**
     * @summary Clears keyboard navigation anchoring when a local filter moves rows.
     */
    onStoreFilter() {
        this.#navigationTarget = null
    }

    /**
     * @summary Clears keyboard navigation anchoring when a store load moves rows.
     */
    onStoreLoad() {
        this.#navigationTarget = null
    }

    /**
     * @summary Invalidates cached text measurements for a mutated record and schedules re-measurement.
     * @param {Object}   data
     * @param {Object[]} data.fields
     * @param {Object}   data.record
     */
    onStoreRecordChange({fields, record}) {
        let me      = this,
            {owner} = me;

        if (!me.disabled && owner.rowGeometry && fields.length && !record.isPlaceholder) {
            let id = owner.getRecordId(record);

            me.#recordVersions.set(id, (me.#recordVersions.get(id) || 0) + 1);
            me.#measureKeys.delete(id);
            me.#textHeights.delete(id);
            me.scheduleRowMeasure()
        }
    }

    /**
     * @summary Applies held height batches, resets, and pending font refreshes when a vertical thumb drag ends.
     * @param {Boolean} value
     */
    onThumbDraggingChange(value) {
        let me       = this,
            extras   = me.#heldExtraHeights,
            heights  = me.#heldHeights,
            estimate = me.#heldEstimate;

        if (!value) {
            me.#heldHeights      = null;
            me.#heldExtraHeights = null;
            me.#heldEstimate     = false;

            if (me.#heldReset) {
                me.#heldReset = false;
                me.resetRowHeights()
            }

            heights && me.setRowHeights(heights, estimate);
            extras && me.setRowExtraHeights(extras);
            me.#fontRefresh?.heights.size && me.commitFontHeights()
        }
    }

    /**
     * @summary Derives the height of every measured row again from its stored text heights after `wrapText` or `rowHeight` changes.
     * @returns {Boolean} True if a height changed
     */
    refreshMeasuredHeights() {
        let me      = this,
            heights = new Map();

        me.#textHeights.forEach((fields, recordId) => heights.set(recordId, me.measuredHeight(fields)));

        return heights.size > 0 && me.setRowHeights(heights)
    }

    /**
     * @summary Saves a measured field's content and width independently of a physical cell's pooled identity.
     * @param {Object}          data
     * @param {String}          data.field  Column data field measured
     * @param {Neo.data.Record} data.record Record whose cell was measured
     * @param {String}          data.width  Measured cell width key
     * @protected
     */
    rememberMeasuredCell({field, record, width}) {
        let me   = this,
            id   = me.owner.getRecordId(record),
            keys = me.#measureKeys.get(id) || new Map();

        keys.set(field, {value: record.get(field), width});
        me.#measureKeys.set(id, keys)
    }

    /**
     * @summary Forgets every measured height and re-renders the view so mounted rows measure anew.
     * The row at the scroll offset holds still on screen, and any hidden projection retires with the old heights.
     */
    resetRowHeights() {
        let me            = this,
            {owner}       = me,
            {rowGeometry} = owner;

        if (rowGeometry) {
            me.#measureGeneration++;
            me.#fontRefresh   = null;
            me.#heldHeights   = null;
            me.#heldEstimate  = false;
            me.#measuredCells = new WeakMap();
            me.#textHeights.clear();
            me.#measureKeys.clear();
            me.#measureLayout = [];
            me.clearMeasureProjection();

            if (owner.isThumbDragging) {
                me.#heldReset = true;
                me.scheduleRowMeasure();
                return
            }

            me.changeRowHeights(() => {
                rowGeometry.clearHeights();
                rowGeometry.estimate = owner.getRowHeight();
                return true
            }, true)
        }
    }

    /**
     * @summary Executes a hidden measurement batch after VDOM settlement, dropping stale font/content/width/store replies.
     * @returns {Promise<void>}
     * @protected
     */
    async runAheadMeasure() {
        let me        = this,
            {owner}   = me,
            store     = owner.store,
            columns   = owner.getMeasureColumns(),
            signature = columns.map(({column, regionId, width}) =>
                [regionId, column.id, column.dataField, width, column.renderer, column.cellCls, owner.theme]),
            targets     = [],
            rows        = new Map(),
            indexes     = new Set(),
            heights     = new Map(),
            fontRefresh = me.#fontRefresh,
            textHeights = fontRefresh?.textHeights || me.#textHeights,
            generation, rects, chrome;

        if (me.disabled || !owner.rowGeometry || !owner.mounted || !store?.count || !columns.length || owner.isRowUpdatePending()) {
            return
        }

        me.#measureRows.forEach((row, regionId) => {
            if (!owner.hasMeasureRegion(regionId)) {
                row.destroy();
                me.#measureRows.delete(regionId)
            }
        });

        if (!Neo.isEqual(signature, me.#measureLayout)) {
            if (me.#measureLayout.length) {
                let changed = new Set();

                me.#measureLayout.forEach(old => {
                    let current = signature.find(entry => entry[1] === old[1]);

                    !Neo.isEqual(old, current) && changed.add(old[2])
                });

                changed.size && me.#measureGeneration++;
                me.#measureKeys.forEach(fields => changed.forEach(field => fields.delete(field)));
                textHeights.forEach(fields => changed.forEach(field => delete fields[field]));
                me.#measuredCells = new WeakMap();
                !fontRefresh && me.refreshMeasuredHeights()
            }

            me.#measureLayout = signature
        }

        generation = me.#measureGeneration;
        let [start, end] = owner.getMountedRowRange(),
            rowHeight    = owner.getRowHeight();

        for (let index = Math.max(0, start - 8); index < Math.min(store.count, end + 8); index++) {
            indexes.add(index)
        }

        for (let index of indexes) {
            let record = store.getResidentAt(index),
                id;

            if (!record || record.isPlaceholder) {
                continue
            }

            id = owner.getRecordId(record);

            for (let {column, columnIndex, isLastColumn, regionId, theme, width} of columns) {
                let key = me.#measureKeys.get(id)?.get(column.dataField);

                if (key?.width === width && key.value === record.get(column.dataField)) {
                    continue
                }

                let projector = me.#measureRows.get(regionId);

                if (!projector) {
                    projector = Neo.create(Row, {
                        appName : owner.appName,
                        parentId: regionId,
                        theme,
                        windowId: owner.windowId
                    });
                    me.#measureRows.set(regionId, projector)
                }

                projector.record   = record;
                projector.rowIndex = index;

                // The region's last column drops its right border, as in Row#createVdom: 1px of text width
                let cellId = `${projector.id}__measure_${generation}_${index}_${columnIndex}`,
                    cell   = owner.renderMeasureCell({
                        cellId,
                        column,
                        columnIndex,
                        isLastColumn,
                        projector,
                        record,
                        regionId,
                        rowIndex: index
                    });

                if (!cell?.cn?.[0]?.cls?.includes('neo-grid-cell-text')) {
                    continue
                }

                cell.style = {...cell.style, width};

                let regionRows = rows.get(regionId) || new Map(),
                    row        = regionRows.get(index);

                if (!row) {
                    row = {
                        id   : `${projector.id}__measure_${generation}_${index}`,
                        cls  : owner.getMeasureRowClass({record, regionId, rowIndex: index}),
                        data : {measureIndex: index},
                        style: {height: `${rowHeight}px`},
                        cn   : []
                    };
                    regionRows.set(index, row);
                    rows.set(regionId, regionRows)
                }

                row.cn.push(cell);
                targets.push({cell, column, id, record, regionId, revision: me.#recordVersions.get(id) || 0, width})
            }
        }

        if (targets.length) {
            // A mounted card can have no layout box. Publishing a hidden batch there would let its
            // completion hook schedule another unmeasurable batch; its next layout resumes the work.
            let [box] = await Neo.main.DomAccess.getLayoutRect({id: [owner.vdom.id], windowId: owner.windowId});

            if (me.isDestroyed || me.disabled || owner.isDestroyed || !box?.width || !box.height ||
                generation !== me.#measureGeneration || store !== owner.store) {
                return
            }

            await owner.publishMeasureProjection(rows);

            if (me.isDestroyed || me.disabled || owner.isDestroyed || generation !== me.#measureGeneration || store !== owner.store) {
                return
            }

            [rects, chrome] = await Promise.all([
                Neo.main.DomAccess.getLayoutRect({id: targets.map(({cell}) => cell.cn[0].id), windowId: owner.windowId}),
                Neo.main.DomAccess.getComputedStyle({
                    id      : targets[0].cell.id,
                    style   : ['border-bottom-width', 'border-top-width', 'padding-bottom', 'padding-top'],
                    windowId: owner.windowId
                })
            ]);

            if (me.isDestroyed || me.disabled || owner.isDestroyed || !owner.rowGeometry ||
                generation !== me.#measureGeneration || store !== owner.store ||
                !Neo.isEqual(signature, owner.getMeasureColumns().map(({column, regionId, width}) =>
                    [regionId, column.id, column.dataField, width, column.renderer, column.cellCls, owner.theme]))) {
                return
            }

            // The projection renders text cells only, which share their padding and borders
            chrome = Object.values(chrome).reduce((sum, value) => sum + (parseFloat(value) || 0), 0);
            targets.forEach(({column}) => me.#chromes.set(column.dataField, chrome));

            if (fontRefresh && rects.some(rect => !rect?.width)) {
                return
            }

            if (fontRefresh && targets.some(({cell, id, regionId, revision}) =>
                revision !== (me.#recordVersions.get(id) || 0) || !owner.hasProjectedMeasureCell(regionId, cell))) {
                me.scheduleRowMeasure();
                return
            }

            targets.forEach(({cell, column, id, record, regionId, revision, width}, index) => {
                let rect = rects[index];

                if (!rect?.width || revision !== (me.#recordVersions.get(id) || 0) || !owner.hasProjectedMeasureCell(regionId, cell)) {
                    return
                }

                let fields = textHeights.get(id) || {};

                fields[column.dataField] = rect.height;
                textHeights.set(id, fields);
                me.rememberMeasuredCell({field: column.dataField, record, width});
                heights.set(id, me.measuredHeight(fields))
            });

            if (fontRefresh) {
                heights.forEach((height, id) => fontRefresh.heights.set(id, height));
                heights.size && me.commitFontHeights()
            } else {
                heights.size && owner.setRowHeights(heights, true)
            }
        }
    }

    /**
     * @summary Runs {@link #measureRowHeights} and {@link #measureAheadRows} after the current task, once for any number of landed updates.
     * @protected
     */
    scheduleRowMeasure() {
        let me      = this,
            {owner} = me;

        me.#rowMeasure ??= me.timeout(0)
            .then(() => {
                me.#rowMeasure = null;

                if (me.isDestroyed || me.disabled || owner.isDestroyed) {
                    return
                }

                return me.measureRowHeights().then(() => me.measureAheadRows())
            })
            .catch(reason => {
                me.#rowMeasure = null;

                reason !== Neo.isDestroyed && !Neo.currentWorker?.isDeparture?.(reason, owner.windowId) &&
                    console.error('grid.plugin.ContentSizedRows: measuring row heights failed', {reason, windowId: owner.windowId})
            })
    }

    /**
     * @summary Scrolls the row at `index` to an edge of the view for keyboard navigation and anchors it while neighbors measure.
     * @param {Number} index
     * @param {String} edge `'top'` or `'bottom'`, see {@link #alignedScrollTop}
     */
    scrollRowIntoView(index, edge) {
        let me      = this,
            {owner} = me,
            target  = {edge, index};

        if (!owner.rowGeometry) {
            return
        }

        target.scrollTop = me.alignedScrollTop(target);
        // Already there: no scroll arrives to land it
        target.landed    = Math.abs(target.scrollTop - owner.scrollTop) < 1;

        me.#navigationTarget = target;

        owner.scrollToOffset(target.scrollTop)
    }

    /**
     * @summary Applies extra row heights (room below a row's cells for non-cell content) without affecting the measured mean.
     * @param {Map<Number|String, Number|null>} heights Extra heights in px, keyed by record id. `0` or `null` removes the extra height.
     * @returns {Boolean} True if at least one extra height changed now. Always false without active row geometry.
     */
    setRowExtraHeights(heights) {
        let me            = this,
            {owner}       = me,
            {rowGeometry} = owner;

        if (!rowGeometry) {
            return false
        }

        if (owner.isThumbDragging) {
            me.#heldExtraHeights ??= new Map();
            heights.forEach((extra, recordId) => me.#heldExtraHeights.set(recordId, extra));
            return false
        }

        return me.changeRowHeights(() => rowGeometry.setExtraHeights(heights))
    }

    /**
     * @summary Applies known row heights while anchoring visible rows on screen and deferring mutations during thumb drags.
     * @param {Map<Number|String, Number>} heights Heights in px, keyed by record id
     * @param {Boolean} [estimateFromMeasurements=false] Refines unseen rows from the measured mean in this same mutation
     * @returns {Boolean} True if at least one height changed now
     */
    setRowHeights(heights, estimateFromMeasurements=false) {
        let me            = this,
            {owner}       = me,
            {rowGeometry} = owner;

        if (!rowGeometry) {
            return false
        }

        if (owner.isThumbDragging) {
            me.#heldHeights ??= new Map();
            me.#heldEstimate ||= estimateFromMeasurements;
            heights.forEach((height, recordId) => me.#heldHeights.set(recordId, height));
            return false
        }

        return me.changeRowHeights(() => {
            let changed   = rowGeometry.setHeights(heights),
                rowHeight = owner.getRowHeight(),
                estimate  = rowGeometry.measuredMean === null ? null :
                    Math.max(rowHeight, Math.round(rowGeometry.measuredMean));

            if (estimateFromMeasurements && rowGeometry.measuredMean !== null && rowGeometry.estimate !== estimate) {
                rowGeometry.estimate = estimate;
                changed              = true
            }

            return changed
        })
    }

    /**
     * @summary Checks whether a text vnode displays the content its vdom describes, distinguishing HTML vs escaped text.
     * @param {Object|null} vnode
     * @param {Object} vdom
     * @returns {Boolean}
     * @protected
     */
    showsText(vnode, vdom) {
        if (Object.hasOwn(vdom, 'html')) {
            return vnode?.innerHTML === vdom.html
        }

        // The string renderer keeps a text node's content escaped in its vnode
        return vnode?.textContent === (Neo.config.useDomApiRenderer ? vdom.text : StringUtil.escapeHtml(vdom.text))
    }

    /**
     * @summary Creates, swaps, or retires the View's {@link Neo.grid.RowGeometry} when this plugin enables, swaps geometry, or disables, preserving scroll anchor position.
     * @param {Boolean} [replace=false] True to replace an active geometry instance with the current {@link #rowGeometry} config
     * @protected
     */
    updateRowGeometry(replace=false) {
        let me                       = this,
            {owner}                  = me,
            rowHeight                = owner.getRowHeight(),
            {rowGeometry, scrollTop} = owner,
            anchor                   = rowGeometry ? rowGeometry.indexAt(scrollTop) : Math.floor(scrollTop / rowHeight),
            offsetOf                 = geometry => geometry ? geometry.offsetAt(anchor) : anchor * rowHeight,
            heightOf                 = geometry => geometry ? geometry.offsetAt(anchor + 1) - geometry.offsetAt(anchor) : rowHeight,
            // How far into the anchor row the view starts, as a share of its height
            inside                   = (scrollTop - offsetOf(rowGeometry)) / (heightOf(rowGeometry) || 1);

        if (!me.disabled && (!rowGeometry || replace)) {
            if (rowGeometry) {
                me.clearPendingState();
                me.clearMeasureProjection();
                rowGeometry.destroy()
            } else {
                Neo.currentWorker.on('fontChange', me.onFontChange, me)
            }

            // A new geometry knows no heights: every mounted row is measured again
            me.#measuredCells = new WeakMap();
            me.#textHeights.clear();
            me.#measureKeys.clear();
            me.#recordVersions.clear();
            me.#measureLayout = [];

            owner.setRowGeometry(me.createRowGeometry({
                estimate   : rowHeight,
                getRecordId: record => owner.getRecordId(record),
                store      : owner.store
            }))
        } else if (me.disabled && rowGeometry) {
            me.clearPendingState();
            Neo.currentWorker.un('fontChange', me.onFontChange, me);
            me.clearMeasureProjection();
            rowGeometry.destroy();
            owner.setRowGeometry(null)
        } else {
            return
        }

        if (owner.mounted) {
            let next       = owner.rowGeometry,
                correction = Math.round(offsetOf(next) + inside * heightOf(next)) - scrollTop;

            if (
                correction !== 0 ||
                owner.paged ||
                owner.pageOffset > 0 ||
                owner.getScrollExtent() > owner.maxScrollHeight
            ) {
                owner.applyScrollCorrection(correction)
            }

            owner.refreshRowGeometry(true)
        }
    }
}

export default Neo.setupClass(ContentSizedRows);
