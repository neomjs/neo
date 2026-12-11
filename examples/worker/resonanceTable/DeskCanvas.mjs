import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

const HIT_RADIUS_PX = 42;

/**
 * @summary SharedWorker `OffscreenCanvas` surface for one Resonance Table "Across the Desk" OS window.
 *
 * Bridges DOM geometry (`canvasRect` + DPR) to {@link Neo.examples.worker.resonanceTable.DeskCoordinator}
 * and supports pointer dragging of the window's local apparatus element or stirring open wave impulses.
 *
 * @class Neo.examples.worker.resonanceTable.DeskCanvas
 * @extends Neo.app.SharedCanvas
 */
class DeskCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.resonanceTable.DeskCanvas'
         * @protected
         */
        className: 'Neo.examples.worker.resonanceTable.DeskCanvas',
        /**
         * @member {String[]} cls=['resonance-desk-canvas']
         * @reactive
         */
        cls: ['resonance-desk-canvas'],
        /**
         * @member {String} rendererClassName='Neo.examples.worker.resonanceTable.canvas.DeskRenderer'
         */
        rendererClassName: 'Neo.examples.worker.resonanceTable.canvas.DeskRenderer',
        /**
         * @member {String} rendererImportPath='examples/worker/resonanceTable/canvas/DeskRenderer.mjs'
         */
        rendererImportPath: 'examples/worker/resonanceTable/canvas/DeskRenderer.mjs',
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'canvas', 'aria-label': 'Across the Desk interactive wave field slice', role: 'img', tabindex: 0}
    }

    /** @member {Boolean} draggingElement=false */
    draggingElement = false
    /** @member {Object|null} localElement=null */
    localElement = null
    /** @member {Boolean} pointerDown=false */
    pointerDown = false

    /**
     * @summary Registers pointer listeners on the canvas for moving apparatus or stirring wave ripples.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners({
            pointerdown: me.onPointerDown,
            pointermove: me.onPointerMove,
            pointerup  : me.onPointerUp,
            scope      : me
        })
    }

    /**
     * @summary Notifies the parent `DeskWindow` once `DeskRenderer` is ready and marks `data-drawn="true"` after first paint.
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
            x: Math.max(12, Math.min(rect.width  - 12, data.clientX - rect.left)),
            y: Math.max(12, Math.min(rect.height - 12, data.clientY - rect.top))
        }
    }

    /**
     * @summary Returns `true` when local point `{x, y}` hits this window's apparatus element.
     * @param {Number} x
     * @param {Number} y
     * @returns {Boolean}
     * @protected
     */
    hitsLocalElement(x, y) {
        let el = this.localElement;

        if (!el) {
            return false
        }

        if (el.kind === 'baffle') {
            return Math.hypot(x - el.x, y - el.y) <= Math.max(HIT_RADIUS_PX, (el.length || 240) * 0.35)
        }

        if (el.kind === 'lens') {
            return Math.hypot(x - el.x, y - el.y) <= Math.max(HIT_RADIUS_PX, (el.height || 200) * 0.38)
        }

        return Math.hypot(x - el.x, y - el.y) <= HIT_RADIUS_PX
    }

    /**
     * @summary Starts either an apparatus drag or a water-stir impulse on pointer down.
     * @param {Object} data
     * @protected
     */
    onPointerDown(data) {
        let me  = this,
            pos = me.eventToLocal(data);

        if (!pos) {
            return
        }

        me.pointerDown     = true;
        me.draggingElement = me.hitsLocalElement(pos.x, pos.y);

        if (me.draggingElement) {
            me.fire('deskElementMove', {localX: pos.x, localY: pos.y, windowId: me.windowId})
        } else {
            me.fire('deskImpulse', {localX: pos.x, localY: pos.y, windowId: me.windowId})
        }
    }

    /**
     * @summary Updates apparatus coordinates during drag or stirs continuous wake ripples.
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

        if (me.draggingElement) {
            me.fire('deskElementMove', {localX: pos.x, localY: pos.y, windowId: me.windowId})
        } else {
            me.fire('deskImpulse', {localX: pos.x, localY: pos.y, windowId: me.windowId})
        }
    }

    /**
     * @summary Ends the active pointer interaction.
     * @protected
     */
    onPointerUp() {
        this.draggingElement = false;
        this.pointerDown     = false
    }

    /**
     * @summary Forwards live canvas DOM rect and DPR changes to the parent `DeskWindow`.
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
