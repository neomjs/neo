import AeroTelemetry      from './AeroTelemetry.mjs';
import Base               from '../../../../src/canvas/Base.mjs';
import FluidSolver        from './FluidSolver.mjs';
import GpuFluidSolver     from './GpuFluidSolver.mjs';
import {DEFAULT_SETTINGS} from '../settings.mjs';

const hasRaf = typeof requestAnimationFrame === 'function';

/**
 * @summary WebGL2 stable fluids renderer for Aether Tunnel inside Neo.worker.Canvas.
 *
 * Delegates WebGL2 advection, vorticity confinement, divergence, Jacobi pressure projection,
 * gradient subtraction, probing, and display to the shared {@link Neo.examples.worker.aetherTunnel.canvas.GpuFluidSolver},
 * falling back transparently to {@link Neo.examples.worker.aetherTunnel.canvas.FluidSolver} on CPU when
 * float render targets are unavailable.
 *
 * @class Neo.examples.worker.aetherTunnel.canvas.TunnelRenderer
 * @extends Neo.canvas.Base
 * @singleton
 */
class TunnelRenderer extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.aetherTunnel.canvas.TunnelRenderer'
         * @protected
         */
        className: 'Neo.examples.worker.aetherTunnel.canvas.TunnelRenderer',
        /**
         * @member {Object} contextAttributes
         */
        contextAttributes: {
            alpha                : false,
            antialias            : false,
            depth                : false,
            powerPreference      : 'high-performance',
            preserveDrawingBuffer: true
        },
        /**
         * @member {String} contextType='webgl2'
         */
        contextType: 'webgl2',
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'addSplat',
                'announceBlock',
                'clearGraph',
                'finishBlock',
                'getStats',
                'getTelemetry',
                'initGraph',
                'pause',
                'resetFlow',
                'resume',
                'setClock',
                'setSettings',
                'setTheme',
                'updateMouseState',
                'updateSize',
                'whenDrawn'
            ]
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true,
        /**
         * @member {String} theme='dark'
         */
        theme: 'dark'
    }

    /**
     * @member {Object|null} blockRecording=null
     * @protected
     */
    blockRecording = null
    /**
     * @member {Object} clock
     * @protected
     */
    clock = {text: ''}
    /**
     * @member {Neo.examples.worker.aetherTunnel.canvas.FluidSolver|null} cpu=null
     * @protected
     */
    cpu = null
    /**
     * @member {Boolean} drawn=false
     * @protected
     */
    drawn = false
    /**
     * @member {Boolean} fallback=false
     * @protected
     */
    fallback = false
    /**
     * @member {Number} fps=0
     * @protected
     */
    fps = 0
    /**
     * @member {Number} frames=0
     * @protected
     */
    frames = 0
    /**
     * @member {Neo.examples.worker.aetherTunnel.canvas.GpuFluidSolver|null} gpuSolver=null
     * @protected
     */
    gpuSolver = null
    /**
     * @member {Object} lastBlockStats
     * @protected
     */
    lastBlockStats = {clockGap: 0, clockWrites: 0, frames: 0, overlapMs: 0, steps: 0}
    /**
     * @member {Number} lastFrameMs=0
     * @protected
     */
    lastFrameMs = 0
    /**
     * @member {Number} rafId=0
     * @protected
     */
    rafId = 0
    /**
     * @member {Boolean} running=false
     * @protected
     */
    running = false
    /**
     * @member {Object} settings
     * @protected
     */
    settings = {...DEFAULT_SETTINGS}
    /**
     * @member {Number} settingsRevision=0
     * @protected
     */
    settingsRevision = 0
    /**
     * @member {Object[]} splats=[]
     * @protected
     */
    splats = []
    /**
     * @member {Number} steps=0
     * @protected
     */
    steps = 0
    /**
     * @member {Neo.examples.worker.aetherTunnel.canvas.AeroTelemetry|null} telemetry=null
     * @protected
     */
    telemetry = null
    /**
     * @member {Function[]} waiters=[]
     * @protected
     */
    waiters = []

    /**
     * @summary Queues a pointer smoke and velocity brush stroke.
     * @param {Object} data Options object
     * @param {Number} data.dx Horizontal brush force
     * @param {Number} data.dy Vertical brush force
     * @param {Number} data.x Tunnel x coordinate
     * @param {Number} data.y Tunnel y coordinate
     */
    addSplat({dx=0, dy=0, x, y}) {
        let me = this;

        me.splats.push({dx, dy, x, y});

        if (!me.settings.playing && me.context) {
            me.renderFrame(performance.now(), true)
        }
    }

    /**
     * @summary Repaints when the theme changes.
     * @param {String} value New value
     * @param {String} oldValue Previous value
     * @protected
     */
    afterSetTheme(value, oldValue) {
        let me = this;

        super.afterSetTheme(value, oldValue);

        if (me.context && me.canvas) {
            me.renderFrame(performance.now(), false)
        }
    }

    /**
     * @summary Arms timestamped frame, step, and clock-arrival recording in the Canvas Worker before blocking the main thread.
     */
    announceBlock() {
        this.blockRecording = {clocks: [], frames: []}
    }

    /**
     * @summary Applies queued pointer splats to the active solver.
     * @protected
     */
    applySplats() {
        let me = this;

        if (!me.splats.length) {
            return
        }

        if (me.fallback && me.cpu) {
            me.splats.forEach(splat => me.cpu.addSplat({
                amount: 0.9, dx: splat.dx * 2.4, dy: splat.dy * 2.4, radius: 0.045, x: splat.x, y: splat.y
            }))
        } else if (me.gpuSolver?.state) {
            me.splats.forEach(splat => {
                me.gpuSolver.splat({pair: me.gpuSolver.state.velocity, radius: 0.0018, value: [splat.dx * 3.2, splat.dy * 3.2, 0], x: splat.x, y: splat.y});
                me.gpuSolver.splat({pair: me.gpuSolver.state.dye,      radius: 0.0012, value: [0.65, 0.9, 1.0], x: splat.x, y: splat.y})
            })
        }

        me.splats = []
    }

    /**
     * @summary Stops the loop and releases solver state when the canvas departs.
     * @param {Object} [data] Options object
     */
    clearGraph(data) {
        let me = this;

        me.stopLoop();
        me.disposeGlState();
        me.cpu?.destroy();
        me.telemetry?.destroy();
        me.set({blockRecording: null, cpu: null, drawn: false, gpuSolver: null, splats: [], telemetry: null});
        me.resolveWaiters(false);
        super.clearGraph(data)
    }

    /**
     * @summary Draws the selected visualization to the canvas.
     * @param {Number} now Timestamp in milliseconds
     * @protected
     */
    display(now) {
        let me = this;

        me.gpuSolver?.display({
            crop     : [0, 0, 1, 1],
            hideSolid: false,
            light    : me.theme === 'light',
            mode     : me.settings.mode,
            now
        })
    }

    /**
     * @summary Releases GPU targets and programs from a previous allocation.
     * @protected
     */
    disposeGlState() {
        let me = this;

        if (me.gpuSolver) {
            me.gpuSolver.destroy();
            me.gpuSolver = null
        }
    }

    /**
     * @summary Finalizes freeze measurement strictly over the proven inside-stall interval `[start, end]`.
     * @param {Object} data
     * @param {Number} data.end   Upper bound of proven main-thread stall in shared-epoch ms
     * @param {Number} data.start Lower bound of proven main-thread stall in shared-epoch ms
     * @returns {Object} Updated renderer stats including proven inside-stall counts
     */
    finishBlock({end, start}) {
        let me          = this,
            rec         = me.blockRecording,
            overlapMs   = Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, Math.round(end - start)) : 0,
            clockGap    = 0,
            clockWrites = 0,
            frames      = 0,
            steps       = 0;

        if (rec && overlapMs > 0) {
            for (let entry of rec.frames) {
                if (entry.t >= start && entry.t <= end) {
                    frames++;
                    steps += entry.steps
                }
            }

            let prev = start;

            for (let t of rec.clocks) {
                if (t >= start && t <= end) {
                    clockWrites++;
                    clockGap = Math.max(clockGap, t - prev);
                    prev     = t
                }
            }

            clockGap = Math.round(Math.max(clockGap, end - prev))
        }

        me.blockRecording = null;
        me.lastBlockStats = {clockGap, clockWrites, frames, overlapMs, steps};

        return me.getStats()
    }

    /**
     * @summary Maps tunnel studio settings to the `{angle, profile, shape}` payload expected by `FluidSolver`.
     * @returns {Object}
     * @protected
     */
    getObstacleConfig() {
        let {angle, obstacle, profile} = this.settings;

        return {
            angle,
            profile,
            shape: obstacle || 'airfoil'
        }
    }

    /**
     * @summary Returns live renderer statistics and proven inside-stall freeze metrics for the studio readout.
     * @returns {Object}
     */
    getStats() {
        let me    = this,
            bs    = me.lastBlockStats,
            steps = me.fallback && me.cpu ? me.cpu.steps : me.steps;

        return {
            blockFrames: bs.frames,
            blockSteps : bs.steps,
            clockGap   : bs.clockGap,
            clockWrites: bs.clockWrites,
            drawn      : me.drawn,
            fallback   : me.fallback,
            fps        : Math.round(me.fps),
            frameCount : me.frames,
            frames     : me.frames,
            mode       : me.settings.mode,
            obstacle   : me.settings.obstacle,
            overlapMs  : bs.overlapMs,
            playing    : me.settings.playing,
            stepCount  : steps,
            steps
        }
    }

    /**
     * @summary Returns the latest throttled aerodynamic telemetry and polar curve snapshot.
     * @returns {Object|null}
     */
    getTelemetry() {
        let me = this;

        if (!me.telemetry) {
            return null
        }

        if (!me.telemetry.latest && (me.gpuSolver?.state || me.cpu)) {
            return me.telemetry.sample({
                cpu             : me.cpu,
                fallback        : me.fallback,
                force           : true,
                gl              : me.context,
                glState         : me.gpuSolver?.state || null,
                now             : performance.now(),
                runProbe        : roi => me.runProbePass(roi),
                settings        : me.settings,
                settingsRevision: me.settingsRevision
            })
        }

        return me.telemetry.latest
    }

    /**
     * @summary Allocates GPU programs and fields via `GpuFluidSolver`, or selects the CPU fallback.
     * @protected
     */
    initGl() {
        let me = this,
            gl = me.context;

        me.disposeGlState();

        if (me.cpu) {
            me.cpu.destroy();
            me.cpu = null
        }

        if (!gl) {
            me.fallback = true;
            return
        }

        let simW = 256,
            simH = me.canvas?.width && me.canvas?.height
                ? Math.max(64, Math.min(256, Math.round(simW * me.canvas.height / me.canvas.width)))
                : 128;

        me.gpuSolver = Neo.create(GpuFluidSolver, {
            canvas         : me.canvas,
            gl,
            withFallbackTex: true
        });

        let hasGpu = me.gpuSolver.setup({simH, simW});

        me.fallback = !hasGpu;

        if (me.fallback) {
            me.cpu = Neo.create(FluidSolver, {height: 72, width: 144})
        }

        if (!me.telemetry) {
            me.telemetry = Neo.create(AeroTelemetry)
        }

        me.uploadMask();
        me.resetFlow()
    }

    /**
     * @summary Injects the left edge smoke ribbons for one frame.
     * @protected
     */
    injectSmoke() {
        let me     = this,
            colors = [[0.15, 0.75, 1.0], [0.95, 0.98, 1.0], [1.0, 0.35, 0.85]],
            state  = me.gpuSolver?.state;

        if (me.fallback || !state) {
            return
        }

        for (let i=0; i < 9; i++) {
            me.gpuSolver.splat({pair: state.dye, radius: 0.00035, value: colors[i % 3].map(v => v * 0.02), x: 0.012, y: 0.12 + i * 0.095})
        }
    }

    /**
     * @summary Returns a shared-epoch high-resolution timestamp in ms aligned across App and Canvas workers.
     * @returns {Number}
     * @protected
     */
    nowEpoch() {
        return (performance.timeOrigin || 0) + performance.now()
    }

    /**
     * @summary Starts the solver once the canvas context is ready.
     * @protected
     */
    onGraphMounted() {
        let me = this;

        me.initGl();

        if (me.settings.playing) {
            me.startLoop()
        } else {
            me.renderFrame(performance.now(), true)
        }
    }

    /**
     * @summary Pauses the render loop.
     */
    pause() {
        this.stopLoop()
    }

    /**
     * @summary Paints one frame and advances the solver when requested.
     * @param {Number} now Timestamp in milliseconds
     * @param {Boolean} [advance=false] True to step the solver
     * @protected
     */
    renderFrame(now, advance=false) {
        let me     = this,
            gl     = me.context,
            canvas = me.canvas,
            state  = me.gpuSolver?.state;

        if (!gl || !canvas || !state || !canvas.width || !canvas.height) {
            return
        }

        let rawDt = me.lastFrameMs ? (now - me.lastFrameMs) / 1000 : 0.016;

        me.lastFrameMs = now;
        me.fps         = rawDt > 0.05 ? me.fps * 0.8 + (1 / rawDt) * 0.2 : me.fps ? me.fps * 0.9 + (1 / Math.max(rawDt, 0.008)) * 0.1 : 1 / Math.max(rawDt, 0.008);

        let stepBatch = 0;

        if (advance) {
            stepBatch = rawDt > 0.08 ? 1 : Math.max(1, Math.min(2, Math.round(rawDt / 0.016)));

            if (me.fallback && me.cpu) {
                me.applySplats();

                for (let i=0; i < stepBatch; i++) {
                    me.cpu.step({
                        dt       : 0.016,
                        viscosity: me.settings.viscosity,
                        vorticity: me.settings.vorticity,
                        wind     : me.settings.wind
                    })
                }

                me.uploadFallback()
            } else {
                for (let i=0; i < stepBatch; i++) {
                    me.stepGpu(0.016)
                }
            }
        }

        me.display(now);
        me.frames++;

        if (me.blockRecording && me.blockRecording.frames.length < 2400) {
            me.blockRecording.frames.push({steps: stepBatch, t: me.nowEpoch()})
        }

        if (me.telemetry) {
            me.telemetry.sample({
                cpu             : me.cpu,
                fallback        : me.fallback,
                gl,
                glState         : state,
                now,
                runProbe        : roi => me.runProbePass(roi),
                settings        : me.settings,
                settingsRevision: me.settingsRevision
            })
        }

        if (!me.drawn) {
            me.drawn = true;
            me.resolveWaiters(true)
        }
    }

    /**
     * @summary Clears all fields back to clean laminar inflow and warms up the active obstacle field.
     * @param {Object} [data={}] Optional reset payload with `settingsRevision`
     */
    resetFlow(data={}) {
        let me    = this,
            state = me.gpuSolver?.state;

        if (Number.isFinite(data?.settingsRevision)) {
            me.settingsRevision = data.settingsRevision
        }

        me.steps = 0;
        me.telemetry?.reset(false);

        if (me.cpu) {
            me.cpu.setObstacle(me.getObstacleConfig());
            me.cpu.reset(me.settings.wind);

            for (let i = 0; i < 4; i++) {
                me.cpu.step({
                    dt       : 0.016,
                    viscosity: me.settings.viscosity,
                    vorticity: me.settings.vorticity,
                    wind     : me.settings.wind
                })
            }

            me.uploadFallback()
        }

        if (state && !me.fallback) {
            me.gpuSolver.resetFields(me.settings.wind);

            let colors = [[0.15, 0.75, 1.0], [0.95, 0.98, 1.0], [1.0, 0.35, 0.85]];

            for (let i=0; i < 9; i++) {
                for (let x=0.03; x < 0.98; x += 0.018) {
                    me.gpuSolver.splat({
                        pair  : state.dye,
                        radius: 0.0006,
                        value : colors[i % 3].map(v => v * 0.025),
                        x,
                        y     : 0.12 + i * 0.095
                    })
                }
            }

            for (let i = 0; i < 4; i++) {
                me.stepGpu(0.016)
            }
        }

        if (me.context && me.canvas && state) {
            me.renderFrame(performance.now(), false)
        }
    }

    /**
     * @summary Resolves pending whenDrawn promises.
     * @param {Boolean} value New value
     * @protected
     */
    resolveWaiters(value) {
        let waiters = this.waiters;

        this.waiters = [];
        waiters.forEach(resolve => resolve(value))
    }

    /**
     * @summary Resumes the render loop when playing.
     */
    resume() {
        let me = this;

        if (me.settings.playing) {
            me.startLoop()
        }
    }

    /**
     * @summary Downsamples solver pressure and velocity within the obstacle ROI into a compact 16x8 float target.
     * @param {Number[]} roi Normalized `[x0, y0, x1, y1]` bounds
     * @protected
     */
    runProbePass(roi) {
        this.gpuSolver?.runProbe(roi)
    }

    /**
     * @summary Records App-Worker clock arrivals directly over the worker channel for inside-stall cadence verification.
     * @param {Object} data
     * @param {String} data.text Formatted clock string
     */
    setClock({text}) {
        let me = this;

        me.clock.text = text;

        if (me.blockRecording && me.blockRecording.clocks.length < 2400) {
            me.blockRecording.clocks.push(me.nowEpoch())
        }
    }

    /**
     * @summary Merges studio settings and rebuilds the obstacle mask when geometry changes.
     * @param {Object} data Settings patch
     */
    setSettings(data={}) {
        let me                                               = this,
            {canvasId, settingsRevision, windowId, ...patch} = data,
            geometry                                         = ['angle', 'obstacle', 'profile'].some(key => key in patch && patch[key] !== me.settings[key]),
            flowChanged                                      = ['viscosity', 'vorticity', 'wind'].some(key => key in patch && patch[key] !== me.settings[key]),
            state                                            = me.gpuSolver?.state || null;

        if (Number.isFinite(settingsRevision)) {
            me.settingsRevision = settingsRevision
        }

        Object.assign(me.settings, patch);

        if (geometry && (state || me.cpu)) {
            me.steps = 0;
            if (me.gpuSolver) {
                me.gpuSolver.steps = 0
            }
            me.telemetry?.reset(false);
            me.uploadMask();

            if (me.cpu) {
                me.cpu.setObstacle(me.getObstacleConfig());
                me.cpu.reset(me.settings.wind);

                for (let i = 0; i < 4; i++) {
                    me.cpu.step({
                        dt       : 0.016,
                        viscosity: me.settings.viscosity,
                        vorticity: me.settings.vorticity,
                        wind     : me.settings.wind
                    })
                }
            } else if (state && !me.fallback) {
                for (let i = 0; i < 4; i++) {
                    me.stepGpu(0.016)
                }
            }
        }

        if ((geometry || flowChanged || Number.isFinite(settingsRevision)) && (state || me.cpu)) {
            me.telemetry?.sample({
                cpu             : me.cpu,
                fallback        : me.fallback,
                force           : true,
                gl              : me.context,
                glState         : state,
                now             : performance.now(),
                runProbe        : roi => me.runProbePass(roi),
                settings        : me.settings,
                settingsRevision: me.settingsRevision
            })
        }

        if (me.settings.playing) {
            me.startLoop()
        } else {
            me.stopLoop();

            if (me.context && state) {
                me.renderFrame(performance.now(), false)
            }
        }
    }

    /**
     * @summary Starts the worker animation loop.
     * @protected
     */
    startLoop() {
        let me = this;

        if (me.running || !me.context || !me.gpuSolver?.state) {
            return
        }

        me.running = true;

        let tick = now => {
            if (!me.running) {
                return
            }

            me.renderFrame(now, true);
            me.rafId = hasRaf ? requestAnimationFrame(tick) : setTimeout(() => tick(performance.now()), 16)
        };

        me.rafId = hasRaf ? requestAnimationFrame(tick) : setTimeout(() => tick(performance.now()), 16)
    }

    /**
     * @summary Advances the shared GPU stable fluids pipeline by one frame.
     * @param {Number} dt Time step in seconds
     * @protected
     */
    stepGpu(dt) {
        let me = this;

        if (!me.gpuSolver?.state) {
            return
        }

        me.gpuSolver.step({
            applySplats: () => me.applySplats(),
            dt,
            hasCylinder: me.settings.obstacle === 'cylinder',
            injectSmoke: () => me.injectSmoke(),
            settings   : me.settings
        });
        me.steps = me.gpuSolver.steps
    }

    /**
     * @summary Stops the worker animation loop.
     * @protected
     */
    stopLoop() {
        let me = this;

        me.running = false;

        if (me.rafId) {
            if (hasRaf && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(me.rafId)
            } else {
                clearTimeout(me.rafId)
            }

            me.rafId = 0
        }
    }

    /**
     * @summary Resizes the drawing buffer and repaints.
     * @param {Object} size Canvas size payload
     */
    updateSize(size) {
        let me     = this,
            canvas = me.canvas,
            dpr    = Math.min(1.75, size.devicePixelRatio || 1);

        me.canvasSize = size;

        if (!canvas || !size.width || !size.height) {
            return
        }

        canvas.width  = Math.max(1, Math.round(size.width * dpr));
        canvas.height = Math.max(1, Math.round(size.height * dpr));

        let desiredSimH = Math.max(64, Math.min(256, Math.round(256 * canvas.height / canvas.width)));

        if (me.gpuSolver?.state && Math.abs(desiredSimH - me.gpuSolver.state.simH) > 12) {
            me.initGl()
        }

        me.renderFrame(performance.now(), false)
    }

    /**
     * @summary Uploads CPU fallback pixels into the display texture.
     * @protected
     */
    uploadFallback() {
        let me    = this,
            gl    = me.context,
            state = me.gpuSolver?.state;

        if (!gl || !me.cpu || !state?.fallbackTex) {
            return
        }

        let pixels = me.cpu.renderPixels({light: me.theme === 'light', mode: me.settings.mode});

        gl.bindTexture(gl.TEXTURE_2D, state.fallbackTex.texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, me.cpu.width, me.cpu.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    }

    /**
     * @summary Uploads the current obstacle mask texture.
     * @protected
     */
    uploadMask() {
        let me    = this,
            state = me.gpuSolver?.state;

        if (!state) {
            return
        }

        let mask = FluidSolver.buildMask({
            angle  : me.settings.angle,
            height : state.simH,
            profile: me.settings.profile,
            shape  : me.settings.obstacle,
            width  : state.simW
        });

        me.gpuSolver.uploadMask(mask)
    }

    /**
     * @summary Resolves once a frame has painted.
     * @returns {Promise<Boolean>}
     */
    whenDrawn() {
        if (this.drawn) {
            return Promise.resolve(true)
        }

        return new Promise(resolve => this.waiters.push(resolve))
    }
}

export default Neo.setupClass(TunnelRenderer);
