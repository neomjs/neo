import Button         from '../button/Base.mjs';
import Component      from '../component/Base.mjs';
import Container      from '../container/Base.mjs';
import NeoArray       from '../util/Array.mjs';
import ColumnBody     from './ColumnBody.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

/**
 * @summary One column of a board: a header with the count and the WIP limit, over a body that holds the cards.
 * @description A column owns no records. Its cards are the board's records whose status equals `status` (and, with
 * lanes, whose lane equals `laneValue`), projected into {@link #body} by `Neo.board.Container`. `wipLimit` and
 * `collapsed` are column configs: a count over the limit marks the column and its badge, a collapsed column keeps
 * its header and count and hides its body — and stays a drop target for the board zone. Its id derives from the
 * board and its status (`<board>__col__<status>`), so a test or an agent addresses it without an index.
 * @class Neo.board.Column
 * @extends Neo.container.Base
 */
class Column extends Container {
    /** @summary Coalesces native scroll events at a 16ms cadence in the App Worker (which has no window rAF). */
    static delayable = {applyBodyScroll: {type: 'throttle', timer: 16}}

    static config = {
        /**
         * @member {String} className='Neo.board.Column'
         * @protected
         */
        className: 'Neo.board.Column',
        /**
         * @member {String} ntype='board-column'
         * @protected
         */
        ntype: 'board-column',
        /**
         * The statuses this column takes cards from; null = any. Moves inside the status always pass.
         * @member {String[]|null} acceptsFrom=null
         */
        acceptsFrom: null,
        /**
         * Config overrides merged into the column's add button ({@link #createAddButton}). The effective config
         * is derived at use time: this column's own config wins, the board's `addButtonConfig` fills the columns
         * without one. null means no override of the column's own; setting null at runtime clears the config
         * without restyling the existing button and never throws.
         * @member {Object|null} addButtonConfig_=null
         * @reactive
         */
        addButtonConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * @member {String[]} baseCls=['neo-board-column']
         * @protected
         */
        baseCls: ['neo-board-column'],
        /**
         * The board this column belongs to
         * @member {Neo.board.Container|null} board=null
         */
        board: null,
        /**
         * True hides the body and narrows the column to its header
         * @member {Boolean} collapsed_=false
         * @reactive
         */
        collapsed_: false,
        /**
         * A CSS color the column paints as its accent
         * @member {String|null} color_=null
         * @reactive
         */
        color_: null,
        /**
         * The number of cards in the body, set by the board after each projection
         * @member {Number} count_=0
         * @reactive
         */
        count_: 0,
        /**
         * The header and the body. The board projects its cards into the body.
         * @member {Object[]} items
         */
        items: [{
            module   : Component,
            cls      : ['neo-board-column-header'],
            flex     : 'none',
            reference: 'header'
        }, {
            module   : ColumnBody,
            cls      : ['neo-board-column-body'],
            flex     : 1,
            layout   : 'base',
            reference: 'body',
            role     : 'list'
        }],
        /**
         * The lane this column projects; null = no lane (the swimlane leaf sets it)
         * @member {String|null} laneValue=null
         */
        laneValue: null,
        /**
         * True locks the column in place: its header shows a lock glyph, carries `aria-disabled="true"`,
         * is excluded from `ColumnSortZone#getSortableItems`, and keeps its index when other columns reorder around it
         * @member {Boolean} locked_=false
         * @reactive
         */
        locked_: false,
        /**
         * Null preserves the render-all identity contract.
         * @member {Number|null} maxRenderedCards_=100
         * @reactive
         */
        maxRenderedCards_: 100,
        /**
         * Additional cards in the rendered window, in total.
         * @member {Number} overscan_=10
         * @reactive
         */
        overscan_: 10,
        /**
         * Retained offscreen card count; null permits one rendered window.
         * @member {Number|null} retainOffscreen_=null
         * @reactive
         */
        retainOffscreen_: null,
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * The status this column projects
         * @member {String|null} status=null
         */
        status: null,
        /**
         * The number of records with this status, in every lane and under any filter, set by the board. The WIP limit is
         * judged on it; null falls back to `count`.
         * @member {Number|null} statusTotal_=null
         * @reactive
         */
        statusTotal_: null,
        /**
         * The header text; defaults to the status
         * @member {String|null} title_=null
         * @reactive
         */
        title_: null,
        /**
         * The work-in-progress limit; a count above it marks the column
         * @member {Number|null} wipLimit_=null
         * @reactive
         */
        wipLimit_: null
    }

