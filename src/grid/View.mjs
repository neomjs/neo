import Base            from '../container/Base.mjs';
import ClassSystemUtil from '../util/ClassSystem.mjs';
import GridBody        from './Body.mjs';
import NeoArray        from '../util/Array.mjs';
import RowModel        from '../selection/grid/RowModel.mjs';
import ScrollPages     from './ScrollPages.mjs';
import VDomUpdate      from '../manager/VDomUpdate.mjs';
import VNodeUtil       from '../util/VNode.mjs';
import {isDescriptor}  from '../core/ConfigSymbols.mjs';

/**
 * Component boundaries between grid.View and a cell component: View → Body → Row. `updateDepth` is
 * 1-based, so this is the depth at which the cells themselves are still the pruned boundary — the reach
 * INTO them is added on top, from what the columns report their cells to be.
 * @type {Number}
 */
const ROW_DISTANCE = 3;

/**
 * @class Neo.grid.View
 * @extends Neo.container.Base
 */
class View extends Base {
    static config = {
        /**
         * @member {String} className='Neo.grid.View'
         * @protected
         */
        className: 'Neo.grid.View',
        /**
         * @member {String} ntype='grid-view'
         * @protected
         */
        ntype: 'grid-view',
        /**
         * Enables smooth row position and fade transitions on sort and filter via {@link Neo.grid.plugin.AnimateRows}.
         * Owned here as one View plugin spanning all bodies; a 14.0 `body: {animatedRowSorting}` seeds it.
         * @member {Boolean} animatedRowSorting_=false
         * @reactive
         */
        animatedRowSorting_: false,
        /**
         * Viewport height available to rows in px, measured by {@link Neo.grid.Container#passSizeToBody}.
         * @member {Number} availableHeight_=0
         * @reactive
         */
        availableHeight_: 0,
        /**
         * Visible row slots fitting in {@link #availableHeight}, derived by {@link #updateAvailableRows}.
         * @member {Number} availableRows_=0
         * @reactive
         */
        availableRows_: 0,
        /**
         * @member {String[]} baseCls=['neo-grid-view', 'neo-hide-scrollbar']
         * @protected
         */
        baseCls: ['neo-grid-view', 'neo-hide-scrollbar'],
        /**
         * The scrollable center body. Created from the grid's `body` config and owned by this View.
         * @member {Neo.grid.Body|null} body=null
         * @protected
         */
        body: null,
        /**
         * The locked-end body. Created on demand when end-locked columns exist; destroyed once
         * they no longer do. Owned by this View.
         * @member {Neo.grid.Body|null} bodyEnd=null
         * @protected
         */
        bodyEnd: null,
        /**
         * The locked-start body. Created on demand when start-locked columns exist; destroyed
         * once they no longer do. Owned by this View.
         * @member {Neo.grid.Body|null} bodyStart=null
         * @protected
         */
        bodyStart: null,
        /**
         * Number of extra rows mounted above and below the visible window for smooth vertical scrolling.
         * Owned here; a 14.0 `body: {bufferRowRange}` seeds it.
         * @member {Number} bufferRowRange_=3
         * @reactive
         */
        bufferRowRange_: 3,
        /**
         * Content-sized mode: rows take individual heights, and every row-position consumer reads them from
         * the View-owned {@link #rowGeometry} instead of multiplying by `rowHeight`. `grid.Container` sets it
         * from its own `contentSizedRows` config.
         * @member {Boolean} contentSizedRows_=false
         * @reactive
         */
        contentSizedRows_: false,
        /**
         * grid.View is the single logical focus anchor for the multi-body grid: its outer element is
         * programmatically focusable (`tabIndex: '-1'`, not tab-reachable), so a row activation in ANY
         * body resolves to ONE View-owned focus state instead of an accidental per-body user-agent ring.
         * @member {Object} _vdom={tabIndex:'-1',cn:[]}
         */
        _vdom:
            {tabIndex: '-1', cn: []},
        /**
         * Back-reference to the owning grid.Container (the macro layer). grid.View orchestrates the
         * 1-3 bodies (`bodyStart`, `body`, `bodyEnd`) but reaches up to the container for macro state
         * it does not own — column distribution and the ScrollManager (horizontal scroll position plus
         * main-thread scroll/hover/pinning addon coordination).
         * @member {Neo.grid.Container|null} gridContainer=null
         */
        gridContainer: null,
        /**
         * True while the user drags the vertical scrollbar's thumb. The `GridRowScrollPinning` main-thread addon
         * sets it. Content-sized rows hold height changes during the drag, so the extent under the thumb holds
         * still, and apply them at its end.
         * @member {Boolean} isThumbDragging_=false
         * @reactive
         */
        isThumbDragging_: false,
        /**
         * Empty keys container so the single View-owned SelectionModel registers its Up/Down handlers
         * HERE (`view.keys._keys`) — grid.View is the single key registry, the keyboard half of the
         * multi-body focus/selection centralization (the earlier split left keyboard migration for
         * follow-up). Now that a row activation focuses the View, ArrowUp/Down reach these handlers directly.
         * @member {Object} keys={}
         */
        keys: {},
        /**
         * @member {Object} layout={ntype: 'hbox', align: 'stretch'}
         * @protected
         */
        layout: {ntype: 'hbox', align: 'stretch'},
        /**
         * The largest scroll extent in px the bodies and the vertical scrollbar take. A mounted view sets it to the
         * browser's cap ({@link Neo.main.DomAccess#getMaxScrollHeight}) less 1%, because Gecko corrupts the layout
         * values it reports close to its cap. Fixed rows past it scroll in pages, see {@link #pageOffset}.
         * Content-sized rows stop at it.
         * @member {Number} maxScrollHeight_=Infinity
         * @reactive
         */
        maxScrollHeight_: Infinity,
        /**
         * First and last (exclusive) mounted row indexes, including {@link #bufferRowRange}.
         * Uses `clone: 'shallow'` for per-instance isolation and `cloneOnGet: 'none'` so in-place index writes land.
         * @member {Number[]} mountedRows_=[0,0]
         * @protected
         * @reactive
         */
        mountedRows_: {
            [isDescriptor]: true,
            clone         : 'shallow',
            cloneOnGet    : 'none',
            value         : [0, 0]
        },
        /**
         * True while fixed rows reach past {@link #maxScrollHeight} and scroll in pages, see {@link Neo.grid.ScrollPages}
         * @member {Boolean} paged_=false
         * @protected
         * @reactive
         */
        paged_: false,
        /**
         * Optional config object forwarded to {@link Neo.grid.plugin.AnimateRows} when {@link #animatedRowSorting} turns on.
         * @member {Object|null} pluginAnimateRowsConfig=null
         */
        pluginAnimateRowsConfig: null,
        /**
         * The current scroll top position of the grid view: the logical one, which counts every row, see
         * {@link #pageOffset}
         * @member {Number} scrollTop_=0
         * @reactive
         */
        scrollTop_: 0,
        /**
         * The grid's one selection model, owned here: the View orchestrates the bodies, the bodies
         * render and forward events and carry no model of their own. Three states — the `RowModel`
         * class (the default, instantiated once, here), a model config or instance (the explicit
         * model), and `null`: no selection at all, nothing instantiated, no row ever marked, no
         * selection handler installed. Selection state is keyed by recordId and spans all bodies.
         * Consumers set it through `grid.Container#view` and write `grid.view.selectionModel`.
         * @member {Neo.selection.grid.BaseModel|null} selectionModel_=RowModel
         * @reactive
         */
        selectionModel_: RowModel,
        /**
         * The record field a row selection mirrors: a {@link Neo.selection.grid.RowModel} writes it
         * when a row is selected, and the View adopts records that carry it — once, on the store's
         * load and on a record change — so a flagged record becomes a selected row through the one
         * owner, never inside a body's render.
         * @member {String} selectedRecordField='annotations.selected'
         */
        selectedRecordField: 'annotations.selected',
        /**
         * First visible row index anchored for vertical row windowing.
         * @member {Number} startIndex_=0
         * @reactive
         */
        startIndex_: 0,
        /**
         * True paints every second row with the even-row fill. The View owns it: a set reaches the start, center and
         * end bodies, and a body a later lock creates follows it. `grid.Container#view` configures it, and a 14.0
         * `body: {stripedRows}` seeds it.
         * @member {Boolean} stripedRows_=true
         * @reactive
         */
        stripedRows_: true,
        /**
         * First and last (exclusive) visible row indexes, excluding {@link #bufferRowRange}.
         * Uses `clone: 'shallow'` for per-instance isolation and `cloneOnGet: 'none'` so in-place index writes land.
         * @member {Number[]} visibleRows_=[0,0]
         * @protected
         * @reactive
         */
        visibleRows_: {
            [isDescriptor]: true,
            clone         : 'shallow',
            cloneOnGet    : 'none',
            value         : [0, 0]
        }
    }

    /**
     * Resolves with the lazily imported {@link Neo.grid.plugin.AnimateRows} plugin once {@link #animatedRowSorting}
     * is turned on, or `null` while animated row sorting has never been requested through that config.
     * @member {Promise<Neo.grid.plugin.AnimateRows|null>|null} animateRowsReady=null
     */
    animateRowsReady = null
    /**
     * Resolves with the lazily imported {@link Neo.grid.plugin.ContentSizedRows} plugin once {@link #contentSizedRows}
     * is turned on, or `null` while content-sized mode has never been requested through that config (or when the
     * plugin was declared directly in `plugins`).
     * @member {Promise<Neo.grid.plugin.ContentSizedRows|null>|null} contentSizedRowsReady=null
     */
    contentSizedRowsReady = null
    /**
     * The logical offset in px where the physical scroll range starts: 0 unless fixed rows scroll in pages, see
     * {@link Neo.grid.ScrollPages}. A row renders at its logical offset minus this one, and the main thread's scroll
     * offset plus this one is {@link #scrollTop}.
     * @member {Number} pageOffset=0
     */
    pageOffset = 0
    /**
     * The row geometry of this view while content-sized rows are active, else `null`. Owned and managed by
     * {@link Neo.grid.plugin.ContentSizedRows}; one instance per view keeps its start, center and end bodies on the
     * same row heights.
     * @member {Neo.grid.RowGeometry|null} rowGeometry=null
     */
    rowGeometry = null
    /**
     * Active pooled row count shared across all bodies so `rowIndex % rowPoolSize` aligns across regions.
     * @member {Number|null} rowPoolSize=null
     */
    rowPoolSize = null
    /**
     * Splits the scroll range into pages once fixed rows reach past {@link #maxScrollHeight}
     * @member {Neo.grid.ScrollPages|null} scrollPages=null
     */
    scrollPages = null
    /**
     * True while {@link Neo.grid.Container#passSizeToBody} is writing `containerWidth` and `availableHeight`
     * so reactive observers fire while coalescing all body repaints into one View flush.
     * @member {Boolean} sizingBodies=false
     * @protected
     */
    sizingBodies = false

