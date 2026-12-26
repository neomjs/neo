import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

/**
 * @summary SharedWorker `OffscreenCanvas` surface for one Aether Tunnel "Across the Desk" OS window.
 *
 * Bridges live DOM canvas geometry (`canvasRect` + DPR) to {@link Neo.examples.worker.aetherTunnel.DeskCoordinator}
 * and forwards pointer stirs into the unified multi-window CFD field inside `Neo.worker.Canvas`.
 *
 * @class Neo.examples.worker.aetherTunnel.DeskCanvas
 * @extends Neo.app.SharedCanvas
 */
class DeskCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.aetherTunnel.DeskCanvas'
         * @protected
         */
        className: 'Neo.examples.worker.aetherTunnel.DeskCanvas',
        /**
         * @member {String[]} cls=['aether-desk-canvas']
         * @reactive
         */
        cls: ['aether-desk-canvas'],
        /**
         * @member {String} rendererClassName='Neo.examples.worker.aetherTunnel.canvas.DeskRenderer'
         */
        rendererClassName: 'Neo.examples.worker.aetherTunnel.canvas.DeskRenderer',
        /**
         * @member {String} rendererImportPath='examples/worker/aetherTunnel/canvas/DeskRenderer.mjs'
         */
        rendererImportPath: 'examples/worker/aetherTunnel/canvas/DeskRenderer.mjs',
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'canvas', 'aria-label': 'Across the Desk live Navier-Stokes wind tunnel slice', role: 'img', tabindex: 0}
    }

    /**
     * @member {Object|null} lastPointer=null
     * @protected
     */
    lastPointer = null
    /**
     * @member {Boolean} pointerDown=false
     * @protected
     */
    pointerDown = false

    /**
     * @summary Registers pointer listeners so dragging in any desk window stirs the shared airflow.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([{
            pointercancel: me.onPointerUp,
            pointerdown  : me.onPointerDown,
            pointerleave : me.onPointerUp,
            pointermove  : {fn: me.onPointerMove, local: true},
            pointerup    : me.onPointerUp,
            scope        : me
        }])
    }

    /**
     * @summary Notifies `DeskWindow` when the offscreen surface is bound to `DeskRenderer` and marks `data-drawn="true"` after first paint.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    async afterSetIsCanvasReady(value, oldValue) {
        super.afterSetIsCanvasReady(value, oldValue);

        let me = this;

        if (value) {
            let canvasId = me.getCanvasId();

            me.fire('deskCanvasReady', {
                canvasId,
                canvasRect: me.canvasRect,
                dpr       : me.dpr || 1,
                windowId  : me.windowId
            });

            let drawn = await me.renderer?.whenDrawn?.({canvasId, windowId: me.windowId});

            if (drawn && !me.isDestroyed) {
                me.vdom['data-drawn'] = 'true';
                me.update()
            }
        }
    }

    /**
     * @summary Converts a DOM pointer event into local canvas CSS pixels.
     * @param {Object} data
     * @returns {{x: Number, y: Number}|null}
     * @protected
     */
    eventToLocal(data) {
        let rect = this.canvasRect;

        if (!rect || rect.width <= 0 || rect.height <= 0) {
            return null
        }

        return {
            x: Math.max(0, Math.min(rect.width,  data.clientX - rect.left)),
            y: Math.max(0, Math.min(rect.height, data.clientY - rect.top))
        }
    }

    /**
     * @summary Begins pointer airflow stirring inside this desk window.
     * @param {Object} data
     * @protected
     */
    onPointerDown(data) {
        let me  = this,
            pos = me.eventToLocal(data);

        if (!pos) {
            return
        }

        me.pointerDown = true;
        me.lastPointer = pos;
        me.fire('deskStir', {dx: 0.4, dy: 0, localX: pos.x, localY: pos.y, windowId: me.windowId})
    }

    /**
     * @summary Continues injecting directional smoke & momentum along pointer motion.
     * @param {Object} data
     * @protected
     */
    onPointerMove(data) {
        let me = this;

        if (!me.pointerDown) {
            return
        }

        let pos = me.eventToLocal(data);

        if (!pos) {
            return
        }

        let prev = me.lastPointer || pos,
            dx   = (pos.x - prev.x) * 0.08,
            dy   = -(pos.y - prev.y) * 0.08;

        me.lastPointer = pos;
        me.fire('deskStir', {dx, dy, localX: pos.x, localY: pos.y, windowId: me.windowId})
    }

    /**
     * @summary Ends the active pointer stir gesture.
     * @protected
     */
    onPointerUp() {
        this.pointerDown = false;
        this.lastPointer = null
    }

    /**
     * @summary Forwards live canvas DOM rect and DPR updates to the parent `DeskWindow`.
     * @param {Object} [rect]
     * @returns {Promise<void>}
     */
    async updateSize(rect) {
        let me = this;

        await super.updateSize(rect);

        if (!me.isDestroyed && me.canvasRect) {
            me.fire('deskRectChange', {
                canvasRect: me.canvasRect,
                dpr       : me.dpr || 1,
                windowId  : me.windowId
            })
        }
    }
}

export default Neo.setupClass(DeskCanvas);