    /** @member {Number} windowStart=0 First rendered record index. */
    windowStart = 0
    /** @member {Boolean} isSliced=false Whether the canonical column population exceeds the configured limit. */
    isSliced = false
    /** @member {String|null} Summary text for the current column population. */
    #summaryText = null
    /** @member {Object[]} windowRecords=[] Current sorted record references; the Store remains authoritative. */
    windowRecords = []
    /** @member {Number} averageCardHeight=100 Bootstrap stride estimate, replaced by measured card heights and gaps. */
    averageCardHeight = 100
    /** @member {Number} viewportScrollTop=0 Last observed or requested scroll offset. */
    viewportScrollTop = 0
    /** @member {Number} measurementRevision=0 Fences measurements from an older rendered window. */
    measurementRevision = 0
    /** @member {Object|null} measurementFlight=null One shared completion promise per rendered-window revision. */
    measurementFlight = null
    /** @member {Object|null} pendingScroll=null Latest native scroll event. */
    pendingScroll = null
    /**
     * @member {Number} heldIndex=-1 The record index of a card the board's drag holds while the window renders it beside
     * itself, outside its range; -1 otherwise
     */
    heldIndex = -1
    /** @member {Object|null} navigationToken=null Keeps a requested record rendered through native scroll alignment. */
    navigationToken = null
    /** @member {Number} navigationGeneration=0 Rejects native scroll samples emitted before a requested jump. */
    navigationGeneration = 0
    /** @member {Object|null} lockNode=null Stable lock glyph VDOM node appended to the header when `locked` is true. */
    lockNode = null
    /** @member {Neo.button.Base|null} addButton=null The add button below the body, created lazily by {@link #syncAddButton}. */
    addButton = null
    /** @member {Object|null} shownNode=null Stable badge node with the cell's own count, in the header while it differs from the total. */
    shownNode = null

    /**
     * The container that holds the cards
     * @member {Neo.container.Base|null} body
     */
    get body() {
        let item = this.items?.[1];
        return item instanceof Container ? item : null
    }

    /**
     * The header component
     * @member {Neo.component.Base|null} header
     */
    get header() {
        let item = this.items?.[0];
        return item instanceof Component ? item : null
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        this.addDomListeners({
            click   : this.onCollapseClick,
            delegate: '.neo-board-column-collapse',
            scope   : this
        })
    }

    /**
     * @summary Applies a changed `addButtonConfig` to the existing add button, deriving the effective config —
     * the column's own winning over the board's. null clears the column's own config without restyling the
     * button and never throws
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetAddButtonConfig(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.addButton && !me.addButton.isDestroyed) {
            me.addButton.set(me.addButtonConfig ?? me.board?.addButtonConfig ?? {})
        }
    }

    /**
     * @summary Reprojects when the window limit changes.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     */
    afterSetMaxRenderedCards(value, oldValue) {
        oldValue !== undefined && this.board?.isProjectable && this.board.reconcileColumn(this)
    }

    /**
     * @summary Reprojects when overscan changes.
     * @param {Number} value
     * @param {Number} oldValue
     */
    afterSetOverscan(value, oldValue) {
        this.afterSetMaxRenderedCards(value, oldValue)
    }

    /**
     * @summary Enforces a changed offscreen retention budget.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     */
    afterSetRetainOffscreen(value, oldValue) {
        this.afterSetMaxRenderedCards(value, oldValue)
    }