    /**
     * In-flight dynamic import of {@link Neo.grid.plugin.AnimateRows}, deduplicating toggles while loading.
     * @member {Promise<Neo.grid.plugin.AnimateRows|null>|null} #animateRowsFlight=null
     */
    #animateRowsFlight = null
    /**
     * In-flight dynamic import of {@link Neo.grid.plugin.ContentSizedRows}, deduplicating toggles while loading.
     * @member {Promise<Neo.grid.plugin.ContentSizedRows|null>|null} #contentSizedRowsFlight=null
     */
    #contentSizedRowsFlight = null
    /**
     * Height calls made in content-sized mode before the lazy plugin attached, as `[method, args]` pairs, replayed in
     * order on attach. See {@link #callContentSizedRows}.
     * @member {Array[]|null} #heightCalls=null
     */
    #heightCalls = null
    /**
     * Merged arguments of {@link #createViewData} calls deferred while this View's update is in flight.
     * @member {Object|null} #deferredViewData=null
     */
    #deferredViewData = null
    /**
     * True when silent window or body-scroll-class mutations await collection into a dense/full View flight.
     * @member {Boolean} #dirtyWindow=false
     */
    #dirtyWindow = false
    /**
     * True while a dense/full View flight that claimed {@link #dirtyWindow} has not landed in {@link #afterVnodeSync}.
     * @member {Boolean} #inFlightWindow=false
     */
    #inFlightWindow = false
    /**
     * Provisional total record count during the first chunk of a chunked store load.
     * @member {Number} #initialTotalSize=0
     */
    #initialTotalSize = 0
    /**
     * The scroll corrections the main thread has not applied yet, `{distance, epoch}`, oldest first. A scroll offset
     * it reported before applying them lacks their distances, see {@link #reconcileScrollTop}.
     * @member {Object[]} #pendingCorrections=[]
     */
    #pendingCorrections = []
    /**
     * The main thread's scroll offset after the last {@link #pageScroll}, its corrections included: a report that moves
     * further than a viewport from it is a jump
     * @member {Number} #physicalOffset=0
     */
    #physicalOffset = 0
    /**
     * Content-sized rows past {@link #maxScrollHeight}: true once their error is logged, until they fit again
     * @member {Boolean} #refusedPages=false
     */
    #refusedPages = false
    /**
     * Page offset paired with {@link #renderedScrollTop} for the last projected window.
     * @member {Number} #renderedPageOffset=0
     */
    #renderedPageOffset = 0
    /**
     * Logical scroll offset the currently staged row VDOM was rendered for; reported by {@link #getVdomUpdateMeta}
     * so `GridRowScrollPinning` never clears a pin against a deferred, unrendered scroll offset.
     * @member {Number} #renderedScrollTop=0
     */
    #renderedScrollTop = 0
    /**
     * The distance in px scroll corrections moved the scroll origin since the last update. The next update hands it
     * to the main thread, which moves the scroll offset by it.
     * @member {Number} #scrollCorrection=0
     */
    #scrollCorrection = 0
    /**
     * Visible store count the `scrollEdge` event was last fired for; `null` while away from the edge.
     * @member {Number|null} #scrollEdgeAnnouncedFor=null
     */
    #scrollEdgeAnnouncedFor = null
    /**
     * Counts scroll corrections. An acknowledgement that carries an older count describes the geometry before
     * the last correction, and the main thread ignores it.
     * @member {Number} #scrollEpoch=0
     */
    #scrollEpoch = 0

    /**
     * The active bodies in visual order (`bodyStart`, `body`, `bodyEnd`) — the render/event delegates
     * the single View-owned SelectionModel spans for cross-body selection state.
     * @returns {Neo.grid.Body[]}
     */
    get bodies() {
        let me = this;

        return [me.bodyStart, me.body, me.bodyEnd].filter(Boolean)
    }

    /**
     * The one model when it selects cells, else `null`. A row asks it for every cell it renders.
     * @returns {Neo.selection.grid.BaseModel|null}
     */
    get cellSelectionModel() {
        let {selectionModel} = this;
        return selectionModel?.selectsCells ? selectionModel : null
    }

    /**
     * How far a scroll update has to reach past a row to repaint the cell CONTENTS: the deepest chain of
     * nested components any column's cells have reached, counting the cell itself as 1.
     *
     * Read from the columns rather than measured here, because `grid.column.Component` measures a cell
     * once when it creates it, while this is read on every scroll frame. Defaults to 1, which is the
     * flat cell every built-in module is today.
     * @returns {Number}
     */
    get maxCellDepth() {
        let max = 1;

        for (const column of this.gridContainer?.columns?.items || []) {
            if (column.cellDepth > max) {
                max = column.cellDepth
            }
        }

        return max
    }

    /**
     * The one model when it selects rows — `RowModel` and the combined cell-row models — else `null`.
     * The paint and the store-following adopt {@link #selectedRecordField} through it and only through
     * it: a cell or column model leaves a record's flag alone.
     * @returns {Neo.selection.grid.BaseModel|null}
     */
    get rowSelectionModel() {
        let {selectionModel} = this;
        return selectionModel?.selectsRows ? selectionModel : null
    }

    /**
     * The cell ids the View's model holds selected — `[]` under a row or column model, and under none.
     * @returns {String[]}
     */
    get selectedCells() {
        return this.cellSelectionModel?.items ?? []
    }

    /**
     * @summary The records of the rows the View's model holds selected, in the order of {@link #selectedRows}.
     *
     * Each row id resolves through the model's `getRowRecord()`. An id that resolves to no record is left out, so
     * the array can be shorter than `selectedRows`. A new array on every read — `[]` under a cell or column model,
     * and under none.
     * @returns {Neo.data.Record[]}
     */
    get selectedRecords() {
        let {rowSelectionModel} = this;

        if (!rowSelectionModel) {
            return []
        }

        return rowSelectionModel.selectedRows.map(id => rowSelectionModel.getRowRecord(id)).filter(Boolean)
    }

    /**
     * The grid's row ids the View's model holds selected: the store's internal ids while `useInternalId` is `true`
     * (the default), the record keys otherwise. Read {@link #selectedRecords} for the records themselves.
     * `[]` under a cell or column model, and under none.
     * @returns {Number[]|String[]}
     */
    get selectedRows() {
        return this.rowSelectionModel?.selectedRows ?? []
    }

    /**
     * Whether this view's bodies are currently marked as actively scrolling.
     * @returns {Boolean}
     */
    get isScrolling() {
        return this.body?.isScrolling || false
    }

    /**
     * Configured fixed row height in px from the owning {@link Neo.grid.Container}.
     * @returns {Number}
     */
    get rowHeight() {
        return this.gridContainer?.rowHeight || 0
    }

    /**
     * The Store is owned by the macro layer (gridContainer); the View-owned SelectionModel reads it
     * here rather than through an individual body.
     * @returns {Neo.data.Store|Neo.data.TreeStore|null}
     */
    get store() {
        return this.gridContainer?.store || null
    }

