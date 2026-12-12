import AeroTelemetry                                                                   from './AeroTelemetry.mjs';
import Base                                                                            from '../../../../src/canvas/Base.mjs';
import FluidSolver                                                                     from './FluidSolver.mjs';
import {DEFAULT_SETTINGS}                                                              from '../settings.mjs';
import {SHADERS, bindGlTex, compileGlProgram, createGlPair, createGlTarget, runGlPass} from './cfdShaders.mjs';

const
    BLIT_H  = 420,
    BLIT_W  = 660,
    CPU_H   = 80,
    CPU_W   = 160,
    PROBE_H = 8,
    PROBE_W = 16,
    SIM_H   = 224,
    SIM_W   = 448,
    hasRaf  = typeof requestAnimationFrame === 'function';

/**
 * @summary Unified multi-window Canvas Worker CFD renderer for Aether Tunnel "Across the Desk" mode.
 *
 * Advances ONE shared WebGL2 Navier-Stokes simulation (with automatic CPU `FluidSolver` fallback)
 * spanning the desktop bounding box of all open CFD windows inside a single internal `OffscreenCanvas`,
 * renders each registered window's exact screen-space viewport slice via `uCropRect`, blits it onto that
 * window's 2D `OffscreenCanvas`, integrates primary-obstacle forces via {@link AeroTelemetry}, and samples
 * per-window downstream wake vorticity and velocity deficit directly from the solver field.
 *
 * @class Neo.examples.worker.aetherTunnel.canvas.DeskRenderer
 * @extends Neo.canvas.Base
 * @singleton
 */
