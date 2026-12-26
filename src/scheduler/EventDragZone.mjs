import EventDragZone from '../timeline/draggable/EventDragZone.mjs';

/**
 * @summary Scheduler-specific timeline drag and resize zone (`Neo.scheduler.EventDragZone`) that resolves cross-resource drop targets from `Neo.grid.Row` nodes.
 * @description Subclasses {@link Neo.timeline.draggable.EventDragZone} so the drag zone owns its gesture lifecycle end to end:
 * `Neo.manager.DomEvent` routes `drag:move`, `drag:end`, and `drag:cancel` directly to this zone by `dragZoneId`,
 * {@link #resolveTarget} reads the resource from the target row of this grid, and `dragEnd` commits
 * through the owning {@link Neo.scheduler.Container}'s timeline edit hook.
 * @class Neo.scheduler.EventDragZone
 * @extends Neo.timeline.draggable.EventDragZone
 */
class SchedulerEventDragZone extends EventDragZone {
    #pendingStart = null

    static config = {
        /**
         * @member {String} className='Neo.scheduler.EventDragZone'
         * @protected
         */
        className: 'Neo.scheduler.EventDragZone',
        /**
         * @member {String} ntype='scheduler-event-dragzone'
         * @protected
         */
        ntype: 'scheduler-event-dragzone'
    }

    /**
     * @summary True while this booking's drag-start handshake is outstanding.
     * @returns {Boolean}
     */
    get isDragStarting() { return this.#pendingStart !== null }

    /**
     * @summary Cancels setup before a late response can create a preview or change the booking.
     * @returns {Boolean} Whether a start was pending.
     * @protected
     */
    cancelPendingStart() {
        let me = this;

        if (!me.#pendingStart) return false;
        me.#pendingStart.abort();
        me.#pendingStart = null;
        me.clearDragVisuals();
        me.resetDragState();
        me.data = null;
        return true
    }

    /**
     * @summary Retires the body-mounted preview when its Scheduler is removed.
     * @param {...any} args
     */
    destroy(...args) {
        let me = this;

        if (!me.cancelPendingStart() && me.dragProxy) me.clearDragVisuals();
        super.destroy(...args)
    }

    /**
     * @summary Starts a booking gesture and releases its preview if setup fails.
     * @param {Object} [data={}] Pointer event data.
     */
    async dragStart(data={}) {
        let me           = this,
            {resizeEdge} = me,
            start;

        if (me.cancelPendingStart()) me.resizeEdge = resizeEdge;
        start = me.#pendingStart = new AbortController();
        try {
            await super.dragStart(data, start.signal)
        } catch (error) {
            if (start.signal.aborted) return;
            me.cancelPendingStart();
            throw error
        } finally {
            if (start === me.#pendingStart) me.#pendingStart = null
        }
    }

    /**
     * @summary Positions a floating preview in viewport coordinates while preserving snapped width.
     * An edge resize pins the preview to its own row; whole-bar moves follow the pointer.
     * @param {Object} next Candidate dates and resource.
     * @param {Object} data Pointer event data.
     * @returns {Object} Style delta for the drag proxy.
     */
    getDragProxyStyle(next, data) {
        let
            me     = this,
            style  = super.getDragProxyStyle(next, data),
            offset = parseFloat(style.left),
            width  = parseFloat(style.width),
            left   = me.rtl ? (me.trackOrigin || 0) - offset - width : (me.trackOrigin || 0) + offset,
            top    = me.resizeEdge && me.dragElementRect ? me.dragElementRect.top : (data.clientY ?? 0) - (me.offsetY || 0);

        return {...style, left: `${left}px`, top: `${top}px`}
    }

    /**
     * @summary Escape cancels the current press even while the main thread is answering.
     * @param {Object} data Pointer event data.
     */
    onDragCancel(data) {
        if (!this.cancelPendingStart()) super.onDragCancel(data)
    }

    /**
     * @summary A release during startup ends the press before an edit exists.
     * @param {Object} data Pointer event data.
     */
    onDragEnd(data) {
        if (!this.cancelPendingStart()) super.onDragEnd(data)
    }

    /**
     * @summary Resolves the owning grid's target row from `data.targetPath` or `data.path`.
     * @param {Object} [data={}]
     * @returns {{id: String, resourceId: *}|null}
     */
    resolveTarget(data={}) {
        let
            owner = this.owner,
            path  = data.targetPath || data.path || [];

        for (const node of path) {
            if (!node) {
                continue
            }

            let cls = Array.isArray(node.cls)
                ? node.cls
                : typeof node.cls === 'string'
                    ? node.cls.split(/\s+/)
                    : [];

            if (cls.includes('neo-grid-row')) {
                let row = node.id ? Neo.getComponent(node.id) : null;
                if (!row?.record || row.parent.gridContainer !== owner) return null;
                let resourceId = owner.timelineColumn.getResourceId(row.record);
                return resourceId == null ? null : {id: node.id, resourceId}
            }
        }

        // Explicit custom targets retain the generic drag-zone contract; the default is not a Scheduler row.
        return this.targetCls === EventDragZone.config.targetCls ? null : super.resolveTarget(data)
    }
}

export default Neo.setupClass(SchedulerEventDragZone);