    /**
     * @summary Clears in-flight window tracking and schedules content-sized row measurement after a render lands.
     * @param {Object[]|null} deltas
     * @protected
     */
    afterVnodeSync(deltas) {
        super.afterVnodeSync(deltas);
        this.#inFlightWindow = false;
        deltas === null && (this.#dirtyWindow = false);
        deltas?.length > 0 && this.rowGeometry && this.fire('rowMeasureRequest')
    }

    /**
     * Triggered after the animatedRowSorting config got changed.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetAnimatedRowSorting(value, oldValue) {
        this.isConstructed && this.syncAnimateRowsPlugin(value, oldValue)
    }

    /**
     * Triggered after the availableHeight config got changed.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetAvailableHeight(value, oldValue) {
        this.updateAvailableRows()
    }

    /**
     * Triggered after the availableRows config got changed.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetAvailableRows(value, oldValue) {
        value > 0 && !this.sizingBodies && this.createViewData()
    }

    /**
     * Triggered after the bufferRowRange config got changed.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetBufferRowRange(value, oldValue) {
        if (oldValue !== undefined) {
            let me            = this,
                {rowGeometry} = me,
                current       = rowGeometry ? rowGeometry.indexAt(me.scrollTop) : Math.floor(me.scrollTop / me.rowHeight);

            if (Math.abs(me.startIndex - current) >= value) {
                me._startIndex = current
            }

            me.createViewData(false, true)
        }
    }

    /**
     * Triggered after the contentSizedRows config got changed. Defers initial lazy plugin import until
     * {@link #onConstructed} so a plugin declared directly in `plugins` attaches synchronously without starting
     * a redundant import. Turning the mode off drops the height calls still waiting for the plugin, as it drops the
     * geometry they were meant for.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetContentSizedRows(value, oldValue) {
        let me = this;

        value || (me.#heightCalls = null);
        me.isConstructed && me.syncContentSizedRowsPlugin(value, oldValue)
    }

    /**
     * @summary Calls a height method of {@link Neo.grid.plugin.ContentSizedRows}, or queues the call while content-sized
     * mode is on and the lazy import has not attached the plugin yet.
     * The attach replays the queue in order, so a height set in `onConstructed()` or on the first store load is not
     * lost. A queued `Map` is copied, so the caller may reuse its own.
     * @param {String} method The plugin's height method
     * @param {Array}  args   Its arguments
     * @returns {*} The plugin's result, or `false` while the call waits or outside content-sized mode
     * @protected
     */
    callContentSizedRows(method, args) {
        let me     = this,
            plugin = me.getPlugin('grid-content-sized-rows');

        if (plugin) {
            return plugin[method](...args)
        }

        if (me.contentSizedRows) {
            (me.#heightCalls ??= []).push([method, args.map(arg => arg instanceof Map ? new Map(arg) : arg)])
        }

        return false
    }

    /**
     * Triggered after the isLoading config got changed. Re-projects all bodies in one pass once loading clears.
     * @param {Boolean|String} value
     * @param {Boolean|String} oldValue
     * @protected
     */
    afterSetIsLoading(value, oldValue) {
        let me = this;

        super.afterSetIsLoading(value, oldValue);

        if (oldValue !== undefined && !value) {
            me.timeout(0)
                .then(() => {
                    me.isDestroyed || me.createViewData(false, true)
                })
                .catch(reason => {
                    reason !== Neo.isDestroyed &&
                        console.error('grid.View: deferred re-projection failed', {id: me.id, reason})
                })
        }
    }

    /**
     * Triggered after the maxScrollHeight config got changed. Hands the cap to the vertical scrollbar. A mounted view
     * whose rows reach past it re-derives both scroll extents and its page.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetMaxScrollHeight(value, oldValue) {
        let me        = this,
            scrollbar = me.gridContainer?.verticalScrollbar;

        if (scrollbar) {
            scrollbar.maxScrollHeight = value
        }

        if (oldValue !== undefined && me.mounted && me.getScrollExtent() > Math.min(value, oldValue)) {
            me.updateScrollHeight(true);
            scrollbar?.updateScrollHeight();
            me.syncBodies(me.scrollTop)
        }
    }

    /**
     * Triggered after the mounted config got changed. Re-arms `scrollEdge` and reads the browser's scroll cap.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        if (value) {
            this.#scrollEdgeAnnouncedFor = null;
            this.maxScrollHeight === Infinity && this.measureMaxScrollHeight()
        }
    }

    /**
     * Triggered after the paged config got changed. A page crossing is a scroll correction, which the
     * `GridRowScrollPinning` main-thread addon applies, so a grid without row scroll pinning registers the addon while
     * it pages.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetPaged(value, oldValue) {
        let scrollManager = this.gridContainer?.scrollManager;

        if (oldValue !== undefined && scrollManager?.mounted && !scrollManager.rowScrollPinning) {
            scrollManager.updateRowScrollPinningAddon(value)
        }
    }

    /**
     * Triggered after the selectionModel config got changed. Registers grid.View (not a body) as the
     * model's `view`, so a single model owns selection state across all bodies.
     * @param {Neo.selection.Model} value
     * @param {Neo.selection.Model} oldValue
     * @protected
     */
    afterSetSelectionModel(value, oldValue) {
        this.isConstructed && value?.register(this)
    }

    /**
     * Triggered after the startIndex config got changed.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetStartIndex(value, oldValue) {
        oldValue !== undefined && this.createViewData()
    }

    /**
     * Triggered after the stripedRows config got changed. Updates all bodies and flushes once.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetStripedRows(value, oldValue) {
        if (this.isConstructed) {
            this.bodies.forEach(body => {body._stripedRows = value});
            this.createViewData(false, true)
        }
    }

    /**
     * Registers the model the View's own configs created, once `keys` and configs are in place,
     * starts following the store once per grid, and creates {@link #scrollPages}.
     */
    onConstructed() {
        let me = this;

        super.onConstructed();
        me.scrollPages = Neo.create(ScrollPages);
        me.selectionModel?.register(me);
        me.bindStore(me.store, null);
        me.contentSizedRows   && me.syncContentSizedRowsPlugin(true);
        me.animatedRowSorting && me.syncAnimateRowsPlugin(true)
    }

    /**
     * @summary Subscribes once per grid to all store lifecycle events driving row rendering, selection adoption, and View plugins.
     * @param {Neo.data.Store|null} value
     * @param {Neo.data.Store|null} oldValue
     */
    bindStore(value, oldValue) {
        let me        = this,
            listeners = {
                filter              : me.onStoreFilter,
                load                : me.onStoreLoad,
                recordBaselineChange: me.onStoreRecordBaselineChange,
                recordChange        : me.onStoreRecordChange,
                rowsChange          : me.onStoreRowsChange,
                scope               : me
            };

        oldValue?.un({...listeners});
        value   ?.on({...listeners});

        me.fire('storeChange', {oldValue, value});

        // a store that already holds its records fires no load for them
        if (value?.count) {
            me.adoptSelectedRecords();
            me.updateScrollHeight(!me.mounted)
        }
    }

    /**
     * @summary Adopts records carrying {@link #selectedRecordField} through the row selection model and notifies content-sized plugins.
     * @protected
     */
    adoptSelectedRecords() {
        let me                         = this,
            {rowSelectionModel, store} = me,
            field                      = me.selectedRecordField;

        me.rowGeometry && me.fire('storeLoad');

        if (rowSelectionModel && store && field) {
            store.items.forEach(record => {
                record[field] && rowSelectionModel.selectRow(me.getRecordId(record))
            })
        }
    }

    /**
     * @summary Moves the logical scroll offset by a queued scroll correction and syncs `scrollManager.scrollTop`.
     * Narrow protected scroll-correction seam consumed by {@link Neo.grid.plugin.ContentSizedRows} so the plugin
     * never mutates scroll-correction or scroll-manager state directly.
     * @param {Number} correction The distance in px
     * @protected
     */
    applyScrollCorrection(correction) {
        let me              = this,
            {scrollManager} = me.gridContainer;

        me.#queueCorrection(correction);
        me.scrollTop += correction;

        scrollManager && (scrollManager.scrollTop = me.scrollTop)
    }

    /**
     * The distance in px of the corrections the main thread has not acknowledged yet, see {@link #reconcileScrollTop}
     * @returns {Number}
     * @private
     */
    #pendingDistance() {
        return this.#pendingCorrections.reduce((sum, {distance}) => sum + distance, 0)
    }

    /**
     * Picks the page for a logical scroll offset while fixed rows reach past {@link #maxScrollHeight}, and returns the
     * logical offset to render, see {@link Neo.grid.ScrollPages}:
     *
     * - **A thumb drag** owns the physical offset. It picks its page in proportion, and the logical offset follows.
     *   The main thread drops a correction that lands during the drag, so the page comes from the offset it reported.
     * - **A jump to an end** of the physical range, a move of more than a viewport such as the browser's Home or End,
     *   picks the first or the last page. A load returns to the top through {@link #scrollToOffset}.
     * - **Any other scroll** keeps the logical offset, also one the browser stopped at an end of the physical range.
     *   Crossing into another page moves the physical offset by the difference of the two page offsets, as a scroll
     *   correction in the update that renders the moved rows.
     *
     * See {@link #updateScrollPages} for content-sized rows.
     * @param {Number} scrollTop The logical offset: the main thread's offset plus the current {@link #pageOffset}
     * @returns {Number}
     * @private
     */
    #pageScroll(scrollTop) {
        let me           = this,
            {pageOffset} = me,
            pages        = me.updateScrollPages(),
            physical     = scrollTop - pageOffset,
            jumped       = Math.abs(physical - me.#physicalOffset) > pages.viewHeight,
            logical      = scrollTop,
            offset, page;

        if (!me.paged) {
            me.pageOffset = 0;
            logical       = physical
        } else if (me.isThumbDragging) {
            // The main thread drops corrections during a drag, so the offset it reported is where the thumb is
            physical -= me.#pendingDistance();
            page      = pages.thumbPageAt(physical)
        } else if (jumped && physical <= 0) {
            page = 0
        } else if (jumped && physical >= pages.physicalExtent - pages.viewHeight) {
            page = pages.pageCount - 1
        } else {
            offset = pages.offsetAt(pages.pageAt(scrollTop));

            if (offset !== pageOffset) {
                me.#queueCorrection(pageOffset - offset);
                me.pageOffset = offset
            }
        }

        if (page !== undefined) {
            me.pageOffset = pages.offsetAt(page);
            logical       = physical + me.pageOffset
        }

        me.#physicalOffset = logical - me.pageOffset;
        return logical
    }

    /**
     * Queues a move of the main thread's scroll offset, which the next update hands over as `scrollCorrection`. Until
     * the main thread applies it, an offset it reports lacks the distance, see {@link #reconcileScrollTop}.
     * @param {Number} distance The distance in px
     * @private
     */
    #queueCorrection(distance) {
        let me = this;

        me.#scrollCorrection += distance;
        me.#scrollEpoch++;
        me.#pendingCorrections.push({distance, epoch: me.#scrollEpoch})
    }

    /**
     * Retires the model the View owns and stops following the store; a body's destruction never
     * touches the model.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.#heightCalls = null;
        me.bindStore(null, me.store);
        me.selectionModel?.destroy?.();
        me.scrollPages?.destroy();
        super.destroy(...args)
    }

    /**
     * @summary Handles store filter changes once per grid, routing through `AnimateRows` when active.
     * @param {Object} data
     */
    onStoreFilter(data) {
        let me = this;

        me.rowGeometry && me.fire('storeFilter');

        if (me.getPlugin('grid-animate-rows')?.handleStoreFilter(data)) {
            return
        }

        me.onStoreLoad({adoptSelection: false, items: me.store.items})
    }

