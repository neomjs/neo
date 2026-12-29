import ComponentList  from '../list/Component.mjs';
import RowGeometry    from '../grid/RowGeometry.mjs';
import TreeBuilder    from '../util/vdom/TreeBuilder.mjs';
import VNodeUtil      from '../util/VNode.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

/**
 * @summary Variable-height, Store-bound virtualized message list backed by {@link Neo.grid.RowGeometry} and
 * per-row {@link Neo.main.addon.ResizeObserver} measurement.
 *
 * Mounts only the messages intersecting the viewport plus {@link #bufferRowRange} rows on either side between
 * two `role="presentation"` spacer items. Row heights are measured live via `ResizeObserver` on each mounted
 * physical slot and fed into `RowGeometry` in O(N) `Float64Array` offset passes, while `scrollTop` anchor
 * compensation keeps the top visible message pinned within 1 px across streaming tail growth, prepended history
 * batches whose measured heights differ from the estimate, and viewport width changes.
 *
 * Follow-end state (`followEnd_`) is decided strictly from real browser scroll geometry (`scrollTop`,
 * `scrollHeight`, `clientHeight`) — never from estimated spacer heights — preventing scroll-echo feedback loops.
 *
 * @class Neo.chat.MessageRows
 * @extends Neo.list.Component
 */
