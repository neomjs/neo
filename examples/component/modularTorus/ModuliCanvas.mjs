import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

/**
 * @summary App Worker host for the dual Flat Torus ↔ Moduli Space (`H^2 / SL(2, Z)`) `OffscreenCanvas` renderer.
 *
 * Bridges reactive viewport configuration (`preset_`, `playing_`, `showVoronoi_`, `showFordCircles_`,
 * `showSaddles_`, `showTessellation_`), CSS theme custom properties (`themeVariables` + `buildThemePalette`),
 * pointer/wheel/keyboard gestures, and live mathematical telemetry into the Canvas SharedWorker.
 *
 * @class Neo.examples.component.modularTorus.ModuliCanvas
 * @extends Neo.app.SharedCanvas
 */
class ModuliCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.modularTorus.ModuliCanvas'
         * @protected
         */
        className: 'Neo.examples.component.modularTorus.ModuliCanvas',
        /**
         * @member {String[]} cls=['neo-modular-torus-canvas']
         * @reactive
         */
        cls: ['neo-modular-torus-canvas'],
        /**
         * Whether Teichmüller geodesic flow is actively advancing.
         * @member {Boolean} playing_=true
         * @reactive
         */
        playing_: true,
        /**
         * Active curated preset id (`'golden'`, `'square'`, `'hexagonal'`, `'cusp'`).
         * @member {String} preset_='golden'
         * @reactive
         */
        preset_: 'golden',
        /**
         * @member {String} rendererClassName='Neo.examples.component.modularTorus.Renderer'
         */
        rendererClassName: 'Neo.examples.component.modularTorus.Renderer',
        /**
         * @member {String} rendererImportPath='examples/component/modularTorus/canvas/Renderer.mjs'
         */
        rendererImportPath: 'examples/component/modularTorus/canvas/Renderer.mjs',
        /**
         * Whether Farey Ford circles `C(p/q)` are drawn on the `H^2` plate.
         * @member {Boolean} showFordCircles_=true
         * @reactive
         */
        showFordCircles_: true,
        /**
         * Whether shortest primitive closed geodesic saddle connections are drawn on the flat torus plate.
         * @member {Boolean} showSaddles_=true
         * @reactive
         */
        showSaddles_: true,
        /**
         * Whether the `SL(2, Z)` modular tessellation `gamma(F)` is drawn on the `H^2` plate.
         * @member {Boolean} showTessellation_=true
         * @reactive
         */
        showTessellation_: true,
        /**
         * Whether the Dirichlet–Voronoi cell `D(Lambda)` and inscribed systole disk are drawn on the flat torus plate.
         * @member {Boolean} showVoronoi_=true
         * @reactive
         */
        showVoronoi_: true,
        /**
         * Active theme colors read from the host stylesheet so every Neo theme styles both plates cleanly.
         * @member {Object} themeVariables
         */
        themeVariables: {
            colors: [
                '--mt-background',
                '--mt-cusp-color',
                '--mt-domain-fill',
                '--mt-domain-stroke',
                '--mt-ford-stroke',
                '--mt-geodesic-color',
                '--mt-geodesic-glow',
                '--mt-grid-stroke',
                '--mt-plate-fill',
                '--mt-plate-stroke',
                '--mt-subtitle-ink',
                '--mt-systole-color',
                '--mt-title-ink',
                '--mt-voronoi-fill',
                '--mt-voronoi-stroke'
            ]
        },
        /**
         * @member {Object} _vdom={ariaLabel:'Interactive flat torus lattice and H2/SL(2,Z) moduli space canvas',tabIndex:0,tag:'canvas'}
         */
        _vdom: {
            'aria-label': 'Interactive flat torus lattice and H²/SL(2,Z) moduli space canvas',
            tabIndex    : 0,
            tag         : 'canvas'
        }
    }

    /**
     * Periodic telemetry refresh interval while geodesic flow is playing.
     * @member {Number|null} flowTimerId=null
     * @protected
     */
    flowTimerId = null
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
            keydown   : me.onSurfaceKeyDown,
            mousedown : me.onSurfaceDown,
            mouseleave: me.onSurfaceLeave,
            mousemove : {fn: me.onSurfaceMove, local: true},
            mouseup   : me.onSurfaceUp,
            wheel     : {fn: me.onSurfaceWheel, local: true, passive: false},
            scope     : me
        }])
    }

    /**
     * @summary Pushes initial preset, overlays, playback state, and first telemetry snapshot once the canvas connects.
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
            await me.renderer.setPlaying({playing: me.playing, windowId: me.windowId});
            await me.syncConfig();
            await me.publishTelemetry();
            me.syncFlowTimer()
        } else {
            me.clearFlowTimer()
        }
    }

    /**
     * @summary Syncs playback state with the CanvasWorker and starts/stops the periodic telemetry refresh timer.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    async afterSetPlaying(value, oldValue) {
        let me = this;

        if (me.isCanvasReady && oldValue !== undefined) {
            await me.renderer.setPlaying({playing: value, windowId: me.windowId});
            await me.publishTelemetry();
            me.syncFlowTimer()
        }
    }

    /**
     * @summary Switches the active modular torus preset in the CanvasWorker and publishes fresh telemetry.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    async afterSetPreset(value, oldValue) {
        let me = this;

        if (me.isCanvasReady && oldValue !== undefined) {
            await me.renderer.setPreset({preset: value, windowId: me.windowId});
            await me.renderer.setPlaying({playing: me.playing, windowId: me.windowId});
            await me.syncConfig();
            await me.publishTelemetry();
            me.syncFlowTimer()
        }
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowFordCircles(value, oldValue) {
        this.isCanvasReady && this.syncConfig()
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowSaddles(value, oldValue) {
        this.isCanvasReady && this.syncConfig()
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowTessellation(value, oldValue) {
        this.isCanvasReady && this.syncConfig()
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowVoronoi(value, oldValue) {
        this.isCanvasReady && this.syncConfig()
    }

    /**
     * @summary Applies a discrete `SL(2, Z)` generator (`'T'` for `tau -> tau + k`, `'S'` for `tau -> -1/tau`)
     * on the CanvasWorker and publishes updated telemetry.
     * @param {String} op    `'T'` or `'S'`.
     * @param {Number} [k=1] Integer shift count for `'T'`.
     * @returns {Promise<void>}
     */
    async applyModularAction(op, k=1) {
        let me = this;

        if (me.isCanvasReady) {
            await me.renderer.applyModularAction({k, op, windowId: me.windowId});
            await me.publishTelemetry()
        }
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
     * @summary Maps resolved `--mt-*` theme CSS variables into the renderer's palette override shape.
     * @param {{colors: Object<String,String>}} resolved
     * @returns {Object|null}
     * @protected
     */
    buildThemePalette({colors}) {
        if (!colors || !colors['--mt-background'] || !colors['--mt-plate-fill']) {
            return null
        }

        let map = {
                '--mt-background'    : 'background',
                '--mt-cusp-color'    : 'cuspColor',
                '--mt-domain-fill'   : 'domainFill',
                '--mt-domain-stroke' : 'domainStroke',
                '--mt-ford-stroke'   : 'fordStroke',
                '--mt-geodesic-color': 'geodesicColor',
                '--mt-geodesic-glow' : 'geodesicGlow',
                '--mt-grid-stroke'   : 'gridStroke',
                '--mt-plate-fill'    : 'plateFill',
                '--mt-plate-stroke'  : 'plateStroke',
                '--mt-subtitle-ink'  : 'subtitleInk',
                '--mt-systole-color' : 'systoleColor',
                '--mt-title-ink'     : 'titleInk',
                '--mt-voronoi-fill'  : 'voronoiFill',
                '--mt-voronoi-stroke': 'voronoiStroke'
            },
            palette = {};

        for (let [cssVar, key] of Object.entries(map)) {
            if (colors[cssVar]) {
                palette[key] = colors[cssVar]
            }
        }

        return Object.keys(palette).length > 0 ? palette : null
    }

    /**
     * @summary Clears the periodic telemetry timer used during active flow playback.
     * @protected
     */
    clearFlowTimer() {
        let me = this;

        if (me.flowTimerId) {
            clearInterval(me.flowTimerId);
            me.flowTimerId = null
        }
    }

    /**
     * @summary Cancels any pending throttled drag/hover telemetry refresh timer.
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
        this.clearFlowTimer();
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
     * @summary Forwards keyboard nudges (aim angle, time step, or modulus shift) to the CanvasWorker.
     * @param {Object} delta `{dAlpha?, dIm?, dRe?, dt?}`.
     * @returns {Promise<void>}
     */
    async nudgeState(delta) {
        let me = this;

        if (me.isCanvasReady) {
            await me.renderer.nudgeState({...delta, windowId: me.windowId});
            await me.publishTelemetry()
        }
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
     * @summary Handles keyboard controls when the canvas holds focus (`Space`, `T`/`S`, arrows, `1`–`4`, `R`).
     * @param {Object} data
     * @protected
     */
    async onSurfaceKeyDown(data) {
        let me   = this,
            key  = data.key,
            step = (5 * Math.PI) / 180;

        if (key === ' ' || key === 'Spacebar') {
            me.fire('keyaction', {action: 'toggleFlow', component: me})
        } else if (key === 't' || key === 'T') {
            await me.applyModularAction('T', data.shiftKey ? -1 : 1)
        } else if (key === 's' || key === 'S') {
            await me.applyModularAction('S')
        } else if (key === 'r' || key === 'R') {
            me.fire('keyaction', {action: 'reset', component: me})
        } else if (key === 'ArrowLeft') {
            await me.nudgeState(data.shiftKey ? {dRe: -0.05} : {dAlpha: step})
        } else if (key === 'ArrowRight') {
            await me.nudgeState(data.shiftKey ? {dRe: 0.05} : {dAlpha: -step})
        } else if (key === 'ArrowUp') {
            await me.nudgeState(data.shiftKey ? {dIm: 0.06} : {dt: 0.08})
        } else if (key === 'ArrowDown') {
            await me.nudgeState(data.shiftKey ? {dIm: -0.06} : {dt: -0.08})
        } else if (key === '1' || key === '2' || key === '3' || key === '4') {
            me.fire('keyaction', {action: 'presetIndex', component: me, index: Number(key) - 1})
        }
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
     * @summary Forwards pointer move and throttles live telemetry refreshes during drags or hovers.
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
     * @summary Forwards wheel angle rotation or cusp ceiling zoom and refreshes telemetry.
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
     * @summary Resets the active preset to its canonical modulus, aim angle, and clean trail.
     * @returns {Promise<Object|null>}
     */
    async resetPreset() {
        let me = this;

        if (!me.isCanvasReady) {
            return null
        }

        await me.renderer.resetPreset({windowId: me.windowId});
        return me.publishTelemetry()
    }

    /**
     * @summary Pushes overlay visibility flags to the CanvasWorker in one remote call.
     * @returns {Promise<void>}
     * @protected
     */
    syncConfig() {
        let me = this;

        return me.renderer.setOptions({
            fordCircles : me.showFordCircles,
            saddles     : me.showSaddles,
            tessellation: me.showTessellation,
            voronoi     : me.showVoronoi,
            windowId    : me.windowId
        })
    }

    /**
     * @summary Ensures the periodic live-flow telemetry timer runs iff the canvas is connected and playing.
     * @protected
     */
    syncFlowTimer() {
        let me = this;

        if (me.isCanvasReady && me.playing && !me.isDestroyed) {
            if (!me.flowTimerId) {
                me.flowTimerId = setInterval(() => {
                    !me.isDestroyed && me.publishTelemetry()
                }, 60)
            }
        } else {
            me.clearFlowTimer()
        }
    }
}

export default Neo.setupClass(ModuliCanvas);
