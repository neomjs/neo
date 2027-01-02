import ComponentList  from '../list/Component.mjs';
import RowGeometry    from '../grid/RowGeometry.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

/**
 * @summary Variable-height, Store-bound virtualized message list backed by {@link Neo.grid.RowGeometry} and
 * per-row {@link Neo.main.addon.ResizeObserver} measurement.
 *
 * Mounts only the messages intersecting the viewport plus {@link #bufferRowRange} rows on either side between
 * two `role="presentation"` spacer items. Staying records retain their physical slot and DOM row element across
 * range shifts so focus, text selection, and nested component state stay pinned to the right message without
 * `moveNode` churn; only departing slots are recycled with a new monotonic binding stamp in their DOM id.
 *
 * Row heights are measured live via `ResizeObserver` on each stamped row id and fed into `RowGeometry` in O(N)
 * `Float64Array` offset passes, while `scrollTop` anchor compensation keeps the top visible message pinned
 * within 1 px across streaming tail growth, prepended history batches, and viewport width changes.
 *
 * Programmatic scroll suppression tracks only in-flight own `scrollTo` RPCs until their reply settles — never
 * using a time window or distance heuristic — so continuous user wheel scrolling is processed on every frame.
 *
 * @class Neo.chat.MessageRows
 * @extends Neo.list.Component
 */
class MessageRows extends ComponentList {
    /**
     * Fires when the reader reaches the top threshold zone (`scrollTop <= reachStartThreshold`) by any input
     * method, or when a short conversation fits inside the viewport, so older history can be loaded above.
     * @event reachStart
     * @param {Object}               data
     * @param {Neo.chat.MessageRows} data.component
     */

    static config = {
        /**
         * @member {String} className='Neo.chat.MessageRows'
         * @protected
         */
        className: 'Neo.chat.MessageRows',
        /**
         * @member {String} ntype='chat-message-rows'
         * @protected
         */
        ntype: 'chat-message-rows',
        /**
         * @member {String[]} baseCls=['neo-list','neo-chat-message-rows']
         */
        baseCls: ['neo-list', 'neo-chat-message-rows'],
        /**
         * Optional {@link Neo.chat.Branches} instance forwarded to pooled {@link Neo.chat.MessageView} rows.
         * @member {Neo.chat.Branches|null} branches_={[isDescriptor]: true, clone: 'none', cloneOnGet: 'none', isEqual: (a, b) => a === b, value: null}
         * @reactive
         */
        branches_: {
            [isDescriptor]: true,
            clone         : 'none',
            cloneOnGet    : 'none',
            isEqual       : (a, b) => a === b,
            value         : null
        },
        /**
         * Rows kept mounted above and below the visible viewport. Non-negative integers only.
         * @member {Number} bufferRowRange_=4
         * @reactive
         */
        bufferRowRange_: 4,
        /**
         * Chat transcripts keep items keyboard-focusable without listbox selection styling by default.
         * @member {Boolean} disableSelection=true
         */
        disableSelection: true,
        /**
         * Fallback pixel height used by {@link #geometry} for unmeasured rows.
         * @member {Number} estimatedItemHeight_=72
         * @reactive
         */
        estimatedItemHeight_: 72,
        /**
         * Shared `Set` of expanded part ids passed into pooled row components so disclosure state survives recycling.
         * @member {Set<String>|null} expandedParts=null
         */
        expandedParts: null,
        /**
         * True while the list stays pinned to the end and follows a growing or appended message.
         * Turns false on a real upward scroll away from the bottom and true again on reaching the bottom.
         * @member {Boolean} followEnd_=true
         * @reactive
         */
        followEnd_: true,
        /**
         * Distance in px from the real bottom edge considered "at the end" for {@link #followEnd_}.
         * @member {Number} followEndThreshold=24
         */
        followEndThreshold: 24,
        /**
         * @member {String} itemCls='neo-chat-message-row'
         */
        itemCls: 'neo-chat-message-row',
        /**
         * Distance in px from the top edge that triggers {@link #event:reachStart}.
         * @member {Number} reachStartThreshold=120
         */
        reachStartThreshold: 120,
        /**
         * Exposes the semantic ARIA `log` role while letting {@link Neo.chat.MessageList} control polite
         * finished-message announcements without speaking every streaming token.
         * @member {String} role='log'
         */
        role: 'log',
        /**
         * MessageRows owns its vertical scroll seat.
         * @member {String} scrollable='y'
         */
        scrollable: 'y',
        /**
         * Count of new messages appended while {@link #followEnd_} is false; resets to 0 when returning to the end.
         * @member {Number} unseenCount_=0
         * @reactive
         */
        unseenCount_: 0,
        /**
         * Key message rows by canonical Store record id so reloading the same conversation keeps the reader's
         * scroll anchor stable; {@link #onStoreUpdateKey} follows key changes in place.
         * @member {Boolean} useInternalId=false
         */
        useInternalId: false,
        /**
         * @member {Object} _vdom
         */
        _vdom: {
            'aria-live'           : 'off',
            cn                    : [],
            'data-neo-worker-keys': 'ArrowDown ArrowUp End Home',
            role                  : 'log',
            tabIndex              : -1,
            tag                   : 'ul'
        }
    }

    /**
     * Pixel offset inside {@link #anchorRecordId}'s row from its top edge.
     * @member {Number} anchorOffset=0
     * @protected
     */
    anchorOffset = 0
    /**
     * Stable logical record key anchored to the top visible edge when {@link #followEnd_} is false.
     * @member {String|Number|null} anchorRecordId=null
     * @protected
     */
    anchorRecordId = null
    /**
     * Owned variable-height prefix-sum geometry engine shared across range, spacer, and scroll math.
     * @member {Neo.grid.RowGeometry|null} geometry=null
     * @protected
     */
    geometry = null
    /**
     * Currently mounted logical Store range `[start, endExclusive]`.
     * @member {Number[]} mountedRange=[0,0]
     * @readonly
     */
    mountedRange = [0, 0]
    /**
     * Logical-record-key → physical pool slot index for the current mounted range.
     * @member {Map<String,Number>} recordSlotMap
     * @protected
     */
    recordSlotMap = new Map()
    /**
     * Last logical scroll position in px.
     * @member {Number} scrollTop=0
     * @protected
     */
    scrollTop = 0
    /**
     * Physical slot index → current logical record key (or `null` if free).
     * @member {Array<String|Number|null>} slotRecordIds=[]
     * @protected
     */
    slotRecordIds = []
    /**
     * Last observed viewport height in px.
     * @member {Number} viewportHeight=0
     * @protected
     */
    viewportHeight = 0
    /**
     * Last observed viewport width in px (used to detect reflow/rotation width changes).
     * @member {Number} viewportWidth=0
     * @protected
     */
    viewportWidth = 0
    /**
     * Normalized record key of the message row currently holding live DOM focus (including nested controls), or `null`.
     * @member {String|null} #focusedRecordId=null
     * @private
     */
    #focusedRecordId = null
    /**
     * Last real DOM `clientHeight` observed in {@link #onScrollCapture}.
     * @member {Number} #lastObservedClientHeight=0
     * @private
     */
    #lastObservedClientHeight = 0
    /**
     * Last real DOM `scrollHeight` observed in {@link #onScrollCapture}.
     * @member {Number} #lastObservedScrollHeight=0
     * @private
     */
    #lastObservedScrollHeight = 0
    /**
     * Last real DOM `scrollTop` observed in {@link #onScrollCapture}.
     * @member {Number} #lastObservedScrollTop=0
     * @private
     */
    #lastObservedScrollTop = 0
    /**
     * Monotonic stamp preventing stale async rect measurements from clobbering newer geometry passes.
     * @member {Number} #measureSequence=0
     * @private
     */
    #measureSequence = 0
    /**
     * Monotonic assignment stamp incremented whenever a physical slot binds a new record.
     * @member {Number} #nextSlotBinding=0
     * @private
     */
    #nextSlotBinding = 0
    /**
     * Currently registered ResizeObserver DOM target ids (list root + active stamped slots).
     * @member {Set<String>} #observedIds
     * @private
     */
    #observedIds = new Set()
    /**
     * Window id on which {@link #observedIds} were registered, so cross-window moves unregister on the prior window.
     * @member {String|null} #observedWindowId=null
     * @private
     */
    #observedWindowId = null
    /**
     * Count of in-flight App-Worker-initiated `scrollTo` operations awaiting their main-thread RPC reply.
     * @member {Number} #pendingScrollTo=0
     * @private
     */
    #pendingScrollTo = 0
    /**
     * Prevents repeated `reachStart` emissions while resting inside the top threshold zone.
     * @member {Boolean} #reachStartArmed=true
     * @private
     */
    #reachStartArmed = true
    /**
     * Logical index of the row currently carrying roving `tabIndex = 0`, or `-1` when none is mounted.
     * @member {Number} #rovingTabIndex=-1
     * @private
     */
    #rovingTabIndex = -1
    /**
     * Current binding stamp for each physical slot (`poolIndex -> stamp`).
     * @member {Number[]} #slotBindings=[]
     * @private
     */
    #slotBindings = []
    /**
     * Current logical Store index for each physical slot (`poolIndex -> logicalIndex`).
     * @member {Number[]} #slotLogicalIndices=[]
     * @private
     */
    #slotLogicalIndices = []
    /**
     * Store `mutate` listener reference bound for prepend/append classification.
     * @member {Object|null} #storeMutateListener=null
     * @private
     */
    #storeMutateListener = null

