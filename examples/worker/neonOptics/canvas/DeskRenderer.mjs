import Base           from '../../../../src/core/Base.mjs';
import {isDescriptor} from '../../../../src/core/ConfigSymbols.mjs';
import DeskSurface    from './DeskSurface.mjs';
import FrameClock     from './FrameClock.mjs';
import OpticsPhysics  from '../OpticsPhysics.mjs';

/**
 * @summary Multi-surface WebGL2 Canvas SharedWorker coordinator for Neon Optics "Across the Desk" (`Catch the Light`).
 *
 * Manages per-window `DeskSurface` (`Neo.canvas.Base`) instances inside a single Canvas SharedWorker
 * (`Map<canvasId, DeskSurface>`), drives coalesced repaints through one shared `FrameClock` from reactive
 * configs, runs one unified desktop-space spectral ray trace across every window's elements, and lets each
 * window's surface paint its exact physical screen slice (`viewRect`).
 *
 * @class Neo.examples.worker.neonOptics.canvas.DeskRenderer
 * @extends Neo.core.Base
 * @singleton
 */
class DeskRenderer extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.canvas.DeskRenderer'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.canvas.DeskRenderer',
        /**
         * Remote method access exposed to the App Worker.
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'clearGraph',
                'getDeskStats',
                'initGraph',
                'pause',
                'resume',
                'setDeskState',
                'setTheme',
                'updateMouseState',
                'updateSize',
                'whenDrawn'
            ]
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true,
        /**
         * Unified world-space optical elements across all connected desk windows.
         * @member {Object[]} worldElements_=[]
         * @reactive
         */
        worldElements_: {
            [isDescriptor]: true,
            cloneOnGet    : 'none',
            value         : []
        }
    }

    /**
     * Single coalesced animation clock shared across all active desk surfaces.
     * @member {Neo.examples.worker.neonOptics.canvas.FrameClock|null} clock=null
     * @protected
     */
    clock = null
    /**
     * Latest desktop-space optical trace shared across all surfaces.
     * @member {Object|null} lastTrace=null
     * @protected
     */
    lastTrace = null
    /**
     * Bound frame handler passed to `FrameClock`.
     * @member {Function} renderLoop=this.renderAll.bind(this)
     * @protected
     */
    renderLoop = this.renderAll.bind(this)
    /**
     * Registered per-window `DeskSurface` instances keyed by `canvasId`.
     * @member {Map.<String, Neo.examples.worker.neonOptics.canvas.DeskSurface>} surfaces
     * @protected
     */
    surfaces = new Map()

    /**
     * @summary Creates the shared `FrameClock` and schedules an initial repaint when initial `worldElements` exist.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.clock = Neo.create(FrameClock, {onFrame: me.renderLoop});

        if (me.worldElements.length > 0) {
            me.requestDraw()
        }
    }

    /**
     * @summary Requests a coalesced frame whenever the unified `worldElements` list changes after construction.
     * @param {Object[]} value
     * @param {Object[]} oldValue
     * @protected
     */
    afterSetWorldElements(value, oldValue) {
        if (oldValue !== undefined) {
            this.requestDraw()
        }
    }

    /**
     * @summary Releases one registered window surface (or all surfaces belonging to a departed window).
     * @param {Object} [data={}]
     * @param {String} [data.canvasId]
     * @param {String} [data.windowId]
     */
    clearGraph(data={}) {
        let me = this;

        if (data.canvasId) {
            // Strip carrier windowId when targeting by canvasId (DeskCoordinator routes eviction through a surviving window).
            me.surfaces.get(data.canvasId)?.clearGraph({canvasId: data.canvasId});
            return
        }

        for (let surface of [...me.surfaces.values()]) {
            if (!data.windowId || surface.windowId === data.windowId) {
                surface.clearGraph(data.windowId ? {windowId: data.windowId} : undefined)
            }
        }
    }

    /**
     * @summary Computes an enclosing world bounding box across all connected windows with generous ray travel padding.
     * @returns {{minX: Number, minY: Number, maxX: Number, maxY: Number}}
     * @protected
     */
    computeWorldBounds() {
        let minX = Infinity,
            minY = Infinity,
            maxX = -Infinity,
            maxY = -Infinity,
            pad  = 1400;

        for (let surface of this.surfaces.values()) {
            let r = surface.viewRect;

            if (!r) {
                continue
            }

            minX = Math.min(minX, r.x);
            minY = Math.min(minY, r.y);
            maxX = Math.max(maxX, r.x + r.width);
            maxY = Math.max(maxY, r.y + r.height)
        }

        for (let el of this.worldElements) {
            minX = Math.min(minX, el.x);
            minY = Math.min(minY, el.y);
            maxX = Math.max(maxX, el.x);
            maxY = Math.max(maxY, el.y)
        }

        if (!Number.isFinite(minX)) {
            return {minX: -400, minY: -400, maxX: 2800, maxY: 1800}
        }

        return {
            minX: minX - pad,
            minY: minY - pad,
            maxX: maxX + pad,
            maxY: maxY + pad
        }
    }

    /**
     * @summary Instantiates a per-window `DeskSurface` bound to this coordinator.
     * @param {Object} [config={}]
     * @returns {Neo.examples.worker.neonOptics.canvas.DeskSurface}
     * @protected
     */
    createSurface(config={}) {
        return Neo.create(DeskSurface, {desk: this, ...config})
    }

    /**
     * @summary Destroys the shared clock and every registered `DeskSurface`.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        let me = this;

        me.clock?.destroy();

        for (let surface of [...me.surfaces.values()]) {
            surface.destroy()
        }

        me.surfaces.clear();
        me.lastTrace = null;
        super.destroy(...args)
    }

    /**
     * @summary Returns per-surface capture telemetry and live render counters for diagnostics and E2E assertions.
     * @param {Object} [data={}]
     * @param {String} [data.canvasId]
     * @returns {Object|null}
     */
    getDeskStats(data={}) {
        let me = this;

        if (data.canvasId) {
            let s = me.surfaces.get(data.canvasId);

            return s ? {
                capture      : s.capture,
                drawn        : s.drawn,
                frames       : s.frames,
                surfaceCount : me.surfaces.size,
                totalSegments: me.lastTrace?.segmentCount || 0,
                viewRect     : s.viewRect
            } : null
        }

        let summary = {};

        for (let [id, s] of me.surfaces.entries()) {
            summary[id] = {
                capture : s.capture,
                drawn   : s.drawn,
                frames  : s.frames,
                viewRect: s.viewRect,
                windowId: s.windowId
            }
        }

        return {
            surfaceCount : me.surfaces.size,
            surfaces     : summary,
            totalSegments: me.lastTrace?.segmentCount || 0
        }
    }

    /**
     * @summary Registers a per-window `DeskSurface` with `Neo.canvas.Base` transfer and departed-window lifecycle.
     * @param {Object} data
     * @param {String} data.canvasId
     * @param {String} [data.windowId]
     */
    initGraph({canvasId, windowId}) {
        let me = this;

        me.surfaces.get(canvasId)?.clearGraph({canvasId});

        let surface = me.createSurface();

        me.surfaces.set(canvasId, surface);
        surface.initGraph({canvasId, windowId})
    }

    /**
     * @summary Pauses rendering for a single hidden surface.
     * @param {Object} [data={}]
     * @param {String} [data.canvasId]
     */
    pause(data={}) {
        data.canvasId && this.surfaces.get(data.canvasId)?.pause()
    }

    /**
     * @summary Invoked by `DeskSurface#clearGraph` on explicit teardown or departed-window release.
     * @param {String}                                             canvasId
     * @param {Neo.examples.worker.neonOptics.canvas.DeskSurface}  surface
     */
    releaseSurface(canvasId, surface) {
        let me = this;

        if (me.surfaces.get(canvasId) !== surface) {
            return
        }

        me.surfaces.delete(canvasId);

        if (me.surfaces.size === 0) {
            me.clock?.cancel();
            me.lastTrace = null
        }

        surface.destroy()
    }

    /**
     * @summary Traces the unified desktop optical scene once and paints every ready window's exact screen slice.
     * @protected
     */
    renderAll() {
        let me     = this,
            bounds = me.computeWorldBounds(),
            traced = OpticsPhysics.traceBench(me.worldElements, {bounds});

        me.lastTrace = traced;

        for (let surface of [...me.surfaces.values()]) {
            if (!surface.canRender || !surface.canvas || surface.canvas.width === 0 || surface.canvas.height === 0) {
                continue
            }

            surface.capture = OpticsPhysics.measureWindowCapture({
                receiverId: surface.receiverId,
                traced,
                viewRect  : surface.viewRect
            });
            surface.draw(me.worldElements, traced)
        }
    }

    /**
     * @summary Coalesces reactive state, theme, resize, and drag updates into one worker animation frame.
     */
    requestDraw() {
        this.clock?.request()
    }

    /**
     * @summary Resumes rendering for a previously hidden surface and schedules a coalesced repaint.
     * @param {Object} [data={}]
     * @param {String} [data.canvasId]
     */
    resume(data={}) {
        data.canvasId && this.surfaces.get(data.canvasId)?.resume()
    }

    /**
     * @summary Updates desktop-space elements and per-window surface configs from `DeskCoordinator`, coalescing redraws via `FrameClock`.
     * @param {Object} data
     * @param {Object[]} [data.elements=[]] World-space optical elements
     * @param {Object[]} [data.surfaces=[]] Array of `{canvasId, dpr, receiverId, selectedId, viewRect}`
     * @returns {Object} Per-canvasId capture telemetry map
     */
    setDeskState({elements=[], surfaces=[]}) {
        let me = this;

        me.worldElements = Array.isArray(elements) ? elements : [];

        for (let info of surfaces) {
            let surface = me.surfaces.get(info.canvasId);

            if (!surface) {
                continue
            }

            let patch = {
                receiverId: info.receiverId ?? null,
                selectedId: info.selectedId ?? null
            };

            if (info.viewRect && info.viewRect.width > 0 && info.viewRect.height > 0) {
                patch.viewRect = {...info.viewRect}
            }

            surface.set(patch);

            if (info.dpr && info.dpr > 0) {
                surface.updateDpr(info.dpr)
            }
        }

        let captures = {};

        for (let [id, surface] of me.surfaces.entries()) {
            captures[id] = surface.capture
        }

        return captures
    }

    /**
     * @summary Updates light/dark theme for a surface (or all surfaces when `canvasId` is omitted) via reactive theme hooks.
     * @param {Object|String} data
     */
    setTheme(data) {
        let me       = this,
            rawTheme = Neo.isObject(data) ? data.theme : data,
            theme    = rawTheme === 'light' ? 'light' : 'dark',
            canvasId = Neo.isObject(data) ? data.canvasId : null;

        if (canvasId) {
            me.surfaces.get(canvasId)?.setTheme({theme})
        } else {
            for (let surface of me.surfaces.values()) {
                surface.setTheme({theme})
            }
        }
    }

    /**
     * @summary No-op pointer hook required by `Neo.app.SharedCanvas`.
     */
    updateMouseState() {}

    /**
     * @summary Resizes one surface's WebGL2 drawing buffer at its window DPR and schedules a repaint.
     * @param {Object} size
     * @param {String} size.canvasId
     * @param {Number} [size.devicePixelRatio=1]
     * @param {Number} size.height
     * @param {Number} size.width
     */
    updateSize(size) {
        size?.canvasId && this.surfaces.get(size.canvasId)?.updateSize(size)
    }

    /**
     * @summary Resolves once the requested `canvasId` has painted at least one WebGL2 frame.
     * @param {Object} data
     * @param {String} data.canvasId
     * @returns {Promise<Boolean>}
     */
    whenDrawn({canvasId}) {
        let surface = this.surfaces.get(canvasId);

        return surface ? surface.whenDrawn() : Promise.resolve(false)
    }
}

export default Neo.setupClass(DeskRenderer);
