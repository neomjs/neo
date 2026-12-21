import OpticsPhysics from './OpticsPhysics.mjs';
import SharedCanvas  from '../../../src/app/SharedCanvas.mjs';

/**
 * @summary App Worker host for the WebGL2 Neon Optics OffscreenCanvas.
 *
 * Maps pointer coordinates cleanly onto the `1000 × 620` mm bench coordinate system, supports direct
 * drag-to-move, drag-handle rotation, wheel fine-rotation, and keyboard nudging, while delegating
 * all spectral ray tracing and GLSL rendering to `BenchRenderer` inside `Neo.worker.Canvas`.
 *
 * @class Neo.examples.worker.neonOptics.BenchCanvas
 * @extends Neo.app.SharedCanvas
 */
class BenchCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.BenchCanvas'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.BenchCanvas',
        /**
         * @member {String[]} cls=['neon-optics-bench-canvas']
         * @reactive
         */
        cls: ['neon-optics-bench-canvas'],
        /**
         * @member {String} rendererClassName='Neo.examples.worker.neonOptics.canvas.BenchRenderer'
         */
        rendererClassName: 'Neo.examples.worker.neonOptics.canvas.BenchRenderer',
        /**
         * @member {String} rendererImportPath='examples/worker/neonOptics/canvas/BenchRenderer.mjs'
         */
        rendererImportPath: 'examples/worker/neonOptics/canvas/BenchRenderer.mjs',
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'canvas', 'aria-label': 'Neon Optics interactive optical bench', tabIndex: 0}
    }

    /**
     * Active pointer drag state `{id, part, offsetX, offsetY}` while a visitor moves or rotates an element.
     * @member {Object|null} dragState=null
     * @protected
     */
    dragState = null
    /**
     * @member {Boolean} pendingAutoSweep=true
     * @protected
     */
    pendingAutoSweep = true
    /**
     * Last pushed scene snapshot so a newly mounted or transferred window paints immediately.
     * @member {Object|null} pendingScene=null
     * @protected
     */
    pendingScene = null

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([{
            keydown   : me.onKeyDown,
            mousedown : me.onBenchMouseDown,
            mouseleave: me.onBenchMouseUp,
            mousemove : {fn: me.onBenchMouseMove, local: true},
            mouseup   : me.onBenchMouseUp,
            wheel     : {fn: me.onBenchWheel, local: true, passive: false},
            scope     : me
        }])
    }

    /**
     * @summary Pushes the latest scene and auto-sweep state once the WebGL2 worker surface initializes.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    async afterSetIsCanvasReady(value, oldValue) {
        super.afterSetIsCanvasReady(value, oldValue);

        if (value) {
            let me = this,
                drawn;

            await me.renderer.setAutoSweep({canvasId: me.getCanvasId(), enabled: me.pendingAutoSweep, windowId: me.windowId});

            if (me.pendingScene) {
                await me.pushScene(me.pendingScene.elements, me.pendingScene.selectedId)
            }

            drawn = await me.renderer.whenDrawn({canvasId: me.getCanvasId(), windowId: me.windowId});

            if (!me.isDestroyed && me.isCanvasReady) {
                me.drawn = drawn
            }
        }
    }

    /**
     * @summary Announces an intentional main-thread freeze to the Canvas Worker renderer.
     * @param {Number} duration Block duration in milliseconds
     * @returns {Promise<void>}
     */
    announceBlock(duration) {
        let me = this;

        return me.renderer.announceBlock({canvasId: me.getCanvasId(), duration, windowId: me.windowId})
    }

    /**
     * @summary Converts a canvas-local CSS pixel point `{x, y}` into canonical `1000 × 620` mm bench coordinates.
     * @param {{x: Number, y: Number}|null} pt Canvas-local CSS point
     * @returns {{x: Number, y: Number}|null}
     * @protected
     */
    cssToBench(pt) {
        let rect = this.canvasRect,
            availH, availW, bh, bw, bx, by, h, pad, scale, w;

        if (!pt || !rect || !rect.width || !rect.height) {
            return null
        }

        w      = rect.width;
        h      = rect.height;
        pad    = Math.min(w, h) * 0.024;
        availW = Math.max(1, w - pad * 2);
        availH = Math.max(1, h - pad * 2);
        scale  = Math.min(availW / OpticsPhysics.BENCH_WIDTH, availH / OpticsPhysics.BENCH_HEIGHT);
        bw     = OpticsPhysics.BENCH_WIDTH * scale;
        bh     = OpticsPhysics.BENCH_HEIGHT * scale;
        bx     = (w - bw) * 0.5;
        by     = (h - bh) * 0.5;

        return {
            x: ((pt.x - bx) / bw) * OpticsPhysics.BENCH_WIDTH,
            y: ((pt.y - by) / bh) * OpticsPhysics.BENCH_HEIGHT
        }
    }

    /**
     * @summary Reads live Canvas Worker FPS, frame count, and ray stats.
     * @returns {Promise<Object>}
     */
    getStats() {
        let me = this;

        return me.renderer.getStats({canvasId: me.getCanvasId(), windowId: me.windowId})
    }

    /**
     * @summary Starts dragging or rotating the hit-tested optical element.
     * @param {Object} data Pointer down payload
     * @protected
     */
    onBenchMouseDown(data) {
        let me    = this,
            local = me.getPointerPosition(data),
            pt    = me.cssToBench(local),
            scene = me.pendingScene,
            hit, target;

        if (!pt || !scene) {
            return
        }

        hit = OpticsPhysics.hitTestElement({elements: scene.elements, selectedId: scene.selectedId, x: pt.x, y: pt.y});

        if (!hit) {
            return
        }

        target = scene.elements.find(e => e.id === hit.id);

        if (!target) {
            return
        }

        me.dragState = {
            id     : hit.id,
            offsetX: target.x - pt.x,
            offsetY: target.y - pt.y,
            part   : hit.part
        };

        me.fire('benchSelect', {id: hit.id})
    }

    /**
     * @summary Updates element position or angle continuously during a pointer drag.
     * @param {Object} data Pointer move payload
     * @protected
     */
    onBenchMouseMove(data) {
        let me   = this,
            drag = me.dragState,
            angle, local, pt, target, x, y;

        if (!drag) {
            return
        }

        local = me.getPointerPosition(data);
        pt    = me.cssToBench(local);

        if (!pt) {
            return
        }

        if (drag.part === 'rotate') {
            target = me.pendingScene?.elements.find(e => e.id === drag.id);

            if (target) {
                angle = Math.round((Math.atan2(pt.y - target.y, pt.x - target.x) * 180 / Math.PI) * 10) / 10;
                me.fire('benchElementEdit', {id: drag.id, patch: {angle}})
            }
        } else {
            x = Math.round(Math.max(24, Math.min(OpticsPhysics.BENCH_WIDTH  - 24, pt.x + drag.offsetX)));
            y = Math.round(Math.max(24, Math.min(OpticsPhysics.BENCH_HEIGHT - 24, pt.y + drag.offsetY)));

            me.fire('benchElementEdit', {id: drag.id, patch: {x, y}})
        }
    }

    /**
     * @summary Finishes an active pointer drag and notifies the workspace to sync the share URL.
     * @protected
     */
    onBenchMouseUp() {
        let me = this;

        if (me.dragState) {
            me.dragState = null;
            me.fire('benchDragEnd')
        }
    }

    /**
     * @summary Rotates the currently selected optical element smoothly on mouse wheel.
     * @param {Object} data Wheel event payload
     * @protected
     */
    onBenchWheel(data) {
        let delta = data.deltaY > 0 ? 3 : -3;

        this.fire('benchRotate', {deltaDeg: delta})
    }

    /**
     * @summary Handles arrow-key nudging (`Shift` for 25 mm) and `[` / `]` rotation on the selected element.
     * @param {Object} data Keyboard event payload
     * @protected
     */
    onKeyDown(data) {
        let me   = this,
            key  = data.key,
            step = data.shiftKey ? 25 : 8;

        if (key === 'ArrowLeft') {
            me.fire('benchNudge', {dx: -step, dy: 0})
        } else if (key === 'ArrowRight') {
            me.fire('benchNudge', {dx: step, dy: 0})
        } else if (key === 'ArrowUp') {
            me.fire('benchNudge', {dx: 0, dy: -step})
        } else if (key === 'ArrowDown') {
            me.fire('benchNudge', {dx: 0, dy: step})
        } else if (key === '[' || key === 'q' || key === 'Q') {
            me.fire('benchRotate', {deltaDeg: -5})
        } else if (key === ']' || key === 'e' || key === 'E') {
            me.fire('benchRotate', {deltaDeg: 5})
        }
    }

    /**
     * @summary Pushes the latest optical elements and selection into the WebGL2 Canvas Worker.
     * @param {Object[]}    elements   Optical elements array
     * @param {String|null} selectedId Selected element id
     * @returns {Promise<void>|undefined}
     */
    pushScene(elements, selectedId) {
        let me = this;

        me.pendingScene = {elements, selectedId};

        if (me.isCanvasReady) {
            return me.renderer.setScene({
                canvasId: me.getCanvasId(),
                elements,
                selectedId,
                windowId: me.windowId
            })
        }
    }

    /**
     * @summary Enables or pauses continuous Canvas-Worker prism/well oscillation.
     * @param {Boolean} enabled True to enable smooth sweep animation
     * @returns {Promise<void>|undefined}
     */
    setAutoSweep(enabled) {
        let me = this;

        me.pendingAutoSweep = Boolean(enabled);

        if (me.isCanvasReady) {
            return me.renderer.setAutoSweep({
                canvasId: me.getCanvasId(),
                enabled : me.pendingAutoSweep,
                windowId: me.windowId
            })
        }
    }

    /**
     * @summary Sends the App Worker's clock string straight to the Canvas Worker renderer to measure arrival gaps during a main-thread block.
     * @param {String} text Formatted app clock text
     * @returns {Promise<void>|undefined}
     */
    setClock(text) {
        let me = this;

        if (me.isCanvasReady) {
            return me.renderer.setClock({canvasId: me.getCanvasId(), text, windowId: me.windowId})
        }
    }
}

export default Neo.setupClass(BenchCanvas);
