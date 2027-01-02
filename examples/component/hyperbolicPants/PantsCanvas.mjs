import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

const PALETTE_MAP = {
    '--hp-altitude-stroke': 'altitudeStroke', '--hp-background'     : 'background',
    '--hp-cuff-1'         : 'cuff1',          '--hp-cuff-1-fill'    : 'cuff1Fill',
    '--hp-cuff-2'         : 'cuff2',          '--hp-cuff-2-fill'    : 'cuff2Fill',
    '--hp-cuff-3'         : 'cuff3',          '--hp-cuff-3-fill'    : 'cuff3Fill',
    '--hp-disk-fill'      : 'diskFill',       '--hp-disk-stroke'    : 'diskStroke',
    '--hp-plate-fill'     : 'plateFill',      '--hp-plate-stroke'   : 'plateStroke',
    '--hp-seam-stroke'    : 'seamStroke',     '--hp-self-color'     : 'selfColor',
    '--hp-self-fill'      : 'selfFill',       '--hp-subtitle-ink'   : 'subtitleInk',
    '--hp-tile-back-fill' : 'tileBackFill',   '--hp-tile-front-fill': 'tileFrontFill',
    '--hp-title-ink'      : 'titleInk'
};

/**
 * @summary App Worker host for the Hyperbolic Pair of Pants (`P(l_1, l_2, l_3)`) `OffscreenCanvas` renderer.
 *
 * Bridges reactive cuff lengths (`l1_`, `l2_`, `l3_`), preset selection (`preset_`), overlay toggles
 * (`showAltitudes_`, `showCollars_`, `showTiling_`), sweep playback (`sweeping_`), resolved `--hp-*` CSS
 * theme variables, pointer/wheel/keyboard gestures, and live telemetry into the Canvas SharedWorker.
 *
 * @class Neo.examples.component.hyperbolicPants.PantsCanvas
 * @extends Neo.app.SharedCanvas
 */
class PantsCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.hyperbolicPants.PantsCanvas'
         * @protected
         */
        className: 'Neo.examples.component.hyperbolicPants.PantsCanvas',
        /**
         * @member {String[]} cls=['neo-hyperbolic-pants-canvas']
         * @reactive
         */
        cls: ['neo-hyperbolic-pants-canvas'],
        /**
         * @member {Number} l1_=2.0
         * @reactive
         */
        l1_: 2.0,
        /**
         * @member {Number} l2_=2.0
         * @reactive
         */
        l2_: 2.0,
        /**
         * @member {Number} l3_=2.0
         * @reactive
         */
        l3_: 2.0,
        /**
         * @member {String} preset_='regular'
         * @reactive
         */
        preset_: 'regular',
        /** @member {String} rendererClassName='Neo.examples.component.hyperbolicPants.canvas.Renderer' */
        rendererClassName: 'Neo.examples.component.hyperbolicPants.canvas.Renderer',
        /** @member {String} rendererImportPath='examples/component/hyperbolicPants/canvas/Renderer.mjs' */
        rendererImportPath: 'examples/component/hyperbolicPants/canvas/Renderer.mjs',
        /**
         * @member {Boolean} showAltitudes_=true
         * @reactive
         */
        showAltitudes_: true,
        /**
         * @member {Boolean} showCollars_=true
         * @reactive
         */
        showCollars_: true,
        /**
         * @member {Boolean} showTiling_=true
         * @reactive
         */
        showTiling_: true,
        /**
         * @member {Boolean} sweeping_=false
         * @reactive
         */
        sweeping_: false,
        /** @member {Object} themeVariables */
        themeVariables: {colors: Object.keys(PALETTE_MAP)},
        /** @member {Object} _vdom */
        _vdom: {'aria-label': 'Interactive hyperbolic pair of pants universal cover, quotient hexagon, and Mirzakhani partition canvas', tabIndex: 0, tag: 'canvas'}
    }

    /** @member {Number|null} hoverTimerId=null */
    hoverTimerId = null
    /** @member {Boolean} isPointerDown=false */
    isPointerDown = false
    /** @member {Number|null} sweepTimerId=null */
    sweepTimerId = null
    /** @member {Boolean} themed=false */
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
     * @summary Pushes initial preset, cuffs, overlays, sweep state, and first telemetry snapshot on connect.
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
            await me.syncCuffs();
            await me.renderer.setSweeping({sweeping: me.sweeping, windowId: me.windowId});
            await me.syncOptions();
            await me.publishTelemetry();
            me.syncSweepTimer()
        } else {
            me.clearTimer('sweepTimerId')
        }
    }

    /**
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetL1(value, oldValue) { oldValue !== undefined && this.isCanvasReady && this.syncCuffs() }

    /**
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetL2(value, oldValue) { oldValue !== undefined && this.isCanvasReady && this.syncCuffs() }

    /**
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetL3(value, oldValue) { oldValue !== undefined && this.isCanvasReady && this.syncCuffs() }

    /**
     * @summary Switches the active preset in the CanvasWorker and publishes fresh telemetry.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    async afterSetPreset(value, oldValue) {
        let me = this;

        if (me.isCanvasReady && oldValue !== undefined) {
            await me.renderer.setPreset({preset: value, windowId: me.windowId});
            await me.renderer.setSweeping({sweeping: me.sweeping, windowId: me.windowId});
            await me.syncOptions();
            await me.publishTelemetry();
            me.syncSweepTimer()
        }
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowAltitudes(value, oldValue) { this.isCanvasReady && this.syncOptions() }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowCollars(value, oldValue) { this.isCanvasReady && this.syncOptions() }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowTiling(value, oldValue) { this.isCanvasReady && this.syncOptions() }

    /**
     * @summary Syncs continuous `x`-sweep state with the CanvasWorker and updates the telemetry refresh timer.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    async afterSetSweeping(value, oldValue) {
        let me = this;

        if (me.isCanvasReady && oldValue !== undefined) {
            await me.renderer.setSweeping({sweeping: value, windowId: me.windowId});
            await me.publishTelemetry();
            me.syncSweepTimer()
        }
    }

    /**
     * @summary Tracks theme-variable resolution so late stylesheet attachment retries once on first resize.
     * @param {{colors: Object<String,String>, values: Object<String,String>}} resolved
     * @protected
     */
    applyThemeVariables(resolved) {
        let me = this;

        me.buildThemePalette(resolved) && (me.themed = true);
        super.applyThemeVariables(resolved)
    }

    /**
     * @summary Maps resolved `--hp-*` CSS custom properties into the renderer's palette override shape.
     * @param {{colors: Object<String,String>}} resolved
     * @returns {Object|null}
     * @protected
     */
    buildThemePalette({colors}) {
        if (!colors?.['--hp-background'] || !colors['--hp-plate-fill']) return null;

        let palette = {};

        for (let [cssVar, key] of Object.entries(PALETTE_MAP)) {
            colors[cssVar] && (palette[key] = colors[cssVar])
        }

        return Object.keys(palette).length > 0 ? palette : null
    }

    /**
     * @summary Clears a tracked timer (`hoverTimerId` or `sweepTimerId`) if active.
     * @param {String} key
     * @protected
     */
    clearTimer(key) {
        let me = this;

        if (me[key]) {
            (key === 'sweepTimerId' ? clearInterval : clearTimeout)(me[key]);
            me[key] = null
        }
    }

    /**
     * @summary Releases pending telemetry timers before destruction.
     * @param {...*} args
     */
    destroy(...args) { this.clearTimer('sweepTimerId'); this.clearTimer('hoverTimerId'); super.destroy(...args) }

    /**
     * @summary Ends an active pointer press/hover sequence, forwarding the event and refreshing telemetry.
     * @param {String} methodName Base `SharedCanvas` handler (`'onMouseLeave'` or `'onMouseUp'`).
     * @param {Object} data
     * @returns {Promise<void>}
     * @protected
     */
    async endPointer(methodName, data) {
        let me = this;

        me.isPointerDown = false;
        me.clearTimer('hoverTimerId');
        me[methodName](data);
        await me.publishTelemetry()
    }

    /**
     * @summary Reads the renderer's current mathematical telemetry snapshot.
     * @returns {Promise<Object|null>}
     */
    async getTelemetry() {
        let me = this;
        return me.isCanvasReady ? me.renderer.getTelemetry({windowId: me.windowId}) : null
    }

    /**
     * @summary Forwards keyboard nudges (`dx`, `dTheta`, `resetTheta`) to the CanvasWorker.
     * @param {Object} delta
     * @returns {Promise<void>}
     */
    async nudgeState(delta) {
        let me = this;
        me.isCanvasReady && (await me.renderer.nudgeState({...delta, windowId: me.windowId}), await me.publishTelemetry())
    }

    /**
     * @summary Re-reads theme variables after first resize if the host stylesheet arrived late.
     * @param {Object} data
     */
    async onDomResize(data) {
        let me = this;
        await super.onDomResize(data);
        !me.isDestroyed && me.isCanvasReady && !me.themed && await me.readThemeVariables()
    }

    /**
     * @summary Forwards click input and publishes fresh telemetry.
     * @param {Object} data
     * @protected
     */
    async onSurfaceClick(data) { this.onClick(data); await this.publishTelemetry() }

    /**
     * @summary Marks pointer-down state, forwards press input, and notifies the controller.
     * @param {Object} data
     * @protected
     */
    onSurfaceDown(data) {
        let me = this;

        me.isPointerDown = true;
        me.onMouseDown(data);
        me.fire('pointerinteract', {component: me})
    }

    /**
     * @summary Handles keyboard controls when focused (`Space`, arrows, `0`, `1`–`4`, `R`).
     * @param {Object} data
     * @protected
     */
    async onSurfaceKeyDown(data) {
        let me     = this, key = data.key,
            keyMap = {' ': {action: 'toggleSweep'}, Spacebar: {action: 'toggleSweep'}, r: {action: 'reset'}, R: {action: 'reset'}};

        if (keyMap[key]) {
            me.fire('keyaction', {...keyMap[key], component: me})
        } else if (key === '0') {
            await me.nudgeState({resetTheta: true})
        } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
            let sign = key === 'ArrowLeft' ? -1 : 1;
            await me.nudgeState(data.shiftKey ? {dTheta: sign * 0.06} : {dx: sign * me.l1 * 0.02})
        } else if (key >= '1' && key <= '4') {
            me.fire('keyaction', {action: 'presetIndex', component: me, index: Number(key) - 1})
        }
    }

    /**
     * @summary Clears active drag/hover state on pointer leave and refreshes telemetry.
     * @param {Object} data
     * @protected
     */
    async onSurfaceLeave(data) { await this.endPointer('onMouseLeave', data) }

    /**
     * @summary Forwards pointer move and throttles live telemetry refreshes during drags or hovers.
     * @param {Object} data
     * @protected
     */
    onSurfaceMove(data) {
        let me = this;

        me.onMouseMove(data);
        if (me.isCanvasReady && !me.hoverTimerId) {
            me.hoverTimerId = setTimeout(() => { me.hoverTimerId = null; !me.isDestroyed && me.publishTelemetry() }, 60)
        }
    }

    /**
     * @summary Forwards pointer release and refreshes telemetry immediately.
     * @param {Object} data
     * @protected
     */
    async onSurfaceUp(data) { await this.endPointer('onMouseUp', data) }

    /**
     * @summary Forwards wheel angle rotation or bar shift and refreshes telemetry.
     * @param {Object} data
     * @protected
     */
    async onSurfaceWheel(data) { this.onWheel(data); await this.publishTelemetry() }

    /**
     * @summary Fetches live telemetry from the CanvasWorker and emits a `telemetry` event.
     * @returns {Promise<Object|null>}
     * @protected
     */
    async publishTelemetry() {
        let me = this, data = await me.getTelemetry();
        !me.isDestroyed && data && me.fire('telemetry', {component: me, telemetry: data});
        return data
    }

    /**
     * @summary Resets the active preset to its canonical geometry and ray parameters.
     * @returns {Promise<Object|null>}
     */
    async resetPreset() {
        let me = this;
        if (!me.isCanvasReady) return null;
        await me.renderer.resetPreset({windowId: me.windowId});
        return me.publishTelemetry()
    }

    /**
     * @summary Pushes active cuff lengths `(l1, l2, l3)` to the CanvasWorker and publishes fresh telemetry.
     * @returns {Promise<void>}
     * @protected
     */
    async syncCuffs() {
        let me = this;
        me.isCanvasReady && (await me.renderer.setCuffLengths({l1: me.l1, l2: me.l2, l3: me.l3, windowId: me.windowId}), await me.publishTelemetry())
    }

    /**
     * @summary Pushes overlay visibility flags to the CanvasWorker in one remote call.
     * @returns {Promise<void>}
     * @protected
     */
    syncOptions() {
        let me = this;
        return me.renderer.setOptions({altitudes: me.showAltitudes, collars: me.showCollars, tiling: me.showTiling, windowId: me.windowId})
    }

    /**
     * @summary Ensures the periodic sweep telemetry timer runs iff connected and actively sweeping.
     * @protected
     */
    syncSweepTimer() {
        let me = this;
        if (me.isCanvasReady && me.sweeping && !me.isDestroyed) {
            !me.sweepTimerId && (me.sweepTimerId = setInterval(() => { !me.isDestroyed && me.publishTelemetry() }, 60))
        } else {
            me.clearTimer('sweepTimerId')
        }
    }
}

export default Neo.setupClass(PantsCanvas);
