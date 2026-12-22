import BaseToolbar from '../../toolbar/Base.mjs';
import VDomUpdate  from '../../manager/VDomUpdate.mjs';

/**
 * @summary Column header toolbar for `Neo.grid.Container` managing sort, filter, drag-reorder, and body column geometry.
 *
 * `.neo-grid-header-toolbar` lays out a zero-padding row whose visible band is painted by its
 * `Neo.grid.header.Button` items (`--neo-grid-header-button-background-color`) rather than `--neo-toolbar-background-color`.
 *
 * @class Neo.grid.header.Toolbar
 * @extends Neo.toolbar.Base
 */
class Toolbar extends BaseToolbar {
    static config = {
        /**
         * @member {String} className='Neo.grid.header.Toolbar'
         * @protected
         */
        className: 'Neo.grid.header.Toolbar',
        /**
         * @member {String} ntype='grid-header-toolbar'
         * @protected
         */
        ntype: 'grid-header-toolbar',
        /**
         * @member {String[]} baseCls=['neo-grid-header-toolbar','neo-toolbar']
         */
        baseCls: ['neo-grid-header-toolbar', 'neo-toolbar'],
        /**
         * @member {Boolean} dragResortable=true
         * @reactive
         */
        dragResortable: true,
        /**
         * @member {Neo.grid.Container|null} gridContainer=null
         * @protected
         */
        gridContainer: null,
        /**
         * @member {Object} itemDefaults={ntype:'grid-header-button'}
         * @reactive
         */
        itemDefaults: {
            ntype: 'grid-header-button'
        },
        /**
         * The section of the multi-body layout this toolbar belongs to.
         * Valid values: 'start', 'end', or null (center).
         * @member {String|null} layoutLock=null
         * @protected
         */
        layoutLock: null,
        /**
         * @member {String} role='row'
         * @reactive
         */
        role: 'row',
        /**
         * Worker-side mirror of the grid's horizontal scroll position (absolute, in center-content
         * pixels). Fed by `grid.ScrollManager#onContainerScroll` on every horizontal scroll, and
         * optimistically by {@link #scrollToIndex} during drag overdrag. {@link #afterSetScrollLeft}
         * forwards it into the column-drag SortZone's scroll-correction term. The DOM-side header
         * scroll itself is synced main-thread by `Neo.main.addon.GridHorizontalScrollSync`.
         * @member {Number} scrollLeft_=0
         * @reactive
         */
        scrollLeft_: 0,
        /**
         * @member {Boolean} showHeaderFilters_=false
         * @reactive
         */
        showHeaderFilters_: false,
        /**
         * Convenience shortcut to pass sortable to all toolbar items.
         * If set to true, header clicks will sort the matching column (ASC, DESC, null)
         * @member {Boolean} sortable_=true
         * @reactive
         */
        sortable_: true,
        /**
         * Convenience shortcut to pass useTriStateSorting to all toolbar items.
         * True enables restoring the initial sort state (ASC, DESC, null)
         * @member {Boolean} useTriStateSorting_=false
         * @reactive
         */
        useTriStateSorting_: false,
        /**
         * @member {Object} _vdom
         */
        _vdom:
            {'aria-rowindex': 1, cn: [{cn: []}]}
    }

    /**
     * The latest update {@link #measureAfterUpdate} waits for.
     * @member {Promise|null} #measureAfter=null
     */
    #measureAfter = null
    /**
     * Deferred retirement callback armed while an emptied locked-region toolbar finishes its in-flight VDOM batch.
     * @member {Function|null} #retireCallback=null
     */
    #retireCallback = null
    /**
     * Preserves a pending forced repaint when a later non-forced {@link #passSizeToBody} call
     * supersedes an in-flight measurement on identical column widths.
     * @member {Boolean} passSizeToBodyForceRefresh=false
     * @protected
     */
    passSizeToBodyForceRefresh = false
    /**
     * Monotonic generation counter for {@link #passSizeToBody} so newer measurements supersede pending retries.
     * @member {Number} passSizeToBodyGeneration=0
     * @protected
     */
    passSizeToBodyGeneration = 0
    /**
     * The latest scroll value commanded by {@link #scrollToIndex} and not yet confirmed by its
     * pipeline echo. While set (and a drag is active), {@link #beforeSetScrollLeft} rejects any
     * non-matching incoming write as a stale out-of-order echo. Null when no command is in
     * flight; self-clears on the first write outside an active drag.
     * @member {Number|null} pendingScrollTarget=null
     * @protected
     */
    pendingScrollTarget = null

