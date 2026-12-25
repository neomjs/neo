import ComplexDynamics     from './ComplexDynamics.mjs';
import ComponentController from '../../../src/controller/Component.mjs';

/**
 * @summary Mediates interactive landmark, palette, iteration, orbit, and Boundary Walk controls for the Julia Atlas.
 *
 * Syncs declarative `Neo.state.Provider` state into `AtlasCanvas` (`CanvasWorker`) and pulls mathematical
 * telemetry snapshots on user gestures or while Boundary Walk is running, keeping idle overhead at zero.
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
     * Timestamp of the most recent throttled drag snapshot refresh.
     * @member {Number} lastSyncAt=0
     * @protected
     */
    lastSyncAt = 0
    /**
     * Active interval handle polling HUD coordinates only while Boundary Walk runs.
     * @member {Number|null} walkTimer=null
     * @protected
     */
    walkTimer = null

    /**
     * @summary Clears any active Boundary Walk HUD sync interval on teardown.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        this.stopWalkTimer();
        super.destroy(...args)
    }

    /**
     * @summary Pushes initial query-derived landmark and walk state as soon as the CanvasWorker is ready.
     */
    async onCanvasReady() {
        let me       = this,
            view     = me.component,
            landmark = ComplexDynamics.getLandmark(view.openingLandmark),
            walking  = Boolean(view.openingWalk),
            provider = me.getStateProvider();

        provider.setData({
            activeLandmark: landmark.id,
            landmarkNote  : landmark.note,
            walking
        });

        await me.pushAtlasState({
            ci: landmark.ci,
            cr: landmark.cr,
            walking
        });

        if (walking) {
            me.startWalkTimer()
        }

        await me.refreshSnapshot()
    }

    /**
     * @summary Toggles Milnor–Hubbard–Douady exterior distance filament rendering.
     */
    async onDistanceToggle() {
        let me       = this,
            provider = me.getStateProvider(),
            next     = !provider.getData('showDistance');

        provider.setData({showDistance: next});
        await me.pushAtlasState({showDistance: next})
    }

    /**
     * @summary Refreshes HUD telemetry after canvas gestures, throttling mid-drag updates.
     * @param {Object} data Interaction payload from `AtlasCanvas`
     */
    onInteraction(data) {
        let me  = this,
            now = Date.now();

        if (data?.type === 'drag' && now - me.lastSyncAt < 90) {
            return
        }

        me.lastSyncAt = now;
        me.refreshSnapshot()
    }

    /**
     * @summary Updates maximum escape-time iteration depth (`96`, `180`, or `320`).
     * @param {Object} data Segmented control change payload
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
     * @param {Object} data Segmented control change payload
     */
    async onLandmarkChange(data) {
        let me       = this,
            id       = data?.value,
            landmark = ComplexDynamics.getLandmark(id),
            provider = me.getStateProvider();

        if (!id) {
            return
        }

        me.stopWalkTimer();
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
     */
    async onResetViews() {
        let me     = this,
            canvas = me.getReference('atlas-canvas');

        await canvas?.resetViews?.();
        await me.refreshSnapshot()
    }

    /**
     * @summary Starts or pauses continuous Boundary Walk animation along the cardioid edge `∂M`.
     */
    async onWalkToggle() {
        let me       = this,
            provider = me.getStateProvider(),
            walking  = !provider.getData('walking');

        provider.setData({
            landmarkNote: walking
                ? 'Gliding along the main cardioid boundary ∂M — watch J_c cross between connected and Cantor dust.'
                : ComplexDynamics.getLandmark(provider.getData('activeLandmark')).note,
            walking
        });

        await me.pushAtlasState({walking});

        if (walking) {
            me.startWalkTimer()
        } else {
            me.stopWalkTimer();
            await me.refreshSnapshot()
        }
    }

    /**
     * @summary Forwards a state delta to the hosted `AtlasCanvas`.
     * @param {Object} state Partial atlas state
     * @returns {Promise<void>}
     * @protected
     */
    async pushAtlasState(state) {
        let canvas = this.getReference('atlas-canvas');
        await canvas?.setAtlasState?.(state)
    }

    /**
     * @summary Pulls a fresh mathematical snapshot from the CanvasWorker and updates reactive HUD bindings.
     * @returns {Promise<void>}
     * @protected
     */
    async refreshSnapshot() {
        let me       = this,
            canvas   = me.getReference('atlas-canvas'),
            provider = me.getStateProvider(),
            snap     = await canvas?.getSnapshot?.(),
            probeTag;

        if (!snap || me.isDestroyed) {
            return
        }

        if (!snap.walking && me.walkTimer) {
            me.stopWalkTimer()
        }

        probeTag = snap.probeBounded
            ? 'bounded'
            : `escapes n = ${snap.probeEscapeStep}`;

        provider.setData({
            cLabel        : ComplexDynamics.formatComplex({im: snap.ci, prefix: 'c', re: snap.cr}),
            classification: snap.classification,
            connected     : snap.connected,
            probeLabel    : `${ComplexDynamics.formatComplex({decimals: 2, im: snap.probeZi, prefix: 'z₀', re: snap.probeZr})} · ${probeTag}`,
            walking       : snap.walking,
            zoomLabel     : `M ${snap.mandelbrotZoom.toFixed(1)}× · J ${snap.juliaZoom.toFixed(1)}×`
        })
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
