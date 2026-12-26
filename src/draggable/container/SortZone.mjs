import DragZone  from './DragZone.mjs';
import Rectangle from '../../util/Rectangle.mjs';
import VDomUtil  from '../../util/VDom.mjs';

/**
 * @summary Manages the drag-and-drop reordering of items within a container, with support for window detachment.
 *
 * This class extends `Neo.draggable.container.DragZone` to provide sorting capabilities for `Neo.container.Base` instances.
 * It handles the complex logic of tracking item positions, swapping them during the drag operation, and updating
 * the container's layout upon drop.
 *
 * A key feature of this class is its support for **Window Detachment** (tearing tabs or items out of the main window).
 * When an item is dragged outside the browser window boundaries:
 * 1. The `startWindowDrag` method is triggered.
 * 2. The drag placeholder is hidden.
 * 3. The `calculateExpandedLayout` method dynamically computes a new layout for the remaining items, expanding them
 *    to fill the empty space (animating `width`, `height`, `top`, and `left`).
 * 4. If the drag re-enters the window (`onDragBoundaryEntry`), the original layout snapshot is restored, and the
 *    placeholder reappears, allowing for a seamless return to sorting mode.
 *
 * This class interacts closely with:
 * - `Neo.draggable.DragProxy`: For the visual representation of the dragged item.
 * - `Neo.main.addon.DragDrop`: For communicating drag state across the browser/OS environment.
 *
 * @class Neo.draggable.container.SortZone
 * @extends Neo.draggable.container.DragZone
 * @see Neo.draggable.container.DragZone
 * @see Neo.main.addon.DragDrop
 */
class SortZone extends DragZone {
    static config = {
        /**
         * @member {String} className='Neo.draggable.container.SortZone'
         * @protected
         */
        className: 'Neo.draggable.container.SortZone',
        /**
         * @member {String} ntype='container-sortzone'
         * @protected
         */
        ntype: 'container-sortzone',
        /**
         * Depending on the parent structure using position absolute and relative, it can be needed to subtract
         * the x & y parent rect values from the item rects.
         * @member {Boolean} adjustItemRectsToParent=false
         */
        adjustItemRectsToParent: false,
        /**
         * @member {Boolean} alwaysFireDragMove=true
         */
        alwaysFireDragMove: true,
        /**
         * @member {Number} currentIndex=-1
         * @protected
         */
        currentIndex: -1,
        /**
         * The intersection ratio (0-1) required to detach an item into a new window.
         * Lower values mean the item must be dragged further out.
         * @member {Number} detachThreshold=0.8
         */
        detachThreshold: 0.8,
        /**
         * @member {Boolean} dragEndActive=false
         * @protected
         */
        dragEndActive: false,
        /**
         * A CSS selector to identify the drag handle within a component.
         * If specified, the drag is initiated on this element, but the owning component is dragged.
         * A distinct descendant handle must carry `neo-draggable` itself; the item root is not marked.
         * Root handles and the legacy `.neo-draggable` selector keep the item root marked.
         * @member {String|null} dragHandleSelector=null
         */
        dragHandleSelector: null,
        /**
         * The dragged item while the gesture holds its focus: a mouse-down on a focusable item focuses it, and
         * hiding the original at drag start moves the browser's focus to the body. The terminal hands it back.
         * @member {Neo.component.Base|null} dragFocusOwner=null
         * @protected
         */
        dragFocusOwner: null,
        /**
         * @member {Boolean} enableProxyToPopup=false
         */
        enableProxyToPopup: false,
        /**
         * While a drag is active, force the owner's width to the full content size of its items
         * (they leave the layout flow via `position: absolute`, so an auto-sized owner would
         * collapse and reflow its surroundings).
         *
         * Subclasses whose owner is a real scroll container (e.g. the grid header toolbar) opt OUT:
         * expanding such an owner destroys its scrollable overflow, turning the next programmatic
         * scroll into a scroll of whatever ancestor can still move — in a locked-columns grid that
         * is the grid container, which drags the frozen regions off-screen. The owner's height is
         * always pinned, independent of this config.
         * @member {Boolean} expandOwnerOnDrag=true
         */
        expandOwnerOnDrag: true,
        /**
         * A CSS selector to ignore drag starts on (e.g. '.neo-resizable').
         * @member {String|null} ignoreDragSelector=null
         */
        ignoreDragSelector: null,
        /**
         * @member {Object} indexMap=null
         * @protected
         */
        indexMap: null,
        /**
         * @member {Array|null} itemRects=null
         * @protected
         */
        itemRects: null,
        /**
         * `owner.items` as the drag started. `indexMap` values index into this array, so every slot still
         * resolves after the dragged item has left `owner.items`, as it does when a window drag starts.
         * @member {Neo.component.Base[]|null} ownerItems=null
         * @protected
         */
        ownerItems: null,
        /**
         * @member {Array|null} itemStyles=null
         * @protected
         */
        itemStyles: null,
        /**
         * @member {Number} lastIntersectionRatio=1
         * @protected
         */
        lastIntersectionRatio: 1,
        /**
         * @member {Object} ownerRect=null
         * @protected
         */
        ownerRect: null,
        /**
         * Optional local sorting boundary, distinct from the outer drag/tear-out boundary.
         * @member {Neo.util.Rectangle|null} sortBoundaryRect=null
         * @protected
         */
        sortBoundaryRect: null,
        /**
         * @member {Object} ownerStyle=null
         * @protected
         */
        ownerStyle: null,
        /**
         * The items measured, pinned (`position: 'absolute'`), and restored across `onDragStart` and `processDragEnd`.
         * Defaults to `sortableItems`; subclasses with non-sortable siblings in flow override {@link #getPinnedItems}.
         * @member {Neo.component.Base[]|null} pinnedItems=null
         * @protected
         */
        pinnedItems: null,
        /**
         * Applies an inline `position: relative` to the owner for the duration of a drag, making the
         * owner the containing block for the absolutely positioned items. Required whenever the item
         * rects get converted into owner-relative space (adjustItemRectsToParent / adjustProxyRectToParent)
         * but the owner is not otherwise a positioned element — without it, the written left/top values
         * resolve against an arbitrary positioned ancestor and render offset by the owner's own origin.
         * @member {Boolean} positionOwnerRelative=false
         */
        positionOwnerRelative: false,
        /**
         * The intersection ratio (0-1) required to re-attach a window-dragged item back into the container.
         * Higher values mean the item must be dragged further in.
         * @member {Number} reattachThreshold=0.6
         */
        reattachThreshold: 0.6,
        /**
         * @member {Boolean} alwaysFireDragMove=false
         * @protected
         */
        reversedLayoutDirection: false,
        /**
         * The owner's absolute horizontal scroll position, in owner-content pixels.
         *
         * Seeded at drag start from `owner.scrollLeft` (0 for owners without the config) and kept
         * live during the drag by the owner — for grids: `grid.ScrollManager` mirrors every
         * horizontal scroll into `grid.header.Toolbar#scrollLeft`, whose afterSet writes it here;
         * the overdrag path additionally sets it optimistically (`Toolbar#scrollToIndex`).
         *
         * The move-delta math pairs it with `itemRects`, which subclasses snapshot in owner-CONTENT
         * space (see `adjustProxyRectToParent`): `clientX - ownerX + scrollLeft` is the pointer's
         * content-space position, comparable against `itemRects[i].left` at any scroll state.
         * @member {Number} scrollLeft=0
         */
        scrollLeft: 0,
        /**
         * @member {Number} scrollTop=0
         */
        scrollTop: 0,
        /**
         * Internal flag: onDragStart() will set the value to horizontal or vertical, depending on the current layout.
         * @member {String} sortDirection='horizontal'
         * @protected
         */
        sortDirection: 'horizontal',
        /**
         * @member {Number} startIndex=-1
         * @protected
         */
        startIndex: -1,
        /**
         * True keeps the owner's full box during a drag and derives local sorting bounds from the
         * rendered sortable-item union.
         * @member {Boolean} useItemSortBoundary=false
         */
        useItemSortBoundary: false
    }