    /**
     * @summary The count of columns in the header regions before this toolbar's. A button's toolbar index plus this
     * offset is its grid-wide `aria-colindex` (see {@link Neo.grid.Container#getAriaColumnOffset}).
     * @returns {Number}
     */
    get ariaColumnOffset() {
        let {gridContainer, layoutLock} = this;

        return gridContainer?.getAriaColumnOffset(layoutLock === 'start' ? 'start' : layoutLock === 'end' ? 'end' : 'center') || 0
    }

    /**
     * @summary The grid body this toolbar drives — the single source of truth for header→body routing.
     *
     * In the multi-body architecture a grid owns up to three toolbar/body pairs, matched by
     * {@link #layoutLock}: 'start' → `bodyStart`, 'end' → `bodyEnd`, null (center) → `body`.
     *
     * Consumers MUST resolve the body through this getter, never by walking the component tree:
     * `grid.header.Wrapper` sits between a toolbar and the `grid.Container` (it owns the header
     * region's lifecycle), so a `parent.parent.body` walk silently yields `undefined` — no throw,
     * just a body update that stops happening.
     * @returns {Neo.grid.Body|null}
     */
    get body() {
        let {gridContainer, layoutLock} = this;

        if (!gridContainer) {
            return null
        }

        if (layoutLock === 'start') {
            return gridContainer.bodyStart
        }

        if (layoutLock === 'end') {
            return gridContainer.bodyEnd
        }

        return gridContainer.body
    }

    /**
     * Triggered after the mounted config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);
        value && this.passSizeToBody()
    }

    /**
     * Triggered after the scrollLeft config got changed.
     * Forwards the absolute scroll position into the column-drag SortZone's correction term.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetScrollLeft(value, oldValue) {
        let {sortZone} = this;

        if (oldValue !== undefined && sortZone) {
            sortZone.scrollLeft = value;

            // A drag in flight (itemRects = the mid-drag marker) traces the term and keeps its proxy over its group
            if (sortZone.itemRects) {
                sortZone.traceEvent({t: 'scrollSync', sl: value});
                sortZone.clampProxyToGroup()
            }
        }
    }

    /**
     * Triggered after the showHeaderFilters config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowHeaderFilters(value, oldValue) {
        if (oldValue !== undefined) {
            let me = this;

            me.items.forEach(item => {
                item.setSilent({
                    showHeaderFilter: value
                })
            });

            me.updateDepth = -1; // filters can be deeply nested
            me.update()
        }
    }

    /**
     * @summary Propagates `sortable` silently to every header button and ships the full direct-child subtree densely
     * (`denseUpdate = true`) so a single header's merged update cannot skip sibling `neo-sort-hidden` updates.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetSortable(value, oldValue) {
        if (oldValue !== undefined) {
            let me = this;

            me.items.forEach(item => {
                item.setSilent({
                    sortable: value
                })
            });

            me.updateDepth = 2;
            me.denseUpdate = true;
            me.update()
        }
    }

    /**
     * Triggered after the useTriStateSorting config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetUseTriStateSorting(value, oldValue) {
        if (oldValue !== undefined) {
            let me = this;

            me.items.forEach(item => {
                item.setSilent({
                    useTriStateSorting: value
                })
            });

            me.updateDepth = 2;
            me.update()
        }
    }

    /**
     * Command/echo reconciliation for the drag overdrag loop. While a drag is active and a
     * commanded scroll is in flight ({@link #scrollToIndex} records it), incoming config writes
     * are echoes from the scroll pipeline — and echoes can arrive out of order under burst
     * scrolling (one command per walk beat). A stale echo regressing the term re-arms the
     * loop's nearest-math and force-switches the dragged column: a feedback runaway. The gate
     * accepts only the echo matching the latest command; anything else mid-drag is stale and
     * rejected. Outside an active drag the gate is off (and self-clears), so user scrolling is
     * never filtered.
     * @param {Number} value
     * @param {Number} oldValue
     * @returns {Number}
     * @protected
     */
    beforeSetScrollLeft(value, oldValue) {
        let me                              = this,
            {pendingScrollTarget, sortZone} = me;

        if (sortZone?.itemRects) {
            // Mid-drag this config is COMMAND-DRIVEN: scrollToIndex() writes the backing field
            // directly and registers its command here; pipeline echoes may only CONFIRM the
            // latest command. Sub-pixel tolerance: browsers may quantize a fractional
            // commanded scrollLeft, so the echo can differ by less than a pixel and be ours.
            if (Neo.isNumber(pendingScrollTarget) && Math.abs(value - pendingScrollTarget) < 1) {
                me.pendingScrollTarget = null;
                return value
            }

            // Everything else mid-drag is stale or foreign — INCLUDING a late echo from an
            // OLDER command arriving after the latest echo already cleared the pending state;
            // accepting it would regress the term and re-arm the overdrag loop.
            return oldValue
        }

        me.pendingScrollTarget = null;
        return value
    }

