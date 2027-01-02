import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

const PALETTE_MAP = {
    '--kp-axis-stroke'    : 'axisStroke',     '--kp-background'     : 'background',
    '--kp-boundary-fill'  : 'boundaryFill',   '--kp-boundary-stroke': 'boundaryStroke',
    '--kp-callout-bg'     : 'calloutBg',      '--kp-callout-border' : 'calloutBorder',
    '--kp-fuchsian-stroke': 'fuchsianStroke', '--kp-grid-stroke'    : 'gridStroke',
    '--kp-hover-stroke'   : 'hoverStroke',    '--kp-iso-stroke'     : 'isoStroke',
    '--kp-limit-glow'     : 'limitGlow',      '--kp-limit-stroke'   : 'limitStroke',
    '--kp-pearl-fill-a'   : 'pearlFillA',     '--kp-pearl-fill-b'   : 'pearlFillB',
    '--kp-pearl-fill-c'   : 'pearlFillC',     '--kp-pearl-spec'     : 'pearlSpec',
    '--kp-pearl-stroke'   : 'pearlStroke',    '--kp-plate-fill'     : 'plateFill',
    '--kp-plate-stroke'   : 'plateStroke',    '--kp-sphere-fill'    : 'sphereFill',
    '--kp-subtitle-ink'   : 'subtitleInk',    '--kp-title-ink'      : 'titleInk'
};

/**
 * @summary App Worker host for the Indra's Pearls (`SL(2, C)`) `OffscreenCanvas` renderer.
 *
 * Bridges reactive slice parameters (`mode_`, `paramRe_`, `paramIm_`), preset selection (`preset_`),
 * overlay toggles (`showPearls_`, `showIsometric_`), orbit playback (`playing_`), resolved `--kp-*` CSS
 * theme variables, pointer/wheel/keyboard gestures, and live telemetry into the Canvas SharedWorker.
 *
 * @class Neo.examples.component.kleinianPearls.KleinianCanvas
 * @extends Neo.app.SharedCanvas
 */
class KleinianCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.kleinianPearls.KleinianCanvas'
         * @protected
         */
        className: 'Neo.examples.component.kleinianPearls.KleinianCanvas',
        /**
         * @member {String[]} cls=['neo-kleinian-pearls-canvas']
         * @reactive
         */
        cls: ['neo-kleinian-pearls-canvas'],
        /**
         * @member {String} mode_='grandma'
         * @reactive
         */
        mode_: 'grandma',
        /**
         * @member {Number} paramIm_=0.45
         * @reactive
         */
        paramIm_: 0.45,
        /**
         * @member {Number} paramRe_=2.35
         * @reactive
         */
        paramRe_: 2.35,
        /**
         * @member {Boolean} playing_=false
         * @reactive
         */
        playing_: false,
        /**
         * @member {String} preset_='quasiFuchsian'
         * @reactive
         */
        preset_: 'quasiFuchsian',
        /** @member {String} rendererClassName='Neo.examples.component.kleinianPearls.canvas.Renderer' */
        rendererClassName: 'Neo.examples.component.kleinianPearls.canvas.Renderer',
        /** @member {String} rendererImportPath='examples/component/kleinianPearls/canvas/Renderer.mjs' */
        rendererImportPath: 'examples/component/kleinianPearls/canvas/Renderer.mjs',
        /**
         * @member {Boolean} showIsometric_=false
         * @reactive
         */
        showIsometric_: false,
        /**
         * @member {Boolean} showLimit_=true
         * @reactive
         */
        showLimit_: true,
        /**
         * @member {Boolean} showPearls_=true
         * @reactive
         */
        showPearls_: true,
        /** @member {Object} themeVariables */
        themeVariables: {colors: Object.keys(PALETTE_MAP)},
        /** @member {Object} _vdom */
        _vdom: {'aria-label': 'Interactive Kleinian group parameter slice and Riemann sphere limit set canvas', tabIndex: 0, tag: 'canvas'}
    }

    /** @member {Number|null} hoverTimerId=null */
    hoverTimerId = null
    /** @member {Object|null} lastWorkerState=null */
    lastWorkerState = null
    /** @member {Number|null} playTimerId=null */
    playTimerId = null
    /** @member {Boolean} syncParamQueued=false */
    syncParamQueued = false
    /** @member {Boolean} themed=false */
    themed = false

    /**
     * @summary Attaches pointer, wheel, double-click, and keyboard DOM listeners to the canvas element.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([{
            click     : me.onSurfaceClick,
            dblclick  : me.onSurfaceDblClick,
            keydown   : me.onSurfaceKeyDown,
            mousedown : me.onSurfaceDown,
            mouseleave: me.onSurfaceLeave,
            mousemove : {fn: me.onSurfaceMove, local: true},
            mouseup   : me.onSurfaceUp,
            scope     : me,
            wheel     : {fn: me.onSurfaceWheel, local: true, passive: false}
        }])
    }

    /**
     * @summary Pushes initial preset, parameters, overlays, playback state, and first telemetry on connect.
     * @param {Boolean} value    Next readiness state.
     * @param {Boolean} oldValue Previous readiness state.
     * @protected
     */
    async afterSetIsCanvasReady(value, oldValue) {
        let me = this;

        me.themed = false;
        super.afterSetIsCanvasReady(value, oldValue);

        if (value) {
            await me.renderer.setPreset({preset: me.preset, windowId: me.windowId});
            await me.syncParam();
            await me.renderer.setPlaying({playing: me.playing, windowId: me.windowId});
            await me.syncOptions();
            await me.publishTelemetry();
            me.syncPlayTimer()
        } else {
            me.clearTimer('playTimerId')
        }
    }

    /**
     * @summary Schedules a coalesced parameter sync when `mode` changes.
     * @param {String} value    Next mode.
     * @param {String} oldValue Previous mode.
     * @protected
     */
    afterSetMode(value, oldValue) { oldValue !== undefined && this.isCanvasReady && this.scheduleParamSync() }

    /**
     * @summary Schedules a coalesced parameter sync when `paramIm` changes.
     * @param {Number} value    Next imaginary parameter.
     * @param {Number} oldValue Previous imaginary parameter.
     * @protected
     */
    afterSetParamIm(value, oldValue) { oldValue !== undefined && this.isCanvasReady && this.scheduleParamSync() }

    /**
     * @summary Schedules a coalesced parameter sync when `paramRe` changes.
     * @param {Number} value    Next real parameter.
     * @param {Number} oldValue Previous real parameter.
     * @protected
     */
    afterSetParamRe(value, oldValue) { oldValue !== undefined && this.isCanvasReady && this.scheduleParamSync() }

    /**
     * @summary Syncs orbit playback state with the CanvasWorker and toggles the periodic telemetry timer.
     * @param {Boolean} value    Next playing flag.
     * @param {Boolean} oldValue Previous playing flag.
     * @protected
     */
    async afterSetPlaying(value, oldValue) {
        let me = this;

        if (me.isCanvasReady && oldValue !== undefined) {
            if (me.lastWorkerState?.playing !== value) {
                await me.renderer.setPlaying({playing: value, windowId: me.windowId});
                await me.publishTelemetry()
            }

            me.syncPlayTimer()
        }
    }

    /**
     * @summary Switches the active preset in the CanvasWorker and publishes fresh telemetry.
     * @param {String} value    Next preset id.
     * @param {String} oldValue Previous preset id.
     * @protected
     */
    async afterSetPreset(value, oldValue) {
        let me = this;

        if (me.isCanvasReady && oldValue !== undefined) {
            me.syncParamQueued = false;

            if (me.lastWorkerState?.preset !== value) {
                await me.renderer.setPreset({preset: value, windowId: me.windowId});
                await me.renderer.setPlaying({playing: me.playing, windowId: me.windowId});
                await me.syncOptions();
                await me.publishTelemetry()
            }

            me.syncPlayTimer()
        }
    }

    /**
     * @summary Syncs isometric-circle overlay visibility with the CanvasWorker.
     * @param {Boolean} value    Next isometric visibility.
     * @param {Boolean} oldValue Previous isometric visibility.
     * @protected
     */
    afterSetShowIsometric(value, oldValue) { this.isCanvasReady && this.syncOptions() }

    /**
     * @summary Syncs limit-curve overlay visibility with the CanvasWorker.
     * @param {Boolean} value    Next limit-curve visibility.
     * @param {Boolean} oldValue Previous limit-curve visibility.
     * @protected
     */
    afterSetShowLimit(value, oldValue) { this.isCanvasReady && this.syncOptions() }

    /**
     * @summary Syncs nested-pearls overlay visibility with the CanvasWorker.
     * @param {Boolean} value    Next pearls visibility.
     * @param {Boolean} oldValue Previous pearls visibility.
     * @protected
     */
    afterSetShowPearls(value, oldValue) { this.isCanvasReady && this.syncOptions() }

    /**
     * @summary Tracks theme-variable resolution so late stylesheet attachment retries once on first resize.
     * @param {{colors: Object<String,String>, values: Object<String,String>}} resolved Resolved CSS variables.
     * @protected
     */
    applyThemeVariables(resolved) {
        let me = this;

        me.buildThemePalette(resolved) && (me.themed = true);
        super.applyThemeVariables(resolved)
    }

    /**
     * @summary Maps resolved `--kp-*` CSS custom properties into the renderer's palette override object.
     * @param {{colors: Object<String,String>}} resolved Resolved CSS colors map.
     * @returns {Object|null}
     * @protected
     */
    buildThemePalette({colors}) {
        if (!colors?.['--kp-background'] || !colors['--kp-plate-fill']) return null;

        let palette = {};

        for (let [cssVar, key] of Object.entries(PALETTE_MAP)) {
            colors[cssVar] && (palette[key] = colors[cssVar])
        }

        return Object.keys(palette).length > 0 ? palette : null
    }

    /**
     * @summary Clears a tracked timer (`hoverTimerId` or `playTimerId`) if active.
     * @param {String} key Timer field name.
     * @protected
     */
    clearTimer(key) {
        let me = this;

        if (me[key]) {
            (key === 'playTimerId' ? clearInterval : clearTimeout)(me[key]);
            me[key] = null
        }
    }

    /**
     * @summary Releases pending telemetry timers before destruction.
     * @param {...*} args Forwarded destroy arguments.
     */
    destroy(...args) { this.clearTimer('playTimerId'); this.clearTimer('hoverTimerId'); super.destroy(...args) }

    /**
     * @summary Ends an active pointer sequence, forwarding the event and refreshing telemetry.
     * @param {String} methodName Base `SharedCanvas` handler (`'onMouseLeave'` or `'onMouseUp'`).
     * @param {Object} data       DOM event payload.
     * @returns {Promise<void>}
     * @protected
     */
    async endPointer(methodName, data) {
        let me = this;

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
     * @summary Checks whether the current host `(mode, paramRe, paramIm)` already matches the latest worker telemetry.
     * @returns {Boolean}
     * @protected
     */
    matchesWorkerParam() {
        let me   = this,
            last = me.lastWorkerState;

        return Boolean(
            last &&
            last.mode === me.mode &&
            Math.abs(last.paramRe - me.paramRe) <= 1e-4 &&
            Math.abs(last.paramIm - me.paramIm) <= 1e-4
        )
    }

    /**
     * @summary Forwards keyboard parameter nudges or zoom/view resets to the CanvasWorker.
     * @param {Object} delta Nudge payload `{dRe?, dIm?, zoomFactor?, resetView?}`.
     * @returns {Promise<void>}
     */
    async nudgeState(delta) {
        let me = this;
        me.isCanvasReady && (await me.renderer.nudgeState({...delta, windowId: me.windowId}), await me.publishTelemetry())
    }

    /**
     * @summary Re-reads theme variables after first resize if the host stylesheet arrived late.
     * @param {Object} data Resize event payload.
     */
    async onDomResize(data) {
        let me = this;
        await super.onDomResize(data);
        !me.isDestroyed && me.isCanvasReady && !me.themed && await me.readThemeVariables()
    }

    /**
     * @summary Forwards click input and publishes fresh telemetry.
     * @param {Object} data Click event payload.
     * @protected
     */
    async onSurfaceClick(data) { this.onClick(data); await this.publishTelemetry() }

    /**
     * @summary Resets Riemann sphere zoom and pan on canvas double-click.
     * @protected
     */
    async onSurfaceDblClick() { await this.nudgeState({resetView: true}) }

    /**
     * @summary Forwards press input, notifies the controller, and publishes fresh telemetry (e.g. preset dot click).
     * @param {Object} data Mouse-down payload.
     * @protected
     */
    async onSurfaceDown(data) {
        let me = this;

        me.onMouseDown(data);
        me.fire('pointerinteract', {component: me});
        await me.publishTelemetry()
    }

    /**
     * @summary Handles keyboard controls when focused (`Space`, `R`, `1`–`6`, arrows, `+`/`-`, `0`).
     * @param {Object} data Keydown payload.
     * @protected
     */
    async onSurfaceKeyDown(data) {
        let me     = this,
            key    = data.key,
            step   = data.shiftKey ? 0.05 : 0.015,
            keyMap = {' ': {action: 'togglePlay'}, R: {action: 'reset'}, r: {action: 'reset'}, Spacebar: {action: 'togglePlay'}};

        if (keyMap[key]) {
            me.fire('keyaction', {...keyMap[key], component: me})
        } else if (key === '0') {
            await me.nudgeState({resetView: true})
        } else if (key === '+' || key === '=') {
            await me.nudgeState({zoomFactor: 0.85})
        } else if (key === '-' || key === '_') {
            await me.nudgeState({zoomFactor: 1 / 0.85})
        } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
            await me.nudgeState({dRe: (key === 'ArrowLeft' ? -1 : 1) * step})
        } else if (key === 'ArrowUp' || key === 'ArrowDown') {
            await me.nudgeState({dIm: (key === 'ArrowDown' ? -1 : 1) * step})
        } else if (key >= '1' && key <= '6') {
            me.fire('keyaction', {action: 'presetIndex', component: me, index: Number(key) - 1})
        }
    }

    /**
     * @summary Clears active drag/hover state on pointer leave and refreshes telemetry.
     * @param {Object} data Mouse-leave payload.
     * @protected
     */
    async onSurfaceLeave(data) { await this.endPointer('onMouseLeave', data) }

    /**
     * @summary Forwards pointer move and throttles live telemetry refreshes during drags or hovers.
     * @param {Object} data Mouse-move payload.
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
     * @param {Object} data Mouse-up payload.
     * @protected
     */
    async onSurfaceUp(data) { await this.endPointer('onMouseUp', data) }

    /**
     * @summary Forwards wheel zoom and refreshes telemetry.
     * @param {Object} data Wheel payload.
     * @protected
     */
    async onSurfaceWheel(data) { this.onWheel(data); await this.publishTelemetry() }

    /**
     * @summary Fetches live telemetry from the CanvasWorker, caches worker state, and emits a `telemetry` event.
     * @returns {Promise<Object|null>}
     * @protected
     */
    async publishTelemetry() {
        let me   = this,
            data = await me.getTelemetry();

        if (!me.isDestroyed && data) {
            me.lastWorkerState = {
                mode   : data.mode,
                paramIm: Number(data.paramIm.toFixed(3)),
                paramRe: Number(data.paramRe.toFixed(3)),
                playing: Boolean(data.playing),
                preset : data.presetId
            };
            me.fire('telemetry', {component: me, telemetry: data})
        }

        return data
    }

    /**
     * @summary Resets the active preset to its canonical parameters, view, and playback state.
     * @returns {Promise<Object|null>}
     */
    async resetPreset() {
        let me = this;
        if (!me.isCanvasReady) return null;
        await me.renderer.resetPreset({windowId: me.windowId});
        return me.publishTelemetry()
    }

    /**
     * @summary Coalesces batched `(mode, paramRe, paramIm)` updates into one CanvasWorker `setParam` RPC.
     * @protected
     */
    scheduleParamSync() {
        let me = this;

        if (me.syncParamQueued) {
            return
        }

        me.syncParamQueued = true;
        queueMicrotask(() => {
            if (me.syncParamQueued && !me.isDestroyed && me.isCanvasReady) {
                me.syncParamQueued = false;
                !me.matchesWorkerParam() && me.syncParam()
            }
        })
    }

    /**
     * @summary Pushes overlay visibility flags (`pearls`, `limit`, `isometric`) to the CanvasWorker.
     * @returns {Promise<void>}
     * @protected
     */
    syncOptions() {
        let me = this;
        return me.renderer.setOptions({isometric: me.showIsometric, limit: me.showLimit, pearls: me.showPearls, windowId: me.windowId})
    }

    /**
     * @summary Pushes active slice `(mode, paramRe, paramIm)` to the CanvasWorker and refreshes telemetry.
     * @returns {Promise<void>}
     * @protected
     */
    async syncParam() {
        let me = this;
        me.isCanvasReady && (await me.renderer.setParam({mode: me.mode, paramIm: me.paramIm, paramRe: me.paramRe, windowId: me.windowId}), await me.publishTelemetry())
    }

    /**
     * @summary Ensures the periodic orbit telemetry timer runs iff connected and actively playing.
     * @protected
     */
    syncPlayTimer() {
        let me = this;
        if (me.isCanvasReady && me.playing && !me.isDestroyed) {
            !me.playTimerId && (me.playTimerId = setInterval(() => { !me.isDestroyed && me.publishTelemetry() }, 70))
        } else {
            me.clearTimer('playTimerId')
        }
    }
}

export default Neo.setupClass(KleinianCanvas);
