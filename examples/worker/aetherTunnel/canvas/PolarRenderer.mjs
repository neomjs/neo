import Base from '../../../../src/canvas/Base.mjs';

const
    AOA_MAX   = 28,
    AOA_MIN   = -15,
    CD_MAX    = 1.25,
    CL_MAX    = 1.9,
    CL_MIN    = -1.2,
    STALL_DEG = 17;

/**
 * @summary OffscreenCanvas 2D renderer for Aether Tunnel's live Lift/Drag polar plots.
 *
 * Plots `(AoA, Cl)` lift slope on the left and `(Cd, Cl)` drag polar on the right inside
 * `Neo.worker.Canvas`, highlighting the live operating point, peak `L/D` tangent, and
 * post-stall zone in dark and light palettes.
 *
 * @class Neo.examples.worker.aetherTunnel.canvas.PolarRenderer
 * @extends Neo.canvas.Base
 * @singleton
 */
class PolarRenderer extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.aetherTunnel.canvas.PolarRenderer'
         * @protected
         */
        className: 'Neo.examples.worker.aetherTunnel.canvas.PolarRenderer',
        /**
         * @member {String} contextType='2d'
         */
        contextType: '2d',
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'clearGraph',
                'initGraph',
                'pause',
                'resume',
                'setSnapshot',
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
         * @reactive
         */
        theme: 'dark'
    }

    /**
     * @member {Number} dpr=1
     * @protected
     */
    dpr = 1
    /**
     * @member {Boolean} drawn=false
     * @protected
     */
    drawn = false
    /**
     * @member {Object|null} snapshot=null
     * @protected
     */
    snapshot = null
    /**
     * Multi-window polar canvas surfaces keyed by `canvasId` so Bench and detached Telemetry windows coexist cleanly.
     * @member {Map<String, Object>} surfaces
     * @protected
     */
    surfaces = new Map()
    /**
     * @member {Function[]} waiters=[]
     * @protected
     */
    waiters = []

    /**
     * @summary Repaints immediately when the reactive `theme` config changes.
     * @param {String} value New theme
     * @param {String} oldValue Previous theme
     * @protected
     */
    afterSetTheme(value, oldValue) {
        super.afterSetTheme(value, oldValue);
        this.draw()
    }

    /**
     * @summary Computes a subtle thin-airfoil + post-stall reference polar curve for visual context.
     * @param {String} profile NACA profile code
     * @returns {Object[]}
     * @protected
     */
    buildReferenceEnvelope(profile) {
        let camberPct   = Number(profile[0]) / 100,
            zeroLiftDeg = -camberPct * 115,
            stallDeg    = profile === '2412' ? 16.5 : 14.5,
            out         = [];

        for (let angle = AOA_MIN; angle <= AOA_MAX; angle += 1) {
            let effRad    = (angle - zeroLiftDeg) * Math.PI / 180,
                excessDeg = Math.max(0, Math.abs(angle) - stallDeg),
                stallDrop = excessDeg > 0 ? Math.min(0.62, 0.055 * excessDeg + 0.004 * excessDeg * excessDeg) : 0,
                cl        = Math.max(-1.4, Math.min(1.85, 2 * Math.PI * Math.sin(effRad) * (1 - stallDrop) * 0.84)),
                cd        = 0.024 + (cl * cl) / (Math.PI * 5.2) + (excessDeg > 0 ? 0.028 * excessDeg + 0.0022 * excessDeg * excessDeg : 0);

            out.push({angle, cd, cl})
        }

        return out
    }

    /**
     * @summary Clears drawn state for a departing polar surface without disturbing sibling windows.
     * @param {Object} [data] Optional teardown filter
     */
    clearGraph(data) {
        let me = this;

        if (data?.canvasId) {
            let surface = me.surfaces.get(data.canvasId);

            if (surface) {
                surface.waitGen++;
                me.resolveSurfaceWaiters(surface, false);
                surface.canvas = null;
                surface.ctx    = null;
                me.surfaces.delete(data.canvasId)
            }
            return
        }

        let targetWinId = data?.targetWindowId || data?.windowId;

        if (targetWinId && me.surfaces.size > 0) {
            for (let [id, surface] of me.surfaces) {
                if (surface.windowId === targetWinId) {
                    surface.waitGen++;
                    me.resolveSurfaceWaiters(surface, false);
                    surface.canvas = null;
                    surface.ctx    = null;
                    me.surfaces.delete(id)
                }
            }
            return
        }

        for (let surface of me.surfaces.values()) {
            surface.waitGen++;
            me.resolveSurfaceWaiters(surface, false);
            surface.canvas = null;
            surface.ctx    = null
        }
        me.surfaces.clear();

        me.drawn = false;
        me.resolveWaiters(false);
        super.clearGraph(data)
    }

    /**
     * @summary Paints the dual `(AoA, Cl)` and `(Cd, Cl)` polar charts onto all active surfaces (or one target surface).
     * @param {Object} [targetSurface=null]
     * @protected
     */
    draw(targetSurface=null) {
        let me = this;

        if (targetSurface) {
            if (me.drawToTarget(targetSurface)) {
                targetSurface.drawn = true;
                me.resolveSurfaceWaiters(targetSurface, true)
            }
            return
        }

        if (me.surfaces.size > 0) {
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

            if (me.surfaces.size > 0) {
                for (let surface of me.surfaces.values()) {
                    if (me.drawToTarget(surface)) {
                        surface.drawn = true;
                        me.resolveSurfaceWaiters(surface, true)
                    }
                }
                return
            }
        }

        if (me.drawToTarget({canvas: me.canvas, ctx: me.context, dpr: me.dpr})) {
            if (!me.drawn) {
                me.drawn = true;
                me.resolveWaiters(true)
            }
        }
    }

    /**
     * @summary Draws the right-hand `(Cd, Cl)` drag polar and peak `L/D` tangent ray.
     * @param {Object} opts Chart bounds and context
     * @protected
     */
    drawDragPolar({ctx, h, palette, snap, w, x, y}) {
        let mapX = cd => x + Math.max(0, Math.min(1, cd / CD_MAX)) * w,
            mapY = cl => y + (1 - Math.max(0, Math.min(1, (cl - CL_MIN) / (CL_MAX - CL_MIN)))) * h;

        this.drawPlotFrame({ctx, h, palette, title: 'Cl vs Cd (Drag Polar)', w, x, xLabel: 'Cd', y});

        let zeroY = mapY(0);

        ctx.strokeStyle = palette.zeroAxis;
        ctx.lineWidth   = 1;
        ctx.beginPath();
        ctx.moveTo(x, zeroY);
        ctx.lineTo(x + w, zeroY);
        ctx.stroke();

        // Reference NACA envelope behind the live swept drag polar
        if (!snap || snap.obstacle === 'airfoil') {
            let env = this.buildReferenceEnvelope(snap?.profile || '2412');

            ctx.save();
            ctx.setLineDash([3, 3]);
            ctx.strokeStyle = palette.refCurve;
            ctx.lineWidth   = 1.2;
            ctx.beginPath();

            env.forEach((pt, idx) => {
                let px = mapX(pt.cd),
                    py = mapY(pt.cl);

                idx === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)
            });
            ctx.stroke();
            ctx.restore()
        }

        let points = snap?.polarPoints || [];

        if (snap?.peakLd) {
            let px = mapX(snap.peakLd.cd),
                py = mapY(snap.peakLd.cl);

            ctx.save();
            ctx.setLineDash([4, 3]);
            ctx.strokeStyle = palette.peak;
            ctx.lineWidth   = 1.2;
            ctx.beginPath();
            ctx.moveTo(mapX(0), zeroY);
            ctx.lineTo(px, py);
            ctx.stroke();
            ctx.restore();

            ctx.fillStyle = palette.peak;
            ctx.beginPath();
            ctx.arc(px, py, 3.5, 0, Math.PI * 2);
            ctx.fill()
        }

        if (points.length > 1) {
            ctx.strokeStyle = palette.curve;
            ctx.lineWidth   = 2;
            ctx.beginPath();

            points.forEach((pt, idx) => {
                let px = mapX(pt.cd),
                    py = mapY(pt.cl);

                idx === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)
            });
            ctx.stroke()
        }

        if (snap && snap.available !== false && Number.isFinite(snap.cd) && Number.isFinite(snap.cl)) {
            let cx = mapX(snap.cd),
                cy = mapY(snap.cl);

            ctx.fillStyle = snap.stall ? palette.stall : palette.accent;
            ctx.beginPath();
            ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = palette.bg;
            ctx.lineWidth   = 1.5;
            ctx.stroke()
        } else if (snap && snap.available === false) {
            ctx.fillStyle = palette.muted;
            ctx.font      = '600 10px -apple-system, BlinkMacSystemFont, Inter, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('Probe unavailable', x + w * 0.5, y + h * 0.5);
            ctx.textAlign = 'left'
        }

        // Legend distinguishing solid solver measurement from dashed analytic reference
        ctx.fillStyle = palette.muted;
        ctx.font      = '600 8.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'right';
        ctx.fillText('— Solver  -- Ref', x + w - 4, y + 10);
        ctx.textAlign = 'left';

        ctx.fillStyle = palette.muted;
        ctx.font      = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillText('0.0', x, y + h + 11);
        ctx.textAlign = 'right';
        ctx.fillText(CD_MAX.toFixed(1), x + w, y + h + 11);
        ctx.textAlign = 'left'
    }

    /**
     * @summary Draws the left-hand `(AoA, Cl)` lift curve with shaded stall zone and peak `L/D` marker.
     * @param {Object} opts Chart bounds and context
     * @protected
     */
    drawLiftCurve({ctx, h, palette, snap, w, x, y}) {
        let mapX = aoa => x + Math.max(0, Math.min(1, (aoa - AOA_MIN) / (AOA_MAX - AOA_MIN))) * w,
            mapY = cl => y + (1 - Math.max(0, Math.min(1, (cl - CL_MIN) / (CL_MAX - CL_MIN)))) * h;

        // Shaded post-stall region
        let stallX = mapX(STALL_DEG);

        ctx.fillStyle = palette.stallFill;
        ctx.fillRect(stallX, y, Math.max(0, x + w - stallX), h);

        this.drawPlotFrame({ctx, h, palette, title: 'Cl vs AoA (°)', w, x, xLabel: 'AoA', y});

        // Zero axes
        let zeroX = mapX(0),
            zeroY = mapY(0);

        ctx.strokeStyle = palette.zeroAxis;
        ctx.lineWidth   = 1;
        ctx.beginPath();
        ctx.moveTo(x, zeroY);
        ctx.lineTo(x + w, zeroY);
        ctx.moveTo(zeroX, y);
        ctx.lineTo(zeroX, y + h);
        ctx.stroke();

        // Peak L/D dashed vertical guide
        if (snap?.peakLd) {
            let pkX = mapX(snap.peakLd.angle);

            ctx.save();
            ctx.setLineDash([3, 3]);
            ctx.strokeStyle = palette.peak;
            ctx.lineWidth   = 1.2;
            ctx.beginPath();
            ctx.moveTo(pkX, y);
            ctx.lineTo(pkX, y + h);
            ctx.stroke();
            ctx.restore();

            ctx.fillStyle = palette.peak;
            ctx.font      = '600 9px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.fillText(`Peak ${snap.peakLd.ldRatio.toFixed(1)}`, Math.min(x + w - 48, pkX + 3), y + 10)
        }

        // Reference NACA envelope behind the live swept lift curve
        if (!snap || snap.obstacle === 'airfoil') {
            let env = this.buildReferenceEnvelope(snap?.profile || '2412');

            ctx.save();
            ctx.setLineDash([3, 3]);
            ctx.strokeStyle = palette.refCurve;
            ctx.lineWidth   = 1.2;
            ctx.beginPath();

            env.forEach((pt, idx) => {
                let px = mapX(pt.angle),
                    py = mapY(pt.cl);

                idx === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)
            });
            ctx.stroke();
            ctx.restore()
        }

        let points = snap?.polarPoints || [];

        if (points.length > 1) {
            ctx.strokeStyle = palette.curve;
            ctx.lineWidth   = 2;
            ctx.beginPath();

            points.forEach((pt, idx) => {
                let px = mapX(pt.angle),
                    py = mapY(pt.cl);

                idx === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)
            });
            ctx.stroke()
        }

        if (snap && snap.available !== false && Number.isFinite(snap.cl)) {
            let cx = mapX(snap.angle),
                cy = mapY(snap.cl);

            ctx.fillStyle = snap.stall ? palette.stall : palette.accent;
            ctx.beginPath();
            ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = palette.bg;
            ctx.lineWidth   = 1.5;
            ctx.stroke()
        } else if (snap && snap.available === false) {
            ctx.fillStyle = palette.muted;
            ctx.font      = '600 10px -apple-system, BlinkMacSystemFont, Inter, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('Probe unavailable', x + w * 0.5, y + h * 0.5);
            ctx.textAlign = 'left'
        }

        ctx.fillStyle = palette.muted;
        ctx.font      = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`${AOA_MIN}°`, x, y + h + 11);
        ctx.textAlign = 'center';
        ctx.fillText('0°', zeroX, y + h + 11);
        ctx.textAlign = 'right';
        ctx.fillText(`${AOA_MAX}°`, x + w, y + h + 11);
        ctx.textAlign = 'left'
    }

    /**
     * @summary Draws shared plot border, horizontal gridlines, and Y-axis ticks.
     * @param {Object} opts Frame layout parameters
     * @protected
     */
    drawPlotFrame({ctx, h, palette, title, w, x, y}) {
        ctx.strokeStyle = palette.grid;
        ctx.lineWidth   = 1;
        ctx.strokeRect(x, y, w, h);

        ctx.font      = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillStyle = palette.muted;
        ctx.textAlign = 'right';

        for (let step = 0; step <= 2; step++) {
            let gy  = y + (h * step) / 2,
                val = CL_MAX - ((CL_MAX - CL_MIN) * step) / 2;

            if (step === 1) {
                ctx.beginPath();
                ctx.moveTo(x, gy);
                ctx.lineTo(x + w, gy);
                ctx.stroke()
            }

            ctx.fillText(val.toFixed(1), x - 4, gy + 3)
        }

        ctx.textAlign = 'left';
        ctx.fillStyle = palette.muted;
        ctx.font      = '600 9.5px -apple-system, BlinkMacSystemFont, Inter, sans-serif';
        ctx.fillText(title, x + 4, y + h - 4)
    }

    /**
     * @summary Paints the polar charts onto one 2D canvas target.
     * @param {Object} target
     * @param {OffscreenCanvas|Object|null} target.canvas
     * @param {OffscreenCanvasRenderingContext2D|Object|null} target.ctx
     * @param {Number} [target.dpr=1]
     * @returns {Boolean}
     * @protected
     */
    drawToTarget({canvas, ctx, dpr=1}) {
        let me = this;

        if (!ctx || !canvas || canvas.width === 0 || canvas.height === 0) {
            return false
        }

        let w       = canvas.width / dpr,
            h       = canvas.height / dpr,
            light   = me.theme === 'light',
            snap    = me.snapshot,
            pad     = 12,
            gap     = 16,
            palette = me.getPalette(light);

        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.fillStyle = palette.bg;
        ctx.fillRect(0, 0, w, h);

        // Header line
        let compact = w < 460;

        ctx.fillStyle = palette.fg;
        ctx.font      = '700 10.5px -apple-system, BlinkMacSystemFont, Inter, sans-serif';
        ctx.fillText(compact ? 'POLAR ANALYZER' : 'LIFT / DRAG POLAR', pad, pad + 9);

        if (snap) {
            let available   = snap.available !== false && Number.isFinite(snap.cl) && Number.isFinite(snap.cd),
                statusColor = !available ? palette.muted : snap.stall ? palette.stall : palette.accent,
                badge       = !available
                    ? (snap.unavailableReason || 'Probe unavailable')
                    : compact
                        ? `${snap.stall ? 'STALL · ' : ''}Cl ${snap.cl.toFixed(2)} · Cd ${snap.cd.toFixed(2)}`
                        : `${snap.stall ? 'STALL · ' : ''}Solver Cl ${snap.cl.toFixed(2)} · Cd ${snap.cd.toFixed(2)} · L/D ${snap.ldRatio.toFixed(1)}`;

            ctx.fillStyle = statusColor;
            ctx.font      = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.textAlign = 'right';
            ctx.fillText(badge, w - pad, pad + 9);
            ctx.textAlign = 'left'
        }

        let top    = pad + 20,
            plotH  = Math.max(60, h - top - pad - 14),
            halfW  = Math.max(90, (w - pad * 2 - gap) * 0.5),
            leftX  = pad + 26,
            leftW  = Math.max(60, halfW - 26),
            rightX = pad + halfW + gap + 24,
            rightW = Math.max(60, halfW - 24);

        me.drawLiftCurve({ctx, h: plotH, palette, snap, w: leftW, x: leftX, y: top});
        me.drawDragPolar({ctx, h: plotH, palette, snap, w: rightW, x: rightX, y: top});

        ctx.restore();
        return true
    }

    /**
     * @summary Returns dark or light palette colors for the polar analyzer.
     * @param {Boolean} light True for Neo Light theme
     * @returns {Object}
     * @protected
     */
    getPalette(light) {
        if (light) {
            return {
                accent   : '#087a96',
                bg       : '#fffdf6',
                curve    : '#0a7ea4',
                fg       : '#14263a',
                grid     : 'rgba(20, 70, 90, 0.24)',
                muted    : '#43586d',
                peak     : '#1b7f4b',
                refCurve : 'rgba(20, 70, 90, 0.54)',
                stall    : '#c6362c',
                stallFill: 'rgba(198, 54, 44, 0.11)',
                zeroAxis : 'rgba(20, 70, 90, 0.44)'
            }
        }

        return {
            accent   : '#2fd8ff',
            bg       : '#09101d',
            curve    : '#5ce1ff',
            fg       : '#edf6fc',
            grid     : 'rgba(92, 200, 240, 0.16)',
            muted    : '#93a9c0',
            peak     : '#4ade80',
            refCurve : 'rgba(147, 169, 192, 0.30)',
            stall    : '#fb7185',
            stallFill: 'rgba(251, 113, 133, 0.12)',
            zeroAxis : 'rgba(147, 169, 192, 0.32)'
        }
    }

    /**
     * @summary Registers a polar canvas surface keyed by `canvasId` so bench and popup windows paint independently.
     * @param {Object} opts
     * @param {String} opts.canvasId
     * @param {String} [opts.windowId]
     */
    initGraph({canvasId, windowId}) {
        let me      = this,
            surface = me.surfaces.get(canvasId);

        if (!surface) {
            surface = {
                canvas : null,
                canvasId,
                ctx    : null,
                dpr    : 1,
                drawn  : false,
                size   : null,
                waitGen: 0,
                waiters: [],
                windowId
            };
            me.surfaces.set(canvasId, surface)
        } else {
            surface.windowId = windowId;
            surface.waitGen++
        }

        me.waitForSurface(surface, surface.waitGen)
    }

    /**
     * @summary Paints the polar plot once the OffscreenCanvas 2D context is ready.
     * @protected
     */
    onGraphMounted() {
        this.draw()
    }

    /**
     * @summary No-op pause hook required by `Neo.app.SharedCanvas`.
     */
    pause() {}

    /**
     * @summary Resolves pending `whenDrawn` promises for one tracked polar surface.
     * @param {Object}  surface
     * @param {Boolean} value
     * @protected
     */
    resolveSurfaceWaiters(surface, value) {
        if (!surface?.waiters?.length) {
            return
        }

        let pending = surface.waiters.splice(0);

        for (let resolve of pending) {
            resolve(value)
        }
    }

    /**
     * @summary Resolves pending `whenDrawn` promises.
     * @param {Boolean} value Resolution state
     * @protected
     */
    resolveWaiters(value) {
        let waiters = this.waiters;

        this.waiters = [];

        for (let resolve of waiters) {
            resolve(value)
        }
    }

    /**
     * @summary Repaints when the host window resumes.
     * @param {Object} [data={}]
     */
    resume(data={}) {
        let surface = data?.canvasId ? this.surfaces.get(data.canvasId) : null;

        this.draw(surface)
    }

    /**
     * @summary Updates the latest telemetry snapshot and redraws the polar canvas(es).
     * @param {Object} data Aerodynamic telemetry payload
     */
    setSnapshot(data) {
        this.snapshot = data;
        this.draw()
    }

    /**
     * @summary Resizes the backing canvas at device pixel ratio and repaints.
     * @param {Object} size Resize payload
     */
    updateSize(size) {
        let me      = this,
            surface = size?.canvasId ? me.surfaces.get(size.canvasId) : null;

        if (surface) {
            surface.size = size;

            if (!surface.canvas || !size.width || !size.height) {
                return
            }

            surface.dpr           = Math.min(2, size.devicePixelRatio || 1);
            surface.canvas.width  = Math.max(1, Math.round(size.width * surface.dpr));
            surface.canvas.height = Math.max(1, Math.round(size.height * surface.dpr));
            me.draw(surface);
            return
        }

        let canvas = me.canvas;

        me.canvasSize = size;

        if (!canvas || !size.width || !size.height) {
            return
        }

        me.dpr        = Math.min(2, size.devicePixelRatio || 1);
        canvas.width  = Math.max(1, Math.round(size.width * me.dpr));
        canvas.height = Math.max(1, Math.round(size.height * me.dpr));
        me.draw()
    }

    /**
     * @summary Polls `canvasWindowMap` until a polar window's `OffscreenCanvas` arrives and binds its 2D context.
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
            surface.ctx    = canvas.getContext('2d');

            if (surface.size?.width && surface.size?.height) {
                surface.dpr           = Math.min(2, surface.size.devicePixelRatio || 1);
                surface.canvas.width  = Math.max(1, Math.round(surface.size.width * surface.dpr));
                surface.canvas.height = Math.max(1, Math.round(surface.size.height * surface.dpr))
            }

            me.draw(surface);
            return
        }

        setTimeout(() => me.waitForSurface(surface, gen), 40)
    }

    /**
     * @summary Resolves once at least one polar frame has painted for the requested surface.
     * @param {Object} [data={}]
     * @param {String} [data.canvasId]
     * @returns {Promise<Boolean>}
     */
    whenDrawn({canvasId}={}) {
        let me      = this,
            surface = canvasId ? me.surfaces.get(canvasId) : null;

        if (surface) {
            if (surface.drawn) {
                return Promise.resolve(true)
            }

            return new Promise(resolve => surface.waiters.push(resolve))
        }

        if (me.drawn) {
            return Promise.resolve(true)
        }

        return new Promise(resolve => me.waiters.push(resolve))
    }
}

export default Neo.setupClass(PolarRenderer);