    /**
     *
     */
    createItems() {
        let me        = this,
            {mounted} = me;

        Object.assign(me.itemDefaults, {
            showHeaderFilter  : me.showHeaderFilters,
            sortable          : me.sortable,
            useTriStateSorting: me.useTriStateSorting
        });

        super.createItems();

        let {items} = me,
            style;

        me.syncAriaColumnIndexes();

        items.forEach(item => {
            style = item.wrapperStyle;

            // todo: only add px if number
            if (item.maxWidth) {
                style.maxWidth = item.maxWidth + 'px'
            }

            if (item.minWidth) {
                style.minWidth = item.minWidth + 'px'
            }

            if (item.width) {
                style.width = item.width + 'px'
            }

            item.wrapperStyle = style
        });

        me.promiseUpdate().then(() => {
            // To prevent duplicate calls, we need to check the mounted state before the update call
            mounted && !me.isDestroyed && me.passSizeToBody()
        }, err => {
            if (!me.isUpdateCancellation(err)) {
                throw err
            }
        })
    }

    /**
     * @summary Creates the column drag zone. The group row's cells in this region drag through it too, so it
     * re-projects them once the zone exists.
     * @param {Object} config
     */
    createSortZone(config) {
        let me = this;

        Neo.merge(config, {
            boundaryContainerId: [me.id, me.parent.id],
            ignoreDragSelector : '.neo-resizable',
            scrollLeft         : me.scrollLeft
        });

        super.createSortZone(config);

        me.gridContainer?.headerWrapper?.groupRow?.project()
    }

    /**
     * @summary Runs any deferred retirement callback once an in-flight VDOM update settles, including rejection paths.
     * @param {Function} [resolve]
     * @param {Function} [reject]
     * @returns {Promise<void>}
     * @protected
     */
    async executeVdomUpdate(resolve, reject) {
        try {
            return await super.executeVdomUpdate(resolve, reject)
        } finally {
            this.#retireCallback?.()
        }
    }

    /**
     * @param {String} dataField
     * @returns {Neo.button.Base|null}
     */
    getColumn(dataField) {
        for (let item of this.items) {
            if (item.dataField === dataField) {
                return item
            }
        }

        return null
    }

    /**
     * @summary Whether a header item's width has to be MEASURED, because the config does not own it.
     *
     * A column sized by `flex`, by no width at all, or by a non-px string (`'20%'`, `'auto'`) has its
     * real width decided by layout, so only the DOM can answer. Anything with an explicit px width
     * already carries the answer in its config, and the DOM is merely a projection of it.
     *
     * `flex` must be compared, never merely tested for truthiness: {@link Neo.grid.header.Button}
     * defaults it to the STRING `'none'`, which is the CSS keyword for "do not flex" — and truthy.
     * A bare `item.flex` check therefore called every column in every grid dynamic, so the whole
     * header was always sized from a layout read even when every width was an explicit px config.
     *
     * The distinction is the single source of truth for {@link #passSizeToBody}'s two questions —
     * "does this toolbar need a layout read at all?" and "where does THIS column's width come from?"
     * @param {Neo.grid.header.Button} item
     * @returns {Boolean}
     */
    isMeasuredWidth(item) {
        let {flex, width} = item;

        return !!((flex && flex !== 'none') || !width || (Neo.isString(width) && !width.endsWith('px')))
    }

