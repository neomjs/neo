import Base            from '../container/Base.mjs';
import ClassSystemUtil from '../util/ClassSystem.mjs';
import GridBody        from './Body.mjs';
import NeoArray        from '../util/Array.mjs';
import RowModel        from '../selection/grid/RowModel.mjs';
import RowScroll       from './RowScroll.mjs';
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
 * @summary Multi-body grid viewport orchestrator owning row windowing, row pooling, scroll paging, and selection.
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
         * @member {String[]} baseCls=['neo-grid-view','neo-hide-scrollbar']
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
         * @member {Object} layout={ntype:'hbox',align:'stretch'}
         * @protected
         */
        layout: {ntype: 'hbox', align: 'stretch'},
        /**
         * Participates in its owning locale provider's `Set<Component>` registry so live locale
         * changes re-render mounted rows across all bodies and flush once through the View.
         * @member {Boolean} localized=true
         * @reactive
         */
        localized: true,
        /**
         * The largest scroll extent in px the bodies and the vertical scrollbar take. A mounted view sets it to the
         * browser's cap ({@link Neo.main.DomAccess#getMaxScrollHeight}) less 1%, because Gecko corrupts the layout
         * values it reports close to its cap. Rows past it scroll in pages (fixed-height and content-sized unless
         * {@link Neo.grid.RowScroll#allowPaging} is disabled), see {@link #pageOffset}.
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
         * True while rows reach past {@link #maxScrollHeight} and scroll in pages, see {@link Neo.grid.RowScroll}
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
         * Optional config object forwarded to {@link Neo.grid.plugin.ContentSizedRows} when {@link #contentSizedRows} turns on.
         * @member {Object|null} pluginContentSizedRowsConfig=null
         */
        pluginContentSizedRowsConfig: null,
        /**
         * View-owned vertical scroll coordinate helper managing logical ↔ physical paging, scroll corrections,
         * epochs, and load resets. Accepts a {@link Neo.grid.RowScroll} class, subclass, config object, or instance.
         * @member {Neo.grid.RowScroll|Object|Function|null} rowScroll_=RowScroll
         * @reactive
         */
        rowScroll_: RowScroll,
        /**
         * The current scroll top position of the grid view: the logical one, which counts every row, see
         * {@link #pageOffset}
         * @member {Number} scrollTop_=0
         * @reactive
         */
        scrollTop_: 0,
        /**
         * The record field a row selection mirrors: a {@link Neo.selection.grid.RowModel} writes it
         * when a row is selected, and the View adopts records that carry it — once, on the store's
         * load and on a record change — so a flagged record becomes a selected row through the one
         * owner, never inside a body's render.
         * @member {String} selectedRecordField='annotations.selected'
         */
        selectedRecordField: 'annotations.selected',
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
        },
        /**
         * grid.View is the single logical focus anchor for the multi-body grid: its outer element is
         * programmatically focusable (`tabIndex: '-1'`, not tab-reachable), so a row activation in ANY
         * body resolves to ONE View-owned focus state instead of an accidental per-body user-agent ring.
         * @member {Object} _vdom={cn:[],tabIndex:'-1'}
         */
        _vdom: {cn: [], tabIndex: '-1'}
    }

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
     * Height calls made in content-sized mode before the lazy plugin attached, as `[method, args]` pairs, replayed in
     * order on attach. See {@link #callContentSizedRows}.
     * @member {Array[]|null} #heightCalls=null
     */
    #heightCalls = null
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
     * Visible store count the `scrollEdge` event was last fired for; `null` while away from the edge.
     * @member {Number|null} #scrollEdgeAnnouncedFor=null
     */
    #scrollEdgeAnnouncedFor = null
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
     * True while {@link Neo.grid.Container#passSizeToBody} is writing `containerWidth` and `availableHeight`
     * so reactive observers fire while coalescing all body repaints into one View flush.
     * @member {Boolean} sizingBodies=false
     * @protected
     */
    sizingBodies = false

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
     * Whether this view's bodies are currently marked as actively scrolling.
     * @returns {Boolean}
     */
    get isScrolling() {
        return this.body?.isScrolling || false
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

        for (let column of this.gridContainer?.columns?.items || []) {
            if (column.cellDepth > max) {
                max = column.cellDepth
            }
        }

        return max
    }

    /**
     * The logical offset in px where the physical scroll range starts: 0 unless fixed rows scroll in pages, see
     * {@link Neo.grid.RowScroll}. A row renders at its logical offset minus this one, and the main thread's scroll
     * offset plus this one is {@link #scrollTop}.
     * @member {Number} pageOffset
     * @readonly
     */
    get pageOffset() {
        return this.rowScroll?.pageOffset || 0
    }

    /**
     * Configured fixed row height in px from the owning {@link Neo.grid.Container}.
     * @returns {Number}
     */
    get rowHeight() {
        return this.gridContainer?.rowHeight || 0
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

        if (!rowSelectionModel || !this.store) return [];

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
     * The Store is owned by the macro layer (gridContainer); the View-owned SelectionModel reads it
     * here rather than through an individual body.
     * @returns {Neo.data.Store|Neo.data.TreeStore|null}
     */
    get store() {
        return this.gridContainer?.store || null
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
        let me = this;

        super.afterSetMounted(value, oldValue);

        if (value) {
            me.#scrollEdgeAnnouncedFor = null;
            me.maxScrollHeight === Infinity && me.measureMaxScrollHeight()
        }
    }

    /**
     * Triggered after the selectionModel config got changed. Registers grid.View (not a body) as the
     * model's `view`, so a single model owns selection state across all bodies. The View's node names the keys the
     * model takes from the browser, see {@link Neo.selection.grid.BaseModel#workerKeys}.
     * @param {Neo.selection.Model} value
     * @param {Neo.selection.Model} oldValue
     * @protected
     */
    afterSetSelectionModel(value, oldValue) {
        let me     = this,
            {vdom} = me;

        vdom.data = {...vdom.data, neoWorkerKeys: value?.workerKeys};

        if (me.isConstructed) {
            value?.register(me);
            me.update()
        }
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
        let me = this;

        if (me.isConstructed) {
            me.bodies.forEach(body => {body._stripedRows = value});
            me.createViewData(false, true)
        }
    }

    /**
     * @summary Clears in-flight window tracking and schedules content-sized row measurement after a render lands.
     * @param {Object[]|null} deltas
     * @protected
     */
    afterVnodeSync(deltas) {
        let me = this;

        super.afterVnodeSync(deltas);
        me.#inFlightWindow = false;
        deltas === null && (me.#dirtyWindow = false);
        deltas?.length > 0 && me.rowGeometry && me.fire('rowMeasureRequest')
    }

    /**
     * @summary Applies filtered live `body` config keys to every mounted body owned by this View.
     * @param {Object} config Filtered body config properties (excluding grid/View-owned keys)
     * @protected
     */
    applyBodyConfig(config) {
        this.bodies.forEach(body => body.set(config))
    }

    /**
     * @summary Applies measured container width and available viewport height across this View and every body in one batch.
     *
     * Brackets reactive writes with {@link #sizingBodies} so `containerWidth`, `availableHeight`, and `availableRows`
     * observers stay coherent while coalescing all body repaints into one View flush when `silent` is false.
     * @param {Object}  data
     * @param {Number}  data.availableHeight Measured height of this View in px
     * @param {Number}  data.containerWidth  Measured width of the owning grid container in px
     * @param {Boolean} [data.silent=false]  True applies dimensions silently without syncing column windows or repainting
     */
    applyContainerSize({availableHeight, containerWidth, silent=false}) {
        let me     = this,
            setter = silent ? 'setSilent' : 'set';

        me.sizingBodies = true;

        try {
            me.bodies.forEach(body => body[setter]({containerWidth}));
            me[setter]({availableHeight})
        } finally {
            me.sizingBodies = false
        }

        if (!silent) {
            me.syncColumnWindows(true)
        }
    }

    /**
     * @summary Moves the logical scroll offset by a queued scroll correction through {@link #rowScroll}.
     * Refreshes scroll pages first so {@link Neo.grid.RowScroll#applyCorrection} composes any page-step shift or
     * unpaged↔paged transition atomically into one physical correction.
     * Narrow protected scroll-correction seam consumed by {@link Neo.grid.plugin.ContentSizedRows} so the plugin
     * never mutates scroll-correction state directly.
     * @param {Number} correction The logical distance in px
     * @protected
     */
    applyScrollCorrection(correction) {
        let me = this;

        me.updateScrollPages();
        me.scrollTop = me.rowScroll.applyCorrection(me.scrollTop, correction)
    }

    /**
     * @summary Propagates `useInternalId` changes to every mounted body owned by this View.
     * @param {Boolean} value
     * @protected
     */
    applyUseInternalId(value) {
        this.bodies.forEach(body => {body.useInternalId = value})
    }

    /**
     * Triggered before the rowScroll config gets changed. Normalizes a class, config object, or instance
     * into the single View-owned {@link Neo.grid.RowScroll} helper and retires any replaced instance.
     * @param {Neo.grid.RowScroll|Function|Object|null} value
     * @param {Neo.grid.RowScroll|null}                 oldValue
     * @returns {Neo.grid.RowScroll}
     * @protected
     */
    beforeSetRowScroll(value, oldValue) {
        let instance = ClassSystemUtil.beforeSetInstance(value ?? RowScroll, RowScroll, {
            view: this
        });

        if (oldValue && oldValue !== instance) {
            instance.adoptStateFrom?.(oldValue);
            oldValue.destroy()
        }

        instance.view = this;
        return instance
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

        if (me.isDestroying || me.gridContainer?.isDestroying || (!oldValue && !value?.count)) return;

        // Neither detaching nor attaching an already populated store fires a load to refresh the row pool.
        value?.count && me.adoptSelectedRecords();

        if (me.mounted && me.rowPoolSize && (!oldValue || !value) && !value?.isLoading) {
            return me.onStoreLoad({adoptSelection: false})
        }

        me.updateScrollHeight(!me.mounted)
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
     * @summary Clears hidden measurement projection VDOM nodes across all active bodies.
     * Narrow protected projection seam consumed by {@link Neo.grid.plugin.ContentSizedRows}.
     * @protected
     */
    clearMeasureProjectionNodes() {
        this.bodies.forEach(body => {body.rowMeasureVdom = null})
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
     * @summary Projects the single View-owned row window across all ready bodies and flushes once.
     *
     * Defers and coalesces `{force, silent}` intent when a View flight is already in progress.
     * @param {Boolean} [silent=false] True to stage body/row VDOM changes without flushing.
     * @param {Boolean} [force=false]  True to re-render rows even when record and index are unchanged.
     */
    createViewData(silent=false, force=false) {
        let me = this;

        if (me.store ? me.store.isLoading || me.availableRows < 1 : !me.rowPoolSize) {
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

        if (!silent && (dirty || force || me.#dirtyWindow || me.rowScroll.hasPendingCorrection)) {
            me.rowScroll.recordRendered();
            me.flushWindow()
        }
    }

    /**
     * Retires the model and scroll helper the View owns and stops following the store; a body's destruction never
     * touches them.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.#heightCalls = null;
        me.bindStore(null, me.store);
        me.selectionModel?.destroy?.();
        me.rowScroll?.destroy();
        super.destroy(...args)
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
     * @param {Object}         [data={}]
     * @param {Boolean}        [data.forceFullDepth=false]    True to force `updateDepth = -1` on every flushed row.
     * @param {Boolean}        [data.includeComponents=false] True when row cell components may have been mutated silently.
     * @param {Boolean}        [data.returnPromise=false]     True to return a promise settling once the View flush lands.
     * @param {Neo.grid.Row[]} data.rows                      Rows to include in the flushed View batch.
     * @returns {Promise<void>|undefined}
     */
    flushRowUpdates({forceFullDepth=false, includeComponents=false, returnPromise=false, rows}={}) {
        let me = this;

        if (!rows?.length) {
            return returnPromise ? Promise.resolve() : undefined
        }

        let editSession     = includeComponents ? me.gridContainer?.editSession : null,
            editRecordId    = editSession && !editSession.held ? editSession.recordId : null,
            componentRows   = null,
            hasActiveEditor = forceFullDepth;

        if (includeComponents || forceFullDepth) {
            componentRows = new Set();

            for (let row of rows) {
                if (forceFullDepth) {
                    componentRows.add(row)
                } else {
                    let isEdited = editRecordId != null && row.record != null && row.parent?.getRecordId(row.record) === editRecordId;

                    if (isEdited) {
                        hasActiveEditor = true;
                        componentRows.add(row)
                    } else if (row.components) {
                        for (let _ in row.components) {
                            componentRows.add(row);
                            break
                        }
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
                return returnPromise ? me.promiseUpdate().then(() => {}) : me.update()
            } else {
                let result = me.flushWindow(returnPromise);
                return returnPromise ? result.then(() => {}) : undefined
            }
        }

        let promises = returnPromise ? [] : null;

        if (me.vnodeInitialized) {
            if (me.updateDepth !== -1 && me.updateDepth < 2) {
                me.updateDepth = 2
            }

            if (returnPromise) {
                promises.push(me.promiseUpdate())
            } else {
                me.update()
            }
        }

        rows.forEach(row => {
            if (componentRows?.has(row)) {
                row.updateDepth = -1
            }

            if (returnPromise) {
                promises.push(row.promiseUpdate())
            } else {
                row.update()
            }
        });

        return returnPromise ? Promise.all(promises).then(() => {}) : undefined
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
     * @summary Returns the viewport height available to rows in px.
     * Narrow protected geometry seam consumed by {@link Neo.grid.plugin.ContentSizedRows}.
     * @returns {Number}
     * @protected
     */
    getAvailableHeight() {
        return this.availableHeight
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
     * @param {Object}          data
     * @param {Neo.data.Record} data.record   Record rendered in the measurement row
     * @param {String}          data.regionId Owning grid body region id
     * @param {Number}          data.rowIndex Logical row index within the store
     * @returns {String[]}
     * @protected
     */
    getMeasureRowClass({record, regionId, rowIndex}) {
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
     * @summary Returns how many rows a page key moves from the row at `index`: as many as one view height holds, at
     * least one. Counted from the row's far edge, so a second page starts where the first one ended.
     * @param {Number} index
     * @param {Number} direction 1 for down, -1 for up
     * @returns {Number} The signed step
     */
    getPageStep(index, direction) {
        let {availableHeight, rowGeometry, rowHeight} = this,
            edge, target;

        if (!rowGeometry) {
            return direction * Math.max(1, Math.floor(availableHeight / rowHeight))
        }

        if (direction > 0) {
            edge   = rowGeometry.offsetAt(index + 1) + availableHeight;
            target = edge < rowGeometry.totalHeight ? rowGeometry.indexAt(edge) - 1 : rowGeometry.count - 1;

            return Math.max(1, target - index)
        }

        edge   = rowGeometry.offsetAt(index) - availableHeight;
        target = rowGeometry.indexAt(edge);

        return Math.min(-1, (rowGeometry.offsetAt(target) < edge ? target + 1 : target) - index)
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
     * @summary Returns the configured baseline row height in px.
     * @returns {Number}
     * @protected
     */
    getRowHeight() {
        return this.gridContainer?.rowHeight || 0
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
     * @summary Returns the logical scroll extent in px: {@link #getContentHeight} plus one row of scroll room, or 0
     * without rows.
     * @returns {Number}
     */
    getScrollExtent() {
        let {rowGeometry, rowHeight} = this,
            contentHeight            = this.getContentHeight();

        return contentHeight > 0 ? contentHeight + (rowGeometry ? rowGeometry.estimate : rowHeight) : 0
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
        return this.rowScroll.consumeVdomUpdateMeta()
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
     * @summary Returns the set of `dataField`s whose columns currently enable `wrapText`.
     * @returns {Set<String>}
     * @protected
     */
    getWrapTextFields() {
        return new Set((this.gridContainer?.columns?.items || []).filter(column => column.wrapText && !column.hidden).map(column => column.dataField))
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
     * Registers the model the View's own configs created, once `keys` and configs are in place,
     * and starts following the store once per grid.
     */
    onConstructed() {
        let me = this;

        super.onConstructed();
        me.selectionModel?.register(me);
        me.bindStore(me.store, null);
        me.contentSizedRows   && me.syncContentSizedRowsPlugin(true);
        me.animatedRowSorting && me.syncAnimateRowsPlugin(true)
    }

    /**
     * @summary Re-renders mounted rows owned by the changing locale provider silently and flushes them in one View batch.
     * @param {Object}             payload           Locale change payload from the owning `Neo.localization.Provider`
     * @param {Neo.grid.Body|null} [targetBody=null] Optional single body when triggered by a body-scoped locale provider
     * @protected
     */
    onLocaleChange(payload, targetBody=null) {
        let me          = this,
            bodies      = targetBody ? [targetBody] : me.bodies,
            hasProvider = Boolean(payload && 'provider' in payload),
            provider    = payload?.provider ?? null,
            rows        = [];

        bodies.forEach(body => {
            body.items.forEach(row => {
                if (row.record && !row.isDestroyed && (!hasProvider || row.getLocaleProvider() === provider)) {
                    row.refreshLocaleVdom(payload);
                    rows.push(row)
                }
            })
        });

        if (me.vnodeInitialized && rows.length) {
            me.flushRowUpdates({includeComponents: true, rows})
        } else if (!targetBody) {
            super.onLocaleChange(payload)
        }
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
     * @summary Handles store load/sort once per grid: adopts row selection, resets vertical scroll synchronously
     * through {@link #rowScroll}, and renders all bodies in one flush.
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
            hasInitialTotal                                                   = !!(total && items?.length < total),
            {windowId}                                                        = me,
            plan;

        adoptSelection && me.adoptSelectedRecords();

        if (adoptSelection && me.getPlugin('grid-animate-rows')?.handleStoreLoad(data)) {
            return
        }

        if (hasInitialTotal) {
            me.#initialTotalSize = total
        }

        if (me.mounted && !postChunkLoad) {
            me.updateScrollPages();
            plan           = me.rowScroll.resetToTop(me.scrollTop);
            me.scrollTop   = 0;
            me._startIndex = 0;

            if (!plan.paged) {
                Neo.main.DomAccess.scrollTo({direction: 'top', id: me.id, value: 0, windowId})?.catch?.(reason => {
                    !me.isDestroyed && reason !== Neo.isDestroyed && !Neo.currentWorker?.isDeparture?.(reason, windowId) &&
                        console.error('grid.View: scroll-to-top dispatch failed', {reason, windowId})
                })
            }
        }

        if (me.store && me.availableRows < 1) {
            let heightDirty;

            if (me.mounted && !postChunkLoad) {
                me.rowScroll.recordRendered()
            }

            heightDirty = me.updateScrollHeight(!me.mounted);

            if (me.mounted && !heightDirty && me.rowScroll.hasPendingCorrection) {
                me.flushWindow()
            }
        } else {
            me.createViewData(false, forceViewData === true)
        }

        if (hasInitialTotal) {
            me.#initialTotalSize = 0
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

            me.flushRowUpdates({rows})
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
            me.flushRowUpdates({includeComponents: true, rows})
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
                me.flushRowUpdates({includeComponents: true, rows})
            }
        }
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
                    'aria-hidden': 'true',
                    cls          : ['neo-grid-row-measure'],
                    cn           : [...bodyRows.values()],
                    id           : `${body.id}__row_measure`,
                    style        : {pointerEvents: 'none', position: 'absolute', visibility: 'hidden'}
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
     * What a scroll offset the main thread reported means in this view's current geometry: the logical offset. A
     * scroll event carries the epoch of the last correction the main thread had applied, which
     * `Neo.main.addon.GridRowScrollPinning` stamps on the view node. An offset reported before later corrections
     * landed lacks their distances, and syncing the bodies to it would render the rows of a place the main thread
     * is about to leave. The {@link #pageOffset} turns the corrected offset into the logical one.
     * @param {Number}        scrollTop The reported offset
     * @param {Number|String} [epoch=0] The reported epoch, as the node's dataset holds it
     * @returns {Number}
     */
    reconcileScrollTop(scrollTop, epoch=0) {
        return this.rowScroll.reconcileScrollTop(scrollTop, epoch)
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
    refreshRowGeometry(force=false, shrinks=false) {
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
            readyBodies = !store ? me.bodies : me.bodies.filter(body =>
                body._containerWidth > 0 &&
                body.columnPositions.getCount() > 0 &&
                body.mountedColumns[1] >= 0
            );

        if (readyBodies.length < 1 || (store ? store.isLoading || me.availableRows < 1 : !me.rowPoolSize)) {
            return false
        }

        me.updateMountedAndVisibleRows();
        me.rowScroll.recordRendered();

        let [mountedStart, mountedEnd] = me.mountedRows,
            countRecords               = store?.count ?? 0,
            windowSize                 = Math.max(me.availableRows + 2 * me.bufferRowRange, mountedEnd - mountedStart),
            currentPool                = Math.max(0, ...readyBodies.map(body => body.items.length)),
            poolSize                   = store ? Math.min(windowSize, Math.max(currentPool, countRecords)) : currentPool,
            dirty                      = false;

        me.rowPoolSize = poolSize;

        for (let body of readyBodies) {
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
     * @summary Renders a single text cell for the hidden measurement projection in a region's context.
     * @param {Object}               data
     * @param {String}               data.cellId       Transient VDOM id for the measured cell
     * @param {Neo.grid.column.Base} data.column       Column definition providing the cell renderer
     * @param {Number}               data.columnIndex  Logical column index in the region
     * @param {Boolean}              data.isLastColumn True when the column is the rightmost in its region
     * @param {Neo.grid.Row}         data.projector    Reusable measurement row instance
     * @param {Neo.data.Record}      data.record       Record whose cell value is being projected
     * @param {String}               data.regionId     Owning grid body region id
     * @param {Number}               data.rowIndex     Logical row index within the store
     * @returns {Object|null}
     * @protected
     */
    renderMeasureCell({cellId, column, columnIndex, isLastColumn, projector, record, regionId, rowIndex}) {
        let me   = this,
            body = me.bodies.find(item => item.id === regionId);

        if (!body) {
            return null
        }

        return projector.applyRendererOutput({
            cache : {gridBody: body, gridContainer: me.gridContainer, measureOnly: true, store: me.store},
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
            {visibleRows}                = me,
            countRecords                 = me.store?.count || 0,
            newIndex                     = index + step,
            {availableHeight, rowHeight} = me,
            alignTop;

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

        if (newIndex <= visibleRows[0] || newIndex >= visibleRows[1]) {
            alignTop = step < 0 || newIndex <= visibleRows[0];

            if (me.rowGeometry) {
                me.scrollRowIntoView(newIndex, alignTop ? 'top' : 'bottom');
                return
            }

            me.scrollToOffset(Math.max(0, alignTop ? newIndex * rowHeight : (newIndex + 1) * rowHeight - availableHeight))
        }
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
     * Scrolls to a logical offset, for keyboard navigation. The rows and the main thread's offset move together, as a
     * scroll correction in the update that renders the rows, see {@link Neo.grid.RowScroll#planScrollToOffset}. No
     * frame shows the new place without them.
     *
     * Until the main-thread addon which applies corrections has loaded
     * ({@link Neo.grid.ScrollManager#appliesScrollCorrections}), the main thread scrolls and the rows follow its
     * scroll event. Rows in pages have no such way: the offset can lie on another page.
     * @param {Number} scrollTop The logical offset in px
     */
    scrollToOffset(scrollTop) {
        let me        = this,
            rowScroll = me.updateScrollPages();

        if (!me.paged && !me.gridContainer.scrollManager?.appliesScrollCorrections) {
            Neo.main.DomAccess.scrollTo({id: me.id, value: scrollTop, windowId: me.windowId});
            return
        }

        me.syncBodies(rowScroll.planScrollToOffset(me.scrollTop, scrollTop).logical)
    }

    /**
     * @summary Updates `isScrolling` silently across every body so `neo-is-scrolling` ships inside the next View flight.
     * @param {Boolean} isScrolling
     * @protected
     */
    setBodiesScrolling(isScrolling) {
        let me      = this,
            changed = false;

        for (let body of me.bodies) {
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
     * @summary Applies extra row heights in content-sized mode; delegates through {@link #callContentSizedRows}.
     * @param {Map<Number|String, Number|null>} heights Extra heights in px, keyed by record id
     * @returns {Boolean} True if at least one extra height changed now
     */
    setRowExtraHeights(heights) {
        return this.callContentSizedRows('setRowExtraHeights', [heights])
    }

    /**
     * @summary Installs or clears the active {@link #rowGeometry}, syncing the vertical scrollbar and View plugins.
     * Narrow protected geometry seam consumed by {@link Neo.grid.plugin.ContentSizedRows}. Fires `rowGeometryChange`
     * on this View before re-rendering so View plugins (such as `AnimateRows`) adapt first.
     * @param {Neo.grid.RowGeometry|null} rowGeometry
     * @protected
     */
    setRowGeometry(rowGeometry) {
        let me        = this,
            scrollbar = me.gridContainer?.verticalScrollbar;

        me.rowGeometry = rowGeometry;

        if (scrollbar) {
            scrollbar.rowGeometry = rowGeometry
        }

        me.fire('rowGeometryChange', {rowGeometry})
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
     * @summary Synchronizes vertical and horizontal scroll state across all active bodies and flushes only when VDOM mutated.
     * @param {Number}  scrollTop     The logical vertical scroll offset.
     * @param {Boolean} [force=false] Re-projects every row, also one whose record and index did not change.
     */
    syncBodies(scrollTop, force=false) {
        let me = this;

        me.updateScrollPages();
        scrollTop = me.rowScroll.resolveScroll(scrollTop, me.isThumbDragging);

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
            && !me.gridContainer?.editSession;

        if (me.isVdomUpdating && !canJoinUncollected) {
            if (me.store && !me.store.isLoading && me.availableRows > 0) {
                me.updateMountedAndVisibleRows()
            }

            let windowChanged = me.mountedRows[0] !== prevMountedStart
                    || me.mountedRows[1] !== prevMountedEnd
                    || Boolean(rowGeometry && me.startIndex !== prevStartIndex),
                columnsChanged = me.bodies.some(body => body.hasMountedColumnsChanged()),
                pageChanged    = me.rowScroll.hasPageChanged();

            if (!force && !windowChanged && !columnsChanged && !me.#dirtyWindow && !pageChanged) {
                if (!me.#deferredViewData) {
                    me.rowScroll.recordRendered()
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

        me.rowScroll.recordRendered();

        if (!force && !dirty && !me.#dirtyWindow && !me.rowScroll.hasPendingCorrection) {
            return
        }

        canJoinUncollected ? me.prepareWindowFlush() : me.flushWindow()
    }

    /**
     * @summary Re-derives each mounted body's mounted and visible column window and optionally flushes view data once.
     * @param {Boolean} [createViewData=false] True to repaint and flush all bodies via {@link #createViewData} after syncing column windows
     */
    syncColumnWindows(createViewData=false) {
        let me = this;

        me.bodies.forEach(body => body.updateMountedAndVisibleColumns(false, true));
        createViewData && me.createViewData()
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
                            ...me.pluginContentSizedRowsConfig,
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
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            animatedRowSorting: me.animatedRowSorting,
            bufferRowRange    : me.bufferRowRange,
            pageOffset        : me.pageOffset,
            paged             : me.paged,
            scrollTop         : me.scrollTop
        }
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
            me._items = me.bodies;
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
     * @summary Stages the empty-area paint's origin and physical scroll bound for the caller's update.
     * @returns {Boolean} Whether the paint geometry changed.
     * @protected
     */
    updateEmptyRowRules() {
        let me          = this,
            {rowHeight} = me;

        if (!(rowHeight > 0)) {
            return false
        }

        let root  = me.getVdomRoot(),
            style = root.style ?? {},
            rules = {
                '--neo-grid-empty-row-extent': `${Math.min(me.getScrollExtent(), me.maxScrollHeight)}px`,
                '--neo-grid-empty-row-height': `${Math.max(1, rowHeight)}px`,
                '--neo-grid-empty-row-start' : `${Math.max(0, me.getContentHeight() - me.pageOffset)}px`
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
     *
     * The mounted window follows {@link #startIndex}, which stays put while a scroll is shorter than
     * {@link #bufferRowRange}. The visible one follows the scroll offset and ends before a row cut at the bottom edge, so
     * keyboard navigation knows which rows show.
     */
    updateMountedAndVisibleRows() {
        let me                                                              = this,
            {availableRows, bufferRowRange, rowGeometry, startIndex, store} = me,
            countRecords                                                    = store?.count ?? 0,
            windowSize                                                      = availableRows + 2 * bufferRowRange,
            endIndex                                                        = rowGeometry ?
                Math.min(countRecords, rowGeometry.indexAt(me.scrollTop + me.availableHeight)) :
                Math.min(countRecords, startIndex + availableRows),
            mountedStart                                                    = startIndex - bufferRowRange,
            mountedEnd                                                      = endIndex + bufferRowRange;

        if (rowGeometry || !me.rowHeight) {
            me.visibleRows[0] = startIndex;
            me.visibleRows[1] = endIndex
        } else {
            me.visibleRows[0] = Math.floor(me.scrollTop / me.rowHeight);
            me.visibleRows[1] = Math.min(countRecords, Math.floor((me.scrollTop + me.availableHeight) / me.rowHeight))
        }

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
     * @summary Sizes every active body's vertical scroll extent once and updates {@link #rowScroll}.
     * @param {Boolean} [silent=false]      True to leave flushing to the caller.
     * @param {Boolean} [updatePages=true]  False when the caller (`syncBodies`) already derived pages for this pass.
     * @returns {Boolean} True when any body's height changed.
     */
    updateScrollHeight(silent=false, updatePages=true) {
        let me           = this,
            countRecords = me.#initialTotalSize || me.store?.count || 0,
            dirty        = false;

        if (me.rowHeight > 0) {
            // no rows: drop the inline height so the body falls back to CSS `height: 100%`
            let height = countRecords > 0 ? `${Math.min(me.getScrollExtent(), me.maxScrollHeight)}px` : null;

            me.bodies.forEach(body => {
                if (body.setScrollHeight(height)) {
                    dirty = true
                }
            });

            updatePages && me.rowScroll && me.updateScrollPages();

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
     * Feeds {@link #rowScroll} the current scroll extent, cap, viewport, and paging eligibility, and updates {@link #paged}.
     * @returns {Neo.grid.RowScroll|null}
     * @protected
     */
    updateScrollPages() {
        let me          = this,
            {rowScroll} = me;

        if (!rowScroll) {
            return null
        }

        me.paged = rowScroll.syncGeometry({
            extent    : me.getScrollExtent(),
            maxExtent : me.maxScrollHeight,
            viewHeight: me.availableHeight
        });

        return rowScroll
    }
}

/**
 * Fires when a row-geometry-enabled View starts adopting selected records while handling a store load or attaching a
 * populated store. Carries no data.
 * @event storeLoad
 */

/**
 * Fires after the View binds a new store and unbinds the previous one.
 * @event storeChange
 * @param {Object}               data
 * @param {Neo.data.Store|null}  data.oldValue The previous store
 * @param {Neo.data.Store|null}  data.value    The new store
 */

/**
 * Fires when a row-geometry-enabled View receives its store's filter event, before animation or row rendering.
 * Carries no data.
 * @event storeFilter
 */

/**
 * Fires when a row-geometry-enabled View receives non-empty record changes, before it updates selection and rows.
 * @event storeRecordChange
 * @param {Object}          data
 * @param {Object[]}        data.fields One `{name, oldValue, value}` entry per changed field
 * @param {Neo.data.Record} data.record The changed record
 */

/**
 * Fires after at least one body adopts a new silent scrolling state.
 * @event isScrollingChange
 * @param {Object}  data
 * @param {Boolean} data.value The scrolling state applied to the bodies
 */

/**
 * Fires after `setRowGeometry()` installs or clears the active geometry and synchronizes the scrollbar addons,
 * before the View re-renders.
 * @event rowGeometryChange
 * @param {Object}                    data
 * @param {Neo.grid.RowGeometry|null} data.rowGeometry The new row geometry
 */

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

/**
 * Fires when a click deselects a row.
 * @event deselect
 * @param {Object}          data
 * @param {Neo.data.Record} data.record
 */

/**
 * Fires after a resize or after rows got redrawn, while the rows take their height from their content. Carries no data.
 * @event rowMeasureRequest
 * @protected
 */

/**
 * Fires when a click or an arrow key selects a row. To hear every change, also one by code, listen to
 * {@link Neo.selection.Model} and its `selectionChange` instead.
 * @event select
 * @param {Object}            data
 * @param {Neo.data.Record}   [data.record]    The row
 * @param {Neo.data.Record[]} [data.records]   Set instead of `record` when a cell was selected
 * @param {String[]}          [data.selection] The ids of the selected cells
 */

export default Neo.setupClass(View);
