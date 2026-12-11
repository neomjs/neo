import Presets      from './Presets.mjs';
import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

const RAD_TO_DEG = 180 / Math.PI;

/**
 * @summary App Worker host for the WebGL2 Resonance Table OffscreenCanvas.
 *
 * Maps canvas-local CSS pointer coordinates cleanly onto the canonical `1000 × 620` mm wave tank,
 * supporting direct element dragging, handle rotation, wheel fine-rotation, keyboard nudging, and
 * live interactive ripple stirring inside `Neo.worker.Canvas`.
 *
 * @class Neo.examples.worker.resonanceTable.BenchCanvas
 * @extends Neo.app.SharedCanvas
 */
class BenchCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.resonanceTable.BenchCanvas'
         * @protected
         */
        className: 'Neo.examples.worker.resonanceTable.BenchCanvas',
        /**
         * @member {String[]} cls=['resonance-bench-canvas']
         * @reactive
         */
        cls: ['resonance-bench-canvas'],
        /**
         * Pointer mode: `'move'` drags elements when hit and stirs ripples on open water; `'stir'` always stirs.
         * @member {String} pointerMode_='move'
         * @reactive
         */
        pointerMode_: 'move',
        /**
         * @member {String} rendererClassName='Neo.examples.worker.resonanceTable.canvas.BenchRenderer'
         */
        rendererClassName: 'Neo.examples.worker.resonanceTable.canvas.BenchRenderer',
        /**
         * @member {String} rendererImportPath='examples/worker/resonanceTable/canvas/BenchRenderer.mjs'
         */
        rendererImportPath: 'examples/worker/resonanceTable/canvas/BenchRenderer.mjs',
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'canvas', 'aria-label': 'Resonance Table interactive WebGL2 wave tank', tabIndex: 0}
    }

    /** @member {Object|null} dragState=null */
    dragState = null
    /** @member {Boolean} isStirring=false */
    isStirring = false
    /** @member {Object|null} pendingOptions=null */
    pendingOptions = null
    /** @member {Boolean} pendingPlaying=true */
    pendingPlaying = true
    /** @member {Object|null} pendingScene=null */
    pendingScene = null
    /** @member {Boolean} sceneDirty=false */
    sceneDirty = false

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([{
            keydown   : me.onKeyDown,
            mousedown : me.onTankMouseDown,
            mouseleave: me.onTankMouseUp,
            mousemove : {fn: me.onTankMouseMove, local: true},
            mouseup   : me.onTankMouseUp,
            wheel     : {fn: me.onTankWheel, local: true, passive: false},
            scope     : me
        }])
    }

    /**
     * @summary Flushes pending scene, options, and playback state once the WebGL2 worker surface initializes.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    async afterSetIsCanvasReady(value, oldValue) {
        super.afterSetIsCanvasReady(value, oldValue);

        let me = this;

        if (value) {
            if (me.pendingOptions) {
                await me.renderer.setSimOptions({
                    canvasId: me.getCanvasId(),
                    windowId: me.windowId,
                    ...me.pendingOptions
                })
            }

            await me.renderer.setPlaying({
                canvasId: me.getCanvasId(),
                playing : me.pendingPlaying,
                windowId: me.windowId
            });

            if (me.sceneDirty && me.pendingScene) {
                await me.pushScene({
                    clearWave : me.pendingScene.clearWave,
                    elements  : me.pendingScene.elements,
                    selectedId: me.pendingScene.selectedId
                })
            }

            await me.renderer.whenDrawn({canvasId: me.getCanvasId(), windowId: me.windowId});

            if (!me.isDestroyed) {
                me.vdom['data-drawn'] = 'true';
                me.update()
            }
        } else if (me.pendingScene) {
            me.sceneDirty = true
        }
    }

    /**
     * @summary Arms timestamped frame and clock-arrival recording in the Canvas Worker before blocking the main thread.
     * @returns {Promise<void>}
     */
    announceBlock() {
        let me = this;

        if (!me.isCanvasReady) {
            return Promise.resolve()
        }

        return me.renderer.announceBlock({canvasId: me.getCanvasId(), windowId: me.windowId})
    }

    /**
     * @summary Calms the live wave field back to zero displacement.
     * @returns {Promise<void>|undefined}
     */
    clearWave() {
        let me = this;

        if (me.isCanvasReady) {
            return me.renderer.clearWave({canvasId: me.getCanvasId(), windowId: me.windowId})
        }

        if (me.pendingScene) {
            me.pendingScene.clearWave = true
        }
    }

    /**
     * @summary Converts a canvas-local CSS point `{x, y}` into canonical `1000 × 620` mm tank coordinates.
     * @param {{x: Number, y: Number}|null} pt
     * @returns {{x: Number, y: Number}|null}
     * @protected
     */
    cssToTank(pt) {
        let rect = this.canvasRect;

        if (!pt || !rect || !rect.width || !rect.height) {
            return null
        }

        let w      = rect.width,
            h      = rect.height,
            pad    = Math.min(w, h) * 0.02,
            availW = Math.max(1, w - pad * 2),
            availH = Math.max(1, h - pad * 2),
            scale  = Math.min(availW / Presets.TANK_WIDTH, availH / Presets.TANK_HEIGHT),
            tw     = Presets.TANK_WIDTH * scale,
            th     = Presets.TANK_HEIGHT * scale,
            tx     = (w - tw) * 0.5,
            ty     = (h - th) * 0.5;

        return {
            x: Math.max(0, Math.min(Presets.TANK_WIDTH, ((pt.x - tx) / tw) * Presets.TANK_WIDTH)),
            y: Math.max(0, Math.min(Presets.TANK_HEIGHT, ((pt.y - ty) / th) * Presets.TANK_HEIGHT))
        }
    }

    /**
     * @summary Finalizes freeze measurement over the proven inside-stall interval `[start, end]` and returns updated worker stats.
     * @param {Object} data
     * @param {Number} data.end
     * @param {Number} data.start
     * @returns {Promise<Object|null>}
     */
    finishBlock({end, start}) {
        let me = this;

        if (!me.isCanvasReady) {
            return Promise.resolve(null)
        }

        return me.renderer.finishBlock({canvasId: me.getCanvasId(), end, start, windowId: me.windowId})
    }

    /**
     * @summary Queries live Canvas Worker FPS, grid size, and PDE step count.
     * @returns {Promise<Object|null>}
     */
    getStats() {
        let me = this;

        if (!me.isCanvasReady) {
            return Promise.resolve(null)
        }

        return me.renderer.getStats({canvasId: me.getCanvasId(), windowId: me.windowId})
    }

    /**
     * @summary Pulls live solver FPS, dimensions, and hydrophone probe telemetry from `BenchRenderer`.
     * @returns {Promise<Object|null>}
     */
    getTelemetry() {
        let me = this;

        if (!me.isCanvasReady) {
            return Promise.resolve(null)
        }

        return me.renderer.getTelemetry({canvasId: me.getCanvasId(), windowId: me.windowId})
    }

    /**
     * @summary Nudges or rotates the selected tank element via arrow keys for full keyboard accessibility.
     * @param {Object} data
     * @protected
     */
    onKeyDown(data) {
        let me         = this,
            scene      = me.pendingScene,
            selectedId = scene?.selectedId,
            el         = selectedId ? scene.elements.find(item => item.id === selectedId) : null;

        if (!el) {
            return
        }

        let step = data.shiftKey ? 24 : 8;

        if (data.key === 'ArrowLeft') {
            me.fire('elementTransform', {id: el.id, x: Math.max(40, el.x - step), y: el.y})
        } else if (data.key === 'ArrowRight') {
            me.fire('elementTransform', {id: el.id, x: Math.min(Presets.TANK_WIDTH - 40, el.x + step), y: el.y})
        } else if (data.key === 'ArrowUp') {
            me.fire('elementTransform', {id: el.id, x: el.x, y: Math.max(40, el.y - step)})
        } else if (data.key === 'ArrowDown') {
            me.fire('elementTransform', {id: el.id, x: el.x, y: Math.min(Presets.TANK_HEIGHT - 40, el.y + step)})
        } else if ((data.key === '[' || data.key === ']') && el.kind !== 'emitter') {
            let delta = data.key === ']' ? 5 : -5;
            me.fire('elementTransform', {angle: ((el.angle || 0) + delta + 360) % 360, id: el.id})
        }
    }

    /**
     * @summary Handles pointer press: grabs an element in `move` mode or stirs ripples on open water.
     * @param {Object} data
     * @protected
     */
    onTankMouseDown(data) {
        let me    = this,
            local = me.getPointerPosition(data),
            pt    = me.cssToTank(local),
            scene = me.pendingScene;

        if (!pt) {
            return
        }

        if (me.pointerMode === 'move' && scene) {
            let hit = Presets.hitTest({elements: scene.elements, selectedId: scene.selectedId, x: pt.x, y: pt.y});

            if (hit) {
                let target = scene.elements.find(item => item.id === hit.id);

                if (target) {
                    me.dragState = {
                        id     : hit.id,
                        offsetX: target.x - pt.x,
                        offsetY: target.y - pt.y,
                        part   : hit.part
                    };
                    me.fire('elementSelect', {id: hit.id});
                    return
                }
            }
        }

        me.isStirring = true;
        me.sendImpulse({radius: 20, strength: 1.75, x: pt.x, y: pt.y})
    }

    /**
     * @summary Updates element transform during drag or paints continuous wave ripples while stirring.
     * @param {Object} data
     * @protected
     */
    onTankMouseMove(data) {
        let me = this;

        if (!me.dragState && !me.isStirring) {
            return
        }

        let local = me.getPointerPosition(data),
            pt    = me.cssToTank(local);

        if (!pt) {
            return
        }

        if (me.isStirring) {
            me.sendImpulse({radius: 17, strength: 1.35, x: pt.x, y: pt.y});
            return
        }

        let drag   = me.dragState,
            target = me.pendingScene?.elements?.find(item => item.id === drag.id);

        if (!target) {
            return
        }

        if (drag.part === 'rotate') {
            let angle = Math.round(Math.atan2(pt.y - target.y, pt.x - target.x) * RAD_TO_DEG);
            me.fire('elementTransform', {angle: (angle + 360) % 360, id: drag.id})
        } else {
            let nextX = Math.max(40, Math.min(Presets.TANK_WIDTH - 40, Math.round(pt.x + drag.offsetX))),
                nextY = Math.max(40, Math.min(Presets.TANK_HEIGHT - 40, Math.round(pt.y + drag.offsetY)));

            me.fire('elementTransform', {id: drag.id, x: nextX, y: nextY})
        }
    }

    /**
     * @summary Ends any active element drag or pointer wave stirring.
     * @protected
     */
    onTankMouseUp() {
        this.dragState  = null;
        this.isStirring = false
    }

    /**
     * @summary Fine-rotates the selected rotatable apparatus on mouse-wheel scroll.
     * @param {Object} data
     * @protected
     */
    onTankWheel(data) {
        let me         = this,
            scene      = me.pendingScene,
            selectedId = scene?.selectedId,
            el         = selectedId ? scene.elements.find(item => item.id === selectedId) : null;

        if (!el || el.kind === 'emitter' || el.kind === 'probe') {
            return
        }

        let delta = (data.deltaY || 0) > 0 ? 4 : -4;
        me.fire('elementTransform', {angle: ((el.angle || 0) + delta + 360) % 360, id: el.id})
    }

    /**
     * @summary Sends the active elements and selection to `BenchRenderer` in `Neo.worker.Canvas`.
     * @param {Object} data
     * @returns {Promise<void>|undefined}
     */
    pushScene({clearWave=false, elements, selectedId}) {
        let me = this;

        if (me.isCanvasReady) {
            me.pendingScene = {clearWave: false, elements, selectedId};
            me.sceneDirty   = false;

            return me.renderer.setScene({
                canvasId: me.getCanvasId(),
                clearWave,
                elements,
                selectedId,
                windowId: me.windowId
            })
        }

        me.pendingScene = {
            clearWave: Boolean(clearWave || me.pendingScene?.clearWave),
            elements,
            selectedId
        };
        me.sceneDirty = true
    }

    /**
     * @summary Injects a Gaussian ripple impulse into the Canvas Worker solver.
     * @param {Object} data
     */
    sendImpulse({radius=18, strength=1.4, x, y}) {
        let me = this;

        if (me.isCanvasReady) {
            me.renderer.addImpulse({
                canvasId: me.getCanvasId(),
                radius,
                strength,
                windowId: me.windowId,
                x,
                y
            })
        }
    }

    /**
     * @summary Sends the latest App-Worker clock tick directly over the worker channel to measure freeze-window cadence.
     * @param {String} text
     */
    setClock(text) {
        let me = this;

        if (me.isCanvasReady) {
            me.renderer.setClock({canvasId: me.getCanvasId(), text, windowId: me.windowId})
        }
    }

    /**
     * @summary Toggles PDE time stepping in `BenchRenderer`.
     * @param {Boolean} playing
     */
    setPlaying(playing) {
        let me = this;

        me.pendingPlaying = Boolean(playing);

        if (me.isCanvasReady) {
            me.renderer.setPlaying({
                canvasId: me.getCanvasId(),
                playing : me.pendingPlaying,
                windowId: me.windowId
            })
        }
    }

    /**
     * @summary Pushes damping and visualization mode updates to `BenchRenderer`.
     * @param {Object} options
     */
    setSimOptions(options) {
        let me = this;

        me.pendingOptions = {...(me.pendingOptions || {}), ...options};

        if (me.isCanvasReady) {
            me.renderer.setSimOptions({
                canvasId: me.getCanvasId(),
                windowId: me.windowId,
                ...me.pendingOptions
            })
        }
    }
}

export default Neo.setupClass(BenchCanvas);