    /**
     * @summary True when a `promiseUpdate()` rejection reflects expected component teardown or canceled-batch teardown.
     * @param {*} err
     * @returns {Boolean}
     * @protected
     */
    isUpdateCancellation(err) {
        return err === Neo.isDestroyed || err?.message === 'VDOM batch canceled by a destroyed component'
    }

    /**
     * @returns {Promise<any>}
     */
    loadSortZoneModule() {
        return import('../../draggable/grid/header/toolbar/SortZone.mjs')
    }

    /**
     * @summary Updates, then measures the headers again. Calls made while that update is pending share one
     * measurement, taken after the latest of their updates.
     *
     * Each caller has changed a header's shape and needs it rendered, so every call schedules its own update; only
     * the measurement is shared. A grid that turns on its column menus wraps every header at once.
     * @returns {Promise<void>}
     */
    async measureAfterUpdate() {
        let me     = this,
            update = me.#measureAfter = me.promiseUpdate();

        try {
            await update
        } catch (err) {
            if (update === me.#measureAfter) {
                me.#measureAfter = null
            }

            if (!me.isUpdateCancellation(err)) {
                throw err
            }

            return
        }

        if (update === me.#measureAfter) {
            me.#measureAfter = null;
            !me.isDestroyed && await me.passSizeToBody()
        }
    }

