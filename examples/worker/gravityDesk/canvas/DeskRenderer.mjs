import Base           from '../../../../src/core/Base.mjs';
import {isDescriptor} from '../../../../src/core/ConfigSymbols.mjs';
import DeskWorld      from './DeskWorld.mjs';
import FrameClock     from './FrameClock.mjs';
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

    /** @member {Neo.examples.worker.gravityDesk.canvas.FrameClock|null} clock=null */
    clock = null
    /** @member {Neo.examples.worker.gravityDesk.canvas.DeskWorld|null} engine=null */
    engine = null
    /** @member {Number} frames=0 */
    frames = 0
    /** @member {Number|null} lastFrame=null */
    lastFrame = null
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
     * @summary Stops the clock before the desk goes away.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        this.clock.destroy();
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