    /**
     * @summary Rejects invalid window limits while retaining the explicit render-all mode.
     * @param {Number|null} value
     * @returns {Number|null}
     */
    beforeSetMaxRenderedCards(value) {
        if (value !== null && (!Number.isInteger(value) || value < 1)) throw new Error('maxRenderedCards must be a positive integer or null');
        return value
    }

    /**
     * @summary Overscan is a nonnegative total extra-card count.
     * @param {Number} value
     * @returns {Number}
     */
    beforeSetOverscan(value) {
        if (!Number.isInteger(value) || value < 0) throw new Error('overscan must be a nonnegative integer');
        return value
    }

    /**
     * @summary Retention is a card count, or one window when null.
     * @param {Number|null} value
     * @returns {Number|null}
     */
    beforeSetRetainOffscreen(value) {
        if (value !== null && (!Number.isInteger(value) || value < 0)) throw new Error('retainOffscreen must be a nonnegative integer or null');
        return value
    }

    /**
     * @summary Selects records before the board allocates their components. A card the board's drag holds stays a
     * component of this body until the drop, so a sliced column whose window leaves its record renders it beside the
     * window ({@link #heldIndex}), and the window goes where its scroll or the drag sends it.
     * @param {Object[]} records
     * @param {Number} [sourceCount=records.length] Canonical column size, keeping filtered retention bounded.
     * @returns {Object[]}
     */
    selectWindow(records, sourceCount=records.length) {
        let me = this,
            index, slice, zone;

        me.windowRecords = records;
        me.isSliced = me.maxRenderedCards !== null && sourceCount > me.maxRenderedCards;
        me.windowStart = me.isSliced ? Math.max(0, Math.min(me.windowStart, records.length - me.windowCapacity)) : 0;
        me.heldIndex = -1;

        me.measurementRevision++;

        if (!me.isSliced) {
            return records
        }

        slice = records.slice(me.windowStart, me.windowStart + me.windowCapacity);
        zone  = me.board?.sortZone;
        index = zone?.dragComponent ? records.indexOf(zone.dragRecord) : -1;

        if (index > -1 && (index < me.windowStart || index >= me.windowStart + me.windowCapacity)) {
            me.heldIndex = index;
            return index < me.windowStart ? [records[index], ...slice] : [...slice, records[index]]
        }

        return slice
    }

    /**
     * @summary Maximum rendered card count including overscan.
     * @returns {Number}
     */
    get windowCapacity() {
        return this.maxRenderedCards === null ? this.windowRecords.length : this.maxRenderedCards + this.overscan
    }

    /**
     * @summary Bounded retained-card budget for this column.
     * @returns {Number}
     */
    get retentionLimit() {
        return this.isSliced ? (this.retainOffscreen ?? this.windowCapacity) : 0
    }

    /**
     * @summary Sets a rendered-record start and synchronously reprojects the column.
     * @param {Number} index
     */
    setWindowStart(index) {
        this.windowStart = Math.max(0, Math.floor(index));
        this.board?.reconcileColumn(this, {windowOnly: true})
    }

    /**
     * @summary Saves the newest native scroll sample for the frame-coalesced projection.
     * @param {Object} data
     */
    onBodyScroll(data) {
        if (this.navigationToken || Number(data.target?.data?.boardNavigation ?? this.navigationGeneration) !== this.navigationGeneration) return;
        // Interpret the offset using the estimate that the event's DOM actually rendered, not a newer worker estimate.
        let stride = Number(data.target?.data?.boardStride) || this.averageCardHeight;
        this.viewportScrollTop = data.scrollTop * this.averageCardHeight / stride;
        this.pendingScroll = {...data, stride};
        if (stride !== this.averageCardHeight) {
            this.body.vdom.scrollTop = this.viewportScrollTop;
            this.body.update()
        }
        this.isSliced && this.applyBodyScroll()
    }