    /**
     * @summary Handles store load/sort once per grid: adopts row selection, renders all bodies in one flush, and resets scroll.
     * @param {Object}   [data={}]
     * @param {Boolean}  [data.adoptSelection=true] False for local filter passes, which never re-scan selection flags.
     * @param {Boolean}  [data.forceViewData]
     * @param {Object[]} [data.items]
     * @param {Boolean}  [data.postChunkLoad]
     * @param {Number}   [data.total]
     */
    onStoreLoad(data={}) {
        let me = this,
            {adoptSelection=true, forceViewData, items, postChunkLoad, total} = data,
            {windowId}                                                       = me;

        adoptSelection && me.adoptSelectedRecords();

        if (adoptSelection && me.getPlugin('grid-animate-rows')?.handleStoreLoad(data)) {
            return
        }

        if (total && items?.length < total) {
            me.#initialTotalSize = total;
            me.availableRows < 1 ? me.updateScrollHeight(!me.mounted) : me.createViewData(false, forceViewData === true);
            me.#initialTotalSize = 0
        } else {
            me.availableRows < 1 ? me.updateScrollHeight(!me.mounted) : me.createViewData(false, forceViewData === true)
        }

        if (me.mounted && !postChunkLoad) {
            me.timeout(50)
                .then(() => {
                    if (me.paged) {
                        me.scrollToOffset(0)
                    } else {
                        return Neo.main.DomAccess.scrollTo({direction: 'top', id: me.id, value: 0, windowId})
                    }
                })
                .catch(reason => {
                    reason !== Neo.isDestroyed && !Neo.currentWorker?.isDeparture?.(reason, windowId) &&
                        console.error('grid.View: scroll-to-top dispatch failed', {reason, windowId})
                })
        }
    }

    /**
     * @summary Repaints mounted rows across all bodies in one sparse batch when an accepted baseline clears modified highlights.
     * @param {Object} data
     * @param {Neo.data.Record} data.record
     * @param {Boolean} data.valueChanged
     * @protected
     */
    onStoreRecordBaselineChange({record, valueChanged}) {
        if (!valueChanged) {
            let me   = this,
                rows = [];

            me.bodies.forEach(body => {
                if (body.highlightModifiedCells) {
                    let row = body.items.find(item => item.record === record);

                    if (row) {
                        row.createVdom(true, false);
                        rows.push(row)
                    }
                }
            });

            me.flushRowUpdates(rows)
        }
    }

    /**
     * @summary Follows a record's selection flag and repaints its rendered rows across all bodies in one sparse VDOM flight.
     * @param {Object}   data
     * @param {Object[]} data.fields
     * @param {Boolean}  [data.isBatch]
     * @param {Object}   data.record
     */
    onStoreRecordChange({fields, isBatch, record}) {
        let me                  = this,
            {rowSelectionModel} = me,
            selectionField      = fields.find(item => item.name === me.selectedRecordField);

        me.rowGeometry && fields.length && me.fire('storeRecordChange', {fields, record});

        if (selectionField && rowSelectionModel) {
            rowSelectionModel[selectionField.value ? 'selectRow' : 'deselectRow'](me.getRecordId(record))
        }

        if (isBatch) {
            return
        }

        let fieldNames = fields.map(field => field.name),
            hasColspan = me.bodies.some(body => fieldNames.includes(body.colspanField));

        if (hasColspan) {
            me.createViewData()
        } else {
            let rows = [];

            me.bodies.forEach(body => {
                let row = body.items.find(item => item.record === record);

                if (row) {
                    row.createVdom(true, false);
                    rows.push(row)
                }

                body.nativeDragZone && body.refreshNativeDragZoneRecords()
            });

            me.getPlugin('grid-animate-rows')?.holdPending();
            me.flushRowUpdates(rows, true)
        }
    }

    /**
     * @summary Repaints mounted rows affected by a store batch across all bodies in one sparse VDOM flight.
     * @param {Object}   data
     * @param {String[]} data.fields
     * @param {Array}    data.keys
     */
    onStoreRowsChange({fields, keys}) {
        let me         = this,
            {store}    = me,
            changed    = new Set(keys),
            hasColspan = me.bodies.some(body => fields.includes(body.colspanField));

        if (hasColspan) {
            me.createViewData(false, true)
        } else {
            let rows = [];

            me.bodies.forEach(body => {
                let bodyChanged = false;

                body.items.forEach(row => {
                    if (row.record && changed.has(store.getKey(row.record))) {
                        row.createVdom(true, false);
                        rows.push(row);
                        bodyChanged = true
                    }
                });

                bodyChanged && body.nativeDragZone && body.refreshNativeDragZoneRecords()
            });

            if (rows.length) {
                me.getPlugin('grid-animate-rows')?.holdPending();
                me.flushRowUpdates(rows, true)
            }
        }
    }

    /**
     * Triggered before the selectionModel config gets changed. Instantiates a class or config into
     * the one instance and keeps every falsy value as `null` — the honest state of a grid that
     * selects nothing. The previous instance is destroyed here: the View owns the lifecycle.
     * @param {Neo.selection.Model|Function|Object|null} value
     * @param {Neo.selection.Model|null} oldValue
     * @returns {Neo.selection.Model|null}
     * @protected
     */
    beforeSetSelectionModel(value, oldValue) {
        oldValue?.destroy();
        return value ? ClassSystemUtil.beforeSetInstance(value, RowModel) : null
    }

    /**
     * Resolves the dataField for a logical cell id (`recordId__dataField`). Body-agnostic — delegates
     * to the center body.
     * @param {String} cellId
     * @returns {String}
     */
    getDataField(cellId) {
        return this.body?.getDataField(cellId)
    }

    /**
     * Resolves the logical cell id (`recordId__dataField`) for a record + field. Body-agnostic —
     * delegates to the center body.
     * @param {Object} record
     * @param {String} dataField
     * @returns {String}
     */
    getLogicalCellId(record, dataField) {
        return this.body?.getLogicalCellId(record, dataField)
    }

    /**
     * Resolves the data record for a logical cell id. Body-agnostic — delegates to the center body.
     * @param {String} logicalId
     * @returns {Object|null}
     */
    getRecordFromLogicalId(logicalId) {
        return this.body?.getRecordFromLogicalId(logicalId) ?? null
    }

    /**
     * Resolves the stable record id for a record. Body-agnostic — delegates to the center body once created,
     * falling back to the store and `useInternalId` before bodies exist.
     * @param {Object} record
     * @returns {Number|String}
     */
    getRecordId(record) {
        let {body, gridContainer, store} = this;

        return body
            ? body.getRecordId(record)
            : gridContainer?.useInternalId ? store?.getInternalId(record) : store?.getKey(record)
    }

