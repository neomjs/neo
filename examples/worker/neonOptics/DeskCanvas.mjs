import OpticsPhysics from './OpticsPhysics.mjs';
import SharedCanvas  from '../../../src/app/SharedCanvas.mjs';

/**
 * @summary App Worker host for one window's `OffscreenCanvas` inside Neon Optics "Across the Desk".
 *
 * Bridges each OS window's canvas DOM rectangle and local pointer/wheel/keyboard gestures to
 * `DeskCoordinator` and the multi-surface `DeskRenderer` singleton in `Neo.worker.Canvas`.
 *
 * @class Neo.examples.worker.neonOptics.DeskCanvas
 * @extends Neo.app.SharedCanvas
 */
class DeskCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.DeskCanvas'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.DeskCanvas',
        /**
         * @member {String[]} cls=['neon-optics-desk-canvas']
         * @reactive
         */
        cls: ['neon-optics-desk-canvas'],
        /**
         * @member {String} rendererClassName='Neo.examples.worker.neonOptics.canvas.DeskRenderer'
         */
        rendererClassName: 'Neo.examples.worker.neonOptics.canvas.DeskRenderer',
        /**
         * @member {String} rendererImportPath='examples/worker/neonOptics/canvas/DeskRenderer.mjs'
         */
        rendererImportPath: 'examples/worker/neonOptics/canvas/DeskRenderer.mjs',
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'canvas', 'aria-label': 'Neon Optics desktop optical window', tabIndex: 0}
    }

    /**
     * Active pointer drag state `{id, offsetX, offsetY, part}` in window-local CSS pixels.
     * @member {Object|null} dragState=null
     * @protected
     */
    dragState = null
    /**
     * Latest local optical element snapshot `{id, kind, x, y, ...}` owned by this window.
     * @member {Object|null} localElement=null
     * @protected
     */
    localElement = null

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([{
            keydown   : me.onKeyDown,
            mousedown : me.onDeskMouseDown,
            mouseleave: me.onDeskMouseUp,
            mousemove : {fn: me.onDeskMouseMove, local: true},
            mouseup   : me.onDeskMouseUp,
            wheel     : {fn: me.onDeskWheel, local: true, passive: false},
            scope     : me
        }])
    }

    /**
     * @summary Marks the canvas drawn once `DeskRenderer` paints its first WebGL2 frame for this window.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    async afterSetIsCanvasReady(value, oldValue) {
        super.afterSetIsCanvasReady(value, oldValue);

        if (value) {
            let me = this;

            me.fire('deskCanvasReady', {canvasId: me.getCanvasId(), rect: me.canvasRect, windowId: me.windowId});

            let drawn = await me.renderer.whenDrawn({canvasId: me.getCanvasId(), windowId: me.windowId});

            if (!me.isDestroyed && me.isCanvasReady) {
                me.drawn = drawn
            }
        }
    }

    /**
     * @summary Reads this surface's live worker stats (`drawn`, `frames`, `capture`, `viewRect`).
     * @returns {Promise<Object|null>}
     */
    getDeskStats() {
        let me = this;

        return me.renderer?.getDeskStats({canvasId: me.getCanvasId(), windowId: me.windowId})
    }

    /**
     * @summary Starts dragging or rotating this window's local optical element.
     * @param {Object} data Pointer down payload
     * @protected
     */
    onDeskMouseDown(data) {
        let me = this,
            pt = me.getPointerPosition(data),
            el = me.localElement,
            hit;

        if (!pt || !el) {
            return
        }

        hit = OpticsPhysics.hitTestElement({elements: [el], selectedId: el.id, x: pt.x, y: pt.y});

        if (!hit) {
            return
        }

        me.dragState = {
            id     : el.id,
            offsetX: el.x - pt.x,
            offsetY: el.y - pt.y,
            part   : hit.part
        }
    }

    /**
     * @summary Continuously updates local element position or angle while dragging inside this window.
     * @param {Object} data Pointer move payload
     * @protected
     */
    onDeskMouseMove(data) {
        let me   = this,
            drag = me.dragState,
            el   = me.localElement,
            angle, pt, rect, x, y;

        if (!drag || !el) {
            return
        }

        pt = me.getPointerPosition(data);

        if (!pt) {
            return
        }

        if (drag.part === 'rotate') {
            angle = Math.round((Math.atan2(pt.y - el.y, pt.x - el.x) * 180 / Math.PI) * 10) / 10;

            me.fire('deskElementMutate', {patch: {angle}})
        } else {
            rect = me.canvasRect || {height: 320, width: 360};
            x    = Math.round(Math.max(24, Math.min(rect.width  - 24, pt.x + drag.offsetX)));
            y    = Math.round(Math.max(24, Math.min(rect.height - 24, pt.y + drag.offsetY)));

            me.fire('deskElementMutate', {localX: x, localY: y})
        }
    }

    /**
     * @summary Ends an active local element drag.
     * @protected
     */
    onDeskMouseUp() {
        this.dragState = null
    }

    /**
     * @summary Rotates this window's optical element smoothly on mouse wheel.
     * @param {Object} data
     * @protected
     */
    onDeskWheel(data) {
        let delta = data.deltaY > 0 ? 3 : -3;

        this.fire('deskElementRotate', {deltaDeg: delta})
    }

    /**
     * @summary Handles keyboard nudging and `[` / `]` rotation for this window's optical element.
     * @param {Object} data
     * @protected
     */
    onKeyDown(data) {
        let me   = this,
            key  = data.key,
            step = data.shiftKey ? 20 : 6;

        if (key === 'ArrowLeft') {
            me.fire('deskElementNudge', {dx: -step, dy: 0})
        } else if (key === 'ArrowRight') {
            me.fire('deskElementNudge', {dx: step, dy: 0})
        } else if (key === 'ArrowUp') {
            me.fire('deskElementNudge', {dx: 0, dy: -step})
        } else if (key === 'ArrowDown') {
            me.fire('deskElementNudge', {dx: 0, dy: step})
        } else if (key === '[' || key === 'q' || key === 'Q') {
            me.fire('deskElementRotate', {deltaDeg: -5})
        } else if (key === ']' || key === 'e' || key === 'E') {
            me.fire('deskElementRotate', {deltaDeg: 5})
        }
    }

    /**
     * @summary Updates this canvas's backing store and notifies `DeskCoordinator` of the new viewport-relative rect.
     * @param {Object|null} [rect]
     * @param {Object|null} [pointerRect=rect]
     * @returns {Promise<void>}
     */
    async updateSize(rect, pointerRect=rect) {
        let me = this;

        await super.updateSize(rect, pointerRect);

        if (!me.isDestroyed && me.canvasRect) {
            me.fire('deskRectChange', {canvasRect: me.canvasRect, windowId: me.windowId})
        }
    }
}

export default Neo.setupClass(DeskCanvas);
