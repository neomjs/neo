import DateUtil from '../../util/Date.mjs';
import DragZone from '../../draggable/DragZone.mjs';
import Events   from '../store/Events.mjs';

const MS_PER_MINUTE = 60_000;

/**
 * @summary Orientation-agnostic, cancel-safe timeline event drag and resize zone.
 * @description Extends `Neo.draggable.DragZone` (`super.dragStart` / `super.dragEnd` /
 * `super.onDragCancel`) and delegates all coordinate↔date conversion, snapping, and boundary clamping
 * to a `Neo.timeline.TimeAxis` (`axis`). Supports whole-bar move (`resizeEdge: null`) and edge
 * resizing (`resizeEdge: 'start' | 'end'`, with optional opposite-edge flip when
 * `enableResizingAcrossOppositeEdge: true`). Once a bar gesture starts without aborting, focuses the
 * dragged bar (`preventScroll: true`, `modality: 'pointer'`) so long-press touch drags move focus off
 * any previously focused bar just as mouse presses do; when a committed drop moves the bar into a new
 * row (`barId` changes), hands focus across the row re-projection via `restoreFrom`. Commits through
 * `owner.commitTimelineEdit(...)` when present on `owner` (or a single reactive `record.set(...)` +
 * `store.doSort()` otherwise, never `setSilent`), and restores original state without mutating
 * `eventRecord` when `onDragCancel` or `dragEnd({cancelled: true})` fires.
 * @class Neo.timeline.draggable.EventDragZone
 * @extends Neo.draggable.DragZone
 */
class EventDragZone extends DragZone {
    /**
     * Valid values for `orientation`.
     * @member {String[]} orientations=['horizontal','vertical']
     * @protected
     * @static
     */
    static orientations = ['horizontal', 'vertical']

    static config = {
        /**
         * @member {String} className='Neo.timeline.draggable.EventDragZone'
         * @protected
         */
        className: 'Neo.timeline.draggable.EventDragZone',
        /**
         * @member {String} ntype='timeline-event-dragzone'
         * @protected
         */
        ntype: 'timeline-event-dragzone',
        /**
         * Always forward `drag:move` events from `Neo.main.addon.DragDrop` to the App Worker so
         * `DomEvent` routes every frame to {@link #onDragMove} by `dragZoneId`.
         * @member {Boolean} alwaysFireDragMove=true
         */
        alwaysFireDragMove: true,
        /**
         * Owning `Neo.timeline.TimeAxis` instance used for offset↔date math, snapping, and clamping.
         * @member {Neo.timeline.TimeAxis|null} axis_=null
         * @reactive
         */
        axis_: null,
        /**
         * Allow resizing past the opposite edge to flip start and end dates while honoring `minimumDuration`.
         * @member {Boolean} enableResizingAcrossOppositeEdge_=true
         * @reactive
         */
        enableResizingAcrossOppositeEdge_: true,
        /**
         * Active timeline event or task record being moved or resized.
         * @member {Neo.data.Model|Object|null} eventRecord_=null
         * @reactive
         */
        eventRecord_: null,
        /**
         * Minimum allowed event duration in minutes (`>= 1`).
         * @member {Number} minimumDuration_=15
         * @reactive
         */
        minimumDuration_: 15,
        /**
         * Drag axis orientation: `'horizontal'` or `'vertical'`.
         * @member {String} orientation_='horizontal'
         * @reactive
         */
        orientation_: 'horizontal',
        /**
         * Active resize handle edge (`'start' | 'end'`), or `null` for a full-bar move.
         * @member {String|null} resizeEdge_=null
         * @reactive
         */
        resizeEdge_: null,
        /**
         * Mirrors horizontal pointer coordinates for right-to-left timelines.
         * @member {Boolean} rtl=false
         */
        rtl: false,
        /**
         * Optional store holding `eventRecord`; `doSort()` is called after a direct record update.
         * @member {Neo.data.Store|null} store_=null
         * @reactive
         */
        store_: null,
        /**
         * CSS class marker used by `resolveTarget(data)` to identify a drop row/resource container in `targetPath`.
         * @member {String} targetCls='neo-timeline-row'
         */
        targetCls: 'neo-timeline-row',
        /**
         * Origin coordinate (clientX or clientY) of the timeline track in viewport pixels when pointer events
         * use client coordinates.
         * @member {Number} trackOrigin=0
         */
        trackOrigin: 0,
        /**
         * Timeline bar drags update `pendingDrop` and commit on drop without cloning a floating DOM proxy by default.
         * @member {Boolean} useProxy=false
         */
        useProxy: false
    }