    /**
     * @summary Derives `columnPositions` + `availableWidth` from the rendered header buttons,
     * then repaints the body rows against the new geometry (unless `silent`).
     *
     * Dynamic-width buttons are measured via LAYOUT-box metrics (`getLayoutRect()`), never
     * `getBoundingClientRect()`: this measurement races presentation windows (committed dock
     * resizes trigger it while DockFlip still scale-transforms the pane), and visual button
     * rects sampled mid-motion would poison every column position and the summed
     * `availableWidth` the body paints itself with.
     *
     * Each button is measured at its outermost node, the box this toolbar lays out. A header with
     * a column menu wraps its button, and that wrapper is also the button's offset parent.
     * Skips while `sortZone.itemRects` is active so a mid-drag resize cannot overwrite live drag positions.
     * @param {Boolean} [silent=false]
     * @param {Boolean} [forceRefresh=true] Pass `false` on resize echoes so bit-for-bit identical column
     *     geometry skips redundant full-body rebuilds while any sub-pixel delta still repaints.
     * @returns {Promise<void>}
     */
    async passSizeToBody(silent=false, forceRefresh=true) {
        let me              = this,
            generation      = ++me.passSizeToBodyGeneration,
            columnPositions = [],
            currentX        = 0,
            hasDynamicWidth, layoutFinished, body, items, i, len, item, rects, width;

        if (forceRefresh) {
            me.passSizeToBodyForceRefresh = true
        }

        for (let attempt = 0; attempt < 20; attempt++) {
            ({body, items} = me);

            // `body` resolves nothing once the grid is gone; an active drag owns `columnPositions` until drop
            if (!body || me.isDestroyed || generation !== me.passSizeToBodyGeneration || me.sortZone?.itemRects) {
                return
            }

            len = items.length;

            // Mid-rebuild an item can still be its config, with nothing to measure: the post-update pass measures it
            if (items.some(item => Neo.typeOf(item) !== 'NeoInstance')) {
                return
            }

            hasDynamicWidth = false;

            for (i = 0; i < len; i++) {
                if (!items[i].hidden && me.isMeasuredWidth(items[i])) {
                    hasDynamicWidth = true;
                    break
                }
            }

            layoutFinished = true;

            if (hasDynamicWidth) {
                rects = await me.getLayoutRect(items.map(item => item.vdom.id));

                if (!me.body || me.isDestroyed || generation !== me.passSizeToBodyGeneration || me.sortZone?.itemRects) {
                    return
                }

                // A hidden / display:none grid measures 0x0 for every visible header (hasDynamicWidth guarantees >=1 visible column); stop polling until ResizeObserver fires.
                if (len > 0 && items.every((col, idx) => col.hidden || (rects[idx]?.width === 0 && (rects[idx]?.height ?? 0) === 0))) {
                    return
                }

                // If the css sizing is not done, visible columns after the first one can get x === firstVisibleX
                let firstVisibleX = null;

                for (i = 0; i < len; i++) {
                    if (!items[i].hidden) {
                        if (firstVisibleX === null) {
                            firstVisibleX = rects[i].x
                        } else if (rects[i].x === firstVisibleX) {
                            layoutFinished = false;
                            break
                        }
                    }
                }
            }

            if (layoutFinished) {
                break
            }

            if (attempt === 19) {
                return
            }

            try {
                await me.timeout(100)
            } catch (err) {
                if (err === Neo.isDestroyed) {
                    return
                }
                throw err
            }
        }

        for (i = 0; i < len; i++) {
            item = items[i];

            // Per COLUMN, not per toolbar. A single flex column used to force every sibling's
            // width to come from the layout read below — including columns whose width the
            // config already owns. Those two sources agree at rest and disagree for exactly one
            // frame after a write, which is the whole resize-drop defect: `Resizable#onDragEnd`
            // writes the button's new width and calls this synchronously, so the rect still
            // carried the PRE-resize width and every cell was repainted onto the geometry the
            // drag had just replaced — while the header, whose config was set directly, kept the
            // new one. Measure only what we do not own, and the race has nothing to bite on.
            width = item.hidden ? 0 : (me.isMeasuredWidth(item) ? rects[i].width : parseFloat(item.width));
            if (me.gridContainer.headerMenuInstance && item.columnMenu && item.cls.includes('neo-grid-command-entry')) {
                item.setCompactCommandEntry(width < 80)
            }

            columnPositions.push({
                dataField: item.dataField,
                width,
                x        : currentX
            });

            currentX += width
        }

        let existing              = body.columnPositions,
            effectiveForceRefresh = forceRefresh || me.passSizeToBodyForceRefresh,
            unchanged             = !effectiveForceRefresh
                && body.items.length > 0
                && body.availableWidth === currentX
                && existing.getCount() === columnPositions.length
                && columnPositions.every((pos, index) => {
                    let prev = existing.getAt(index);

                    return prev
                        && prev.dataField === pos.dataField
                        && prev.width     === pos.width
                        && prev.x         === pos.x
                });

        if (unchanged) {
            return
        }

        if (!silent) {
            me.passSizeToBodyForceRefresh = false
        }

        body.columnPositions.clear();
        body.columnPositions.add(columnPositions);

        body[silent ? 'setSilent' : 'set']({
            availableWidth: currentX
        });

        // The group cells are a projection of these positions
        me.gridContainer.headerWrapper?.groupRow?.project();

        // refreshColumns(true), not updateMountedAndVisibleColumns(): we just replaced the
        // column geometry above, and a pure width change (a column resize) leaves the mounted
        // range [startIndex, endIndex] equal — so neither the range side effect nor
        // createViewData's own change-detection would repaint, and the cells would keep the
        // geometry we just discarded. `true` marks this as a geometry change.
        !silent && body.refreshColumns(true)
    }

    /**
     * @summary Arms a one-shot callback to retire this toolbar as soon as its active VDOM flight settles, before any
     * follow-up update cycle can launch.
     * @param {Function} callback
     * @protected
     */
    retireAfterFlight(callback) {
        let me  = this,
            run = () => {
                if (me.#retireCallback === run) {
                    me.#retireCallback = null;
                    callback()
                }
            };

        me.#retireCallback = run;
        VDomUpdate.registerPreUpdate(me.id, run)
    }