    /**
     * @summary Maps the native offset to a bounded rendered window, including the true end position. A window the
     * board's card drag holds waits until the drag lets go of the column ({@link Neo.board.SortZone#holdsColumnWindow}).
     */
    applyBodyScroll() {
        let me = this, data = me.pendingScroll;
        if (!data || !me.isSliced || me.navigationToken || me.board?.sortZone?.holdsColumnWindow(me)) return;
        let start = Math.max(0, Math.min(Math.floor((data.scrollTop + 1) / data.stride), me.windowRecords.length - me.windowCapacity));
        if (start !== me.windowStart) me.setWindowStart(start)
    }

    /**
     * @summary Moves the window so it renders as many cards above a viewport as below it: an edge scroll then crosses
     * half a window either way before it reaches the window's end again.
     * @param {Number} scrollTop The body's scroll offset
     * @param {Number} height    The body's viewport height
     */
    centerWindow(scrollTop, height) {
        let me = this;

        me.setWindowStart((scrollTop + height / 2) / me.averageCardHeight - me.windowCapacity / 2)
    }

    /**
     * @summary Builds the add button below the body and appends it as the third item, after the header and body
     * indices. The board's `cardCreation` and `editable` decide its visibility ({@link #syncAddButton}), and the
     * effective `addButtonConfig` — the column's own winning over the board's — restyles it. The label comes from
     * the column's own translation, so a language switch reaches it ({@link #onLocaleChange}).
     * @returns {Neo.button.Base}
     * @protected
     */
    createAddButton() {
        let me    = this,
            board = me.board;

        return me.add({
            module : Button,
            cls    : ['neo-board-column-add'],
            flex   : 'none',
            handler: () => board?.openCardCreator({lane: me.laneValue, status: me.status}),
            hidden : true,
            id     : `${me.id}__add`,
            text   : me.t('neo.board.cardOperations.action.add'),
            ...(me.addButtonConfig ?? board?.addButtonConfig ?? {})
        })
    }

    /**
     * @summary The records the two spacers stand for, before and after the rendered cards. A held card rendered beside
     * the window ({@link #heldIndex}) is one of them, so the spacer on its side stands for one record less.
     * @returns {Number[]}
     */
    getSpacerCounts() {
        let me       = this,
              before = me.isSliced ? me.windowStart - (me.heldIndex > -1 && me.heldIndex < me.windowStart ? 1 : 0) : 0;

        return [before, me.isSliced ? Math.max(0, me.windowRecords.length - before - me.body.items.length) : 0]
    }

    /** @summary Updates the two non-component spacers after the board projects cards. */
    updateSpacers() {
        let me = this, {body} = me;
        if (!body) return;
        let [before, after] = me.getSpacerCounts();
        body.vdom['data-board-stride'] = String(me.averageCardHeight);
        body.vdom['data-board-navigation'] = String(me.navigationGeneration);
        body.vdom.cn[0].style.height = `${before * me.averageCardHeight}px`;
        body.vdom.cn[2].style.height = `${after * me.averageCardHeight}px`;
        body.updateDepth = -1;
        body.update();
        me.scheduleWindowMeasurement()
    }

    /**
     * @summary Shares the complete measurement/update flight so navigation cannot overtake a spacer correction.
     * @returns {Promise<void>}
     */
    scheduleWindowMeasurement() {
        let me = this, revision = me.measurementRevision;
        if (!me.isSliced || !me.body?.mounted || me.isDestroyed) return Promise.resolve();
        if (me.measurementFlight?.revision === revision) return me.measurementFlight.promise;
        let flight = {revision};
        flight.promise = me.measureWindow(revision).finally(() => {
            if (me.measurementFlight === flight) me.measurementFlight = null
        });
        me.measurementFlight = flight;
        return flight.promise
    }

