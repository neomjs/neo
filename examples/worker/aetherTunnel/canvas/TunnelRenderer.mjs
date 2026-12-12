import AeroTelemetry                                                                   from './AeroTelemetry.mjs';
import Base                                                                            from '../../../../src/canvas/Base.mjs';
import FluidSolver                                                                     from './FluidSolver.mjs';
import {DEFAULT_SETTINGS}                                                              from '../settings.mjs';
import {SHADERS, bindGlTex, compileGlProgram, createGlPair, createGlTarget, runGlPass} from './cfdShaders.mjs';

const hasRaf = typeof requestAnimationFrame === 'function';

/**
 * @summary WebGL2 stable fluids renderer for Aether Tunnel inside Neo.worker.Canvas.
 *
 * Runs semi Lagrangian advection, vorticity confinement, divergence, Jacobi pressure projection
 * and gradient subtraction on ping pong float textures. A CPU solver takes over when float render
 * targets are unavailable, so headless and software environments still show a live tunnel.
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
                'clearGraph',
                'getStats',
                'getTelemetry',
                'initGraph',
                'pause',
                'resetFlow',
                'resume',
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
     * @member {Object|null} cpu=null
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
     * @member {Object|null} glState=null
     * @protected
     */
    glState = null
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
        } else if (me.glState) {
            me.splats.forEach(splat => {
                me.splatPass({pair: me.glState.velocity, radius: 0.0018, value: [splat.dx * 3.2, splat.dy * 3.2, 0], x: splat.x, y: splat.y});
                me.splatPass({pair: me.glState.dye, radius: 0.0012, value: [0.65, 0.9, 1.0], x: splat.x, y: splat.y})
            })
        }

        me.splats = []
    }

    /**
     * @summary Binds a texture to a unit and assigns its sampler uniform.
     * @param {Object} opts Options object
     * @param {Function} opts.set Uniform setter from pass
     * @param {String} opts.uniform Sampler uniform name
     * @param {Number} opts.unit Texture unit
     * @param {Object} opts.target Render target holding the texture
     * @protected
     */
    bindTex(opts) {
        bindGlTex(this.context, opts)
    }

    /**
     * @summary Stops the loop and releases solver state when the canvas departs.
     * @param {Object} [data] Options object
     */
    clearGraph(data) {
        let me = this;

        me.stopLoop();
        me.set({cpu: null, drawn: false, glState: null, splats: [], telemetry: null});
        me.resolveWaiters(false);
        super.clearGraph(data)
    }

    /**
     * @summary Compiles one shader program and caches its uniform locations.
     * @param {WebGL2RenderingContext} gl WebGL2 context
     * @param {String} fragment Fragment shader source
     * @returns {Object}
     * @protected
     */
    compile(gl, fragment) {
        return compileGlProgram(gl, fragment)
    }

    /**
     * @summary Creates a ping pong pair of render targets.
     * @param {Object} opts Options object
     * @returns {Object}
     * @protected
     */
    createPair(opts) {
        return createGlPair(opts)
    }

    /**
     * @summary Creates a render target texture and framebuffer.
     * @param {Object} opts Options object
     * @returns {Object}
     * @protected
     */
    createTarget(opts) {
        return createGlTarget(opts)
    }

    /**
     * @summary Draws the selected visualization to the canvas.
     * @param {Number} now Timestamp in milliseconds
     * @protected
     */
    display(now) {
        let me    = this,
            state = me.glState,
            modes = {pressure: 3, smoke: 0, velocity: 2, vorticity: 1};

        me.pass({name: 'display', setup: set => {
            if (me.fallback) {
                me.bindTex({set, target: state.fallbackTex, uniform: 'uFallback', unit: 0});
                me.bindTex({set, target: state.fallbackTex, uniform: 'uCurl', unit: 1});
                me.bindTex({set, target: state.fallbackTex, uniform: 'uDye', unit: 2});
                me.bindTex({set, target: state.fallbackTex, uniform: 'uPressure', unit: 3});
                me.bindTex({set, target: state.fallbackTex, uniform: 'uVelocity', unit: 4})
            } else {
                me.bindTex({set, target: state.dye.read, uniform: 'uFallback', unit: 0});
                me.bindTex({set, target: state.curl, uniform: 'uCurl', unit: 1});
                me.bindTex({set, target: state.dye.read, uniform: 'uDye', unit: 2});
                me.bindTex({set, target: state.pressure.read, uniform: 'uPressure', unit: 3});
                me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 4})
            }

            set('uCropRect', [0, 0, 1, 1]);
            set('uHideSolid', 0.0);
            set('uLight', me.theme === 'light' ? 1 : 0.0);
            set('uMode', me.fallback ? 4.0 : modes[me.settings.mode] ?? 0.0);
            set('uTime', now / 1000)
        }, target: null})
    }

    /**
     * @summary Releases GPU targets and programs from a previous allocation.
     * @protected
     */
    disposeGlState() {
        let me    = this,
            gl    = me.context,
            state = me.glState;

        if (!gl || !state) {
            return
        }

        [state.curl, state.divergence, state.fallbackTex, state.mask, state.probe,
         state.dye?.read, state.dye?.write, state.pressure?.read, state.pressure?.write,
         state.velocity?.read, state.velocity?.write].forEach(target => {
            if (target) {
                gl.deleteFramebuffer(target.fbo);
                gl.deleteTexture(target.texture)
            }
        });
        Object.values(state.programs || {}).forEach(program => gl.deleteProgram(program.prog));
        state.buf && gl.deleteBuffer(state.buf);
        state.vao && gl.deleteVertexArray(state.vao);
        me.glState = null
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
     * @summary Returns live renderer statistics for the studio readout.
     * @returns {Object}
     */
    getStats() {
        let me = this;

        return {
            drawn   : me.drawn,
            fallback: me.fallback,
            fps     : Math.round(me.fps),
            frames  : me.frames,
            mode    : me.settings.mode,
            obstacle: me.settings.obstacle,
            playing : me.settings.playing,
            steps   : me.fallback && me.cpu ? me.cpu.steps : me.steps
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

        if (!me.telemetry.latest && (me.glState || me.cpu)) {
            return me.telemetry.sample({
                cpu             : me.cpu,
                fallback        : me.fallback,
                force           : true,
                gl              : me.context,
                glState         : me.glState,
                now             : performance.now(),
                runProbe        : roi => me.runProbePass(roi),
                settings        : me.settings,
                settingsRevision: me.settingsRevision
            })
        }

        return me.telemetry.latest
    }

    /**
     * @summary Allocates GPU programs and fields, or selects the CPU fallback.
     * @protected
     */
    initGl() {
        let me = this,
            gl = me.context;

        me.disposeGlState();

        if (!gl) {
            me.fallback = true;
            return
        }

        let simW = 256,
            // Square cells: grid height follows the canvas aspect, so obstacles keep their shape.
            simH = me.canvas?.width && me.canvas?.height
                ? Math.max(64, Math.min(256, Math.round(simW * me.canvas.height / me.canvas.width)))
                : 128,
            // WebGL2 filters half float textures linearly in core. The WebGL1 extension
            // OES_texture_half_float_linear is never exposed here and must not gate this.
            linear = gl.LINEAR,
            ext    = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'),
            probe  = null;

        if (ext) {
            probe = me.createTarget({filter: gl.NEAREST, format: gl.RGBA, gl, height: 4, internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width: 4});
            gl.bindFramebuffer(gl.FRAMEBUFFER, probe.fbo);

            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
                ext = null
            }

            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.deleteFramebuffer(probe.fbo);
            gl.deleteTexture(probe.texture)
        }

        me.fallback = !ext;

        let vao = gl.createVertexArray(),
            buf = gl.createBuffer();

        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.bindVertexArray(null);

        me.glState = {
            buf,
            curl       : null,
            divergence : null,
            dye        : null,
            fallbackTex: me.createTarget({filter: gl.LINEAR, format: gl.RGBA, gl, height: 72, internalFormat: gl.RGBA8, type: gl.UNSIGNED_BYTE, width: 144}),
            mask       : me.createTarget({filter: gl.NEAREST, format: gl.RGBA, gl, height: simH, internalFormat: gl.RGBA8, type: gl.UNSIGNED_BYTE, width: simW}),
            pressure   : null,
            probe      : null,
            programs   : {},
            simH,
            simW,
            vao,
            velocity   : null
        };

        Object.keys(SHADERS).forEach(name => {
            me.glState.programs[name] = me.compile(gl, SHADERS[name])
        });

        if (!me.fallback) {
            me.glState.curl       = me.createTarget({filter: gl.NEAREST, format: gl.RGBA, gl, height: simH, internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width: simW});
            me.glState.divergence = me.createTarget({filter: gl.NEAREST, format: gl.RGBA, gl, height: simH, internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width: simW});
            me.glState.dye        = me.createPair({filter: linear, gl, height: simH, width: simW});
            me.glState.pressure   = me.createPair({filter: gl.NEAREST, gl, height: simH, width: simW});
            me.glState.probe      = me.createTarget({filter: gl.NEAREST, format: gl.RGBA, gl, height: 8, internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width: 16});
            me.glState.velocity   = me.createPair({filter: linear, gl, height: simH, width: simW})
        } else {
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
            colors = [[0.15, 0.75, 1.0], [0.95, 0.98, 1.0], [1.0, 0.35, 0.85]];

        if (me.fallback || !me.glState) {
            return
        }

        for (let i=0; i < 9; i++) {
            me.splatPass({pair: me.glState.dye, radius: 0.00035, value: colors[i % 3].map(v => v * 0.02), x: 0.012, y: 0.12 + i * 0.095})
        }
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
     * @summary Runs one fullscreen shader pass into a target or the canvas.
     * @param {Object} opts Options object
     * @param {String} opts.name Program name
     * @param {Object|null} opts.target Render target or null for the canvas
     * @param {Function} opts.setup Uniform setup callback receiving a setter
     * @protected
     */
    pass({name, setup, target}) {
        let me = this;

        runGlPass({canvas: me.canvas, gl: me.context, name, setup, state: me.glState, target})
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
            canvas = me.canvas;

        if (!gl || !canvas || !me.glState || !canvas.width || !canvas.height) {
            return
        }

        let rawDt = me.lastFrameMs ? (now - me.lastFrameMs) / 1000 : 0.016;

        me.lastFrameMs = now;
        me.fps         = rawDt > 0.05 ? me.fps * 0.8 + (1 / rawDt) * 0.2 : me.fps ? me.fps * 0.9 + (1 / Math.max(rawDt, 0.008)) * 0.1 : 1 / Math.max(rawDt, 0.008);

        if (advance) {
            let steps = Math.max(1, Math.min(4, Math.round(rawDt / 0.016)));

            if (me.fallback && me.cpu) {
                me.applySplats();

                for (let i=0; i < steps; i++) {
                    me.cpu.step({
                        dt       : 0.016,
                        viscosity: me.settings.viscosity,
                        vorticity: me.settings.vorticity,
                        wind     : me.settings.wind
                    })
                }

                me.uploadFallback()
            } else {
                for (let i=0; i < steps; i++) {
                    me.stepGpu(0.016)
                }
            }
        }

        me.display(now);
        me.frames++;

        if (me.telemetry) {
            me.telemetry.sample({
                cpu             : me.cpu,
                fallback        : me.fallback,
                gl,
                glState         : me.glState,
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
        let me = this;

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

        if (me.glState && !me.fallback) {
            let gl = me.context;

            [me.glState.velocity, me.glState.dye, me.glState.pressure].forEach(pair => {
                [pair.read, pair.write].forEach(target => {
                    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
                    gl.viewport(0, 0, target.width, target.height);

                    if (pair === me.glState.velocity) {
                        gl.clearColor(me.settings.wind, 0, 0, 1)
                    } else {
                        gl.clearColor(0, 0, 0, 1)
                    }

                    gl.clear(gl.COLOR_BUFFER_BIT)
                })
            });
            gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        }

        if (me.glState && !me.fallback) {
            let colors = [[0.15, 0.75, 1.0], [0.95, 0.98, 1.0], [1.0, 0.35, 0.85]];

            for (let i=0; i < 9; i++) {
                for (let x=0.03; x < 0.98; x += 0.018) {
                    me.splatPass({
                        pair  : me.glState.dye,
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

        if (me.context && me.canvas && me.glState) {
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
        let me    = this,
            state = me.glState;

        if (!state?.probe || !state.pressure?.read || !state.velocity?.read) {
            return
        }

        me.pass({name: 'probe', setup: set => {
            me.bindTex({set, target: state.pressure.read, uniform: 'uPressure', unit: 0});
            me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 1});
            set('uRoi', roi)
        }, target: state.probe})
    }

    /**
     * @summary Merges studio settings and rebuilds the obstacle mask when geometry changes.
     * @param {Object} data Settings patch
     */
    setSettings(data={}) {
        let me                                               = this,
            {canvasId, settingsRevision, windowId, ...patch} = data,
            geometry                                         = ['angle', 'obstacle', 'profile'].some(key => key in patch && patch[key] !== me.settings[key]),
            flowChanged                                      = ['viscosity', 'vorticity', 'wind'].some(key => key in patch && patch[key] !== me.settings[key]);

        if (Number.isFinite(settingsRevision)) {
            me.settingsRevision = settingsRevision
        }

        Object.assign(me.settings, patch);

        if (geometry && (me.glState || me.cpu)) {
            me.steps = 0;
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
            } else if (me.glState && !me.fallback) {
                for (let i = 0; i < 4; i++) {
                    me.stepGpu(0.016)
                }
            }
        }

        if ((geometry || flowChanged || Number.isFinite(settingsRevision)) && (me.glState || me.cpu)) {
            me.telemetry?.sample({
                cpu             : me.cpu,
                fallback        : me.fallback,
                force           : true,
                gl              : me.context,
                glState         : me.glState,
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

            if (me.context && me.glState) {
                me.renderFrame(performance.now(), false)
            }
        }
    }

    /**
     * @summary Adds a gaussian splat into a ping pong field.
     * @param {Object} opts Options object
     * @param {Object} opts.pair Ping pong field
     * @param {Number[]} opts.value Added value
     * @param {Number} opts.x Tunnel x coordinate
     * @param {Number} opts.y Tunnel y coordinate
     * @param {Number} opts.radius Squared brush radius
     * @protected
     */
    splatPass({pair, radius, value, x, y}) {
        let me = this;

        me.pass({name: 'splat', setup: set => {
            me.bindTex({set, target: pair.read, uniform: 'uSource', unit: 0});
            set('uAspect', me.glState.simW / me.glState.simH);
            set('uPoint', [x, y]);
            set('uRadius', radius);
            set('uValue', value)
        }, target: pair.write});
        pair.swap()
    }

    /**
     * @summary Starts the worker animation loop.
     * @protected
     */
    startLoop() {
        let me = this;

        if (me.running || !me.context || !me.glState) {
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
     * @summary Advances the GPU stable fluids pipeline by one frame.
     * @param {Number} dt Time step in seconds
     * @protected
     */
    stepGpu(dt) {
        let me       = this,
            state    = me.glState,
            settings = me.settings,
            aspect   = state.simW / state.simH;

        me.applySplats();
        me.steps++;

        // A perfectly symmetric laminar start suppresses the Karman instability in a
        // dissipative solver, so the cylinder inflow carries a small alternating
        // transverse seed for its first 300 steps only, like the trip disturbance in
        // a real tunnel. After that the shedding has to sustain itself.
        let perturb = settings.obstacle === 'cylinder' && me.steps <= 300
            ? Math.sin(me.steps * 0.035) * settings.wind * 0.1
            : 0;

        me.pass({name: 'advect', setup: set => {
            me.bindTex({set, target: state.velocity.read, uniform: 'uSource', unit: 0});
            me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 1});
            set('uAspect', aspect);
            set('uDissipation', 0.9999 - settings.viscosity * 0.0006);
            set('uDt', dt);
            set('uIsVelocity', 1.0);
            set('uPerturb', perturb);
            set('uWind', settings.wind)
        }, target: state.velocity.write});
        state.velocity.swap();

        me.pass({name: 'curl', setup: set => me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 0}), target: state.curl});

        me.pass({name: 'vorticity', setup: set => {
            me.bindTex({set, target: state.curl, uniform: 'uCurl', unit: 0});
            me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 1});
            set('uDt', dt);
            set('uStrength', settings.vorticity * 0.39)
        }, target: state.velocity.write});
        state.velocity.swap();

        me.pass({name: 'divergence', setup: set => me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 0}), target: state.divergence});

        me.pass({name: 'clear', setup: set => {
            me.bindTex({set, target: state.pressure.read, uniform: 'uSource', unit: 0});
            set('uValue', 0.8)
        }, target: state.pressure.write});
        state.pressure.swap();

        for (let i=0; i < 20; i++) {
            me.pass({name: 'pressure', setup: set => {
                me.bindTex({set, target: state.divergence, uniform: 'uDivergence', unit: 0});
                me.bindTex({set, target: state.pressure.read, uniform: 'uPressure', unit: 1})
            }, target: state.pressure.write});
            state.pressure.swap()
        }

        me.pass({name: 'gradient', setup: set => {
            me.bindTex({set, target: state.pressure.read, uniform: 'uPressure', unit: 0});
            me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 1})
        }, target: state.velocity.write});
        state.velocity.swap();

        me.pass({name: 'advect', setup: set => {
            me.bindTex({set, target: state.dye.read, uniform: 'uSource', unit: 0});
            me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 1});
            set('uAspect', aspect);
            set('uDissipation', 0.994 - settings.viscosity * 0.004);
            set('uDt', dt);
            set('uIsVelocity', 0.0);
            set('uPerturb', 0);
            set('uWind', settings.wind)
        }, target: state.dye.write});
        state.dye.swap();
        me.injectSmoke()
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

        if (me.glState && Math.abs(desiredSimH - me.glState.simH) > 12) {
            me.initGl()
        }

        me.renderFrame(performance.now(), false)
    }

    /**
     * @summary Uploads CPU fallback pixels into the display texture.
     * @protected
     */
    uploadFallback() {
        let me = this,
            gl = me.context;

        if (!gl || !me.cpu || !me.glState) {
            return
        }

        let pixels = me.cpu.renderPixels({light: me.theme === 'light', mode: me.settings.mode});

        gl.bindTexture(gl.TEXTURE_2D, me.glState.fallbackTex.texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, me.cpu.width, me.cpu.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    }

    /**
     * @summary Uploads the current obstacle mask texture.
     * @protected
     */
    uploadMask() {
        let me = this,
            gl = me.context;

        if (!gl || !me.glState) {
            return
        }

        let state = me.glState,
            mask  = FluidSolver.buildMask({
                angle  : me.settings.angle,
                height : state.simH,
                profile: me.settings.profile,
                shape  : me.settings.obstacle,
                width  : state.simW
            }),
            rgba  = new Uint8Array(state.simW * state.simH * 4);

        for (let i=0; i < mask.length; i++) {
            rgba[i * 4]     = mask[i];
            rgba[i * 4 + 3] = 255
        }

        gl.bindTexture(gl.TEXTURE_2D, state.mask.texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, state.simW, state.simH, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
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