    /**
     * Captured initial `{startDate, endDate, resourceId}` snapshot at `dragStart`.
     * @member {Object|null} initialSnapshot=null
     * @protected
     */
    initialSnapshot = null
    /**
     * Candidate `{startDate, endDate, targetId, resourceId}` computed during the latest `dragMove`.
     * @member {Object|null} pendingDrop=null
     * @protected
     */
    pendingDrop = null
    /**
     * Pointer grab offset inside the bar along the active axis (`px`).
     * @member {Number} grabOffset=0
     * @protected
     */
    grabOffset = 0
    /**
     * Token identifying the in-flight `dragStart` invocation while `super.dragStart` awaits main-thread setup.
     * @member {Object|null} #activeStart=null
     * @private
     */
    #activeStart = null
    /**
     * Latest proxy style computed by {@link #dragMove}, re-applied once an auto-mounting proxy settles.
     * @member {Object|null} #latestProxyStyle=null
     * @private
     */
    #latestProxyStyle = null
    /**
     * Latest `drag:move` payload received while {@link #dragStart} is still awaiting `super.dragStart`.
     * @member {Object|null} #pendingMoveData=null
     * @private
     */
    #pendingMoveData = null
    /**
     * Proxies that already registered a post-mount style sync continuation.
     * @member {WeakSet} #syncedProxies
     * @private
     */
    #syncedProxies = new WeakSet()