    /**
     * Ring buffer of recent drag traces (drag lifecycle observability for the Neural Link
     * `get_drag_trace` tool). Bounded by traceLimit; zero cost beyond plain-object pushes.
     * @member {Object[]} traces=[]
     * @protected
     * @static
     */
    static traces = []
    /**
     * @member {Number} traceLimit=5
     * @protected
     * @static
     */
    static traceLimit = 5
    /**
     * The trace record of the drag currently in flight, or null.
     * @member {Object|null} activeTrace=null
     * @protected
     * @static
     */
    static activeTrace = null

    /**
     * Set by {@link Neo.container.Base#destroy} when the owner tears down during an active {@link #onDragEnd};
     * triggers deferred {@link #destroy} once {@link #processDragEnd} settles.
     * @member {Boolean} destroyOnDragEnd=false
     * @protected
     */
    destroyOnDragEnd = false
    /**
     * @member {Boolean} isOverDragging=false
     * @protected
     */
    isOverDragging = false
    /**
     * True while the pointer is where a release would not commit the reorder: {@link #onDragMove} keeps
     * sampling the window boundary but moves no sibling. Off by default; only a subclass that knows such
     * territory arms it, via {@link #setReorderParked} (the dock tab strip beyond its release band).
     * @member {Boolean} isReorderParked=false
     * @protected
     */
    isReorderParked = false
    /**
     * @member {Boolean} isWindowDragging=false
     * @protected
     */
    isWindowDragging = false
    /**
     * Schmitt-trigger arming for the window-boundary re-entry: `false` from the moment a
     * boundary-exit fires until the intersection ratio has dropped BELOW {@link #reattachThreshold}
     * at least once. The exit fires just under {@link #detachThreshold}, which is INSIDE the
     * reattach zone — so without arming, a single post-exit sample with a positive delta (pointer
     * jitter, or the exit choreography's own geometry side effects) reads as "moving in above the
     * threshold" and fires a false `dragBoundaryEntry`, whose handler closes the newborn popup.
     * Re-entry must be EARNED: leave first, then return.
     * @member {Boolean} reattachArmed=false
     * @protected
     */
    reattachArmed = false
    /**
     * `{width, height}` of the proxy rect from the previous window-drag sample. The move stream
     * swaps proxy IDENTITY mid-gesture — the in-window DOM proxy until the vessel grant lands,
     * the future vessel's dimensions afterwards (see {@link Neo.main.addon.DragDrop#onDragMove}) —
     * and an intersection ratio compared across that discontinuity manufactures "moving in" plus
     * a threshold cross in a single sample: a false re-entry that retires a vessel which may not
     * have connected yet. A dims change is therefore a geometry RESEED, not a movement:
     * {@link #reattachArmed} must be re-earned in the new scale before any entry can fire.
     * @member {Object|null} lastProxyDims=null
     * @protected
     */
    lastProxyDims = null
    /**
     * Active proxy whose removal is owned by an in-flight atomic terminal render in {@link #processDragEnd}.
     * @member {Neo.component.Base|null} terminalProxy=null
     * @protected
     */
    terminalProxy = null

    /**
     * @summary Defers base proxy teardown while an atomic terminal render owns the active proxy.
     * @protected
     */
    clearDragVisuals() {
        let me = this;

        if (me.terminalProxy && me.dragProxy === me.terminalProxy) return;

        super.clearDragVisuals()
    }

    /**
     * @summary Routes drag-enabled checks through {@link #isResortable} so sort zones track `dragResortable` (or a subclass's resortable switch).
     * @returns {Boolean}
     * @protected
     */
    isDragEnabled() {
        return this.isResortable()
    }

    /**
     * Appends one event to the active drag trace. Events carry where the drag logic
     * decided to be, not where the DOM is — pair with the `observe_motion` tool for
     * the rendered-geometry side of the same window.
     *
     * Duplicate-delivery events get COUNT-COMPRESSED onto the previous event (`dup: n`)
     * instead of logged individually — per-occurrence dup entries used to consume most
     * of the buffer. At the cap the buffer drops the OLDEST event, not the newest: a
     * drag's tail (overdrag, scroll, drop resolution) is its most diagnostic part.
     * @param {Object} data
     */
    traceEvent(data) {
        let trace = SortZone.activeTrace;

        if (!trace) {
            return
        }

        let {events} = trace;

        if (data.t === 'dup') {
            let last = events[events.length - 1];

            if (last) {
                last.dup = (last.dup || 0) + 1
            }

            return
        }

        if (events.length >= 400) {
            events.shift()
        }

        events.push({...data, ts: Date.now()})
    }

    /**
     * Applies the optional handle-selector membership contract to every marking/insertion/snapshot
     * path inherited from the container DragZone.
     * @param {*} item
     * @returns {Boolean}
     */
    isDraggableItem(item) {
        let admitted = super.isDraggableItem(item);

        if (!admitted || !this.dragHandleSelector) {
            return admitted
        }

        let handleCls = this.dragHandleSelector.startsWith('.')
            ? this.dragHandleSelector.substring(1)
            : this.dragHandleSelector;

        return Boolean(VDomUtil.find(item.vdom, {cls: handleCls}))
    }

    /**
     * @summary Leaves a distinct descendant handle as the native target instead of marking its body.
     * Whole-item mode and the legacy marker selector keep their behavior; a root handle (such as a
     * tab header button) still receives the marker. Descendant handles keep their authored marker.
     * @param {*} item
     * @returns {Boolean}
     * @protected
     */
    isItemRootDragTarget(item) {
        if (!this.isDraggableItem(item)) return false;

        let selector = this.dragHandleSelector;

        if (!selector || selector === '.neo-draggable') return true;

        let handleCls = selector.startsWith('.') ? selector.substring(1) : selector,
            cls       = item.vdom.cls;

        return Array.isArray(cls) ? cls.includes(handleCls) : cls === handleCls
    }

    /**
     * @summary The owner-level switch that admits a drag start and commits its drop: the owner's `dragResortable`.
     * A zone whose owner keeps a separate switch for these items (a board's columns beside its cards) overrides it.
     * @returns {Boolean}
     */
    isResortable() {
        return Boolean(this.owner?.dragResortable)
    }

    /**
     * @summary Returns the VDOM root cloned into the drag proxy for `draggedItem`.
     * @param {Neo.component.Base} draggedItem
     * @param {Object|null} [handleNode=null] The matched drag handle VDOM node resolved from `owner.vdom` when `dragHandleSelector` is active
     * @returns {Object}
     * @protected
     */
    getDragElement(draggedItem, handleNode=null) {
        return VDomUtil.find(this.owner.vdom, draggedItem.id).vdom
    }

