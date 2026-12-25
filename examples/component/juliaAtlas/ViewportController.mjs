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
     * Most recent Julia plane zoom multiplier observed on Window A or relayed from Window B.
     * @member {Number} juliaZoom=1
     * @protected
     */
    juliaZoom = 1
    /**
     * Timestamp of the most recent throttled drag or hover snapshot refresh.
     * @member {Number} lastSyncAt=0
     * @protected
     */
    lastSyncAt = 0
    /**
     * Most recent Mandelbrot plane zoom multiplier observed on Window A.
     * @member {Number} mandelbrotZoom=1
     * @protected
     */
    mandelbrotZoom = 1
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
     * Pending trailing timer ensuring throttled hover or drag bursts flush their final resting snapshot.
     * @member {Number|null} trailingSyncTimer=null
     * @protected
     */
    trailingSyncTimer = null
    /**
     * Active interval handle polling HUD coordinates only while Boundary Walk runs.
     * @member {Number|null} walkTimer=null
     * @protected
     */
    walkTimer = null

    /**
     * @summary Applies a full or companion-scoped worker telemetry snapshot to reactive HUD state without clobbering omitted owner fields.
     * @param {Object}  snap                    Telemetry snapshot returned by `Renderer#getSnapshot` or companion feedback
     * @param {Boolean} [fromCoordinator=false] True when relayed from Window B to avoid re-broadcast loops
     * @protected
     */
    applySnapshot(snap, fromCoordinator=false) {
        let me       = this,
            provider = me.getStateProvider(),
            data     = {},
            hasC     = Number.isFinite(snap?.cr) && Number.isFinite(snap?.ci),
            hasProbe = Number.isFinite(snap?.probeZr) && Number.isFinite(snap?.probeZi),
            walking, landmark, probeTag, companionZoom;

        if (!snap) {
            return
        }

        if (typeof snap.walking === 'boolean') {
            walking      = snap.walking;
            data.walking = walking;

            if (!walking && me.walkTimer) {
                me.stopWalkTimer()
            }
        } else {
            walking = Boolean(provider.getData('walking'))
        }

        if (hasC) {
            landmark            = walking ? null : ComplexDynamics.findLandmark({ci: snap.ci, cr: snap.cr});
            data.activeLandmark = landmark ? landmark.id : null;
            data.cLabel         = ComplexDynamics.formatComplex({im: snap.ci, prefix: 'c', re: snap.cr});
            data.landmarkNote   = walking ? WALK_NOTE : (landmark ? landmark.note : '')
        }

        if (snap.classification !== undefined) {
            data.classification = snap.classification
        }

        if (snap.connected !== undefined) {
            data.connected = snap.connected
        }

        if (typeof snap.hoverScrub === 'boolean') {
            data.hoverScrub = snap.hoverScrub
        }

        if (hasProbe) {
            probeTag        = snap.probeBounded
                ? 'bounded'
                : `escapes n = ${snap.probeEscapeStep}`;
            data.probeLabel = `${ComplexDynamics.formatComplex({decimals: 2, im: snap.probeZi, prefix: 'z₀', re: snap.probeZr})} · ${probeTag}`
        }

        if (Number.isFinite(snap.mandelbrotZoom)) {
            me.mandelbrotZoom = snap.mandelbrotZoom
        }

        if (Number.isFinite(snap.juliaZoom)) {
            me.juliaZoom = snap.juliaZoom
        }

        if (!fromCoordinator && me.component?.windowId) {
            companionZoom = AtlasCoordinator.getCrossGroupJuliaZoom(me.component.windowId);

            if (Number.isFinite(companionZoom)) {
                me.juliaZoom = companionZoom
            }
        }

        if (Number.isFinite(snap.mandelbrotZoom) || Number.isFinite(snap.juliaZoom)) {
            data.zoomLabel = `M ${me.mandelbrotZoom.toFixed(1)}× · J ${me.juliaZoom.toFixed(1)}×`
        }

        if (Object.keys(data).length > 0) {
            provider.setData(data)
        }

        if (!fromCoordinator && me.component?.windowId) {
            AtlasCoordinator.syncSnapshot(me.component.windowId, snap)
        }
    }

    /**
     * @summary Cancels any queued trailing interaction snapshot refresh.
     * @protected
     */
    clearTrailingSync() {
        let me = this;

        if (me.trailingSyncTimer !== null) {
            clearTimeout(me.trailingSyncTimer);
            me.trailingSyncTimer = null
        }
    }

    /**
     * @summary Clears trailing interaction and Boundary Walk timers, theme subscriptions, and coordinator ownership on teardown.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        let me       = this,
            windowId = me.component?.windowId;

        me.clearTrailingSync();
        me.stopWalkTimer();
        me.themeObserverCleanup?.();
        me.themeObserverCleanup = null;

        if (windowId) {
            AtlasCoordinator.unregisterWindow(windowId)
        }

        super.destroy(...args)
    }

    /**
     * @summary Runs a scheduled trailing interaction refresh so resting hover scrubs match the rendered canvas.
     * @protected
     */
    flushTrailingSync() {
        let me = this;

        me.trailingSyncTimer = null;

        if (!me.isDestroyed) {
            me.lastSyncAt = Date.now();
            me.refreshSnapshot()
        }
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

        me.clearTrailingSync();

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
        let me         = this,
            provider   = me.getStateProvider(),
            next       = !provider.getData('hoverScrub'),
            hadPending = me.trailingSyncTimer !== null;

        me.clearTrailingSync();
        provider.setData({hoverScrub: next});
        await me.pushAtlasState({hoverScrub: next});

        if (!next && hadPending) {
            await me.refreshSnapshot()
        }
    }

    /**
     * @summary Refreshes HUD telemetry after canvas gestures, throttling bursts with a trailing flush so resting hover scrubs match the rendered canvas.
     * @param {Object} data Interaction payload from `AtlasCanvas`
     */
    onInteraction(data) {
        let me      = this,
            type    = data?.type,
            now     = Date.now(),
            elapsed = now - me.lastSyncAt;

        if ((type === 'drag' || type === 'hover') && elapsed < 90) {
            if (me.trailingSyncTimer === null) {
                me.trailingSyncTimer = setTimeout(() => me.flushTrailingSync(), Math.max(0, 90 - elapsed))
            }
            return
        }

        me.clearTrailingSync();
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
            snap;

        me.clearTrailingSync();
        snap = await canvas?.getSnapshot?.();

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
