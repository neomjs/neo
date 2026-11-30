import Base            from '../container/Base.mjs';
import ClassSystemUtil from '../util/ClassSystem.mjs';
import NeoArray        from '../util/Array.mjs';
import RowGeometry     from './RowGeometry.mjs';
import Row             from './Row.mjs';
import RowModel        from '../selection/grid/RowModel.mjs';
import ScrollPages     from './ScrollPages.mjs';
import StringUtil      from '../util/String.mjs';
import VNodeUtil       from '../util/VNode.mjs';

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
         * @member {String[]} baseCls=['neo-grid-view', 'neo-hide-scrollbar']
         * @protected
         */
        baseCls: ['neo-grid-view', 'neo-hide-scrollbar'],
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
         * True while fixed rows reach past {@link #maxScrollHeight} and scroll in pages, see {@link Neo.grid.ScrollPages}
         * @member {Boolean} paged_=false
         * @protected
         * @reactive
         */
        paged_: false,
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
         * True paints every second row with the even-row fill. The View owns it: a set reaches the start, center and
         * end bodies, and a body a later lock creates follows it. `grid.Container#view` configures it, and a 14.0
         * `body: {stripedRows}` seeds it.
         * @member {Boolean} stripedRows_=true
         * @reactive
         */
        stripedRows_: true
    }

    /**
     * The row geometry of this view while {@link #contentSizedRows} is on, else `null`. One instance per view
     * keeps its start, center and end bodies on the same row heights.
     * @member {Neo.grid.RowGeometry|null} rowGeometry=null
     */
    rowGeometry = null
    /**
     * The logical offset in px where the physical scroll range starts: 0 unless fixed rows scroll in pages, see
     * {@link Neo.grid.ScrollPages}. A row renders at its logical offset minus this one, and the main thread's scroll
     * offset plus this one is {@link #scrollTop}.
     * @member {Number} pageOffset=0
     */
    pageOffset = 0
    /**
     * Splits the scroll range into pages once fixed rows reach past {@link #maxScrollHeight}
     * @member {Neo.grid.ScrollPages|null} scrollPages=null
     */
    scrollPages = null

    /**
     * Content-sized rows: the padding and borders of a cell in px, per data field, as the last read found them. They
     * differ by column: a tree cell draws its helper lines without vertical padding.
     * @member {Map<String, Number>} #chromes
     */
    #chromes = new Map()
    /**
     * Content-sized rows: heights that arrived during a thumb drag, applied at its end
     * @member {Map|null} #heldHeights=null
     */
    #heldHeights = null
    /**
     * Content-sized rows: extra heights that arrived during a thumb drag, applied at its end
     * @member {Map|null} #heldExtraHeights=null
     */
    #heldExtraHeights = null
    /**
     * Estimate refinement and font reset held alongside a thumb drag's height batch.
     * @member {Boolean} #heldEstimate=false
     */
    #heldEstimate = false
    /**
     * @member {Boolean} #heldReset=false
     */
    #heldReset = false
    /**
     * Content-sized rows: the cell vdom nodes whose wrapped text was measured, with the width they had then. New
     * content renders a new node; a recycled node can change its width, which the stored one tells.
     * @member {WeakMap<Object, String>} #measuredCells
     */
    #measuredCells = new WeakMap()
    /**
     * Content-sized rows: the row keyboard navigation scrolled to, `{edge, index, landed, scrollTop}`. Once its
     * scroll lands, height changes keep the row at its edge instead of the row at the top edge, until another scroll,
     * or a load or filter gives its index another record.
     * @member {Object|null} #navigationTarget=null
     */
    #navigationTarget = null
    /**
     * Content-sized rows: the anchor corrections the main thread has not applied yet, `{distance, epoch}`, oldest
     * first. A scroll offset it reported before applying them lacks their distances, see {@link #reconcileScrollTop}.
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
     * The scheduled {@link #measureRowHeights} pass, while it is pending
     * @member {Promise|null} #rowMeasure=null
     */
    #rowMeasure = null
    /**
     * Content-sized rows: the distance in px height changes moved the anchor row since the last update. The next
     * update hands it to the main thread, which moves the scroll offset by it.
     * @member {Number} #scrollCorrection=0
     */
    #scrollCorrection = 0
    /**
     * Counts the anchor corrections. An acknowledgement that carries an older count describes the geometry before
     * the last correction, and the main thread ignores it.
     * @member {Number} #scrollEpoch=0
     */
    #scrollEpoch = 0
    /**
     * Content-sized rows: the measured text height in px of each wrapText column, per record id. A row takes the
     * tallest, so a column that scrolled out horizontally keeps its share, and a column that left the grid drops it.
     * @member {Map<Number|String, Object>} #textHeights
     */
    #textHeights = new Map()
    /**
     * Content-sized rows: the data fields of the wrapText columns, as the last measurement pass found them
     * @member {Set<String>|null} #wrapFields=null
     */
    #wrapFields = null
    /**
     * Generation of the measurement rules; invalidates replies as well as retained values.
     * @member {Number} #measureGeneration=0
     */
    #measureGeneration = 0
    /**
     * Fresh font measurements waiting to replace the retained geometry in one anchored mutation.
     * @member {Object|null} #fontRefresh=null
     */
    #fontRefresh = null
    /**
     * Hidden projection's bounded renderer rows, one per body, outside its visible row pool.
     * @member {Map} #measureRows
     */
    #measureRows = new Map()
    /**
     * Last actual width/renderer signature for all height-driving columns.
     * @member {Object[]} #measureLayout
     */
    #measureLayout = []
    /**
     * Record/field rules whose text height is already known, shared by mounted and hidden passes.
     * @member {Map} #measureKeys
     */
    #measureKeys = new Map()
    /**
     * Content revisions of individual records; one edit does not discard another record's valid reply.
     * @member {Map} #recordVersions
     */
    #recordVersions = new Map()
    /**
     * One pending hidden batch. Its slot is released on either terminal outcome.
     * @member {Promise|null} #aheadFlight=null
     */
    #aheadFlight = null
    /**
     * Bodies whose silent mutations were collected into the active View payload, cleared once {@link #afterVnodeSync} lands.
     * @member {Set<Neo.grid.Body>|null} #inFlightSilentBodies=null
     */
    #inFlightSilentBodies = null
    /**
     * Bodies whose {@link Neo.grid.Body#hasSilentVdomChanges} latch {@link #syncBodies} claimed for the next payload collection.
     * @member {Set<Neo.grid.Body>} #pendingSilentBodies
     */
    #pendingSilentBodies = new Set()

    /**
     * The active bodies in visual order (`bodyStart`, `body`, `bodyEnd`) — the render/event delegates
     * the single View-owned SelectionModel spans for cross-body selection state.
     * @returns {Neo.grid.Body[]}
     */
    get bodies() {
        let me        = this,
            container = me.gridContainer;

        return container ? [me.bodyStart, container.body, me.bodyEnd].filter(Boolean) : []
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
     * The Store is owned by the macro layer (gridContainer); the View-owned SelectionModel reads it
     * here rather than through an individual body.
     * @returns {Neo.data.Store|Neo.data.TreeStore|null}
     */
    get store() {
        return this.gridContainer?.store || null
    }

    /**
     * @summary Schedules a content-sized row measurement pass after this view, or a covering ancestor, renders into the DOM.
     *
     * Runs for both view-owned updates and structural ancestor updates (`updateDepth: -1`, e.g. `ariaWrapper`
     * after a yielded sort) whose full-tree payload absorbs this view and its bodies without emitting `View`
     * as a standalone root. Initial mount (`deltas === null`) is skipped, and so is a batch that wrote nothing.
     * @param {Object[]|null} deltas
     * @protected
     */
    afterVnodeSync(deltas) {
        super.afterVnodeSync(deltas);
        this.#inFlightSilentBodies = null;
        deltas?.length > 0 && this.rowGeometry && this.scheduleRowMeasure()
    }

    /**
     * Triggered after the contentSizedRows config got changed. Creates or retires the {@link #rowGeometry}.
     * The initial value is applied in {@link #onConstructed}, once the store and the bodies exist.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetContentSizedRows(value, oldValue) {
        this.isConstructed && this.updateRowGeometry()
    }

    /**
     * Triggered after the isLoading config got changed
     *
     * {@link Neo.grid.Body#createViewData} refuses to project while the view is loading, and a store
     * that commits inside that window fires its `load` into the refusal — so the rows keep showing
     * the pre-load projection after the mask clears, with nothing left to re-run them. Clearing the
     * flag is therefore a projection trigger and not only a mask removal, which is what any consumer
     * wrapping a bulk store mutation in `isLoading` depends on.
     *
     * Every body is asked, not just `body`: `bodyStart` and `bodyEnd` project the same store through
     * the same guard, so a locked-column grid would otherwise clear its mask over two stale flanks.
     * @param {Boolean|String} value
     * @param {Boolean|String} oldValue
     * @protected
     */
    afterSetIsLoading(value, oldValue) {
        let me = this;

        super.afterSetIsLoading(value, oldValue);

        if (oldValue !== undefined && !value) {
            // Deferred one tick, and not for tidiness: the mask removal this call just published is
            // still in flight, so a synchronous re-projection meets `createViewData`'s guard block
            // while the body still measures as masked. That block returns BEFORE the `isVdomUpdating`
            // branch that would re-register the work, so an early call is not merely early — it is
            // dropped, and nothing schedules another.
            //
            // `createViewData` clears the CONTAINER's flag on its way out, which arrives back here as
            // a no-op through the config's own equality gate, so this cannot re-enter.
            // The deferral is detached, so it owns its terminal outcome. `core.Base#destroy` rejects
            // every pending timeout with `Neo.isDestroyed`, and a view destroyed inside this one tick
            // is an expected end to a re-projection into somewhere that no longer exists — not a
            // failure to report. The `isDestroyed` guard below cannot cover it: that guard only runs
            // when the timeout RESOLVES, and destroy makes it reject. Anything else IS a live failure
            // and this chain has no caller to propagate to, so the console is the honest surface.
            me.timeout(0)
                .then(() => {
                    me.isDestroyed || me.items?.forEach(body => body.createViewData?.(false, true))
                })
                .catch(reason => {
                    reason !== Neo.isDestroyed &&
                        console.error('grid.View: deferred re-projection failed', {id: me.id, reason})
                })
        }
    }

    /**
     * Triggered after the isThumbDragging config got changed. The end of a drag applies the heights and extra
     * heights held during it.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetIsThumbDragging(value, oldValue) {
        let me       = this,
            extras   = me.#heldExtraHeights,
            heights  = me.#heldHeights,
            estimate = me.#heldEstimate;

        if (!value) {
            me.#heldHeights = null;
            me.#heldExtraHeights = null;
            me.#heldEstimate = false;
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

        if (oldValue !== undefined && me.mounted && me.gridContainer.body.getScrollExtent() > Math.min(value, oldValue)) {
            me.bodies.forEach(body => body.updateScrollHeight(true));
            scrollbar?.updateScrollHeight();
            me.syncBodies(me.scrollTop)
        }
    }

    /**
     * Triggered after the mounted config got changed. The first mount reads the browser's scroll extent cap.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);
        value && this.maxScrollHeight === Infinity && this.measureMaxScrollHeight()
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
     * Triggered after the scrollTop config got changed. The navigation's own scroll lands its target, and any other
     * scroll ends it. A correction's echo leaves the value unchanged.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetScrollTop(value, oldValue) {
        let me     = this,
            target = me.#navigationTarget;

        if (target && Math.abs(value - target.scrollTop) < 1) {
            target.landed = true
        } else {
            me.#navigationTarget = null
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
        // A model set after construction registers at once (component-level events only, safe
        // pre-vnode). The one created from the View's own configs waits for onConstructed(): its
        // keyboard keys need `keys` to be the finished KeyNavigation, and its row/record contract
        // (store, bodies, getRow…) needs the bodies in place.
        this.isConstructed && value?.register(this)
    }

    /**
     * Triggered after the stripedRows config got changed. The initial value is applied in {@link #onConstructed},
     * once the bodies exist.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetStripedRows(value, oldValue) {
        this.isConstructed && this.bodies.forEach(body => {body.stripedRows = value})
    }

    /**
     * Registers the model the View's own configs created, once every config — `keys` and the
     * bodies included — is in place, and starts following the store for the selection field.
     * Creates the {@link #scrollPages} and gives the bodies the View's {@link #stripedRows}.
     */
    onConstructed() {
        let me = this;

        super.onConstructed();
        me.scrollPages = Neo.create(ScrollPages);
        me.selectionModel?.register(me);
        me.bindStore(me.store, null);
        Neo.currentWorker.on('fontChange', me.onFontChange, me);
        me.bodies.forEach(body => {body.stripedRows = me.stripedRows});
        me.contentSizedRows && me.updateRowGeometry()
    }

    /**
     * Listens to the store for the one selection concern the View owns — a record's
     * {@link #selectedRecordField} — once per grid, however many bodies render the record, and for the loads and
     * filters that end a keyboard navigation's target. `grid.Container` calls it again when its store changes.
     * @param {Neo.data.Store|null} value
     * @param {Neo.data.Store|null} oldValue
     */
    bindStore(value, oldValue) {
        let me        = this,
            listeners = {filter: me.onStoreFilter, load: me.onStoreLoad, recordChange: me.onStoreRecordChange, scope: me};

        // on() and un() consume keys like `scope` from the passed object, so each call gets its own copy
        oldValue?.un({...listeners});
        value   ?.on({...listeners});

        if (me.rowGeometry) {
            me.rowGeometry.store = value;

            // Like the geometry's heights, the measured texts belong to the old store's records
            if (oldValue) {
                me.#measureGeneration++;
                me.#fontRefresh = null;
                me.#measuredCells = new WeakMap();
                me.#textHeights.clear();
                me.#measureKeys.clear();
                me.#recordVersions.clear();
                me.clearMeasureProjection();
                value && !me.isDestroyed && me.#changeRowHeights(() => {
                    me.rowGeometry.estimate = me.gridContainer.rowHeight;
                    return true
                }, true)
            }
        }

        // Heights held during a thumb drag are keyed by the records of the old store
        if (oldValue) {
            me.#heldHeights = null;
            me.#heldExtraHeights = null;
            me.#heldEstimate = false;
            me.#heldReset = false
        }

        // a store that already holds its records fires no load for them
        value?.count && me.onStoreLoad()
    }

    /**
     * Content-sized rows: the scroll offset at which a row meets an edge of the view. At the `top` edge its top meets
     * the view's top. At the `bottom` edge its bottom meets the view's bottom, unless the row is taller than the
     * view, which shows its top.
     * @param {Object} target
     * @param {String} target.edge `'top'` or `'bottom'`
     * @param {Number} target.index
     * @returns {Number}
     * @private
     */
    #alignedScrollTop({edge, index}) {
        let {rowGeometry} = this,
            top           = rowGeometry.offsetAt(index),
            bottom        = rowGeometry.offsetAt(index + 1) - this.gridContainer.body.availableHeight;

        return Math.max(0, edge === 'top' ? top : Math.min(top, bottom))
    }

    /**
     * Content-sized rows: changes row heights so the visible rows hold still. The row at the scroll offset is the
     * anchor: a change above it moves it, and the scroll offset moves along by the same distance, which the next
     * update hands to the main thread as `scrollCorrection`. A change below it moves nothing on screen. After keyboard
     * navigation, its row is the anchor instead and keeps its edge, see {@link #scrollRowIntoView}. A mounted view
     * then re-derives its layout.
     * @param {Function} change Changes the heights of the {@link #rowGeometry}, returns true if any changed
     * @param {Boolean} [force=false] Re-renders every row
     * @returns {Boolean} True if a height changed
     * @private
     */
    #changeRowHeights(change, force = false) {
        let me                       = this,
            {rowGeometry, scrollTop} = me,
            anchor                   = rowGeometry.indexAt(scrollTop),
            offset                   = rowGeometry.offsetAt(anchor),
            totalHeight              = rowGeometry.totalHeight,
            correction, target;

        if (!change()) {
            return false
        }

        target     = me.#navigationTarget;
        correction = target?.landed ? me.#alignedScrollTop(target) - scrollTop : rowGeometry.offsetAt(anchor) - offset;

        if (correction !== 0) {
            // The target follows its own correction, so the new offset does not end it
            target?.landed && (target.scrollTop = scrollTop + correction);
            me.#correctScrollTop(correction)
        }

        me.mounted && me.refreshRowGeometry(force, rowGeometry.totalHeight < totalHeight);
        return true
    }

    /**
     * Content-sized rows: moves the scroll offset by an anchor correction, which the next update hands to the main
     * thread. The scroll manager's offset moves along: it re-syncs the bodies once a scroll ends, and the offset
     * from before the correction would render the rows of a place the main thread has already left.
     * @param {Number} correction The distance in px
     * @private
     */
    #correctScrollTop(correction) {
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
     * Content-sized rows: true if the row's last landed update rendered the cell as its vdom describes it: the same
     * content, as HTML or as text, at the same width. Identical bytes render differently in the two modes. A pass can
     * recycle a row while the view's update waits for other rows', and no flag shows that wait: a read would measure
     * the text the row showed before.
     *
     * A component cell shows once the row rendered its component there, and the component's last landed update
     * rendered its root's classes and style, which shape the text's box, and its text: a pooled row re-binds its
     * component silently, and that update can land after the row's. The component's `needsVdomUpdate` does not tell:
     * the row's update can carry the component's vdom without clearing it.
     * @param {Neo.grid.Row} row
     * @param {Object} cell The cell's vdom
     * @returns {Boolean}
     * @private
     */
    #isShown(row, cell) {
        let text      = cell.cn[0],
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
                View.#showsText(VNodeUtil.getById(component.vnode, component.textVdom.id), component.textVdom)
        }

        return textVnode?.id === text.id && View.#showsText(textVnode, text)
    }

    /**
     * Content-sized rows: true if a text's vnode shows the content its vdom describes, as HTML or as text. Identical
     * bytes render differently in the two modes.
     * @param {Object|null} vnode
     * @param {Object} vdom
     * @returns {Boolean}
     * @private
     */
    static #showsText(vnode, vdom) {
        if (Object.hasOwn(vdom, 'html')) {
            return vnode?.innerHTML === vdom.html
        }

        // The string renderer keeps a text node's content escaped in its vnode
        return vnode?.textContent === (Neo.config.useDomApiRenderer ? vdom.text : StringUtil.escapeHtml(vdom.text))
    }

    /**
     * Retires the model the View owns and stops following the store; a body's destruction never
     * touches the model.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.bindStore(null, me.store);
        Neo.currentWorker.un('fontChange', me.onFontChange, me);
        me.clearMeasureProjection();
        me.selectionModel?.destroy?.();
        me.rowGeometry?.destroy();
        me.scrollPages?.destroy();
        super.destroy(...args)
    }

    /**
     * A local filter moves the rows like a load, without firing one: a keyboard navigation's target index names
     * another record, so it ends.
     */
    onStoreFilter() {
        this.#navigationTarget = null
    }

    /**
     * A loaded store's flagged records are the selected rows — adopted here, once, through the one
     * row-selecting model; a paint follows through the model's own row update, never a mutation in
     * a render. The rows moved, so a keyboard navigation's target index names another record: it ends.
     */
    onStoreLoad() {
        let me                         = this,
            {rowSelectionModel, store} = me,
            field                      = me.selectedRecordField;

        me.#navigationTarget = null;

        if (rowSelectionModel && store && field) {
            store.items.forEach(record => {
                record[field] && rowSelectionModel.selectRow(me.getRecordId(record))
            })
        }
    }

    /**
     * A record's selection flag changed: the one row-selecting model follows it, once.
     * @param {Object}   data
     * @param {Object[]} data.fields
     * @param {Object}   data.record
     */
    onStoreRecordChange({fields, record}) {
        let me                  = this,
            {rowSelectionModel} = me,
            field               = fields.find(item => item.name === me.selectedRecordField);

        if (me.rowGeometry && fields.length) {
            let id = me.getRecordId(record);
            me.#recordVersions.set(id, (me.#recordVersions.get(id) || 0) + 1);
            me.#measureKeys.delete(id);
            me.#textHeights.delete(id);
            me.scheduleRowMeasure()
        }

        if (field && rowSelectionModel) {
            rowSelectionModel[field.value ? 'selectRow' : 'deselectRow'](me.getRecordId(record))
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
        return this.gridContainer?.body?.getDataField(cellId)
    }

    /**
     * Resolves the logical cell id (`recordId__dataField`) for a record + field. Body-agnostic —
     * delegates to the center body.
     * @param {Object} record
     * @param {String} dataField
     * @returns {String}
     */
    getLogicalCellId(record, dataField) {
        return this.gridContainer?.body?.getLogicalCellId(record, dataField)
    }

    /**
     * Resolves the data record for a logical cell id. Body-agnostic — delegates to the center body.
     * @param {String} logicalId
     * @returns {Object|null}
     */
    getRecordFromLogicalId(logicalId) {
        return this.gridContainer?.body?.getRecordFromLogicalId(logicalId) ?? null
    }

    /**
     * Resolves the stable record id for a record. Body-agnostic — delegates to the center body.
     * @param {Object} record
     * @returns {Number|String}
     */
    getRecordId(record) {
        return this.gridContainer?.body?.getRecordId(record)
    }

    /**
     * @summary Restores {@link Neo.grid.Body#hasSilentVdomChanges} when a View flight fails before {@link #afterVnodeSync}.
     * @override
     */
    async executeVdomUpdate() {
        let me = this;

        await super.executeVdomUpdate();

        if (!me.isDestroyed && (me.#inFlightSilentBodies || (!me.isVdomUpdating && !me.needsVdomUpdate && me.#pendingSilentBodies.size > 0))) {
            let unlanded = me.#inFlightSilentBodies;

            me.#inFlightSilentBodies = null;

            if ((me.isVdomUpdating || me.needsVdomUpdate) && (me.updateDepth === -1 || me.denseUpdate)) {
                unlanded?.forEach(body => !body.isDestroyed && me.#pendingSilentBodies.add(body))
            } else {
                unlanded?.forEach(body => {
                    if (!body.isDestroyed) {
                        body.hasSilentVdomChanges = true
                    }
                });
                me.#pendingSilentBodies.forEach(body => {
                    if (!body.isDestroyed) {
                        body.hasSilentVdomChanges = true
                    }
                });
                me.#pendingSilentBodies.clear()
            }
        }
    }

    /**
     * @summary Transfers {@link #pendingSilentBodies} into {@link #inFlightSilentBodies} when collecting a dense or full payload.
     * @override
     * @param {Set<String>|null} mergedChildIds
     * @param {Number} [depth]
     * @param {Set<String>|null} [boundaryIds=null]
     * @returns {Object}
     */
    getVdomUpdatePayload(mergedChildIds, depth, boundaryIds=null) {
        let me = this;

        if (me.#pendingSilentBodies.size > 0 && ((depth ?? me.updateDepth) === -1 || me.denseUpdate)) {
            me.#inFlightSilentBodies = new Set(me.#pendingSilentBodies);
            me.#pendingSilentBodies.clear()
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
            meta = {scrollEpoch: me.#scrollEpoch, scrollTop: me.scrollTop - me.pageOffset};

        if (me.#scrollCorrection !== 0) {
            meta.scrollCorrection = me.#scrollCorrection;
            me.#scrollCorrection  = 0
        }

        return meta
    }

    /**
     * Content-sized rows: the height of a measured row, its tallest wrapText column plus the cell's padding and
     * borders, and never less than `rowHeight`
     * @param {Object} fields The row's text heights in px, by data field
     * @returns {Number}
     * @protected
     */
    measuredHeight(fields) {
        let chromes = this.#chromes;

        return Math.max(this.gridContainer.rowHeight, ...Object.entries(fields).map(([field, height]) => height + (chromes.get(field) || 0)))
    }

    /**
     * @summary Saves a measured field's content and width independently of a physical cell's pooled identity.
     * @param {Neo.data.Record} record
     * @param {String} field
     * @param {String} width
     * @protected
     */
    rememberMeasuredCell(record, field, width) {
        let id   = this.getRecordId(record),
            keys = this.#measureKeys.get(id) || new Map();

        keys.set(field, {value: record.get(field), width});
        this.#measureKeys.set(id, keys)
    }

    /**
     * @summary Re-measures this window's wrapped text while retaining the rendered geometry until its replacement
     * is ready. Supplied geometry without declared text height drivers does not depend on document fonts.
     * @param {Object} data
     * @param {String} data.windowId
     */
    onFontChange({windowId}) {
        let me = this;

        if (windowId === me.windowId && me.rowGeometry && me.gridContainer.columns.items.some(column => column.wrapText)) {
            me.#measureGeneration++;
            // Only declared text has a hidden batch to replace the geometry with. Without one, e.g. when a tree
            // column is the only one that wraps, the rows measure again where they show.
            me.#fontRefresh = me.getMeasureColumns().length > 0 ? {heights: new Map(), textHeights: new Map()} : null;
            me.#measureKeys.clear();
            me.#measuredCells = new WeakMap();
            me.#heldHeights = null;
            me.#heldEstimate = false;
            me.#heldReset = false;
            me.scheduleRowMeasure()
        }
    }

    /**
     * @summary Replaces fallback-font knowledge and the estimate only after a fresh hidden batch is ready.
     * During a thumb drag the old extent stays authoritative until release.
     * @protected
     */
    commitFontHeights() {
        let me = this, refresh = me.#fontRefresh;

        if (!refresh || me.isThumbDragging || !me.rowGeometry) return;
        me.#fontRefresh = null;
        me.#textHeights = refresh.textHeights;
        me.#changeRowHeights(() => {
            me.rowGeometry.clearHeights();
            me.rowGeometry.setHeights(refresh.heights);
            me.rowGeometry.estimate = Math.max(me.gridContainer.rowHeight, Math.round(me.rowGeometry.measuredMean || me.gridContainer.rowHeight));
            return true
        })
    }

    /**
     * @summary Height-driving text columns at their real region widths, including horizontally unmounted columns.
     * A component column's cells are measured once they show, see {@link #measureRowHeights}.
     * @returns {Object[]}
     * @protected
     */
    getMeasureColumns() {
        let columns = [];

        this.bodies.forEach(body => body.columnPositions?.items.forEach((position, index) => {
            let column = this.gridContainer.columns.get(position.dataField);

            column?.wrapText && !column.cellDepth && position.width > 0 && !column.hidden &&
                columns.push({body, column, index, width: `${position.width}px`})
        }));

        return columns
    }

    /**
     * @summary Measures a bounded hidden projection beside the visible row pool. Eight rows beyond each overscan edge
     * cover the nearby input window. Landed renders renew this range; there is no whole-store idle sweep.
     * Only text output enters this projection. Each region preserves its real body/row/cell ancestry and uses
     * Row's renderer normalization, but never embeds an editor or enters the physical row/cell pools.
     * @returns {Promise<void>}
     */
    measureAheadRows() {
        let me = this, generation = me.#measureGeneration;

        return me.#aheadFlight ??= me.runAheadMeasure().finally(() => {
            me.#aheadFlight = null;
            !me.isDestroyed && me.rowGeometry && generation !== me.#measureGeneration && me.scheduleRowMeasure()
        })
    }

    /**
     * @summary Executes a hidden batch after VDom settlement, dropping stale font/content/width/store responses.
     * @returns {Promise<void>}
     * @protected
     */
    async runAheadMeasure() {
        let me        = this,
            store     = me.store,
            columns   = me.getMeasureColumns(),
            signature = columns.map(({body, column, width}) =>
                [body.id, column.id, column.dataField, width, column.renderer, column.cellCls, me.theme]),
            targets = [], rows = new Map(), indexes = new Set(), heights = new Map(),
            fontRefresh = me.#fontRefresh,
            textHeights = fontRefresh?.textHeights || me.#textHeights,
            generation, rects, chrome;

        if (!me.rowGeometry || !me.mounted || !store?.count || !columns.length ||
            me.isVdomUpdating || me.bodies.some(body => body.isVdomUpdating)) return;

        me.#measureRows.forEach((row, body) => {
            if (body.isDestroyed || !me.bodies.includes(body)) {
                row.destroy();
                me.#measureRows.delete(body)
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
            me.#measureLayout = signature;
        }

        generation = me.#measureGeneration;
        let [start, end] = me.gridContainer.body.mountedRows;

        for (let index = Math.max(0, start - 8); index < Math.min(store.count, end + 8); index++) indexes.add(index);

        for (let index of indexes) {
            let record = store.getAt(index), id = me.getRecordId(record);

            for (let {body, column, index: columnIndex, width} of columns) {
                let key = me.#measureKeys.get(id)?.get(column.dataField);
                if (key?.width === width && key.value === record.get(column.dataField)) continue;

                let projector = me.#measureRows.get(body);
                if (!projector) {
                    projector = Neo.create(Row, {appName: me.appName, parentId: body.id, theme: body.theme, windowId: me.windowId});
                    me.#measureRows.set(body, projector)
                }
                projector.record = record;
                projector.rowIndex = index;

                // The region's last column drops its right border, as in Row#createVdom: 1px of text width
                let cellId = `${projector.id}__measure_${generation}_${index}_${columnIndex}`,
                    cell   = projector.applyRendererOutput({
                        cache: {gridBody: body, gridContainer: me.gridContainer, store, measureOnly: true},
                        cellId, column, columnIndex, isLastColumn: columnIndex === body.columnPositions.getCount() - 1,
                        record, rowIndex: index, silent: true
                    });
                if (!cell?.cn?.[0]?.cls?.includes('neo-grid-cell-text')) continue;

                cell.style = {...cell.style, width};
                let bodyRows = rows.get(body) || new Map(), row = bodyRows.get(index);
                if (!row) {
                    row = {id: `${projector.id}__measure_${generation}_${index}`, cls: body.getRowClass(record, index),
                        data : {measureIndex: index},
                        style: {height: `${me.gridContainer.rowHeight}px`}, cn: []};
                    bodyRows.set(index, row);
                    rows.set(body, bodyRows)
                }
                row.cn.push(cell);
                targets.push({body, cell, column, record, id, width, revision: me.#recordVersions.get(id) || 0})
            }
        }

        if (targets.length) {
            // A mounted card can have no layout box. Publishing a hidden batch there would let its
            // completion hook schedule another unmeasurable batch; its next layout resumes the work.
            const [box] = await Neo.main.DomAccess.getLayoutRect({id: [me.vdom.id], windowId: me.windowId});
            if (!box?.width || !box.height || generation !== me.#measureGeneration || store !== me.store) return;

            await Promise.all([...rows].map(([body, bodyRows]) => {
                body.rowMeasureVdom = {id: `${body.id}__row_measure`, cls: ['neo-grid-row-measure'],
                    'aria-hidden': 'true', style: {visibility: 'hidden', position: 'absolute', pointerEvents: 'none'},
                    cn           : [...bodyRows.values()]};
                body.createRowPool();
                body.updateDepth = 4;
                body.denseUpdate = true;
                return body.promiseUpdate()
            }));
            if (me.isDestroyed || generation !== me.#measureGeneration || store !== me.store) return;

            [rects, chrome] = await Promise.all([
                Neo.main.DomAccess.getLayoutRect({id: targets.map(({cell}) => cell.cn[0].id), windowId: me.windowId}),
                Neo.main.DomAccess.getComputedStyle({id: targets[0].cell.id,
                    style: ['border-bottom-width', 'border-top-width', 'padding-bottom', 'padding-top'], windowId: me.windowId})
            ]);
            if (me.isDestroyed || !me.rowGeometry || generation !== me.#measureGeneration || store !== me.store ||
                !Neo.isEqual(signature, me.getMeasureColumns().map(({body, column, width}) =>
                    [body.id, column.id, column.dataField, width, column.renderer, column.cellCls, me.theme]))) return;

            // The projection renders text cells only, which share their padding and borders
            chrome = Object.values(chrome).reduce((sum, value) => sum + (parseFloat(value) || 0), 0);
            targets.forEach(({column}) => me.#chromes.set(column.dataField, chrome));
            if (fontRefresh && rects.some(rect => !rect?.width)) return;
            if (fontRefresh && targets.some(({body, cell, id, revision}) => revision !== (me.#recordVersions.get(id) || 0) ||
                !body.rowMeasureVdom?.cn.some(row => row.cn.includes(cell)))) {
                me.scheduleRowMeasure();
                return
            }
            targets.forEach(({body, cell, column, record, id, width, revision}, index) => {
                let rect = rects[index];
                if (!rect?.width || revision !== (me.#recordVersions.get(id) || 0) ||
                    !body.rowMeasureVdom?.cn.some(row => row.cn.includes(cell))) return;
                let fields = textHeights.get(id) || {};
                fields[column.dataField] = rect.height;
                textHeights.set(id, fields);
                me.rememberMeasuredCell(record, column.dataField, width);
                heights.set(id, me.measuredHeight(fields))
            });
            if (fontRefresh) {
                heights.forEach((height, id) => fontRefresh.heights.set(id, height));
                heights.size && me.commitFontHeights()
            } else {
                heights.size && me.setRowHeights(heights, true)
            }
        }

    }

    /**
     * @summary Retires hidden presentation and its renderer contexts on source replacement, mode exit or destroy.
     */
    clearMeasureProjection() {
        this.#measureRows.forEach(row => row.destroy());
        this.#measureRows.clear();
        this.bodies.forEach(body => {body.rowMeasureVdom = null})
    }

    /**
     * Content-sized rows: measures the wrapped text of the mounted wrapText cells that are new since the last
     * pass, in one batched read for all bodies, and feeds the row heights to the {@link #rowGeometry}. A row
     * takes its tallest wrapText column plus the cell's padding and borders, and never less than `rowHeight`.
     * A hidden cell waits until it shows. When a wrapText column joins or leaves the grid, the measured rows take
     * their heights from the new set of columns.
     *
     * Only a cell the DOM shows as its vdom describes it is read, see {@link #isShown}. The read crosses to the main
     * thread while rows go on rendering. A cell whose row rendered it again before the reply (another record, new
     * content or a new width) is skipped: the node that was read is gone. So is a cell whose box has no width: it was
     * hidden when read.
     * @returns {Promise<void>}
     */
    async measureRowHeights() {
        let me              = this,
            {gridContainer} = me,
            measured        = me.#measuredCells,
            textHeights     = me.#textHeights,
            heights         = new Map(),
            targets         = [],
            generation      = me.#measureGeneration,
            chrome, rects, wrapFields;

        // A render in flight may land before or after the read: the next landed update measures its rows
        if (!me.rowGeometry || me.#fontRefresh || !me.mounted || me.isVdomUpdating || me.bodies.some(body => body.isVdomUpdating)) {
            return
        }

        wrapFields = new Set(gridContainer.columns.items.filter(column => column.wrapText).map(column => column.dataField));

        if (me.#wrapFields?.size !== wrapFields.size || [...wrapFields].some(field => !me.#wrapFields.has(field))) {
            me.#wrapFields?.forEach(field => !wrapFields.has(field) && textHeights.forEach(fields => delete fields[field]));
            me.#wrapFields = wrapFields;
            me.refreshMeasuredHeights()
        }

        wrapFields.size > 0 && me.bodies.forEach(body => body.items.forEach(row => {
            row.record && !row.isVdomUpdating && row.vdom.cn.forEach(cell => {
                let text = cell.cn?.[0],
                    // A component cell names the vdom of its wrapped text, as grid.column.component.Tree does
                    textId = text?.cls?.includes('neo-grid-cell-text') ? text.id : row.components?.[cell.data?.field]?.textVdom?.id;

                if (
                    wrapFields.has(cell.data?.field) && cell.style.display !== 'none' &&
                    textId && measured.get(cell) !== cell.style.width &&
                    me.#isShown(row, cell)
                ) {
                    targets.push({cell, record: row.record, row, textId, width: cell.style.width})
                }
            })
        }));

        if (targets.length < 1) {
            return
        }

        // One cell per field: the padding and borders differ by column
        let chromeCells = [...new Map(targets.map(({cell}) => [cell.data.field, cell])).values()];

        [rects, ...chrome] = await Promise.all([
            Neo.main.DomAccess.getLayoutRect({id: targets.map(target => target.textId), windowId: me.windowId}),
            ...chromeCells.map(cell => Neo.main.DomAccess.getComputedStyle({
                id      : cell.id,
                style   : ['border-bottom-width', 'border-top-width', 'padding-bottom', 'padding-top'],
                windowId: me.windowId
            }))
        ]);

        if (me.isDestroyed || !me.rowGeometry || generation !== me.#measureGeneration) {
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

            recordId = me.getRecordId(record);
            fields   = textHeights.get(recordId) || {};

            fields[cell.data.field] = rect.height;
            textHeights.set(recordId, fields);
            me.rememberMeasuredCell(record, cell.data.field, width);
            measured.set(cell, width);
            heights.set(recordId, me.measuredHeight(fields))
        });

        heights.size > 0 && me.setRowHeights(heights)
    }

    /**
     * Content-sized rows: derives the height of every measured row again from its stored text heights. The text
     * did not change, but its derivation did: the set of wrapText columns, or `rowHeight`.
     * @returns {Boolean} True if a height changed
     */
    refreshMeasuredHeights() {
        let me      = this,
            heights = new Map();

        me.#textHeights.forEach((fields, recordId) => heights.set(recordId, me.measuredHeight(fields)));

        return heights.size > 0 && me.setRowHeights(heights)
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
     * Re-derives everything that depends on row heights after the fixed height or {@link #rowGeometry} changed: each body's row
     * pool, both scroll extents, and the rows' positions. A row whose record and index did not change finds
     * its moved geometry itself ({@link Neo.grid.Row#hasStaleGeometry}) and keeps its cells.
     *
     * The rows move in this view's update, whose meta carries the scroll correction, not in a body update of their
     * own. The vertical scrollbar mirrors the scroll offset, and a smaller extent clamps it: it grows before that
     * update and shrinks after it. A busy view defers its update, so the scrollbar waits for it to land.
     * @param {Boolean} [force=false] Re-renders every row. Fixed-height changes and mode switches need it because
     * rows without a {@link #rowGeometry} only detect stale page offsets.
     * @param {Boolean} [shrinks=false] The extent shrinks
     */
    refreshRowGeometry(force = false, shrinks = false) {
        let me        = this,
            busy      = me.isVdomUpdating,
            scrollbar = me.gridContainer?.verticalScrollbar;

        me.bodies.forEach(body => {
            body.skipCreateViewData = true;
            body.updateAvailableRows();
            body.skipCreateViewData = false;
            body.updateScrollHeight(true)
        });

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
     * Content-sized rows: forgets every measured height and renders the bodies again, which measures the mounted
     * rows anew. A change to which columns wrap their text needs it. The row at the scroll offset holds still on
     * screen, as for {@link #setRowHeights}. The hidden projection retires with the heights it measured: a later
     * pass may find every nearby row measured where it shows, and must not leave the old generation's cells behind.
     */
    resetRowHeights() {
        let me            = this,
            {rowGeometry} = me;

        if (rowGeometry) {
            me.#measureGeneration++;
            me.#fontRefresh = null;
            me.#heldHeights = null;
            me.#heldEstimate = false;
            me.#measuredCells = new WeakMap();
            me.#textHeights.clear();
            me.#measureKeys.clear();
            me.#measureLayout = [];
            me.clearMeasureProjection();
            if (me.isThumbDragging) {
                me.#heldReset = true;
                me.scheduleRowMeasure();
                return
            }
            me.#changeRowHeights(() => {
                rowGeometry.clearHeights();
                rowGeometry.estimate = me.gridContainer.rowHeight;
                return true
            }, true)
        }
    }

    /**
     * Content-sized rows: runs {@link #measureRowHeights} after the current task, once for any number of landed
     * updates.
     * @protected
     */
    scheduleRowMeasure() {
        let me = this;

        me.#rowMeasure ??= me.timeout(0)
            .then(() => {
                me.#rowMeasure = null;
                return me.measureRowHeights().then(() => me.measureAheadRows())
            })
            .catch(reason => {
                me.#rowMeasure = null;

                reason !== Neo.isDestroyed && !Neo.currentWorker?.isDeparture?.(reason, me.windowId) &&
                    console.error('grid.View: measuring row heights failed', {reason, windowId: me.windowId})
            })
    }

    /**
     * Scrolls the grid by a number of rows. Delegates to the center body (the scroll authority).
     * @param {Number} index
     * @param {Number} step
     */
    scrollByRows(index, step) {
        return this.gridContainer?.body?.scrollByRows(index, step)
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
     * Content-sized rows: scrolls the row at `index` to an edge of the view, for keyboard navigation. The row stays at
     * that edge while the rows around it are measured, until another scroll, load or filter.
     * @param {Number} index
     * @param {String} edge `'top'` or `'bottom'`, see {@link #alignedScrollTop}
     */
    scrollRowIntoView(index, edge) {
        let me     = this,
            target = {edge, index};

        target.scrollTop = me.#alignedScrollTop(target);
        // Already there: no scroll arrives to land it
        target.landed    = Math.abs(target.scrollTop - me.scrollTop) < 1;

        me.#navigationTarget = target;

        Neo.main.DomAccess.scrollTo({id: me.id, value: target.scrollTop, windowId: me.windowId})
    }

    /**
     * @summary Applies extra row heights in content-sized mode: room below a row's cells for something that is not
     * a cell. Each one adds to its row's measured or estimated height, but never to the measured mean that refines the
     * estimate of unseen rows. Like {@link #setRowHeights}, the row at the scroll offset holds still on screen,
     * and during a thumb drag the extra heights wait for the drag's end. A wrap or font change keeps them; a new
     * store clears them.
     * @param {Map<Number|String, Number|null>} heights Extra heights in px, keyed by record id. `0` or `null`
     * removes the extra height of a record.
     * @returns {Boolean} True if at least one extra height changed now. Always false without content-sized rows.
     */
    setRowExtraHeights(heights) {
        let me = this, {rowGeometry} = me;

        if (!rowGeometry) return false;

        if (me.isThumbDragging) {
            me.#heldExtraHeights ??= new Map();
            heights.forEach((extra, recordId) => me.#heldExtraHeights.set(recordId, extra));
            return false
        }

        return me.#changeRowHeights(() => rowGeometry.setExtraHeights(heights))
    }

    /**
     * Applies known row heights in content-sized mode. A mounted view re-derives its layout if any height
     * changed; an unmounted one renders them on its first layout. The row at the scroll offset holds still on
     * screen: a change above it moves the scroll offset along. During a thumb drag the heights wait for the drag's
     * end, so the extent under the thumb holds still.
     * @param {Map<Number|String, Number>} heights Heights in px, keyed by record id
     * @param {Boolean} [estimateFromMeasurements=false] Refines unseen rows from the measured mean in this
     * same mutation using a whole-pixel estimate. Known heights and the grid's minimum rowHeight stay unchanged.
     * @returns {Boolean} True if at least one height changed now
     */
    setRowHeights(heights, estimateFromMeasurements = false) {
        let me = this, {rowGeometry} = me;

        if (!rowGeometry) return false;

        if (me.isThumbDragging) {
            me.#heldHeights ??= new Map();
            me.#heldEstimate ||= estimateFromMeasurements;
            heights.forEach((height, recordId) => me.#heldHeights.set(recordId, height));
            return false
        }

        return me.#changeRowHeights(() => {
            let changed  = rowGeometry.setHeights(heights),
                estimate = rowGeometry.measuredMean === null ? null :
                    Math.max(me.gridContainer.rowHeight, Math.round(rowGeometry.measuredMean));
            if (estimateFromMeasurements && rowGeometry.measuredMean !== null &&
                rowGeometry.estimate !== estimate) {
                rowGeometry.estimate = estimate;
                changed = true
            }
            return changed
        })
    }

    /**
     * @summary Pushes synchronized scrolling coordinates into all active bodies and flushes only when VDOM mutated.
     *
     * Owned here because grid.View is the body orchestrator; the horizontal scroll position is read from the
     * gridContainer macro layer, which retains the ScrollManager.
     *
     * Preserves the row/cell pooling invariant: each body recomputes view data for a fixed node pool
     * via the silent `createViewData(true)` path — never inserting, removing, or moving DOM nodes
     * while scrolling. Starts a VDOM flight when forced, when a scroll correction is queued, or when the rule
     * geometry or a body's {@link Neo.grid.Body#hasSilentVdomChanges} changed during the pass.
     * In content-sized mode the start row and the last visible row come from the {@link #rowGeometry} instead of
     * dividing by `rowHeight`. Fixed rows past {@link #maxScrollHeight} pick their page first, see {@link #pageScroll}.
     * @param {Number} scrollTop The logical offset
     * @param {Boolean} [force=false] Re-projects every row, also one whose record and index did not change
     */
    syncBodies(scrollTop, force = false) {
        let me      = this,
            logical = me.#pageScroll(scrollTop);

        // A jump or a thumb drag moved the logical offset. The scroll manager re-syncs the bodies once a scroll ends,
        // and its offset from before would land on the old page's place in the new page.
        if (logical !== scrollTop && me.gridContainer.scrollManager) {
            me.gridContainer.scrollManager.scrollTop = logical
        }

        scrollTop = logical;

        let container                         = me.gridContainer,
            {body, scrollManager}             = container,
            {bodyEnd, bodyStart, rowGeometry} = me,
            {bufferRowRange, rowHeight}       = body,
            newStartIndex                     = rowGeometry ? rowGeometry.indexAt(scrollTop) : Math.floor(scrollTop / rowHeight),
            bodies                            = [bodyStart, body, bodyEnd].filter(Boolean);

        let updateBody = _body => {
            let isCenter = _body === body;
            _body.skipCreateViewData = true;

            // Silent so any pending `vdom.cls` mutation on `_body` (from `ScrollManager` toggling `isScrolling`)
            // is not flushed as a colliding depth-1 child flight before `me.update()` below.
            _body.setSilent({
                scrollLeft: isCenter ? scrollManager.scrollLeft : 0, // Horizontal sync applies from scrollManager state ONLY for center
                scrollTop : scrollTop
            });

            // Content-sized rows: a row-count threshold cannot tell whether rows of other heights still cover the
            // viewport, so every new start row re-renders
            if (rowGeometry ? _body.startIndex !== newStartIndex : Math.abs(_body.startIndex - newStartIndex) >= bufferRowRange) {
                _body.startIndex = newStartIndex
            } else {
                _body.visibleRows[0] = newStartIndex;
                _body.visibleRows[1] = rowGeometry ?
                    Math.min(rowGeometry.count, rowGeometry.indexAt(scrollTop + _body.availableHeight)) :
                    newStartIndex + _body.availableRows
            }

            _body.skipCreateViewData = false;
            _body.createViewData(true, force) // silent = true
        };

        updateBody(body);
        bodyStart && updateBody(bodyStart);
        bodyEnd   && updateBody(bodyEnd);

        me.scrollTop = scrollTop;

        if (me.#inFlightSilentBodies && !me.isVdomUpdating && !me.isParentUpdating(me.parentId)) {
            me.#inFlightSilentBodies.forEach(item => {
                if (!item.isDestroyed) {
                    item.hasSilentVdomChanges = true
                }
            });
            me.#inFlightSilentBodies = null
        }

        const rulesChanged = me.updateEmptyRowRules();

        if (!force && !rulesChanged && me.#scrollCorrection === 0 && !bodies.some(item => item.hasSilentVdomChanges)) {
            return
        }

        for (const item of bodies) {
            if (item.hasSilentVdomChanges) {
                item.hasSilentVdomChanges = false;
                me.#pendingSilentBodies.add(item)
            }
        }

        // The scroll repaints a row's subtree as one silent transaction, so the depth has to reach the
        // cell CONTENTS, not the cell. `updateDepth` is 1-based and `TreeBuilder` decrements it only when
        // it crosses a component boundary, so View → Body → Row costs 3 and everything past the boundary
        // is emitted as `{componentId, neoIgnore: true}` — a reference the worker leaves untouched.
        //
        // At 3 that boundary lands on the cell components themselves: rows repaint while every
        // `grid.column.Component` cell keeps what it first rendered. The reach past it is not a constant,
        // because a cell may be a container whose children hold the record-derived content — so the
        // columns report what their cells actually are and the depth is derived from that. A literal
        // would be a snapshot of today's cell modules, and would leave a nested cell stale.
        //
        // -1 is NOT the shortcut it appears to be: `hasUpdateCollision` treats it as colliding with every
        // distance, which pulls unrelated pending child updates into the scroll cycle and destabilises
        // the TreeGrid. The bound has to stay finite.
        me.updateDepth = ROW_DISTANCE + me.maxCellDepth;

        // The rows changed silently, so a body update merging into this cycle must not make it sparse
        me.denseUpdate = true;
        me.update()
    }

    /**
     * @summary Stages the empty-area paint's origin and physical scroll bound for the caller's update.
     * A page offset moves the rows and the rule origin together. Content-sized rows use their measured end
     * and the configured minimum row height as the cadence. Themes opt in with `--neo-grid-empty-row-border-color`.
     * @returns {Boolean} Whether the paint geometry changed.
     * @protected
     */
    updateEmptyRowRules() {
        let {body} = this.gridContainer;

        if (!(body?.rowHeight > 0)) return false;

        let root  = this.getVdomRoot(),
            style = root.style ?? {},
            rules = {
                '--neo-grid-empty-row-start' : `${Math.max(0, body.getContentHeight() - this.pageOffset)}px`,
                '--neo-grid-empty-row-extent': `${Math.min(body.getScrollExtent(), this.maxScrollHeight)}px`,
                '--neo-grid-empty-row-height': `${Math.max(1, body.rowHeight)}px`
            };

        if (Object.keys(rules).some(key => style[key] !== rules[key])) {
            root.style = {...style, ...rules};
            return true
        }

        return false
    }

    /**
     * Feeds the {@link #scrollPages} the current scroll extent, cap and viewport, and updates {@link #paged}. The
     * center body calls it whenever it sizes its scroller, so a store that grows past the cap pages before its first
     * scroll. Content-sized rows never page: each measurement moves their total height, and with it every page offset.
     * Past the cap they log an error once, and their extent stops at the cap.
     * @returns {Neo.grid.ScrollPages}
     * @protected
     */
    updateScrollPages() {
        let me            = this,
            {body}        = me.gridContainer,
            {rowGeometry} = me,
            pages         = me.scrollPages;

        pages.set({extent: body.getScrollExtent(), maxExtent: me.maxScrollHeight, viewHeight: body.availableHeight});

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
     * @summary Creates, retains, or destroys the locked-start and locked-end bodies to match the grid's locked
     * columns and synchronizes this View's items in visual order (`bodyStart`, `body`, `bodyEnd`).
     *
     * Counterpart to {@link Neo.grid.header.Wrapper#updateHeaders}: each locked body is cloned from the center
     * `body` (`Neo.cloneNeoInstance`) so it inherits the center body's class, plugins, and construction configs
     * while taking its own id, `flex: 'none'`, `reference: null`, and this View as its `parentId`. When a locked
     * region empties, its body is destroyed, its VNode reference is unlinked from this View's vnode, and its
     * horizontal-scrollbar scrollport inset (`startWidth` / `endWidth`) is reset.
     */
    updateBodies() {
        let me                                                                                                                  = this,
            {gridContainer, stripedRows}                                                                                        = me,
            {body, horizontalScrollbar, lockedEndColumns, lockedStartColumns, rowHeight, store, theme, useInternalId, windowId} = gridContainer,
            // A locked body is the center body's class with its configs, placed in this view
            lockedBody      = () => Neo.cloneNeoInstance(body, {
                flex     : 'none',
                gridContainer,
                parentId : me.id,
                reference: null,
                rowHeight,
                store,
                stripedRows,
                theme,
                useInternalId,
                windowId
            }),
            retiredBodies   = {},
            cls             = 'neo-hide-scrollbar';

        // --- Start body (Left) ---
        if (lockedStartColumns.length > 0) {
            if (!me.bodyStart) {
                me.bodyStart = lockedBody()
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
                me.bodyEnd = lockedBody()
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

        me.items = me.bodies;
        me.createItems();

        if (me.bodyStart) {
            let startCls = [...(me.bodyStart.wrapperCls || [])];
            if (!startCls.includes(cls)) {
                startCls.push(cls);
                me.bodyStart.wrapperCls = startCls
            }
        }

        if (body) {
            let bodyCls = [...(body.wrapperCls || [])],
                hasCls  = bodyCls.includes(cls);

            if (me.bodyEnd && !hasCls) {
                bodyCls.push(cls);
                body.wrapperCls = bodyCls
            } else if (!me.bodyEnd && hasCls) {
                NeoArray.remove(bodyCls, cls);
                body.wrapperCls = bodyCls
            }
        }
    }

    /**
     * Creates the {@link #rowGeometry} when {@link #contentSizedRows} is on, or retires it when it is off, and
     * hands it to the vertical scrollbar, the one extent consumer outside the bodies. Each body fires
     * `rowGeometryChange` before a switch after the first layout re-renders every row through
     * {@link #refreshRowGeometry}, so a body plugin adapts first. The row at the scroll offset keeps its place: one
     * mode measures its offset and the other counts it, so the switch scrolls by the difference, as a moved anchor
     * row does in {@link #changeRowHeights}.
     * @protected
     */
    updateRowGeometry() {
        let me                       = this,
            {gridContainer}          = me,
            {rowHeight}              = gridContainer,
            scrollbar                = gridContainer.verticalScrollbar,
            {rowGeometry, scrollTop} = me,
            anchor                   = rowGeometry ? rowGeometry.indexAt(scrollTop) : Math.floor(scrollTop / rowHeight),
            offsetOf                 = geometry => geometry ? geometry.offsetAt(anchor) : anchor * rowHeight,
            heightOf                 = geometry => geometry ? geometry.offsetAt(anchor + 1) - geometry.offsetAt(anchor) : rowHeight,
            // How far into the anchor row the view starts, as a share of its height
            inside                   = (scrollTop - offsetOf(rowGeometry)) / (heightOf(rowGeometry) || 1);

        if (me.contentSizedRows && !me.rowGeometry) {
            // A new geometry knows no heights: every mounted row is measured again
            me.#measuredCells = new WeakMap();
            me.#textHeights.clear();
            me.#measureKeys.clear();
            me.#recordVersions.clear();
            me.#measureLayout = [];

            me.rowGeometry = Neo.create({
                module     : RowGeometry,
                estimate   : gridContainer.rowHeight,
                getRecordId: record => me.getRecordId(record),
                store      : me.store
            })
        } else if (!me.contentSizedRows && me.rowGeometry) {
            me.#measureGeneration++;
            me.#fontRefresh = null;
            me.clearMeasureProjection();
            me.rowGeometry.destroy();
            me.rowGeometry = null
        }

        if (scrollbar) {
            scrollbar.rowGeometry = me.rowGeometry
        }

        me.bodies.forEach(body => body.fire('rowGeometryChange', {rowGeometry: me.rowGeometry}));

        if (me.mounted) {
            let next       = me.rowGeometry,
                correction = Math.round(offsetOf(next) + inside * heightOf(next)) - scrollTop;

            correction !== 0 && me.#correctScrollTop(correction);

            me.refreshRowGeometry(true)
        }
    }
}

export default Neo.setupClass(View);
