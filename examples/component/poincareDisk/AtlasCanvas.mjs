import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

/**
 * @summary App Worker host for the dual Poincaré–Klein hyperbolic atlas `OffscreenCanvas` renderer.
 *
 * Bridges reactive viewport configuration (`tiling_`, `interactionMode_`, `showCurvature_`, `showDualGraph_`,
 * `showGeodesics_`) and pointer/wheel gestures into the Canvas SharedWorker while emitting live telemetry
 * snapshots after pointer interactions and configuration updates.
 *
 * @class Neo.examples.component.poincareDisk.AtlasCanvas
 * @extends Neo.app.SharedCanvas
 */
class AtlasCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.poincareDisk.AtlasCanvas'
         * @protected
         */
        className: 'Neo.examples.component.poincareDisk.AtlasCanvas',
        /**
         * @member {String[]} cls=['neo-poincare-atlas-canvas']
         * @reactive
         */
        cls: ['neo-poincare-atlas-canvas'],
        /**
         * Active interaction mode: `'explore'`, `'route'`, or `'cut'`.
         * @member {String} interactionMode_='explore'
         * @reactive
         */
        interactionMode_: 'explore',
        /**
         * @member {String} rendererClassName='Neo.examples.component.poincareDisk.Renderer'
         */
        rendererClassName: 'Neo.examples.component.poincareDisk.Renderer',
        /**
         * @member {String} rendererImportPath='examples/component/poincareDisk/canvas/Renderer.mjs'
         */
        rendererImportPath: 'examples/component/poincareDisk/canvas/Renderer.mjs',
        /**
         * Whether tiles are shaded by local Balanced Forman curvature `Ric_B`.
         * @member {Boolean} showCurvature_=true
         * @reactive
         */
        showCurvature_: true,
        /**
         * Whether the dual graph skeleton is drawn across adjacent tile centers.
         * @member {Boolean} showDualGraph_=true
         * @reactive
         */
        showDualGraph_: true,
        /**
         * Whether shortest (`P1`) and internally vertex-disjoint second-road (`P2`) geodesics are shown.
         * @member {Boolean} showGeodesics_=true
         * @reactive
         */
        showGeodesics_: true,
        /**
         * Active `{p, q}` Coxeter preset id (`'7-3'`, `'5-4'`, `'6-4'`, `'4-5'`, `'5-5'`).
         * @member {String} tiling_='7-3'
         * @reactive
         */
        tiling_: '7-3'
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([{
            click     : me.onAtlasClick,
            mousedown : me.onMouseDown,
            mouseleave: me.onAtlasLeave,
            mousemove : {fn: me.onAtlasMove, local: true},
            mouseup   : me.onAtlasUp,
            wheel     : {fn: me.onWheel, local: true, passive: false},
            scope     : me
        }])
    }

    /**
     * @summary Syncs the active interaction mode to the CanvasWorker once ready.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    async afterSetInteractionMode(value, oldValue) {
        let me = this;

        if (me.isCanvasReady) {
            await me.renderer.setInteractionMode({mode: value, windowId: me.windowId});
            await me.publishTelemetry()
        }
    }

    /**
     * @summary Pushes initial tiling, interaction mode, overlays, and first telemetry read once the canvas connects.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    async afterSetIsCanvasReady(value, oldValue) {
        super.afterSetIsCanvasReady(value, oldValue);

        let me = this;

        if (value) {
            await me.renderer.setTiling({tiling: me.tiling, windowId: me.windowId});
            await me.renderer.setInteractionMode({mode: me.interactionMode, windowId: me.windowId});
            await me.syncOverlays();
            await me.publishTelemetry()
        }
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowCurvature(value, oldValue) {
        this.isCanvasReady && this.syncOverlays()
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowDualGraph(value, oldValue) {
        this.isCanvasReady && this.syncOverlays()
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowGeodesics(value, oldValue) {
        this.isCanvasReady && this.syncOverlays()
    }

    /**
     * @summary Switches the CanvasWorker `{p, q}` tessellation and refreshes telemetry.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    async afterSetTiling(value, oldValue) {
        let me = this;

        if (me.isCanvasReady && oldValue !== undefined) {
            await me.renderer.setTiling({tiling: value, windowId: me.windowId});
            await me.publishTelemetry()
        }
    }

    /**
     * @summary Reads the renderer's current mathematical telemetry snapshot.
     * @returns {Promise<Object|null>}
     */
    async getTelemetry() {
        let me = this;

        if (!me.isCanvasReady) {
            return null
        }

        return me.renderer.getTelemetry({windowId: me.windowId})
    }

    /**
     * @summary Forwards clicks to the renderer and updates telemetry for new endpoints or cut tiles.
     * @param {Object} data
     * @protected
     */
    async onAtlasClick(data) {
        let me = this;

        me.onClick(data);
        await me.publishTelemetry()
    }

    /**
     * @summary Forwards pointer leave and refreshes hover telemetry.
     * @param {Object} data
     * @protected
     */
    async onAtlasLeave(data) {
        let me = this;

        me.onMouseLeave(data);
        await me.publishTelemetry()
    }

    /**
     * @summary Forwards pointer move without spamming telemetry on every pixel while dragging.
     * @param {Object} data
     * @protected
     */
    onAtlasMove(data) {
        this.onMouseMove(data)
    }

    /**
     * @summary Forwards pointer release and refreshes telemetry.
     * @param {Object} data
     * @protected
     */
    async onAtlasUp(data) {
        let me = this;

        me.onMouseUp(data);
        await me.publishTelemetry()
    }

    /**
     * @summary Fetches live telemetry from the CanvasWorker and fires a `telemetry` event for the controller.
     * @returns {Promise<Object|null>}
     * @protected
     */
    async publishTelemetry() {
        let me   = this,
            data = await me.getTelemetry();

        if (!me.isDestroyed && data) {
            me.fire('telemetry', {component: me, telemetry: data})
        }

        return data
    }

    /**
     * @summary Smoothly eases the hyperbolic plane back to the origin.
     * @returns {Promise<void>}
     */
    async recenter() {
        let me = this;

        if (me.isCanvasReady) {
            await me.renderer.recenter({windowId: me.windowId});
            await me.publishTelemetry()
        }
    }

    /**
     * @summary Restores all removed/cut obstacle tiles.
     * @returns {Promise<void>}
     */
    async resetObstacles() {
        let me = this;

        if (me.isCanvasReady) {
            await me.renderer.resetObstacles({windowId: me.windowId});
            await me.publishTelemetry()
        }
    }

    /**
     * @summary Pushes all three overlay flags to the CanvasWorker in a single remote call.
     * @returns {Promise<void>}
     * @protected
     */
    syncOverlays() {
        let me = this;

        return me.renderer.setOverlays({
            curvature: me.showCurvature,
            dualGraph: me.showDualGraph,
            geodesics: me.showGeodesics,
            windowId : me.windowId
        })
    }
}

export default Neo.setupClass(AtlasCanvas);