    /**
     * @summary Projects the single View-owned row window across all ready bodies and flushes once.
     *
     * Defers and coalesces `{force, silent}` intent when a View flight is already in progress.
     * @param {Boolean} [silent=false] True to stage body/row VDOM changes without flushing.
     * @param {Boolean} [force=false]  True to re-render rows even when record and index are unchanged.
     */
    createViewData(silent=false, force=false) {
        let me = this;

        if (!me.store || me.store.isLoading || me.availableRows < 1) {
            return
        }

        if (me.isVdomUpdating) {
            let pending = me.#deferredViewData;

            me.#deferredViewData = {force: force || !!pending?.force, silent: silent && (pending?.silent ?? true)};

            VDomUpdate.registerPreUpdate(me.id, () => {
                let deferred = me.#deferredViewData;

                if (deferred && !me.isDestroyed) {
                    me.#deferredViewData = null;
                    me.createViewData(deferred.silent, deferred.force)
                }
            });
            return
        }

        let dirty = me.renderBodies({force, updatePages: true});

        if (!silent && (dirty || force || me.#dirtyWindow || me.#scrollCorrection !== 0)) {
            me.flushWindow()
        }
    }

    /**
     * @summary Restores {@link #dirtyWindow} when a dense/full View flight fails before {@link #afterVnodeSync}.
     * @override
     */
    async executeVdomUpdate() {
        let me = this;

        await super.executeVdomUpdate();

        if (!me.isDestroyed && me.#inFlightWindow) {
            me.#inFlightWindow = false;
            me.#dirtyWindow    = true
        }
    }

    /**
     * @summary Flushes a set of already-mutated rows across bodies in one sparse depth-2 VDOM batch.
     *
     * Opens a depth-2 sparse View flight before calling `row.update()` on each row so `VdomLifecycle`
     * absorbs touched bodies as sparse bridges and prunes untouched bodies and clean rows. Plain rows
     * stay at their default `updateDepth = 1` so the View carries them inside its single root; when
     * `includeComponents` is true (record mutations), rows holding component cells or an active inline
     * editor widen to `updateDepth = -1` so they emit as their own full-depth root inside the same batch.
     * When a multi-row batch mutates more component-cell rows than the grid has bodies (e.g. a streaming
     * feed tick), collapsing to one dense View flight avoids fragmenting the batch into `1 + N` separate roots.
     * @param {Neo.grid.Row[]} rows
     * @param {Boolean}        [includeComponents=false] True when row cell components may have been mutated silently.
     */
    flushRowUpdates(rows, includeComponents=false) {
        let me = this;

        if (!rows?.length) {
            return
        }

        let editSession     = includeComponents ? me.gridContainer?.editSession : null,
            editRecordId    = editSession && !editSession.held ? editSession.recordId : null,
            componentRows   = null,
            hasActiveEditor = false;

        if (includeComponents) {
            componentRows = new Set();

            for (const row of rows) {
                let isEdited = editRecordId != null && row.record != null && row.parent?.getRecordId(row.record) === editRecordId;

                if (isEdited) {
                    hasActiveEditor = true;
                    componentRows.add(row)
                } else if (row.components) {
                    for (const _ in row.components) {
                        componentRows.add(row);
                        break
                    }
                }
            }
        }

        if (me.#deferredViewData || (componentRows && componentRows.size > me.bodies.length)) {
            if (me.#deferredViewData) {
                me.#deferredViewData.silent = false
            }

            if (hasActiveEditor) {
                me.updateDepth = -1;
                me.denseUpdate = true;
                me.update()
            } else {
                me.flushWindow()
            }
            return
        }

        if (me.vnodeInitialized) {
            if (me.updateDepth !== -1 && me.updateDepth < 2) {
                me.updateDepth = 2
            }

            me.update()
        }

        rows.forEach(row => {
            if (componentRows?.has(row)) {
                row.updateDepth = -1
            }

            row.update()
        })
    }

    /**
     * @summary Stages the dense depth needed for a full View window flush without dispatching yet.
     * @protected
     */
    prepareWindowFlush() {
        let me    = this,
            depth = ROW_DISTANCE + me.maxCellDepth;

        if (me.updateDepth !== -1 && me.updateDepth < depth) {
            me.updateDepth = depth
        }

        me.denseUpdate = true
    }

    /**
     * @summary Dispatches one dense View VDOM update deep enough to reach every body's cell contents.
     * @param {Boolean} [returnPromise=false] True to return `promiseUpdate()` instead of fire-and-forget `update()`.
     * @returns {Promise<Object>|undefined}
     * @protected
     */
    flushWindow(returnPromise=false) {
        let me = this;

        me.prepareWindowFlush();

        return returnPromise ? me.promiseUpdate() : me.update()
    }

    /**
     * @summary Returns the sibling row ids owned by `body`'s ARIA lead row at `rowIndex`.
     * @param {Neo.grid.Body} body
     * @param {Number}        rowIndex
     * @returns {String|null}
     */
    getAriaRowOwns(body, rowIndex) {
        if (!body?.isAriaLeadRegion) {
            return null
        }

        let me      = this,
            targets = body.region === 'start' ? [me.body, me.bodyEnd] : [me.bodyEnd],
            ids     = targets
                .filter(target => target?.items.length > 0)
                .map(target => target.items[rowIndex % target.items.length].id);

        return ids.length > 0 ? ids.join(' ') : null
    }

    /**
     * @summary Returns the height of all rows in px without the trailing scroll room {@link #getScrollExtent} adds.
     * @returns {Number}
     */
    getContentHeight() {
        let me                       = this,
            countRecords             = me.#initialTotalSize || me.store?.count || 0,
            {rowGeometry, rowHeight} = me;

        return rowGeometry ?
            rowGeometry.totalHeight + (countRecords - rowGeometry.count) * rowGeometry.estimate :
            countRecords * rowHeight
    }

    /**
     * @summary Returns the rendered top offset in px of `rowIndex` relative to {@link #pageOffset}.
     * @param {Number} rowIndex
     * @returns {Number}
     */
    getRowOffset(rowIndex) {
        let {rowGeometry, rowHeight} = this;

        return (rowGeometry ? rowGeometry.offsetAt(rowIndex) : rowIndex * rowHeight) - this.pageOffset
    }

    /**
     * @summary Returns the logical scroll extent in px: {@link #getContentHeight} plus one row of scroll room.
     * @returns {Number}
     */
    getScrollExtent() {
        let {rowGeometry, rowHeight} = this;

        return this.getContentHeight() + (rowGeometry ? rowGeometry.estimate : rowHeight)
    }

    /**
     * @summary Claims {@link #dirtyWindow} into {@link #inFlightWindow} when collecting a dense or full payload.
     * @override
     * @param {Set<String>|null} mergedChildIds
     * @param {Number} [depth]
     * @param {Set<String>|null} [boundaryIds=null]
     * @returns {Object}
     */
    getVdomUpdatePayload(mergedChildIds, depth, boundaryIds=null) {
        let me = this;

        if (me.#dirtyWindow && ((depth ?? me.updateDepth) === -1 || me.denseUpdate)) {
            me.#inFlightWindow = true;
            me.#dirtyWindow    = false
        }

        return super.getVdomUpdatePayload(mergedChildIds, depth, boundaryIds)
    }

    /**
     * The scroll origin this update renders, for `GridRowScrollPinning`: the main thread's offset, which is the
     * logical one less the {@link #pageOffset}. It also carries the scroll correction of moved anchor rows or of a
     * page crossing: once, with the update that renders the moved rows, so the main thread moves the scroll offset in
     * the same task as the row transforms. When an ancestor's update absorbs this one, `Neo.mixin.VdomLifecycle`
     * sends the meta along with that batch.
     * @returns {Object}
     */
    getVdomUpdateMeta() {
        let me   = this,
            meta = {scrollEpoch: me.#scrollEpoch, scrollTop: me.#renderedScrollTop - me.#renderedPageOffset};

        if (me.#scrollCorrection !== 0) {
            meta.scrollCorrection = me.#scrollCorrection;
            me.#scrollCorrection  = 0
        }

        return meta
    }

    /**
     * @summary Clears hidden measurement projection VDOM nodes across all active bodies.
     * Narrow protected projection seam consumed by {@link Neo.grid.plugin.ContentSizedRows}.
     * @protected
     */
    clearMeasureProjectionNodes() {
        this.bodies.forEach(body => {body.rowMeasureVdom = null})
    }

    /**
     * @summary Returns the viewport height available to rows in px.
     * Narrow protected geometry seam consumed by {@link Neo.grid.plugin.ContentSizedRows}.
     * @returns {Number}
     * @protected
     */
    getAvailableHeight() {
        return this.availableHeight
    }

    /**
     * @summary Returns height-driving text columns at their real region widths, including horizontally unmounted columns.
     * A component column's cells are measured once they show. Narrow protected seam consumed by
     * {@link Neo.grid.plugin.ContentSizedRows} so the plugin never inspects `Body` internals directly.
     * @returns {Object[]}
     * @protected
     */
    getMeasureColumns() {
        let me      = this,
            columns = [];

        me.bodies.forEach(body => {
            let positions = body.columnPositions?.items,
                lastIndex = (positions?.length || 0) - 1;

            positions?.forEach((position, columnIndex) => {
                let column = me.gridContainer.columns.get(position.dataField);

                if (column?.wrapText && !column.cellDepth && position.width > 0 && !column.hidden) {
                    columns.push({
                        column,
                        columnIndex,
                        isLastColumn: columnIndex === lastIndex,
                        regionId    : body.id,
                        theme       : body.theme,
                        width       : `${position.width}px`
                    })
                }
            })
        });

        return columns
    }

    /**
     * @summary Returns the row CSS class list for a region's hidden measurement row.
     * @param {String} regionId
     * @param {Neo.data.Record} record
     * @param {Number} rowIndex
     * @returns {String[]}
     * @protected
     */
    getMeasureRowClass(regionId, record, rowIndex) {
        let body = this.bodies.find(item => item.id === regionId);
        return body ? body.getRowClass(record, rowIndex) : []
    }

    /**
     * @summary Returns the current `[start, end]` mounted row index range.
     * @returns {Number[]}
     * @protected
     */
    getMountedRowRange() {
        return this.mountedRows
    }

    /**
     * @summary Returns all currently mounted row instances across every active region.
     * @returns {Neo.grid.Row[]}
     * @protected
     */
    getMountedRows() {
        let rows = [];

        this.bodies.forEach(body => body.items?.forEach(row => rows.push(row)));
        return rows
    }

    /**
     * @summary Returns the configured baseline row height in px.
     * @returns {Number}
     * @protected
     */
    getRowHeight() {
        return this.gridContainer?.rowHeight || 0
    }

    /**
     * @summary Returns the set of `dataField`s whose columns currently enable `wrapText`.
     * @returns {Set<String>}
     * @protected
     */
    getWrapTextFields() {
        return new Set((this.gridContainer?.columns?.items || []).filter(column => column.wrapText).map(column => column.dataField))
    }

    /**
     * @summary Checks whether a measurement region id still belongs to an active body on this View.
     * @param {String} regionId
     * @returns {Boolean}
     * @protected
     */
    hasMeasureRegion(regionId) {
        return this.bodies.some(body => !body.isDestroyed && body.id === regionId)
    }

    /**
     * @summary Checks whether a hidden measurement projection still contains the given cell VDOM node.
     * @param {String} regionId
     * @param {Object} cell
     * @returns {Boolean}
     * @protected
     */
    hasProjectedMeasureCell(regionId, cell) {
        let body = this.bodies.find(item => item.id === regionId);
        return !!body?.rowMeasureVdom?.cn.some(row => row.cn.includes(cell))
    }

    /**
     * @summary Returns true while this View or any of its bodies has a VDOM update in flight.
     * @returns {Boolean}
     * @protected
     */
    isRowUpdatePending() {
        return this.isVdomUpdating || this.bodies.some(body => body.isVdomUpdating)
    }

    /**
     * @summary Publishes hidden measurement projection rows onto their owning regions and waits for DOM settlement.
     * @param {Map<String, Map<Number, Object>>} regionRows
     * @returns {Promise<void>}
     * @protected
     */
    async publishMeasureProjection(regionRows) {
        let me       = this,
            promises = [];

        regionRows.forEach((bodyRows, regionId) => {
            let body = me.bodies.find(item => item.id === regionId);

            if (body && !body.isDestroyed) {
                body.rowMeasureVdom = {
                    id           : `${body.id}__row_measure`,
                    cls          : ['neo-grid-row-measure'],
                    'aria-hidden': 'true',
                    style        : {visibility: 'hidden', position: 'absolute', pointerEvents: 'none'},
                    cn           : [...bodyRows.values()]
                };
                body.createRowPool();
                body.updateDepth = 4;
                body.denseUpdate = true;
                promises.push(body.promiseUpdate())
            }
        });

        await Promise.all(promises)
    }

    /**
     * @summary Renders a single text cell for the hidden measurement projection in a region's context.
     * @param {String} regionId
     * @param {Neo.grid.Row} projector
     * @param {Object} data
     * @param {String} data.cellId
     * @param {Neo.grid.column.Base} data.column
     * @param {Number} data.columnIndex
     * @param {Boolean} data.isLastColumn
     * @param {Neo.data.Record} data.record
     * @param {Number} data.rowIndex
     * @returns {Object|null}
     * @protected
     */
    renderMeasureCell(regionId, projector, {cellId, column, columnIndex, isLastColumn, record, rowIndex}) {
        let me   = this,
            body = me.bodies.find(item => item.id === regionId);

        if (!body) {
            return null
        }

        return projector.applyRendererOutput({
            cache : {gridBody: body, gridContainer: me.gridContainer, store: me.store, measureOnly: true},
            cellId,
            column,
            columnIndex,
            isLastColumn,
            record,
            rowIndex,
            silent: true
        })
    }

    /**
     * @summary Re-derives measured row heights when `rowHeight` changes; delegates to {@link Neo.grid.plugin.ContentSizedRows}.
     * @returns {Boolean} True if a height changed
     * @protected
     */
    refreshMeasuredHeights() {
        return this.getPlugin('grid-content-sized-rows')?.refreshMeasuredHeights() ?? false
    }

    /**
     * What a scroll offset the main thread reported means in this view's current geometry: the logical offset. A
     * scroll event carries the epoch of the last correction the main thread had applied, which
     * `Neo.main.addon.GridRowScrollPinning` stamps on the view node. An offset reported before later corrections
     * landed lacks their distances, and syncing the bodies to it would render the rows of a place the main thread
     * is about to leave. The {@link #pageOffset} turns the corrected offset into the logical one.
     * @param {Number} scrollTop The reported offset
     * @param {Number|String} [epoch=0] The reported epoch, as the node's dataset holds it
     * @returns {Number}
     */
    reconcileScrollTop(scrollTop, epoch = 0) {
        let pending = this.#pendingCorrections;

        epoch = Number(epoch) || 0;

        // The main thread has applied these
        while (pending.length > 0 && pending[0].epoch <= epoch) {
            pending.shift()
        }

        return scrollTop + this.#pendingDistance() + this.pageOffset
    }

    /**
     * Re-derives everything that depends on row heights after the fixed height or {@link #rowGeometry} changed: the row
     * pool, both scroll extents, and the rows' positions. A row whose record and index did not change finds
     * its moved geometry itself ({@link Neo.grid.Row#hasStaleGeometry}) and keeps its cells.
     *
     * The rows move in this view's update, whose meta carries the scroll correction. The vertical scrollbar mirrors the
     * scroll offset, and a smaller extent clamps it: it grows before that update and shrinks after it.
     * @param {Boolean} [force=false] Re-renders every row. Fixed-height changes and mode switches need it because
     * rows without a {@link #rowGeometry} only detect stale page offsets.
     * @param {Boolean} [shrinks=false] The extent shrinks
     */
    refreshRowGeometry(force = false, shrinks = false) {
        let me        = this,
            busy      = me.isVdomUpdating,
            scrollbar = me.gridContainer?.verticalScrollbar;

        me.updateAvailableRows(true);
        me.updateScrollHeight(true);

        if (busy && me.rowGeometry) {
            me.#dirtyWindow = true
        }

        if (!shrinks) {
            scrollbar?.updateScrollHeight();
            me.syncBodies(me.scrollTop, force)
        } else {
            me.syncBodies(me.scrollTop, force);
            busy ? me.promiseUpdate().then(() => scrollbar?.updateScrollHeight()) : scrollbar?.updateScrollHeight()
        }
    }

    /**
     * Reads the browser's scroll extent cap from the main thread of this view's window, see {@link #maxScrollHeight}.
     * A view destroyed meanwhile drops the answer, and a closed window is no failure.
     * @protected
     */
    measureMaxScrollHeight() {
        let me         = this,
            {windowId} = me;

        Neo.main.DomAccess.getMaxScrollHeight({windowId})
            .then(height => {
                me.isDestroyed || (me.maxScrollHeight = Math.floor(height * 0.99))
            })
            .catch(reason => {
                Neo.currentWorker?.isDeparture?.(reason, windowId) ||
                    console.error('grid.View: reading the maximum scroll height failed', {id: me.id, reason, windowId})
            })
    }

    /**
     * @summary Forgets every measured row height and re-renders; delegates through {@link #callContentSizedRows}.
     */
    resetRowHeights() {
        this.callContentSizedRows('resetRowHeights', [])
    }

    /**
     * @summary Scrolls the grid vertically by a row delta for keyboard navigation.
     * @param {Number} index
     * @param {Number} step
     */
    scrollByRows(index, step) {
        let me                           = this,
            {mountedRows, visibleRows}   = me,
            countRecords                 = me.store?.count || 0,
            newIndex                     = index + step,
            {availableHeight, rowHeight} = me,
            alignTop, lastRowGap, mounted, scrollTop, visible;

        if (!countRecords) {
            return
        }

        if (newIndex >= countRecords) {
            newIndex %= countRecords;
            step = newIndex - index
        }

        while (newIndex < 0) {
            newIndex += countRecords;
            step += countRecords
        }

        mounted = newIndex >= mountedRows[0] && newIndex <= mountedRows[1];
        visible = newIndex > visibleRows[0] && newIndex < visibleRows[1];

        if (!visible) {
            alignTop = step < 0 || (step === 0 && newIndex <= visibleRows[0]);

            if (mounted) {
                visibleRows[0] += step;
                visibleRows[1] += step
            }

            if (me.rowGeometry) {
                me.scrollRowIntoView(newIndex, alignTop ? 'top' : 'bottom');
                return
            }

            if (alignTop) {
                scrollTop = newIndex * rowHeight
            } else {
                lastRowGap = rowHeight - (availableHeight % rowHeight);
                scrollTop  = (newIndex - me.availableRows) * rowHeight + lastRowGap
            }

            me.scrollToOffset(Math.max(0, scrollTop))
        }
    }

    /**
     * Scrolls to a logical offset, for keyboard navigation. Unpaged, the main thread scrolls there. Paged, the offset
     * can lie on another page: the rows and the main thread's offset then move together, as a scroll correction in
     * the update that renders the rows, see {@link #pageScroll}.
     * @param {Number} scrollTop The logical offset in px
     */
    scrollToOffset(scrollTop) {
        let me    = this,
            pages = me.updateScrollPages(),
            distance, offset;

        if (!me.paged) {
            Neo.main.DomAccess.scrollTo({id: me.id, value: scrollTop, windowId: me.windowId});
            return
        }

        // A row near the end, top-aligned, asks for more than the range scrolls
        scrollTop = Math.max(0, Math.min(scrollTop, pages.extent - pages.viewHeight));
        offset    = pages.offsetAt(pages.pageAt(scrollTop));
        distance  = scrollTop - offset - (me.scrollTop - me.pageOffset);

        // Every body resets a loaded store to the top: only the first of them moves the offset
        distance && me.#queueCorrection(distance);
        me.pageOffset = offset;
        me.gridContainer.scrollManager.scrollTop = scrollTop;
        me.syncBodies(scrollTop)
    }

    /**
     * @summary Scrolls the row at `index` to an edge of the view in content-sized mode; delegates through {@link #callContentSizedRows}.
     * @param {Number} index
     * @param {String} edge `'top'` or `'bottom'`
     */
    scrollRowIntoView(index, edge) {
        this.callContentSizedRows('scrollRowIntoView', [index, edge])
    }

    /**
     * @summary Installs or clears the active {@link #rowGeometry}, syncing the vertical scrollbar, scroll addon, and View plugins.
     * Narrow protected geometry seam consumed by {@link Neo.grid.plugin.ContentSizedRows}. Fires `rowGeometryChange`
     * on this View before re-rendering so View plugins (such as `AnimateRows`) adapt first.
     * @param {Neo.grid.RowGeometry|null} rowGeometry
     * @protected
     */
    setRowGeometry(rowGeometry) {
        let me            = this,
            container     = me.gridContainer,
            scrollbar     = container?.verticalScrollbar,
            scrollManager = container?.scrollManager;

        me.rowGeometry = rowGeometry;

        if (scrollbar) {
            scrollbar.rowGeometry = rowGeometry
        }

        scrollManager?.mounted && scrollManager.updateRowScrollPinningAddon(scrollManager.usesRowScrollAddon);

        me.fire('rowGeometryChange', {rowGeometry})
    }

    /**
     * @summary Updates `isScrolling` silently across every body so `neo-is-scrolling` ships inside the next View flight.
     * @param {Boolean} isScrolling
     * @protected
     */
    setBodiesScrolling(isScrolling) {
        let me      = this,
            changed = false;

        for (const body of me.bodies) {
            if (body.isScrolling !== isScrolling) {
                body.setSilent({isScrolling});
                changed = true
            }
        }

        if (changed) {
            me.#dirtyWindow = true;
            me.fire('isScrollingChange', {value: isScrolling})
        }
    }

    /**
     * @summary Synchronizes the lazily imported {@link Neo.grid.plugin.AnimateRows} plugin with {@link #animatedRowSorting}.
     * @param {Boolean} value
     * @param {Boolean} [oldValue]
     * @protected
     */
    syncAnimateRowsPlugin(value, oldValue) {
        let me     = this,
            plugin = me.getPlugin('grid-animate-rows');

        if (value) {
            if (!plugin) {
                me.animateRowsReady = me.#animateRowsFlight ??= import('./plugin/AnimateRows.mjs')
                    .then(module => {
                        if (me.isDestroyed || !me.animatedRowSorting) {
                            return null
                        }

                        let settled = me.getPlugin('grid-animate-rows');

                        if (settled) {
                            return settled
                        }

                        let plugins = me.plugins || [];

                        plugins.push({
                            module: module.default,
                            ...me.pluginAnimateRowsConfig
                        });

                        me.plugins = plugins;

                        return me.getPlugin('grid-animate-rows')
                    })
                    .finally(() => {
                        me.#animateRowsFlight = null
                    })
            }
        } else if (oldValue !== undefined) {
            plugin?.destroy()
        }
    }

    /**
     * @summary Points each rendered ARIA lead row's `aria-owns` at its sibling region rows.
     * @returns {Boolean} True when at least one lead row's `aria-owns` changed.
     * @protected
     */
    syncAriaRowOwns() {
        let me    = this,
            lead  = me.bodyStart || me.body,
            dirty = false;

        if (!lead || (!me.bodyStart && !me.bodyEnd && !lead.items[0]?.vdom['aria-owns'])) {
            return false
        }

        lead.items.forEach(row => {
            if (row.record) {
                let owns = me.getAriaRowOwns(lead, row.rowIndex) ?? undefined;

                if (row.vdom['aria-owns'] !== owns) {
                    owns ? (row.vdom['aria-owns'] = owns) : delete row.vdom['aria-owns'];
                    dirty = true
                }
            }
        });

        return dirty
    }

    /**
     * @summary Applies extra row heights in content-sized mode; delegates through {@link #callContentSizedRows}.
     * @param {Map<Number|String, Number|null>} heights Extra heights in px, keyed by record id
     * @returns {Boolean} True if at least one extra height changed now
     */
    setRowExtraHeights(heights) {
        return this.callContentSizedRows('setRowExtraHeights', [heights])
    }

    /**
     * @summary Applies known row heights in content-sized mode; delegates through {@link #callContentSizedRows}.
     * @param {Map<Number|String, Number>} heights Heights in px, keyed by record id
     * @param {Boolean} [estimateFromMeasurements=false] Refines unseen rows from the measured mean in this same mutation
     * @returns {Boolean} True if at least one height changed now
     */
    setRowHeights(heights, estimateFromMeasurements=false) {
        return this.callContentSizedRows('setRowHeights', [heights, estimateFromMeasurements])
    }

    /**
     * @summary Synchronizes the lazily imported {@link Neo.grid.plugin.ContentSizedRows} plugin with {@link #contentSizedRows}.
     * Fixed-height grids never trigger the import. Toggling while the import is in flight admits a single plugin
     * reflecting the final config state; a destroyed view attaches none. A plugin declared directly in `plugins`
     * remains its own enablement until `contentSizedRows` actually changes.
     * @param {Boolean} value
     * @param {Boolean} [oldValue]
     * @protected
     */
    syncContentSizedRowsPlugin(value, oldValue) {
        let me     = this,
            plugin = me.getPlugin('grid-content-sized-rows');

        if (plugin) {
            oldValue !== undefined && (plugin.disabled = !value)
        } else if (value) {
            me.contentSizedRowsReady = me.#contentSizedRowsFlight ??= import('./plugin/ContentSizedRows.mjs')
                .then(module => {
                    if (me.isDestroyed) {
                        return null
                    }

                    let plugin = me.getPlugin('grid-content-sized-rows'),
                        calls  = me.#heightCalls;

                    if (plugin) {
                        plugin.disabled = !me.contentSizedRows
                    } else {
                        let plugins = me.plugins || [];

                        plugins.push({
                            module  : module.default,
                            disabled: !me.contentSizedRows
                        });

                        me.plugins = plugins;
                        plugin     = me.getPlugin('grid-content-sized-rows')
                    }

                    me.#heightCalls = null;
                    calls?.forEach(([method, args]) => plugin[method](...args));

                    // A mounted view refreshes its extents with each replayed call; an unmounted one renders its
                    // bodies from the geometry, but the scrollbar sized itself before the geometry existed
                    calls && !me.mounted && me.gridContainer?.verticalScrollbar?.updateScrollHeight();

                    return plugin
                })
                .finally(() => {
                    me.#contentSizedRowsFlight = null
                })
        }
    }

    /**
     * @summary Projects the single View-owned row window across every ready body without flushing.
     * @param {Object}  [options={}]
     * @param {Boolean} [options.force=false]       Re-projects rows whose record and index did not change.
     * @param {Boolean} [options.updatePages=true]  Re-derives scroll pages after sizing body heights.
     * @returns {Boolean} True when any body, row, ARIA ownership, height, or empty-row rule mutated.
     * @protected
     */
    renderBodies({force=false, updatePages=true}={}) {
        let me          = this,
            {store}     = me,
            readyBodies = me.bodies.filter(body =>
                body._containerWidth > 0 &&
                body.columnPositions.getCount() > 0 &&
                body.mountedColumns[1] >= 0
            );

        if (!store || store.isLoading || me.availableRows < 1 || readyBodies.length < 1) {
            return false
        }

        me.updateMountedAndVisibleRows();
        me.#renderedScrollTop  = me.scrollTop;
        me.#renderedPageOffset = me.pageOffset;

        let [mountedStart, mountedEnd] = me.mountedRows,
            countRecords               = store.count,
            windowSize                 = Math.max(me.availableRows + 2 * me.bufferRowRange, mountedEnd - mountedStart),
            currentPool                = Math.max(0, ...readyBodies.map(body => body.items.length)),
            poolSize                   = Math.min(windowSize, Math.max(currentPool, countRecords)),
            dirty                      = false;

        me.rowPoolSize = poolSize;

        for (const body of readyBodies) {
            if (body.renderWindow({force, mountedEnd, mountedStart, poolSize})) {
                dirty = true
            }
        }

        if (me.syncAriaRowOwns()) {
            dirty = true
        }

        me.gridContainer.isLoading = false;

        if (me.updateScrollHeight(true, updatePages)) {
            dirty = true
        }

        // Check projection loss once per View pass instead of once per body
        me.gridContainer.getPlugin('grid-cell-editing')?.onBodyRender();

        if (me.updateEmptyRowRules()) {
            dirty = true
        }

        me.getPlugin('grid-animate-rows')?.holdPending();

        if (dirty) {
            me.#dirtyWindow = true
        }

        return dirty
    }

    /**
     * @summary Synchronizes vertical and horizontal scroll state across all active bodies and flushes only when VDOM mutated.
     * @param {Number}  scrollTop     The logical vertical scroll offset.
     * @param {Boolean} [force=false] Re-projects every row, also one whose record and index did not change.
     */
    syncBodies(scrollTop, force=false) {
        let me      = this,
            logical = me.#pageScroll(scrollTop);

        if (logical !== scrollTop && me.gridContainer.scrollManager) {
            me.gridContainer.scrollManager.scrollTop = logical
        }

        scrollTop = logical;

        let {scrollManager}                          = me.gridContainer,
            {bufferRowRange, rowGeometry, rowHeight} = me,
            prevStartIndex                           = me.startIndex,
            prevMountedStart                         = me.mountedRows[0],
            prevMountedEnd                           = me.mountedRows[1],
            newStartIndex                            = rowGeometry ? rowGeometry.indexAt(scrollTop) : Math.floor(scrollTop / rowHeight),
            scrollLeft                               = scrollManager?.scrollLeft || 0;

        me.scrollTop = scrollTop;

        if (rowGeometry ? me.startIndex !== newStartIndex : Math.abs(me.startIndex - newStartIndex) >= bufferRowRange) {
            me._startIndex = newStartIndex
        } else {
            me.visibleRows[0] = newStartIndex;
            me.visibleRows[1] = rowGeometry ?
                Math.min(rowGeometry.count, rowGeometry.indexAt(scrollTop + me.availableHeight)) :
                newStartIndex + me.availableRows
        }

        me.bodies.forEach(body => {
            let nextLeft = body.region === 'center' ? scrollLeft : 0;

            if (body._scrollLeft !== nextLeft) {
                body._scrollLeft = nextLeft;
                body.updateMountedAndVisibleColumns(false, true)
            }
        });

        let canJoinUncollected = me.isVdomUpdating
            && VDomUpdate.isAwaitingCollection(me.id)
            && !VDomUpdate.hasDispatchedDescendants(me.id)
            && !me.#deferredViewData
            && !rowGeometry
            && !me.paged
            && me.#scrollCorrection === 0
            && !me.gridContainer?.editSession;

        if (me.isVdomUpdating && !canJoinUncollected) {
            if (me.store && !me.store.isLoading && me.availableRows > 0) {
                me.updateMountedAndVisibleRows()
            }

            let windowChanged = me.mountedRows[0] !== prevMountedStart
                    || me.mountedRows[1] !== prevMountedEnd
                    || Boolean(rowGeometry && me.startIndex !== prevStartIndex),
                columnsChanged = me.bodies.some(body => body.hasMountedColumnsChanged()),
                pageChanged    = me.#scrollCorrection !== 0 || me.#renderedPageOffset !== me.pageOffset;

            if (!force && !windowChanged && !columnsChanged && !me.#dirtyWindow && !pageChanged) {
                if (!me.#deferredViewData) {
                    me.#renderedScrollTop  = scrollTop;
                    me.#renderedPageOffset = me.pageOffset
                }

                return
            }

            if (force || windowChanged || columnsChanged || pageChanged || rowGeometry) {
                me.createViewData(false, force)
            }

            me.flushWindow();
            return
        }

        let dirty = me.renderBodies({force, updatePages: false});

        me.#renderedScrollTop  = scrollTop;
        me.#renderedPageOffset = me.pageOffset;

        if (!force && !dirty && !me.#dirtyWindow && me.#scrollCorrection === 0) {
            return
        }

        canJoinUncollected ? me.prepareWindowFlush() : me.flushWindow()
    }

    /**
     * @summary Sizes {@link #availableRows} from {@link #availableHeight} and the current row mode.
     * @param {Boolean} [silent=false] True to write `_availableRows` without triggering `afterSetAvailableRows`.
     */
    updateAvailableRows(silent=false) {
        let me                             = this,
            {availableHeight, rowGeometry} = me;

        if (availableHeight > 0) {
            let rows = rowGeometry ?
                Math.ceil(availableHeight / Math.max(1, rowGeometry.minHeight)) :
                Math.ceil(availableHeight / me.rowHeight) - 1;

            if (silent) {
                me._availableRows = rows
            } else {
                me.availableRows = rows
            }
        }
    }

    /**
     * @summary Stages the empty-area paint's origin and physical scroll bound for the caller's update.
     * @returns {Boolean} Whether the paint geometry changed.
     * @protected
     */
    updateEmptyRowRules() {
        let me          = this,
            {rowHeight} = me;

        if (!(rowHeight > 0)) return false;

        let root  = me.getVdomRoot(),
            style = root.style ?? {},
            rules = {
                '--neo-grid-empty-row-start' : `${Math.max(0, me.getContentHeight() - me.pageOffset)}px`,
                '--neo-grid-empty-row-extent': `${Math.min(me.getScrollExtent(), me.maxScrollHeight)}px`,
                '--neo-grid-empty-row-height': `${Math.max(1, rowHeight)}px`
            };

        if (Object.keys(rules).some(key => style[key] !== rules[key])) {
            root.style = {...style, ...rules};
            return true
        }

        return false
    }

    /**
     * @summary Computes the single visible and mounted row index windows and announces `scrollEdge` once per edge entry.
     * Fires `scrollEdge` on this View and forwards it on the center body (`this.body`) for existing subscribers.
     */
    updateMountedAndVisibleRows() {
        let me                                                              = this,
            {availableRows, bufferRowRange, rowGeometry, startIndex, store} = me,
            countRecords                                                    = store.count,
            windowSize                                                      = availableRows + 2 * bufferRowRange,
            endIndex                                                        = rowGeometry ?
                Math.min(countRecords, rowGeometry.indexAt(me.scrollTop + me.availableHeight)) :
                Math.min(countRecords, startIndex + availableRows),
            mountedStart                                                     = startIndex - bufferRowRange,
            mountedEnd                                                       = endIndex + bufferRowRange;

        me.visibleRows[0] = startIndex;
        me.visibleRows[1] = endIndex;

        if (mountedStart < 0) {
            mountedEnd  += Math.abs(mountedStart);
            mountedStart = 0
        }

        mountedEnd = Math.min(countRecords, mountedEnd);

        if (mountedEnd - mountedStart < windowSize) {
            let needed = windowSize - (mountedEnd - mountedStart);
            mountedStart = Math.max(0, mountedStart - needed)
        }

        me.mountedRows[0] = mountedStart;
        me.mountedRows[1] = mountedEnd;

        if (countRecords > 0 && endIndex + bufferRowRange >= countRecords) {
            if (me.#scrollEdgeAnnouncedFor !== countRecords) {
                let payload = {count: countRecords, endIndex, startIndex, total: store.allItems?.getCount?.() ?? countRecords};

                me.#scrollEdgeAnnouncedFor = countRecords;
                me.fire('scrollEdge', {...payload});
                me.body?.fire('scrollEdge', {...payload})
            }
        } else {
            me.#scrollEdgeAnnouncedFor = null
        }
    }

    /**
     * @summary Sizes every active body's vertical scroll extent once and updates {@link #scrollPages}.
     * @param {Boolean} [silent=false]      True to leave flushing to the caller.
     * @param {Boolean} [updatePages=true]  False when the caller (`syncBodies`) already derived pages for this pass.
     * @returns {Boolean} True when any body's height changed.
     */
    updateScrollHeight(silent=false, updatePages=true) {
        let me           = this,
            countRecords = me.#initialTotalSize || me.store?.count || 0,
            dirty        = false,
            height;

        if (countRecords > 0 && me.rowHeight > 0) {
            height = `${Math.min(me.getScrollExtent(), me.maxScrollHeight)}px`;

            me.bodies.forEach(body => {
                if (body.setScrollHeight(height)) {
                    dirty = true
                }
            });

            updatePages && me.scrollPages && me.updateScrollPages();

            if (dirty) {
                if (silent) {
                    me.#dirtyWindow = true
                } else {
                    if (me.updateDepth !== -1 && me.updateDepth < 2) {
                        me.updateDepth = 2
                    }

                    me.denseUpdate = true;
                    me.update()
                }
            }
        }

        return dirty
    }

    /**
     * Feeds {@link #scrollPages} the current scroll extent, cap and viewport, and updates {@link #paged}.
     * @returns {Neo.grid.ScrollPages}
     * @protected
     */
    updateScrollPages() {
        let me            = this,
            {rowGeometry} = me,
            pages         = me.scrollPages;

        if (!pages) {
            return null
        }

        pages.set({extent: me.getScrollExtent(), maxExtent: me.maxScrollHeight, viewHeight: me.availableHeight});

        if (rowGeometry && pages.paged !== me.#refusedPages) {
            me.#refusedPages = pages.paged;

            pages.paged && console.error(
                'grid.View: content-sized rows reach past the browser\'s maximum scroll height. The rows past it cannot ' +
                'be scrolled to; fixed-height rows scroll in pages instead.',
                {extent: pages.extent, id: me.id, maxScrollHeight: me.maxScrollHeight}
            )
        }

        me.paged = pages.paged && !rowGeometry;

        return pages
    }

    /**
     * @summary Creates one body instance for a region (`'start'`, `'center'`, or `'end'`) from the grid's `body` config.
     *
     * An `id` or `reference` in the grid's `body` config names the center body only; locked bodies receive
     * fresh ids and no reference. View-owned row-window configs (`animatedRowSorting`, `bufferRowRange`,
     * `pluginAnimateRowsConfig`) are stripped here after seeding the View.
     * @param {'start'|'center'|'end'} region
     * @returns {Neo.grid.Body}
     * @protected
     */
    createBody(region) {
        let me              = this,
            {gridContainer} = me,
            rawConfig       = gridContainer.getBodyConfig(),
            bodyConfig      = rawConfig ? Neo.clone(rawConfig, true, true) : {};

        delete bodyConfig.animatedRowSorting;
        delete bodyConfig.bufferRowRange;
        delete bodyConfig.pluginAnimateRowsConfig;

        if (region !== 'center') {
            delete bodyConfig.id;
            bodyConfig.reference = null
        }

        let body = ClassSystemUtil.beforeSetInstance({
                ...bodyConfig,
                appName      : gridContainer.appName,
                flex         : region === 'center' ? 1 : 'none',
                gridContainer,
                parentId     : me.id,
                region,
                stripedRows  : me.stripedRows,
                theme        : gridContainer.theme,
                useInternalId: gridContainer.useInternalId,
                windowId     : gridContainer.windowId
            }, GridBody),
            countRecords = me.#initialTotalSize || me.store?.count || 0;

        if (countRecords > 0 && me.rowHeight > 0) {
            body.setScrollHeight(`${Math.min(me.getScrollExtent(), me.maxScrollHeight)}px`)
        }

        return body
    }

    /**
     * @summary Creates, retains, or destroys the center, locked-start, and locked-end bodies to match the grid's
     * columns and synchronizes this View's items in visual order (`bodyStart`, `body`, `bodyEnd`).
     *
     * Counterpart to {@link Neo.grid.header.Wrapper#updateHeaders}: every body is created from the grid's `body`
     * config with its explicit `region` config (`'start'`, `'center'`, or `'end'`). When a locked region empties,
     * its body is destroyed, its VNode reference is unlinked from this View's vnode, and its horizontal-scrollbar
     * scrollport inset (`startWidth` / `endWidth`) is reset. Fires `bodiesChange` on the owning grid whenever the
     * installed region set changes.
     */
    updateBodies() {
        let me                                                          = this,
            {gridContainer}                                             = me,
            {horizontalScrollbar, lockedEndColumns, lockedStartColumns} = gridContainer,
            prevStart                                                   = me.bodyStart,
            prevBody                                                    = me.body,
            prevEnd                                                     = me.bodyEnd,
            retiredBodies                                               = {},
            cls                                                         = 'neo-hide-scrollbar';

        // --- Center body ---
        if (!me.body) {
            me.body = me.createBody('center')
        }

        // --- Start body (Left) ---
        if (lockedStartColumns.length > 0) {
            if (!me.bodyStart) {
                me.bodyStart = me.createBody('start')
            }
        } else if (me.bodyStart) {
            retiredBodies[me.bodyStart.id] = me.bodyStart.vnode;
            me.bodyStart.destroy();
            me.bodyStart = null;

            // The margin feed lives in Body#afterSetAvailableWidth; a destroyed region must
            // release its scrollbar-scrollport margin explicitly.
            horizontalScrollbar && (horizontalScrollbar.startWidth = 0)
        }

        // --- End body (Right) ---
        if (lockedEndColumns.length > 0) {
            if (!me.bodyEnd) {
                me.bodyEnd = me.createBody('end')
            }
        } else if (me.bodyEnd) {
            retiredBodies[me.bodyEnd.id] = me.bodyEnd.vnode;
            me.bodyEnd.destroy();
            me.bodyEnd = null;

            // See the bodyStart branch: release the scrollport margin of a removed region.
            horizontalScrollbar && (horizontalScrollbar.endWidth = 0)
        }

        if (me.vnode && Object.keys(retiredBodies).length > 0) {
            VNodeUtil.unlinkRetiredReferences(me.vnode, retiredBodies)
        }

        let bodiesChanged = prevStart !== me.bodyStart || prevBody !== me.body || prevEnd !== me.bodyEnd;

        if (bodiesChanged || me.items.length !== me.bodies.length) {
            me.items = me.bodies;
            me.createItems()
        }

        if (me.bodyStart) {
            let startCls = [...(me.bodyStart.wrapperCls || [])];
            if (!startCls.includes(cls)) {
                startCls.push(cls);
                me.bodyStart.wrapperCls = startCls
            }
        }

        if (me.body) {
            let bodyCls = [...(me.body.wrapperCls || [])],
                hasCls  = bodyCls.includes(cls);

            if (me.bodyEnd && !hasCls) {
                bodyCls.push(cls);
                me.body.wrapperCls = bodyCls
            } else if (!me.bodyEnd && hasCls) {
                NeoArray.remove(bodyCls, cls);
                me.body.wrapperCls = bodyCls
            }
        }

        if (bodiesChanged) {
            gridContainer.fire('bodiesChange', {bodies: me.bodies, body: me.body, bodyEnd: me.bodyEnd, bodyStart: me.bodyStart})
        }
    }

    /**
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            animatedRowSorting: me.animatedRowSorting,
            bufferRowRange    : me.bufferRowRange
        }
    }
}

/**
 * Fires when the visible window reaches the store's last `bufferRowRange` rows — once per entry,
 * re-armed only by a change of the visible count (see {@link Neo.grid.View#updateMountedAndVisibleRows}).
 * Forwarded on the center body (`this.body`) for existing subscribers.
 * @event scrollEdge
 * @param {Object} data
 * @param {Number} data.count      The store's visible count the edge was announced for.
 * @param {Number} data.endIndex   The visible window's end (exclusive).
 * @param {Number} data.startIndex The visible window's start.
 * @param {Number} data.total      The store's total behind its filters.
 * @returns {Object}
 */

export default Neo.setupClass(View);