    /**
     * @summary Measures one completed rendered window; late results cannot overwrite a newer projection.
     * @param {Number} revision
     * @returns {Promise<void>}
     */
    async measureWindow(revision) {
        let me = this, {body} = me;
        await body.promiseUpdate();
        if (me.isDestroyed || revision !== me.measurementRevision || !body.mounted) return;
        // A card the board's drag holds sits where the drag puts it, outside the window's flow
        let held    = me.board?.sortZone?.dragComponent,
              cards = body.items.filter(card => card !== held),
              rects = await me.getDomRect(cards.map(card => card.id));
        if (me.isDestroyed || revision !== me.measurementRevision || !rects?.length || rects.some(rect => !rect || rect.height <= 0)) return;
        let gap       = rects.length > 1 ? Math.max(0, rects[1].y - rects[0].y - rects[0].height) : 0,
              average = rects.reduce((sum, rect) => sum + rect.height + gap, 0) / rects.length;
        if (Math.abs(average - me.averageCardHeight) < 0.5) return;
        let offset            = me.viewportScrollTop - me.windowStart * me.averageCardHeight,
              [before, after] = me.getSpacerCounts();
        me.averageCardHeight = average;
        me.viewportScrollTop = Math.max(0, me.windowStart * average + offset);
        body.vdom['data-board-stride'] = String(average);
        body.vdom.cn[0].style.height = `${before * average}px`;
        body.vdom.cn[2].style.height = `${after * average}px`;
        body.vdom.scrollTop = me.viewportScrollTop;
        await body.promiseUpdate();
    }

    /**
     * @summary Brings a record into the rendered window; off-column or missing records return null.
     * @param {Object|String|Number} recordOrKey
     * @returns {Promise<Neo.board.Card|null>}
     */
    async scrollToRecord(recordOrKey) {
        let me = this;
        if (!me.board?.store) return null;
        let key     = typeof recordOrKey === 'object' && recordOrKey !== null ? me.board.getKey(recordOrKey) : recordOrKey,
              index = me.windowRecords.findIndex(record => me.board.getKey(record) === key);
        if (index < 0) return null;
        let token = me.navigationToken = {key, record: me.windowRecords[index]};
        me.navigationGeneration++;
        me.viewportScrollTop = index * me.averageCardHeight;
        me.body.vdom.scrollTop = me.viewportScrollTop;
        me.setWindowStart(index);
        try {
            if (me.body.mounted) {
                await me.body.promiseUpdate();
                await me.scheduleWindowMeasurement();
                if (me.isDestroyed || me.navigationToken !== token) return null;
                let card = me.board.getCard(key);
                if (!card || card.record !== token.record || card.parent !== me.body) return null;
                await Neo.main.DomAccess.scrollIntoView({id: card.id, behavior: 'auto', block: 'nearest', windowId: me.windowId})
            }
            let card = !me.isDestroyed && me.board.getCard(key);
            return card && card.record === token.record && card.parent === me.body ? card : null
        } finally {
            if (me.navigationToken === token) {
                me.navigationToken = null;
                me.pendingScroll = null
            }
        }
    }

    /**
     * @summary Applies a collapse change after construction (the initial state lands in `onConstructed`)
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetCollapsed(value, oldValue) {
        if (oldValue !== undefined) {
            this.applyCollapsed();
            this.syncAddButton()
        }
    }

    /**
     * @summary Repaints the accent after construction
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetColor(value, oldValue) {
        oldValue !== undefined && this.applyColor()
    }

    /**
     * @summary A new count updates the badge and the WIP state
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetCount(value, oldValue) {
        oldValue !== undefined && this.updateHeader()
    }

    /**
     * @summary Applies a lock change after construction (the initial state lands in `onConstructed`)
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetLocked(value, oldValue) {
        oldValue !== undefined && this.applyLocked()
    }

    /**
     * @summary A new status total updates the WIP state
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetStatusTotal(value, oldValue) {
        oldValue !== undefined && this.wipLimit != null && this.updateHeader()
    }

    /**
     * @summary A new title updates the header
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetTitle(value, oldValue) {
        if (oldValue !== undefined) {
            this.updateHeader();
            this.body?.update()
        }
    }

    /**
     * @summary A new limit updates the badge and the WIP state
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWipLimit(value, oldValue) {
        oldValue !== undefined && this.updateHeader()
    }

    /**
     * @summary Reflects `collapsed` on the column class, the body and the header.
     */
    applyCollapsed() {
        let me          = this,
            {collapsed} = me;

        me.toggleCls('neo-board-column-collapsed', collapsed);

        if (me.body) {
            me.body.hidden = collapsed
        }

        me.updateHeader();
        me.board?.selectionModel?.syncAnnotations();
        me.fire('collapse', {collapsed, column: me})
    }