    /**
     * @summary Returns the item set measured, pinned (`position: 'absolute'`), and restored across `onDragStart` and `processDragEnd`.
     * Must contain every entry in `sortableItems` in `owner.items` order so `itemRects` and the owner extent stay aligned.
     * @param {Object[]} [ownerItems=this.owner.items]
     * @param {Neo.component.Base[]} [sortableItems=this.sortableItems]
     * @returns {Neo.component.Base[]}
     * @protected
     */
    getPinnedItems(ownerItems=this.owner.items, sortableItems=this.sortableItems) {
        return sortableItems
    }

    /**
     * @summary The item a drag start moves: the component the pointer pressed. A subclass can name another item, such
     * as the first of a run it moves as one.
     * @param {Object} data The drag start event
     * @returns {Neo.component.Base|null}
     * @protected
     */
    resolveDraggedItem(data) {
        return Neo.getComponent(data.path[0].id)
    }

    /**
     * @summary Returns the draggable items that occupy a live DOM layout slot at drag start.
     * @param {Object[]} [items=this.owner.items]
     * @returns {Neo.component.Base[]}
     * @protected
     */
    getSortableItems(items=this.owner.items) {
        return this.getDraggableItems(items).filter(item =>
            !(item.hidden && item.hideMode !== 'visibility') && !item.vdom?.removeDom
        )
    }

    /**
     * Returns the union of non-zero rendered sortable-item rectangles.
     * @param {Neo.util.Rectangle[]} rects
     * @returns {Neo.util.Rectangle|null}
     * @protected
     */
    getSortBoundaryRect(rects) {
        let rendered = rects.filter(rect => rect && rect.width > 0 && rect.height > 0);

        if (rendered.length === 0) {
            return null
        }

        let left   = Math.min(...rendered.map(rect => rect.left)),
            top    = Math.min(...rendered.map(rect => rect.top)),
            right  = Math.max(...rendered.map(rect => rect.right)),
            bottom = Math.max(...rendered.map(rect => rect.bottom));

        return new Rectangle(left, top, right - left, bottom - top)
    }

    /**
     * @param {Object} data
     * @returns {Boolean} true if the method processing should stop
     */
    checkWindowBoundary(data) {
        let me          = this,
            {proxyRect} = data;

        if (proxyRect && me.boundaryContainerRect) {
            let
                boundaryRect     = me.boundaryContainerRect,
                intersection     = Rectangle.getIntersection(proxyRect, boundaryRect),
                proxyArea        = proxyRect.width * proxyRect.height,
                intersectionArea = intersection ? intersection.width * intersection.height : 0,
                // During window-drag the move payload's proxy embodies the FUTURE VESSEL
                // (popupWidth × popupHeight, src/main/addon/DragDrop.mjs), which can dwarf a
                // strip-scale boundary; a proxy-area denominator then caps the ratio at
                // boundaryArea/proxyArea and reattachThreshold becomes unreachable. Normalizing
                // by the smaller rect keeps same-scale gestures byte-identical (min === proxy
                // area) while re-entry reads "the returning proxy substantially covers the
                // boundary". The exit test below stays proxy-normalized.
                boundaryArea      = boundaryRect.width * boundaryRect.height,
                minArea           = Math.min(proxyArea, boundaryArea),
                coverageRatio     = minArea > 0 ? intersectionArea / minArea : 0,
                intersectionRatio = me.isWindowDragging
                    ? coverageRatio
                    : (proxyArea > 0 ? intersectionArea / proxyArea : 0),
                isMovingIn        = intersectionRatio > me.lastIntersectionRatio,
                isMovingOut       = intersectionRatio < me.lastIntersectionRatio;

            me.lastIntersectionRatio = intersectionRatio;

            if (!me.isWindowDragging) {
                if (isMovingOut && intersectionRatio < me.detachThreshold) {
                    // Re-entry must be earned: the ratio has to sit below reattachThreshold before a
                    // return counts. A slow exit (crossing at ~detachThreshold) starts UNarmed; a
                    // single-move fling that already landed below reattachThreshold is pre-armed.
                    // From the next sample on this branch reads the min-area coverage scale, so the
                    // arming test and the direction baseline both seed in that scale here.
                    me.set({
                        isWindowDragging     : true, // window-drag phase begins
                        lastIntersectionRatio: coverageRatio,
                        lastProxyDims        : {height: proxyRect.height, width: proxyRect.width},
                        reattachArmed        : coverageRatio < me.reattachThreshold
                    });

                    me.fire('dragBoundaryExit', {
                        draggedItem: me.dragComponent,
                        proxyRect,
                        sortZone   : me
                    });
                    return true // Stop further processing in onDragMove
                }
            } else if (me.isWindowDragging) {
                // A proxy-dims change mid-window-drag is the move stream swapping proxy IDENTITY
                // (in-window DOM proxy → granted vessel dimensions): the ratio delta against the
                // previous sample is a geometry artifact, not movement, and evaluating entry on it
                // retires a vessel that may not have connected yet. Reseed, re-earn the arming in
                // the new scale, and resume entry evaluation from the next sample. A null record
                // (window-drag entered without a boundary exit, e.g. a mid-drag conversion) seeds
                // silently.
                if (!me.lastProxyDims) {
                    me.lastProxyDims = {height: proxyRect.height, width: proxyRect.width}
                } else if (me.lastProxyDims.width !== proxyRect.width || me.lastProxyDims.height !== proxyRect.height) {
                    me.lastProxyDims = {height: proxyRect.height, width: proxyRect.width};
                    me.reattachArmed = intersectionRatio < me.reattachThreshold;
                    return true
                }

                // The exit fires just UNDER detachThreshold — inside the reattach zone — so the raw
                // direction test alone would let one post-exit positive-delta sample (pointer jitter,
                // exit-choreography geometry side effects) fire a false re-entry that closes the
                // newborn popup ~2ms after birth. Arm re-entry only once the drag has demonstrably
                // LEFT the reattach zone since the exit.
                if (intersectionRatio < me.reattachThreshold) {
                    me.reattachArmed = true
                }

                if (me.reattachArmed && isMovingIn && intersectionRatio > me.reattachThreshold) {
                    // The layout restore is the wrapperStyle-managed zone family's concern, and
                    // the placeholder is its marker. Projection-owned zones (dock tab strips)
                    // never captured an in-window layout — for them the restore is semantically
                    // a no-op, and the EVENT below is the whole re-entry contract. An unguarded
                    // dereference here dies inside the DOM-event dispatch, so the fire is never
                    // reached and the gesture is stuck in window-drag with no visible error.
                    if (me.dragPlaceholder) {
                        me.dragPlaceholder.wrapperStyle = {
                            ...me.dragPlaceholder.wrapperStyle,
                            visibility: 'visible'
                        };

                        // Re-applying the current state:
                        me.itemRects.forEach((rect, index) => {
                            let mappedIndex = me.indexMap[index];
                            if (mappedIndex !== -1) {
                                let item = me.owner.items[mappedIndex];

                                if (item && item !== me.dragPlaceholder && item !== me.dragComponent) {
                                    item.wrapperStyle = {
                                        ...item.wrapperStyle,
                                        height: `${rect.height}px`,
                                        left  : `${rect.left}px`,
                                        top   : `${rect.top}px`,
                                        width : `${rect.width}px`
                                    }
                                }
                            }
                        })
                    }

                    me.fire('dragBoundaryEntry', {
                        draggedItem: me.dragComponent,
                        proxyRect,
                        sortZone   : me
                    })
                } else {
                    me.onWindowDragContinue(intersectionRatio, data)
                }
                return true
            }
        }

        return false
    }

