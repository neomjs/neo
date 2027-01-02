import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

/**
 * @summary App Worker host for the dual Polygonal Billiards ↔ Flat Translation Surface `OffscreenCanvas` renderer.
 *
 * Bridges reactive viewport configuration (`preset_`, `bounces_`, `showHeatmap_`, `showPortals_`,
 * `showUnfoldingGrid_`), CSS theme custom properties (`themeVariables` + `buildThemePalette`), and pointer/wheel
 * gestures into the Canvas SharedWorker while emitting live mathematical telemetry snapshots.
 *
 * @class Neo.examples.component.billiardSurface.SurfaceCanvas
 * @extends Neo.app.SharedCanvas
 */
class SurfaceCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.billiardSurface.SurfaceCanvas'
         * @protected
         */
        className: 'Neo.examples.component.billiardSurface.SurfaceCanvas',
        /**
         * Maximum ray reflection count (`24`–`220`).
         * @member {Number} bounces_=110
         * @reactive
         */
        bounces_: 110,
        /**
         * @member {String[]} cls=['neo-billiard-surface-canvas']
         * @reactive
         */
        cls: ['neo-billiard-surface-canvas'],
        /**
         * Active rational billiard / flat translation surface preset id.
         * @member {String} preset_='golden-l'
         * @reactive
         */
        preset_: 'golden-l',
        /**
         * @member {String} rendererClassName='Neo.examples.component.billiardSurface.Renderer'
         */
        rendererClassName: 'Neo.examples.component.billiardSurface.Renderer',
        /**
         * @member {String} rendererImportPath='examples/component/billiardSurface/canvas/Renderer.mjs'
         */
        rendererImportPath: 'examples/component/billiardSurface/canvas/Renderer.mjs',
        /**
         * Whether the empirical equidistribution cell-density heatmap is shown on the billiard table.
         * @member {Boolean} showHeatmap_=true
         * @reactive
         */
        showHeatmap_: true,
        /**
         * Whether color-coded glued opposite edge portals are highlighted on the unfolded translation surface.
         * @member {Boolean} showPortals_=true
         * @reactive
         */
        showPortals_: true,
        /**
         * Whether internal reflection-sheet fold seams are drawn across the unfolded surface.
         * @member {Boolean} showUnfoldingGrid_=true
         * @reactive
         */
        showUnfoldingGrid_: true,
        /**
         * Active theme colors read from the host stylesheet so every Neo theme styles both plates cleanly.
         * @member {Object} themeVariables
         */
        themeVariables: {
            colors: [
                '--bs-background',
                '--bs-badge-ink',
                '--bs-cone-color',
                '--bs-origin-color',
                '--bs-plate-fill',
                '--bs-plate-stroke',
                '--bs-portal-0',
                '--bs-portal-1',
                '--bs-portal-2',
                '--bs-portal-3',
                '--bs-ray-color',
                '--bs-ray-glow',
                '--bs-seam-stroke',
                '--bs-subtitle-ink',
                '--bs-title-ink'
            ]
        }
    }

    /**
     * Pending throttle timer for live drag/hover telemetry reads.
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
     * True once host stylesheet custom properties have resolved onto the active renderer graph.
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
            click     : me.onSurfaceClick,
            mousedown : me.onSurfaceDown,
            mouseleave: me.onSurfaceLeave,
            mousemove : {fn: me.onSurfaceMove, local: true},
            mouseup   : me.onSurfaceUp,
            wheel     : {fn: me.onSurfaceWheel, local: true, passive: false},
            scope     : me
        }])
    }

    /**
     * @summary Updates the reflection depth in the CanvasWorker and refreshes telemetry.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    async afterSetBounces(value, oldValue) {
        let me = this;

        if (me.isCanvasReady && oldValue !== undefined) {
            await me.syncConfig();
            await me.publishTelemetry()
        }
    }

    /**
     * @summary Pushes initial preset, overlays, and first telemetry snapshot once the offscreen canvas connects.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    async afterSetIsCanvasReady(value, oldValue) {
        let me = this;

        me.themed = false;
        super.afterSetIsCanvasReady(value, oldValue);

        if (value) {
            await me.renderer.setPreset({preset: me.preset, windowId: me.windowId});
            await me.syncConfig();
            await me.publishTelemetry()
        }
    }

    /**
     * @summary Switches the active billiard / translation surface preset in the CanvasWorker.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    async afterSetPreset(value, oldValue) {
        let me = this;

        if (me.isCanvasReady && oldValue !== undefined) {
            await me.renderer.setPreset({preset: value, windowId: me.windowId});
            await me.syncConfig();
            await me.publishTelemetry()
        }
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowHeatmap(value, oldValue) {
        this.isCanvasReady && this.syncConfig()
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowPortals(value, oldValue) {
        this.isCanvasReady && this.syncConfig()
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowUnfoldingGrid(value, oldValue) {
        this.isCanvasReady && this.syncConfig()
    }

    /**
     * @summary Tracks theme-variable resolution so late stylesheet attachment retries once on first resize.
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
     * @summary Maps resolved `--bs-*` theme CSS variables into the renderer's palette override shape.
     * @param {{colors: Object<String,String>}} resolved
     * @returns {Object|null}
     * @protected
     */
    buildThemePalette({colors}) {
        if (!colors || !colors['--bs-background'] || !colors['--bs-plate-fill']) {
            return null
        }

        let map = {
                '--bs-background'  : 'background',
                '--bs-badge-ink'   : 'badgeInk',
                '--bs-cone-color'  : 'coneColor',
                '--bs-origin-color': 'originColor',
                '--bs-plate-fill'  : 'plateFill',
                '--bs-plate-stroke': 'plateStroke',
                '--bs-ray-color'   : 'rayColor',
                '--bs-ray-glow'    : 'rayGlow',
                '--bs-seam-stroke' : 'seamStroke',
                '--bs-subtitle-ink': 'subtitleInk',
                '--bs-title-ink'   : 'titleInk'
            },
            palette = {};

        for (let [cssVar, key] of Object.entries(map)) {
            if (colors[cssVar]) {
                palette[key] = colors[cssVar]
            }
        }

        let portals = [
            colors['--bs-portal-0'],
            colors['--bs-portal-1'],
            colors['--bs-portal-2'],
            colors['--bs-portal-3']
        ].filter(Boolean);

        if (portals.length === 4) {
            palette.portals = portals
        }

        return Object.keys(palette).length > 0 ? palette : null
    }

    /**
     * @summary Cancels any pending throttled telemetry refresh timer.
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
     * @summary Releases pending telemetry timers before destruction.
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
     * @summary Forwards click input and publishes fresh telemetry.
     * @param {Object} data
     * @protected
     */
    async onSurfaceClick(data) {
        let me = this;

        me.onClick(data);
        await me.publishTelemetry()
    }

    /**
     * @summary Marks pointer-down state and forwards press input to the CanvasWorker.
     * @param {Object} data
     * @protected
     */
    onSurfaceDown(data) {
        let me = this;

        me.isPointerDown = true;
        me.onMouseDown(data)
    }

    /**
     * @summary Clears active drag/hover state on pointer leave and publishes telemetry.
     * @param {Object} data
     * @protected
     */
    async onSurfaceLeave(data) {
        let me = this;

        me.isPointerDown = false;
        me.clearHoverTimer();
        me.onMouseLeave(data);
        await me.publishTelemetry()
    }

    /**
     * @summary Forwards pointer move and throttles live telemetry refreshes during drags or plate hovers.
     * @param {Object} data
     * @protected
     */
    onSurfaceMove(data) {
        let me = this;

        me.onMouseMove(data);

        if (me.isCanvasReady && !me.hoverTimerId) {
            me.hoverTimerId = setTimeout(() => {
                me.hoverTimerId = null;
                !me.isDestroyed && me.publishTelemetry()
            }, 60)
        }
    }

    /**
     * @summary Forwards pointer release and refreshes telemetry immediately.
     * @param {Object} data
     * @protected
     */
    async onSurfaceUp(data) {
        let me = this;

        me.isPointerDown = false;
        me.clearHoverTimer();
        me.onMouseUp(data);
        await me.publishTelemetry()
    }

    /**
     * @summary Forwards wheel angle rotation and refreshes telemetry.
     * @param {Object} data
     * @protected
     */
    async onSurfaceWheel(data) {
        let me = this;

        me.onWheel(data);
        await me.publishTelemetry()
    }

    /**
     * @summary Fetches live telemetry from the CanvasWorker and emits a `telemetry` event.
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
     * @summary Smoothly eases the `SL(2, R)` Teichmüller flow back to the identity matrix `(stretch=0, shear=0)`.
     * @returns {Promise<void>}
     */
    async resetFlow() {
        let me = this;

        if (me.isCanvasReady) {
            let completed = await me.renderer.resetFlow({windowId: me.windowId});

            if (completed !== false && !me.isDestroyed) {
                await me.publishTelemetry()
            }
        }
    }

    /**
     * @summary Snaps launch angle to the preset's exact `'periodic'` (Veech cylinder) or `'ergodic'` slope.
     * @param {String} kind `'periodic'` or `'ergodic'`.
     * @returns {Promise<void>}
     */
    async snapSlope(kind) {
        let me = this;

        if (me.isCanvasReady) {
            await me.renderer.snapSlope({kind, windowId: me.windowId});
            await me.publishTelemetry()
        }
    }

    /**
     * @summary Pushes overlay flags and reflection depth to the CanvasWorker in one remote call.
     * @returns {Promise<void>}
     * @protected
     */
    syncConfig() {
        let me = this;

        return me.renderer.setOptions({
            bounces      : me.bounces,
            heatmap      : me.showHeatmap,
            portals      : me.showPortals,
            unfoldingGrid: me.showUnfoldingGrid,
            windowId     : me.windowId
        })
    }
}

export default Neo.setupClass(SurfaceCanvas);