class DeskRenderer extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.aetherTunnel.canvas.DeskRenderer'
         * @protected
         */
        className: 'Neo.examples.worker.aetherTunnel.canvas.DeskRenderer',
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'addSplat',
                'clearGraph',
                'getDeskTelemetry',
                'initGraph',
                'pause',
                'resetFlow',
                'resume',
                'setDeskState',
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
     * @member {Neo.examples.worker.aetherTunnel.canvas.FluidSolver|null} cpu=null
     * @protected
     */
    cpu = null
    /**
     * @member {OffscreenCanvas|null} cpuCanvas=null
     * @protected
     */
    cpuCanvas = null
    /**
     * @member {OffscreenCanvasRenderingContext2D|null} cpuCtx=null
     * @protected
     */
    cpuCtx = null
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
     * @member {Number} lastSampleMs=0
     * @protected
     */
    lastSampleMs = 0
    /**
     * @member {Object|null} lastTelemetry=null
     * @protected
     */
    lastTelemetry = null
    /**
     * @member {String} maskSignature=''
     * @protected
     */
    maskSignature = ''
    /**
     * @member {OffscreenCanvas|null} masterCanvas=null
     * @protected
     */
    masterCanvas = null
    /**
     * @member {WebGL2RenderingContext|null} masterGl=null
     * @protected
     */
    masterGl = null
    /**
     * @member {Object[]} obstacles=[]
     * @protected
     */
    obstacles = []
    /**
     * @member {Set<String>} pausedSurfaces
     * @protected
     */
    pausedSurfaces = new Set()
    /**
     * @member {Float32Array} probeBuf
     * @protected
     */
    probeBuf = new Float32Array(PROBE_W * PROBE_H * 4)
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
     * @member {Map<String, Object>} surfaces
     * @protected
     */
    surfaces = new Map()
    /**
     * @member {Neo.examples.worker.aetherTunnel.canvas.AeroTelemetry|null} telemetry=null
     * @protected
     */
    telemetry = null
    /**
     * @member {Object} windowMetrics
     * @protected
     */
    windowMetrics = {}
    /**
     * @member {Object} worldRect
     * @protected
     */
    worldRect = {height: 520, width: 1200, x: 0, y: 0}

    /**
     * @summary Queues a user dye and momentum stir at normalized unified world coordinates `[0..1]`.
     * @param {Object} data
     * @param {Number} [data.dx=0]
     * @param {Number} [data.dy=0]
     * @param {Number} data.x Normalized world x (`0` left .. `1` right)
     * @param {Number} data.y Normalized world y (`0` bottom .. `1` top)
     */
    addSplat(data) {
        if (typeof data?.x === 'number' && typeof data?.y === 'number') {
            this.splats.push(data)
        }
    }

    /**
     * @summary Binds a WebGL texture target to a texture unit and uniform.
     * @param {Object} opts
     * @param {Function} opts.set
     * @param {Object} opts.target
     * @param {String} opts.uniform
     * @param {Number} opts.unit
     * @protected
     */
    bindTex(opts) {
        bindGlTex(this.masterGl, opts)
    }

    /**
     * @summary Unregisters a closing desk surface and releases GPU resources once no surfaces remain.
     * @param {Object} [data={}]
     * @param {String} [data.canvasId]
     */
    clearGraph({canvasId}={}) {
        let me = this;

        if (canvasId) {
            let surface = me.surfaces.get(canvasId);

            me.pausedSurfaces.delete(canvasId);

            if (surface) {
                surface.waitGen++;
                me.resolveWaiters(surface, false);
                delete me.windowMetrics[surface.windowId];
                surface.canvas = null;
                surface.ctx    = null;
                me.surfaces.delete(canvasId)
            }
        } else {
            for (let surface of me.surfaces.values()) {
                surface.waitGen++;
                me.resolveWaiters(surface, false);
                surface.canvas = null;
                surface.ctx    = null
            }
            me.surfaces.clear();
            me.pausedSurfaces.clear();
            me.windowMetrics = {}
        }

        if (me.surfaces.size === 0) {
            me.stopLoop();
            me.releaseMaster()
        } else if (!me.hasUnpausedSurface()) {
            me.stopLoop()
        }
    }

    /**
     * @summary Compiles and links one GLSL program on the internal master WebGL2 context.
     * @param {WebGL2RenderingContext} gl
     * @param {String} fsSource
     * @returns {Object}
     * @protected
     */
    compile(gl, fsSource) {
        return compileGlProgram(gl, fsSource)
    }

    /**
     * @summary Computes the normalized UV crop rectangle `[ux0, uy0, uw, uh]` (y-up) for one window's `viewRect`.
     * @param {Object} viewRect
     * @param {Object} [worldRect=this.worldRect]
     * @returns {Number[]}
     */
    computeCropRect(viewRect, worldRect=this.worldRect) {
        let ww  = Math.max(1, worldRect.width),
            wh  = Math.max(1, worldRect.height),
            ux0 = (viewRect.x - worldRect.x) / ww,
            uw  = viewRect.width / ww,
            uh  = viewRect.height / wh,
            uy0 = 1 - ((viewRect.y + viewRect.height) - worldRect.y) / wh;

        return [ux0, uy0, uw, uh]
    }

    /**
     * @summary Computes downstream wake flow and vorticity metrics from a `16x8` RGBA `[p, u, v, solid]` probe buffer.
     * @param {Float32Array} probe
     * @param {Number}       [wind=1]
     * @returns {Object}
     */
    static computeWakeMetrics(probe, wind=1) {
        let speedSum = 0,
            uxSum    = 0,
            vySum    = 0,
            count    = 0,
            peakCurl = 0,
            curlSq   = 0,
            curlN    = 0,
            minRowUx = Infinity,
            maxRowUx = -Infinity;

        for (let row=0; row < PROBE_H; row++) {
            let rowUx = 0,
                rowN  = 0;

            for (let col=0; col < PROBE_W; col++) {
                let idx = (row * PROBE_W + col) * 4;

                if (probe[idx + 3] > 0.5) {
                    continue
                }

                let u = probe[idx + 1],
                    v = probe[idx + 2];

                speedSum += Math.hypot(u, v);
                uxSum    += u;
                vySum    += v;
                rowUx    += u;
                rowN++;
                count++
            }

            if (rowN > 0) {
                let meanRowU = rowUx / rowN;

                if (meanRowU < minRowUx) {
                    minRowUx = meanRowU
                }

                if (meanRowU > maxRowUx) {
                    maxRowUx = meanRowU
                }
            }
        }

        for (let row=1; row < PROBE_H - 1; row++) {
            for (let col=1; col < PROBE_W - 1; col++) {
                let idx = (row * PROBE_W + col) * 4;

                if (probe[idx + 3] > 0.5) {
                    continue
                }

                let vL   = probe[(row * PROBE_W + (col - 1)) * 4 + 2],
                    vR   = probe[(row * PROBE_W + (col + 1)) * 4 + 2],
                    uB   = probe[((row - 1) * PROBE_W + col) * 4 + 1],
                    uT   = probe[((row + 1) * PROBE_W + col) * 4 + 1],
                    curl = Math.abs((vR - vL) - (uT - uB)) * 0.5;

                if (curl > peakCurl) {
                    peakCurl = curl
                }

                curlSq += curl * curl;
                curlN++
            }
        }

        let meanSpd  = count > 0 ? speedSum / count : 0,
            meanUx   = count > 0 ? uxSum / count : 0,
            meanVy   = count > 0 ? vySum / count : 0,
            rmsCurl  = curlN > 0 ? Math.sqrt(curlSq / curlN) : 0,
            localRef = Math.max(0.25, Number.isFinite(maxRowUx) ? maxRowUx : (wind || 1)),
            shearDef = Number.isFinite(minRowUx) && Number.isFinite(maxRowUx) ? Math.max(0, (maxRowUx - minRowUx) / localRef) : 0,
            inWake   = peakCurl >= 0.12 || shearDef >= 0.12,
            regime   = peakCurl >= 0.25 || shearDef >= 0.22 ? 'Vortex Wake' : inWake ? 'Turbulent Slipstream' : 'Calm Laminar';

        return {
            flowAngleDeg   : Math.round(Math.atan2(meanVy, Math.max(0.05, meanUx)) * 180 / Math.PI),
            inWake,
            meanSpeed      : Number(meanSpd.toFixed(2)),
            peakCurl       : Number(peakCurl.toFixed(3)),
            regime,
            rmsCurl        : Number(rmsCurl.toFixed(3)),
            velocityDeficit: Number(shearDef.toFixed(2))
        }
    }

    /**
     * @summary Creates a ping-pong pair of half-float RGBA render targets.
     * @param {Object} opts
     * @returns {Object}
     * @protected
     */
    createPair(opts) {
        return createGlPair(opts)
    }

    /**
     * @summary Creates a render target texture and framebuffer on the internal master context.
     * @param {Object} opts
     * @returns {Object}
     * @protected
     */
    createTarget(opts) {
        return createGlTarget(opts)
    }

    /**
     * @summary Draws crisp Retina anti-aliased vector obstacles and responsive wake-sensor reticle overlays.
     * @param {Object} surface
     * @protected
     */
    drawOverlay(surface) {
        let me    = this,
            ctx   = surface.ctx,
            w     = surface.canvas?.width || 0,
            h     = surface.canvas?.height || 0,
            dpr   = surface.dpr || 1,
            light = me.theme === 'light',
            vr    = surface.viewRect || me.worldRect,
            wr    = me.worldRect;

        if (!ctx || w <= 0 || h <= 0) {
            return
        }

        ctx.save();

        // Crisp anti-aliased vector obstacles (exact analytical NACA airfoil & true 1:1 circular cylinder)
        let fillBody  = light ? '#14263a' : '#587494',
            strokeRim = light ? '#065f75' : '#38e8ff',
            sx        = w / Math.max(1, vr.width),
            sy        = h / Math.max(1, vr.height);

        for (let obs of me.obstacles) {
            let ox = (wr.x + obs.cx * wr.width - vr.x) * sx,
                oy = (wr.y + (1 - obs.cy) * wr.height - vr.y) * sy;

            if (obs.shape === 'cylinder') {
                let rad = (obs.radius ?? 0.07) * wr.height * sy;

                ctx.beginPath();
                ctx.arc(ox, oy, rad, 0, Math.PI * 2);
                ctx.fillStyle   = fillBody;
                ctx.fill();
                ctx.lineWidth   = 2 * dpr;
                ctx.strokeStyle = strokeRim;
                ctx.stroke()
            } else if (obs.shape !== 'venturi') {
                let chordPx = (obs.chord ?? 0.24) * wr.width * sx,
                    rad     = (obs.angle ?? 4) * Math.PI / 180,
                    prof    = obs.profile || '2412',
                    steps   = 40;

                ctx.save();
                ctx.translate(ox, oy);
                ctx.rotate(rad);
                ctx.beginPath();

                for (let i=0; i <= steps; i++) {
                    let s  = i / steps,
                        lx = (s - 0.5) * chordPx,
                        ly = -(FluidSolver.camber(prof, s) + FluidSolver.thickness(prof, s) * 0.5) * chordPx;

                    i === 0 ? ctx.moveTo(lx, ly) : ctx.lineTo(lx, ly)
                }

                for (let i=steps; i >= 0; i--) {
                    let s  = i / steps,
                        lx = (s - 0.5) * chordPx,
                        ly = -(FluidSolver.camber(prof, s) - FluidSolver.thickness(prof, s) * 0.5) * chordPx;

                    ctx.lineTo(lx, ly)
                }

                ctx.closePath();
                ctx.fillStyle   = fillBody;
                ctx.fill();
                ctx.lineWidth   = 1.8 * dpr;
                ctx.strokeStyle = strokeRim;
                ctx.stroke();
                ctx.restore()
            }
        }

        let metrics = me.windowMetrics[surface.windowId];

        if (surface.role === 'wake' && metrics) {
            let cx    = w * 0.5,
                cy    = h * 0.5,
                r     = Math.min(w, h) * 0.16,
                color = metrics.regime === 'Vortex Wake'
                    ? (light ? '#b42318' : '#fb7185')
                    : metrics.inWake
                        ? (light ? '#065f75' : '#2fd8ff')
                        : (light ? '#067647' : '#34d399'),
                curlFrac = Math.max(0.05, Math.min(1, (metrics.peakCurl || 0) / 0.5)),
                defFrac  = Math.max(0, Math.min(0.8, metrics.velocityDeficit || 0)),
                flowScale = Math.max(0.28, 1 - defFrac * 1.4),
                rad      = -(metrics.flowAngleDeg || 0) * Math.PI / 180,
                len      = r * 1.15 * flowScale;

            // Subtle contrast halo so reticle stays sharp over bright plumes
            ctx.fillStyle = light ? 'rgba(255, 253, 246, 0.32)' : 'rgba(5, 9, 18, 0.38)';
            ctx.beginPath();
            ctx.arc(cx, cy, r + 5 * dpr, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = color;
            ctx.lineWidth   = 1.4 * dpr;
            ctx.setLineDash([4 * dpr, 4 * dpr]);
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.stroke();
            ctx.setLineDash([]);

            // Outer curl-intensity arc gauge
            ctx.lineWidth = 3 * dpr;
            ctx.beginPath();
            ctx.arc(cx, cy, r + 4 * dpr, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * curlFrac);
            ctx.stroke();

            // Deficit-scaled velocity vector arrow (long in laminar flow, compressed in wake core)
            let x0 = cx - Math.cos(rad) * len * 0.45,
                y0 = cy - Math.sin(rad) * len * 0.45,
                x1 = cx + Math.cos(rad) * len * 0.72,
                y1 = cy + Math.sin(rad) * len * 0.72;

            ctx.lineWidth = 2 * dpr;
            ctx.beginPath();
            ctx.moveTo(x0, y0);
            ctx.lineTo(x1, y1);
            ctx.stroke();

            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(x1, y1, 3.2 * dpr, 0, Math.PI * 2);
            ctx.fill()
        }

        ctx.restore()
    }

    /**
     * @summary Ensures the internal WebGL2 simulation OffscreenCanvas (or CPU fallback) is initialized.
     * @protected
     */
    ensureMaster() {
        let me = this;

        if (me.glState || me.cpu) {
            return
        }

        if (!me.telemetry) {
            me.telemetry = Neo.create(AeroTelemetry)
        }

        let gl = null;

        if (typeof OffscreenCanvas === 'function') {
            me.masterCanvas = new OffscreenCanvas(BLIT_W, BLIT_H);
            gl = me.masterCanvas.getContext('webgl2', {
                alpha                : false,
                antialias            : false,
                depth                : false,
                powerPreference      : 'high-performance',
                preserveDrawingBuffer: true
            })
        }

        if (gl) {
            let ext    = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'),
                linear = gl.LINEAR;

            if (ext) {
                let test = me.createTarget({filter: gl.NEAREST, format: gl.RGBA, gl, height: 4, internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width: 4});

                gl.bindFramebuffer(gl.FRAMEBUFFER, test.fbo);

                if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
                    ext = null
                }

                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                gl.deleteFramebuffer(test.fbo);
                gl.deleteTexture(test.texture)
            }

            if (ext) {
                me.masterGl = gl;
                me.fallback = false;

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
                    curl      : me.createTarget({filter: linear, format: gl.RGBA, gl, height: SIM_H, internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width: SIM_W}),
                    divergence: me.createTarget({filter: gl.NEAREST, format: gl.RGBA, gl, height: SIM_H, internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width: SIM_W}),
                    dye       : me.createPair({filter: linear, gl, height: SIM_H, width: SIM_W}),
                    mask      : me.createTarget({filter: gl.NEAREST, format: gl.RGBA, gl, height: SIM_H, internalFormat: gl.RGBA8, type: gl.UNSIGNED_BYTE, width: SIM_W}),
                    pressure  : me.createPair({filter: gl.NEAREST, gl, height: SIM_H, width: SIM_W}),
                    probe     : me.createTarget({filter: gl.NEAREST, format: gl.RGBA, gl, height: PROBE_H, internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT, width: PROBE_W}),
                    programs  : {},
                    simH      : SIM_H,
                    simW      : SIM_W,
                    vao,
                    velocity  : me.createPair({filter: linear, gl, height: SIM_H, width: SIM_W})
                };

                Object.keys(SHADERS).forEach(name => {
                    me.glState.programs[name] = me.compile(gl, SHADERS[name])
                });

                me.uploadMask();
                me.resetFlow();
                return
            }
        }

        me.fallback = true;
        me.cpu      = Neo.create(FluidSolver, {height: CPU_H, width: CPU_W});

        if (typeof OffscreenCanvas === 'function') {
            me.cpuCanvas = new OffscreenCanvas(CPU_W, CPU_H);
            me.cpuCtx    = me.cpuCanvas.getContext('2d')
        }

        me.cpu.setObstacles(me.obstacles);
        me.resetFlow()
    }

    /**
     * @summary Returns the latest unified desk telemetry packet: primary aero forces, per-window wake metrics, and stats.
     * @returns {Object}
     */
    getDeskTelemetry() {
        let me = this;

        return {
            fallback        : me.fallback,
            fps             : Math.round(me.fps),
            primaryTelemetry: me.lastTelemetry,
            settingsRevision: me.settingsRevision,
            steps           : me.steps,
            surfaceCount    : me.surfaces.size,
            windowMetrics   : {...me.windowMetrics}
        }
    }

    /**
     * @summary Returns the physical desktop aspect ratio (`worldWidth / worldHeight`) so obstacles keep true circular proportions.
     * @returns {Number}
     * @protected
     */
    getWorldAspect() {
        let wr = this.worldRect;

        return Math.max(0.5, (wr?.width || 1200) / Math.max(1, wr?.height || 520))
    }

    /**
     * @summary Returns `true` when at least one registered desk surface is currently unpaused.
     * @returns {Boolean}
     * @protected
     */
    hasUnpausedSurface() {
        for (let surface of this.surfaces.values()) {
            if (!surface.paused) {
                return true
            }
        }

        return false
    }

    /**
     * @summary Registers a desk window's `OffscreenCanvas` surface and waits for transfer completion.
     * @param {Object} data
     * @param {String} data.canvasId
     * @param {String} data.windowId
     */
    initGraph({canvasId, windowId}) {
        let me      = this,
            surface = me.surfaces.get(canvasId);

        if (!surface) {
            surface = {
                canvas  : null,
                canvasId,
                ctx     : null,
                dpr     : 1,
                drawn   : false,
                paused  : me.pausedSurfaces.has(canvasId),
                role    : 'wake',
                viewRect: {...me.worldRect},
                waitGen : 0,
                waiters : [],
                windowId
            };
            me.surfaces.set(canvasId, surface)
        } else {
            me.pausedSurfaces.delete(canvasId);
            surface.paused   = false;
            surface.windowId = windowId;
            surface.waitGen++
        }

        me.waitForSurface(surface, surface.waitGen)
    }

    /**
     * @summary Injects smoke tracer ribbons at the unified domain inlet and immediately upstream of the primary intake obstacle.
     * @protected
     */
    injectSmoke() {
        let me     = this,
            colors = [[0.15, 0.75, 1.0], [0.95, 0.98, 1.0], [1.0, 0.35, 0.85]],
            intake = me.obstacles[0];

        if (me.fallback || !me.glState) {
            return
        }

        for (let i=0; i < 9; i++) {
            me.splatPass({pair: me.glState.dye, radius: 0.00035, value: colors[i % 3].map(v => v * 0.024), x: 0.015, y: 0.1 + i * 0.1})
        }

        if (intake && intake.cx > 0.08) {
            let leadX = Math.max(0.025, intake.cx - (intake.chord || 0.22) * 0.9),
                baseY = intake.cy ?? 0.5;

            for (let k=-3; k <= 3; k++) {
                let py = Math.max(0.05, Math.min(0.95, baseY + k * 0.036));

                me.splatPass({pair: me.glState.dye, radius: 0.00018, value: colors[(k + 3) % 3].map(v => v * 0.036), x: leadX, y: py})
            }
        }
    }

    /**
     * @summary Executes one fullscreen shader pass on the internal master WebGL2 context.
     * @param {Object} opts
     * @protected
     */
    pass({name, setup, target}) {
        let me = this;

        runGlPass({canvas: me.masterCanvas, gl: me.masterGl, name, setup, state: me.glState, target})
    }

    /**
     * @summary Pauses rendering for one desk surface (or all surfaces if omitted), stopping the loop only when all are paused.
     * @param {Object} [data={}]
     * @param {String} [data.canvasId]
     * @param {String} [data.windowId]
     */
    pause({canvasId, windowId}={}) {
        let me = this;

        if (canvasId) {
            me.pausedSurfaces.add(canvasId);
            let surface = me.surfaces.get(canvasId);
            if (surface) {
                surface.paused = true
            }
        } else if (windowId) {
            for (let surface of me.surfaces.values()) {
                if (surface.windowId === windowId) {
                    surface.paused = true;
                    me.pausedSurfaces.add(surface.canvasId)
                }
            }
        } else {
            for (let surface of me.surfaces.values()) {
                surface.paused = true;
                me.pausedSurfaces.add(surface.canvasId)
            }
        }

        if (!me.hasUnpausedSurface()) {
            me.stopLoop()
        }
    }

    /**
     * @summary Releases internal master WebGL2 and CPU fallback resources.
     * @protected
     */
    releaseMaster() {
        let me    = this,
            gl    = me.masterGl,
            state = me.glState;

        if (gl && state) {
            [state.curl, state.divergence, state.mask, state.probe, state.dye?.read, state.dye?.write,
                state.pressure?.read, state.pressure?.write, state.velocity?.read, state.velocity?.write
            ].filter(Boolean).forEach(target => {
                gl.deleteFramebuffer(target.fbo);
                gl.deleteTexture(target.texture)
            });
            Object.values(state.programs || {}).forEach(program => gl.deleteProgram(program.prog));
            state.buf && gl.deleteBuffer(state.buf);
            state.vao && gl.deleteVertexArray(state.vao)
        }

        me.set({
            cpu          : null,
            cpuCanvas    : null,
            cpuCtx       : null,
            glState      : null,
            lastTelemetry: null,
            maskSignature: '',
            masterCanvas : null,
            masterGl     : null
        })
    }

    /**
     * @summary Advances the unified fluid solver and blits each registered unpaused window's exact screen slice.
     * @param {Number}  now
     * @param {Boolean} [advance=true]
     * @protected
     */
    renderFrame(now, advance=true) {
        let me = this;

        if (Neo.currentWorker?.canvasWindowMap) {
            let stale = [];

            for (let [id, surface] of me.surfaces) {
                if (surface.canvas && !Neo.currentWorker.canvasWindowMap[id]?.[surface.windowId]) {
                    stale.push(id)
                }
            }

            for (let id of stale) {
                me.clearGraph({canvasId: id})
            }
        }

        if (!me.hasUnpausedSurface()) {
            me.stopLoop();
            return
        }

        me.ensureMaster();

        let dt = me.lastFrameMs ? Math.min(0.032, Math.max(0.008, (now - me.lastFrameMs) / 1000)) : 0.016;

        me.lastFrameMs = now;
        me.fps         = me.fps ? me.fps * 0.9 + (1 / dt) * 0.1 : 1 / dt;

        if (advance) {
            if (me.fallback) {
                me.stepCpu(dt)
            } else {
                me.stepGpu(dt)
            }
            me.steps++
        }

        if (now - me.lastSampleMs >= 140 || !me.lastTelemetry || me.lastTelemetry.settingsRevision !== me.settingsRevision) {
            me.sampleDeskTelemetry(now)
        }

        let modes = {pressure: 3, smoke: 0, velocity: 2, vorticity: 1};

        if (me.fallback && me.cpu && me.cpuCtx) {
            let pixels = me.cpu.renderPixels({light: me.theme === 'light', mode: me.settings.mode}),
                img    = me.cpuCtx.createImageData(me.cpu.width, me.cpu.height);

            img.data.set(pixels);
            me.cpuCtx.putImageData(img, 0, 0)
        }

        for (let surface of me.surfaces.values()) {
            if (!surface.ctx || !surface.canvas || surface.paused) {
                continue
            }

            let vr  = surface.viewRect || me.worldRect,
                dpr = Math.min(2, Math.max(1, surface.dpr || 1)),
                pxW = Math.max(1, Math.round(vr.width  * dpr)),
                pxH = Math.max(1, Math.round(vr.height * dpr));

            if (surface.canvas.width !== pxW || surface.canvas.height !== pxH) {
                surface.canvas.width  = pxW;
                surface.canvas.height = pxH
            }

            let crop = me.computeCropRect(vr);

            if (me.fallback && me.cpuCanvas) {
                let ww = Math.max(1, me.worldRect.width),
                    wh = Math.max(1, me.worldRect.height),
                    sx = ((vr.x - me.worldRect.x) / ww) * me.cpuCanvas.width,
                    sy = ((vr.y - me.worldRect.y) / wh) * me.cpuCanvas.height,
                    sw = (vr.width / ww) * me.cpuCanvas.width,
                    sh = (vr.height / wh) * me.cpuCanvas.height;

                surface.ctx.fillStyle = me.theme === 'light' ? '#f3efe4' : '#050912';
                surface.ctx.fillRect(0, 0, pxW, pxH);
                surface.ctx.drawImage(me.cpuCanvas, sx, sy, sw, sh, 0, 0, pxW, pxH)
            } else if (me.glState && me.masterCanvas) {
                me.pass({name: 'display', setup: set => {
                    me.bindTex({set, target: me.glState.dye.read,      uniform: 'uFallback', unit: 0});
                    me.bindTex({set, target: me.glState.curl,          uniform: 'uCurl',     unit: 1});
                    me.bindTex({set, target: me.glState.dye.read,      uniform: 'uDye',      unit: 2});
                    me.bindTex({set, target: me.glState.pressure.read, uniform: 'uPressure', unit: 3});
                    me.bindTex({set, target: me.glState.velocity.read, uniform: 'uVelocity', unit: 4});
                    set('uCropRect', crop);
                    set('uHideSolid', 1.0);
                    set('uLight', me.theme === 'light' ? 1 : 0.0);
                    set('uMode', modes[me.settings.mode] ?? 0.0);
                    set('uTime', now / 1000)
                }, target: null});

                surface.ctx.drawImage(
                    me.masterCanvas,
                    0, 0, me.masterCanvas.width, me.masterCanvas.height,
                    0, 0, pxW, pxH
                )
            }

            me.drawOverlay(surface);
            surface.drawn = true;
            me.resolveWaiters(surface, true)
        }

        me.frames++
    }

    /**
     * @summary Clears flow velocity, pressure, and smoke across the unified desktop field and seeds initial streamlines.
     */
    resetFlow() {
        let me    = this,
            gl    = me.masterGl,
            state = me.glState;

        me.steps = 0;
        me.telemetry?.reset(false);

        if (me.fallback) {
            if (me.cpu) {
                me.cpu.reset(me.settings.wind);

                for (let i=0; i < 4; i++) {
                    me.stepCpu(0.016)
                }
            }
            return
        }

        if (!gl || !state) {
            return
        }

        [state.curl, state.divergence, state.dye.read, state.dye.write,
         state.pressure.read, state.pressure.write].forEach(target => {
            gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
            gl.viewport(0, 0, target.width, target.height);
            gl.clearColor(0, 0, 0, 1);
            gl.clear(gl.COLOR_BUFFER_BIT)
        });

        [state.velocity.read, state.velocity.write].forEach(target => {
            gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
            gl.viewport(0, 0, target.width, target.height);
            gl.clearColor(me.settings.wind, 0, 0, 1);
            gl.clear(gl.COLOR_BUFFER_BIT)
        });

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);

        let colors = [[0.15, 0.75, 1.0], [0.95, 0.98, 1.0], [1.0, 0.35, 0.85]];

        for (let i=0; i < 9; i++) {
            for (let x=0.03; x < 0.96; x += 0.025) {
                me.splatPass({pair: state.dye, radius: 0.0005, value: colors[i % 3].map(v => v * 0.022), x, y: 0.1 + i * 0.1})
            }
        }

        for (let i=0; i < 4; i++) {
            me.stepGpu(0.016)
        }
    }

    /**
     * @summary Resolves all pending `whenDrawn` promises for a surface.
     * @param {Object}  surface
     * @param {Boolean} result
     * @protected
     */
    resolveWaiters(surface, result) {
        if (!surface?.waiters?.length) {
            return
        }

        let pending = surface.waiters.splice(0);

        for (let resolve of pending) {
            resolve(result)
        }
    }

    /**
     * @summary Resumes rendering for one desk surface (or all surfaces if omitted) and restarts the loop when active.
     * @param {Object} [data={}]
     * @param {String} [data.canvasId]
     * @param {String} [data.windowId]
     */
    resume({canvasId, windowId}={}) {
        let me = this;

        if (canvasId) {
            me.pausedSurfaces.delete(canvasId);
            let surface = me.surfaces.get(canvasId);
            if (surface) {
                surface.paused = false
            }
        } else if (windowId) {
            for (let surface of me.surfaces.values()) {
                if (surface.windowId === windowId) {
                    surface.paused = false;
                    me.pausedSurfaces.delete(surface.canvasId)
                }
            }
        } else {
            me.pausedSurfaces.clear();
            for (let surface of me.surfaces.values()) {
                surface.paused = false
            }
        }

        if (me.hasUnpausedSurface()) {
            me.startLoop()
        }
    }

    /**
     * @summary Executes the GPU `probe` pass over a Window-1-local ROI mapped through `crop` into unified world UV space.
     * @param {Number[]} crop     `[ux0, uy0, uw, uh]`
     * @param {Number[]} localRoi `[x0, y0, x1, y1]` inside Window 1
     * @protected
     */
    runLocalProbe(crop, localRoi) {
        let me       = this,
            worldRoi = [
                Math.max(0,    Math.min(0.99, crop[0] + localRoi[0] * crop[2])),
                Math.max(0,    Math.min(0.99, crop[1] + localRoi[1] * crop[3])),
                Math.max(0.01, Math.min(1,    crop[0] + localRoi[2] * crop[2])),
                Math.max(0.01, Math.min(1,    crop[1] + localRoi[3] * crop[3]))
            ];

        me.pass({name: 'probe', setup: set => {
            me.bindTex({set, target: me.glState.pressure.read, uniform: 'uPressure', unit: 0});
            me.bindTex({set, target: me.glState.velocity.read, uniform: 'uVelocity', unit: 1});
            set('uRoi', worldRoi)
        }, target: me.glState.probe})
    }

    /**
     * @summary Samples primary obstacle aero forces and every registered window's local wake readout.
     * @param {Number} now
     * @protected
     */
    sampleDeskTelemetry(now) {
        let me            = this,
            intakeSurface = null;

        me.lastSampleMs = now;

        for (let surface of me.surfaces.values()) {
            let crop = me.computeCropRect(surface.viewRect || me.worldRect),
                roi  = [
                    Math.max(0.01, Math.min(0.99, crop[0])),
                    Math.max(0.01, Math.min(0.99, crop[1])),
                    Math.max(0.02, Math.min(1,    crop[0] + crop[2])),
                    Math.max(0.02, Math.min(1,    crop[1] + crop[3]))
                ],
                probe = me.sampleRoiProbe(roi);

            if (probe) {
                me.windowMetrics[surface.windowId] = {
                    ...DeskRenderer.computeWakeMetrics(probe, me.settings.wind),
                    cropRect: crop,
                    role    : surface.role
                }
            }

            if (surface.role === 'intake' && !intakeSurface) {
                intakeSurface = surface
            }
        }

        if (intakeSurface && me.telemetry) {
            let crop       = me.computeCropRect(intakeSurface.viewRect || me.worldRect),
                cpuAdapter = me.fallback && me.cpu ? {
                    pressure: me.cpu.pressure,
                    u       : me.cpu.u,
                    v       : me.cpu.v,
                    sample({field, x, y}) {
                        return me.cpu.sample({
                            field,
                            x: crop[0] + x * crop[2],
                            y: crop[1] + y * crop[3]
                        })
                    }
                } : null;

            me.lastTelemetry = me.telemetry.sample({
                cpu             : cpuAdapter,
                fallback        : me.fallback,
                force           : true,
                gl              : me.masterGl,
                glState         : me.glState,
                now,
                runProbe        : me.fallback ? null : localRoi => me.runLocalProbe(crop, localRoi),
                settings        : me.settings,
                settingsRevision: me.settingsRevision
            })
        }
    }

    /**
     * @summary Reads a `16x8` RGBA probe grid over normalized world ROI `[x0, y0, x1, y1]` (y-up) from WebGL2 or CPU.
     * @param {Number[]} roi
     * @returns {Float32Array|null}
     * @protected
     */
    sampleRoiProbe(roi) {
        let me = this;

        if (!me.fallback && me.masterGl && me.glState?.probe) {
            let gl = me.masterGl;

            me.pass({name: 'probe', setup: set => {
                me.bindTex({set, target: me.glState.pressure.read, uniform: 'uPressure', unit: 0});
                me.bindTex({set, target: me.glState.velocity.read, uniform: 'uVelocity', unit: 1});
                set('uRoi', roi)
            }, target: me.glState.probe});

            gl.bindFramebuffer(gl.FRAMEBUFFER, me.glState.probe.fbo);

            try {
                gl.readPixels(0, 0, PROBE_W, PROBE_H, gl.RGBA, gl.FLOAT, me.probeBuf);
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                return me.probeBuf
            } catch {
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                return null
            }
        }

        if (me.cpu) {
            let cpu = me.cpu,
                buf = me.probeBuf,
                x0  = roi[0],
                y0  = roi[1],
                dx  = roi[2] - roi[0],
                dy  = roi[3] - roi[1];

            for (let row=0; row < PROBE_H; row++) {
                let y = Math.max(0, Math.min(1, y0 + ((row + 0.5) / PROBE_H) * dy));

                for (let col=0; col < PROBE_W; col++) {
                    let x   = Math.max(0, Math.min(1, x0 + ((col + 0.5) / PROBE_W) * dx)),
                        idx = (row * PROBE_W + col) * 4,
                        gx  = Math.max(0, Math.min(cpu.width - 1, Math.floor(x * cpu.width))),
                        gy  = Math.max(0, Math.min(cpu.height - 1, Math.floor((1 - y) * cpu.height)));

                    buf[idx]     = cpu.sample({field: cpu.pressure, x, y});
                    buf[idx + 1] = cpu.sample({field: cpu.u, x, y});
                    buf[idx + 2] = cpu.sample({field: cpu.v, x, y});
                    buf[idx + 3] = cpu.mask[gy * cpu.width + gx] ? 1 : 0
                }
            }

            return buf
        }

        return null
    }

    /**
     * @summary Applies unified desk geometry, positioned obstacles, and settings from `DeskCoordinator`.
     * @param {Object} data
     * @param {Object[]} [data.obstacles]
     * @param {Object}   [data.settings]
     * @param {Number}   [data.settingsRevision]
     * @param {Object[]} [data.surfaces]
     * @param {Object}   [data.worldRect]
     */
    setDeskState({obstacles, settings, settingsRevision, surfaces, worldRect}={}) {
        let me = this;

        if (worldRect) {
            me.worldRect = {...worldRect}
        }

        if (settings) {
            let prev = me.settings;

            me.settings = {...me.settings, ...settings};

            if (typeof settingsRevision === 'number') {
                me.settingsRevision = settingsRevision
            }

            if (prev.obstacle !== me.settings.obstacle || prev.profile !== me.settings.profile) {
                me.telemetry?.reset(true)
            }
        }

        if (Array.isArray(surfaces)) {
            for (let item of surfaces) {
                let surface = me.surfaces.get(item.canvasId);

                if (surface) {
                    surface.dpr      = item.dpr || surface.dpr;
                    surface.role     = item.role || surface.role;
                    surface.viewRect = item.viewRect ? {...item.viewRect} : surface.viewRect
                }
            }
        }

        if (Array.isArray(obstacles)) {
            me.obstacles = obstacles.map(o => ({...o}));
            let sig = `${me.getWorldAspect().toFixed(3)}:${JSON.stringify(me.obstacles)}`;

            if (sig !== me.maskSignature) {
                me.maskSignature = sig;
                me.uploadMask()
            }
        }

        if (me.hasUnpausedSurface()) {
            me.startLoop()
        }
    }

    /**
     * @summary Updates aerodynamic settings cleanly from the primary window HUD.
     * @param {Object} patch
     */
    setSettings(patch={}) {
        let me   = this,
            prev = me.settings;

        me.settings = {...me.settings, ...patch};

        if (typeof patch.settingsRevision === 'number') {
            me.settingsRevision = patch.settingsRevision
        }

        if (prev.obstacle !== me.settings.obstacle || prev.profile !== me.settings.profile) {
            me.telemetry?.reset(true)
        }
    }

    /**
     * @summary Updates active visual theme (`'dark'` or `'light'`), accepting both object `{theme}` and scalar forms.
     * @param {Object|String} data
     */
    setTheme(data) {
        let raw = Neo.isObject(data) ? data.theme : data;

        this.theme = raw === 'light' || raw === 'neo-theme-neo-light' ? 'light' : 'dark'
    }

    /**
     * @summary Adds a Gaussian splat into a ping-pong GPU render target.
     * @param {Object} opts
     * @protected
     */
    splatPass({pair, radius, value, x, y}) {
        let me = this;

        me.pass({name: 'splat', setup: set => {
            me.bindTex({set, target: pair.read, uniform: 'uSource', unit: 0});
            set('uAspect', me.getWorldAspect());
            set('uPoint', [x, y]);
            set('uRadius', radius);
            set('uValue', value)
        }, target: pair.write});
        pair.swap()
    }

    /**
     * @summary Starts the single unified Canvas Worker animation loop when at least one unpaused surface exists.
     * @protected
     */
    startLoop() {
        let me = this;

        if (me.running || !me.hasUnpausedSurface()) {
            return
        }

        me.running     = true;
        me.lastFrameMs = 0;

        let tick = now => {
            if (!me.running) {
                return
            }

            me.renderFrame(now, true);

            if (me.running && me.hasUnpausedSurface()) {
                me.rafId = hasRaf ? requestAnimationFrame(tick) : setTimeout(() => tick(performance.now()), 16)
            } else {
                me.running = false;
                me.rafId   = 0
            }
        };

        me.rafId = hasRaf ? requestAnimationFrame(tick) : setTimeout(() => tick(performance.now()), 16)
    }

    /**
     * @summary Advances the CPU fallback solver one step.
     * @param {Number} dt
     * @protected
     */
    stepCpu(dt) {
        let me = this;

        while (me.splats.length) {
            let s = me.splats.shift();

            me.cpu.addSplat({amount: 1.1, dx: s.dx, dy: s.dy, radius: 0.03, x: s.x, y: s.y})
        }

        me.cpu.step({
            dt,
            viscosity: me.settings.viscosity,
            vorticity: me.settings.vorticity,
            wind     : me.settings.wind
        })
    }

    /**
     * @summary Advances the unified WebGL2 Navier-Stokes simulation one frame.
     * @param {Number} dt
     * @protected
     */
    stepGpu(dt) {
        let me      = this,
            state   = me.glState,
            aspect  = me.getWorldAspect(),
            keep    = 1 - me.settings.viscosity * 0.001,
            hasCyl  = me.obstacles.some(o => o.shape === 'cylinder'),
            perturb = hasCyl && me.steps <= 300 ? Math.sin(me.steps * 0.035) * me.settings.wind * 0.1 : 0;

        me.injectSmoke();

        while (me.splats.length) {
            let s = me.splats.shift();

            me.splatPass({pair: state.velocity, radius: 0.0014, value: [s.dx, s.dy, 0], x: s.x, y: s.y});
            me.splatPass({pair: state.dye,      radius: 0.0018, value: [0.35, 0.95, 1.0], x: s.x, y: s.y})
        }

        me.pass({name: 'curl', setup: set => me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 0}), target: state.curl});
        me.pass({name: 'vorticity', setup: set => {
            me.bindTex({set, target: state.curl,          uniform: 'uCurl',     unit: 0});
            me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 1});
            set('uDt', dt);
            set('uStrength', me.settings.vorticity)
        }, target: state.velocity.write});
        state.velocity.swap();

        me.pass({name: 'divergence', setup: set => me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 0}), target: state.divergence});
        me.pass({name: 'clear', setup: set => {
            me.bindTex({set, target: state.pressure.read, uniform: 'uSource', unit: 0});
            set('uValue', 0.8)
        }, target: state.pressure.write});
        state.pressure.swap();

        for (let i=0; i < 18; i++) {
            me.pass({name: 'pressure', setup: set => {
                me.bindTex({set, target: state.divergence,    uniform: 'uDivergence', unit: 0});
                me.bindTex({set, target: state.pressure.read, uniform: 'uPressure',   unit: 1})
            }, target: state.pressure.write});
            state.pressure.swap()
        }

        me.pass({name: 'gradient', setup: set => {
            me.bindTex({set, target: state.pressure.read, uniform: 'uPressure', unit: 0});
            me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 1})
        }, target: state.velocity.write});
        state.velocity.swap();

        me.pass({name: 'advect', setup: set => {
            me.bindTex({set, target: state.velocity.read, uniform: 'uSource',   unit: 0});
            me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 1});
            set('uAspect', aspect);
            set('uDissipation', keep);
            set('uDt', dt);
            set('uIsVelocity', 1);
            set('uPerturb', perturb);
            set('uWind', me.settings.wind)
        }, target: state.velocity.write});
        state.velocity.swap();

        me.pass({name: 'advect', setup: set => {
            me.bindTex({set, target: state.dye.read,      uniform: 'uSource',   unit: 0});
            me.bindTex({set, target: state.velocity.read, uniform: 'uVelocity', unit: 1});
            set('uAspect', aspect);
            set('uDissipation', 0.9985);
            set('uDt', dt);
            set('uIsVelocity', 0);
            set('uPerturb', 0);
            set('uWind', me.settings.wind)
        }, target: state.dye.write});
        state.dye.swap()
    }

    /**
     * @summary Stops the active animation loop cleanly.
     * @protected
     */
    stopLoop() {
        let me = this;

        me.running = false;

        if (me.rafId) {
            hasRaf ? cancelAnimationFrame(me.rafId) : clearTimeout(me.rafId);
            me.rafId = 0
        }
    }

    /**
     * @summary Handles pointer state forwarded by `SharedCanvas`.
     */
    updateMouseState() {}

    /**
     * @summary Records a desk surface's latest CSS dimensions and DPR forwarded by `SharedCanvas`.
     * @param {Object} [data={}]
     * @param {String} [data.canvasId]
     * @param {Number} [data.devicePixelRatio=1]
     * @param {Number} [data.height]
     * @param {Number} [data.width]
     */
    updateSize({canvasId, devicePixelRatio=1, height, width}={}) {
        let surface = canvasId ? this.surfaces.get(canvasId) : null;

        if (!surface || !width || !height) {
            return
        }

        surface.dpr      = Math.min(devicePixelRatio || 1, 2);
        surface.viewRect = {
            ...surface.viewRect,
            height: Math.round(height),
            width : Math.round(width)
        }
    }

    /**
     * @summary Uploads the multi-obstacle solid mask to the master GPU texture or CPU solver.
     * @protected
     */
    uploadMask() {
        let me = this;

        if (me.fallback) {
            me.cpu?.setObstacles(me.obstacles, me.getWorldAspect());
            return
        }

        let gl    = me.masterGl,
            state = me.glState;

        if (!gl || !state) {
            return
        }

        let mask = FluidSolver.buildMultiMask({aspect: me.getWorldAspect(), height: state.simH, obstacles: me.obstacles, width: state.simW}),
            rgba = new Uint8Array(state.simW * state.simH * 4);

        for (let i=0; i < mask.length; i++) {
            let v = mask[i];

            rgba[i * 4]     = v;
            rgba[i * 4 + 1] = v;
            rgba[i * 4 + 2] = v;
            rgba[i * 4 + 3] = 255
        }

        gl.bindTexture(gl.TEXTURE_2D, state.mask.texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, state.simW, state.simH, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    }

    /**
     * @summary Polls `canvasWindowMap` until a desk window's `OffscreenCanvas` arrives and binds its 2D context.
     * @param {Object} surface
     * @param {Number} gen
     * @protected
     */
    waitForSurface(surface, gen) {
        let me = this;

        if (surface.waitGen !== gen || me.surfaces.get(surface.canvasId) !== surface) {
            return
        }

        let canvas = Neo.currentWorker?.canvasWindowMap?.[surface.canvasId]?.[surface.windowId];

        if (canvas) {
            surface.canvas = canvas;
            surface.ctx    = canvas.getContext('2d', {alpha: false});
            me.ensureMaster();
            me.startLoop();
            return
        }

        setTimeout(() => me.waitForSurface(surface, gen), 40)
    }

    /**
     * @summary Resolves once the requested desk surface has painted at least one frame.
     * @param {Object} [data={}]
     * @param {String} [data.canvasId]
     * @returns {Promise<Boolean>}
     */
    whenDrawn({canvasId}={}) {
        let surface = this.surfaces.get(canvasId);

        if (!surface) {
            return Promise.resolve(false)
        }

        if (surface.drawn) {
            return Promise.resolve(true)
        }

        return new Promise(resolve => surface.waiters.push(resolve))
    }
}

export default Neo.setupClass(DeskRenderer);