    /**
     * Helper method, override as needed
     * @returns {Object}
     */
    getDragProxyConfig() {
        return {...this.dragProxyConfig, cls: [...this.owner.cls]}
    }

    /**
     * Override this method for class extensions (e.g. tab.header.Toolbar)
     * @param {Number} fromIndex
     * @param {Number} toIndex
     */
    moveTo(fromIndex, toIndex) {
        this.owner.moveTo(fromIndex, toIndex);
    }

    /**
     * Cancels an active sort without applying its transient index. The normal end pipeline still
     * owns placeholder/proxy/layout cleanup, while `cancelled` makes every commit branch fail shut.
     * @param {Object} data The `drag:cancel` event data.
     */
    async onDragCancel(data={}) {
        let me = this;

        // A cancel while the start is still queued ends that drag too: its end queues behind the start
        if ((!me.dragComponent && !me.dragStarting) || me.dragEndActive) {
            return
        }

        me.set({
            currentIndex    : me.startIndex,
            isOverDragging  : false,
            isWindowDragging: false,
            lastProxyDims   : null,
            reattachArmed   : false
        });

        me.fire('dragCancel', data);

        await me.onDragEnd({...data, cancelled: true})
    }

    /**
     * @summary Drag:end entry point. The drag listeners fan out across the owner and its child items, so one
     * native release can deliver multiple drag:end events. This entry latches synchronously and routes
     * exactly one delivery into {@link #processDragEnd} — without it, the async drop pipeline runs
     * twice (double traces, double layout refreshes, double lock verdicts in grids).
     * @param {Object} data - The drag end event data.
     */
    async onDragEnd(data) {
        let me = this,
            latch;

        if (me.dragEndActive) {
            return
        }

        // One latch per gesture: a newer drag's start lifts it, so that drag's own end gets through
        latch = me.dragEndLatch = {};

        me.dragEndActive  = true;
        me.isOverDragging = false;

        try {
            // Queued behind the drag's start: the end tears down what the start builds
            await me.queueDragStep(() => me.processDragEnd(data))
        } finally {
            if (!me.isDestroying && !me.isDestroyed && me.dragEndLatch === latch) {
                me.dragEndActive = false;
                me.dragEndLatch  = null
            }

            if (me.destroyOnDragEnd && !me.isDestroying && !me.isDestroyed) {
                me.destroyOnDragEnd = false;
                me.destroy()
            }
        }
    }

    /**
     * @summary A new gesture lifts the last one's end latch: duplicate deliveries of that end arrived long before.
     * @param {Object}   data
     * @param {Function} [prepare]
     * @returns {Promise<void>}
     */
    startDrag(data, prepare) {
        let me = this;

        me.set({
            dragEndActive  : false,
            dragEndLatch   : null,
            pendingDragMove: null
        });

        return super.startDrag(data, prepare)
    }

    /**
     * @summary The moves that arrived while the start waited its turn are not lost: the latest one places the drag.
     * @returns {Promise<void>}
     * @protected
     */
    async afterDragStart() {
        let me   = this,
            move = me.pendingDragMove;

        me.pendingDragMove = null;

        move && await me.onDragMove(move)
    }

    /**
     * @summary Carries the terminal prelude in the owner's next render, then restores its metadata hook.
     * @param {Object} terminal The original owner, window, component and terminal deltas
     * @protected
     */
    async applyLiveTerminal({owner, windowId, component, prelude}) {
        if (owner.isDestroyed || this.isDestroyed) {
            // A callback can retire the owner before it has a render to carry this work.
            await Neo.applyDeltas(windowId, prelude.filter(delta => delta.action === 'removeNode'));
            return
        }

        let originalMeta = owner.getVdomUpdateMeta,
            hadOwnMeta   = Object.hasOwn(owner, 'getVdomUpdateMeta');
        let pending = true;

        let terminalMeta = () => {
            let meta = originalMeta?.call(owner);
            if (!pending) return meta;

            pending = false;
            let previous = meta?.sortZoneTerminal,
                restore  = owner.items.includes(component) ? prelude : prelude.filter(delta => delta.action !== 'moveNode');

            return {...meta, sortZoneTerminal: [...(Array.isArray(previous) ? previous : []), ...restore]}
        };

        owner.getVdomUpdateMeta = terminalMeta;
        try {
            owner.denseUpdate = true;
            if (owner.updateDepth !== -1) owner.updateDepth = Math.max(owner.updateDepth, 2);
            await owner.promiseUpdate()
        } finally {
            if (!owner.isDestroyed && owner.getVdomUpdateMeta === terminalMeta) {
                if (hadOwnMeta) owner.getVdomUpdateMeta = originalMeta;
                else delete owner.getVdomUpdateMeta
            }
        }
    }

    /**
     * @summary Returns native content still held by the proxy before removing terminal nodes.
     * @param {Object} terminal The original owner, window, component, proxy and terminal deltas
     * @protected
     */
    async recoverLiveTerminal({owner, windowId, component, proxy, prelude}) {
        let canRestore = !owner.isDestroyed && !component.isDestroyed && owner.items.includes(component);
        if (canRestore) {
            let childIds = await Neo.main.DomAccess.getChildNodeIds({id: proxy.id, windowId});
            // An already-applied batch may have failed during vnode adoption. Keep its reorder.
            canRestore = childIds?.includes(component.id) && !owner.isDestroyed &&
                !component.isDestroyed && owner.items.includes(component)
        }
        if (canRestore) {
            await Neo.applyDeltas(windowId, prelude.filter(delta => delta.action === 'moveNode'));
            let childIds = await Neo.main.DomAccess.getChildNodeIds({id: proxy.id, windowId});
            if (childIds?.includes(component.id)) {
                throw new Error('Live drag component remains in its proxy after terminal recovery')
            }
        }
        await Neo.applyDeltas(windowId, prelude.filter(delta => delta.action === 'removeNode'))
    }