    /**
     * @summary Scrolls the grid horizontally so the column slot at `index` becomes fully visible,
     * by driving the dedicated horizontal scrollbar element — the grid's single scroll SSOT.
     *
     * Consumer: the column-drag overdrag loop (`draggable.container.SortZone#scrollToIndex`).
     * Routing through the scrollbar (instead of a scrollIntoView on a header button, which scrolls
     * whatever ancestor can move — in a locked grid that is the grid container, dragging the locked
     * regions off-screen and never re-rendering the body) means the production pipeline performs
     * the sync: `Neo.main.addon.GridHorizontalScrollSync` mirrors the value onto this toolbar's
     * element and the body's `--neo-grid-scroll-left` var in-frame, while `grid.ScrollManager` ingests
     * it for buffered column mounting. Locked regions stay frozen; both scroll directions work.
     *
     * Only the center (unlocked) toolbar scrolls — locked-region toolbars no-op, since their
     * content never overflows their region.
     *
     * @param {Number} index The slot index inside this toolbar
     * @param {Object} [itemRect] The slot's rect in center-content space (the drag snapshot)
     * @param {Number} itemRect.left
     * @param {Number} itemRect.width
     * @returns {Promise<void>}
     */
    async scrollToIndex(index, itemRect) {
        let me = this;

        if (me.layoutLock || !itemRect) {
            return
        }

        let {gridContainer} = me,
            scrollbar       = gridContainer.horizontalScrollbar,
            current         = me.scrollLeft,
            // The center clip width: the grid minus the locked regions (= the scrollbar's scrollport)
            clipWidth       = gridContainer.body.containerWidth
                - (gridContainer.bodyStart?.availableWidth || 0)
                - (gridContainer.bodyEnd?.availableWidth   || 0),
            target          = null;

        if (itemRect.left < current) {
            target = itemRect.left
        } else if (itemRect.left + itemRect.width > current + clipWidth) {
            target = itemRect.left + itemRect.width - clipWidth
        }

        if (scrollbar && target !== null) {
            // Record the command FIRST: beforeSetScrollLeft gates every subsequent config write
            // against it — only the echo matching this latest command passes; out-of-order echoes
            // from earlier commands are rejected (they would regress the term and re-arm the
            // overdrag loop: the runaway switch storm).
            me.pendingScrollTarget = target;

            // Optimistic worker-side mirror, deliberately BYPASSING the config gate (a config
            // write would consume the pending command as if the echo had already arrived): the
            // SortZone term and the backing field update directly; the trace marks the command.
            me._scrollLeft = target;

            if (me.sortZone) {
                me.sortZone.scrollLeft = target;
                me.sortZone.itemRects && me.sortZone.traceEvent({t: 'scrollSync', sl: target})
            }

            await Neo.main.DomAccess.scrollTo({
                direction: 'left',
                id       : scrollbar.id,
                value    : target,
                windowId : me.windowId
            })
        }
    }

    /**
     * @summary Numbers every header grid-wide: its `aria-colindex` is its index in this toolbar plus
     * {@link #ariaColumnOffset}, 1 based.
     *
     * The index is written into each header's vdom without an update of its own, so a changed index marks the next
     * cycle dense at depth 2: a header whose own update merges into that cycle would make it sparse, and every other
     * header would keep its old index in the DOM. The caller sends the update.
     * @returns {Boolean} true when a header's index changed
     */
    syncAriaColumnIndexes() {
        let me     = this,
            offset = me.ariaColumnOffset + 1,
            dirty  = false;

        me.items.forEach((item, index) => {
            let logical = me.gridContainer?.columns?.get(item.dataField)?.ariaColumnIndex ?? index + offset;

            if (item.vdom['aria-colindex'] !== logical) {
                item.vdom['aria-colindex'] = logical;
                dirty = true
            }
        });

        if (dirty) {
            me.updateDepth = 2;
            me.denseUpdate = true
        }

        return dirty
    }

    /**
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            scrollLeft        : me.scrollLeft,
            showHeaderFilters : me.showHeaderFilters,
            sortable          : me.sortable,
            useTriStateSorting: me.useTriStateSorting
        }
    }
}

export default Neo.setupClass(Toolbar);
