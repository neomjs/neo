import ScrollPages from './ScrollPages.mjs';

/**
 * @summary Stateful vertical scroll coordinate owner for {@link Neo.grid.View}: logical ↔ physical paging,
 * scroll corrections, epochs, and load resets.
 *
 * Extends {@link Neo.grid.ScrollPages}, keeping its pure stateless page-partition arithmetic as the superclass
 * and adding the live state machine that translates between the browser's physical scroll offset and the View's
 * single logical {@link Neo.grid.View#scrollTop}.
 *
 * - **Paging:** grids past {@link #maxExtent} paginate in 100 physical pages for both fixed-height and content-sized
 *   rows unless {@link #allowPaging} is set to `false`, in which case cap excursions are refused once via
 *   {@link #reportRefusedPages}.
 * - **Corrections & epochs:** height changes above the anchor row ({@link #applyCorrection}), the View's own jumps
 *   ({@link #planScrollToOffset}) and page crossings ({@link #resolveScroll}, {@link #resetToTop}) queue relative
 *   physical deltas (composing anchor shifts with page-step re-projection in one update when paged) and advance a
 *   monotonically increasing {@link #scrollEpoch}. {@link #consumeVdomUpdateMeta} ships each queued correction once
 *   in the View's VDOM update meta so `Neo.main.addon.GridRowScrollPinning` moves the DOM scroll offset in the same
 *   task as the row transforms.
 * - **Reconciliation:** {@link #reconcileScrollTop} adds unacknowledged pending corrections and {@link #pageOffset}
 *   to any main-thread scroll report whose `data-scroll-epoch` predates them.
 *
 * Subclasses may override any public or `@protected` method and install themselves declaratively through
 * {@link Neo.grid.View#rowScroll} without copying View methods.
 * @class Neo.grid.RowScroll
 * @extends Neo.grid.ScrollPages
 * @see Neo.grid.View
 */
class RowScroll extends ScrollPages {
    static config = {
        /**
         * @member {String} className='Neo.grid.RowScroll'
         * @protected
         */
        className: 'Neo.grid.RowScroll',
        /**
         * @member {String} ntype='grid-row-scroll'
         * @protected
         */
        ntype: 'grid-row-scroll',
        /**
         * Enables logical-to-physical scroll paging whenever {@link #extent} exceeds {@link #maxExtent}.
         * Set to `false` to refuse paging and log one cap diagnostic via {@link #reportRefusedPages}.
         * Non-reactive so hot-path {@link #syncGeometry} updates stay hook-free while remaining eligible for
         * subclass defaults and `Neo.overwrites`.
         * @member {Boolean} allowPaging=true
         */
        allowPaging: true,
        /**
         * Owning {@link Neo.grid.View} reference bound once at construction for diagnostic context and subclass seams.
         * @member {Neo.grid.View|null} view=null
         * @protected
         */
        view: null
    }

    /**
     * Logical offset in px where the current physical scroll range starts: 0 unless rows scroll in pages.
     * @member {Number} pageOffset=0
     */
    pageOffset = 0
    /**
     * Scroll corrections the main thread has not acknowledged yet, `{distance, epoch}`, oldest first.
     * @member {Object[]} #pendingCorrections=[]
     * @private
     */
    #pendingCorrections = []
    /**
     * Main thread's physical scroll offset after the last settled scroll or jump; a report moving further than a
     * viewport from it is treated as a jump.
     * @member {Number} #physicalOffset=0
     * @private
     */
    #physicalOffset = 0
    /**
     * True once a cap refusal has been logged while {@link #allowPaging} is false, until the extent fits again or
     * paging re-enables.
     * @member {Boolean} #refusedPages=false
     * @private
     */
    #refusedPages = false
    /**
     * The {@link #physicalOffset} the currently staged row VDOM was rendered for.
     * @member {Number} #renderedOffset=0
     * @private
     */
    #renderedOffset = 0
    /**
     * Page offset paired with {@link #renderedOffset} for the last staged row window projection.
     * @member {Number} #renderedPageOffset=0
     * @private
     */
    #renderedPageOffset = 0
    /**
     * Distance in px queued scroll corrections moved the scroll origin since the last VDOM update meta read.
     * @member {Number} #scrollCorrection=0
     * @private
     */
    #scrollCorrection = 0
    /**
     * Monotonically increasing count of queued scroll corrections for this helper's lifetime.
     * @member {Number} #scrollEpoch=0
     * @private
     */
    #scrollEpoch = 0