    /**
     * @summary Settles the original live subtree and its layout in one covering Main operation.
     * Invoked exactly once per drag via the
     * {@link #onDragEnd} re-entry latch; subclasses extend this method, not `onDragEnd`.
     *
     * Local live proxies return to their old owner slot before the ordinary unpin/reorder deltas.
     * Drop commits once; cancellation only restores layout. Terminal metadata travels with the
     * covering render, and Main's DragDrop addon composes its existing delta descriptors.
     *
     * @param {Object} data - The drag end event data.
     */
    async processDragEnd(data) {
        let me                            = this,
            {itemStyles, owner, windowId} = me,
            ownerStyle                    = owner.style || {},
            itemStyle, terminalPrelude, terminalProxy, terminalPlaceholder, terminalComponent, terminalFailure;

        await me.timeout(10);

        if (!me.dragComponent) {
            return
        }

        if (me.isResortable()) {
            if (me.dragPlaceholder) {
                let
                    component = me.dragComponent,
                    deltas    = [],
                    index     = owner.items.indexOf(component);

                if (me.sortableItems.includes(me.dragPlaceholder)) {
                    // A component that left the owner has no restore slot, but its placeholder still needs cleanup.
                    if (index > -1 && !me.isWindowDragging) {
                        // Only move DOM if not window dragging or if it's a remote drag being finalized locally
                        if (!me.isRemoteDragging || (me.isRemoteDragging && !me.isWindowDragging)) {
                            deltas.push({
                                action: 'moveNode',
                                id    : component.id,
                                index,    // Native siblings use owner order, including items excluded from sorting.
                                parentId: owner.getVdomItemsRoot().id
                            })
                        }
                    }

                    deltas.push({
                        action: 'removeNode',
                        id    : me.dragPlaceholder.id
                    });

                    if (index > -1 && !me.isWindowDragging && !me.isRemoteDragging &&
                        component !== me.dragPlaceholder && me.dragProxy) {
                        terminalProxy       = me.dragProxy;
                        terminalPlaceholder = me.dragPlaceholder;
                        terminalComponent   = component;
                        terminalPrelude     = [...deltas, {action: 'removeNode', id: terminalProxy.id}];
                        me.terminalProxy    = terminalProxy
                    } else {
                        await Neo.applyDeltas(me.windowId, deltas)
                    }
                }
            }

            let participants = terminalPrelude ? [...new Set([owner, ...(me.pinnedItems || me.sortableItems || []), me.dragComponent])]
                .filter(item => item && !item.isDestroyed && item !== terminalPlaceholder)
                .map(item => ({item, previous: item.silentVdomUpdate})) : [];
            participants.forEach(({item}) => {item.silentVdomUpdate = true});
            try {
                // A drop that re-projected the source can destroy the owner and its items while this latch waited:
                // a destroyed component has nothing left to restore
                if (!owner.isDestroyed) {
                    ownerStyle.height   = me.ownerStyle.height    || null;
                    ownerStyle.minWidth = me.ownerStyle.minWidth  || null;
                    ownerStyle.position = me.ownerStyle.position  || null;
                    ownerStyle.width    = me.ownerStyle.width     || null;

                    owner.style = ownerStyle
                }

                (me.pinnedItems || me.sortableItems)?.forEach((item, index) => {
                    if (item.isDestroyed || item === terminalPlaceholder || (me.isWindowDragging && item === me.dragComponent)) {
                        return
                    }

                    itemStyle = item.wrapperStyle || {};

                    Object.assign(itemStyle, {
                        height  : itemStyles[index].height || null,
                        left    : null,
                        margin  : null,
                        position: null,
                        top     : null,
                        width   : itemStyles[index].width || null
                    });

                    if (item === me.sortableItems[me.startIndex]) {
                        itemStyle.visibility = null
                    }

                    item.wrapperStyle = itemStyle
                });

                // Restore visibility of the dragged component (it's not in sortableItems if placeholder is used)
                if (me.dragComponent && !me.dragComponent.isDestroyed) {
                    let style = me.dragComponent.wrapperStyle || {};
                    style.visibility = null;
                    me.dragComponent.wrapperStyle = style;
                }

                if (!data.cancelled && !me.isWindowDragging && !me.isRemoteDragging && me.startIndex !== me.currentIndex) {
                    let fromIndex, toIndex;

                    if (me.dragPlaceholder) {
                        let component = me.dragComponent;
                        fromIndex = me.owner.items.indexOf(component);
                        toIndex   = me.owner.items.indexOf(me.sortableItems[me.currentIndex]);
                    } else {
                        fromIndex = me.owner.items.indexOf(me.sortableItems[me.startIndex]);
                        toIndex   = me.owner.items.indexOf(me.sortableItems[me.currentIndex]);
                    }

                    me.traceEvent({t: 'end', from: fromIndex, to: toIndex});

                    // A committed cross-container drop can re-project the workspace and destroy the
                    // source owner while this latch completes — the local reorder is moot then, and
                    // calling into a destroyed owner chain throws.
                    me.owner?.isDestroyed || me.moveTo(fromIndex, toIndex);
                } else {
                    me.traceEvent({t: data.cancelled ? 'cancel' : 'end', from: me.startIndex, to: me.currentIndex, noop: true});
                }
            } catch (error) {
                if (!terminalPrelude) throw error;
                // A commit callback can throw after changing the model. Settle the current state
                // without retrying that callback, then surface its original failure.
                terminalFailure = error
            } finally {
                // Real components count nested silent scopes; release our level back to the prior value.
                participants.forEach(({item, previous}) => {!item.isDestroyed && (item.silentVdomUpdate = previous)})
            }

            if (terminalPrelude) {
                let terminal = {owner, windowId, component: terminalComponent, proxy: terminalProxy, prelude: terminalPrelude};

                try {
                    try {
                        await me.applyLiveTerminal(terminal)
                    } catch (error) {
                        terminalFailure = terminalFailure ? new AggregateError([terminalFailure, error], 'Drag commit and terminal render failed') : error;
                        try {
                            await me.recoverLiveTerminal(terminal)
                        } catch (cleanupError) {
                            // Keep the worker handles while Main's physical ownership is unresolved.
                            throw new AggregateError([terminalFailure, cleanupError], 'Drag terminal render and cleanup failed')
                        }
                    }

                    // Success removes both physical nodes in the owner operation; failure cleanup awaits its own writes.
                    terminalPlaceholder.destroy();
                    terminalProxy.destroy();
                    if (!me.isDestroyed) {
                        if (me.dragPlaceholder === terminalPlaceholder) me.dragPlaceholder = null;
                        if (me.dragProxy === terminalProxy) me.dragProxy = null
                    }
                    if (me.isDestroyed) {
                        if (terminalFailure) throw terminalFailure;
                        return
                    }
                } finally {
                    if (me.terminalProxy === terminalProxy) me.terminalProxy = null
                }
            }

            // activeTrace stays set until the next onDragStart replaces it: subclasses record
            // post-drop resolution events (e.g. the grid lock verdict) after this method returns.

            Object.assign(me, {
                currentIndex    : -1,
                dragComponent   : null,
                indexMap        : null,
                isRemoteDragging: false,
                isReorderParked : false,
                isWindowDragging: false,
                itemRects       : null,
                itemStyles      : null,
                lastInBoundX    : null,
                lastInBoundY    : null,
                ownerRect       : null,
                pinnedItems     : null,
                scrollLeft      : 0,
                sortBoundaryRect: null,
                startIndex      : -1,
                sortableItems   : null
            });

            let focusOwner = me.dragFocusOwner;
            me.dragFocusOwner = null;
            if (terminalFailure) throw terminalFailure;

            // A hidden element cannot take focus: the restore waits until the re-show above has rendered
            let reshown = focusOwner && !focusOwner.isDestroyed && await focusOwner.promiseUpdate().then(() => true, () => false);

            await me.timeout(30);

            // The item is visible again: give focus back where a click on it would have left it, without a ring
            reshown && !focusOwner.isDestroyed && focusOwner.focus({modality: 'pointer', preventScroll: true});

            me.dragEnd(data) // we do not want to trigger the super class call here
        }
    }