    /**
     * @summary Reflects `locked` on the column class, the header (`aria-disabled` + lock glyph), and the board's
     * `columnSortZone`.
     */
    applyLocked() {
        let me       = this,
            {locked} = me;

        me.toggleCls('neo-board-column-locked', locked);
        me.updateHeader();
        me.board?.columnSortZone?.armColumn(me, Boolean(me.board.columnsResortable))
    }

    /**
     * @summary Paints `--neo-board-column-accent-color` from `color`.
     */
    applyColor() {
        let me = this;

        me.style = {...me.style, '--neo-board-column-accent-color': me.color || null}
    }

    /**
     * @summary True when the status holds more cards than `wipLimit` allows, other lanes and filtered cards included
     * @returns {Boolean}
     */
    get isWipExceeded() {
        let {count, statusTotal, wipLimit} = this;
        return wipLimit != null && (statusTotal ?? count) > wipLimit
    }

    /**
     * The collapse toggle in the header
     * @param {Object} data
     */
    onCollapseClick(data) {
        this.collapsed = !this.collapsed
    }

    /**
     * @summary Updates the optional total without allocating or visiting card components.
     */
    syncSummary() {
        let summary = this.board?.columnSummary;
        let text    = null;

        if (summary) {
            let total = 0;
            for (const record of this.windowRecords) {
                let value = record[summary.field];
                if (Number.isFinite(value)) total += value
            }
            text = String(summary.formatter ? summary.formatter(total) : total)
        }

        if (text !== this.#summaryText) {
            this.#summaryText = text;
            this.updateHeader()
        }
    }

    /**
     * @summary Creates the header's three nodes once: the title, the count badge, the collapse toggle.
     * @description The nodes are created once and mutated afterwards (`button.Base` keeps its text and badge nodes
     * the same way). Rebuilding them per update made every count change a remove + insert, and two updates in
     * flight — the column's own class toggle and the header's text — doubled the badge in the DOM in one run
     * of two. Stable ids let the diff address the same node every time.
     */
    createHeaderNodes() {
        let {header, id} = this;

        if (header && !header.vdom.cn?.length) {
            header.vdom.cn = [{
                tag : 'span',
                id  : `${id}__title`,
                cls : ['neo-board-column-title'],
                text: ''
            }, {
                tag : 'span',
                id  : `${id}__count`,
                cls : ['neo-board-column-count'],
                text: ''
            }, {
                tag : 'button',
                id  : `${id}__collapse`,
                type: 'button',
                cls : ['neo-board-column-collapse'],
                text: ''
            }]
        }
    }

    /**
     * @summary Applies the initial state once the header and the body exist.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.createHeaderNodes();
        me.updateHeader();
        me.color     && me.applyColor();
        me.collapsed && me.applyCollapsed();
        me.locked    && me.applyLocked();
        me.syncAddButton()
    }

    /**
     * @summary Follows a language switch: the add button's label translates again, unless the column's
     * `addButtonConfig` supplies its own text. Calling {@link #createAddButton} translates through this column,
     * which opts it into its locale provider's notifications.
     * @param {Object} payload Locale change payload (`{dir, locale, oldLocale, provider, reason}`)
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);
        this.syncAddButtonText()
    }

    /**
     * @summary Shows the add button below the body while the board's `cardCreation` is true, the board is
     * editable and the column is not folded, and hides it otherwise. Creates the button lazily on the first
     * enable, so a board without `cardCreation` never instantiates one. An existing button re-applies its
     * effective config — the column's own `addButtonConfig` winning over the board's — so a board-level change
     * reaches every column without overwriting a column's own.
     * @protected
     */
    syncAddButton() {
        let me     = this,
            board  = me.board,
            enable = board?.cardCreation === true && board?.editable !== false && !me.collapsed,
            button = me.addButton;

        if (!enable) {
            button && !button.isDestroyed && button.set({hidden: true});
            return
        }

        if (!button || button.isDestroyed) {
            button = me.addButton = me.createAddButton()
        } else {
            button.set(me.addButtonConfig ?? board?.addButtonConfig ?? {})
        }

        button.set({hidden: false})
    }