    /**
     * @summary Initializes {@link #geometry}, {@link #expandedParts}, and DOM focus/keyboard/resize listeners.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.set({
            expandedParts : me.expandedParts ?? new Set(),
            viewportHeight: Number.isFinite(me.height) && me.height > 0 ? me.height : 400,
            viewportWidth : Number.isFinite(me.width)  && me.width  > 0 ? me.width  : 0
        });

        me.geometry = Neo.create(RowGeometry, {
            estimate   : me.estimatedItemHeight,
            getRecordId: record => me.getRecordId(record),
            store      : me.store
        });

        me.addDomListeners([
            {keydown: me.onKeyDown, scope: me},
            {resize : me.onResize,  scope: me}
        ])
    }

    /**
     * @summary Forwards {@link #branches} updates to any already-instantiated pooled row components supporting it.
     * @param {Neo.chat.Branches|null} value
     * @param {Neo.chat.Branches|null} oldValue
     * @protected
     */
    afterSetBranches(value, oldValue) {
        if (oldValue !== undefined && this.items) {
            for (const item of this.items) {
                if (item && !item.isDestroyed && 'branches' in item.constructor.config) {
                    item.branches = value
                }
            }
        }
    }

    /**
     * @summary Rebuilds the mounted pool when {@link #bufferRowRange_} changes.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetBufferRowRange(value, oldValue) {
        this.isConstructed && this.createItems()
    }

    /**
     * @summary Updates {@link #geometry}'s fallback estimate and refreshes mounted rows.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetEstimatedItemHeight(value, oldValue) {
        let me = this;

        if (me.geometry) me.geometry.estimate = value;
        me.isConstructed && me.createItems()
    }

    /**
     * @summary Resets {@link #unseenCount_} whenever the list returns to following the end.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetFollowEnd(value, oldValue) {
        if (value && this.unseenCount !== 0) this.unseenCount = 0
    }

    /**
     * @summary Registers or tears down main-thread `ResizeObserver` bindings on mount transitions.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        let me = this;

        if (oldValue === undefined) return;

        if (value) {
            if (me.hasNavigator && Neo.main?.addon?.Navigator) {
                Neo.main.addon.Navigator.unsubscribe(me.navigator);
                me.hasNavigator = false
            }

            me.syncSlotObservers();

            if (me.followEnd && me.store?.getCount() > 0) {
                me.scrollToEnd().then(() => { !me.isDestroyed && me.checkReachStart() })
            } else if (me.scrollTop > 0 && me.store?.getCount() > 0) {
                me.syncDomScrollTop(me.scrollTop, false).then(() => { !me.isDestroyed && me.checkReachStart() })
            } else {
                me.checkReachStart()
            }
        } else {
            me.unregisterAllObservers()
        }
    }

    /**
     * @summary Resets geometry, keyed pool mappings, and scroll state when switching Stores (e.g. changing sessions).
     * @param {Neo.data.Store|null} value
     * @param {Neo.data.Store|null} oldValue
     * @protected
     */
    afterSetStore(value, oldValue) {
        let me = this;

        oldValue && me.#storeMutateListener && oldValue.un(me.#storeMutateListener);
        me.recordSlotMap.clear();

        me.set({
            anchorOffset  : 0,
            anchorRecordId: null,
            mountedRange  : [0, 0],
            scrollTop     : 0,
            slotRecordIds : []
        });

        me.#focusedRecordId          = null;
        me.#lastObservedClientHeight = 0;
        me.#lastObservedScrollHeight = 0;
        me.#lastObservedScrollTop    = 0;
        me.#measureSequence++;
        me.#pendingScrollTo          = 0;
        me.#reachStartArmed          = true;
        me.#rovingTabIndex           = -1;
        me.#slotBindings             = [];
        me.#slotLogicalIndices       = [];

        if (me.geometry) me.geometry.store = value;

        me.#storeMutateListener = value ? {mutate: me.onStoreMutate, updateKey: me.onStoreUpdateKey, scope: me} : null;
        value?.on(me.#storeMutateListener);
        me.unseenCount = 0;
        if (oldValue && value) me.followEnd = true;

        super.afterSetStore(value, oldValue);

        if (!value && me.isConstructed) {
            me.trimComponentPool(0);
            me.getVdomRoot().cn = [];
            me.update()
        }
    }

    /**
     * @summary Assigns mounted records with keyed slot stability: staying records keep their existing physical
     * slot and binding stamp untouched; only departing slots are reused with a fresh monotonic binding stamp.
     * @param {Object}   options
     * @param {Object[]} options.records
     * @param {Number}   options.start
     * @returns {Object[]}
     * @protected
     */
    assignPoolSlots({records, start}) {
        let me        = this,
            keptByKey = new Map(),
            nextKeys  = new Set(records.map(r => me.toRecordMapKey(me.getRecordId(r)))),
            freeSlots = [];

        for (let p = 0; p < me.slotRecordIds.length; p++) {
            let existingId = me.slotRecordIds[p],
                key        = existingId != null ? me.toRecordMapKey(existingId) : null;

            if (key !== null && nextKeys.has(key)) keptByKey.set(key, p);
            else freeSlots.push(p)
        }

        let nextRecordSlotMap  = new Map(),
            nextSlotRecordIds  = Array(me.slotRecordIds.length).fill(null),
            nextLogicalIndices = Array(me.slotRecordIds.length).fill(-1),
            nextFreeIndex      = me.slotRecordIds.length,
            activeSlots        = new Set(),
            assignments        = [];

        for (let i = 0; i < records.length; i++) {
            let record       = records[i],
                recordId     = me.getRecordId(record),
                key          = me.toRecordMapKey(recordId),
                logicalIndex = start + i,
                reused       = !keptByKey.has(key),
                poolIndex    = reused ? (freeSlots.length > 0 ? freeSlots.shift() : nextFreeIndex++) : keptByKey.get(key);

            if (reused) me.#slotBindings[poolIndex] = ++me.#nextSlotBinding;

            activeSlots.add(poolIndex);
            nextRecordSlotMap.set(key, poolIndex);
            nextSlotRecordIds[poolIndex]  = recordId;
            nextLogicalIndices[poolIndex] = logicalIndex;
            assignments.push({logicalIndex, poolIndex, record, reused})
        }

        if (me.items) {
            let retired = [];

            for (let p = 0; p < me.items.length; p++) {
                if (me.items[p] && !activeSlots.has(p)) {
                    retired.push(me.items[p]);
                    delete me.items[p]
                }
            }

            retired.length && me.retirePooledComponents(retired);
            while (me.items.length > 0 && !me.items[me.items.length - 1]) me.items.pop()
        }

        while (nextSlotRecordIds.length > 0 && nextSlotRecordIds[nextSlotRecordIds.length - 1] === null) {
            nextSlotRecordIds.pop();
            nextLogicalIndices.pop();
            me.#slotBindings.pop()
        }

        me.recordSlotMap       = nextRecordSlotMap;
        me.slotRecordIds       = nextSlotRecordIds;
        me.#slotLogicalIndices = nextLogicalIndices;

        return assignments
    }

    /**
     * @summary Validates {@link #bufferRowRange_} as a non-negative integer.
     * @param {Number} value
     * @param {Number} oldValue
     * @returns {Number}
     * @protected
     */
    beforeSetBufferRowRange(value, oldValue) {
        return Number.isInteger(value) && value >= 0 ? value : (oldValue ?? 4)
    }

    /**
     * @summary Validates {@link #estimatedItemHeight_} as a positive finite number.
     * @param {Number} value
     * @param {Number} oldValue
     * @returns {Number}
     * @protected
     */
    beforeSetEstimatedItemHeight(value, oldValue) {
        return Number.isFinite(value) && value > 0 ? value : (oldValue ?? 72)
    }

    /**
     * @summary Computes the bounded logical range `[start, endExclusive]` covering the viewport plus a row- and
     * pixel-aware buffer runway so fast wheel gestures never expose blank holes even on compact 1-line rows.
     * @param {Number} count
     * @returns {Number[]}
     * @protected
     */
    calculateMountedRange(count) {
        let me = this;

        if (count === 0) return [0, 0];

        let {bufferRowRange: buffer, geometry, scrollTop, viewportHeight} = me,
            firstVisible                                                  = geometry.indexAt(scrollTop),
            lastVisible                                                   = geometry.indexAt(scrollTop + viewportHeight),
            padPx                                                         = buffer > 0 ? Math.max(240, viewportHeight * 0.5) : 0,
            minPxStart                                                    = padPx > 0 ? geometry.indexAt(Math.max(0, scrollTop - padPx)) : firstVisible,
            maxPxEnd                                                      = padPx > 0 ? Math.min(count, geometry.indexAt(scrollTop + viewportHeight + padPx) + 1) : lastVisible + 1,
            desiredStart                                                  = Math.max(0, Math.min(firstVisible - buffer, Math.max(firstVisible - buffer - 6, minPxStart))),
            desiredEnd                                                    = Math.min(count, Math.max(lastVisible + 1 + buffer, Math.min(lastVisible + 1 + buffer + 6, maxPxEnd))),
            [start, end]                                                  = me.mountedRange,
            maxPool                                                       = (desiredEnd - desiredStart) + 4,
            triggerPx                                                     = buffer > 0 ? Math.max(140, viewportHeight * 0.3) : 0,
            topGap                                                        = scrollTop - geometry.offsetAt(start),
            bottomGap                                                     = geometry.offsetAt(end) - (scrollTop + viewportHeight),
            margin                                                        = Math.min(buffer, Math.max(1, Math.ceil(buffer / 2)));

        if (
            start >= end || end > count || (end - start) > maxPool
            || (start > 0 && (firstVisible < start + margin || topGap < triggerPx))
            || (end < count && (lastVisible >= end - margin || bottomGap < triggerPx))
        ) {
            return [desiredStart, desiredEnd]
        }

        return [start, end]
    }

    /**
     * @summary Captures the first visible logical record and its pixel offset from current {@link #geometry}.
     * @protected
     */
    captureScrollAnchor() {
        let me    = this,
            count = me.store?.getCount() || 0;

        if (count === 0) {
            me.anchorRecordId = null;
            me.anchorOffset   = 0;
            return
        }

        let index  = Math.min(count - 1, Math.max(0, me.geometry.indexAt(me.scrollTop))),
            record = me.store.getAt(index);

        me.anchorRecordId = record ? me.getRecordId(record) : null;
        me.anchorOffset   = Math.max(0, me.scrollTop - me.geometry.offsetAt(index))
    }

    /**
     * @summary Emits {@link #event:reachStart} once per top visit (whether reached by scroll, keyboard, or a short
     * conversation that fits inside the viewport), re-arming once the reader scrolls past {@link #reachStartThreshold}.
     * @protected
     */
    checkReachStart() {
        let me    = this,
            count = me.store?.getCount() || 0;

        if (count === 0) return;

        let shortConversation = Boolean(me.geometry && me.geometry.totalHeight <= me.viewportHeight);

        if (me.scrollTop <= me.reachStartThreshold || shortConversation) {
            if (me.#reachStartArmed) {
                me.#reachStartArmed = false;
                me.fire('reachStart', {component: me})
            }
        } else {
            me.#reachStartArmed = true
        }
    }

    /**
     * @summary Rebuilds the bounded mounted row pool between variable-height top and bottom spacers,
     * preserving existing slot DOM nodes for staying records.
     * @param {Boolean} [silent=false]
     * @returns {Promise<*>}
     */
    createItems(silent=false) {
        let me    = this,
            store = me.store;

        if (!store || !me.geometry) return Promise.resolve();

        let count  = store.getCount(),
            maxTop = me.getMaxScrollTop();

        me.scrollTop = me.followEnd ? maxTop : Math.min(Math.max(0, me.scrollTop), maxTop);

        let range        = me.calculateMountedRange(count),
            records      = [],
            topHeight    = me.geometry.offsetAt(range[0]),
            bottomHeight = Math.max(0, me.geometry.totalHeight - me.geometry.offsetAt(range[1]));

        for (let index = range[0]; index < range[1]; index++) records.push(store.getAt(index));

        let assignments = me.assignPoolSlots({records, start: range[0]}),
            vdom        = me.getVdomRoot();

        if (me.#focusedRecordId !== null && !me.recordSlotMap.has(me.#focusedRecordId)) {
            me.#focusedRecordId = null;

            if (!silent && me.mounted && me.vnodeInitialized) {
                Neo.main.DomAccess.focus({id: me.id, preventScroll: true, windowId: me.windowId})
            }
        }

        me.mountedRange    = range;
        me.#rovingTabIndex = count > 0 ? me.getVisibleFocusIndex() : -1;

        let bounds = count > 0 ? me.getVisibleBounds() : {firstVisible: 0, lastVisible: -1};

        vdom.cn = count > 0
            ? [
                me.createSpacer('top', topHeight),
                ...assignments.map(item => me.createPooledItem({...item, ...bounds})),
                me.createSpacer('bottom', bottomHeight)
            ]
            : [];

        if (!me.followEnd && me.anchorRecordId === null && count > 0) me.captureScrollAnchor();
        if (silent || !me.vnodeInitialized) return Promise.resolve();

        return me.promiseUpdate().then(data => {
            if (me.mounted && !me.isDestroyed) {
                me.syncSlotObservers();

                let hasUnmeasured = me.slotRecordIds.some(id => id != null && !me.geometry?.hasHeight(id));

                hasUnmeasured && me.measureMountedSlotsAndAnchor()
            }

            me.fire('createItems');

            return data
        })
    }

    /**
     * @summary Creates one semantic message `<li>` with a stamped slot id so reused slots become fresh elements
     * while staying records keep their exact DOM element in place. Offscreen buffer rows carry `inert` unless
     * focused so pressing Tab enters the visible viewport instead of jumping into hidden top-buffer controls.
     * @param {Object} item `{firstVisible, lastVisible, logicalIndex, poolIndex, record, reused}`
     * @returns {Object}
     * @protected
     */
    createPooledItem({firstVisible, lastVisible, logicalIndex, poolIndex, record, reused}) {
        let me          = this,
            recordId    = me.getRecordId(record),
            recordKey   = me.toRecordMapKey(recordId),
            content     = me.createRowContent({logicalIndex, poolIndex, record, reused}),
            tabIndex    = me.itemsFocusable ? (logicalIndex === me.#rovingTabIndex ? 0 : -1) : undefined,
            isOffscreen = (logicalIndex < firstVisible || logicalIndex > lastVisible)
                && recordKey !== me.#focusedRecordId
                && logicalIndex !== me.#rovingTabIndex;

        return {
            'aria-posinset': logicalIndex + 1,
            'aria-setsize' : me.store.getCount(),
            cls            : [me.itemCls],
            cn             : Array.isArray(content) ? content : [content],
            data           : {logicalIndex, poolIndex, recordId, slotBinding: me.#slotBindings[poolIndex]},
            id             : me.getSlotId(poolIndex),
            ...(isOffscreen ? {inert: true} : {}),
            role: 'article',
            tabIndex,
            tag : me.itemTagName
        }
    }

    /**
     * @summary Renders either the pooled component configured by {@link #itemConfig} (without re-binding staying
     * slots) or a plain-text fallback row whose `<div>` carries a stable stamped id.
     * @param {Object}  options
     * @param {Number}  options.logicalIndex
     * @param {Number}  options.poolIndex
     * @param {Object}  options.record
     * @param {Boolean} [options.reused=true]
     * @returns {Object[]}
     * @protected
     */
    createRowContent({logicalIndex, poolIndex, record, reused=true}) {
        let me = this;

        if (!me.itemConfig) {
            return [{cls: ['neo-chat-message-row-text'], id: `${me.getSlotId(poolIndex)}__text`, text: me.extractRecordText(record)}]
        }

        let component = !reused && me.items?.[poolIndex] && me.items[poolIndex][me.recordProperty] === record
            ? me.items[poolIndex]
            : me.getPooledComponent({
                extraConfig : {expandedParts: me.expandedParts, ...(me.branches ? {branches: me.branches} : {})},
                logicalIndex,
                poolIndex,
                record
            });

        return component
            ? [component.createVdomReference()]
            : [{cls: ['neo-chat-message-row-text'], id: `${me.getSlotId(poolIndex)}__text`, text: me.extractRecordText(record)}]
    }

    /**
     * @summary Creates a non-semantic presentation spacer item encoding unmounted row height.
     * @param {String} edge   `'top'` or `'bottom'`
     * @param {Number} height Height in pixels
     * @returns {Object}
     * @protected
     */
    createSpacer(edge, height) {
        return {
            'aria-hidden': true,
            cls          : ['neo-chat-message-rows-spacer', `neo-chat-message-rows-${edge}-spacer`],
            id           : `${this.id}__${edge}-spacer`,
            role         : 'presentation',
            style        : {height: `${Math.max(0, Math.round(height))}px`, listStyle: 'none', pointerEvents: 'none'},
            tag          : 'li'
        }
    }

    /**
     * @summary Unregisters all ResizeObserver targets, tears down geometry, and destroys pooled children.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.unregisterAllObservers();

        if (me.store && me.#storeMutateListener) {
            me.store.un(me.#storeMutateListener);
            me.#storeMutateListener = null
        }

        me.geometry && !me.geometry.isDestroyed && me.geometry.destroy();
        me.geometry = null;

        super.destroy(...args)
    }

    /**
     * @summary Extracts plain text from a message record (`parts` array or fallback text/display field).
     * @param {Object|null} record
     * @returns {String}
     * @protected
     */
    extractRecordText(record) {
        if (!record) return '';

        if (Array.isArray(record.parts)) {
            return record.parts.filter(p => p && typeof p.text === 'string' && p.text.length > 0).map(p => p.text).join('\n')
        }

        if (typeof record.text === 'string') return record.text;

        let value = record[this.displayField];

        return value == null ? '' : String(value)
    }

    /**
     * @summary Focuses the last mounted message without altering the bottom-pinned scroll position (used after
     * activating "Jump to latest" so focus lands on the last message rather than falling onto `document.body`).
     * @returns {Boolean}
     */
    async focusLastMessage() {
        let me    = this,
            count = me.store?.getCount() || 0;

        if (count === 0) return false;

        let index  = count - 1,
            record = me.store.getAt(index),
            slot   = record ? me.recordSlotMap.get(me.toRecordMapKey(me.getRecordId(record))) : undefined;

        me._focusIndex = index;
        await me.syncRovingTabIndex(index);
        if (me.isDestroyed) return false;

        if (slot !== undefined && me.mounted) {
            Neo.main.DomAccess.focus({id: me.getSlotId(slot), preventScroll: true, windowId: me.windowId});
            return true
        }

        return false
    }

    /**
     * @summary Mounts, scrolls to, and focuses the message at `index`, emitting {@link #event:reachStart} when
     * keyboard navigation reaches the top threshold.
     * @param {Number} index
     * @returns {Promise<Boolean>}
     */
    async focusMessage(index) {
        let me    = this,
            count = me.store?.getCount() || 0;

        if (!Number.isInteger(index) || index < 0 || index >= count) return false;

        me._focusIndex = index;
        await me.scrollToIndex(index);
        if (me.isDestroyed) return false;

        await me.syncRovingTabIndex(index);
        if (me.isDestroyed) return false;

        let record = me.store?.getAt(index),
            slot   = record ? me.recordSlotMap.get(me.toRecordMapKey(me.getRecordId(record))) : undefined;

        if (slot !== undefined && me.mounted) {
            Neo.main.DomAccess.focus({id: me.getSlotId(slot), preventScroll: true, windowId: me.windowId})
        }

        me.checkReachStart();

        return slot !== undefined
    }

    /**
     * @summary Returns the logical record key for a stamped slot id, logical id, or event node.
     * @param {Object|String} nodeOrId
     * @returns {String|Number|null}
     */
    getItemRecordId(nodeOrId) {
        if (nodeOrId?.data?.recordId !== undefined) return nodeOrId.data.recordId;
        if (typeof nodeOrId !== 'string') return null;

        let me     = this,
            parsed = me.parseSlotId(nodeOrId);

        if (parsed) {
            return me.#slotBindings[parsed.poolIndex] === parsed.binding ? (me.slotRecordIds[parsed.poolIndex] ?? null) : null
        }

        return super.getItemRecordId(nodeOrId)
    }

    /**
     * @summary Maximum scroll offset from {@link #geometry}'s current total height.
     * @returns {Number}
     * @protected
     */
    getMaxScrollTop() {
        return Math.max(0, (this.geometry?.totalHeight || 0) - this.viewportHeight)
    }

    /**
     * @summary Returns the binding-stamped DOM id of physical pool slot `poolIndex` (`<id>__slot-<p>-<binding>`).
     * @param {Number} poolIndex
     * @returns {String}
     * @protected
     */
    getSlotId(poolIndex) {
        return `${this.id}__slot-${poolIndex}-${this.#slotBindings[poolIndex] || 0}`
    }

    /**
     * @summary Returns `{firstVisible, lastVisible}` Store indices intersecting the current viewport.
     * @returns {{firstVisible: Number, lastVisible: Number}}
     * @protected
     */
    getVisibleBounds() {
        let me = this;

        return {
            firstVisible: me.geometry ? me.geometry.indexAt(me.scrollTop) : me.mountedRange[0],
            lastVisible : me.geometry
                ? me.geometry.indexAt(me.scrollTop + Math.max(0, me.viewportHeight - 1))
                : Math.max(0, me.mountedRange[1] - 1)
        }
    }

    /**
     * @summary Resolves an in-view logical row index for roving `tabIndex` and keyboard entry, never returning
     * an offscreen buffer row (`mountedRange[0]`) or a stale offscreen `focusIndex`.
     * @returns {Number}
     * @protected
     */
    getVisibleFocusIndex() {
        let me    = this,
            count = me.store?.getCount() || 0;

        if (count === 0) return 0;

        let {firstVisible, lastVisible} = me.getVisibleBounds();

        if (Neo.isNumber(me.focusIndex) && me.focusIndex >= firstVisible && me.focusIndex <= lastVisible) {
            return me.focusIndex
        }

        return me.followEnd ? count - 1 : Math.min(count - 1, Math.max(0, firstVisible))
    }

    /**
     * @summary Applies one measured row slot height to {@link #geometry} and preserves scroll stability.
     *
     * While {@link #followEnd_} is true, keeps the viewport pinned at the bottom. While false, shifts
     * `scrollTop` by the exact height delta ONLY for rows strictly above {@link #anchorRecordId}, leaving
     * growth below the anchor untouched (0 px visible movement).
     * @param {Number} poolIndex
     * @param {Number} height
     * @protected
     */
    handleRowResize(poolIndex, height) {
        let me       = this,
            store    = me.store,
            recordId = me.slotRecordIds[poolIndex];

        if (!store || !me.geometry || recordId == null || !Number.isFinite(height) || height <= 0) return;

        let logicalIndex = me.#slotLogicalIndices[poolIndex],
            record       = logicalIndex >= 0 ? store.getAt(logicalIndex) : null;

        if (!record || me.toRecordMapKey(me.getRecordId(record)) !== me.toRecordMapKey(recordId)) {
            record       = store.get(recordId);
            logicalIndex = record ? store.indexOf(record) : -1;
            if (logicalIndex < 0) return;
            me.#slotLogicalIndices[poolIndex] = logicalIndex
        }

        let delta = height - me.geometry.heightAt(logicalIndex);

        if (Math.abs(delta) < 0.5) return;

        me.geometry.setHeights(new Map([[recordId, height]]));

        if (me.followEnd) {
            me.scrollTop = me.getMaxScrollTop();
            me.updateSpacerHeights();
            me.syncRovingTabIndex();
            me.syncDomScrollTop(me.scrollTop, true);
            me.checkReachStart();
            return
        }

        let anchorRecord = me.anchorRecordId == null ? null : store.get(me.anchorRecordId),
            anchorIndex  = anchorRecord ? store.indexOf(anchorRecord) : me.geometry.indexAt(me.scrollTop);

        if (anchorIndex >= 0 && logicalIndex < anchorIndex) {
            me.scrollTop = Math.max(0, me.scrollTop + delta);
            me.updateSpacerHeights();
            me.syncRovingTabIndex();
            me.syncDomScrollTop(me.scrollTop)
        } else {
            me.updateSpacerHeights();
            me.syncRovingTabIndex()
        }
    }

    /**
     * @summary Responds to root container viewport height and width changes.
     *
     * On a width change (such as rotating a phone), clears stale old-width measurements in {@link #geometry},
     * re-anchors {@link #scrollTop} to {@link #anchorRecordId}, and re-measures mounted slots cleanly.
     * @param {Number} height
     * @param {Number} width
     * @protected
     */
    handleViewportResize(height, width) {
        let me            = this,
            widthChanged  = Number.isFinite(width) && width > 0 && me.viewportWidth > 0 && Math.abs(width - me.viewportWidth) >= 1,
            heightChanged = Number.isFinite(height) && height > 0 && Math.abs(height - me.viewportHeight) >= 1;

        if (Number.isFinite(height) && height > 0) me.viewportHeight = height;
        if (Number.isFinite(width)  && width  > 0) me.viewportWidth  = width;

        if (widthChanged && me.geometry) {
            if (!me.followEnd && me.anchorRecordId === null) me.captureScrollAnchor();
            me.geometry.clearHeights();
            me.scrollTop = me.followEnd ? me.getMaxScrollTop() : (me.restoreScrollAnchor(), me.scrollTop);

            me.runProgrammaticScroll(async () => {
                await me.createItems();
                if (me.isDestroyed) return;
                me.mounted ? await me.measureMountedSlotsAndAnchor() : await me.syncDomScrollTop(me.scrollTop, me.followEnd)
            });
            return
        }

        if (heightChanged) {
            if (me.followEnd) {
                me.scrollTop = me.getMaxScrollTop();
                me.runProgrammaticScroll(async () => {
                    await me.createItems();
                    await me.syncDomScrollTop(me.scrollTop, true);
                    !me.isDestroyed && me.checkReachStart()
                })
            } else {
                me.createItems().then(() => { !me.isDestroyed && me.checkReachStart() })
            }
        }
    }

    /**
     * @summary Reads transform-immune layout-box rects for all active mounted slots in one main-thread RPC
     * via `Neo.main.DomAccess.getLayoutRect()`, verifies each slot's binding stamp before updating
     * {@link #geometry}, and re-pins {@link #scrollTop}.
     * @returns {Promise<void>}
     * @protected
     */
    async measureMountedSlotsAndAnchor() {
        let me    = this,
            store = me.store;

        if (!me.mounted || me.isDestroyed || !store || !me.geometry) return;

        let seq     = ++me.#measureSequence,
            start   = me.mountedRange[0],
            targets = [];

        for (let p = 0; p < me.slotRecordIds.length; p++) {
            let recordId = me.slotRecordIds[p];

            recordId != null && targets.push({binding: me.#slotBindings[p], poolIndex: p, recordId, slotId: me.getSlotId(p)})
        }

        if (targets.length === 0) {
            await me.syncDomScrollTop(me.scrollTop, me.followEnd);
            return
        }

        let rects;

        try {
            rects = await Neo.main.DomAccess.getLayoutRect({id: targets.map(t => t.slotId), windowId: me.windowId})
        } catch {
            return
        }

        if (me.isDestroyed || !me.mounted || seq !== me.#measureSequence || !me.geometry) return;

        let measured = new Map();

        if (Array.isArray(rects)) {
            for (let i = 0; i < rects.length; i++) {
                let rect   = rects[i],
                    target = targets[i];

                if (
                    rect && Number.isFinite(rect.height) && rect.height > 0
                    && me.#slotBindings[target.poolIndex] === target.binding
                    && me.slotRecordIds[target.poolIndex] === target.recordId
                ) {
                    measured.set(target.recordId, rect.height)
                }
            }
        }

        measured.size > 0 && me.geometry.setHeights(measured);

        if (me.followEnd) {
            me.scrollTop = me.getMaxScrollTop();
            me.updateSpacerHeights();
            me.syncRovingTabIndex();
            await me.syncDomScrollTop(me.scrollTop, true);
            !me.isDestroyed && me.checkReachStart();
            return
        }

        if (start === me.mountedRange[0]) {
            let oldTop = me.scrollTop;

            me.restoreScrollAnchor();
            me.updateSpacerHeights();
            me.syncRovingTabIndex();
            Math.abs(me.scrollTop - oldTop) >= 0.5 && await me.syncDomScrollTop(me.scrollTop, false)
        }
    }

    /**
     * @summary Tracks the record key of the message currently holding live DOM focus (including nested controls
     * inside pooled `MessageView` cards) via `Neo.manager.Focus`, clearing it when focus leaves the list.
     * @param {Object} data
     * @protected
     */
    onFocusChange(data) {
        let me       = this,
            recordId = me.resolveRecordIdFromPath(data?.path),
            nextKey  = recordId != null ? me.toRecordMapKey(recordId) : null,
            changed  = nextKey !== me.#focusedRecordId;

        me.#focusedRecordId = nextKey;

        if (recordId != null) {
            let record = me.store?.get(recordId),
                index  = record ? me.store.indexOf(record) : -1;

            if (index >= 0) {
                me._focusIndex = index;
                me.syncRovingTabIndex(index);
                return
            }
        }

        changed && me.syncRovingTabIndex()
    }

    /**
     * @summary Keyboard navigation across virtualized messages (`ArrowDown`, `ArrowUp`, `Home`, `End`), starting
     * from the event's row or an in-view row and leaving `PageDown` / `PageUp` to native browser paging.
     * @param {Object} data
     * @protected
     */
    onKeyDown(data) {
        let me    = this,
            count = me.store?.getCount() || 0,
            key   = data?.key,
            tag   = data?.path?.[0]?.tagName?.toLowerCase();

        if (
            !count || data?.altKey || data?.ctrlKey || data?.metaKey || data?.shiftKey
            || tag === 'input' || tag === 'select' || tag === 'textarea'
            || !['ArrowDown', 'ArrowUp', 'End', 'Home'].includes(key)
        ) {
            return
        }

        let pathIndex = me.resolveLogicalIndexFromPath(data?.path),
            current   = pathIndex !== null ? pathIndex : me.getVisibleFocusIndex(),
            next      = key === 'ArrowDown' ? Math.min(count - 1, current + 1)
                : key === 'ArrowUp'         ? Math.max(0, current - 1)
                : key === 'Home'            ? 0
                : count - 1;

        if (next !== current || key === 'Home' || key === 'End') me.focusMessage(next);
        else if (next === 0 && key === 'ArrowUp') me.checkReachStart()
    }

    /**
     * @summary Routes `ResizeObserver` deliveries between the list root and active stamped physical row slots,
     * rejecting stale measurements whose binding stamp no longer matches the current occupant.
     * @param {Object} data
     * @protected
     */
    onResize(data) {
        let me     = this,
            id     = data?.id,
            height = Number(data?.borderBoxSize?.blockSize ?? data?.rect?.height ?? data?.contentRect?.height ?? data?.height),
            width  = Number(data?.borderBoxSize?.inlineSize ?? data?.rect?.width ?? data?.contentRect?.width ?? data?.width);

        if (!id) return;

        if (id === me.id) {
            me.handleViewportResize(height, width);
            return
        }

        let parsed = me.parseSlotId(id);

        parsed && me.#slotBindings[parsed.poolIndex] === parsed.binding && me.handleRowResize(parsed.poolIndex, height)
    }

    /**
     * @summary Handles native scroll events using real browser geometry (`scrollTop`, `scrollHeight`, `clientHeight`).
     * Ignores only events that arrived before an in-flight own `scrollTo` reply, skips `createItems()` whenever
     * the mounted range has not changed, and disengages {@link #followEnd_} on any real upward scroll.
     * @param {Object} data
     */
    onScrollCapture(data) {
        super.onScrollCapture(data);

        let me       = this,
            targetId = data?.target?.id;

        if ((targetId !== me.id && targetId !== me.getVdomRoot().id) || me.#pendingScrollTo > 0) return;

        let realTop            = Math.max(0, Number(data.scrollTop) || 0),
            realHeight         = Number(data.scrollHeight ?? data.target?.scrollHeight),
            realClient         = Number(data.clientHeight ?? data.target?.clientHeight ?? me.viewportHeight),
            hasRealExtents     = Number.isFinite(realHeight) && realHeight > 0 && Number.isFinite(realClient) && realClient > 0,
            distanceFromBottom = hasRealExtents ? Math.max(0, realHeight - realClient - realTop) : null,
            contentGrew        = hasRealExtents && me.#lastObservedScrollHeight > 0 && realHeight > me.#lastObservedScrollHeight + 0.5,
            viewportShrank     = hasRealExtents && (
                (me.#lastObservedClientHeight > 0 && realClient < me.#lastObservedClientHeight - 0.5)
                || (me.viewportHeight > 0 && realClient < me.viewportHeight - 0.5)
            ),
            scrolledUpward     = hasRealExtents
                && me.#lastObservedScrollHeight > 0
                && realHeight >= me.#lastObservedScrollHeight
                && realTop < me.#lastObservedScrollTop - 0.5
                && distanceFromBottom > 0;

        me.#lastObservedScrollTop = realTop;
        if (hasRealExtents) {
            me.#lastObservedClientHeight = realClient;
            me.#lastObservedScrollHeight = realHeight
        }

        me.scrollTop = realTop;

        if (distanceFromBottom !== null) {
            if (scrolledUpward) {
                me.followEnd = false
            } else if (me.followEnd && (contentGrew || viewportShrank)) {
                me.scrollTop = me.getMaxScrollTop();
                me.syncDomScrollTop(me.scrollTop, true)
            } else {
                me.followEnd = distanceFromBottom <= me.followEndThreshold
            }
        }

        !me.followEnd && me.captureScrollAnchor();
        me.checkReachStart();

        let range = me.calculateMountedRange(me.store?.getCount() || 0);

        if (range[0] !== me.mountedRange[0] || range[1] !== me.mountedRange[1]) me.createItems();
        else me.syncRovingTabIndex()
    }

    /**
     * @summary Rebuilds rows and restores scroll anchor after Store filtering.
     * @returns {Promise<void>}
     */
    onStoreFilter() {
        return this.onStoreLoad()
    }

    /**
     * @summary Rebuilds bounded pool after Store loads, appends, or prepends, preserving bottom pin or reading anchor.
     * @param {Object} [data] Optional store load payload
     * @returns {Promise<void>}
     */
    onStoreLoad(data) {
        let me = this;

        if (data?.sourceChanged) {
            me.set({anchorOffset: 0, anchorRecordId: null, followEnd: true, scrollTop: 0, unseenCount: 0})
        }

        if (me.followEnd) {
            me.scrollTop = me.getMaxScrollTop();

            return me.runProgrammaticScroll(async () => {
                await me.createItems();
                await me.syncDomScrollTop(me.scrollTop, true);
                !me.isDestroyed && me.checkReachStart()
            })
        }

        if (me.restoreScrollAnchor()) {
            return me.runProgrammaticScroll(async () => {
                await me.createItems();
                await me.syncDomScrollTop(me.scrollTop, false);
                me.mounted && !me.isDestroyed && await me.measureMountedSlotsAndAnchor()
            })
        }

        return me.createItems().then(() => { !me.isDestroyed && me.checkReachStart() })
    }

    /**
     * @summary Distinguishes tail appends (which increment {@link #unseenCount_} when not following) from prepends.
     * @param {Object}   data
     * @param {Object[]} [data.addedItems]
     * @protected
     */
    onStoreMutate(data) {
        let me         = this,
            addedItems = data?.addedItems;

        if (!Array.isArray(addedItems) || addedItems.length === 0 || !me.store || me.followEnd) return;

        let anchorRecord = me.anchorRecordId == null ? null : me.store.get(me.anchorRecordId),
            anchorIndex  = anchorRecord ? me.store.indexOf(anchorRecord) : -1,
            tailAdded    = 0;

        for (const item of addedItems) {
            if (anchorIndex < 0 || me.store.indexOf(item) > anchorIndex) tailAdded++
        }

        if (tailAdded > 0) me.unseenCount = me.unseenCount + tailAdded;
        else me.#reachStartArmed = true
    }

    /**
     * @summary Updates only the single mounted card or plain-text node for a changed record without redrawing
     * sibling rows or serializing the entire mounted pool to the VDom worker.
     * @param {Object} data
     * @param {Object} data.record
     */
    onStoreRecordChange(data) {
        let me        = this,
            store     = me.store,
            record    = data?.record,
            index     = record && store ? store.indexOf(record) : -1,
            recordId  = record ? me.getRecordId(record) : null,
            poolIndex = recordId != null ? me.recordSlotMap.get(me.toRecordMapKey(recordId)) : undefined;

        if (poolIndex === undefined || index < me.mountedRange[0] || index >= me.mountedRange[1]) return;

        let orderIndex = index - me.mountedRange[0],
            rowNode    = me.getVdomRoot().cn?.[orderIndex + 1];

        if (me.itemConfig && me.items?.[poolIndex]) {
            let previous  = me.items[poolIndex],
                component = me.getPooledComponent({
                    extraConfig : {expandedParts: me.expandedParts, ...(me.branches ? {branches: me.branches} : {})},
                    logicalIndex: index,
                    poolIndex,
                    record,
                    silent      : false
                });

            if (component === previous) return;

            if (rowNode) {
                rowNode.cn = component
                    ? [component.createVdomReference()]
                    : [{cls: ['neo-chat-message-row-text'], id: `${me.getSlotId(poolIndex)}__text`, text: me.extractRecordText(record)}];
                me.update()
            }

            return
        }

        if (rowNode?.cn?.[0]) {
            rowNode.cn[0].text = me.extractRecordText(record);
            me.update()
        }
    }

    /**
     * @summary Store emits `load` before `sort`; no second rebuild needed.
     */
    onStoreSort() {}

    /**
     * @summary Follows a record's canonical key change in place across slot map, scroll anchor, focus key,
     * and mounted row VDOM without rebuilding the row or losing focus.
     * @param {Object}        data
     * @param {Object}        [data.item]
     * @param {Number|String} data.newKey
     * @param {Number|String} data.oldKey
     * @protected
     */
    onStoreUpdateKey({newKey, oldKey}) {
        let me = this;

        if (!me.store || oldKey === newKey || me.useInternalId) return;

        let oldMapKey = me.toRecordMapKey(oldKey),
            newMapKey = me.toRecordMapKey(newKey);

        if (me.anchorRecordId != null && me.toRecordMapKey(me.anchorRecordId) === oldMapKey) {
            me.anchorRecordId = newKey
        }

        if (me.#focusedRecordId === oldMapKey) {
            me.#focusedRecordId = newMapKey
        }

        let poolIndex = me.recordSlotMap.get(oldMapKey);

        if (poolIndex === undefined) return;

        me.recordSlotMap.delete(oldMapKey);
        me.recordSlotMap.set(newMapKey, poolIndex);
        me.slotRecordIds[poolIndex] = newKey;

        let logicalIndex = me.#slotLogicalIndices[poolIndex],
            inRange      = logicalIndex >= me.mountedRange[0] && logicalIndex < me.mountedRange[1],
            orderIndex   = logicalIndex - me.mountedRange[0],
            rowNode      = inRange ? me.getVdomRoot().cn?.[orderIndex + 1] : null;

        if (rowNode?.data) {
            rowNode.data.recordId = newKey;
            me.mounted && me.update()
        }
    }

    /**
     * @summary Parses a binding-stamped slot id (`<id>__slot-<poolIndex>-<binding>`).
     * @param {String} nodeId
     * @returns {{binding: Number, poolIndex: Number}|null}
     * @protected
     */
    parseSlotId(nodeId) {
        let prefix = `${this.id}__slot-`;

        if (typeof nodeId !== 'string' || !nodeId.startsWith(prefix)) return null;

        let rest = nodeId.slice(prefix.length),
            dash = rest.indexOf('-');

        if (dash <= 0) return null;

        let poolIndex = Number(rest.slice(0, dash)),
            binding   = Number(rest.slice(dash + 1));

        return Number.isInteger(poolIndex) && poolIndex >= 0 && Number.isInteger(binding) && binding >= 0
            ? {binding, poolIndex}
            : null
    }

    /**
     * @summary Walks a DOM event path and returns the live Store index of the enclosing mounted message row, or `null`.
     * @param {Object[]|null} path
     * @returns {Number|null}
     * @protected
     */
    resolveLogicalIndexFromPath(path) {
        let me       = this,
            recordId = me.resolveRecordIdFromPath(path);

        if (recordId == null || !me.store) return null;

        let record = me.store.get(recordId),
            index  = record ? me.store.indexOf(record) : -1;

        return index >= 0 ? index : null
    }

    /**
     * @summary Walks a DOM event path and returns the live Store record id of the enclosing mounted message row, or `null`.
     * @param {Object[]|null} path
     * @returns {String|Number|null}
     * @protected
     */
    resolveRecordIdFromPath(path) {
        let me = this;

        if (!Array.isArray(path)) return null;

        for (const node of path) {
            let parsed = me.parseSlotId(node?.id);

            if (parsed && me.#slotBindings[parsed.poolIndex] === parsed.binding) {
                let recordId = me.slotRecordIds[parsed.poolIndex];

                if (recordId != null) return recordId
            }
        }

        return null
    }

    /**
     * @summary Repositions {@link #scrollTop} to keep {@link #anchorRecordId} fixed after Store prepends or reflows.
     *
     * Unlike `Neo.list.Buffered`, intentionally preserves the anchor even when previous `scrollTop === 0` so
     * prepending older messages at the top keeps the reader on the exact message they were reading.
     * @returns {Boolean} True when `scrollTop` changed and must be pushed to the DOM.
     * @protected
     */
    restoreScrollAnchor() {
        let me     = this,
            oldTop = me.scrollTop,
            record = me.anchorRecordId == null ? null : me.store?.get(me.anchorRecordId),
            index  = record ? me.store.indexOf(record) : -1;

        me.scrollTop = index > -1
            ? Math.max(0, me.geometry.offsetAt(index) + me.anchorOffset)
            : Math.min(Math.max(0, me.scrollTop), me.getMaxScrollTop());

        return Math.abs(oldTop - me.scrollTop) >= 0.5
    }

    /**
     * @summary Executes an async programmatic scroll sequence while suppressing stale pre-reply scroll events.
     * @param {Function} fn
     * @returns {Promise<*>}
     * @protected
     */
    async runProgrammaticScroll(fn) {
        let me = this;

        me.#pendingScrollTo++;

        try {
            return await fn()
        } finally {
            me.#pendingScrollTo = Math.max(0, me.#pendingScrollTo - 1)
        }
    }

    /**
     * @summary Scrolls to the end of the transcript (even when the tail is unmounted) and enables {@link #followEnd_}.
     * @returns {Promise<void>}
     */
    async scrollToEnd() {
        let me    = this,
            count = me.store?.getCount() || 0;

        me.followEnd   = true;
        me.unseenCount = 0;

        if (count === 0) {
            me.scrollTop = 0;
            return
        }

        me.scrollTop = me.getMaxScrollTop();

        await me.runProgrammaticScroll(async () => {
            await me.createItems();
            await me.syncDomScrollTop(me.scrollTop, true)
        })
    }

    /**
     * @summary Ensures logical row `index` is mounted and scrolled into view; messages taller than the viewport
     * always open at their top edge so the reader can read from line 1 and page down natively.
     * @param {Number} index
     * @returns {Promise<Boolean>}
     */
    async scrollToIndex(index) {
        let me    = this,
            count = me.store?.getCount() || 0;

        if (!Number.isInteger(index) || index < 0 || index >= count) return false;

        let rowTop    = me.geometry.offsetAt(index),
            rowHeight = me.geometry.heightAt(index),
            rowBottom = rowTop + rowHeight,
            nextTop   = me.scrollTop;

        if (rowHeight >= me.viewportHeight || rowTop < me.scrollTop) nextTop = rowTop;
        else if (rowBottom > me.scrollTop + me.viewportHeight) nextTop = Math.max(0, rowBottom - me.viewportHeight);

        let maxTop = me.getMaxScrollTop();

        nextTop = Math.min(Math.max(0, nextTop), maxTop);

        if (index < count - 1 && maxTop - nextTop > me.followEndThreshold) me.followEnd = false;
        else if (index === count - 1 && maxTop - nextTop <= me.followEndThreshold) me.followEnd = true;

        me.scrollTop = nextTop;

        if (!me.followEnd) {
            let record = me.store.getAt(index);

            me.anchorRecordId = record ? me.getRecordId(record) : null;
            me.anchorOffset   = Math.max(0, nextTop - rowTop)
        }

        await me.runProgrammaticScroll(async () => {
            let range = me.calculateMountedRange(count);

            if (range[0] !== me.mountedRange[0] || range[1] !== me.mountedRange[1] || !me.vnodeInitialized) {
                await me.createItems()
            }

            await me.syncDomScrollTop(me.scrollTop, me.followEnd && rowHeight < me.viewportHeight)
        });

        return true
    }

    /**
     * @summary Scrolls to a message by its record id, even when that message is not currently mounted.
     * @param {String|Number} id
     * @returns {Promise<Boolean>}
     */
    async scrollToMessage(id) {
        let me    = this,
            store = me.store;

        if (!store || id == null) return false;

        let record = store.get(id),
            index  = record ? store.indexOf(record) : -1;

        if (index < 0) return false;

        let rowTop = me.geometry.offsetAt(index),
            maxTop = me.getMaxScrollTop(),
            target = Math.min(Math.max(0, rowTop), maxTop);

        me.set({
            anchorOffset  : Math.max(0, target - rowTop),
            anchorRecordId: me.getRecordId(record),
            followEnd     : index === store.getCount() - 1 && (maxTop - target) <= me.followEndThreshold,
            scrollTop     : target
        });

        await me.runProgrammaticScroll(async () => {
            await me.createItems();
            await me.syncDomScrollTop(me.scrollTop, me.followEnd)
        });

        return true
    }

    /**
     * @summary Pushes an App-Worker-computed scroll position to the main-thread DOM element while tracking the
     * in-flight RPC until its reply arrives so only stale pre-reply scroll events are suppressed.
     * @param {Number}  [value=this.scrollTop]
     * @param {Boolean} [pinToBottom=false] When true and the last logical row is mounted, overshoots cleanly so
     *                                      native clamping lands on the exact physical bottom pixel.
     * @returns {Promise<void>}
     * @protected
     */
    syncDomScrollTop(value=this.scrollTop, pinToBottom=false) {
        let me = this;

        if (!me.mounted || me.isDestroyed || !me.mountedRange) return Promise.resolve();

        let count  = me.store?.getCount() || 0,
            atTail = pinToBottom && count > 0 && me.mountedRange[1] >= count,
            target = Math.max(0, Math.round(value)),
            domTop = atTail ? target + 100000 : target;

        me.#pendingScrollTo++;

        return Promise.resolve(Neo.main.DomAccess.scrollTo({
            direction: 'top',
            id       : me.id,
            value    : domTop,
            windowId : me.windowId
        })).catch(() => {}).finally(() => {
            me.#pendingScrollTo = Math.max(0, me.#pendingScrollTo - 1)
        })
    }

    /**
     * @summary Keeps `tabIndex="0"` on an in-view mounted row and marks offscreen unfocused buffer rows `inert`
     * without triggering VDOM updates when nothing visible changed.
     * @param {Number|null} [explicitIndex=null]
     * @protected
     */
    syncRovingTabIndex(explicitIndex=null) {
        let me    = this,
            count = me.store?.getCount() || 0;

        if (!me.itemsFocusable || count === 0) return;

        let {firstVisible, lastVisible} = me.getVisibleBounds(),
            desired                     = explicitIndex !== null ? explicitIndex : me.getVisibleFocusIndex(),
            cn                          = me.getVdomRoot()?.cn,
            changed                     = false;

        me.#rovingTabIndex = desired;

        if (Array.isArray(cn)) {
            for (let i = 1; i < cn.length - 1; i++) {
                let rowNode  = cn[i],
                    rowIndex = rowNode?.data?.logicalIndex;

                if (rowIndex !== undefined) {
                    let rowKey    = rowNode?.data?.recordId != null ? me.toRecordMapKey(rowNode.data.recordId) : null,
                        nextTab   = rowIndex === desired ? 0 : -1,
                        nextInert = (rowIndex < firstVisible || rowIndex > lastVisible)
                            && rowKey !== me.#focusedRecordId
                            && rowIndex !== desired;

                    if (rowNode.tabIndex !== nextTab) {
                        rowNode.tabIndex = nextTab;
                        changed          = true
                    }

                    if (nextInert && !rowNode.inert) {
                        rowNode.inert = true;
                        changed       = true
                    } else if (!nextInert && rowNode.inert) {
                        delete rowNode.inert;
                        changed = true
                    }
                }
            }
        }

        return changed && me.vnodeInitialized ? me.promiseUpdate() : Promise.resolve()
    }

    /**
     * @summary Registers the list root and every active stamped physical slot with `Neo.main.addon.ResizeObserver`,
     * unregistering any departed or recycled stamped ids.
     * @returns {Promise<void>}
     * @protected
     */
    async syncSlotObservers() {
        let me = this;

        if (!me.mounted || me.isDestroyed) return;

        let {id, windowId} = me,
            ResizeObserver = await Neo.currentWorker?.getAddon?.('ResizeObserver', windowId);

        if (!ResizeObserver || !me.mounted || me.isDestroyed) return;

        if (me.#observedWindowId && me.#observedWindowId !== windowId && me.#observedIds.size > 0) {
            me.unregisterAllObservers()
        }

        me.#observedWindowId = windowId;

        let desired = new Set([id]);

        for (let p = 0; p < me.slotRecordIds.length; p++) {
            me.slotRecordIds[p] != null && desired.add(me.getSlotId(p))
        }

        for (const observedId of [...me.#observedIds]) {
            if (!desired.has(observedId)) {
                ResizeObserver.unregister({componentId: id, id: observedId, windowId});
                me.#observedIds.delete(observedId)
            }
        }

        for (const targetId of desired) {
            if (!me.#observedIds.has(targetId)) {
                me.#observedIds.add(targetId);
                ResizeObserver.register({componentId: id, id: targetId, windowId})
            }
        }
    }

    /**
     * @param {String|Number|null} recordId
     * @returns {String}
     * @protected
     */
    toRecordMapKey(recordId) {
        return String(recordId)
    }

    /**
     * @summary Unregisters the list root and all mounted slot targets from `ResizeObserver`.
     * @protected
     */
    unregisterAllObservers() {
        let me = this;

        if (me.#observedIds.size === 0) return;

        let {id}     = me,
            windowId = me.#observedWindowId || me.windowId,
            ids      = [...me.#observedIds];

        me.#observedIds.clear();
        me.#observedWindowId = null;

        Neo.currentWorker?.getAddon?.('ResizeObserver', windowId)?.then(ResizeObserver => {
            if (!ResizeObserver) return;
            for (const targetId of ids) ResizeObserver.unregister({componentId: id, id: targetId, windowId})
        }).catch(() => {})
    }

    /**
     * @summary Focuses the message at logical Store index or record.
     * @param {Number|Object} value
     * @returns {Promise<void>}
     */
    async updateItemFocus(value) {
        let me    = this,
            index = Neo.isNumber(value) ? value : me.store?.indexOf(value);

        Number.isInteger(index) && index >= 0 && await me.focusMessage(index)
    }

    /**
     * @summary Updates only the top and bottom spacer heights in VDOM without recreating pooled row slots.
     * @protected
     */
    updateSpacerHeights() {
        let me = this,
            cn = me.getVdomRoot()?.cn;

        if (!cn || cn.length < 2 || !me.geometry) return;

        let topHeight    = Math.max(0, Math.round(me.geometry.offsetAt(me.mountedRange[0]))),
            bottomHeight = Math.max(0, Math.round(me.geometry.totalHeight - me.geometry.offsetAt(me.mountedRange[1]))),
            topNode      = cn[0],
            bottomNode   = cn[cn.length - 1],
            changed      = false;

        if (topNode?.style && topNode.style.height !== `${topHeight}px`) {
            topNode.style.height = `${topHeight}px`;
            changed              = true
        }

        if (bottomNode?.style && bottomNode.style.height !== `${bottomHeight}px`) {
            bottomNode.style.height = `${bottomHeight}px`;
            changed                 = true
        }

        changed && me.update()
    }
}

export default Neo.setupClass(MessageRows);