    /**
     * @summary Reorders the current drag snapshot and retires its async work when that snapshot changes.
     *
     * Responsibilities:
     * 1.  **Window Drag Re-entry:** Checks if a window drag has re-entered the original container boundaries.
     *     If so, it restores the original layout snapshot (`itemRects`) and shows the placeholder, effectively
     *     "snapping" the dashboard back to its sortable state.
     * 2.  **Window Drag Exit:** Detects if the drag proxy has left the container boundaries (if `enableProxyToPopup` is true)
     *     and triggers the `dragBoundaryExit` event to potentially start a window drag.
     * 3.  **Standard Sorting:** If not in window-drag mode and not parked ({@link #isReorderParked}), it calculates
     *     the drag delta and swaps items (`switchItems`) if the threshold is crossed, updating the `currentIndex`.
     * 4.  **Auto-Scrolling:** Manages auto-scrolling when dragging near the edges of the container.
     *
     * @param {Object} data The drag move event data.
     */
    async onDragMove(data) {
        let me = this;

        // While the start is still queued behind the last drag's end, its latest move waits for it (afterDragStart)
        if (me.dragStartPending) {
            me.pendingDragMove = data;
            return
        }

        // The method can trigger before we got the client rects from the main thread
        if (!me.itemRects || me.isScrolling || !me.boundaryContainerRect) {
            return
        }

        // console.log('SortZone onDragMove', me.dragProxy);

        if (!me.isRemoteDragging && me.dragProxy && me.enableProxyToPopup) {
            if (me.checkWindowBoundary(data)) {
                return
            }
        }

        if (me.isReorderParked) {
            return
        }

        let {clientX, clientY} = data,
            index              = me.currentIndex,
            {itemRects}        = me,
            localBoundary      = me.sortBoundaryRect || me.boundaryContainerRect,
            maxItems           = itemRects.length - 1,
            // itemRects leave viewport space through EITHER conversion mechanism: the
            // adjustItemRectsToParent flag (parent-managed) or a subclass-provided
            // adjustProxyRectToParent (grid / table header toolbars). The delta math must
            // shift clientX/Y into the same owner-relative space in both cases — comparing
            // viewport cursor coordinates against owner-relative rects inflates delta by the
            // owner's viewport origin (~the locked-start region width in a locked grid),
            // making every in-bound move exceed every switch threshold.
            rectsAreOwnerRelative = me.adjustItemRectsToParent || !!me.adjustProxyRectToParent,
            ownerX             = rectsAreOwnerRelative ? me.ownerRect.x : 0,
            ownerY             = rectsAreOwnerRelative ? me.ownerRect.y : 0,
            reversed           = me.reversedLayoutDirection,
            delta, isOverDragging, isOverDraggingEnd, isOverDraggingStart, moveFactor;

        if (me.sortDirection === 'horizontal') {
            delta               = clientX - ownerX + me.scrollLeft - me.offsetX - itemRects[index].left;
            isOverDraggingEnd   = clientX > localBoundary.right;
            isOverDraggingStart = clientX < localBoundary.left
        } else {
            delta               = clientY - ownerY + me.scrollTop - me.offsetY - itemRects[index].top;
            isOverDraggingEnd   = clientY > localBoundary.bottom;
            isOverDraggingStart = clientY < localBoundary.top
        }

        isOverDragging = isOverDraggingEnd || isOverDraggingStart;
        moveFactor     = isOverDragging ? 0.02 : 0.55; // We can not use 0.5, since items would jump back & forth

        // Duplicate-delivery guard (in-bound only): the same pointer position can reach this
        // zone more than once — stacked delegated drag listeners along the DOM path deliver one
        // move per matching node, and sensor fallbacks re-fire the last position. In-bound switch
        // decisions are position-driven: re-processing an unchanged position re-qualifies the
        // delta against already-mutated itemRects and over-switches. The overdrag branches stay
        // exempt — their auto-scroll loop deliberately re-feeds the same position.
        if (!isOverDragging && clientX === me.lastInBoundX && clientY === me.lastInBoundY) {
            me.traceEvent({t: 'dup', x: clientX, y: clientY});
            return
        }

        me.lastInBoundX = clientX;
        me.lastInBoundY = clientY;

        if (isOverDraggingStart) {
            if (index > 0) {
                me.currentIndex--;
                await me.scrollToIndex();

                // An ended or replaced drag no longer owns this continuation's indices.
                if (me.itemRects !== itemRects) {
                    return
                }

                me.switchItems(index, me.currentIndex)
            }
        }

        else if (isOverDraggingEnd) {
            if (index < maxItems) {
                me.currentIndex++;
                await me.scrollToIndex();

                if (me.itemRects !== itemRects) {
                    return
                }

                me.switchItems(index, me.currentIndex)
            }
        }

        else if (index > 0 && (!reversed && delta < 0 || reversed && delta > 0)) {
            if (Math.abs(delta) > me.getSwitchExtent(index, index - 1) * moveFactor) {
                me.currentIndex--;
                me.switchItems(index, me.currentIndex)
            }
        }

        else if (index < maxItems && (!reversed && delta > 0 || reversed && delta < 0)) {
            if (Math.abs(delta) > me.getSwitchExtent(index, index + 1) * moveFactor) {
                me.currentIndex++;
                me.switchItems(index, me.currentIndex)
            }
        }

        me.traceEvent({
            t   : 'move',
            x   : clientX,
            y   : clientY,
            i   : me.currentIndex,
            over: isOverDragging,
            d   : Math.round(delta),
            ox  : Math.round(me.offsetX || 0),
            sl  : me.scrollLeft,
            ir  : itemRects[me.currentIndex] ? Math.round(itemRects[me.currentIndex].left) : null
        });

        // A step that switchItems refused leaves currentIndex at the dragged item: polling it again would only
        // scroll toward the same refused neighbour, every frame, for as long as the pointer stays out
        me.isOverDragging = isOverDragging && me.currentIndex !== index && me.currentIndex !== 0 && me.currentIndex !== maxItems;

        if (me.isOverDragging) {
            await me.timeout(30); // wait for 1 frame

            if (me.isOverDragging && me.itemRects === itemRects) {
                await me.onDragMove(data)
            }
        }
    }