    /**
     * True while a queued scroll correction awaits delivery in the next VDOM update meta.
     * @member {Boolean} hasPendingCorrection
     * @readonly
     */
    get hasPendingCorrection() {
        return this.#scrollCorrection !== 0
    }

    /**
     * True while {@link #allowPaging} is enabled and the logical extent exceeds {@link #maxExtent}.
     * Overrides {@link Neo.grid.ScrollPages#paged} so inherited page math (`pageCount`, `pageAt`, `thumbPageAt`)
     * collapses to one page when paging is disallowed while {@link #physicalExtent} remains capped.
     * @member {Boolean} paged
     * @readonly
     */
    get paged() {
        return this.allowPaging && super.paged
    }

    /**
     * Page offset paired with the last staged row window projection.
     * @member {Number} renderedPageOffset
     * @readonly
     */
    get renderedPageOffset() {
        return this.#renderedPageOffset
    }

    /**
     * Current monotonic scroll correction epoch counter.
     * @member {Number} scrollEpoch
     * @readonly
     */
    get scrollEpoch() {
        return this.#scrollEpoch
    }

    /**
     * @summary Copies live DOM-coupled scroll continuity from a replaced helper into this replacement instance.
     *
     * Preserves the monotonic {@link #scrollEpoch}, pending unacknowledged corrections, staged projection offsets,
     * and active page/physical coordinates so `Neo.main.addon.GridRowScrollPinning` never discards subsequent
     * updates as stale after a live {@link Neo.grid.View#rowScroll} swap.
     * @param {Neo.grid.RowScroll} previous The replaced helper instance about to be destroyed
     * @protected
     */
    adoptStateFrom(previous) {
        if (!(previous instanceof RowScroll) || previous === this) {
            return
        }

        let me = this;

        me.extent === 0           && (me.extent     = previous.extent);
        me.maxExtent === Infinity && (me.maxExtent  = previous.maxExtent);
        me.viewHeight === 0       && (me.viewHeight = previous.viewHeight);
        me.pageOffset             = previous.pageOffset;
        me.#pendingCorrections    = previous.#pendingCorrections.map(item => ({...item}));
        me.#physicalOffset        = previous.#physicalOffset;
        me.#refusedPages          = previous.#refusedPages;
        me.#renderedOffset        = previous.#renderedOffset;
        me.#renderedPageOffset    = previous.#renderedPageOffset;
        me.#scrollCorrection      = previous.#scrollCorrection;
        me.#scrollEpoch           = Math.max(me.#scrollEpoch, previous.#scrollEpoch)
    }

    /**
     * @summary Queues a relative physical scroll correction and returns the adjusted logical scroll offset.
     *
     * Consumed through {@link Neo.grid.View#applyScrollCorrection} after row heights or estimates change. When paged
     * before or after the change, re-projects the updated logical offset onto the current page partition and emits
     * one composed physical delta (`nextPhysical - oldPhysical`) while synchronizing {@link #pageOffset} and
     * `#physicalOffset` so the following `syncBodies` pass triggers no duplicate correction or false end-of-range jump.
     * @param {Number} scrollTop  Current logical scroll offset in px
     * @param {Number} correction Distance in px to move the logical scroll origin
     * @returns {Number} Updated logical scroll offset in px
     */
    applyCorrection(scrollTop, correction) {
        let me          = this,
            oldPage     = me.pageOffset,
            oldPhysical = scrollTop - oldPage,
            logical     = scrollTop + correction,
            distance, newPage, nextPhysical;

        if (me.paged || oldPage !== 0) {
            logical      = Math.max(0, Math.min(logical, Math.max(0, me.extent - me.viewHeight)));
            newPage      = me.paged ? me.offsetAt(me.pageAt(logical)) : 0;
            nextPhysical = logical - newPage;
            distance     = nextPhysical - oldPhysical;

            distance && me.queueCorrection(distance);
            me.pageOffset      = newPage;
            me.#physicalOffset = nextPhysical;

            return logical
        }

        correction && me.queueCorrection(correction);
        me.#physicalOffset = logical;

        return logical
    }

