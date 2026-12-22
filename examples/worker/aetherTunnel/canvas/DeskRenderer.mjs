import AeroTelemetry      from './AeroTelemetry.mjs';
import Base               from '../../../../src/canvas/Base.mjs';
import FluidSolver        from './FluidSolver.mjs';
import GpuFluidSolver     from './GpuFluidSolver.mjs';
import {DEFAULT_SETTINGS} from '../settings.mjs';

const
    BLIT_H          = 420,
    BLIT_W          = 660,
    CPU_H           = 80,
    CPU_W           = 160,
    DESK_SMOKE_FADE = 0.9985,
    PROBE_H         = 8,
    PROBE_W         = 16,
    RIBBON_STEP_PX  = 48,
    SIM_H           = 224,
    SIM_W           = 448,
    SMOKE_COLORS    = [[0.15, 0.75, 1.0], [0.95, 0.98, 1.0], [1.0, 0.35, 0.85]],
    hasRaf          = typeof requestAnimationFrame === 'function';

/**
 * @summary Unified multi-window Canvas Worker CFD renderer for Aether Tunnel "Across the Desk" mode.
 *
 * Advances ONE shared {@link Neo.examples.worker.aetherTunnel.canvas.GpuFluidSolver} (with automatic CPU
 * {@link Neo.examples.worker.aetherTunnel.canvas.FluidSolver} fallback) spanning the desktop bounding box
 * of all open CFD windows inside a single internal `OffscreenCanvas`, remaps in-flight velocity/dye/pressure
 * across desktop bounds changes so wakes stay fixed in screen space, blits each window's exact viewport
 * slice onto its 2D `OffscreenCanvas`, draws crisp anti-aliased obstacle and wake-reticle overlays, and
 * samples primary force telemetry plus per-window wake metrics directly from the solver field.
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
     * @member {Neo.examples.worker.aetherTunnel.canvas.GpuFluidSolver|null} gpuSolver=null
     * @protected
     */
    gpuSolver = null
    /**
     * True once `setDeskState()` has established a real desktop `worldRect` (subsequent changes remap fields).
     * @member {Boolean} hasWorldRect=false
     * @protected
     */
    hasWorldRect = false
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
     * @summary Applies queued pointer stirs to the unified GPU solver.
     * @protected
     */
    applyGpuSplats() {
        let me     = this,
            state  = me.gpuSolver?.state,
            aspect = me.getWorldAspect();

        if (!state || !me.splats.length) {
            return
        }

        while (me.splats.length) {
            let s = me.splats.shift();

            me.gpuSolver.splat({aspect, pair: state.velocity, radius: 0.0014, value: [s.dx, s.dy, 0], x: s.x, y: s.y});
            me.gpuSolver.splat({aspect, pair: state.dye,      radius: 0.0018, value: [0.35, 0.95, 1.0], x: s.x, y: s.y})
        }
    }

    /**
     * @summary Unregisters a closing desk surface and releases GPU/CPU resources once no surfaces remain.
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
     * @summary Computes desktop-anchored normalized smoke ribbon Y coordinates so expanding `worldRect` never shifts inlet lines.
     * @returns {Array<{colorIdx: Number, y: Number}>}
     * @protected
     */
    computeSmokeInlets() {
        let me     = this,
            wr     = me.worldRect,
            wh     = Math.max(1, wr.height),
            intake = null;

        for (let surface of me.surfaces.values()) {
            if (surface.role === 'intake') {
                intake = surface;
                break
            }
        }

        let anchorY = intake?.viewRect
                ? intake.viewRect.y + intake.viewRect.height * 0.5
                : me.obstacles[0]
                    ? wr.y + (1 - (me.obstacles[0].cy ?? 0.5)) * wh
                    : wr.y + wh * 0.5,
            minK    = Math.ceil((wr.y + 16 - anchorY) / RIBBON_STEP_PX),
            maxK    = Math.floor((wr.y + wh - 16 - anchorY) / RIBBON_STEP_PX),
            inlets  = [];

        for (let k = minK; k <= maxK; k++) {
            let yPx = anchorY + k * RIBBON_STEP_PX,
                ny  = 1 - (yPx - wr.y) / wh;

            if (ny > 0 && ny < 1) {
                inlets.push({
                    colorIdx: ((k % 3) + 3) % 3,
                    y       : ny
                })
            }
        }

        return inlets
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
     * @summary Draws crisp Retina anti-aliased vector obstacles (airfoil, cylinder, Venturi nozzle) and wake-sensor reticle overlays.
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

        let fillBody  = light ? '#14263a' : '#587494',
            strokeRim = light ? '#065f75' : '#38e8ff',
            sx        = w / Math.max(1, vr.width),
            sy        = h / Math.max(1, vr.height),
            toPxX     = nx => (wr.x + nx * wr.width - vr.x) * sx,
            toPxY     = ny => (wr.y + (1 - ny) * wr.height - vr.y) * sy;

        for (let obs of me.obstacles) {
            let ox = toPxX(obs.cx),
                oy = toPxY(obs.cy);

            if (obs.shape === 'cylinder') {
                let rad = (obs.radius ?? 0.07) * wr.height * sy;

                ctx.beginPath();
                ctx.arc(ox, oy, rad, 0, Math.PI * 2);
                ctx.fillStyle   = fillBody;
                ctx.fill();
                ctx.lineWidth   = 2 * dpr;
                ctx.strokeStyle = strokeRim;
                ctx.stroke()
            } else if (obs.shape === 'venturi') {
                let span  = obs.spanX ?? 0.17,
                    halfY = obs.halfY ?? 0.45,
                    maxDx = span * 2.4,
                    steps = 48,
                    xMin  = obs.cx - maxDx,
                    xMax  = obs.cx + maxDx;

                for (let sign of [1, -1]) {
                    ctx.beginPath();
                    ctx.moveTo(toPxX(xMin), toPxY(obs.cy + sign * halfY));
                    ctx.lineTo(toPxX(xMax), toPxY(obs.cy + sign * halfY));

                    for (let i = steps; i >= 0; i--) {
                        let nx       = xMin + (xMax - xMin) * (i / steps),
                            throat   = Math.exp(-Math.pow((nx - obs.cx) / span, 2)),
                            openHalf = halfY * (0.5 - 0.27 * throat);

                        ctx.lineTo(toPxX(nx), toPxY(obs.cy + sign * openHalf))
                    }

                    ctx.closePath();
                    ctx.fillStyle   = fillBody;
                    ctx.fill();
                    ctx.lineWidth   = 1.8 * dpr;
                    ctx.strokeStyle = strokeRim;
                    ctx.stroke()
                }
            } else {
                let chordPx = (obs.chord ?? 0.24) * wr.width * sx,
                    rad     = (obs.angle ?? 4) * Math.PI / 180,
                    prof    = obs.profile || '2412',
                    steps   = 44;

                ctx.save();
                ctx.translate(ox, oy);
                ctx.rotate(rad);
                ctx.beginPath();

                for (let i = 0; i <= steps; i++) {
                    let s  = 0.5 * (1 - Math.cos(Math.PI * i / steps)),
                        lx = (s - 0.5) * chordPx,
                        ly = -(FluidSolver.camber(prof, s) + FluidSolver.thickness(prof, s) * 0.5) * chordPx;

                    i === 0 ? ctx.moveTo(lx, ly) : ctx.lineTo(lx, ly)
                }

                for (let i = steps; i >= 0; i--) {
                    let s  = 0.5 * (1 - Math.cos(Math.PI * i / steps)),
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
                curlFrac  = Math.max(0.05, Math.min(1, (metrics.peakCurl || 0) / 0.5)),
                defFrac   = Math.max(0, Math.min(0.8, metrics.velocityDeficit || 0)),
                flowScale = Math.max(0.28, 1 - defFrac * 1.4),
                rad       = -(metrics.flowAngleDeg || 0) * Math.PI / 180,
                len       = r * 1.15 * flowScale;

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

            ctx.lineWidth = 3 * dpr;
            ctx.beginPath();
            ctx.arc(cx, cy, r + 4 * dpr, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * curlFrac);
            ctx.stroke();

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
     * @summary Ensures the internal WebGL2 `GpuFluidSolver` (or CPU fallback) is initialized.
     * @protected
     */
    ensureMaster() {
        let me = this;

        if (me.gpuSolver?.state || me.cpu) {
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
            let solver = Neo.create(GpuFluidSolver, {
                canvas         : me.masterCanvas,
                gl,
                withFallbackTex: false
            });

            if (solver.setup({simH: SIM_H, simW: SIM_W})) {
                me.set({fallback: false, gpuSolver: solver, masterGl: gl});
                me.uploadMask();
                me.resetFlow();
                return
            }

            solver.destroy()
        }

        me.fallback = true;
        me.cpu      = Neo.create(FluidSolver, {height: CPU_H, width: CPU_W});

        if (typeof OffscreenCanvas === 'function') {
            me.cpuCanvas = new OffscreenCanvas(CPU_W, CPU_H);
            me.cpuCtx    = me.cpuCanvas.getContext('2d')
        }

        me.cpu.setObstacles(me.obstacles, me.getWorldAspect());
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
     * @summary Injects desktop-anchored smoke tracer ribbons at the domain inlet (`x = 0`, scaled to match `DESK_SMOKE_FADE` equilibrium) and immediately upstream of the primary obstacle.
     * @protected
     */
    injectSmoke() {
        let me     = this,
            state  = me.gpuSolver?.state,
            intake = me.obstacles[0],
            wr     = me.worldRect,
            aspect = me.getWorldAspect();

        if (me.fallback || !state) {
            return
        }

        me.seedSmokeInlets({scale: 0.9 * (1 - DESK_SMOKE_FADE)});

        if (intake && intake.cx > 0.08) {
            let hScale   = 520 / Math.max(240, wr.height || 520),
                leadX    = Math.max(0.025, intake.cx - (intake.chord || 0.22) * 0.9),
                baseY    = intake.cy ?? 0.5,
                stepNorm = 22 / Math.max(240, wr.height || 520),
                locRad   = Math.max(0.00003, Math.min(0.0004, 0.00018 * hScale * hScale));

            for (let k = -3; k <= 3; k++) {
                let py = Math.max(0.04, Math.min(0.96, baseY + k * stepNorm));

                me.gpuSolver.splat({aspect, pair: state.dye, radius: locRad, value: SMOKE_COLORS[(k + 3) % 3].map(v => v * 0.036), x: leadX, y: py})
            }
        }
    }

    /**
     * @summary Pauses rendering for one desk surface (or all surfaces if omitted), stopping the loop only when all are paused.
     * @param {Object} [data={}]
     * @param {String} [data.canvasId]
     * @param {String} [data.windowId]
     */
    pause({canvasId, windowId}={}) {
        this.setSurfacePaused({canvasId, paused: true, windowId})
    }

    /**
     * @summary Releases internal master WebGL2, CPU fallback, and telemetry instances cleanly without leaking `Neo.idMap` entries.
     * @protected
     */
    releaseMaster() {
        let me = this;

        me.gpuSolver?.destroy();
        me.cpu?.destroy();
        me.telemetry?.destroy();

        me.set({
            cpu          : null,
            cpuCanvas    : null,
            cpuCtx       : null,
            fps          : 0,
            gpuSolver    : null,
            hasWorldRect : false,
            lastFrameMs  : 0,
            lastTelemetry: null,
            maskSignature: '',
            masterCanvas : null,
            masterGl     : null,
            telemetry    : null
        })
    }

    /**
     * @summary Advances the unified fluid solver with fixed 0.016 s substeps and blits each unpaused window's screen slice.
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

        let rawDt = me.lastFrameMs ? (now - me.lastFrameMs) / 1000 : 0.016;

        me.lastFrameMs = now;
        me.fps         = rawDt > 0.05
            ? me.fps * 0.8 + (1 / rawDt) * 0.2
            : me.fps
                ? me.fps * 0.9 + (1 / Math.max(rawDt, 0.008)) * 0.1
                : 1 / Math.max(rawDt, 0.008);

        if (advance) {
            // Avoid a substep spiral on slow/software WebGL2 renderers (< 12.5 fps): fall back to 1 fixed step.
            let substeps = rawDt > 0.08 ? 1 : Math.max(1, Math.min(2, Math.round(rawDt / 0.016)));

            for (let i = 0; i < substeps; i++) {
                if (me.fallback) {
                    me.stepCpu(0.016);
                    me.steps++
                } else {
                    me.stepGpu(0.016)
                }
            }
        }

        if (now - me.lastSampleMs >= 140 || !me.lastTelemetry || me.lastTelemetry.settingsRevision !== me.settingsRevision) {
            me.sampleDeskTelemetry(now)
        }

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
            } else if (me.gpuSolver?.state && me.masterCanvas) {
                me.gpuSolver.display({
                    crop,
                    hideSolid: true,
                    light    : me.theme === 'light',
                    mode     : me.settings.mode,
                    now
                });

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
            state = me.gpuSolver?.state;

        me.steps = 0;
        me.telemetry?.reset(false);

        if (me.fallback) {
            if (me.cpu) {
                me.cpu.reset(me.settings.wind);

                for (let i = 0; i < 4; i++) {
                    me.stepCpu(0.016)
                }
            }
            return
        }

        if (!state) {
            return
        }

        me.gpuSolver.resetFields(me.settings.wind);

        me.seedSmokeInlets({full: true, scale: 0.9});

        for (let i = 0; i < 4; i++) {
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
        this.setSurfacePaused({canvasId, paused: false, windowId})
    }

    /**
     * @summary Executes the GPU `probe` pass over a Window-1-local ROI mapped through `crop` into unified world UV space.
     * @param {Number[]} crop     `[ux0, uy0, uw, uh]`
     * @param {Number[]} localRoi `[x0, y0, x1, y1]` inside Window 1
     * @protected
     */
    runLocalProbe(crop, localRoi) {
        let worldRoi = [
            Math.max(0,    Math.min(0.99, crop[0] + localRoi[0] * crop[2])),
            Math.max(0,    Math.min(0.99, crop[1] + localRoi[1] * crop[3])),
            Math.max(0.01, Math.min(1,    crop[0] + localRoi[2] * crop[2])),
            Math.max(0.01, Math.min(1,    crop[1] + localRoi[3] * crop[3]))
        ];

        this.gpuSolver?.runProbe(worldRoi)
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
                glState         : me.gpuSolver?.state || null,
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
        let me    = this,
            state = me.gpuSolver?.state;

        if (!me.fallback && me.masterGl && state?.probe) {
            let gl = me.masterGl;

            me.gpuSolver.runProbe(roi, {height: PROBE_H, width: PROBE_W});
            gl.bindFramebuffer(gl.FRAMEBUFFER, state.probe.fbo);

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

            for (let row = 0; row < PROBE_H; row++) {
                let y = Math.max(0, Math.min(1, y0 + ((row + 0.5) / PROBE_H) * dy));

                for (let col = 0; col < PROBE_W; col++) {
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
     * @summary Splats desktop-anchored smoke inlets along `x = 0` (and optionally across newly exposed streamlines).
     * @param {Object}      opts
     * @param {Boolean}     [opts.full=false]    When `true`, also seeds interior streamlines across the newly exposed span
     * @param {Object|null} [opts.prevRect=null] Previous `worldRect` when seeding only newly exposed desktop strips after remap
     * @param {Number}      opts.scale           Amplitude multiplier at `x = 0`
     * @protected
     */
    seedSmokeInlets({full=false, prevRect=null, scale}) {
        let me    = this,
            state = me.gpuSolver?.state;

        if (me.fallback || !state) {
            return
        }

        let wr           = me.worldRect,
            ww           = Math.max(1, wr.width || 1),
            wh           = Math.max(1, wr.height || 520),
            aspect       = me.getWorldAspect(),
            hScale       = 520 / Math.max(240, wh),
            inRad        = Math.max(0.00005, Math.min(0.0008, 0.00035 * hScale * hScale)),
            stepX        = Math.max(0.015, Math.sqrt(inRad) / Math.max(0.5, aspect)),
            expandedLeft = prevRect ? wr.x < prevRect.x : true,
            leftSpanX    = prevRect && expandedLeft ? Math.min(0.96, (prevRect.x - wr.x) / ww) : 0.96,
            inlets       = me.computeSmokeInlets();

        for (let {colorIdx, y} of inlets) {
            let maxSeedX = 0.96;

            if (prevRect) {
                let yPx     = wr.y + (1 - y) * wh,
                    inPrevY = yPx >= prevRect.y && yPx <= prevRect.y + prevRect.height;

                if (inPrevY) {
                    if (!expandedLeft) {
                        continue
                    }

                    maxSeedX = leftSpanX
                }
            }

            let color = SMOKE_COLORS[colorIdx];

            me.gpuSolver.splat({aspect, pair: state.dye, radius: inRad, value: color.map(v => v * scale), x: 0, y});

            if (full) {
                for (let x = stepX; x < maxSeedX; x += stepX) {
                    me.gpuSolver.splat({aspect, pair: state.dye, radius: inRad, value: color.map(v => v * 0.22), x, y})
                }
            }
        }
    }

    /**
     * @summary Applies unified desk geometry, remapping in-flight solver fields when `worldRect` shifts, plus obstacles and settings.
     * @param {Object}   data
     * @param {Object[]} [data.obstacles]
     * @param {Object}   [data.settings]
     * @param {Number}   [data.settingsRevision]
     * @param {Object[]} [data.surfaces]
     * @param {Object}   [data.worldRect]
     */
    setDeskState({obstacles, settings, settingsRevision, surfaces, worldRect}={}) {
        let me               = this,
            worldRectChanged = false;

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

        if (worldRect) {
            let prevRect       = me.worldRect,
                nextRect       = {...worldRect},
                wasInitialized = me.hasWorldRect;

            worldRectChanged = Boolean(
                prevRect &&
                (prevRect.x !== nextRect.x || prevRect.y !== nextRect.y || prevRect.width !== nextRect.width || prevRect.height !== nextRect.height)
            );

            if (worldRectChanged && wasInitialized) {
                if (!me.fallback && me.gpuSolver?.state) {
                    me.gpuSolver.remapWorldRect({
                        nextWorldRect: nextRect,
                        prevWorldRect: prevRect,
                        wind         : me.settings.wind
                    })
                } else if (me.cpu) {
                    me.cpu.remapWorldRect({
                        nextWorldRect: nextRect,
                        prevWorldRect: prevRect,
                        wind         : me.settings.wind
                    })
                }

                if (me.splats.length && prevRect.width > 0 && prevRect.height > 0 && nextRect.width > 0 && nextRect.height > 0) {
                    me.splats = me.splats.reduce((acc, s) => {
                        let wx = prevRect.x + s.x * prevRect.width,
                            wy = prevRect.y + (1 - s.y) * prevRect.height,
                            nx = (wx - nextRect.x) / nextRect.width,
                            ny = 1 - (wy - nextRect.y) / nextRect.height;

                        if (nx >= 0 && nx <= 1 && ny >= 0 && ny <= 1) {
                            acc.push({...s, x: nx, y: ny})
                        }

                        return acc
                    }, [])
                }
            }

            me.worldRect    = nextRect;
            me.hasWorldRect = true;

            if (worldRectChanged) {
                me.lastSampleMs  = 0;
                me.maskSignature = '';

                if (wasInitialized && (
                    nextRect.x < prevRect.x ||
                    nextRect.y < prevRect.y ||
                    nextRect.y + nextRect.height > prevRect.y + prevRect.height
                )) {
                    me.seedSmokeInlets({full: true, prevRect, scale: 0.9})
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
     * @summary Updates paused state for one surface, one window's surfaces, or all surfaces, and toggles the loop accordingly.
     * @param {Object}  opts
     * @param {String}  [opts.canvasId]
     * @param {Boolean} opts.paused
     * @param {String}  [opts.windowId]
     * @protected
     */
    setSurfacePaused({canvasId, paused, windowId}) {
        let me = this;

        if (canvasId) {
            paused ? me.pausedSurfaces.add(canvasId) : me.pausedSurfaces.delete(canvasId);
            let surface = me.surfaces.get(canvasId);

            if (surface) {
                surface.paused = paused
            }
        } else {
            if (!windowId && !paused) {
                me.pausedSurfaces.clear()
            }

            for (let surface of me.surfaces.values()) {
                if (!windowId || surface.windowId === windowId) {
                    surface.paused = paused;
                    paused ? me.pausedSurfaces.add(surface.canvasId) : me.pausedSurfaces.delete(surface.canvasId)
                }
            }
        }

        me.hasUnpausedSurface() ? me.startLoop() : me.stopLoop()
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
     * @summary Advances the CPU fallback solver one step using desktop-anchored smoke inlets.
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
            aspect     : me.getWorldAspect(),
            dt,
            smokeInlets: me.computeSmokeInlets().map(item => item.y),
            viscosity  : me.settings.viscosity,
            vorticity  : me.settings.vorticity,
            wind       : me.settings.wind
        })
    }

    /**
     * @summary Advances the shared `GpuFluidSolver` by one fixed step.
     * @param {Number} dt
     * @protected
     */
    stepGpu(dt) {
        let me = this;

        if (!me.gpuSolver?.state) {
            return
        }

        me.gpuSolver.step({
            applySplats   : () => me.applyGpuSplats(),
            aspect        : me.getWorldAspect(),
            dt,
            dyeDissipation: DESK_SMOKE_FADE,
            hasCylinder   : me.obstacles.some(o => o.shape === 'cylinder'),
            injectSmoke   : () => me.injectSmoke(),
            settings      : me.settings
        });
        me.steps = me.gpuSolver.steps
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

        let state = me.gpuSolver?.state;

        if (!state) {
            return
        }

        let mask = FluidSolver.buildMultiMask({
            aspect   : me.getWorldAspect(),
            height   : state.simH,
            obstacles: me.obstacles,
            width    : state.simW
        });

        me.gpuSolver.uploadMask(mask)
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