    /**
     * @summary Initializes the drag operation, snapshotting item layout, running the proxy handshake, and pinning items; aborts with `Neo.isDestroyed` if torn down while waiting on geometry, handshake, or visibility deferral.
     *
     * Key actions:
     * 1.  **Identify Drag Target:** Determines which item is being dragged (handling `dragHandleSelector` if present).
     * 2.  **Snapshot Layout:** Captures the current DOM rectangles (`itemRects`) of all sortable items. This snapshot
     *     is critical for:
     *     - Calculating drag deltas for sorting.
     *     - Restoring the layout after a window drag re-entry.
     *     - Inferring gaps and offsets for `calculateExpandedLayout`.
     * 3.  **Setup Proxy & Placeholder:** Configures the visual drag proxy and inserts the placeholder into the `sortableItems` list.
     * 4.  **Apply Absolute Positioning:** Temporarily switches all items to `position: absolute` based on their captured
     *     coordinates to enable smooth, GPU-accelerated movement during the drag.
     *
     * @param {Object} data - The drag start event data.
     */
    async onDragStart(data) {
        let me = this;

        if (me.isDestroyed || !me.owner || me.owner.isDestroyed) throw Neo.isDestroyed;

        let {adjustItemRectsToParent, dragHandleSelector, ignoreDragSelector, owner} = me,
            itemStyles                                                               = me.itemStyles = [],
            {layout}                                                                 = owner,
            ownerStyle                                                               = owner.style || {},
            handleNode                                                               = null,
            draggedItem, index, indexMap, itemStyle, pinnedItems, rect, sortableItems;

        if (me.isResortable()) {
            if (ignoreDragSelector) {
                let
                    ignoreClassName = ignoreDragSelector.startsWith('.') ? ignoreDragSelector.substring(1) : ignoreDragSelector,
                    handleClassName = dragHandleSelector?.startsWith('.') ? dragHandleSelector.substring(1) : dragHandleSelector,
                    matchesIgnore   = path => {
                        if (!Array.isArray(path)) return false;
                        let stop = handleClassName ? path.findIndex(node => node?.cls?.includes(handleClassName)) : 0;
                        return path.slice(0, stop > -1 ? stop + 1 : 1).some(node => node?.cls?.includes(ignoreClassName))
                    };

                if (matchesIgnore(data.targetPath) || matchesIgnore(data.path)) {
                    return
                }
            }

            if (dragHandleSelector) {
                let handleClassName = dragHandleSelector.substring(1);
                handleNode            = data.path.find(node => node.cls.includes(handleClassName));

                if (!handleNode) {
                    return
                }

                let handleIndex = data.path.indexOf(handleNode);

                for (let i = handleIndex; i < data.path.length; i++) {
                    let potentialItemNode = data.path[i];
                    let component         = Neo.getComponent(potentialItemNode.id);

                    if (component && owner.items.includes(component)) {
                        draggedItem = component;
                        break;
                    }
                }

                if (!draggedItem) {
                    return
                }

                sortableItems = me.getSortableItems(owner.items);
                index         = sortableItems.indexOf(draggedItem);
            } else {
                draggedItem   = me.resolveDraggedItem(data);
                sortableItems = me.getSortableItems(owner.items);
                index         = sortableItems.indexOf(draggedItem)
            }

            if (index < 0) {
                return
            }

            pinnedItems = me.getPinnedItems(owner.items, sortableItems);

            if (pinnedItems !== sortableItems) {
                pinnedItems = [...pinnedItems]
            }

            let handleVdomNode = handleNode ? VDomUtil.find(owner.vdom, handleNode.id)?.vdom || null : null;

            indexMap = {};

            Object.assign(me, {
                currentIndex           : index,
                dragElement            : me.getDragElement(draggedItem, handleVdomNode),
                dragProxyConfig        : me.getDragProxyConfig(),
                indexMap,
                lastIntersectionRatio  : 1,
                ownerItems             : [...owner.items],
                ownerStyle             : {height: ownerStyle.height, minWidth: ownerStyle.minWidth, position: ownerStyle.position, width: ownerStyle.width},
                pinnedItems,
                reversedLayoutDirection: layout.direction === 'column-reverse' || layout.direction === 'row-reverse',
                scrollLeft             : owner.scrollLeft || 0, // absolute owner scroll; subclasses snapshot itemRects in owner-content space
                sortableItems,
                sortDirection          : layout.direction?.includes('column') ? 'vertical' : 'horizontal',
                startIndex             : index
            });

            me.dragComponent  = draggedItem;
            me.dragFocusOwner = draggedItem.containsFocus ? draggedItem : null;

            sortableItems.forEach((item, i) => {
                indexMap[i] = owner.items.indexOf(item)
            });

            pinnedItems.forEach(item => {
                itemStyles.push({
                    height: item.height ? `${item.height}px` : item.style?.height,
                    width : item.width  ? `${item.width}px`  : item.style?.width
                })
            });

            let pinnedRects = await me.trap(owner.getDomRect([owner.id].concat(pinnedItems.map(e => e.id))));

            if (me.isDestroyed || owner.isDestroyed) throw Neo.isDestroyed;

            me.ownerRect = pinnedRects.shift();

            let itemRects = pinnedItems === sortableItems
                ? pinnedRects
                : sortableItems.map(item => pinnedRects[pinnedItems.indexOf(item)]);

            me.sortBoundaryRect = me.useItemSortBoundary ? me.getSortBoundaryRect(itemRects) : null;

            // Calculate real owner dimensions based on first and last item rects (accounting for padding)
            if (!me.useItemSortBoundary && pinnedRects.length > 0) {
                let firstItemRect = pinnedRects[0];
                let lastItemRect  = pinnedRects[pinnedRects.length - 1];

                if (firstItemRect.x > me.ownerRect.x) {
                    me.ownerRect.x = firstItemRect.x
                }
                if (firstItemRect.y > me.ownerRect.y) {
                    me.ownerRect.y = firstItemRect.y
                }
                me.ownerRect.width  = (lastItemRect.x + lastItemRect.width)  - me.ownerRect.x;
                me.ownerRect.height = (lastItemRect.y + lastItemRect.height) - me.ownerRect.y
            }

            owner.style = {
                ...ownerStyle,
                height: `${me.ownerRect.height}px`,
                ...(me.expandOwnerOnDrag      && {minWidth: `${me.ownerRect.width}px`, width: `${me.ownerRect.width}px`}),
                ...(me.positionOwnerRelative  && {position: 'relative'})
            };

            adjustItemRectsToParent && pinnedRects.forEach(rect => {
                rect.x -= me.ownerRect.x;
                rect.y -= me.ownerRect.y
            });

            // Published rects open the move gate (onDragMove), which reads them in owner space
            me.adjustProxyRectToParent && pinnedRects.forEach(rect => me.adjustProxyRectToParent(rect, me.ownerRect));

            me.itemRects = itemRects;

            SortZone.activeTrace = {
                events    : [],
                items     : sortableItems.map(item => item.id),
                ownerId   : owner.id,
                rects     : itemRects.map(rect => ({left: rect.left, width: rect.width})),
                startIndex: index,
                startedAt : Date.now(),
                zoneId    : me.id
            };

            SortZone.traces.push(SortZone.activeTrace);

            if (SortZone.traces.length > SortZone.traceLimit) {
                SortZone.traces.shift()
            }

            await me.dragStart(data);

            if (me.isDestroyed || owner.isDestroyed) throw Neo.isDestroyed;

            if (me.dragPlaceholder) {
                let placeholderIndex = sortableItems.indexOf(draggedItem);
                if (placeholderIndex > -1) {
                    sortableItems[placeholderIndex] = me.dragPlaceholder
                }
                if (pinnedItems !== sortableItems) {
                    let pinnedPlaceholderIndex = pinnedItems.indexOf(draggedItem);
                    if (pinnedPlaceholderIndex > -1) {
                        pinnedItems[pinnedPlaceholderIndex] = me.dragPlaceholder
                    }
                }
                me.dragElement = me.dragPlaceholder.vdom
            }

            pinnedItems.forEach((item, i) => {
                itemStyle = item.wrapperStyle || {};
                rect      = pinnedRects[i];

                item.wrapperStyle = Object.assign(itemStyle, {
                    height  : `${rect.height}px`,
                    left    : `${rect.left}px`,
                    margin  : '0px',
                    position: 'absolute',
                    top     : `${rect.top}px`,
                    width   : `${rect.width}px`
                })
            });

            await me.timeout(5);

            if (me.isDestroyed || draggedItem.isDestroyed) throw Neo.isDestroyed;

            if (!me.dragPlaceholder) {
                itemStyle = draggedItem.wrapperStyle || {};
                itemStyle.visibility = 'hidden';
                draggedItem.wrapperStyle = itemStyle
            }
        }
    }