    /**
     * @summary Re-translates the add button's label after a locale change, unless the effective addButtonConfig —
     * the column's own winning over the board's — supplies its own text
     * @protected
     */
    syncAddButtonText() {
        let me     = this,
            button = me.addButton;

        if (button && !button.isDestroyed && !(me.addButtonConfig ?? me.board?.addButtonConfig)?.text) {
            button.set({text: me.t('neo.board.cardOperations.action.add')})
        }
    }

    /**
     * @summary Updates the header in place: the title, the count badge (`n`, or `total/limit` with a limit), the
     * collapse toggle, and (when `locked` is true) `aria-disabled="true"` plus the lock glyph; marks the column and the
     * badge when the status total exceeds the limit. While lanes or a filter keep some of that total out of this column,
     * a second badge in front shows how many cards it holds itself.
     */
    updateHeader() {
        let me                                               = this,
            {collapsed, count, header, id, locked, wipLimit} = me,
            exceeded                                         = me.isWipExceeded,
            total                                            = me.statusTotal ?? count,
            title, badge, toggle;

        if (!header) {
            return
        }

        me.createHeaderNodes();

        [title, badge, toggle] = header.vdom.cn;

        title.text = me.title ?? me.status ?? '';
        badge.text = wipLimit != null ? `${total}/${wipLimit}` : String(count);

        NeoArray.toggle(badge.cls, 'neo-board-column-wip-exceeded', exceeded);

        let colLabel  = title.text || me.status || 'column',
            laneLabel = me.laneValue != null ? ` (${me.laneValue})` : '';

        toggle['aria-expanded'] = String(!collapsed);
        toggle['aria-label']    = `${collapsed ? 'Expand' : 'Collapse'} ${colLabel}${laneLabel} column`;
        toggle.text             = collapsed ? '›' : '‹';

        header.vdom.cn.length = 3;
        if (locked) {
            header.vdom['aria-disabled'] = 'true';
            header.vdom.cn[3]            = me.lockNode ||= {
                tag         : 'span',
                id          : `${id}__lock`,
                cls         : ['neo-board-column-lock'],
                'aria-label': 'Locked column',
                text        : '🔒'
            }
        } else {
            delete header.vdom['aria-disabled'];
        }

        if (me.#summaryText !== null) {
            let node = me.summaryNode ||= {
                tag: 'span', id: `${id}__summary`, cls: ['neo-board-column-summary']
            };
            node.text = me.#summaryText;
            header.vdom.cn.push(node)
        }

        if (wipLimit != null && total !== count) {
            let node = me.shownNode ||= {
                tag: 'span', id: `${id}__shown`, cls: ['neo-board-column-shown']
            };
            node.text = String(count);
            header.vdom.cn.push(node)
        }

        header.update();

        if (me.body) {
            me.body.vdom['aria-label'] = `${title.text}, ${count} ${count === 1 ? 'card' : 'cards'}`
        }

        me.toggleCls('neo-board-column-wip-exceeded', exceeded)
    }
}

/**
 * Fires after the column collapses or expands and its class, body and header reflect the new state. Also fires at
 * construction for an initially collapsed column.
 * @event collapse
 * @param {Object}           data
 * @param {Boolean}          data.collapsed True when collapsed, false when expanded
 * @param {Neo.board.Column} data.column    This column
 */

export default Neo.setupClass(Column);
