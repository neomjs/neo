import Base            from '../container/Base.mjs';
import ClassSystemUtil from '../util/ClassSystem.mjs';
import GridBody        from './Body.mjs';
import NeoArray        from '../util/Array.mjs';
import RowModel        from '../selection/grid/RowModel.mjs';
import ScrollPages     from './ScrollPages.mjs';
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
     * Splits the scroll range into pages once fixed rows reach past {@link #maxScrollHeight}
     * @member {Neo.grid.ScrollPages|null} scrollPages=null
     */
    scrollPages = null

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
     * Bodies whose silent mutations were collected into the active View payload, cleared once {@link #afterVnodeSync} lands.
     * @member {Set<Neo.grid.Body>|null} #inFlightSilentBodies=null
     */
    #inFlightSilentBodies = null
    /**
     * The scroll corrections the main thread has not applied yet, `{distance, epoch}`, oldest first. A scroll offset
     * it reported before applying them lacks their distances, see {@link #reconcileScrollTop}.
     * @member {Object[]} #pendingCorrections=[]
     */
    #pendingCorrections = []
    /**
     * Bodies whose {@link Neo.grid.Body#hasSilentVdomChanges} latch {@link #syncBodies} claimed for the next payload collection.
     * @member {Set<Neo.grid.Body>} #pendingSilentBodies
     */
    #pendingSilentBodies = new Set()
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
     * The distance in px scroll corrections moved the scroll origin since the last update. The next update hands it
     * to the main thread, which moves the scroll offset by it.
     * @member {Number} #scrollCorrection=0
     */
    #scrollCorrection = 0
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
        deltas?.length > 0 && this.rowGeometry && this.fire('rowMeasureRequest')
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

        if (oldValue !== undefined && me.mounted && me.body?.getScrollExtent() > Math.min(value, oldValue)) {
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
     * Registers the model the View's own configs created, once `keys` and configs are in place,
     * starts following the store for the selection field, and creates {@link #scrollPages}.
     */
    onConstructed() {
        let me = this;

        super.onConstructed();
        me.scrollPages = Neo.create(ScrollPages);
        me.selectionModel?.register(me);
        me.bindStore(me.store, null);
        me.contentSizedRows && me.syncContentSizedRowsPlugin(true)
    }

    /**
     * Listens to the store for the one selection concern the View owns — a record's
     * {@link #selectedRecordField} — once per grid, however many bodies render the record, and forwards store
     * lifecycle events to any attached View plugin (such as {@link Neo.grid.plugin.ContentSizedRows}).
     * `grid.Container` calls it again when its store changes.
     * @param {Neo.data.Store|null} value
     * @param {Neo.data.Store|null} oldValue
     */
    bindStore(value, oldValue) {
        let me        = this,
            listeners = {filter: me.onStoreFilter, load: me.onStoreLoad, recordChange: me.onStoreRecordChange, scope: me};

        // on() and un() consume keys like `scope` from the passed object, so each call gets its own copy
        oldValue?.un({...listeners});
        value   ?.on({...listeners});

        me.fire('storeChange', {oldValue, value});

        // a store that already holds its records fires no load for them
        value?.count && me.onStoreLoad()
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
     * A local filter moves the rows like a load, without firing one: notifies active content-sized plugins so
     * keyboard navigation anchors clear.
     */
    onStoreFilter() {
        this.rowGeometry && this.fire('storeFilter')
    }

    /**
     * A loaded store's flagged records are the selected rows — adopted here, once, through the one
     * row-selecting model; a paint follows through the model's own row update, never a mutation in
     * a render.
     */
    onStoreLoad() {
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
     * A record's selection flag changed: the one row-selecting model follows it, once.
     * @param {Object}   data
     * @param {Object[]} data.fields
     * @param {Object}   data.record
     */
    onStoreRecordChange({fields, record}) {
        let me                  = this,
            {rowSelectionModel} = me,
            field               = fields.find(item => item.name === me.selectedRecordField);

        me.rowGeometry && fields.length && me.fire('storeRecordChange', {fields, record});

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
        return this.body?.availableHeight || 0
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
        return this.body?.mountedRows || [0, 0]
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
     * @summary Forgets every measured row height and re-renders; delegates through {@link #callContentSizedRows}.
     */
    resetRowHeights() {
        this.callContentSizedRows('resetRowHeights', [])
    }

    /**
     * Scrolls the grid by a number of rows. Delegates to the center body (the scroll authority).
     * @param {Number} index
     * @param {Number} step
     */
    scrollByRows(index, step) {
        return this.body?.scrollByRows(index, step)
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
     * @summary Installs or clears the active {@link #rowGeometry}, syncing the vertical scrollbar, scroll addon, and bodies.
     * Narrow protected geometry seam consumed by {@link Neo.grid.plugin.ContentSizedRows}. Each body fires
     * `rowGeometryChange` before re-rendering so body plugins (such as `AnimateRows`) adapt first.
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

        me.bodies.forEach(body => body.fire('rowGeometryChange', {rowGeometry}))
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

        let {scrollManager}                         = me.gridContainer,
            {body, bodyEnd, bodyStart, rowGeometry} = me,
            {bufferRowRange, rowHeight}             = body,
            newStartIndex                           = rowGeometry ? rowGeometry.indexAt(scrollTop) : Math.floor(scrollTop / rowHeight),
            bodies                                  = me.bodies;

        let updateBody = _body => {
            let isCenter = _body.region === 'center';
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
        let {body} = this;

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
     * @param {Neo.grid.Body|null} [body=this.body]
     * @returns {Neo.grid.ScrollPages}
     * @protected
     */
    updateScrollPages(body=this.body) {
        let me            = this,
            {rowGeometry} = me,
            pages         = me.scrollPages;

        if (!body) {
            return pages
        }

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
     * @summary Creates one body instance for a region (`'start'`, `'center'`, or `'end'`) from the grid's `body` config.
     *
     * An `id` or `reference` in the grid's `body` config names the center body only; locked bodies receive
     * fresh ids and no reference.
     * @param {'start'|'center'|'end'} region
     * @returns {Neo.grid.Body}
     * @protected
     */
    createBody(region) {
        let me              = this,
            {gridContainer} = me,
            rawConfig       = gridContainer.getBodyConfig(),
            bodyConfig      = rawConfig ? Neo.clone(rawConfig, true, true) : {};

        if (region !== 'center') {
            delete bodyConfig.id;
            bodyConfig.reference = null
        }

        return ClassSystemUtil.beforeSetInstance({
            ...bodyConfig,
            appName      : gridContainer.appName,
            flex         : region === 'center' ? 1 : 'none',
            gridContainer,
            parentId     : me.id,
            region,
            rowHeight    : gridContainer.rowHeight,
            store        : gridContainer.store,
            stripedRows  : me.stripedRows,
            theme        : gridContainer.theme,
            useInternalId: gridContainer.useInternalId,
            windowId     : gridContainer.windowId
        }, GridBody)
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

        me.items = me.bodies;
        me.createItems();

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

        if (prevStart !== me.bodyStart || prevBody !== me.body || prevEnd !== me.bodyEnd) {
            gridContainer.fire('bodiesChange', {bodies: me.bodies, body: me.body, bodyEnd: me.bodyEnd, bodyStart: me.bodyStart})
        }
    }
}

export default Neo.setupClass(View);