    /**
     * @param {Number} intersectionRatio
     * @param {Object} data
     */
    onWindowDragContinue(intersectionRatio, data) {}

    /**
     * Scrolls the owner so the current index becomes reachable. The owner performs the actual
     * scroll through its production scroll pipeline (for grids: driving the dedicated horizontal
     * scrollbar element — `grid.header.Toolbar#scrollToIndex`), which also keeps `me.scrollLeft`
     * current: optimistically via the owner's reactive `scrollLeft` config, and authoritatively
     * via the scroll-event echo (`grid.ScrollManager` → `Toolbar#afterSetScrollLeft` → this zone).
     * Move processing is latched off (`isScrolling`) for the duration of the owner call.
     * @returns {Promise<void>}
     */
    async scrollToIndex() {
        let me = this;

        me.traceEvent({t: 'scroll', i: me.currentIndex, sl: me.scrollLeft});

        me.isScrolling = true;
        await me.owner.scrollToIndex?.(me.currentIndex, me.itemRects[me.currentIndex]);
        me.isScrolling = false
    }

    /**
     * @summary Parks or resumes the reorder, for a subclass that knows where a release would not commit it.
     *
     * Parking walks the drag's switches back to the resting order and arms {@link #isReorderParked}, so the hover
     * shows what the release will do; resuming lets the live pointer reorder again.
     * @param {Boolean} parked
     * @param {Object}  data The drag-move payload
     * @protected
     */
    setReorderParked(parked, data) {
        let me = this,
            index;

        if (parked === me.isReorderParked) {
            return
        }

        me.isReorderParked = parked;
        me.traceEvent({t: parked ? 'park' : 'unpark', x: data.clientX, y: data.clientY});

        if (parked) {
            // Neither an over-drag's auto-scroll loop nor the duplicate-move guard may outlive the reorder this park voids
            me.isOverDragging = false;
            me.lastInBoundX   = me.lastInBoundY = null;

            while (me.currentIndex !== me.startIndex) {
                index = me.currentIndex;

                me.currentIndex += index > me.startIndex ? -1 : 1;
                me.switchItems(index, me.currentIndex);

                // A refused switch back would spin here forever
                if (me.currentIndex === index) {
                    break
                }
            }
        }
    }

    /**
     * @summary How far the dragged item must travel toward its neighbour before {@link #switchItems} swaps them.
     *
     * The neighbour's own width or height. A subclass whose switch moves the item past several neighbours at once
     * returns their combined extent: the threshold then matches the distance the item jumps, so the switch back
     * needs the same travel and the item cannot flip between both positions on every move.
     * @param {Number} index     The dragged item's position
     * @param {Number} neighbour The position next to it, in the drag's direction
     * @returns {Number}
     */
    getSwitchExtent(index, neighbour) {
        let me = this;

        return me.itemRects[neighbour][me.sortDirection === 'horizontal' ? 'width' : 'height']
    }

    /**
     * Swaps two items in the sort list, updating their layout coordinates and the internal index map.
     *
     * This method handles the physical reordering of items during a drag operation. It performs the following:
     * 1.  **Normalization:** Ensures indices are ordered correctly based on layout direction.
     * 2.  **Geometry Calculation:** Swaps the dimensions (width/height) of the two items and recalculates
     *     their positions (x/y), preserving the original gap between them. This ensures that items of different
     *     sizes swap correctly without breaking the layout structure.
     * 3.  **State Update:** Updates the `indexMap` to reflect the new logical order of items.
     * 4.  **Visual Update:** Calls `updateItem` to apply the new coordinates to the DOM.
     *
     * @param {Number} index1 - The index of the first item to swap.
     * @param {Number} index2 - The index of the second item to swap.
     */
    switchItems(index1, index2) {
        let me       = this,
            reversed = me.reversedLayoutDirection,
            tmp;

        me.traceEvent({t: 'switch', i1: index1, i2: index2});

        if ((!reversed && index2 < index1) || (reversed && index1 < index2)) {
            tmp    = index1;
            index1 = index2;
            index2 = tmp
        }

        let itemRects = me.itemRects,
            map       = me.indexMap,
            rect1     = itemRects[index1],
            rect2     = itemRects[index2],
            rect1Copy = rect1.clone(),
            rect2Copy = rect2.clone();

        if (me.sortDirection === 'horizontal') {
            let gap = rect2Copy.x - (rect1Copy.x + rect1Copy.width);

            rect1.width = rect2Copy.width;
            rect2.x     = rect1Copy.x + rect2Copy.width + gap;
            rect2.width = rect1Copy.width
        } else {
            let gap = rect2Copy.y - (rect1Copy.y + rect1Copy.height);

            rect1.height = rect2Copy.height;
            rect2.height = rect1Copy.height;
            rect2.y      = rect1Copy.y + rect2Copy.height + gap
        }

        tmp         = map[index1];
        map[index1] = map[index2];
        map[index2] = tmp;

        me.updateItem(index1, rect1);
        me.updateItem(index2, rect2)
    }

    /**
     * @param {Number} index
     * @param {Object} rect
     */
    updateItem(index, rect) {
        let me          = this,
            mappedIndex = me.indexMap[index],
            item;

        if (mappedIndex === -1) {
            if (me.dragPlaceholder) {
                item = me.dragPlaceholder
            } else {
                return
            }
        } else {
            item = me.owner.items[mappedIndex];

            if (me.dragPlaceholder && item === me.dragComponent) {
                item = me.dragPlaceholder
            }
        }

        let {wrapperStyle} = item;

        wrapperStyle.left = `${rect.left}px`;
        wrapperStyle.top  = `${rect.top}px`;

        item.wrapperStyle = wrapperStyle
    }
}

/**
 * Fires when a proxy which was dragged beyond the boundary returns across the reattach threshold, after the in-window
 * layout was restored when this zone owns one.
 * @event dragBoundaryEntry
 * @param {Object}                         data
 * @param {Neo.component.Base}             data.draggedItem The dragged component
 * @param {DOMRect}                        data.proxyRect   The current drag proxy rectangle
 * @param {Neo.draggable.container.SortZone} data.sortZone   This sort zone
 */

/**
 * Fires when the moving proxy crosses the detach threshold out of the boundary and the window-drag phase begins.
 * @event dragBoundaryExit
 * @param {Object}                         data
 * @param {Neo.component.Base}             data.draggedItem The dragged component
 * @param {DOMRect}                        data.proxyRect   The current drag proxy rectangle
 * @param {Neo.draggable.container.SortZone} data.sortZone   This sort zone
 */

/**
 * Fires when an active sort is cancelled, after its transient index was restored and before the normal end pipeline.
 * @event dragCancel
 * @param {Object} data The `drag:cancel` event data
 */

export default Neo.setupClass(SortZone);
