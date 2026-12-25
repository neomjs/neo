import AtlasCoordinator    from './AtlasCoordinator.mjs';
import ComplexDynamics     from './ComplexDynamics.mjs';
import ComponentController from '../../../src/controller/Component.mjs';

const WALK_NOTE = 'Gliding along the main cardioid boundary ∂M — watch J_c cross between connected and Cantor dust.';

/**
 * @summary Mediates interactive landmark, palette, iteration, orbit, Hover Scrub, Boundary Walk, and multi-window controls.
 *
 * Syncs declarative `Neo.state.Provider` state into `AtlasCanvas` (`CanvasWorker`), registers Window A with
 * {@link Neo.examples.component.juliaAtlas.AtlasCoordinator}, observes viewport theme switches, and derives all
 * parameter-dependent HUD telemetry in one place (`applySnapshot`) so pointer gestures, hover scrubbing,
 * Boundary Walk, control clicks, and Window B stay synchronized.
 *
 * @class Neo.examples.component.juliaAtlas.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.juliaAtlas.ViewportController'
         * @protected
         */
        className: 'Neo.examples.component.juliaAtlas.ViewportController'
    }

    /**
     * Timestamp of the most recent throttled drag or hover snapshot refresh.
     * @member {Number} lastSyncAt=0
     * @protected
     */
    lastSyncAt = 0
    /**
     * Target `c` parameter staged before `canvasReady` so early landmark picks survive initialization.
     * @member {{ci: Number, cr: Number}|null} pendingParameter=null
     * @protected
     */
    pendingParameter = null
    /**
     * Cleanup handle for the viewport theme observer.
     * @member {Function|null} themeObserverCleanup=null
     * @protected
     */
    themeObserverCleanup = null
    /**
     * Active interval handle polling HUD coordinates only while Boundary Walk runs.
     * @member {Number|null} walkTimer=null
     * @protected
     */
    walkTimer = null

    /**
     * @summary Applies one worker telemetry snapshot as the single source of truth for parameter-dependent HUD state.
     * @param {Object}  snap                   Telemetry snapshot returned by `Renderer#getSnapshot`
     * @param {Boolean} [fromCoordinator=false] True when relayed from Window B to avoid re-broadcast loops
     * @protected
     */
    applySnapshot(snap, fromCoordinator=false) {
        let me       = this,
            provider = me.getStateProvider(),
            walking  = Boolean(snap.walking),
            landmark = walking ? null : ComplexDynamics.findLandmark({ci: snap.ci, cr: snap.cr}),
            probeTag = snap.probeBounded
                ? 'bounded'
                : `escapes n = ${snap.probeEscapeStep}`;

        if (!walking && me.walkTimer) {
            me.stopWalkTimer()
        }

        provider.setData({
            activeLandmark: landmark ? landmark.id : null,
            cLabel        : ComplexDynamics.formatComplex({im: snap.ci, prefix: 'c', re: snap.cr}),
            classification: snap.classification,
            connected     : snap.connected,
            hoverScrub    : Boolean(snap.hoverScrub),
            landmarkNote  : walking ? WALK_NOTE : (landmark ? landmark.note : ''),
            probeLabel    : `${ComplexDynamics.formatComplex({decimals: 2, im: snap.probeZi, prefix: 'z₀', re: snap.probeZr})} · ${probeTag}`,
            walking,
            zoomLabel     : `M ${snap.mandelbrotZoom.toFixed(1)}× · J ${snap.juliaZoom.toFixed(1)}×`
        });

        if (!fromCoordinator && me.component?.windowId) {
            AtlasCoordinator.syncSnapshot(me.component.windowId, snap)
        }
    }

    /**
     * @summary Clears Boundary Walk timers, theme subscriptions, and coordinator ownership on teardown.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        let me       = this,
            windowId = me.component?.windowId;

        me.stopWalkTimer();
        me.themeObserverCleanup?.();
        me.themeObserverCleanup = null;

        if (windowId) {
            AtlasCoordinator.unregisterWindow(windowId)
        }

        super.destroy(...args)
    }

    /**
     * @summary Pushes the complete current control state (including pre-ready selections) once the CanvasWorker mounts.
     * @returns {Promise<void>}
     */
    async onCanvasReady() {
        let me       = this,
            provider = me.getStateProvider(),
            target   = me.pendingParameter || ComplexDynamics.getLandmark(me.component.openingLandmark),
            walking  = Boolean(provider.getData('walking'));

        await me.pushAtlasState({
            ci          : target.ci,
            cr          : target.cr,
            hoverScrub  : Boolean(provider.getData('hoverScrub')),
            maxIter     : provider.getData('maxIter'),
            palette     : provider.getData('palette'),
            showDistance: provider.getData('showDistance'),
            showOrbits  : provider.getData('showOrbits'),
            walking
        });

        if (walking) {
            me.startWalkTimer()
        }

        await me.refreshSnapshot()
    }

    /**
     * @summary Seeds provider state from query-derived configs, registers Window A, and observes live theme changes.
     */
    onComponentConstructed() {
        super.onComponentConstructed();

        let me         = this,
            view       = me.component,
            landmark   = ComplexDynamics.getLandmark(view.openingLandmark),
            walking    = Boolean(view.openingWalk),
            provider   = me.getStateProvider(),
            maxIter    = provider.getData('maxIter'),
            classified = ComplexDynamics.classifyParameter({ci: landmark.ci, cr: landmark.cr, maxIter}),
            canvas     = me.getReference('atlas-canvas');

        me.pendingParameter = {ci: landmark.ci, cr: landmark.cr};

        provider.setData({
            activeLandmark: walking ? null : landmark.id,
            cLabel        : ComplexDynamics.formatComplex({im: landmark.ci, prefix: 'c', re: landmark.cr}),
            canDetach     : Boolean(Neo.currentWorker?.isSharedWorker),
            classification: classified.summary,
            connected     : classified.connected,
            landmarkNote  : walking ? WALK_NOTE : landmark.note,
            walking
        });

        if (canvas && view.windowId) {
            canvas.sessionId = view.windowId
        }

        if (view.windowId) {
            AtlasCoordinator.registerOwner(view)
        }

        if (typeof view?.getConfig === 'function') {
            me.themeObserverCleanup = me.observeConfig(view, 'theme', value => {
                if (value && view.windowId) {
                    AtlasCoordinator.syncTheme(view.windowId, value)
                }
            })
        }
    }

    /**
     * @summary Detaches the Julia plane into Window B or re-docks it back into split mode.
     * @returns {Promise<void>}
     */
    async onDetachToggle() {
        let me       = this,
            view     = me.component,
            provider = me.getStateProvider();

        if (provider.getData('detached')) {
            await AtlasCoordinator.redockJulia(view.windowId)
        } else {
            await AtlasCoordinator.detachJulia(view)
        }
    }

    /**
     * @summary Toggles Milnor–Hubbard–Douady exterior distance filament rendering.
     * @returns {Promise<void>}
     */
    async onDistanceToggle() {
        let me       = this,
            provider = me.getStateProvider(),
            next     = !provider.getData('showDistance');

        provider.setData({showDistance: next});
        await me.pushAtlasState({showDistance: next})
    }

    /**
     * @summary Toggles continuous Mandelbrot hover scrubbing for zero-click live Julia exploration.
     * @returns {Promise<void>}
     */
    async onHoverScrubToggle() {
        let me       = this,
            provider = me.getStateProvider(),
            next     = !provider.getData('hoverScrub');

        provider.setData({hoverScrub: next});
        await me.pushAtlasState({hoverScrub: next})
    }

    /**
     * @summary Refreshes HUD telemetry after canvas gestures, throttling mid-drag and hover-scrub updates.
     * @param {Object} data Interaction payload from `AtlasCanvas`
     */
    onInteraction(data) {
        let me   = this,
            type = data?.type,
            now  = Date.now();

        if ((type === 'drag' || type === 'hover') && now - me.lastSyncAt < 90) {
            return
        }

        me.lastSyncAt = now;
        me.refreshSnapshot()
    }

    /**
     * @summary Updates maximum escape-time iteration depth (`96`, `180`, or `320`).
     * @param {Object} data Segmented control change payload
     * @returns {Promise<void>}
     */
    async onIterationsChange(data) {
        let me      = this,
            maxIter = Number(data?.value);

        if (!Number.isFinite(maxIter)) {
            return
        }

        me.getStateProvider().setData({maxIter});
        await me.pushAtlasState({maxIter});
        await me.refreshSnapshot()
    }

    /**
     * @summary Jumps to a curated mathematical landmark and pauses Boundary Walk.
     * @param {Object} data Button click payload carrying `component.landmarkId`
     * @returns {Promise<void>}
     */
    async onLandmarkClick(data) {
        let me       = this,
            id       = data?.component?.landmarkId,
            landmark = id ? ComplexDynamics.getLandmark(id) : null,
            provider = me.getStateProvider();

        if (!landmark) {
            return
        }

        me.stopWalkTimer();
        me.pendingParameter = {ci: landmark.ci, cr: landmark.cr};
        provider.setData({
            activeLandmark: landmark.id,
            landmarkNote  : landmark.note,
            walking       : false
        });

        await me.pushAtlasState({
            ci     : landmark.ci,
            cr     : landmark.cr,
            walking: false
        });
        await me.refreshSnapshot()
    }

    /**
     * @summary Toggles critical-orbit and probe-orbit vector overlays on the Julia plane.
     * @returns {Promise<void>}
     */
    async onOrbitToggle() {
        let me       = this,
            provider = me.getStateProvider(),
            next     = !provider.getData('showOrbits');

        provider.setData({showOrbits: next});
        await me.pushAtlasState({showOrbits: next})
    }

    /**
     * @summary Switches the CanvasWorker architectural color ramp (`campanile`, `blueprint`, `ink`).
     * @param {Object} data Segmented control change payload
     * @returns {Promise<void>}
     */
    async onPaletteChange(data) {
        let me      = this,
            palette = data?.value;

        if (!palette) {
            return
        }

        me.getStateProvider().setData({palette});
        await me.pushAtlasState({palette})
    }

    /**
     * @summary Resets both Mandelbrot and Julia zoom/pan frames to their default extent.
     * @returns {Promise<void>}
     */
    async onResetViews() {
        let me     = this,
            canvas = me.getReference('atlas-canvas');

        await canvas?.resetViews?.();

        if (me.component?.windowId) {
            await AtlasCoordinator.resetCompanionView(me.component.windowId)
        }

        await me.refreshSnapshot()
    }

    /**
     * @summary Starts or pauses continuous Boundary Walk animation along the cardioid edge `∂M`.
     * @returns {Promise<void>}
     */
    async onWalkToggle() {
        let me       = this,
            provider = me.getStateProvider(),
            walking  = !provider.getData('walking');

        provider.setData({walking});
        await me.pushAtlasState({walking});

        if (walking) {
            me.startWalkTimer()
        } else {
            me.stopWalkTimer()
        }

        await me.refreshSnapshot()
    }

    /**
     * @summary Forwards a state delta to the hosted `AtlasCanvas` and records it in `AtlasCoordinator`.
     * @param {Object} state Partial atlas state
     * @returns {Promise<void>}
     * @protected
     */
    async pushAtlasState(state) {
        let me     = this,
            canvas = me.getReference('atlas-canvas');

        await canvas?.setAtlasState?.(state);

        if (me.component?.windowId) {
            AtlasCoordinator.syncState(me.component.windowId, state)
        }
    }

    /**
     * @summary Pulls a fresh mathematical snapshot from the CanvasWorker and updates reactive HUD bindings.
     * @returns {Promise<void>}
     * @protected
     */
    async refreshSnapshot() {
        let me     = this,
            canvas = me.getReference('atlas-canvas'),
            snap   = await canvas?.getSnapshot?.();

        if (!snap || me.isDestroyed) {
            return
        }

        me.applySnapshot(snap)
    }

    /**
     * @summary Starts a lightweight interval syncing HUD coordinates only while Boundary Walk runs.
     * @protected
     */
    startWalkTimer() {
        let me = this;

        me.stopWalkTimer();
        me.walkTimer = setInterval(() => me.refreshSnapshot(), 180)
    }

    /**
     * @summary Stops the Boundary Walk HUD sync interval.
     * @protected
     */
    stopWalkTimer() {
        let me = this;

        if (me.walkTimer) {
            clearInterval(me.walkTimer);
            me.walkTimer = null
        }
    }
}

export default Neo.setupClass(ViewportController);