    /**
     * @summary Syncs `moveHorizontal` and `moveVertical` flags when `orientation` changes.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetOrientation(value, oldValue) {
        this.moveHorizontal = value === 'horizontal';
        this.moveVertical   = value === 'vertical'
    }

    /**
     * @summary Re-registers the zone with `Neo.main.addon.DragDrop` when `windowId` changes.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        value && this.registerZone()
    }

    /**
     * @summary Validates `orientation` against `static orientations`.
     * @param {String} value
     * @param {String} oldValue
     * @returns {String}
     * @protected
     */
    beforeSetOrientation(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'orientation')
    }

    /**
     * @summary Computes the snapped, clamped `{startDate, endDate, resourceId}` for a pointer axis offset and target descriptor.
     * @param {Number} offset Axis-relative pixel offset (`px` from `axis.start`)
     * @param {Object|null} [target=null] Resolved drop target descriptor from `resolveTarget(data)`
     * @returns {{startDate: Date, endDate: Date, resourceId: *}}
     */
    datesFor(offset, target=null) {
        let
            me     = this,
            {axis} = me,
            snap   = me.initialSnapshot;

        if (!axis || !snap) {
            return null
        }

        let
            minMs       = Math.max(1, me.minimumDuration || axis.snapMinutes || 15) * MS_PER_MINUTE,
            axisStartMs = axis.start.getTime(),
            axisEndMs   = axis.end.getTime(),
            origStartMs = snap.startDate.getTime(),
            origEndMs   = snap.endDate.getTime(),
            durationMs  = Math.max(0, origEndMs - origStartMs),
            pointerMs   = axis.snap(axis.offsetToDate(offset)).getTime(),
            // An edge resize changes only the duration, never the row
            resourceId  = !me.resizeEdge && target?.resourceId !== undefined ? target.resourceId : snap.resourceId;

        let startMs, endMs;

        if (me.resizeEdge === 'start') {
            if (me.enableResizingAcrossOppositeEdge && pointerMs > origEndMs && origEndMs + minMs <= axisEndMs) {
                startMs = origEndMs;
                endMs   = Math.min(axisEndMs, Math.max(origEndMs + minMs, pointerMs))
            } else {
                endMs   = origEndMs;
                startMs = Math.max(axisStartMs, Math.min(pointerMs, endMs - minMs))
            }
        } else if (me.resizeEdge === 'end') {
            if (me.enableResizingAcrossOppositeEdge && pointerMs < origStartMs && origStartMs - minMs >= axisStartMs) {
                endMs   = origStartMs;
                startMs = Math.max(axisStartMs, Math.min(origStartMs - minMs, pointerMs))
            } else {
                startMs = origStartMs;
                endMs   = Math.min(axisEndMs, Math.max(pointerMs, startMs + minMs))
            }
        } else {
            // Full-bar move: preserve exact duration (including milestones, short events, and axis-spanning bars)
            startMs = Math.max(axisStartMs, Math.min(pointerMs, Math.max(axisStartMs, axisEndMs - durationMs)));
            endMs   = startMs + durationMs
        }

        return {
            startDate: new Date(startMs),
            endDate  : new Date(endMs),
            resourceId
        }
    }

    /**
     * @summary Commits the pending drop through `owner.commitTimelineEdit(...)` when present (or a single reactive
     * `record.set(...)` + `store.doSort()` otherwise), hands focus across cross-row `barId` replacement via
     * `restoreFrom`, or leaves the record untouched when `data.cancelled` is true.
     * @param {Object} [data={}]
     */
    dragEnd(data={}) {
        let
            me        = this,
            edge      = me.resizeEdge,
            owner     = me.owner,
            pending   = me.pendingDrop,
            prevBarId = me.getDraggedBarId(),
            record    = me.eventRecord;

        if (owner?.cls) {
            super.dragEnd(data)
        }

        if (!data?.cancelled && record && pending) {
            let updates = {
                startDate: pending.startDate,
                endDate  : pending.endDate
            };

            if (pending.resourceId !== undefined && !Events.sameResourceId(pending.resourceId, record.resourceId)) {
                updates.resourceId = pending.resourceId
            }

            let committed = updates;

            if (typeof owner?.commitTimelineEdit === 'function') {
                committed = owner.commitTimelineEdit(record, updates, {
                    resizeEdge: edge,
                    source    : edge ? 'resize' : 'drag'
                })
            } else {
                if (typeof record.set === 'function') {
                    record.set(updates)
                } else {
                    Object.assign(record, updates)
                }

                me.store?.doSort?.()
            }

            if (committed !== false && committed?.status !== 'refused') {
                if (prevBarId && typeof owner?.focus === 'function' && typeof owner.findBarId === 'function') {
                    let nextBarId = owner.findBarId(record.id);

                    if (nextBarId && nextBarId !== prevBarId) {
                        owner.focus({id: nextBarId, modality: 'pointer', preventScroll: true, restoreFrom: prevBarId})
                    }
                }

                me.fire('dropCommit', {
                    record,
                    ...updates
                })
            }
        }

        me.resetDragState()
    }

    /**
     * @summary Updates `pendingDrop` and proxy geometry along the active orientation during pointer movement.
     * @param {Object} data
     */
    dragMove(data={}) {
        let
            me     = this,
            {axis} = me;

        if (!axis || !me.initialSnapshot) {
            return
        }

        let
            target = me.resizeEdge ? null : me.resolveTarget(data),
            offset = me.pointerOffset(data),
            next   = me.datesFor(offset, target);

        if (!next) {
            return
        }

        me.pendingDrop = {
            ...next,
            targetId: target?.id || null
        };

        if (me.dragProxy) {
            let
                proxy = me.dragProxy,
                style = me.getDragProxyStyle(next, data);

            me.#latestProxyStyle = style;

            Neo.applyDeltas(me.windowId, [{
                id: proxy.id,
                style
            }]);

            if (!me.moveInMainThread && !proxy.mounted && proxy.mountedPromise && !me.#syncedProxies.has(proxy)) {
                me.#syncedProxies.add(proxy);

                proxy.mountedPromise.then(() => {
                    if (me.dragProxy === proxy && !proxy.isDestroyed && me.#latestProxyStyle) {
                        Neo.applyDeltas(me.windowId, [{
                            id   : proxy.id,
                            style: me.#latestProxyStyle
                        }])
                    }
                }).catch(() => null)
            }
        }

        me.fire('dragMove', {
            ...data,
            ...me.pendingDrop
        })
    }

    /**
     * @summary Computes proxy geometry for a snapped drop in the active axis coordinates.
     * @param {Object} next Candidate dates and resource.
     * @param {Object} data Pointer event data.
     * @returns {Object} Style delta for the drag proxy.
     */
    getDragProxyStyle(next, data) {
        let   start = this.axis.dateToOffset(next.startDate),
              end   = this.axis.dateToOffset(next.endDate),
              span  = Math.max(1, end - start);
        return this.orientation === 'horizontal'
            ? {left: `${start}px`, width: `${span}px`}
            : {top: `${start}px`, height: `${span}px`}
    }

    /**
     * @summary Runs the base `DragZone#dragStart` handshake (`getMainThreadConfigs()`), focuses the dragged bar
     * (`preventScroll: true`, `modality: 'pointer'`) so touch long-press gestures match mouse focus, captures the
     * initial record snapshot and press grab offset, and applies any `drag:move` frame buffered during setup.
     * @param {Object} data
     * @param {AbortSignal} [signal] Discards the snapshot when the press ended during setup.
     */
    async dragStart(data={}, signal) {
        let
            me     = this,
            record = me.eventRecord,
            {axis} = me;

        if (!record || !axis) {
            return
        }

        let
            rtlReady   = me._pendingRtl,
            startToken = me.#activeStart = {};
        let   pendingMove = null;
        me._pendingRtl     = null;
        me.#pendingMoveData = null;

        try {
            if (me.owner?.cls) {
                await super.dragStart({
                    clientX: data.clientX ?? 0,
                    clientY: data.clientY ?? 0,
                    ...data,
                    path      : data.path       || [],
                    targetPath: data.targetPath || []
                }, signal);
                if (signal?.aborted || me.#activeStart !== startToken) return
            }

            if (rtlReady) {
                let resolved = await rtlReady;
                if (signal?.aborted || me.#activeStart !== startToken) return;
                if (resolved) {
                    me.rtl         = resolved.rtl;
                    me.trackOrigin = resolved.trackOrigin
                }
            }

            pendingMove = me.#pendingMoveData
        } finally {
            if (me.#activeStart === startToken) {
                me.#activeStart     = null;
                me.#pendingMoveData = null
            }
        }

        let barId = me.getDraggedBarId();

        if (barId && typeof me.owner?.focus === 'function') {
            me.owner.focus({id: barId, modality: 'pointer', preventScroll: true})
        }

        let seed = me._emptyTrackSeed;
        me.initialSnapshot = {
            startDate : DateUtil.clone(record.startDate ?? seed?.startDate),
            endDate   : DateUtil.clone(record.endDate ?? seed?.endDate),
            resourceId: record.resourceId
        };

        let
            barStartOffset = axis.dateToOffset(record.startDate ?? seed?.startDate),
            rawPointer     = me.rawPointerPosition(data);

        // When resizing an edge, the pointer drives the active edge directly (grabOffset = 0);
        // when moving a bar, preserve where inside the bar the pointer grabbed.
        me.grabOffset  = me.resizeEdge ? 0 : (rawPointer - barStartOffset);
        me.pendingDrop = null;

        me.dragMove(pendingMove || data)
    }

    /**
     * @summary Returns the DOM/VDOM `id` of the active `.neo-timeline-bar` `dragElement`, excluding container fallback roots (`owner.vdom`).
     * @returns {String|null}
     * @protected
     */
    getDraggedBarId() {
        let
            {dragElement, owner} = this,
            id                   = dragElement?.id;

        if (!id || dragElement === owner?.vdom || id === owner?.id) {
            return null
        }

        return id
    }

    /**
     * @summary Resolves the bounding rect of `dragElement` from `data.path` or `data.targetPath`, falling back to a zero rect when synthetic payloads omit `rect`.
     * @param {Object} [data={}]
     * @returns {Object}
     */
    getDragElementRect(data={}) {
        let root = this.getDragElementRoot();

        if (root?.id) {
            let rect = super.getDragElementRect({
                path      : data?.path       || [],
                targetPath: data?.targetPath || []
            });

            if (rect) {
                return rect
            }
        }

        return root?.rect || {height: 0, left: 0, top: 0, width: 0, x: 0, y: 0}
    }

    /**
     * @summary Returns the active `dragElement` VDOM node, or a synthetic `{id}` descriptor for `owner` / `this` when no element is assigned yet.
     * @returns {Object}
     */
    getDragElementRoot() {
        return super.getDragElementRoot() || this.owner?.vdom || {id: this.owner?.id || this.id}
    }

    /**
     * @summary Returns the main-thread `DragDrop.setConfigs` handshake descriptor for this timeline drag zone.
     * An edge resize locks the axis perpendicular to `orientation`; whole-bar moves stay free on both axes.
     * @returns {Object}
     * @protected
     */
    getMainThreadConfigs() {
        let me = this;

        return {
            ...super.getMainThreadConfigs(),
            alwaysFireDragMove: me.alwaysFireDragMove,
            dragElementRootId : me.getRegistrationRootId(),
            moveHorizontal    : me.orientation === 'horizontal' || !me.resizeEdge,
            moveVertical      : me.orientation === 'vertical'   || !me.resizeEdge
        }
    }

    /**
     * @summary Uses the owning container's root id when available so `registerZone`, `setConfigs`, and `unregisterZone` share one stable registration key across virtualized bar re-renders.
     * @returns {String|null}
     * @protected
     */
    getRegistrationRootId() {
        return this.owner?.id || super.getRegistrationRootId() || null
    }

    /**
     * @summary Cancels the active drag on Escape / gesture cancel, clearing `pendingDrop` so `dragEnd({cancelled: true})` never mutates `eventRecord`.
     * @param {Object} [data={}]
     */
    onDragCancel(data={}) {
        this.pendingDrop = null;
        super.onDragCancel(data)
    }

    /**
     * @summary Entry point invoked by `Neo.manager.DomEvent` when a `'drag:end'` event carries `data.dragZoneId === this.id`.
     * @param {Object} [data={}]
     */
    onDragEnd(data={}) {
        if (this.initialSnapshot) {
            this.dragEnd(data)
        }
    }

    /**
     * @summary Entry point invoked by `Neo.manager.DomEvent` when a `'drag:move'` event carries `data.dragZoneId === this.id`.
     * Buffers the latest frame received while {@link #dragStart} is still awaiting `super.dragStart` so pre-delay
     * catch-up moves apply once `initialSnapshot` is ready.
     * @param {Object} [data={}]
     */
    onDragMove(data={}) {
        if (this.initialSnapshot) {
            this.dragMove(data)
        } else if (this.#activeStart) {
            this.#pendingMoveData = data
        }
    }

    /**
     * @summary Extracts the axis-relative offset (`px` from `axis.start`) for a pointer event payload.
     * @param {Object} data
     * @returns {Number}
     */
    pointerOffset(data={}) {
        return this.rawPointerPosition(data) - this.grabOffset
    }

    /**
     * @summary Computes the raw pointer position along the active orientation relative to `trackOrigin`.
     * @param {Object} data
     * @returns {Number}
     * @protected
     */
    rawPointerPosition(data={}) {
        if (typeof data.axisOffset === 'number') {
            return data.axisOffset
        }

        let
            me          = this,
            clientCoord = me.orientation === 'horizontal'
                ? (data.clientX ?? data.x ?? 0)
                : (data.clientY ?? data.y ?? 0);

        if (me.orientation === 'horizontal' && me.rtl) {
            return (me.trackOrigin || 0) - clientCoord
        }

        return clientCoord - (me.trackOrigin || 0)
    }

    /**
     * @summary Clears transient drag state after `dragEnd` or `onDragCancel`.
     * @protected
     */
    resetDragState() {
        this.#activeStart      = null;
        this.#latestProxyStyle = null;
        this.#pendingMoveData  = null;
        this.set({
            grabOffset     : 0,
            initialSnapshot: null,
            pendingDrop    : null,
            resizeEdge     : null
        });
        this._emptyTrackSeed   = null
    }

    /**
     * @summary Hook that resolves the drop target row/resource from `data.targetPath` or `data.path`.
     * @param {Object} data
     * @returns {{id: String, resourceId: *}|null}
     */
    resolveTarget(data={}) {
        let
            path      = data.targetPath || data.path || [],
            targetCls = this.targetCls;

        for (const node of path) {
            let cls = node?.cls;
            if (Array.isArray(cls) ? cls.includes(targetCls) : (typeof cls === 'string' && cls.split(/\s+/).includes(targetCls))) {
                return {
                    id        : node.id,
                    resourceId: node.resourceId ?? node.data?.resourceId
                }
            }
        }

        return null
    }
}

/**
 * Fires for each accepted drag movement, with the original `drag:move` data and the pending snapped drop.
 * @event dragMove
 * @param {Object}      data
 * @param {Date}        data.startDate The pending start date
 * @param {Date}        data.endDate   The pending end date
 * @param {*}           data.resourceId The pending resource id, unchanged from the original for an edge resize
 * @param {String|null} data.targetId  The resolved drop row id, or null for an edge resize or no target
 */

/**
 * Fires after a drop commit was accepted. Cancelled or refused drops do not fire it.
 * @event dropCommit
 * @param {Object} data
 * @param {Object} data.record          The dragged event or task record
 * @param {Date}   data.startDate       The committed start date
 * @param {Date}   data.endDate         The committed end date
 * @param {*}      [data.resourceId]    The changed resource id, omitted when the resource did not change
 */

export default Neo.setupClass(EventDragZone);