class MessageRows extends ComponentList {
    /**
     * Fires when the scroll position enters the top threshold zone (`scrollTop <= reachStartThreshold`) so a
     * parent container can prepend older history messages.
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
         * @member {Set<String>|null} expandedParts={[isDescriptor]:true,blueprint:false,value:null}
         */
        expandedParts: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : null
        },
        /**
         * True while the list stays pinned to the end and follows a growing or appended message.
         * Turns false on a real upward scroll away from the bottom and true again on reaching the bottom.
         * @member {Boolean} followEnd_={[isDescriptor]:true,blueprint:false,value:true}
         * @reactive
         */
        followEnd_: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : true
        },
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
         * Component config or factory for one pooled row. Falls back to a plain-text message row when null.
         * @member {Object|Function|null} itemConfig=null
         */
        itemConfig: null,
        /**
         * Defaults merged below every first-created pooled row component.
         * @member {Object|null} itemDefaults=null
         */
        itemDefaults: null,
        /**
         * Distance in px from the top edge that triggers {@link #event:reachStart}.
         * @member {Number} reachStartThreshold=120
         */
        reachStartThreshold: 120,
        /**
         * Property through which a pooled component receives its current Store record.
         * @member {String} recordProperty='record'
         */
        recordProperty: 'record',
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
         * @member {Number} unseenCount_={[isDescriptor]:true,blueprint:false,value:0}
         * @reactive
         */
        unseenCount_: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : 0
        },
        /**
         * Key message rows by canonical Store record id so scroll anchors and RowGeometry survive record hydration.
         * @member {Boolean} useInternalId=false
         */
        useInternalId: false,
        /**
         * @member {Object} _vdom
         */
        _vdom: {
            'aria-live'           : 'off',
            cn                    : [],
            'data-neo-worker-keys': 'ArrowDown ArrowUp End Home PageDown PageUp',
            role                  : 'log',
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
     * Physical slot index → current logical record key.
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
     * Latest App-Worker-dispatched `scrollTop` target awaiting browser scroll echo.
     * @member {Number} #latestProgrammaticTarget=0
     * @private
     */
    #latestProgrammaticTarget = 0
    /**
     * Monotonic stamp preventing stale async rect measurements from clobbering newer geometry passes.
     * @member {Number} #measureSequence=0
     * @private
     */
    #measureSequence = 0
    /**
     * Monotonic assignment stamp across slot rebinds.
     * @member {Number} #nextSlotBinding=0
     * @private
     */
    #nextSlotBinding = 0
    /**
     * Currently registered ResizeObserver DOM target ids (list root + mounted slots).
     * @member {Set<String>} #observedIds
     * @private
     */
    #observedIds = new Set()
    /**
     * True while an App-Worker-initiated bottom-pinned scroll is awaiting its clamped DOM echo.
     * @member {Boolean} #programmaticBottomPending=false
     * @private
     */
    #programmaticBottomPending = false
    /**
     * Last known `scrollTop` right before a programmatic jump so stale pre-jump scroll echoes can be discarded
     * without ignoring an immediate genuine user scroll near the new destination.
     * @member {Number} #preJumpScrollTop=0
     * @private
     */
    #preJumpScrollTop = 0
    /**
     * True between starting a programmatic jump/re-anchor and receiving its matching DOM scroll echo.
     * Prevents spacer-mutation scroll clamping during `await createItems()` from looking like user scrolling.
     * @member {Boolean} #programmaticInFlight=false
     * @private
     */
    #programmaticInFlight = false
    /**
     * Recent programmatic scroll targets awaiting native echo so rapid multi-row compensations never trigger false user-scroll interrupts.
     * @member {Set<Number>} #programmaticTargets
     * @private
     */
    #programmaticTargets = new Set()
    /**
     * Timestamp until which echoes matching {@link ##programmaticTargets} are classified as programmatic.
     * @member {Number} #programmaticScrollUntil=0
     * @private
     */
    #programmaticScrollUntil = 0
    /**
     * Prevents repeated `reachStart` emissions while resting inside the top threshold zone.
     * @member {Boolean} #reachStartArmed=true
     * @private
     */
    #reachStartArmed = true
    /**
     * Current assignment identity for each mounted physical slot.
     * @member {Number[]} #slotBindings=[]
     * @private
     */
    #slotBindings = []
    /**
     * Store `mutate` listener reference bound for prepend/append classification.
     * @member {Object|null} #storeMutateListener=null
     * @private
     */
    #storeMutateListener = null

    /**
     * @summary Initializes {@link #geometry}, {@link #expandedParts}, and DOM resize/keyboard listeners.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        Object.assign(me, {
            expandedParts : me.expandedParts ?? new Set(),
            viewportHeight: Number.isFinite(me.height) && me.height > 0 ? me.height : 400,
            viewportWidth : Number.isFinite(me.width)  && me.width  > 0 ? me.width  : 0
        });

        me.geometry = Neo.create(RowGeometry, {
            estimate   : me.estimatedItemHeight,
            getRecordId: record => me.getRecordId(record),
            store      : me.store
        });

        me.addDomListeners([{
            keydown: me.onKeyDown,
            scope  : me
        }, {
            resize: me.onResize,
            scope : me
        }])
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

        if (me.geometry) {
            me.geometry.estimate = value
        }

        me.isConstructed && me.createItems()
    }

    /**
     * @summary Resets {@link #unseenCount_} whenever the list returns to following the end.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetFollowEnd(value, oldValue) {
        if (value && this.unseenCount !== 0) {
            this.unseenCount = 0
        }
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

        if (oldValue !== undefined) {
            if (value) {
                if (me.hasNavigator && Neo.main?.addon?.Navigator) {
                    Neo.main.addon.Navigator.unsubscribe(me.navigator);
                    me.hasNavigator = false
                }

                me.syncSlotObservers();

                if (me.followEnd && me.store?.getCount() > 0) {
                    me.scrollToEnd()
                }
            } else {
                me.unregisterAllObservers()
            }
        }
    }

    /**
     * @summary Resets geometry, pool mappings, and scroll state when switching Stores (e.g. changing sessions).
     * @param {Neo.data.Store|null} value
     * @param {Neo.data.Store|null} oldValue
     * @protected
     */
    afterSetStore(value, oldValue) {
        let me = this;

        if (oldValue && me.#storeMutateListener) {
            oldValue.un(me.#storeMutateListener)
        }

        me.recordSlotMap.clear();

        Object.assign(me, {
            anchorOffset  : 0,
            anchorRecordId: null,
            mountedRange  : [0, 0],
            scrollTop     : 0,
            slotRecordIds : []
        });

        me.#latestProgrammaticTarget = 0;
        me.#measureSequence++;
        me.clearProgrammaticScroll();
        me.#reachStartArmed          = true;
        me.#slotBindings             = [];

        if (me.geometry) {
            me.geometry.store = value
        }

        if (value) {
            me.#storeMutateListener = {
                mutate: me.onStoreMutate,
                scope : me
            };
            value.on(me.#storeMutateListener)
        } else {
            me.#storeMutateListener = null
        }

        me.unseenCount = 0;

        if (oldValue && value) {
            me.followEnd = true
        }

        super.afterSetStore(value, oldValue);

        if (!value && me.isConstructed) {
            me.trimComponentPool(0);
            me.getVdomRoot().cn = [];
            me.update()
        }
    }

    /**
     * @summary Arms programmatic scroll-echo suppression before a jump or re-anchor VDOM update so spacer height
     * changes during `createItems()` cannot emit a stale scroll event that overrides the destination.
     * @param {Number}  value
     * @param {Boolean} [pinToBottom=false]
     * @protected
     */
    armProgrammaticScroll(value, pinToBottom=false) {
        let me = this;

        if (!me.mounted) {
            return
        }

        let target = Math.max(0, Math.round(value));

        if (!me.#programmaticInFlight) {
            me.#preJumpScrollTop = me.#latestProgrammaticTarget || me.scrollTop
        }

        me.#latestProgrammaticTarget = target;
        me.#programmaticInFlight     = true;

        if (pinToBottom) {
            me.#programmaticBottomPending = true
        }

        me.#programmaticTargets.add(target);

        if (me.#programmaticTargets.size > 16) {
            let oldest = me.#programmaticTargets.values().next().value;

            me.#programmaticTargets.delete(oldest)
        }

        me.#programmaticScrollUntil = Date.now() + 300
    }

    /**
     * @summary Maps mounted logical records `[start, start + poolSize)` onto invariant physical slots `[0 .. poolSize - 1]`.
     * @param {Object}   options
     * @param {Number}   options.poolSize
     * @param {Object[]} options.records
     * @param {Number}   options.start
     * @returns {Object[]}
     * @protected
     */
    assignPoolSlots({poolSize, records, start}) {
        let me          = this,
            previous    = me.slotRecordIds,
            bindings    = me.#slotBindings,
            assignments = records.slice(0, poolSize).map((record, poolIndex) => ({
                logicalIndex: start + poolIndex,
                poolIndex,
                record
            }));

        me.recordSlotMap = new Map();
        me.slotRecordIds = Array(poolSize).fill(null);
        bindings.length  = assignments.length;

        assignments.forEach(item => {
            let recordId    = me.getRecordId(item.record),
                {poolIndex} = item;

            if (!bindings[poolIndex] || previous[poolIndex] !== recordId) {
                bindings[poolIndex] = ++me.#nextSlotBinding
            }

            me.recordSlotMap.set(me.toRecordMapKey(recordId), poolIndex);
            me.slotRecordIds[poolIndex] = recordId
        });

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
     * @summary Computes the bounded logical range `[start, endExclusive]` covering the viewport plus buffer.
     * @param {Number} count
     * @returns {Number[]}
     * @protected
     */
    calculateMountedRange(count) {
        let me = this;

        if (count === 0) {
            return [0, 0]
        }

        let geometry     = me.geometry,
            buffer       = me.bufferRowRange,
            firstVisible = geometry.indexAt(me.scrollTop),
            lastVisible  = geometry.indexAt(me.scrollTop + me.viewportHeight),
            desiredStart = Math.max(0, firstVisible - buffer),
            desiredEnd   = Math.min(count, lastVisible + 1 + buffer),
            [start, end] = me.mountedRange,
            maxPool      = (lastVisible - firstVisible + 1) + 2 * buffer + 2,
            margin       = Math.min(buffer, 1);

        if (
            start >= end
            || end > count
            || (end - start) > maxPool
            || (start > 0 && firstVisible < start + margin)
            || (end < count && lastVisible >= end - margin)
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
     * @summary Clears pending programmatic scroll-echo tracking state.
     * @protected
     */
    clearProgrammaticScroll() {
        let me = this;

        me.#programmaticBottomPending = false;
        me.#programmaticInFlight      = false;
        me.#programmaticTargets.clear();
        me.#programmaticScrollUntil   = 0
    }

    /**
     * @summary Rebuilds the bounded mounted row pool between variable-height top and bottom spacers.
     * @param {Boolean} [silent=false]
     * @returns {Promise<*>}
     */
    createItems(silent=false) {
        let me    = this,
            store = me.store;

        if (!store || !me.geometry) {
            return Promise.resolve()
        }

        let count  = store.getCount(),
            maxTop = me.getMaxScrollTop();

        me.scrollTop = me.followEnd
            ? maxTop
            : Math.min(Math.max(0, me.scrollTop), maxTop);

        let range        = me.calculateMountedRange(count),
            poolSize     = range[1] - range[0],
            records      = [],
            topHeight    = me.geometry.offsetAt(range[0]),
            bottomHeight = Math.max(0, me.geometry.totalHeight - me.geometry.offsetAt(range[1]));

        for (let index = range[0]; index < range[1]; index++) {
            records.push(store.getAt(index))
        }

        me.trimComponentPool(poolSize);

        let assignments = me.assignPoolSlots({poolSize, records, start: range[0]}),
            vdom        = me.getVdomRoot();

        me.mountedRange = range;
        vdom.cn         = count > 0
            ? [
                me.createSpacer('top', topHeight),
                ...assignments.map(item => me.createPooledItem(item)),
                me.createSpacer('bottom', bottomHeight)
            ]
            : [];

        if (!me.followEnd && me.anchorRecordId === null && count > 0) {
            me.captureScrollAnchor()
        }

        if (silent || !me.vnodeInitialized) {
            return Promise.resolve()
        }

        return me.promiseUpdate().then(data => {
            if (me.mounted && !me.isDestroyed) {
                me.syncSlotObservers();

                let hasUnmeasured = me.slotRecordIds.some(
                    recordId => recordId !== null && recordId !== undefined && !me.geometry?.hasHeight(recordId)
                );

                hasUnmeasured && me.measureMountedSlotsAndAnchor()
            }
            me.fire('createItems');

            return data
        })
    }

    /**
     * @summary Creates one semantic message `<li>` wrapping a physical pool slot.
     * @param {Object} item `{record, logicalIndex, poolIndex}`
     * @returns {Object}
     * @protected
     */
    createPooledItem({record, logicalIndex, poolIndex}) {
        let me          = this,
            recordId    = me.getRecordId(record),
            content     = me.createRowContent({logicalIndex, poolIndex, record}),
            activeIndex = Neo.isNumber(me.focusIndex) ? me.focusIndex : me.mountedRange[0],
            tabIndex    = me.itemsFocusable ? (logicalIndex === activeIndex ? 0 : -1) : undefined;

        return {
            'aria-posinset': logicalIndex + 1,
            'aria-setsize' : me.store.getCount(),
            cls            : [me.itemCls],
            cn             : Array.isArray(content) ? content : [content],
            data           : {
                logicalIndex,
                poolIndex,
                recordId,
                slotBinding: me.#slotBindings[poolIndex]
            },
            id  : me.getSlotId(poolIndex),
            role: 'article',
            tabIndex,
            tag : me.itemTagName
        }
    }

    /**
     * @summary Renders either the pooled component configured by {@link #itemConfig} or a plain-text fallback row.
     * @param {Object} options
     * @param {Number} options.logicalIndex
     * @param {Number} options.poolIndex
     * @param {Object} options.record
     * @returns {Object[]|Object|String}
     * @protected
     */
    createRowContent({logicalIndex, poolIndex, record}) {
        let me = this;

        if (!me.itemConfig) {
            return [{
                cls : ['neo-chat-message-row-text'],
                text: me.extractRecordText(record)
            }]
        }

        let component = me.getPooledComponent({logicalIndex, poolIndex, record});

        return component ? [component.createVdomReference()] : [{
            cls : ['neo-chat-message-row-text'],
            text: me.extractRecordText(record)
        }]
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

        if (me.geometry && !me.geometry.isDestroyed) {
            me.geometry.destroy()
        }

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
        if (!record) {
            return ''
        }

        if (Array.isArray(record.parts)) {
            return record.parts
                .filter(part => part && typeof part.text === 'string' && part.text.length > 0)
                .map(part => part.text)
                .join('\n')
        }

        if (typeof record.text === 'string') {
            return record.text
        }

        let value = record[this.displayField];

        return value === undefined || value === null ? '' : String(value)
    }

    /**
     * @summary Mounts, scrolls to, and focuses the message at `index` so keyboard navigation reaches every message.
     * @param {Number} index
     * @returns {Promise<Boolean>}
     */
    async focusMessage(index) {
        let me    = this,
            count = me.store?.getCount() || 0;

        if (!Number.isInteger(index) || index < 0 || index >= count) {
            return false
        }

        me._focusIndex = index;

        await me.scrollToIndex(index);

        let record = me.store?.getAt(index),
            slot   = record ? me.recordSlotMap.get(me.toRecordMapKey(me.getRecordId(record))) : undefined;

        if (slot !== undefined && me.mounted) {
            let slotId = me.getSlotId(slot);

            Neo.main.DomAccess.focus({id: slotId, windowId: me.windowId})
        }

        return slot !== undefined
    }

    /**
     * @summary Returns the logical record key for a slot id, logical id, or event node.
     * @param {Object|String} nodeOrId
     * @returns {String|Number|null}
     */
    getItemRecordId(nodeOrId) {
        if (nodeOrId?.data?.recordId !== undefined) {
            return nodeOrId.data.recordId
        }

        if (typeof nodeOrId !== 'string') {
            return null
        }

        let me         = this,
            slotPrefix = `${me.id}__slot-`;

        if (nodeOrId.startsWith(slotPrefix)) {
            let value = me.slotRecordIds[Number(nodeOrId.slice(slotPrefix.length))];

            return value === undefined ? null : value
        }

        return super.getItemRecordId(nodeOrId)
    }

    /**
     * @summary Maximum scroll offset from {@link #geometry}'s current total height.
     * @returns {Number}
     * @protected
     */
    getMaxScrollTop() {
        let me = this;

        return Math.max(0, (me.geometry?.totalHeight || 0) - me.viewportHeight)
    }

    /**
     * @summary Creates or recycles the pooled component instance assigned to `poolIndex`.
     * @param {Object} options
     * @param {Number} options.logicalIndex
     * @param {Number} options.poolIndex
     * @param {Object} options.record
     * @returns {Neo.component.Base|null}
     * @protected
     */
    getPooledComponent({logicalIndex, poolIndex, record}) {
        let me        = this,
            component = me.items?.[poolIndex],
            config    = typeof me.itemConfig === 'function' ? me.itemConfig({
                component,
                expandedParts: me.expandedParts,
                list         : me,
                logicalIndex,
                poolIndex,
                record
            }) : me.itemConfig;

        if (!config || Neo.typeOf(config) !== 'Object') {
            component && me.retirePooledComponents([component]);
            me.items && delete me.items[poolIndex];
            return null
        }

        config = {
            ...config,
            expandedParts      : me.expandedParts,
            [me.recordProperty]: record
        };

        if (component && typeof config.module === 'function' && !(component instanceof config.module)) {
            me.retirePooledComponents([component]);
            delete me.items[poolIndex];
            component = null
        }

        if (component) {
            let update = {...config};

            delete update.appName;
            delete update.className;
            delete update.id;
            delete update.module;
            delete update.ntype;
            delete update.parentId;
            delete update.windowId;

            component.set(update, true)
        } else {
            me.items ??= [];
            component = me.items[poolIndex] = Neo.create({
                ...(me.itemDefaults || {}),
                ...config,
                appName : me.appName,
                id      : me.getComponentId(poolIndex),
                parentId: me.id,
                theme   : me.theme,
                windowId: me.windowId
            })
        }

        me.updateDepth = Math.max(me.updateDepth, 1 + TreeBuilder.getComponentDepth(component));
        me.denseUpdate = true;

        return component
    }

    /**
     * @summary Returns the stable DOM id of physical pool slot `poolIndex`.
     * @param {Number} poolIndex
     * @returns {String}
     * @protected
     */
    getSlotId(poolIndex) {
        return `${this.id}__slot-${poolIndex}`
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

        if (!store || !me.geometry || recordId === null || recordId === undefined || !Number.isFinite(height) || height <= 0) {
            return
        }

        let logicalIndex = me.mountedRange[0] + poolIndex,
            record       = store.getAt(logicalIndex);

        if (!record || me.toRecordMapKey(me.getRecordId(record)) !== me.toRecordMapKey(recordId)) {
            return
        }

        let oldHeight = me.geometry.heightAt(logicalIndex),
            delta     = height - oldHeight;

        if (Math.abs(delta) < 0.5) {
            return
        }

        me.geometry.setHeights(new Map([[recordId, height]]));

        if (me.followEnd) {
            me.scrollTop = me.getMaxScrollTop();
            me.updateSpacerHeights();
            me.syncDomScrollTop(me.scrollTop, true);
            return
        }

        let anchorRecord = me.anchorRecordId === null ? null : store.get(me.anchorRecordId),
            anchorIndex  = anchorRecord ? store.indexOf(anchorRecord) : me.geometry.indexAt(me.scrollTop);

        if (anchorIndex >= 0 && logicalIndex < anchorIndex) {
            me.scrollTop = Math.max(0, me.scrollTop + delta);
            me.updateSpacerHeights();
            me.syncDomScrollTop(me.scrollTop)
        } else {
            me.updateSpacerHeights()
        }
    }

    /**
     * @summary Responds to root container viewport height and width changes.
     *
     * On a width change (such as rotating a phone), clears stale old-width measurements in {@link #geometry},
     * preserves any same-frame measurements already observed at the new width, re-anchors {@link #scrollTop}
     * to {@link #anchorRecordId}, and rebuilds spacers without losing the reader's position.
     * @param {Number} height
     * @param {Number} width
     * @protected
     */
    handleViewportResize(height, width) {
        let me            = this,
            widthChanged  = Number.isFinite(width) && width > 0 && me.viewportWidth > 0 && Math.abs(width - me.viewportWidth) >= 1,
            heightChanged = Number.isFinite(height) && height > 0 && Math.abs(height - me.viewportHeight) >= 1;

        if (Number.isFinite(height) && height > 0) {
            me.viewportHeight = height
        }

        if (Number.isFinite(width) && width > 0) {
            me.viewportWidth = width
        }

        if (widthChanged && me.geometry) {
            if (!me.followEnd && me.anchorRecordId === null) {
                me.captureScrollAnchor()
            }

            me.geometry.clearHeights();

            if (me.followEnd) {
                me.scrollTop = me.getMaxScrollTop()
            } else {
                me.restoreScrollAnchor()
            }

            me.createItems().then(() => {
                if (me.mounted && !me.isDestroyed) {
                    me.measureMountedSlotsAndAnchor()
                } else {
                    me.syncDomScrollTop(me.scrollTop, me.followEnd)
                }
            });
            return
        }

        if (heightChanged) {
            if (me.followEnd) {
                me.scrollTop = me.getMaxScrollTop();
                me.createItems().then(() => {
                    me.syncDomScrollTop(me.scrollTop, true)
                })
            } else {
                me.createItems()
            }
        }
    }

    /**
     * @summary Reads real bounding rects for all currently mounted slots in one main-thread RPC, updates
     * {@link #geometry}, and re-pins {@link #scrollTop} to the bottom or {@link #anchorRecordId}.
     * @returns {Promise<void>}
     * @protected
     */
    async measureMountedSlotsAndAnchor() {
        let me    = this,
            store = me.store;

        if (!me.mounted || me.isDestroyed || !store || !me.geometry) {
            return
        }

        let seq     = ++me.#measureSequence,
            poolLen = me.mountedRange[1] - me.mountedRange[0];

        if (poolLen <= 0) {
            me.syncDomScrollTop(me.scrollTop, me.followEnd);
            return
        }

        let start     = me.mountedRange[0],
            slotIds   = Array.from({length: poolLen}, (_, i) => me.getSlotId(i)),
            recordIds = slotIds.map((_, i) => me.slotRecordIds[i]),
            rects;

        try {
            rects = await Neo.main.DomAccess.getBoundingClientRect({
                id      : slotIds,
                windowId: me.windowId
            })
        } catch {
            return
        }

        if (me.isDestroyed || !me.mounted || seq !== me.#measureSequence || !me.geometry) {
            return
        }

        let measured = new Map();

        if (Array.isArray(rects)) {
            for (let i = 0; i < rects.length; i++) {
                let rect     = rects[i],
                    recordId = recordIds[i];

                if (
                    rect
                    && Number.isFinite(rect.height)
                    && rect.height > 0
                    && recordId !== null
                    && recordId !== undefined
                    && me.slotRecordIds[i] === recordId
                ) {
                    measured.set(recordId, rect.height)
                }
            }
        }

        if (measured.size > 0) {
            me.geometry.setHeights(measured)
        }

        if (me.followEnd) {
            me.scrollTop = me.getMaxScrollTop();
            me.updateSpacerHeights();
            me.syncDomScrollTop(me.scrollTop, true);
            return
        }

        // Keep anchor pinned cleanly after newly measured rows settle in geometry.
        if (start === me.mountedRange[0]) {
            let oldTop = me.scrollTop;

            me.restoreScrollAnchor();
            me.updateSpacerHeights();

            if (Math.abs(me.scrollTop - oldTop) >= 0.5 || me.#programmaticTargets.size > 0) {
                me.syncDomScrollTop(me.scrollTop, false)
            }
        }
    }

    /**
     * @summary Keyboard navigation across virtualized messages (`ArrowDown`, `ArrowUp`, `Home`, `End`, `PageDown`, `PageUp`).
     * @param {Object} data
     * @protected
     */
    onKeyDown(data) {
        let me    = this,
            store = me.store,
            count = store?.getCount() || 0,
            key   = data?.key,
            tag   = data?.path?.[0]?.tagName?.toLowerCase();

        if (
            !count
            || data?.altKey || data?.ctrlKey || data?.metaKey || data?.shiftKey
            || tag === 'input' || tag === 'select' || tag === 'textarea'
            || !['ArrowDown', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp'].includes(key)
        ) {
            return
        }

        let current = Neo.isNumber(me.focusIndex) ? me.focusIndex : me.mountedRange[0],
            next    = key === 'ArrowDown' ? Math.min(count - 1, current + 1)
                : key === 'ArrowUp'   ? Math.max(0, current - 1)
                : key === 'Home'      ? 0
                : key === 'End'       ? count - 1
                : key === 'PageDown'  ? Math.min(count - 1, me.geometry.indexAt(me.geometry.offsetAt(current) + me.viewportHeight))
                : Math.max(0, me.geometry.indexAt(Math.max(0, me.geometry.offsetAt(current) - me.viewportHeight)));

        if (next !== current || key === 'Home' || key === 'End') {
            me.focusMessage(next)
        }
    }

    /**
     * @summary Routes `ResizeObserver` deliveries between the list root and mounted physical row slots.
     * @param {Object} data
     * @protected
     */
    onResize(data) {
        let me     = this,
            id     = data?.id,
            height = Number(data?.borderBoxSize?.blockSize ?? data?.rect?.height ?? data?.contentRect?.height ?? data?.height),
            width  = Number(data?.borderBoxSize?.inlineSize ?? data?.rect?.width ?? data?.contentRect?.width ?? data?.width);

        if (!id) {
            return
        }

        if (id === me.id) {
            me.handleViewportResize(height, width);
            return
        }

        let slotPrefix = `${me.id}__slot-`;

        if (id.startsWith(slotPrefix)) {
            let poolIndex = Number(id.slice(slotPrefix.length));

            if (Number.isInteger(poolIndex) && poolIndex >= 0) {
                me.handleRowResize(poolIndex, height)
            }
        }
    }

    /**
     * @summary Handles native scroll events using real browser geometry (`scrollTop`, `scrollHeight`, `clientHeight`).
     * @param {Object} data
     */
    onScrollCapture(data) {
        super.onScrollCapture(data);

        let me       = this,
            targetId = data?.target?.id;

        if (targetId !== me.id && targetId !== me.getVdomRoot().id) {
            return
        }

        let realTop            = Math.max(0, Number(data.scrollTop) || 0),
            realHeight         = Number(data.scrollHeight ?? data.target?.scrollHeight),
            realClient         = Number(data.clientHeight ?? data.target?.clientHeight ?? me.viewportHeight),
            hasRealExtents     = Number.isFinite(realHeight) && realHeight > 0 && Number.isFinite(realClient) && realClient > 0,
            distanceFromBottom = hasRealExtents ? Math.max(0, realHeight - realClient - realTop) : null;

        if (me.#programmaticInFlight && Date.now() <= me.#programmaticScrollUntil) {
            let matchesLatest = Math.abs(realTop - me.#latestProgrammaticTarget) <= 2,
                matchesBottom = distanceFromBottom !== null && distanceFromBottom <= me.followEndThreshold
                    && (me.followEnd || me.#programmaticBottomPending),
                matchesPreJump = Math.abs(me.#preJumpScrollTop - me.#latestProgrammaticTarget) > me.viewportHeight
                    && Math.abs(realTop - me.#preJumpScrollTop) <= Math.max(me.viewportHeight * 4, 2000),
                matchesQueued  = matchesLatest || matchesBottom || matchesPreJump;

            if (!matchesQueued) {
                for (const target of me.#programmaticTargets) {
                    if (Math.abs(realTop - target) <= 2) {
                        matchesQueued = true;
                        break
                    }
                }
            }

            if (matchesQueued) {
                if (matchesLatest || (matchesBottom && me.followEnd)) {
                    me.clearProgrammaticScroll();
                    me.scrollTop = realTop;
                    me.createItems()
                }
                return
            }

            // Genuine user scroll away from both the pending targets and the pre-jump region.
            me.clearProgrammaticScroll()
        } else if (me.#programmaticInFlight || me.#programmaticTargets.size > 0) {
            me.clearProgrammaticScroll()
        }

        me.scrollTop = realTop;

        if (distanceFromBottom !== null) {
            me.followEnd = distanceFromBottom <= me.followEndThreshold
        }

        if (!me.followEnd) {
            me.captureScrollAnchor()
        }

        if (me.store?.getCount() > 0) {
            if (realTop <= me.reachStartThreshold && me.#reachStartArmed) {
                me.#reachStartArmed = false;
                me.fire('reachStart', {component: me})
            } else if (realTop > me.reachStartThreshold) {
                me.#reachStartArmed = true
            }
        }

        me.createItems()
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
     * @returns {Promise<void>}
     */
    onStoreLoad() {
        let me = this;

        if (me.followEnd) {
            me.scrollTop = me.getMaxScrollTop();

            return me.createItems().then(() => {
                me.syncDomScrollTop(me.scrollTop, true)
            })
        }

        let restored = me.restoreScrollAnchor();

        return me.createItems().then(() => {
            if (restored) {
                me.syncDomScrollTop(me.scrollTop);
                me.mounted && me.measureMountedSlotsAndAnchor()
            }
        })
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

        if (!Array.isArray(addedItems) || addedItems.length === 0 || !me.store) {
            return
        }

        if (me.followEnd) {
            return
        }

        let anchorRecord = me.anchorRecordId === null ? null : me.store.get(me.anchorRecordId),
            anchorIndex  = anchorRecord ? me.store.indexOf(anchorRecord) : -1,
            tailAdded    = 0;

        for (const item of addedItems) {
            let idx = me.store.indexOf(item);

            if (anchorIndex < 0 || idx > anchorIndex) {
                tailAdded++
            }
        }

        if (tailAdded > 0) {
            me.unseenCount = me.unseenCount + tailAdded
        } else {
            // Prepended older history above the anchor: re-arm reachStart for future upward scrolling.
            me.#reachStartArmed = true
        }
    }

    /**
     * @summary Updates only the mounted slot for the changed message without disturbing unmounted rows or scroll anchor.
     * @param {Object} data
     * @param {Object} data.record
     */
    onStoreRecordChange(data) {
        let me        = this,
            store     = me.store,
            record    = data?.record,
            index     = record && store ? store.indexOf(record) : -1,
            recordId  = record ? me.getRecordId(record) : null,
            poolIndex = recordId === null || recordId === undefined
                ? undefined
                : me.recordSlotMap.get(me.toRecordMapKey(recordId));

        if (poolIndex === undefined || index < me.mountedRange[0] || index >= me.mountedRange[1]) {
            return
        }

        let orderIndex = index - me.mountedRange[0],
            vdom       = me.getVdomRoot();

        if (vdom.cn?.[orderIndex + 1]) {
            vdom.cn[orderIndex + 1] = me.createPooledItem({
                logicalIndex: index,
                poolIndex,
                record
            });
            me.update()
        }
    }

    /**
     * @summary Store emits `load` before `sort`; no second rebuild needed.
     */
    onStoreSort() {}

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
            record = me.anchorRecordId === null ? null : me.store?.get(me.anchorRecordId),
            index  = record ? me.store.indexOf(record) : -1;

        if (index > -1) {
            me.scrollTop = Math.max(0, me.geometry.offsetAt(index) + me.anchorOffset)
        } else {
            me.scrollTop = Math.min(Math.max(0, me.scrollTop), me.getMaxScrollTop())
        }

        return Math.abs(oldTop - me.scrollTop) >= 0.5
    }

    /**
     * @summary Destroys retired pooled row components and unlinks their vnodes safely.
     * @param {Neo.component.Base[]} components
     * @protected
     */
    retirePooledComponents(components) {
        if (!components.length) {
            return
        }

        let retired = {};

        for (const component of components) {
            retired[component.id] = component.vnode;
            component.destroy()
        }

        this.vnode && VNodeUtil.unlinkRetiredReferences(this.vnode, retired)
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
        me.armProgrammaticScroll(me.scrollTop, true);
        await me.createItems();
        me.syncDomScrollTop(me.scrollTop, true)
    }

    /**
     * @summary Ensures logical row `index` is mounted and scrolled into view.
     * @param {Number} index
     * @returns {Promise<Boolean>}
     */
    async scrollToIndex(index) {
        let me    = this,
            count = me.store?.getCount() || 0;

        if (!Number.isInteger(index) || index < 0 || index >= count) {
            return false
        }

        let rowTop    = me.geometry.offsetAt(index),
            rowBottom = rowTop + me.geometry.heightAt(index),
            nextTop   = me.scrollTop;

        if (rowTop < me.scrollTop) {
            nextTop = rowTop
        } else if (rowBottom > me.scrollTop + me.viewportHeight) {
            nextTop = Math.max(0, rowBottom - me.viewportHeight)
        }

        let maxTop = me.getMaxScrollTop();

        nextTop = Math.min(Math.max(0, nextTop), maxTop);

        if (index < count - 1 && maxTop - nextTop > me.followEndThreshold) {
            me.followEnd = false
        } else if (index === count - 1 && maxTop - nextTop <= me.followEndThreshold) {
            me.followEnd = true
        }

        me.scrollTop = nextTop;

        if (!me.followEnd) {
            let record = me.store.getAt(index);

            me.anchorRecordId = record ? me.getRecordId(record) : null;
            me.anchorOffset   = Math.max(0, nextTop - rowTop)
        }

        me.armProgrammaticScroll(me.scrollTop, me.followEnd);
        await me.createItems();
        me.syncDomScrollTop(me.scrollTop, me.followEnd);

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

        if (!store || id === null || id === undefined) {
            return false
        }

        let record = store.get(id),
            index  = record ? store.indexOf(record) : -1;

        if (index < 0) {
            return false
        }

        let rowTop = me.geometry.offsetAt(index),
            maxTop = me.getMaxScrollTop(),
            target = Math.min(Math.max(0, rowTop), maxTop);

        me.followEnd = index === store.getCount() - 1 && (maxTop - target) <= me.followEndThreshold;
        Object.assign(me, {
            anchorOffset  : Math.max(0, target - rowTop),
            anchorRecordId: me.getRecordId(record),
            scrollTop     : target
        });

        me.armProgrammaticScroll(me.scrollTop, me.followEnd);
        await me.createItems();
        me.syncDomScrollTop(me.scrollTop, me.followEnd);

        return true
    }

    /**
     * @summary Pushes an App-Worker-computed scroll position to the main-thread DOM element with echo tracking.
     * @param {Number}  [value=this.scrollTop]
     * @param {Boolean} [pinToBottom=false] When true and the last logical row is mounted, overshoots cleanly so
     *                                      native clamping lands on the exact physical bottom pixel.
     * @protected
     */
    syncDomScrollTop(value=this.scrollTop, pinToBottom=false) {
        let me     = this,
            count  = me.store?.getCount() || 0,
            atTail = pinToBottom && count > 0 && me.mountedRange[1] >= count,
            target = Math.max(0, Math.round(value)),
            domTop = atTail ? target + 100000 : target;

        me.armProgrammaticScroll(target, atTail);

        if (me.mounted) {
            Neo.main.DomAccess.scrollTo({
                direction: 'top',
                id       : me.id,
                value    : domTop,
                windowId : me.windowId
            })
        }
    }

    /**
     * @summary Registers the list root and every currently mounted physical slot with `Neo.main.addon.ResizeObserver`,
     * unregistering any retired slots.
     * @returns {Promise<void>}
     * @protected
     */
    async syncSlotObservers() {
        let me = this;

        if (!me.mounted || me.isDestroyed) {
            return
        }

        let {id, windowId} = me,
            ResizeObserver = await Neo.currentWorker?.getAddon?.('ResizeObserver', windowId);

        if (!ResizeObserver || !me.mounted || me.isDestroyed) {
            return
        }

        let desired = new Set([id]),
            poolLen = me.mountedRange[1] - me.mountedRange[0];

        for (let i = 0; i < poolLen; i++) {
            desired.add(me.getSlotId(i))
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
     * @summary Destroys pooled component instances beyond `poolSize`.
     * @param {Number} poolSize
     * @protected
     */
    trimComponentPool(poolSize) {
        let items = this.items || [];

        this.retirePooledComponents(items.slice(poolSize).filter(Boolean));
        items.length = Math.min(items.length, poolSize)
    }

    /**
     * @summary Unregisters the list root and all mounted slot targets from `ResizeObserver`.
     * @protected
     */
    unregisterAllObservers() {
        let me = this;

        if (me.#observedIds.size === 0) {
            return
        }

        let {id, windowId} = me,
            ids            = [...me.#observedIds];

        me.#observedIds.clear();

        Neo.currentWorker?.getAddon?.('ResizeObserver', windowId)?.then(ResizeObserver => {
            if (!ResizeObserver) {
                return
            }

            for (const targetId of ids) {
                ResizeObserver.unregister({componentId: id, id: targetId, windowId})
            }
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

        if (Number.isInteger(index) && index >= 0) {
            await me.focusMessage(index)
        }
    }

    /**
     * @summary Updates only the top and bottom spacer heights in VDOM without recreating pooled row slots.
     * @protected
     */
    updateSpacerHeights() {
        let me   = this,
            vdom = me.getVdomRoot(),
            cn   = vdom?.cn;

        if (!cn || cn.length < 2 || !me.geometry) {
            return
        }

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
