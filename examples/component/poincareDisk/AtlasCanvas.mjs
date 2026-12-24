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
         * Active interaction mode: `'explore'` or `'cut'`.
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
         * Whether the minimum-total-length vertex-disjoint geodesic pair (`P1`, `P2`) is shown.
         * @member {Boolean} showGeodesics_=true
         * @reactive
         */
        showGeodesics_: true,
        /**
         * Active theme colors read from the host stylesheet so every Neo theme styles both plates cleanly.
         * @member {Object} themeVariables
         */
        themeVariables: {
            colors: [
                '--pd-background',
                '--pd-blocked-fill',
                '--pd-blocked-stroke',
                '--pd-bridge-glow',
                '--pd-disk-fill',
                '--pd-disk-rim',
                '--pd-dual-edge',
                '--pd-hover-stroke',
                '--pd-p1-color',
                '--pd-p2-color',
                '--pd-rim-glow',
                '--pd-source-label-ink',
                '--pd-subtitle-ink',
                '--pd-target-label-ink',
                '--pd-tile-even',
                '--pd-tile-odd',
                '--pd-tile-stroke',
                '--pd-title-ink'
            ]
        },
        /**
         * Active `{p, q}` Coxeter preset id (`'7-3'`, `'5-4'`, `'6-4'`, `'4-5'`, `'5-5'`).
         * @member {String} tiling_='7-3'
         * @reactive
         */
        tiling_: '7-3'
    }

    /**
     * Pending throttle timer for live hover telemetry reads.
     * @member {Number|null} hoverTimerId=null
     * @protected
     */
    hoverTimerId = null
    /**
     * True while a mouse button press started on this canvas is still held.
     * @member {Boolean} isPointerDown=false
     * @protected
     */
    isPointerDown = false
    /**
     * True once the host theme stylesheet variables have been applied to the active renderer graph.
     * @member {Boolean} themed=false
     * @protected
     */
    themed = false

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([{
            click     : me.onAtlasClick,
            mousedown : me.onAtlasDown,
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
        let me = this;

        me.themed = false;
        super.afterSetIsCanvasReady(value, oldValue);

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
     * @summary Tracks whether theme custom properties resolved cleanly so late stylesheet attachment retries once.
     * @param {{colors: Object<String,String>, values: Object<String,String>}} resolved
     * @protected
     */
    applyThemeVariables(resolved) {
        let me = this;

        if (me.buildThemePalette(resolved)) {
            me.themed = true
        }

        super.applyThemeVariables(resolved)
    }

    /**
     * @summary Maps resolved `--pd-*` theme CSS variables into the `Renderer` palette override object.
     * @param {{colors: Object<String,String>}} resolved
     * @returns {Object|null}
     * @protected
     */
    buildThemePalette({colors}) {
        if (!colors || !colors['--pd-background'] || !colors['--pd-disk-fill']) {
            return null
        }

        let map = {
                '--pd-background'      : 'background',
                '--pd-blocked-fill'    : 'blockedFill',
                '--pd-blocked-stroke'  : 'blockedStroke',
                '--pd-bridge-glow'     : 'bridgeGlow',
                '--pd-disk-fill'       : 'diskFill',
                '--pd-disk-rim'        : 'diskRim',
                '--pd-dual-edge'       : 'dualEdge',
                '--pd-hover-stroke'    : 'hoverStroke',
                '--pd-p1-color'        : 'p1Color',
                '--pd-p2-color'        : 'p2Color',
                '--pd-rim-glow'        : 'rimGlow',
                '--pd-source-label-ink': 'sourceLabelInk',
                '--pd-subtitle-ink'    : 'subtitleInk',
                '--pd-target-label-ink': 'targetLabelInk',
                '--pd-tile-even'       : 'tileFillEven',
                '--pd-tile-odd'        : 'tileFillOdd',
                '--pd-tile-stroke'     : 'tileStroke',
                '--pd-title-ink'       : 'titleInk'
            },
            palette = {};

        for (let [cssVar, key] of Object.entries(map)) {
            if (colors[cssVar]) {
                palette[key] = colors[cssVar]
            }
        }

        if (palette.p1Color) {
            palette.sourceColor = palette.p1Color
        }

        if (palette.p2Color) {
            palette.targetColor = palette.p2Color
        }

        return Object.keys(palette).length > 0 ? palette : null
    }

    /**
     * @summary Cancels any pending throttled hover telemetry update.
     * @protected
     */
    clearHoverTimer() {
        let me = this;

        if (me.hoverTimerId) {
            clearTimeout(me.hoverTimerId);
            me.hoverTimerId = null
        }
    }

    /**
     * @summary Releases pending hover telemetry timers before destruction.
     * @param {...*} args
     */
    destroy(...args) {
        this.clearHoverTimer();
        super.destroy(...args)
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
     * @summary Records active press state so hover polling pauses during drags and forwards pointer down.
     * @param {Object} data
     * @protected
     */
    onAtlasDown(data) {
        let me = this;

        me.isPointerDown = true;
        me.clearHoverTimer();
        me.onMouseDown(data)
    }

    /**
     * @summary Forwards pointer leave and clears the live hover readout immediately.
     * @param {Object} data
     * @protected
     */
    async onAtlasLeave(data) {
        let me = this;

        me.isPointerDown = false;
        me.clearHoverTimer();
        me.onMouseLeave(data);
        await me.publishTelemetry()
    }

    /**
     * @summary Forwards pointer move and schedules a throttled hover telemetry refresh when not dragging.
     * @param {Object} data
     * @protected
     */
    onAtlasMove(data) {
        let me = this;

        me.onMouseMove(data);

        if (!me.isPointerDown && me.isCanvasReady && !me.hoverTimerId) {
            me.hoverTimerId = setTimeout(() => {
                me.hoverTimerId = null;
                !me.isDestroyed && !me.isPointerDown && me.publishTelemetry()
            }, 60)
        }
    }

    /**
     * @summary Forwards pointer release and refreshes telemetry.
     * @param {Object} data
     * @protected
     */
    async onAtlasUp(data) {
        let me = this;

        me.isPointerDown = false;
        me.onMouseUp(data);
        await me.publishTelemetry()
    }

    /**
     * @summary Re-reads theme variables after the first resize observation if the host stylesheet arrived late.
     * @param {Object} data
     */
    async onDomResize(data) {
        let me = this;

        await super.onDomResize(data);

        if (!me.isDestroyed && me.isCanvasReady && !me.themed) {
            await me.readThemeVariables()
        }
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
