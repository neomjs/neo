import Base           from '../../../../src/core/Base.mjs';
import {isDescriptor} from '../../../../src/core/ConfigSymbols.mjs';
import DeskWorld      from './DeskWorld.mjs';
import FrameClock     from '../../FrameClock.mjs';
import SpaceSurface   from './SpaceSurface.mjs';
import Spacetime      from './Spacetime.mjs';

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
        /** @member {Class} engineClass Simulation class shared by all desk windows. */
        engineClass: DeskWorld,
        /**
         * @member {Object} remote
         * @reactive
         * @protected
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
        singleton: true,
        /**
         * The windows of the desk, each with its canvas, role and desktop rectangle. Every frame reads it, so a read
         * returns the stored array instead of a copy; assign a new array to change the layout.
         * @member {Object[]} views_=[]
         * @reactive
         */
        views_: {[isDescriptor]: true, cloneOnGet: 'none', value: []}
    }

    /** @member {Neo.examples.worker.FrameClock|null} clock=null */
    clock = null
    /** @member {OffscreenCanvas|null} deskCanvas=null The 1×1 canvas that owns the desk's one WebGL context. */
    deskCanvas = null
    /** @member {Neo.examples.worker.gravityDesk.canvas.DeskWorld|null} engine=null */
    engine = null
    /** @member {Number} frames=0 */
    frames = 0
    /** @member {Number|null} lastFrame=null */
    lastFrame = null
    /** @member {Function} onContextLostListener The `webglcontextlost` listener, one reference so it can be removed. */
    onContextLostListener = this.onContextLost.bind(this)
    /** @member {Function} onContextRestoredListener The `webglcontextrestored` listener, one reference so it can be removed. */
    onContextRestoredListener = this.onContextRestored.bind(this)
    /** @member {Function} renderLoop */
    renderLoop = this.render.bind(this)
    /** @member {Neo.examples.worker.gravityDesk.canvas.Spacetime|null} sky=null One WebGL context for every crop. */
    sky = null
    /** @member {Map} surfaces */
    surfaces = new Map()

    /**
     * @summary Arms the shared clock for an initial layout applied during config processing.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.clock = Neo.create(FrameClock, {onFrame: me.renderLoop});
        me.requestDraw()
    }

    /**
     * Triggered after the `views` config got changed. Points each surface at its desktop crop, moves the world's
     * window-bound bodies with the windows, and requests one frame.
     * @param {Object[]} value
     * @param {Object[]} oldValue
     * @protected
     */
    afterSetViews(value, oldValue) {
        let me = this;

        for (let view of value) {
            let surface = me.surfaces.get(view.canvasId);

            if (surface) {
                surface.camera = me.cameraFor(view)
            }
        }

        me.engine?.sync(value);

        if (oldValue !== undefined) {
            me.requestDraw()
        }
    }

    /**
     * @summary The same desktop point lands at the same scale in every window.
     * @param {Object} view
     * @returns {Object}
     */
    cameraFor({rect: {height, width, x, y}}) {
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
     * @summary Creates the 1×1 canvas behind the desk's one WebGL context, or `null` on a host without
     * `OffscreenCanvas`.
     * @returns {OffscreenCanvas|null}
     * @protected
     */
    createDeskCanvas() {
        return typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(1, 1) : null
    }

    /**
     * @summary Links the sky on one context for every window, because a context per popup can evict the overview
     * and even the suspended simulator. Without WebGL2 the windows keep their 2D charts. A sky that fails to link
     * releases the context, so the next window retries from nothing.
     * @protected
     */
    createSky() {
        let me     = this,
            canvas = me.createDeskCanvas(),
            gl     = canvas?.getContext('webgl2', {alpha: false, antialias: false, depth: false});

        if (!gl) {
            return
        }

        canvas.addEventListener('webglcontextlost',     me.onContextLostListener);
        canvas.addEventListener('webglcontextrestored', me.onContextRestoredListener);

        me.set({deskCanvas: canvas, sky: Spacetime.link(gl, me.engine.constructor)});

        if (!me.sky) {
            me.releaseContext()
        }
    }

    /**
     * @summary Destroys what the desk created: the clock, every surface, the shared context and the engine.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        let me = this;

        me.clock.destroy();
        me.surfaces.forEach(surface => surface.destroy());
        me.releaseContext();
        me.engine?.destroy();
        super.destroy(...args)
    }

    /**
     * @summary Renders the desktop once. Popups inside it can copy this frame directly,
     * while a camera outside the main window or on a different display draws its own crop.
     */
    drawViews() {
        let {surfaces, views} = this,
            main              = views.find(view => view.role === 'overview'),
            source            = main && surfaces.get(main.canvasId);

        if (source?.canRender) {
            source.draw()
        }

        for (let view of views) {
            let surface = surfaces.get(view.canvasId);

            if (view === main || !surface?.canRender) {
                continue
            }

            if (source?.canRender && source.theme === surface.theme) {
                let {width, height} = surface.canvas,
                    x               = view.rect.x - main.rect.x,
                    y               = view.rect.y - main.rect.y;

                if (x >= 0 && y >= 0 && x + width <= source.canvas.width && y + height <= source.canvas.height) {
                    surface.context.setTransform(1, 0, 0, 1, 0, 0);
                    surface.context.globalAlpha = 1;
                    surface.context.drawImage(source.canvas, x, y, width, height, 0, 0, width, height);
                    continue
                }
            }

            surface.draw()
        }
    }

    /**
     * @summary Supplies a single telemetry sample to the App Worker for all registered views.
     * @returns {Object|null}
     */
    getDeskStatus() {
        let {engine, frames, surfaces} = this;

        return engine && {
            ...engine.measure(),
            count: surfaces.size,
            frames,
            rows : engine.snapshot().rows,
            ticks: engine.ticks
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
            me.engine = Neo.create(me.engineClass)
        }

        if (!me.deskCanvas) {
            me.createSky()
        }

        let surface = Neo.create(SpaceSurface, {contextType: '2d', desk: me, engine: me.engine});

        me.surfaces.set(canvasId, surface);
        surface.initGraph({canvasId, windowId})
    }

    /**
     * @summary The shared context is gone, and the sky's GL objects died with it. Prevented, the default keeps the
     * context restorable; meanwhile every window draws its 2D chart.
     * @param {Event} event The `webglcontextlost` event
     * @protected
     */
    onContextLost(event) {
        let me = this;

        event.preventDefault();
        me.sky?.destroy();
        me.sky = null;
        me.requestDraw()
    }

    /**
     * @summary The shared context is back: links a new sky on it, or releases the context when it no longer links.
     * @protected
     */
    onContextRestored() {
        let me = this;

        me.sky = Spacetime.link(me.deskCanvas.getContext('webgl2'), me.engine.constructor);

        if (!me.sky) {
            me.releaseContext()
        }

        me.requestDraw()
    }

    /**
     * @summary Hides one camera without stopping the remaining windows.
     * @param {Object} data
     */
    pause({canvasId}) {
        this.surfaces.get(canvasId)?.pause()
    }

    /**
     * @summary Stops listening to the shared context, destroys the sky and loses the context on purpose, which frees
     * its GPU memory before garbage collection would.
     * @protected
     */
    releaseContext() {
        let me           = this,
            {deskCanvas} = me;

        if (deskCanvas) {
            deskCanvas.removeEventListener('webglcontextlost',     me.onContextLostListener);
            deskCanvas.removeEventListener('webglcontextrestored', me.onContextRestoredListener);
            me.sky?.destroy();
            deskCanvas.getContext('webgl2').getExtension('WEBGL_lose_context')?.loseContext();
            me.set({deskCanvas: null, sky: null})
        }
    }

    /**
     * @summary Releases what the desk holds for its windows once the last one closes: the frame, the shared context
     * and the engine.
     * @protected
     */
    releaseDesk() {
        let me = this;

        me.stop();
        me.releaseContext();
        me.engine?.destroy();
        me.set({engine: null, frames: 0, views: []})
    }

    /**
     * @summary Called by SpaceSurface on explicit teardown and native window loss alike. The surface borrowed the
     * engine and the sky, so the last one releases the desk before the surface itself goes.
     * @param {String}                                              canvasId The departing window's canvas
     * @param {Neo.examples.worker.gravityDesk.canvas.SpaceSurface} surface  The surface that drew it
     */
    releaseSurface(canvasId, surface) {
        let me = this;

        if (me.surfaces.get(canvasId) !== surface) {
            return
        }

        me.surfaces.delete(canvasId);

        if (me.surfaces.size) {
            me.setDeskState({views: me.views.filter(view => view.canvasId !== canvasId)})
        } else {
            me.releaseDesk()
        }

        surface.destroy()
    }

    /**
     * @summary Advances once, then draws each visible crop without integrating again.
     */
    render() {
        let me  = this,
            now = performance.now();

        if (!me.views.some(view => me.surfaces.get(view.canvasId)?.canRender)) {
            me.stop();
            return
        }

        if (me.lastFrame !== null) {
            me.engine.advance(Math.min(now - me.lastFrame, 100) / 1000)
        }

        me.lastFrame = now;
        me.frames++;
        me.drawViews();

        if (me.engine.particles || me.engine.bodies.some(body => !body.pinned)) {
            me.requestDraw()
        } else {
            me.stop()
        }
    }

    /**
     * @summary Coalesces resize, motion and animation requests into the desk's next frame.
     */
    requestDraw() {
        if (this.views.length) {
            this.clock.request()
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

        me.views = views.filter(view => me.surfaces.get(view.canvasId)?.windowId === view.windowId)
    }

    /**
     * @summary Applies the palette of one window. The surface repaints through its theme hook.
     * @param {Object} data
     */
    setTheme({canvasId, theme}) {
        this.surfaces.get(canvasId)?.setTheme({theme})
    }

    /**
     * @summary Cancels the last frame when all surfaces have gone away or become hidden.
     */
    stop() {
        this.clock.cancel();
        this.lastFrame = null
    }

    /**
     * @summary Keeps the backing store in the same CSS-pixel coordinate system as innerRect.
     * The surface repaints through `updateResources`.
     * @param {Object} data
     */
    updateSize(data) {
        this.surfaces.get(data.canvasId)?.updateSize(data)
    }
}

export default Neo.setupClass(DeskRenderer);
