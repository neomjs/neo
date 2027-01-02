import SharedCanvas from '../../../src/app/SharedCanvas.mjs';

const PALETTE_MAP = {
    '--hf-background'    : 'background',     '--hf-callout-bg'     : 'calloutBg',
    '--hf-callout-border': 'calloutBorder',  '--hf-equator-stroke' : 'equatorStroke',
    '--hf-fiber-a'       : 'fiberA',         '--hf-fiber-b'        : 'fiberB',
    '--hf-fiber-c'       : 'fiberC',         '--hf-fiber-d'        : 'fiberD',
    '--hf-fiber-e'       : 'fiberE',         '--hf-fiber-spec'     : 'fiberSpec',
    '--hf-globe-fill'    : 'globeFill',      '--hf-globe-rim'      : 'globeRim',
    '--hf-graticule-back': 'graticuleBack',  '--hf-graticule-front': 'graticuleFront',
    '--hf-halo'          : 'halo',           '--hf-highlight'      : 'highlight',
    '--hf-paint-stroke'  : 'paintStroke',    '--hf-plate-fill'     : 'plateFill',
    '--hf-plate-stroke'  : 'plateStroke',    '--hf-pole-north'     : 'poleNorth',
    '--hf-pole-south'    : 'poleSouth',      '--hf-subtitle-ink'   : 'subtitleInk',
    '--hf-title-ink'     : 'titleInk',       '--hf-torus-stroke'   : 'torusStroke'
};

/**
 * @summary App Worker host for the Hopf Fibration (`S³ → S²`) `OffscreenCanvas` renderer.
 *
 * Bridges reactive preset selection (`preset_`), continuous `SO(4)` flow and latitude angles (`psiDeg_`,
 * `thetaDeg_`), motion and overlay toggles (`spin3d_`, `flow4d_`, `showTorus_`, `paintMode_`), resolved
 * `--hf-*` CSS theme variables (with resize retry), mouse/wheel (`passive: false`), Neo Gesture (`pan:*`,
 * `pinch:*`, `tap`) touch handling, keyboard shortcuts, and ping-pong-free telemetry synchronization with the Canvas SharedWorker.
 *
 * @class Neo.examples.component.hopfFibration.HopfCanvas
 * @extends Neo.app.SharedCanvas
 */
class HopfCanvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.hopfFibration.HopfCanvas'
         * @protected
         */
        className: 'Neo.examples.component.hopfFibration.HopfCanvas',
        /**
         * @member {String[]} cls=['neo-hopf-fibration-canvas']
         * @reactive
         */
        cls: ['neo-hopf-fibration-canvas'],
        /**
         * @member {Boolean} flow4d_=false
         * @reactive
         */
        flow4d_: false,
        /**
         * @member {Boolean} paintMode_=false
         * @reactive
         */
        paintMode_: false,
        /**
         * @member {String} preset_='cliffordTori'
         * @reactive
         */
        preset_: 'cliffordTori',
        /**
         * @member {Number} psiDeg_=0
         * @reactive
         */
        psiDeg_: 0,
        /**
         * @member {String} rendererClassName='Neo.examples.component.hopfFibration.canvas.Renderer'
         */
        rendererClassName: 'Neo.examples.component.hopfFibration.canvas.Renderer',
        /**
         * @member {String} rendererImportPath='examples/component/hopfFibration/canvas/Renderer.mjs'
         */
        rendererImportPath: 'examples/component/hopfFibration/canvas/Renderer.mjs',
        /**
         * @member {Boolean} showTorus_=true
         * @reactive
         */
        showTorus_: true,
        /**
         * @member {Boolean} spin3d_=false
         * @reactive
         */
        spin3d_: false,
        /**
         * @member {Object} themeVariables
         */
        themeVariables: {colors: Object.keys(PALETTE_MAP)},
        /**
         * @member {Number} thetaDeg_=90
         * @reactive
         */
        thetaDeg_: 90,
        /**
         * @member {Object} _vdom
         */
        _vdom: {'aria-label': 'Interactive Hopf Fibration S3 to S2 base sphere and stereographic 3D bundle canvas', tabIndex: 0, tag: 'canvas'}
    }

    /** @member {Number|null} hoverTimerId=null */
    hoverTimerId = null
    /** @member {Number|null} lastPinchScale=null */
    lastPinchScale = null
    /** @member {Number} lastTouchAt=0 */
    lastTouchAt = 0
    /** @member {Object|null} lastWorkerState=null */
    lastWorkerState = null
    /** @member {Number|null} motionTimerId=null */
    motionTimerId = null
    /** @member {Boolean} syncingTelemetry=false */
    syncingTelemetry = false
    /** @member {Boolean} themed=false */
    themed = false
    /** @member {Boolean} touchPanning=false */
    touchPanning = false

    /**
     * @summary Attaches mouse, wheel (`passive: false`), Neo Gesture (`pan:*`, `pinch:*`, `tap`), and keyboard DOM listeners.
     * @param {Object} config Component configuration.
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([{
            keydown       : me.onSurfaceKeyDown,
            mousedown     : me.onSurfaceDown,
            mouseleave    : me.onSurfaceLeave,
            mousemove     : {fn: me.onSurfaceMove, local: true},
            mouseup       : me.onSurfaceUp,
            'pan:cancel'  : {bubble: false, fn: me.onGesturePanEnd,     local: true},
            'pan:end'     : {bubble: false, fn: me.onGesturePanEnd,     local: true},
            'pan:move'    : {bubble: false, fn: me.onGesturePanMove,    local: true},
            'pan:start'   : {bubble: false, fn: me.onGesturePanStart,   local: true},
            'pinch:cancel': {bubble: false, fn: me.onGesturePinchEnd,   local: true},
            'pinch:end'   : {bubble: false, fn: me.onGesturePinchEnd,   local: true},
            'pinch:move'  : {bubble: false, fn: me.onGesturePinchMove,  local: true},
            'pinch:start' : {bubble: false, fn: me.onGesturePinchStart, local: true},
            scope         : me,
            tap           : {bubble: false, contactCount: 1, fn: me.onGestureTap, local: true},
            wheel         : {fn: me.onSurfaceWheel, local: true, passive: false}
        }])
    }

    /**
     * @summary Syncs 4D left-isoclinic flow state with the CanvasWorker and manages periodic telemetry refresh.
     * @param {Boolean} value    New 4D flow state.
     * @param {Boolean} oldValue Previous 4D flow state.
     * @protected
     */
    async afterSetFlow4d(value, oldValue) {
        let me = this;

        if (oldValue === undefined || !me.isCanvasReady) {
            return
        }

        if (!me.syncingTelemetry && me.lastWorkerState?.flow4d !== value) {
            await me.syncOptions();
            await me.publishTelemetry()
        }

        me.syncMotionTimer()
    }

    /**
     * @summary Pushes initial preset, angles, toggle options, and first telemetry snapshot when the canvas connects.
     * @param {Boolean} value    New canvas ready flag.
     * @param {Boolean} oldValue Previous canvas ready flag.
     * @protected
     */
    async afterSetIsCanvasReady(value, oldValue) {
        let me = this;

        me.set({
            lastPinchScale : null,
            lastWorkerState: null,
            themed         : false,
            touchPanning   : false
        });

        super.afterSetIsCanvasReady(value, oldValue);

        if (value) {
            await me.renderer.setPreset({preset: me.preset, windowId: me.windowId});
            await me.syncAngles();
            await me.syncOptions();
            await me.publishTelemetry();
            me.syncMotionTimer()
        } else {
            me.clearTimer('motionTimerId');
            me.clearTimer('hoverTimerId')
        }
    }

    /**
     * @summary Toggles crosshair paint cursor styling and forwards `paintMode` to the CanvasWorker.
     * @param {Boolean} value    New paint mode state.
     * @param {Boolean} oldValue Previous paint mode state.
     * @protected
     */
    async afterSetPaintMode(value, oldValue) {
        let me = this;

        if (oldValue !== undefined || value) {
            me.toggleCls('neo-hf-paint-mode', Boolean(value))
        }

        if (oldValue !== undefined && me.isCanvasReady && !me.syncingTelemetry && me.lastWorkerState?.paintMode !== value) {
            await me.syncOptions();
            await me.publishTelemetry()
        }
    }

    /**
     * @summary Switches the active Hopf fibration preset in the CanvasWorker and refreshes telemetry.
     * @param {String} value    New preset id.
     * @param {String} oldValue Previous preset id.
     * @protected
     */
    async afterSetPreset(value, oldValue) {
        let me = this;

        if (me.isCanvasReady && oldValue !== undefined) {
            await me.renderer.setPreset({preset: value, windowId: me.windowId});
            await me.syncAngles();
            await me.syncOptions();
            await me.publishTelemetry();
            me.syncMotionTimer()
        }
    }

    /**
     * @summary Forwards `ψ` angle slider changes to the CanvasWorker unless already echoed from worker telemetry.
     * @param {Number} value    New `ψ` angle in degrees.
     * @param {Number} oldValue Previous `ψ` angle in degrees.
     * @protected
     */
    afterSetPsiDeg(value, oldValue) {
        let me = this;

        if (oldValue === undefined || !me.isCanvasReady || me.syncingTelemetry) {
            return
        }

        if (me.lastWorkerState && Math.abs(value - me.lastWorkerState.psiDeg) < 1e-3) {
            return
        }

        me.syncAngles()
    }

    /**
     * @summary Forwards ghost Clifford torus visibility toggles to the CanvasWorker.
     * @param {Boolean} value    New ghost torus visibility flag.
     * @param {Boolean} oldValue Previous ghost torus visibility flag.
     * @protected
     */
    async afterSetShowTorus(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.isCanvasReady && !me.syncingTelemetry && me.lastWorkerState?.showTorus !== value) {
            await me.syncOptions();
            await me.publishTelemetry()
        }
    }

    /**
     * @summary Syncs 3D spin state with the CanvasWorker and manages the motion telemetry timer.
     * @param {Boolean} value    New 3D spin state.
     * @param {Boolean} oldValue Previous 3D spin state.
     * @protected
     */
    async afterSetSpin3d(value, oldValue) {
        let me = this;

        if (oldValue === undefined || !me.isCanvasReady) {
            return
        }

        if (!me.syncingTelemetry && me.lastWorkerState?.spin3d !== value) {
            await me.syncOptions();
            await me.publishTelemetry()
        }

        me.syncMotionTimer()
    }

    /**
     * @summary Forwards `θ` latitude slider changes to the CanvasWorker unless already echoed from worker telemetry.
     * @param {Number} value    New `θ` angle in degrees.
     * @param {Number} oldValue Previous `θ` angle in degrees.
     * @protected
     */
    afterSetThetaDeg(value, oldValue) {
        let me = this;

        if (oldValue === undefined || !me.isCanvasReady || me.syncingTelemetry) {
            return
        }

        if (me.lastWorkerState && Math.abs(value - me.lastWorkerState.thetaDeg) < 1e-3) {
            return
        }

        me.syncAngles()
    }

    /**
     * @summary Records successful theme-variable resolution so late stylesheet attachment retries once on resize.
     * @param {{colors: Object<String,String>, values: Object<String,String>}} resolved Resolved CSS variables.
     * @protected
     */
    applyThemeVariables(resolved) {
        let me = this;

        me.buildThemePalette(resolved) && (me.themed = true);
        super.applyThemeVariables(resolved)
    }

    /**
     * @summary Maps resolved `--hf-*` CSS custom properties into the renderer's palette override shape.
     * @param {{colors: Object<String,String>}} resolved Resolved CSS color map.
     * @returns {Object|null}
     * @protected
     */
    buildThemePalette({colors}) {
        if (!colors?.['--hf-background'] || !colors['--hf-plate-fill']) {
            return null
        }

        let palette = {};

        for (let [cssVar, key] of Object.entries(PALETTE_MAP)) {
            colors[cssVar] && (palette[key] = colors[cssVar])
        }

        return Object.keys(palette).length > 0 ? palette : null
    }

    /**
     * @summary Clears all user-painted `S²` fibers in the CanvasWorker and publishes fresh telemetry.
     * @returns {Promise<Object|null>}
     */
    async clearPainted() {
        let me = this;

        if (!me.isCanvasReady) {
            return null
        }

        await me.renderer.clearPainted({windowId: me.windowId});
        return me.publishTelemetry()
    }

    /**
     * @summary Clears a tracked timer (`hoverTimerId` or `motionTimerId`) if active.
     * @param {String} key Timer property name.
     * @protected
     */
    clearTimer(key) {
        let me = this;

        if (me[key]) {
            (key === 'motionTimerId' ? clearInterval : clearTimeout)(me[key]);
            me[key] = null
        }
    }

    /**
     * @summary Releases pending telemetry timers before destruction.
     * @param {...*} args Forwarded destroy arguments.
     */
    destroy(...args) {
        let me = this;

        me.clearTimer('motionTimerId');
        me.clearTimer('hoverTimerId');
        super.destroy(...args)
    }

    /**
     * @summary Ends an active pointer or touch sequence, forwarding the event and publishing fresh telemetry.
     * @param {String} methodName Base `SharedCanvas` forwarder (`'onMouseLeave'` or `'onMouseUp'`).
     * @param {Object} data       DOM or synthetic pointer event data.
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
     * @summary Sends a canvas-local Gesture pointer report directly to the CanvasWorker renderer.
     * Neo's `Gesture` addon already normalizes `(x, y)` relative to the canvas element's bounding rect.
     * @param {Object} payload Pointer state delta (`x`, `y`, `down`, `up`, `buttons`, `wheel`, etc.).
     * @protected
     */
    forwardGesturePointer(payload) {
        let me = this;

        if (me.isCanvasReady) {
            me.renderer.updateMouseState({
                ...payload,
                canvasId: me.getCanvasId(),
                windowId: me.windowId
            })
        }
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
     * @summary Forwards keyboard camera or angle nudges (`dPitch`, `dPsi`, `dTheta`, `dYaw`) to the CanvasWorker.
     * @param {Object} delta Nudge delta payload.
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
     * @summary Re-reads theme variables after first resize if the host stylesheet arrived late.
     * @param {Object} data ResizeObserver payload.
     */
    async onDomResize(data) {
        let me = this;

        await super.onDomResize(data);
        !me.isDestroyed && me.isCanvasReady && !me.themed && await me.readThemeVariables()
    }

    /**
     * @summary Ends a touch pan gesture (`pan:end` or `pan:cancel`), releasing pointer drag state in the worker.
     * @param {Object} data             Neo Gesture pan payload.
     * @param {String} data.pointerType Originating pointer type (`'touch'`, `'mouse'`, `'pen'`).
     * @param {Number} data.x           Canvas-local x-coordinate in CSS pixels.
     * @param {Number} data.y           Canvas-local y-coordinate in CSS pixels.
     * @protected
     */
    async onGesturePanEnd({pointerType, x, y}) {
        let me = this;

        if (pointerType !== 'touch' || !me.touchPanning) {
            return
        }

        me.set({
            lastTouchAt : Date.now(),
            touchPanning: false
        });
        me.clearTimer('hoverTimerId');
        me.forwardGesturePointer({button: 0, buttons: 0, up: true, x, y});
        await me.publishTelemetry()
    }

    /**
     * @summary Streams continuous 1-finger touch pan moves (`pan:move`) into the CanvasWorker.
     * @param {Object} data             Neo Gesture pan payload.
     * @param {String} data.pointerType Originating pointer type.
     * @param {Number} data.x           Canvas-local x-coordinate in CSS pixels.
     * @param {Number} data.y           Canvas-local y-coordinate in CSS pixels.
     * @protected
     */
    onGesturePanMove({pointerType, x, y}) {
        let me = this;

        if (pointerType !== 'touch' || !me.touchPanning) {
            return
        }

        me.lastTouchAt = Date.now();
        me.forwardGesturePointer({buttons: 1, x, y});
        me.scheduleHoverTelemetry()
    }

    /**
     * @summary Starts a touch pan (`pan:start`), anchoring the press at `(x - deltaX, y - deltaY)` so
     * `Hopf Link` dot hit-tests and `Paint S²` strokes originate accurately at initial finger contact.
     * @param {Object} data             Neo Gesture pan payload.
     * @param {Number} data.deltaX      Accumulated x translation since contact start.
     * @param {Number} data.deltaY      Accumulated y translation since contact start.
     * @param {String} data.pointerType Originating pointer type.
     * @param {Number} data.x           Canvas-local x-coordinate in CSS pixels.
     * @param {Number} data.y           Canvas-local y-coordinate in CSS pixels.
     * @protected
     */
    onGesturePanStart({deltaX, deltaY, pointerType, x, y}) {
        let me = this;

        if (pointerType !== 'touch') {
            return
        }

        let startX = x - (deltaX || 0),
            startY = y - (deltaY || 0);

        me.set({
            lastTouchAt : Date.now(),
            touchPanning: true
        });
        me.forwardGesturePointer({button: 0, buttons: 1, down: true, x: startX, y: startY});
        me.forwardGesturePointer({buttons: 1, x, y});
        me.scheduleHoverTelemetry()
    }

    /**
     * @summary Ends a 2-finger pinch zoom sequence (`pinch:end` or `pinch:cancel`) and refreshes telemetry.
     * @param {Object} data             Neo Gesture pinch payload.
     * @param {String} data.pointerType Originating pointer type.
     * @protected
     */
    async onGesturePinchEnd({pointerType}) {
        let me = this;

        if (pointerType !== 'touch') {
            return
        }

        me.set({
            lastPinchScale: null,
            lastTouchAt   : Date.now()
        });
        me.clearTimer('hoverTimerId');
        await me.publishTelemetry()
    }

    /**
     * @summary Converts cumulative `pinch:move` scale changes into multiplicative zoom wheel deltas at `(x, y)`.
     * @param {Object} data             Neo Gesture pinch payload.
     * @param {String} data.pointerType Originating pointer type.
     * @param {Number} data.scale       Cumulative scale factor (`> 1` zooms in, `< 1` zooms out).
     * @param {Number} data.x           Canvas-local pinch focal x-coordinate.
     * @param {Number} data.y           Canvas-local pinch focal y-coordinate.
     * @protected
     */
    onGesturePinchMove({pointerType, scale, x, y}) {
        let me = this;

        if (pointerType !== 'touch' || !Number.isFinite(scale) || scale <= 0) {
            return
        }

        let prev  = me.lastPinchScale || 1,
            ratio = scale / prev;

        me.set({
            lastPinchScale: scale,
            lastTouchAt   : Date.now()
        });

        if (Math.abs(ratio - 1) > 1e-4) {
            let deltaY = -1000 * Math.log(ratio);

            me.forwardGesturePointer({
                wheel: {deltaMode: 0, deltaX: 0, deltaY, deltaZ: 0},
                x,
                y
            });
            me.scheduleHoverTelemetry()
        }
    }

    /**
     * @summary Begins a 2-finger pinch zoom (`pinch:start`), cleanly releasing any active 1-finger touch pan first.
     * @param {Object} data             Neo Gesture pinch payload.
     * @param {String} data.pointerType Originating pointer type.
     * @param {Number} data.scale       Initial pinch scale (`1.0`).
     * @param {Number} data.x           Canvas-local pinch focal x-coordinate.
     * @param {Number} data.y           Canvas-local pinch focal y-coordinate.
     * @protected
     */
    onGesturePinchStart({pointerType, scale, x, y}) {
        let me = this;

        if (pointerType !== 'touch') {
            return
        }

        if (me.touchPanning) {
            me.touchPanning = false;
            me.forwardGesturePointer({button: 0, buttons: 0, up: true, x, y})
        }

        me.set({
            lastPinchScale: Number.isFinite(scale) && scale > 0 ? scale : 1,
            lastTouchAt   : Date.now()
        })
    }

    /**
     * @summary Forwards a single-finger touch `tap` at canvas-local `(x, y)` (e.g. planting a painted `S²` fiber).
     * Suppresses trailing browser compatibility mouse events via `lastTouchAt`.
     * @param {Object} data             Neo Gesture tap payload.
     * @param {String} data.pointerType Originating pointer type.
     * @param {Number} data.x           Canvas-local x-coordinate in CSS pixels.
     * @param {Number} data.y           Canvas-local y-coordinate in CSS pixels.
     * @protected
     */
    async onGestureTap({pointerType, x, y}) {
        let me = this;

        if (pointerType !== 'touch') {
            return
        }

        me.lastTouchAt = Date.now();
        me.forwardGesturePointer({button: 0, buttons: 1, down: true, x, y});
        me.forwardGesturePointer({button: 0, buttons: 0, click: true, up: true, x, y});
        await me.publishTelemetry()
    }

    /**
     * @summary Forwards primary mouse press to the CanvasWorker, ignoring synthetic post-touch mouse compatibility events.
     * @param {Object} data Mouse event payload.
     * @protected
     */
    async onSurfaceDown(data) {
        let me = this;

        if (Date.now() - me.lastTouchAt < 400) {
            return
        }

        me.onMouseDown(data);
        await me.publishTelemetry()
    }

    /**
     * @summary Handles keyboard controls when focused (`Space`, `S`, `T`, `P`, `C`, `R`, `1`–`6`, arrows).
     * @param {Object} data Keydown event payload.
     * @protected
     */
    async onSurfaceKeyDown(data) {
        let me     = this,
            key    = data.key,
            keyMap = {
                ' '     : {action: 'toggleFlow4d'},
                c       : {action: 'clearPainted'},
                C       : {action: 'clearPainted'},
                p       : {action: 'togglePaintMode'},
                P       : {action: 'togglePaintMode'},
                r       : {action: 'reset'},
                R       : {action: 'reset'},
                s       : {action: 'toggleSpin3d'},
                S       : {action: 'toggleSpin3d'},
                Spacebar: {action: 'toggleFlow4d'},
                t       : {action: 'toggleTorus'},
                T       : {action: 'toggleTorus'}
            };

        if (keyMap[key]) {
            me.fire('keyaction', {...keyMap[key], component: me})
        } else if (key >= '1' && key <= '6') {
            me.fire('keyaction', {action: 'presetIndex', component: me, index: Number(key) - 1})
        } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
            let sign = key === 'ArrowLeft' ? -1 : 1;

            await me.nudgeState(data.shiftKey ? {dPsi: sign * 5} : {dYaw: sign * 0.14})
        } else if (key === 'ArrowUp' || key === 'ArrowDown') {
            let sign = key === 'ArrowUp' ? 1 : -1;

            await me.nudgeState(data.shiftKey ? {dTheta: sign * 4} : {dPitch: sign * 0.10})
        }
    }

    /**
     * @summary Clears active drag/hover state on pointer leave and refreshes telemetry.
     * @param {Object} data Mouse leave payload.
     * @protected
     */
    async onSurfaceLeave(data) {
        await this.endPointer('onMouseLeave', data)
    }

    /**
     * @summary Forwards pointer move and throttles live telemetry refreshes during drags and hover inspection.
     * @param {Object} data Mouse move payload.
     * @protected
     */
    onSurfaceMove(data) {
        let me = this;

        me.onMouseMove(data);
        me.scheduleHoverTelemetry()
    }

    /**
     * @summary Forwards pointer release and publishes immediate fresh telemetry.
     * @param {Object} data Mouse up payload.
     * @protected
     */
    async onSurfaceUp(data) {
        if (Date.now() - this.lastTouchAt < 400) {
            return
        }

        await this.endPointer('onMouseUp', data)
    }

    /**
     * @summary Forwards wheel zoom / latitude deltas (`passive: false`) and refreshes telemetry.
     * @param {Object} data Wheel event payload.
     * @protected
     */
    async onSurfaceWheel(data) {
        this.onWheel(data);
        await this.publishTelemetry()
    }

    /**
     * @summary Fetches live telemetry from the CanvasWorker, caches synced fields to avoid RPC ping-pong, and fires `telemetry`.
     * @returns {Promise<Object|null>}
     * @protected
     */
    async publishTelemetry() {
        let me   = this,
            data = await me.getTelemetry();

        if (!me.isDestroyed && data) {
            me.lastWorkerState = {
                flow4d   : data.flow4d,
                paintMode: data.paintMode,
                psiDeg   : data.psiDeg,
                showTorus: data.showTorus,
                spin3d   : data.spin3d,
                thetaDeg : data.thetaDeg
            };
            me.syncingTelemetry = true;

            try {
                me.fire('telemetry', {component: me, telemetry: data})
            } finally {
                me.syncingTelemetry = false
            }
        }

        return data
    }

    /**
     * @summary Resets the active preset, camera orbit, `SO(4)` angles, and painted fibers in the CanvasWorker.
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
     * @summary Coalesces live telemetry refreshes during continuous pointer drags, pans, or pinches.
     * @protected
     */
    scheduleHoverTelemetry() {
        let me = this;

        if (me.isCanvasReady && !me.hoverTimerId) {
            me.hoverTimerId = setTimeout(() => {
                me.hoverTimerId = null;
                !me.isDestroyed && me.publishTelemetry()
            }, 60)
        }
    }

    /**
     * @summary Pushes continuous `psiDeg` and `thetaDeg` angles to the CanvasWorker and publishes telemetry.
     * @returns {Promise<void>}
     * @protected
     */
    async syncAngles() {
        let me = this;

        if (me.isCanvasReady) {
            await me.renderer.setAngles({
                psiDeg  : me.psiDeg,
                thetaDeg: me.thetaDeg,
                windowId: me.windowId
            });
            await me.publishTelemetry()
        }
    }

    /**
     * @summary Runs the periodic telemetry refresh timer only while `flow4d` or `spin3d` is active.
     * @protected
     */
    syncMotionTimer() {
        let me = this;

        if (me.isCanvasReady && (me.flow4d || me.spin3d) && !me.isDestroyed) {
            if (!me.motionTimerId) {
                me.motionTimerId = setInterval(() => {
                    !me.isDestroyed && me.publishTelemetry()
                }, 80)
            }
        } else {
            me.clearTimer('motionTimerId')
        }
    }

    /**
     * @summary Pushes toggle flags (`spin3d`, `flow4d`, `showTorus`, `paintMode`) to the CanvasWorker in one call.
     * @returns {Promise<void>}
     * @protected
     */
    syncOptions() {
        let me = this;

        return me.renderer.setOptions({
            flow4d   : me.flow4d,
            paintMode: me.paintMode,
            showTorus: me.showTorus,
            spin3d   : me.spin3d,
            windowId : me.windowId
        })
    }
}

export default Neo.setupClass(HopfCanvas);
