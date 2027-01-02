import AtlasSurface    from './AtlasSurface.mjs';
import Base            from '../../../../src/core/Base.mjs';
import ComplexDynamics from '../ComplexDynamics.mjs';

const DEFAULT_LANDMARK = ComplexDynamics.getLandmark('rabbit');

/**
 * @summary Multi-surface CanvasWorker router and session store for the Dual Mandelbrot–Julia Atlas.
 *
 * Keeps the remote API expected by {@link Neo.examples.component.juliaAtlas.AtlasCanvas} while managing
 * per-canvas {@link Neo.examples.component.juliaAtlas.canvas.AtlasSurface} instances keyed by `canvasId`
 * and shared mathematical state keyed by `sessionId`. Two independent browser tabs never collide, while
 * Window A (`'mandelbrot'`) and Window B (`'julia'`) sharing a `sessionId` inside the same CanvasWorker
 * stay in 60fps mathematical lockstep with zero extra worker hops.
 *
 * @class Neo.examples.component.juliaAtlas.Renderer
 * @extends Neo.core.Base
 * @singleton
 */
class Renderer extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.juliaAtlas.Renderer'
         * @protected
         */
        className: 'Neo.examples.component.juliaAtlas.Renderer',
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'clearGraph',
                'getSnapshot',
                'initGraph',
                'pause',
                'resetViews',
                'resume',
                'setAtlasState',
                'setPalette',
                'setTheme',
                'updateMouseState',
                'updateSize'
            ]
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Shared mathematical parameter state keyed by `sessionId`.
     * @member {Map<String, Object>} sessions
     */
    sessions = new Map()
    /**
     * Active `AtlasSurface` instances keyed by `canvasId`.
     * @member {Map<String, Neo.examples.component.juliaAtlas.canvas.AtlasSurface>} surfaces
     */
    surfaces = new Map()

    /**
     * @summary Clears one surface by `canvasId`, all surfaces for a `windowId`, or every surface when omitted.
     * @param {Object} [data={}] Optional `{canvasId, windowId}` filter
     */
    clearGraph(data={}) {
        let me = this;

        if (data?.canvasId) {
            me.surfaces.get(data.canvasId)?.clearGraph(data);
            return
        }

        if (data?.windowId) {
            for (let surface of [...me.surfaces.values()]) {
                if (surface.windowId === data.windowId) {
                    surface.clearGraph(data)
                }
            }
            return
        }

        for (let surface of [...me.surfaces.values()]) {
            surface.clearGraph()
        }

        me.sessions.clear()
    }

    /**
     * @summary Builds a fresh mathematical session state seeded at the default Douady Rabbit landmark.
     * @param {String} [sessionId='default'] Logical session identifier
     * @returns {Object}
     * @protected
     */
    createSession(sessionId='default') {
        return {
            ci          : DEFAULT_LANDMARK.ci,
            cr          : DEFAULT_LANDMARK.cr,
            hoverScrub  : false,
            id          : sessionId,
            maxIter     : 180,
            paletteName : 'campanile',
            probeZi     : 0.32,
            probeZr     : 0.28,
            showDistance: true,
            showOrbits  : true,
            walkAngle   : 1.22,
            walking     : false
        }
    }

    /**
     * @summary Destroys every active surface and clears all session state.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        let me = this;

        for (let surface of [...me.surfaces.values()]) {
            surface.destroy()
        }

        me.surfaces.clear();
        me.sessions.clear();
        super.destroy(...args)
    }

    /**
     * @summary Returns the shared math state for `sessionId`, creating it lazily when absent.
     * @param {String} [sessionId='default'] Logical session identifier
     * @returns {Object}
     */
    getSession(sessionId='default') {
        let me      = this,
            key     = sessionId || 'default',
            session = me.sessions.get(key);

        if (!session) {
            session = me.createSession(key);
            me.sessions.set(key, session)
        }

        return session
    }

    /**
     * @summary Lists all active surfaces bound to `sessionId`.
     * @param {String} sessionId Logical session identifier
     * @returns {Neo.examples.component.juliaAtlas.canvas.AtlasSurface[]}
     */
    getSessionSurfaces(sessionId) {
        let list = [];

        for (let surface of this.surfaces.values()) {
            if (surface.sessionId === sessionId) {
                list.push(surface)
            }
        }

        return list
    }

    /**
     * @summary Returns complete mathematical and render telemetry for the targeted surface and its session.
     * @param {Object} [data={}] Lookup payload (`{canvasId, sessionId, windowId}`)
     * @returns {Object}
     */
    getSnapshot(data={}) {
        let me              = this,
            surface         = me.getSurface(data),
            sessionId       = surface?.sessionId || data?.sessionId || data?.windowId || 'default',
            session         = me.sessions.get(sessionId) || me.createSession(sessionId),
            sessionSurfaces = me.getSessionSurfaces(sessionId),
            mSurface        = sessionSurfaces.find(item => item.mode !== 'julia') || surface,
            jSurface        = sessionSurfaces.find(item => item.mode !== 'mandelbrot') || surface,
            classified      = ComplexDynamics.classifyParameter({ci: session.ci, cr: session.cr, maxIter: session.maxIter}),
            probeOrbit      = ComplexDynamics.traceOrbit({ci: session.ci, cr: session.cr, maxSteps: 64, zi: session.probeZi, zr: session.probeZr});

        return {
            ci                : session.ci,
            classification    : classified.summary,
            connected         : classified.connected,
            cr                : session.cr,
            drawn             : Boolean(surface?.hasDrawnCurrentSize && surface.frameCount > 0),
            frameCount        : surface?.frameCount || 0,
            height            : surface?.canvasSize?.height || 0,
            hoverScrub        : Boolean(session.hoverScrub),
            juliaRefining     : Boolean(jSurface?.juliaRefining),
            juliaZoom         : jSurface ? jSurface.getZoom('julia') : 1,
            mandelbrotRefining: Boolean(mSurface?.mandelbrotRefining),
            mandelbrotRenders : mSurface?.mandelbrotRenders || 0,
            mandelbrotZoom    : mSurface ? mSurface.getZoom('mandelbrot') : 1,
            maxIter           : session.maxIter,
            mode              : surface?.mode || 'split',
            palette           : session.paletteName,
            period            : classified.period,
            probeBounded      : probeOrbit.bounded,
            probeEscapeStep   : probeOrbit.escapeStep,
            probeZi           : session.probeZi,
            probeZr           : session.probeZr,
            region            : classified.region,
            showDistance      : session.showDistance,
            showOrbits        : session.showOrbits,
            surfaceCount      : sessionSurfaces.length,
            walking           : session.walking,
            width             : surface?.canvasSize?.width || 0
        }
    }

    /**
     * @summary Resolves the target surface by `canvasId`, falling back to `windowId` or a sole active surface.
     * @param {Object} [data={}] Lookup payload (`{canvasId, windowId}`)
     * @returns {Neo.examples.component.juliaAtlas.canvas.AtlasSurface|null}
     */
    getSurface(data={}) {
        let me = this;

        if (data?.canvasId) {
            return me.surfaces.get(data.canvasId) || null
        }

        if (data?.windowId) {
            for (let surface of me.surfaces.values()) {
                if (surface.windowId === data.windowId) {
                    return surface
                }
            }
        }

        if (me.surfaces.size === 1) {
            return me.surfaces.values().next().value
        }

        return null
    }

    /**
     * @summary Chooses the single renderable surface responsible for advancing Boundary Walk once per frame in a session.
     * @param {String} sessionId Logical session identifier
     * @returns {Neo.examples.component.juliaAtlas.canvas.AtlasSurface|null}
     */
    getWalkDriver(sessionId) {
        let candidates = this.getSessionSurfaces(sessionId).filter(surface => surface.canRender);

        return candidates.find(surface => surface.mode !== 'julia') || candidates[0] || null
    }

    /**
     * @summary Creates and binds a new `AtlasSurface` for `(canvasId, windowId)` inside its logical session.
     * @param {Object} [data={}]            Initialization payload
     * @param {String} [data.canvasId]      Canvas DOM id
     * @param {String} [data.mode='split']  Initial plane mode (`'split'`, `'mandelbrot'`, or `'julia'`)
     * @param {String} [data.sessionId]     Logical session key shared with companion windows
     * @param {String} [data.windowId]      Owning browser window id
     */
    initGraph(data={}) {
        let me        = this,
            canvasId  = data.canvasId || 'default',
            sessionId = data.sessionId || data.windowId || 'default',
            existing  = me.surfaces.get(canvasId),
            surface;

        if (existing) {
            existing.clearGraph({canvasId})
        }

        me.getSession(sessionId);

        surface = Neo.create(AtlasSurface, {
            mode         : data.mode || 'split',
            ownerRenderer: me,
            sessionId
        });

        me.surfaces.set(canvasId, surface);
        surface.initGraph({canvasId, windowId: data.windowId})
    }

    /**
     * @summary Reports whether any surface in `sessionId` is actively holding a Mandelbrot parameter drag.
     * @param {String} sessionId Logical session identifier
     * @returns {Boolean}
     */
    isSessionDraggingJulia(sessionId) {
        for (let surface of this.surfaces.values()) {
            if (surface.sessionId === sessionId && surface.dragMode === 'pick' && surface.activePane === 'mandelbrot') {
                return true
            }
        }

        return false
    }

    /**
     * @summary Marks every Julia-bearing surface in `sessionId` dirty and schedules frames across all session surfaces.
     * @param {String} sessionId            Logical session identifier
     * @param {Object} [opts={}]            Dirty options
     * @param {Boolean} [opts.interactive]  True to request coarse stride `3` for 60fps drag or hover lockstep
     */
    markSessionJuliaDirty(sessionId, opts={}) {
        let interactive = Boolean(opts.interactive);

        for (let surface of this.getSessionSurfaces(sessionId)) {
            if (surface.mode !== 'mandelbrot') {
                surface.set({
                    juliaDirty      : true,
                    juliaInteractive: interactive,
                    juliaRefineRow  : 0,
                    juliaRefining   : false,
                    overlayDirty    : true
                })
            } else {
                surface.overlayDirty = true
            }

            surface.requestDraw()
        }
    }

    /**
     * @summary Marks vector overlays dirty and schedules a frame on every surface in `sessionId`.
     * @param {String} sessionId Logical session identifier
     */
    markSessionOverlayDirty(sessionId) {
        for (let surface of this.getSessionSurfaces(sessionId)) {
            surface.overlayDirty = true;
            surface.requestDraw()
        }
    }

    /**
     * @summary Pauses rendering on the targeted surface.
     * @param {Object} [data={}] Lookup payload (`{canvasId, windowId}`)
     */
    pause(data={}) {
        this.getSurface(data)?.pause()
    }

    /**
     * @summary Starts crisp `1x1` progressive refinement on every Julia-bearing surface in `sessionId`.
     * @param {String} sessionId Logical session identifier
     */
    refineSessionJulia(sessionId) {
        for (let surface of this.getSessionSurfaces(sessionId)) {
            if (surface.mode !== 'mandelbrot' && surface.juliaBuffer) {
                surface.set({
                    juliaRefineRow: 0,
                    juliaRefining : true,
                    overlayDirty  : true
                });
                surface.requestDraw()
            }
        }
    }

    /**
     * @summary Resets views on the targeted surface alone (`scope: 'surface'`) or across its whole session.
     * @param {Object} [data={}]        Reset payload
     * @param {String} [data.canvasId]  Target canvas id
     * @param {String} [data.scope]     Pass `'surface'` to reset only the calling surface
     * @param {String} [data.sessionId] Optional session id
     * @param {String} [data.windowId]  Owning browser window id
     */
    resetViews(data={}) {
        let me      = this,
            surface = me.getSurface(data);

        if (!surface) {
            return
        }

        if (data?.scope === 'surface') {
            surface.resetViews();
            return
        }

        for (let item of me.getSessionSurfaces(surface.sessionId)) {
            item.resetViews()
        }
    }

    /**
     * @summary Resumes rendering on the targeted surface.
     * @param {Object} [data={}] Lookup payload (`{canvasId, windowId}`)
     */
    resume(data={}) {
        this.getSurface(data)?.resume()
    }

    /**
     * @summary Applies interactive math state and surface mode deltas, fanning dirty flags across the session.
     * @param {Object}  [data={}]            Atlas state delta
     * @param {String}  [data.canvasId]      Target canvas id
     * @param {Number}  [data.ci]            Imaginary component of `c`
     * @param {Number}  [data.cr]            Real component of `c`
     * @param {Boolean} [data.hoverScrub]    Toggle continuous hover scrubbing of `c`
     * @param {Number}  [data.maxIter]       Iteration ceiling
     * @param {String}  [data.mode]          Surface layout mode (`'split'`, `'mandelbrot'`, or `'julia'`)
     * @param {String}  [data.palette]       Palette slug
     * @param {Number}  [data.probeZi]       Probe seed imaginary part
     * @param {Number}  [data.probeZr]       Probe seed real part
     * @param {String}  [data.sessionId]     Logical session key
     * @param {Boolean} [data.showDistance]  Toggle distance filaments
     * @param {Boolean} [data.showOrbits]    Toggle orbit overlays
     * @param {Boolean} [data.walking]       Toggle Boundary Walk animation
     * @param {String}  [data.windowId]      Owning browser window id
     */
    setAtlasState(data={}) {
        let me             = this,
            surface        = me.getSurface(data),
            oldSessionId   = surface?.sessionId || null,
            sessionId      = data.sessionId || oldSessionId || data.windowId || 'default',
            session        = me.getSession(sessionId),
            mDirty         = false,
            jDirty         = false,
            refineJulia    = false,
            overlayChanged = false,
            nextIter, updates;

        if (surface && data.sessionId && oldSessionId !== data.sessionId) {
            surface.sessionId = data.sessionId;
            if (oldSessionId && me.getSessionSurfaces(oldSessionId).length === 0) {
                me.sessions.delete(oldSessionId)
            }
            mDirty = true;
            jDirty = true
        }

        if (surface && data.mode && surface.mode !== data.mode) {
            surface.mode = data.mode
        }

        if (Number.isFinite(data.cr) && data.cr !== session.cr) {
            session.cr = data.cr;
            jDirty     = true
        }

        if (Number.isFinite(data.ci) && data.ci !== session.ci) {
            session.ci = data.ci;
            jDirty     = true
        }

        if (Number.isFinite(data.maxIter)) {
            nextIter = Math.max(32, Math.min(512, Math.round(data.maxIter)));
            if (nextIter !== session.maxIter) {
                session.maxIter = nextIter;
                mDirty          = true;
                jDirty          = true
            }
        }

        if (data.palette && data.palette !== session.paletteName) {
            session.paletteName = data.palette;
            mDirty              = true;
            jDirty              = true
        }

        if (typeof data.showDistance === 'boolean' && data.showDistance !== session.showDistance) {
            session.showDistance = data.showDistance;
            mDirty               = true;
            jDirty               = true
        }

        if (typeof data.showOrbits === 'boolean' && data.showOrbits !== session.showOrbits) {
            session.showOrbits = data.showOrbits;
            overlayChanged     = true
        }

        if (typeof data.hoverScrub === 'boolean' && data.hoverScrub !== session.hoverScrub) {
            session.hoverScrub = data.hoverScrub
        }

        if (Number.isFinite(data.probeZr) && data.probeZr !== session.probeZr) {
            session.probeZr = data.probeZr;
            overlayChanged  = true
        }

        if (Number.isFinite(data.probeZi) && data.probeZi !== session.probeZi) {
            session.probeZi = data.probeZi;
            overlayChanged  = true
        }

        if (typeof data.walking === 'boolean' && data.walking !== session.walking) {
            session.walking = data.walking;
            overlayChanged  = true;

            if (!data.walking) {
                refineJulia = true
            }
        }

        if (!mDirty && !jDirty && !refineJulia && !overlayChanged) {
            return
        }

        for (let item of me.getSessionSurfaces(sessionId)) {
            updates = {overlayDirty: true};

            if (mDirty && item.mode !== 'julia') {
                updates.mandelbrotDirty     = true;
                updates.mandelbrotRefineRow = 0;
                updates.mandelbrotRefining  = false
            }

            if (jDirty && item.mode !== 'mandelbrot') {
                updates.juliaDirty       = true;
                updates.juliaInteractive = false;
                updates.juliaRefineRow   = 0;
                updates.juliaRefining    = false
            } else if (refineJulia && item.mode !== 'mandelbrot' && item.juliaBuffer) {
                updates.juliaRefineRow = 0;
                updates.juliaRefining  = true
            }

            item.set(updates);
            item.requestDraw()
        }
    }

    /**
     * @summary Forwards resolved host CSS theme tokens to the targeted surface.
     * @param {Object} data Palette payload (`{canvasId, palette, windowId}`)
     */
    setPalette(data) {
        this.getSurface(data)?.setPalette(data)
    }

    /**
     * @summary Applies the light/dark scheme to the targeted surface (or all surfaces for the scalar form).
     * @param {Object|String} data `{canvasId, theme, windowId}` or scalar theme name
     */
    setTheme(data) {
        if (Neo.isObject(data)) {
            this.getSurface(data)?.setTheme(data)
        } else {
            for (let surface of this.surfaces.values()) {
                surface.setTheme(data)
            }
        }
    }

    /**
     * @summary Advances the shared Boundary Walk angle once and invalidates every surface in the session.
     * @param {String} sessionId Logical session identifier
     */
    stepSessionWalk(sessionId) {
        let me      = this,
            session = me.getSession(sessionId),
            bPt;

        session.walkAngle = (session.walkAngle + 0.012) % (Math.PI * 2);
        bPt               = ComplexDynamics.boundaryPoint({angle: session.walkAngle, offset: 0.01});
        session.cr        = bPt.cr;
        session.ci        = bPt.ci;
        me.markSessionJuliaDirty(sessionId, {interactive: true})
    }

    /**
     * @summary Removes a surface from the registry and drops its session when no surfaces remain bound to it.
     * @param {Neo.examples.component.juliaAtlas.canvas.AtlasSurface} surface Surface being released
     */
    unregisterSurface(surface) {
        let me         = this,
            {canvasId} = surface;

        if (!canvasId || me.surfaces.get(canvasId) !== surface) {
            return
        }

        me.surfaces.delete(canvasId);

        if (me.getSessionSurfaces(surface.sessionId).length === 0) {
            me.sessions.delete(surface.sessionId)
        }
    }

    /**
     * @summary Routes pointer input to the targeted surface.
     * @param {Object} data Forwarded mouse payload (`{canvasId, windowId, ...}`)
     */
    updateMouseState(data) {
        this.getSurface(data)?.updateMouseState(data)
    }

    /**
     * @summary Routes canvas resize measurements to the targeted surface.
     * @param {Object} data Resize payload (`{canvasId, height, width, windowId}`)
     */
    updateSize(data) {
        this.getSurface(data)?.updateSize(data)
    }
}

export default Neo.setupClass(Renderer);
