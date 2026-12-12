import Base         from '../../../../src/core/Base.mjs';
import DeskWorld    from './DeskWorld.mjs';
import SpaceSurface from './SpaceSurface.mjs';
import Spacetime    from './Spacetime.mjs';

const hasRaf = typeof requestAnimationFrame === 'function';

/**
 * @summary One simulation per Canvas Worker group. Each transferred surface owns its
 * context and camera. All see the same particle buffer at the same simulation instant.
 * @class Neo.examples.worker.gravityDesk.canvas.DeskRenderer
 * @extends Neo.core.Base
 * @singleton
 */
class DeskRenderer extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.canvas.DeskRenderer'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.canvas.DeskRenderer',
        /**
         * @member {Object} remote
         * @reactive
         */
        remote: {
            app: [
                'clearGraph', 'getDeskStatus', 'initGraph', 'pause', 'resetDesk', 'resume',
                'setDeskState', 'setTheme', 'updateSize'
            ]
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /** @member {Number|null} animationId=null */
    animationId = null
    /** @member {Neo.examples.worker.gravityDesk.canvas.DeskWorld|null} engine=null */
    engine = null
    /** @member {Number} frames=0 */
    frames = 0
    /** @member {Number|null} lastFrame=null */
    lastFrame = null
    /** @member {Number} nextFrame=0 */
    nextFrame = 0
    /** @member {Function} renderLoop */
    renderLoop = this.render.bind(this)
    /** @member {Neo.examples.worker.gravityDesk.canvas.Spacetime|null} sky=null One WebGL context for every crop. */
    sky = null
    /** @member {Map} surfaces */
    surfaces = new Map()
    /** @member {Object[]} views */
    views = []

    /**
     * @summary A popup sees one world unit per CSS pixel. The overview fits the outermost
     * popup edges, including the unpainted space between displays.
     * @param {Object} view
     * @param {Object[]} views
     * @returns {Object}
     */
    cameraFor({role, rect}, views) {
        let {height, width, x, y} = rect;

        if (role === 'overview') {
            let windows = views.filter(view => view.role !== 'overview');

            if (windows.length) {
                let left   = Math.min(...windows.map(v => v.rect.x)),
                    right  = Math.max(...windows.map(v => v.rect.x + v.rect.width)),
                    top    = Math.min(...windows.map(v => v.rect.y)),
                    bottom = Math.max(...windows.map(v => v.rect.y + v.rect.height));

                return {
                    pixel    : Math.max((right - left) / width, (bottom - top) / height) * 1.32,
                    telescope: windows.find(view => view.role === 'telescope')?.rect,
                    x        : (left + right) / 2,
                    y        : (top + bottom) / 2
                }
            }
        }

        return {pixel: 1, x: x + width / 2, y: y + height / 2}
    }

    /**
     * @summary Releases the surface only if the window still owns it.
     * @param {Object} data
     */
    clearGraph(data) {
        this.surfaces.get(data.canvasId)?.clearGraph(data)
    }

    /**
     * @summary Supplies a single telemetry sample to the App Worker for all registered views.
     * @returns {Object|null}
     */
    getDeskStatus() {
        let {engine, frames, surfaces, views} = this;

        return engine && {
            ...engine.measure(),
            count    : surfaces.size,
            frames,
            rows     : engine.snapshot().rows,
            telescope: views.some(view => view.role === 'telescope'),
            ticks    : engine.ticks
        }
    }

    /**
     * @summary Registers a per-canvas resource owner with Neo's normal transfer and
     * departed-window cleanup. The graph may arrive before its first measured rectangle.
     * @param {Object} data
     */
    initGraph({canvasId, windowId}) {
        let me = this;

        me.surfaces.get(canvasId)?.clearGraph();
        if (!me.engine) {
            me.engine = Neo.create(DeskWorld);

            // A WebGL context per popup can evict the overview and even the suspended simulator.
            if (typeof OffscreenCanvas === 'function') {
                let gl = new OffscreenCanvas(1, 1).getContext('webgl2', {alpha: false, antialias: false, depth: false});

                me.sky = gl ? Neo.create(Spacetime, {gl}) : null
            }
        }

        let surface = Neo.create(SpaceSurface, {contextType: '2d', desk: me, engine: me.engine});

        me.surfaces.set(canvasId, surface);
        surface.initGraph({canvasId, windowId})
    }

    /**
     * @summary Hides one camera without stopping the remaining windows.
     * @param {Object} data
     */
    pause({canvasId}) {
        this.surfaces.get(canvasId)?.pause()
    }

    /**
     * @summary Called by SpaceSurface on explicit teardown and native window loss alike.
     * @param {String} canvasId
     * @param {Neo.examples.worker.gravityDesk.canvas.SpaceSurface} surface
     */
    releaseSurface(canvasId, surface) {
        let me = this;

        if (me.surfaces.get(canvasId) !== surface) {
            return
        }

        me.surfaces.delete(canvasId);
        surface.destroy();

        if (me.surfaces.size) {
            me.setDeskState({views: me.views.filter(view => view.canvasId !== canvasId)})
        } else {
            me.stop();
            let gl = me.sky?.gl;

            me.sky?.destroy();
            gl?.getExtension('WEBGL_lose_context')?.loseContext();
            me.engine?.destroy();
            me.set({engine: null, frames: 0, sky: null, views: []})
        }
    }

    /**
     * @summary Advances once, then draws each visible crop without integrating again.
     */
    render() {
        let me  = this,
            now = performance.now();

        me.animationId = null;

        if (!me.views.some(view => me.surfaces.get(view.canvasId)?.canRender)) {
            me.stop();
            return
        }

        if (me.lastFrame !== null) {
            me.engine.advance(Math.min(now - me.lastFrame, 100) / 1000)
        }

        me.lastFrame = now;
        me.frames++;

        for (let {canvasId} of me.views) {
            let surface = me.surfaces.get(canvasId);

            if (surface?.canRender) {
                surface.draw()
            }
        }

        if (me.engine.bodies.length) {
            me.requestDraw()
        } else {
            me.stop()
        }
    }

    /**
     * @summary Coalesces resize, motion and animation requests on one 60 Hz clock.
     */
    requestDraw() {
        let me = this;

        if (me.animationId === null && me.views.length) {
            if (hasRaf) {
                me.animationId = requestAnimationFrame(me.renderLoop)
            } else {
                let now = performance.now();

                me.nextFrame   = Math.max(now, me.nextFrame + 1000 / 60);
                me.animationId = setTimeout(me.renderLoop, me.nextFrame - now)
            }
        }
    }

    /**
     * @summary Restarts the disks and probe at the current window positions.
     */
    resetDesk() {
        let me = this;

        if (me.engine) {
            me.engine.sync([]);
            me.engine.sync(me.views);
            me.lastFrame = null;
            me.requestDraw()
        }
    }

    /**
     * @summary Restores just the camera belonging to the returning document.
     * @param {Object} data
     */
    resume({canvasId}) {
        this.surfaces.get(canvasId)?.resume();
        this.requestDraw()
    }

    /**
     * @summary Applies a coherent layout from the App Worker. A late message cannot revive
     * a window whose OffscreenCanvas has already been released.
     * @param {Object} data
     */
    setDeskState({views}) {
        let me = this;

        if (!me.engine) {
            return
        }

        views = views.filter(view => me.surfaces.get(view.canvasId)?.windowId === view.windowId);
        me.views = views;

        for (let view of views) {
            me.surfaces.get(view.canvasId).camera = me.cameraFor(view, views)
        }

        me.engine.sync(views);
        me.requestDraw()
    }

    /**
     * @summary Applies the palette of one window.
     * @param {Object} data
     */
    setTheme({canvasId, theme}) {
        this.surfaces.get(canvasId)?.setTheme({theme});
        this.requestDraw()
    }

    /**
     * @summary Cancels the last frame when all surfaces have gone away or become hidden.
     */
    stop() {
        let me = this;

        if (me.animationId !== null) {
            hasRaf ? cancelAnimationFrame(me.animationId) : clearTimeout(me.animationId)
        }

        me.set({animationId: null, lastFrame: null, nextFrame: 0})
    }

    /**
     * @summary Keeps the backing store in the same CSS-pixel coordinate system as innerRect.
     * @param {Object} data
     */
    updateSize(data) {
        this.surfaces.get(data.canvasId)?.updateSize(data);
        this.requestDraw()
    }
}

export default Neo.setupClass(DeskRenderer);