    /**
     * @summary Builds the VDOM update meta payload for `Neo.main.addon.GridRowScrollPinning` and consumes any queued correction.
     *
     * Reports the physical offset of the last staged projection together with the monotonic {@link #scrollEpoch}. When
     * a correction was queued since the previous update, ships `scrollCorrection` once and clears the accumulator so
     * the main thread applies it in the same task as the row deltas.
     * @returns {Object} Meta object containing `scrollEpoch`, `scrollTop`, and optionally `scrollCorrection`
     */
    consumeVdomUpdateMeta() {
        let me   = this,
            meta = {scrollEpoch: me.#scrollEpoch, scrollTop: me.#renderedOffset};

        if (me.#scrollCorrection !== 0) {
            meta.scrollCorrection = me.#scrollCorrection;
            me.#scrollCorrection  = 0
        }

        return meta
    }

    /**
     * @summary Clears internal pending correction state and detaches the owning View reference on destruction.
     * @param {...*} args Destroy arguments forwarded to {@link Neo.core.Base#destroy}
     */
    destroy(...args) {
        let me = this;

        me.#pendingCorrections.length = 0;
        me.view = null;
        super.destroy(...args)
    }

    /**
     * @summary Returns the combined distance in px of scroll corrections the main thread has not acknowledged yet.
     * @returns {Number} Pending correction distance in px
     * @protected
     */
    getPendingDistance() {
        return this.#pendingCorrections.reduce((sum, {distance}) => sum + distance, 0)
    }

    /**
     * @summary Reports whether a queued correction or an unprojected page transition awaits a View flush.
     * @returns {Boolean} True when `scrollCorrection` is non-zero or `pageOffset` differs from the last rendered page
     */
    hasPageChanged() {
        let me = this;

        return me.#scrollCorrection !== 0 || me.#renderedPageOffset !== me.pageOffset
    }

    /**
     * @summary Plans a programmatic jump to a logical offset and queues its distance as a scroll correction, so the
     * main thread moves the offset in the same task as the rows of the new place.
     * @param {Number} currentScrollTop Current logical scroll offset in px
     * @param {Number} targetScrollTop  Requested logical scroll offset in px
     * @returns {{distance: Number, logical: Number, paged: Boolean}} Transition plan for the owning View
     */
    planScrollToOffset(currentScrollTop, targetScrollTop) {
        let me      = this,
            {paged} = me,
            distance, logical, offset;

        // A row near the end, top-aligned, asks for more than the range scrolls. Without pages, the range ends at the cap
        logical  = Math.max(0, Math.min(targetScrollTop, (paged ? me.extent : me.physicalExtent) - me.viewHeight));
        offset   = me.offsetAt(me.pageAt(logical));
        distance = logical - offset - (currentScrollTop - me.pageOffset);

        distance && me.queueCorrection(distance);
        me.pageOffset      = offset;
        me.#physicalOffset = logical - offset;

        return {distance, logical, paged}
    }

    /**
     * @summary Queues a move of the main thread's physical scroll offset and advances the monotonic epoch.
     * Until the main thread reports an epoch at or past this one, {@link #reconcileScrollTop} adds the distance
     * back onto incoming main-thread scroll offsets.
     * @param {Number} distance The correction distance in px
     * @protected
     */
    queueCorrection(distance) {
        let me = this;

        me.#scrollCorrection += distance;
        me.#scrollEpoch++;
        me.#pendingCorrections.push({distance, epoch: me.#scrollEpoch})
    }

    /**
     * @summary Translates a main-thread physical scroll offset and dataset epoch into this helper's current logical offset.
     * @param {Number}        scrollTop Reported physical scroll offset from the main thread
     * @param {Number|String} [epoch=0] Reported `data-scroll-epoch` stamped by `GridRowScrollPinning`
     * @returns {Number} Reconciled logical scroll offset in px
     */
    reconcileScrollTop(scrollTop, epoch=0) {
        let me      = this,
            pending = me.#pendingCorrections;

        epoch = Number(epoch) || 0;

        // The main thread has applied these
        while (pending.length > 0 && pending[0].epoch <= epoch) {
            pending.shift()
        }

        return scrollTop + me.getPendingDistance() + me.pageOffset
    }

    /**
     * @summary Records the place the staged row VDOM belongs to: the last settled offset, which its window came from.
     *
     * The View's own `scrollTop` can be ahead of it. A scroll event writes that at once, and the window follows in
     * the throttled {@link Neo.grid.View#syncBodies}. Rows rendered in between still belong to the settled offset.
     */
    recordRendered() {
        let me = this;

        me.#renderedOffset     = me.#physicalOffset;
        me.#renderedPageOffset = me.pageOffset
    }

    /**
     * @summary Logs the one-time diagnostic when rows exceed {@link #maxExtent} while {@link #allowPaging} is disabled.
     * @protected
     */
    reportRefusedPages() {
        let me = this;

        console.error(
            'grid.View: rows reach past the browser\'s maximum scroll height while paging is disabled ' +
            '(RowScroll#allowPaging: false). The rows past it cannot be scrolled to.',
            {extent: me.extent, id: me.view?.id, maxScrollHeight: me.maxExtent}
        )
    }

    /**
     * @summary Resets vertical scroll state to logical offset 0 synchronously during a store load.
     *
     * When paged and the View can flush, queues the relative physical return correction so the rows and physical
     * scroll offset move to 0 in one update without a detached timer. An unpaged range does so while the main thread
     * has not acknowledged an earlier correction: a direct scroll to the top could overtake that one, which would then
     * move the view away again. Otherwise clears pending corrections while preserving the monotonic
     * {@link #scrollEpoch} so `GridRowScrollPinning` never discards later updates.
     * @param {Number}  currentScrollTop Current logical scroll offset in px
     * @param {Boolean} [canFlush=true]  True when the owning View will flush a VDOM update carrying the correction
     * @returns {{distance: Number, paged: Boolean}} Reset plan, `paged` when a correction moves the physical offset
     */
    resetToTop(currentScrollTop, canFlush=true) {
        let me       = this,
            distance = 0;

        if ((me.paged || me.#pendingCorrections.length > 0) && canFlush) {
            distance = -(currentScrollTop - me.pageOffset);
            distance && me.queueCorrection(distance);
            me.pageOffset      = 0;
            me.#physicalOffset = 0;

            return {distance, paged: true}
        }

        me.pageOffset                 = 0;
        me.#physicalOffset            = 0;
        me.#scrollCorrection          = 0;
        me.#pendingCorrections.length = 0;

        return {distance: 0, paged: false}
    }

    /**
     * @summary Picks the active page for an incoming logical scroll offset and returns the resolved logical offset.
     *
     * - **Thumb drag** owns the physical offset, picks its page in proportion, and derives the logical offset.
     * - **Jump to an end** of the physical range (further than one viewport) picks the first or last page.
     * - **Continuous scroll** keeps the logical offset and queues a scroll correction when crossing a page boundary.
     * @param {Number}  scrollTop               Incoming logical offset (physical offset plus current {@link #pageOffset})
     * @param {Boolean} [isThumbDragging=false] True while the user drags the vertical scrollbar thumb
     * @returns {Number} Resolved logical scroll offset in px
     */
    resolveScroll(scrollTop, isThumbDragging=false) {
        let me           = this,
            {pageOffset} = me,
            physical     = scrollTop - pageOffset,
            jumped       = Math.abs(physical - me.#physicalOffset) > me.viewHeight,
            logical      = scrollTop,
            offset, page;

        if (!me.paged) {
            if (pageOffset !== 0) {
                logical = Math.max(0, Math.min(scrollTop, Math.max(0, me.extent - me.viewHeight)));

                let distance = logical - physical;

                distance && me.queueCorrection(distance);
                me.pageOffset = 0
            } else {
                logical = physical
            }
        } else if (isThumbDragging) {
            // The main thread drops corrections during a drag, so the offset it reported is where the thumb is
            physical -= me.getPendingDistance();
            page      = me.thumbPageAt(physical)
        } else if (jumped && physical <= 0) {
            page = 0
        } else if (jumped && physical >= me.physicalExtent - me.viewHeight) {
            page = me.pageCount - 1
        } else {
            offset = me.offsetAt(me.pageAt(scrollTop));

            if (offset !== pageOffset) {
                me.queueCorrection(pageOffset - offset);
                me.pageOffset = offset
            }
        }

        if (page !== undefined) {
            me.pageOffset = me.offsetAt(page);
            logical       = physical + me.pageOffset
        }

        me.#physicalOffset = logical - me.pageOffset;
        return logical
    }

    /**
     * @summary Synchronizes scroll-space dimensions and paging eligibility, reporting a disabled-paging cap excursion once.
     * @param {Object}  config                         Current viewport and scroll-extent dimensions
     * @param {Boolean} [config.allowPaging=this.allowPaging] False to refuse paging past `maxExtent`
     * @param {Number}  config.extent                  Logical scroll extent in px
     * @param {Number}  config.maxExtent               Maximum physical scroll extent in px
     * @param {Number}  config.viewHeight              Available viewport height in px
     * @returns {Boolean} True when paging is active after applying the updated geometry
     */
    syncGeometry({allowPaging=this.allowPaging, extent, maxExtent, viewHeight}) {
        let me = this,
            exceeds;

        me.set({allowPaging, extent, maxExtent, viewHeight});

        exceeds = super.paged;

        if (!allowPaging && exceeds !== me.#refusedPages) {
            me.#refusedPages = exceeds;
            exceeds && me.reportRefusedPages()
        } else if (allowPaging) {
            me.#refusedPages = false
        }

        return me.paged
    }
}

export default Neo.setupClass(RowScroll);
