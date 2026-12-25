import Base           from '../../../../src/canvas/Base.mjs';
import ModularSurface from '../ModularSurface.mjs';

/**
 * @summary OffscreenCanvas 2D renderer running in the Neo Canvas SharedWorker that couples a unit-area
 * flat torus lattice (`R^2 / Lambda_tau`, left plate) with its moduli point and live Teichmüller geodesic flow
 * on the modular surface (`H^2 / SL(2, Z)`, right plate) in one lockstep `rAF` pass.
 *
 * Left plate draws the full lattice point cloud, Dirichlet–Voronoi cell `D(Lambda)`, inscribed systole disk,
 * shortest primitive saddle connections (all tied systoles highlighted), bold Gauss–Lagrange reduced basis,
 * and dashed marked fundamental parallelogram `P(v_1, v_2)` with draggable `v_2` handle.
 *
 * Right plate draws the `SL(2, Z)` modular tessellation `gamma(F)`, Farey Ford circles `C(p/q)`, orbifold pins
 * (`i`, `e^{i pi/3}`), cusp threshold line, live folded Teichmüller geodesic trail + unreduced semicircle preview,
 * interactive tangent aim handle, and a hyperbolic equivalence arc linking raw `tau` to `tau_red in F_strict`
 * whenever `T`, `S`, or an out-of-domain drag marks a non-reduced basis.
 *
 * @class Neo.examples.component.modularTorus.Renderer
 * @extends Neo.canvas.Base
 * @singleton
 */
class Renderer extends Base {
    /**
     * Built-in light and dark fallback palettes (overridden dynamically by `ModuliCanvas#buildThemePalette`).
     * @member {Object} colors
     * @static
     */
    static colors = {
        dark: {
            background   : '#0b1014',
            cuspColor    : '#ff6b7a',
            domainFill   : 'rgba(62, 232, 255, 0.12)',
            domainStroke : '#3ee8ff',
            fordStroke   : 'rgba(147, 168, 184, 0.36)',
            geodesicColor: '#3ee8ff',
            geodesicGlow : 'rgba(62, 232, 255, 0.38)',
            gridStroke   : 'rgba(148, 176, 198, 0.24)',
            plateFill    : '#121b22',
            plateStroke  : '#4c6578',
            subtitleInk  : '#93a8b8',
            systoleColor : '#ffbe4d',
            titleInk     : '#edf3f7',
            voronoiFill  : 'rgba(107, 229, 150, 0.16)',
            voronoiStroke: '#6be596'
        },
        light: {
            background   : '#f4f1ea',
            cuspColor    : '#c12629',
            domainFill   : 'rgba(0, 111, 184, 0.11)',
            domainStroke : '#006fb8',
            fordStroke   : 'rgba(77, 93, 86, 0.34)',
            geodesicColor: '#006fb8',
            geodesicGlow : 'rgba(0, 111, 184, 0.26)',
            gridStroke   : 'rgba(42, 62, 58, 0.20)',
            plateFill    : '#fdfbf7',
            plateStroke  : '#485a54',
            subtitleInk  : '#4d5d56',
            systoleColor : '#b56300',
            titleInk     : '#121c17',
            voronoiFill  : 'rgba(3, 129, 64, 0.14)',
            voronoiStroke: '#038140'
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.component.modularTorus.Renderer'
         * @protected
         */
        className: 'Neo.examples.component.modularTorus.Renderer',
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'applyModularAction',
                'clearGraph',
                'getTelemetry',
                'initGraph',
                'nudgeState',
                'pause',
                'resetPreset',
                'resume',
                'setOptions',
                'setPalette',
                'setPlaying',
                'setPreset',
                'setTheme',
                'updateMouseState',
                'updateSize'
            ]
        },
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Baseline vertical ceiling of the visible `H^2` moduli window (preset default or user `Ctrl+wheel` zoom floor).
     * @member {Number} baseYMax=2.65
     * @protected
     */
    baseYMax = 2.65
    /**
     * Count of distinct cusp excursions (`Im(tau_red) > 2.0`).
     * @member {Number} cuspExcursions=0
     * @protected
     */
    cuspExcursions = 0
    /**
     * Active pointer drag state (`kind: 'v2' | 'tau' | 'aim'`), or `null` when idle.
     * @member {Object|null} dragState=null
     * @protected
     */
    dragState = null
    /**
     * Hyperbolic flow speed in unit-speed `t` per second.
     * @member {Number} flowSpeed=0.55
     * @protected
     */
    flowSpeed = 0.55
    /**
     * Elapsed hyperbolic flow time `t`.
     * @member {Number} flowTime=0
     * @protected
     */
    flowTime = 0
    /**
     * Precomputed Farey Ford circles cached for the active moduli viewport range.
     * @member {Object[]} fordCirclesCache=[]
     * @protected
     */
    fordCirclesCache = []
    /**
     * Recent Katok geometric-code runs (`{closed, count, dir}`) in the standard fundamental region `F`.
     * @member {Array<{closed: Boolean, count: Number, dir: String}>} geometricRuns=[]
     * @protected
     */
    geometricRuns = []
    /**
     * Hovered plate id (`'torus'`, `'moduli'`, or `null`).
     * @member {String|null} hoverPlate=null
     * @protected
     */
    hoverPlate = null
    /**
     * Whether `tau_red` is currently inside the cusp zone (`Im(tau_red) > CUSP_HEIGHT`).
     * @member {Boolean} inCusp=false
     * @protected
     */
    inCusp = false
    /**
     * Last animation frame timestamp in milliseconds.
     * @member {Number|null} lastFrameMs=null
     * @protected
     */
    lastFrameMs = null
    /**
     * Marked basis `SL(2, Z)` offset relative to `reducedBasis` (`tau_raw = markGamma . tau_red`).
     * Commutes with left geodesic flow `g_t` so `T`/`S` actions remain visibly distinct even while flowing.
     * @member {{p: Number, q: Number, r: Number, s: Number}} markGamma={p: 1, q: 0, r: 0, s: 1}
     * @protected
     */
    markGamma = {p: 1, q: 0, r: 0, s: 1}
    /**
     * Peak `Im(tau_red)` observed since last preset load or user reposition.
     * @member {Number} maxHeight=1
     * @protected
     */
    maxHeight = 1
    /**
     * Overlay visibility flags.
     * @member {Object} options={fordCircles: true, saddles: true, tessellation: true, voronoi: true}
     * @protected
     */
    options = {fordCircles: true, saddles: true, tessellation: true, voronoi: true}
    /**
     * Initial unreduced basis when running an exact periodic preset (`golden`), `null` once user modifies state.
     * @member {Object|null} periodicBase=null
     * @protected
     */
    periodicBase = null
    /**
     * Exact hyperbolic period `L` for periodic-locked presets (`4 ln phi` on `'golden'`), or `null`.
     * @member {Number|null} periodicLength=null
     * @protected
     */
    periodicLength = null
    /**
     * Cached plate layout rectangles in CSS pixels.
     * @member {Object|null} plates=null
     * @protected
     */
    plates = null
    /**
     * Whether Teichmüller geodesic flow is actively advancing.
     * @member {Boolean} playing=true
     * @protected
     */
    playing = true
    /**
     * Active preset id (`'golden'`, `'square'`, `'hexagonal'`, `'cusp'`).
     * @member {String} presetId='golden'
     * @protected
     */
    presetId = 'golden'
    /**
     * Active Gauss–Lagrange reduced basis inside `F_strict`.
     * @member {{a: Number, b: Number, c: Number, d: Number}} reducedBasis={a: 1, b: 0, c: 0, d: 1}
     * @protected
     */
    reducedBasis = {a: 1, b: 0, c: 0, d: 1}
    /**
     * Precomputed `SL(2, Z)` modular tessellation tiles cached for the active viewport range.
     * @member {Object[]} tessellationCache=[]
     * @protected
     */
    tessellationCache = []
    /**
     * Folded geodesic trail segments inside `F_strict` (each segment is an array of `{x, y}` points in `H^2`).
     * @member {Array<Array<{x: Number, y: Number}>>} trailSegments=[]
     * @protected
     */
    trailSegments = []
    /**
     * Horizontal half-span of the visible `H^2` moduli window (`[-xHalfSpan, +xHalfSpan]`).
     * @member {Number} xHalfSpan=2.1
     * @protected
     */
    xHalfSpan = 2.1
    /**
     * Vertical cusp ceiling of the visible `H^2` moduli window (`[0, yMax]`).
     * @member {Number} yMax=2.65
     * @protected
     */
    yMax = 2.65

    /**
     * @summary Initializes the default Golden Loop preset and precomputes static modular resources.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);
        this.rebuildModuliCache();
        this.loadPreset('golden')
    }

    /**
     * @summary Advances the Teichmüller geodesic flow by hyperbolic arc-length step `dt`, folding into `F_strict`
     * via {@link Neo.examples.component.modularTorus.ModularSurface.stepAndFold} and recording geometric-code runs and cusp excursions.
     * @param {Number} dt Hyperbolic step size.
     * @protected
     */
    advanceFlow(dt) {
        let me = this;

        if (!Number.isFinite(dt) || Math.abs(dt) < 1e-12) {
            return
        }

        me.flowTime += dt;

        let subSteps = Math.max(1, Math.ceil(Math.abs(dt) / 0.035)),
            subDt    = dt / subSteps;

        for (let i = 0; i < subSteps; i++) {
            let step = ModularSurface.stepAndFold(me.reducedBasis, subDt);

            if (step.events.length > 0) {
                me.trailSegments.length > 0 && me.trailSegments[me.trailSegments.length - 1].push(step.rawTau);
                me.trailSegments.push([step.tau]);
                me.trailSegments.length > 64 && me.trailSegments.shift();
                ModularSurface.recordGeometricEvents({events: step.events, maxRuns: 24, runs: me.geometricRuns})
            } else if (me.trailSegments.length === 0) {
                me.trailSegments.push([step.tau])
            } else {
                let seg  = me.trailSegments[me.trailSegments.length - 1],
                    prev = seg[seg.length - 1];

                if (!prev || Math.hypot(step.tau.x - prev.x, step.tau.y - prev.y) > 0.008) {
                    seg.push(step.tau);
                    seg.length > 180 && seg.shift()
                }
            }

            me.reducedBasis = step.basis;
            if (step.tau.y > me.maxHeight) { me.maxHeight = step.tau.y }

            let nowCusp = step.tau.y > ModularSurface.CUSP_HEIGHT;
            if (nowCusp && !me.inCusp) { me.cuspExcursions++ }
            me.inCusp = nowCusp
        }

        if (me.periodicBase && me.periodicLength) {
            let phase = ((me.flowTime % me.periodicLength) + me.periodicLength) % me.periodicLength;
            me.reducedBasis = ModularSurface.gaussLagrangeReduce(ModularSurface.applyGeodesicFlow(me.periodicBase, phase)).reduced
        }

        me.updateCuspWindow(dt)
    }

    /**
     * @summary Applies the active pointer drag on either the left flat-torus plate (`v_2` handle) or right `H^2` plate (`tau` or `aim`).
     * @protected
     */
    applyDrag() {
        let me = this;

        if (!(me.mouse.pressedButtons & 1) || !me.dragState) {
            return
        }

        let {kind} = me.dragState;

        if (kind === 'v2' && me.plates?.torus) {
            let marked = me.getMarkedBasis(),
                world  = me.screenToTorus(me.mouse, me.plates.torus),
                det    = marked.a * world.y - marked.c * world.x;

            // v_2 stays under the pointer; v_1 keeps its direction and takes the length that keeps the area at 1
            if (det > 0.3) {
                let {gamma: g, reduced} = ModularSurface.gaussLagrangeReduce({a: marked.a / det, b: world.x, c: marked.c / det, d: world.y});

                me.set({
                    markGamma     : {p: g.s, q: -g.q, r: -g.r, s: g.p},
                    periodicBase  : null,
                    periodicLength: null,
                    reducedBasis  : reduced
                });
                me.resetTrailAtCurrent()
            }
        } else if (kind === 'tau' && me.plates?.moduli) {
            let z     = me.screenToModuli(me.mouse, me.plates.moduli),
                alpha = ModularSurface.tangentFromBasis(me.reducedBasis);

            me.setRawTauAndAngle({
                x: Math.max(-me.xHalfSpan + 0.05, Math.min(me.xHalfSpan - 0.05, z.x)),
                y: Math.max(0.15, Math.min(me.yMax - 0.12, z.y))
            }, alpha)
        } else if (kind === 'aim' && me.plates?.moduli) {
            let tauRed = ModularSurface.tauFromBasis(me.reducedBasis),
                anchor = me.moduliToScreen(tauRed, me.plates.moduli),
                dx     = me.mouse.x - anchor.x,
                dy     = anchor.y - me.mouse.y;

            if (Math.hypot(dx, dy) > 2) {
                let alpha = Math.atan2(dy, dx);

                me.set({
                    periodicBase  : null,
                    periodicLength: null,
                    reducedBasis  : ModularSurface.basisFromTauAndAngle(tauRed, alpha)
                });
                me.resetTrailAtCurrent()
            }
        }
    }

    /**
     * @summary Applies a discrete `SL(2, Z)` modular transformation (`'T'` for `tau -> tau + k`, `'S'` for `tau -> -1/tau`)
     * to the marked basis while keeping the lattice, Voronoi cell, and systole strictly invariant.
     * @param {Object} data `{op: 'T' | 'S', k?: Number}`.
     * @returns {Object} Updated telemetry snapshot.
     */
    applyModularAction(data) {
        let me = this,
            op = Neo.isObject(data) ? data.op : data,
            k  = Neo.isObject(data) && Number.isFinite(data.k) ? Math.trunc(data.k) : 1,
            m  = me.markGamma;

        if (op === 'T') {
            me.markGamma = {p: m.p + k * m.r, q: m.q + k * m.s, r: m.r, s: m.s};

            if (Math.abs(me.getRawTau().x) > me.xHalfSpan + 1.5) {
                me.markGamma = {p: 1, q: k, r: 0, s: 1}
            }
        } else if (op === 'S') {
            me.markGamma = {p: -m.r, q: -m.s, r: m.p, s: m.q}
        }

        me.updateCuspWindow(0);
        return me.getTelemetry()
    }

    /**
     * @summary Computes responsive layout rectangles for the flat-torus and moduli-space plates in CSS pixels.
     * Switches cleanly from side-by-side (`width >= 720` or landscape) to stacked portrait (`width < 720 && height > width`).
     * @param {Number} width
     * @param {Number} height
     * @returns {{moduli: Object, stacked: Boolean, torus: Object}}
     * @protected
     */
    computePlates(width, height) {
        let padTop  = 52,
            padBot  = width < 640 ? 44 : 32,
            padSide = width < 480 ? 12 : 24,
            availW  = Math.max(120, width - padSide * 2),
            availH  = Math.max(140, height - padTop - padBot),
            stacked = width < 720 && height > width;

        if (stacked) {
            let gap = 46,
                h   = Math.max(80, (availH - gap) * 0.5);

            return {moduli: {h, w: availW, x: padSide, y: padTop + h + gap}, stacked: true, torus: {h, w: availW, x: padSide, y: padTop}}
        }

        let gap = Math.min(48, Math.max(20, width * 0.038)),
            w   = Math.max(120, (availW - gap) * 0.5);

        return {moduli: {h: availH, w, x: padSide + w + gap, y: padTop}, stacked: false, torus: {h: availH, w, x: padSide, y: padTop}}
    }

    /**
     * @summary Draws a directional vector with crisp arrowhead on the 2D canvas.
     * @param {Object}                            data
     * @param {String}                            data.color
     * @param {OffscreenCanvasRenderingContext2D} data.ctx
     * @param {Number}                            [data.headLen=8]
     * @param {Number}                            [data.lineWidth=2]
     * @param {Number}                            data.x1
     * @param {Number}                            data.x2
     * @param {Number}                            data.y1
     * @param {Number}                            data.y2
     * @protected
     */
    drawArrow({color, ctx, headLen=8, lineWidth=2, x1, x2, y1, y2}) {
        let dx  = x2 - x1,
            dy  = y2 - y1,
            len = Math.hypot(dx, dy);

        if (len < 1e-3) {
            return
        }

        let ang = Math.atan2(dy, dx);

        ctx.save();
        ctx.strokeStyle = color;
        ctx.fillStyle   = color;
        ctx.lineWidth   = lineWidth;
        ctx.lineCap     = 'round';
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - headLen * Math.cos(ang - 0.42), y2 - headLen * Math.sin(ang - 0.42));
        ctx.lineTo(x2 - headLen * Math.cos(ang + 0.42), y2 - headLen * Math.sin(ang + 0.42));
        ctx.closePath();
        ctx.fill();
        ctx.restore()
    }

    /**
     * @summary Draws a glowing circular handle dot at `(x, y)` on the 2D canvas.
     * @param {Object} data
     * @protected
     */
    drawHandleDot({color, ctx, glow, stroke, x, y}) {
        ctx.beginPath();
        ctx.arc(x, y, 9, 0, Math.PI * 2);
        ctx.fillStyle = glow;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, Math.PI * 2);
        ctx.fillStyle   = color;
        ctx.fill();
        ctx.strokeStyle = stroke;
        ctx.lineWidth   = 1.6;
        ctx.stroke()
    }

    /**
     * @summary Draws the bottom responsive interaction legend (1 line on desktop, 2 wrapped lines on phone portrait).
     * @param {Object} data
     * @protected
     */
    drawLegend({ctx, height, palette, width}) {
        let lines = this.getLegendLines(width);

        ctx.save();
        ctx.fillStyle    = palette.subtitleInk;
        ctx.font         = width < 640
            ? '10px ui-monospace, SFMono-Regular, Menlo, monospace'
            : '11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'alphabetic';

        if (lines.length === 1) {
            ctx.fillText(lines[0], width * 0.5, height - 11)
        } else {
            ctx.fillText(lines[0], width * 0.5, height - 22);
            ctx.fillText(lines[1], width * 0.5, height - 8)
        }

        ctx.restore()
    }

    /**
     * @summary Draws the right plate: Hyperbolic Moduli Space `H^2 / SL(2, Z)` with modular tessellation,
     * Farey Ford circles, fundamental domain `F`, live folded Teichmüller geodesic, aim vector, and `tau <-> tau_red` bridge.
     * @param {Object} data
     * @protected
     */
    drawModuliPlate({ctx, palette, plate, rawTau, tauRed}) {
        let me      = this,
            compact = (me.canvasSize?.width ?? 1000) < 520,
            isDark  = me.theme === 'dark';

        me.drawPlateHeader({
            ctx, palette, plate,
            subtitle: compact
                ? 'drag τ or aim · scroll rotates aim'
                : 'drag τ or aim arrow · wheel rotates aim · Ctrl+wheel zooms cusp',
            title   : 'Moduli Space  ℍ² / SL(2,ℤ)  (Teichmüller Flow)'
        });

        ctx.save();
        ctx.beginPath();
        ctx.rect(plate.x, plate.y, plate.w, plate.h);
        ctx.fillStyle = palette.plateFill;
        ctx.fill();
        ctx.clip();

        // 1. Real axis R baseline
        let baseLeft  = me.moduliToScreen({x: -me.xHalfSpan, y: 0}, plate),
            baseRight = me.moduliToScreen({x:  me.xHalfSpan, y: 0}, plate);

        ctx.strokeStyle = palette.plateStroke;
        ctx.lineWidth   = 1.2;
        ctx.beginPath();
        ctx.moveTo(baseLeft.x, baseLeft.y);
        ctx.lineTo(baseRight.x, baseRight.y);
        ctx.stroke();

        // 2. SL(2, Z) modular tessellation gamma(F)
        if (me.options.tessellation) {
            ctx.strokeStyle = palette.gridStroke;
            ctx.lineWidth   = 1;

            for (let tile of me.tessellationCache) {
                if (!tile.isFundamental) {
                    me.traceTilePath({ctx, plate, tile});
                    ctx.stroke()
                }
            }
        }

        // 3. Ford circles C(p/q)
        if (me.options.fordCircles) {
            let {sx, sy} = me.moduliScale(plate);

            ctx.strokeStyle = palette.fordStroke;
            ctx.lineWidth   = 1;

            for (let c of me.fordCirclesCache) {
                let rx = c.r * sx,
                    ry = c.r * sy;

                if (rx >= 1.2 || ry >= 1.2) {
                    let pt = me.moduliToScreen({x: c.cx, y: c.cy}, plate);
                    ctx.beginPath();
                    ctx.ellipse(pt.x, pt.y, rx, ry, 0, 0, Math.PI * 2);
                    ctx.stroke()
                }
            }
        }

        // 4. Shaded canonical fundamental domain F = {-1/2 <= Re(z) <= 1/2, |z| >= 1}
        let fLeft  = {x: -0.5, y: Math.sqrt(3) * 0.5},
            fRight = {x:  0.5, y: Math.sqrt(3) * 0.5},
            pTopL  = me.moduliToScreen({x: -0.5, y: me.yMax + 0.5}, plate),
            pTopR  = me.moduliToScreen({x:  0.5, y: me.yMax + 0.5}, plate),
            pBotL  = me.moduliToScreen(fLeft, plate);

        ctx.beginPath();
        ctx.moveTo(pTopL.x, pTopL.y);
        ctx.lineTo(pBotL.x, pBotL.y);
        me.traceHyperbolicArc({ctx, plate, z1: fLeft, z2: fRight});
        ctx.lineTo(pTopR.x, pTopR.y);
        ctx.closePath();
        ctx.fillStyle   = palette.domainFill;
        ctx.fill();
        ctx.strokeStyle = palette.domainStroke;
        ctx.lineWidth   = 1.8;
        ctx.stroke();

        // 5. Cusp excursion threshold dashed line Im(tau) = 2.0 + dynamic altitude scale when zoomed into deep cusp
        if (ModularSurface.CUSP_HEIGHT < me.yMax) {
            let cL = me.moduliToScreen({x: -me.xHalfSpan, y: ModularSurface.CUSP_HEIGHT}, plate),
                cR = me.moduliToScreen({x:  me.xHalfSpan, y: ModularSurface.CUSP_HEIGHT}, plate);

            if (cR.y < baseRight.y - 2) {
                ctx.save();
                Object.assign(ctx, {globalAlpha: 0.55, lineWidth: 1, strokeStyle: palette.cuspColor});
                ctx.setLineDash([5, 4]);
                ctx.beginPath();
                ctx.moveTo(cL.x, cL.y);
                ctx.lineTo(cR.x, cR.y);
                ctx.stroke();
                ctx.setLineDash([]);

                if (cR.y < baseRight.y - 16) {
                    Object.assign(ctx, {fillStyle: palette.cuspColor, font: '10px ui-monospace, SFMono-Regular, Menlo, monospace', globalAlpha: 0.85, textAlign: 'right', textBaseline: 'bottom'});
                    ctx.fillText(`cusp y* = ${ModularSurface.CUSP_HEIGHT.toFixed(1)}`, plate.x + plate.w - 8, cR.y - 3)
                }

                ctx.restore()
            }
        }

        if (me.yMax > me.baseYMax + 0.2) {
            ctx.save();
            Object.assign(ctx, {fillStyle: palette.subtitleInk, font: '10px ui-monospace, SFMono-Regular, Menlo, monospace', globalAlpha: 0.85, textAlign: 'right', textBaseline: 'top'});
            ctx.fillText(`cusp scale y ≤ ${me.yMax.toFixed(1)}`, plate.x + plate.w - 8, plate.y + 8);
            ctx.restore()
        }

        // 6. Full unreduced hyperbolic geodesic preview through tauRed
        let geo = ModularSurface.geodesicGeometry(me.reducedBasis);

        ctx.save();
        Object.assign(ctx, {globalAlpha: isDark ? 0.28 : 0.24, lineWidth: 1.25, strokeStyle: palette.geodesicColor});
        ctx.setLineDash([4, 4]);
        ctx.beginPath();

        if (geo.vertical) {
            let bot = me.moduliToScreen({x: geo.x, y: 0}, plate),
                top = me.moduliToScreen({x: geo.x, y: me.yMax}, plate);
            ctx.moveTo(bot.x, bot.y);
            ctx.lineTo(top.x, top.y)
        } else {
            let {sx, sy} = me.moduliScale(plate),
                center   = me.moduliToScreen({x: geo.center, y: 0}, plate);
            ctx.ellipse(center.x, center.y, geo.radius * sx, geo.radius * sy, 0, Math.PI, 0, false)
        }

        ctx.stroke();
        ctx.restore();

        // 7. Live folded Teichmüller geodesic trail inside F_strict
        if (me.trailSegments.length > 0) {
            ctx.save();
            Object.assign(ctx, {lineCap: 'round', lineJoin: 'round'});

            let total = me.trailSegments.length;

            for (let s = 0; s < total; s++) {
                let seg = me.trailSegments[s];
                if (seg.length < 2) { continue }

                let age = (s + 1) / total;
                ctx.beginPath();
                for (let k = 0; k < seg.length; k++) {
                    let pt = me.moduliToScreen(seg[k], plate);
                    k === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)
                }
                if (age > 0.65) {
                    Object.assign(ctx, {globalAlpha: 0.45 * age, lineWidth: 5, strokeStyle: palette.geodesicGlow});
                    ctx.stroke()
                }
                Object.assign(ctx, {globalAlpha: 0.22 + 0.78 * age, lineWidth: s === total - 1 ? 2.4 : 1.5, strokeStyle: palette.geodesicColor});
                ctx.stroke()
            }

            ctx.restore()
        }

        // 8. Orbifold landmark pins: i (order 2) and rho = e^{i pi/3} (order 3); suppress label if tau_red sits directly on top
        let rawDiffers = Math.hypot(rawTau.x - tauRed.x, rawTau.y - tauRed.y) > 1e-4,
            pRed       = me.moduliToScreen(tauRed, plate),
            pRaw       = me.moduliToScreen(rawTau, plate),
            aimTip     = me.getAimHandleScreen(plate, tauRed);

        Object.assign(ctx, {fillStyle: palette.subtitleInk, font: '600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace', textAlign: 'left', textBaseline: 'middle'});

        for (let lm of [{label: 'i', pt: {x: 0, y: 1}}, {label: 'ρ', pt: {x: 0.5, y: Math.sqrt(3) * 0.5}}]) {
            let sp = me.moduliToScreen(lm.pt, plate);
            ctx.beginPath();
            ctx.arc(sp.x, sp.y, 3, 0, Math.PI * 2);
            ctx.fill();

            if (Math.hypot(sp.x - pRed.x, sp.y - pRed.y) > 26 && Math.hypot(sp.x - aimTip.x, sp.y - aimTip.y) > 20) {
                ctx.fillText(lm.label, sp.x + 6, sp.y - 4)
            }
        }

        // 9. Equivalence arc linking raw tau (when outside F via T/S or drag) to tau_red in F
        if (rawDiffers) {
            ctx.save();
            Object.assign(ctx, {lineWidth: 1.8, strokeStyle: palette.systoleColor});
            ctx.setLineDash([5, 4]);
            ctx.beginPath();
            ctx.moveTo(pRaw.x, pRaw.y);
            me.traceHyperbolicArc({ctx, plate, z1: rawTau, z2: tauRed});
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.arc(pRaw.x, pRaw.y, 5.5, 0, Math.PI * 2);
            Object.assign(ctx, {fillStyle: palette.plateFill, lineWidth: 2.2});
            ctx.fill();
            ctx.stroke();
            Object.assign(ctx, {fillStyle: palette.systoleColor, font: '600 11px ui-monospace, SFMono-Regular, Menlo, monospace', textAlign: rawTau.x > me.xHalfSpan - 0.55 ? 'right' : 'left', textBaseline: 'bottom'});
            ctx.fillText('τ (marked)', rawTau.x > me.xHalfSpan - 0.55 ? pRaw.x - 8 : pRaw.x + 8, pRaw.y - 5);
            ctx.restore()
        }

        // 10. Interactive tangent aim vector at tau_red + active tau_red dot
        me.drawArrow({color: palette.systoleColor, ctx, headLen: 8, lineWidth: 2.2, x1: pRed.x, x2: aimTip.x, y1: pRed.y, y2: aimTip.y});

        ctx.beginPath();
        ctx.arc(aimTip.x, aimTip.y, 4.5, 0, Math.PI * 2);
        Object.assign(ctx, {fillStyle: palette.plateFill, lineWidth: 2, strokeStyle: palette.systoleColor});
        ctx.fill();
        ctx.stroke();

        me.drawHandleDot({color: palette.geodesicColor, ctx, glow: palette.geodesicGlow, stroke: palette.plateFill, x: pRed.x, y: pRed.y});

        let labelLeft = tauRed.x > 0.22;

        Object.assign(ctx, {fillStyle: palette.titleInk, font: '600 11px ui-monospace, SFMono-Regular, Menlo, monospace', textAlign: labelLeft ? 'right' : 'left', textBaseline: 'top'});
        ctx.fillText(rawDiffers ? 'τ₀ ∈ F' : 'τ', labelLeft ? pRed.x - 10 : pRed.x + 10, pRed.y + 6);

        // 11. Real-axis Farey labels (-1, -1/2, 0, 1/2, 1)
        Object.assign(ctx, {fillStyle: palette.subtitleInk, font: '10px ui-monospace, SFMono-Regular, Menlo, monospace', textAlign: 'center'});

        for (let tk of [{label: '-1', x: -1}, {label: '-½', x: -0.5}, {label: '0', x: 0}, {label: '½', x: 0.5}, {label: '1', x: 1}]) {
            let sp = me.moduliToScreen({x: tk.x, y: 0}, plate);
            ctx.fillText(tk.label, sp.x, sp.y + 4)
        }

        ctx.restore(); // end clip

        Object.assign(ctx, {lineWidth: 1.25, strokeStyle: palette.plateStroke});
        ctx.strokeRect(plate.x, plate.y, plate.w, plate.h);

        return rawDiffers ? pRaw : pRed
    }

    /**
     * @summary Draws a plate title and monospace subtitle centered above the given rectangle.
     * @param {Object}                            data
     * @param {OffscreenCanvasRenderingContext2D} data.ctx
     * @param {Object}                            data.palette
     * @param {Object}                            data.plate
     * @param {String}                            data.subtitle
     * @param {String}                            data.title
     * @protected
     */
    drawPlateHeader({ctx, palette, plate, subtitle, title}) {
        let compact = (this.canvasSize?.width ?? 1000) < 520,
            cx      = plate.x + plate.w * 0.5;

        ctx.save();
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle    = palette.titleInk;
        ctx.font         = compact
            ? '600 12.5px system-ui, -apple-system, sans-serif'
            : '600 14px system-ui, -apple-system, sans-serif';
        ctx.fillText(title, cx, plate.y - 24);
        ctx.fillStyle    = palette.subtitleInk;
        ctx.font         = compact
            ? '10px ui-monospace, SFMono-Regular, Menlo, monospace'
            : '11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(subtitle, cx, plate.y - 8);
        ctx.restore()
    }

    /**
     * @summary Draws the left plate: Unit-Area Flat Torus Lattice `R^2 / Lambda_tau`, Dirichlet–Voronoi cell,
     * inscribed systole disk, shortest primitive saddle connections, reduced basis, and marked parallelogram.
     * @param {Object} data
     * @returns {{x: Number, y: Number}} Screen coordinates of the draggable `v_2` handle.
     * @protected
     */
    drawTorusPlate({ctx, markedBasis, palette, plate, saddles, voronoi}) {
        let me      = this,
            compact = (me.canvasSize?.width ?? 1000) < 520,
            isDark  = me.theme === 'dark',
            scale   = me.torusScale(plate, markedBasis),
            toScr   = pt => me.torusToScreen(pt, {markedBasis, plate}),
            origin  = toScr({x: 0, y: 0});

        me.drawPlateHeader({
            ctx, palette, plate,
            subtitle: compact
                ? 'drag v₂ · T & S preserve lattice & systole'
                : 'drag v₂ to deform · T & S preserve lattice, Voronoi & systole',
            title   : 'Flat Torus  ℝ² / Λ(τ)  (area = 1)'
        });

        ctx.save();
        ctx.beginPath();
        ctx.rect(plate.x, plate.y, plate.w, plate.h);
        ctx.fillStyle = palette.plateFill;
        ctx.fill();
        ctx.clip();

        // 1. Subtle coordinate axes
        ctx.strokeStyle = palette.gridStroke;
        ctx.lineWidth   = 1;
        ctx.beginPath();
        ctx.moveTo(plate.x, origin.y);
        ctx.lineTo(plate.x + plate.w, origin.y);
        ctx.moveTo(origin.x, plate.y);
        ctx.lineTo(origin.x, plate.y + plate.h);
        ctx.stroke();

        // 2. Reduced basis lattice point cloud {m u_1 + n u_2}, bounding m and n separately via B_red^{-1}
        // In F_strict, det(B_red) = 1 and |u_1| <= (4/3)^{1/4}, so nMax is O(1) even at extreme cusp heights (y > 100)
        // while exact slab clipping on m fills the entire plate width edge-to-edge along the pinched u_1 direction.
        let u1x   = me.reducedBasis.a,
            u1y   = me.reducedBasis.c,
            u2x   = me.reducedBasis.b,
            u2y   = me.reducedBasis.d,
            halfW = (plate.w * 0.5 + 6) / scale,
            halfH = (plate.h * 0.5 + 6) / scale,
            nMax  = Math.ceil(Math.abs(u1y) * halfW + Math.abs(u1x) * halfH) + 1;

        ctx.save();
        ctx.fillStyle = palette.subtitleInk;

        for (let n = -nMax; n <= nMax; n++) {
            let bx  = n * u2x,
                by  = n * u2y,
                mLo = -Infinity,
                mHi = Infinity;

            if (Math.abs(u1x) > 1e-9) {
                let a = (-halfW - bx) / u1x, b = (halfW - bx) / u1x;
                mLo = Math.max(mLo, Math.min(a, b));
                mHi = Math.min(mHi, Math.max(a, b))
            } else if (Math.abs(bx) > halfW) { continue }

            if (Math.abs(u1y) > 1e-9) {
                let a = (-halfH - by) / u1y, b = (halfH - by) / u1y;
                mLo = Math.max(mLo, Math.min(a, b));
                mHi = Math.min(mHi, Math.max(a, b))
            } else if (Math.abs(by) > halfH) { continue }

            let mStart = Math.ceil(mLo),
                mEnd   = Math.floor(mHi);
            if (mStart > mEnd) { continue }

            let mStep = Math.max(1, Math.ceil((mEnd - mStart) / 240));
            if (mStep > 1) { mStart = Math.floor(mStart / mStep) * mStep }

            for (let m = mStart; m <= mEnd; m += mStep) {
                let sp = toScr({x: bx + m * u1x, y: by + m * u1y});

                if (sp.x >= plate.x - 6 && sp.x <= plate.x + plate.w + 6 && sp.y >= plate.y - 6 && sp.y <= plate.y + plate.h + 6) {
                    let isOrigin = m === 0 && n === 0;
                    ctx.beginPath();
                    ctx.arc(sp.x, sp.y, isOrigin ? 3.5 : 2.3, 0, Math.PI * 2);
                    ctx.globalAlpha = isOrigin ? 0.95 : 0.45;
                    ctx.fill()
                }
            }
        }

        ctx.restore();

        // 3. Shaded Dirichlet–Voronoi cell D(Lambda) + inscribed systole disk
        if (me.options.voronoi && voronoi.vertices.length >= 3) {
            ctx.save();
            ctx.beginPath();

            for (let i = 0; i < voronoi.vertices.length; i++) {
                let pt = toScr(voronoi.vertices[i]);
                i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)
            }

            ctx.closePath();
            ctx.fillStyle   = palette.voronoiFill;
            ctx.fill();
            ctx.strokeStyle = palette.voronoiStroke;
            ctx.lineWidth   = 1.8;
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(origin.x, origin.y, voronoi.radius * scale, 0, Math.PI * 2);
            ctx.strokeStyle = palette.systoleColor;
            ctx.globalAlpha = 0.6;
            ctx.lineWidth   = 1.25;
            ctx.setLineDash([4, 3]);
            ctx.stroke();
            ctx.restore()
        }

        // 4. Marked fundamental parallelogram P(v_1, v_2)
        let v1   = {x: markedBasis.a, y: markedBasis.c},
            v2   = {x: markedBasis.b, y: markedBasis.d},
            pV1  = toScr(v1),
            pV2  = toScr(v2),
            pV12 = toScr({x: v1.x + v2.x, y: v1.y + v2.y});

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(origin.x, origin.y);
        ctx.lineTo(pV1.x, pV1.y);
        ctx.lineTo(pV12.x, pV12.y);
        ctx.lineTo(pV2.x, pV2.y);
        ctx.closePath();
        ctx.fillStyle   = palette.domainFill;
        ctx.fill();
        ctx.strokeStyle = palette.domainStroke;
        ctx.lineWidth   = 1.6;
        ctx.setLineDash([6, 4]);
        ctx.stroke();
        ctx.restore();

        // 5. Reduced basis vectors u_1, u_2 (drawn beneath systoles so amber systole highlights stay vivid in light & dark)
        let pU1 = toScr({x: u1x, y: u1y}),
            pU2 = toScr({x: u2x, y: u2y});

        me.drawArrow({color: palette.geodesicColor, ctx, headLen: 8, lineWidth: 2.0, x1: origin.x, x2: pU1.x, y1: origin.y, y2: pU1.y});
        me.drawArrow({color: palette.geodesicColor, ctx, headLen: 8, lineWidth: 2.0, x1: origin.x, x2: pU2.x, y1: origin.y, y2: pU2.y});

        // 6. Shortest primitive saddle connections (systoles rendered ON TOP in glowing amber/gold)
        if (me.options.saddles && saddles.length > 0) {
            for (let i = saddles.length - 1; i >= 0; i--) {
                let s = saddles[i];

                if (s.isSystole) {
                    let pE = toScr({x: s.x, y: s.y});
                    ctx.save();
                    ctx.strokeStyle = palette.systoleColor;
                    ctx.globalAlpha = isDark ? 0.36 : 0.28;
                    ctx.lineWidth   = 6;
                    ctx.lineCap     = 'round';
                    ctx.beginPath();
                    ctx.moveTo(origin.x, origin.y);
                    ctx.lineTo(pE.x, pE.y);
                    ctx.stroke();
                    ctx.restore();
                    me.drawArrow({color: palette.systoleColor, ctx, headLen: 8, lineWidth: 2.6, x1: origin.x, x2: pE.x, y1: origin.y, y2: pE.y})
                } else {
                    let pA = toScr({x: -s.x * 0.5, y: -s.y * 0.5}),
                        pB = toScr({x:  s.x * 0.5, y:  s.y * 0.5});

                    ctx.save();
                    ctx.strokeStyle = palette.subtitleInk;
                    ctx.globalAlpha = 0.26;
                    ctx.lineWidth   = 1;
                    ctx.beginPath();
                    ctx.moveTo(pA.x, pA.y);
                    ctx.lineTo(pB.x, pB.y);
                    ctx.stroke();
                    ctx.restore()
                }
            }
        }

        // 7. Draggable v_2 handle & outward-offset vector labels (clear of shafts and parallelogram edges)
        me.drawHandleDot({color: palette.domainStroke, ctx, glow: palette.geodesicGlow, stroke: palette.plateFill, x: pV2.x, y: pV2.y});

        let offsetOut = (pt, dist) => {
                let dx = pt.x - origin.x, dy = pt.y - origin.y, l = Math.max(1, Math.hypot(dx, dy));
                return {x: pt.x + (dx / l) * dist, y: pt.y + (dy / l) * dist}
            },
            lV1 = offsetOut(pV1, 14),
            lV2 = offsetOut(pV2, 16);

        Object.assign(ctx, {fillStyle: palette.titleInk, font: '600 11px ui-monospace, SFMono-Regular, Menlo, monospace', textAlign: 'center', textBaseline: 'middle'});
        ctx.fillText('v₂', lV2.x, lV2.y);
        ctx.fillStyle = palette.subtitleInk;
        ctx.fillText('v₁', lV1.x, lV1.y);

        let systoleLen = saddles.length > 0 ? saddles[0].length : 1,
            mult       = saddles.filter(s => s.isSystole).length;

        ctx.save();
        Object.assign(ctx, {fillStyle: palette.titleInk, font: '10.5px ui-monospace, SFMono-Regular, Menlo, monospace', globalAlpha: 0.82, textAlign: 'left', textBaseline: 'top'});
        ctx.fillText(`ℓ₁ = ${systoleLen.toFixed(4)} (×${mult}) · Voronoi ${voronoi.vertices.length}-gon`, plate.x + 10, plate.y + 8);
        ctx.restore();

        ctx.restore(); // end clip

        Object.assign(ctx, {lineWidth: 1.25, strokeStyle: palette.plateStroke});
        ctx.strokeRect(plate.x, plate.y, plate.w, plate.h);

        return pV2
    }

    /**
     * @summary Computes the screen position of the draggable tangent aim handle attached to `tau_red`.
     * @param {Object}                  plate
     * @param {{x: Number, y: Number}}  tauRed
     * @returns {{x: Number, y: Number}}
     * @protected
     */
    getAimHandleScreen(plate, tauRed) {
        let pRed  = this.moduliToScreen(tauRed, plate),
            alpha = ModularSurface.tangentFromBasis(this.reducedBasis),
            len   = 38;

        return {
            x: pRed.x + Math.cos(alpha) * len,
            y: pRed.y - Math.sin(alpha) * len
        }
    }

    /**
     * @summary Returns the responsive legend text lines (1 line on `width >= 640`, 2 compact lines on narrow portrait).
     * @param {Number} width Canvas width in CSS pixels.
     * @returns {String[]}
     */
    getLegendLines(width) {
        if (width < 640) {
            return [
                'Drag v₂ or τ · aim arrow · Space: flow',
                'T / S: SL(2,ℤ) invariance · R: reset'
            ]
        }

        return [
            'Drag v₂ or τ to deform · Drag aim arrow / Wheel to steer geodesic · Space: play/pause · T / S: SL(2,ℤ) invariance · R: reset'
        ]
    }

    /**
     * @summary Computes the current marked basis `B_marked = B_red * tilde(markGamma)`.
     * @returns {{a: Number, b: Number, c: Number, d: Number}}
     * @protected
     */
    getMarkedBasis() {
        return ModularSurface.applySL2Z(this.reducedBasis, this.markGamma)
    }

    /**
     * @summary Computes the current marked (possibly non-reduced) modulus `tau(B_marked)`.
     * @returns {{x: Number, y: Number}}
     * @protected
     */
    getRawTau() {
        return ModularSurface.tauFromBasis(this.getMarkedBasis())
    }

    /**
     * @summary Returns a live mathematical telemetry snapshot for the App Worker status bar and verification tests.
     * @returns {Object}
     */
    getTelemetry() {
        let me     = this,
            preset = ModularSurface.getPreset(me.presetId),
            marked = me.getMarkedBasis(),
            rawTau = ModularSurface.tauFromBasis(marked),
            sys    = ModularSurface.systole(marked);

        return {
            alpha              : ModularSurface.tangentFromBasis(me.reducedBasis),
            area               : ModularSurface.det(marked),
            cuspExcursions     : me.cuspExcursions,
            geometricRuns      : me.geometricRuns.slice(-8).map(r => r.count),
            hoverPlate         : me.hoverPlate,
            maxHeight          : me.maxHeight,
            playing            : me.playing,
            preset             : preset.id,
            presetLabel        : preset.label,
            systole            : sys.length,
            systoleMultiplicity: sys.multiplicity,
            tau                : rawTau,
            tauRed             : sys.tauRed,
            time               : me.flowTime,
            yMax               : me.yMax
        }
    }

    /**
     * @summary Strictly hit-tests a CSS pixel coordinate against both plates; returns `'torus'`, `'moduli'`, or `null`.
     * @param {Number} x
     * @param {Number} y
     * @returns {String|null}
     * @protected
     */
    hitTestPlate(x, y) {
        if (!this.plates) { return null }

        for (let key of ['torus', 'moduli']) {
            let p = this.plates[key];
            if (x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h) { return key }
        }

        return null
    }

    /**
     * @summary Loads a curated preset (`'golden'`, `'square'`, `'hexagonal'`, `'cusp'`), resetting flow time,
     * marked basis offset, cutting sequence, and folded trail.
     * @param {String} id
     * @protected
     */
    loadPreset(id) {
        let me     = this,
            preset = ModularSurface.getPreset(id),
            initB  = ModularSurface.basisFromTauAndAngle(preset.tau, preset.alpha),
            red    = ModularSurface.gaussLagrangeReduce(initB),
            yFloor = preset.id === 'cusp' ? 4.3 : 2.65;

        me.set({
            baseYMax      : yFloor,
            dragState     : null,
            flowTime      : 0,
            lastFrameMs   : null,
            markGamma     : {p: 1, q: 0, r: 0, s: 1},
            periodicBase  : preset.period ? red.reduced : null,
            periodicLength: preset.period || null,
            playing       : preset.playing,
            presetId      : preset.id,
            reducedBasis  : red.reduced,
            yMax          : yFloor
        });

        me.resetTrailAtCurrent();
        me.rebuildModuliCache()
    }

    /**
     * @summary Computes the horizontal and vertical pixel-per-unit scale factors for the `H^2` moduli plate.
     * @param {Object} plate
     * @returns {{padBottom: Number, sx: Number, sy: Number}}
     * @protected
     */
    moduliScale(plate) {
        let padBottom = 26,
            padTop    = 10,
            usableH   = Math.max(40, plate.h - padBottom - padTop),
            sx        = plate.w / (2 * this.xHalfSpan),
            sy        = usableH / this.yMax;

        return {padBottom, sx, sy}
    }

    /**
     * @summary Converts upper half-plane point `z = x + iy` into CSS pixel coordinates on the right plate.
     * @param {{x: Number, y: Number}} z
     * @param {Object}                 plate
     * @returns {{x: Number, y: Number}}
     * @protected
     */
    moduliToScreen(z, plate) {
        let {padBottom, sx, sy} = this.moduliScale(plate);
        return {x: plate.x + plate.w * 0.5 + z.x * sx, y: plate.y + plate.h - padBottom - z.y * sy}
    }

    /**
     * @summary Applies keyboard-driven incremental nudges to aim angle, flow time, or raw modulus `tau`.
     * @param {Object} data `{dAlpha?, dIm?, dRe?, dt?}`.
     * @returns {Object} Updated telemetry snapshot.
     */
    nudgeState(data) {
        let me = this;

        if (!Neo.isObject(data)) {
            return me.getTelemetry()
        }

        if (Number.isFinite(data.dt) && data.dt !== 0) {
            me.advanceFlow(data.dt)
        }

        if (Number.isFinite(data.dAlpha) && data.dAlpha !== 0) {
            let tauRed = ModularSurface.tauFromBasis(me.reducedBasis),
                alpha  = ModularSurface.tangentFromBasis(me.reducedBasis) + data.dAlpha;

            me.set({
                periodicBase  : null,
                periodicLength: null,
                reducedBasis  : ModularSurface.basisFromTauAndAngle(tauRed, alpha)
            });
            me.resetTrailAtCurrent()
        }

        if ((Number.isFinite(data.dRe) && data.dRe !== 0) || (Number.isFinite(data.dIm) && data.dIm !== 0)) {
            let raw   = me.getRawTau(),
                alpha = ModularSurface.tangentFromBasis(me.reducedBasis);

            me.setRawTauAndAngle({
                x: Math.max(-me.xHalfSpan + 0.05, Math.min(me.xHalfSpan - 0.05, raw.x + (data.dRe || 0))),
                y: Math.max(0.2, Math.min(me.yMax - 0.15, raw.y + (data.dIm || 0)))
            }, alpha)
        }

        return me.getTelemetry()
    }

    /**
     * @summary Begins a pointer drag only when pressed strictly inside the torus or moduli plate.
     * Pressing outside both plates clears `dragState` without mutating modulus, basis, or flow.
     * @param {Object} data
     * @protected
     */
    onMouseDown(data) {
        let me    = this,
            plate = me.hitTestPlate(me.mouse.x, me.mouse.y);

        if (!plate) {
            me.dragState = null;
            return
        }

        if (plate === 'torus') {
            me.dragState = {kind: 'v2'};
            me.applyDrag()
        } else if (plate === 'moduli') {
            let tauRed  = ModularSurface.tauFromBasis(me.reducedBasis),
                aimTip  = me.getAimHandleScreen(me.plates.moduli, tauRed),
                nearAim = Math.hypot(me.mouse.x - aimTip.x, me.mouse.y - aimTip.y) <= 18;

            me.dragState = {kind: (nearAim || Boolean(data?.shiftKey || me.mouse.shiftKey)) ? 'aim' : 'tau'};
            me.applyDrag()
        }
    }

    /**
     * @summary Clears active drag state on pointer release and re-frames the moduli window if needed.
     * @protected
     */
    onMouseUp() {
        let me = this;

        me.dragState = null;
        me.updateCuspWindow(0)
    }

    /**
     * @summary Rotates the geodesic aim angle on wheel scroll (`Ctrl`/`Meta` + wheel zooms the cusp ceiling `baseYMax`).
     * The step follows `data.wheel.deltaY`, so a mouse notch keeps the old 0.08 turn and a trackpad swipe stays small.
     * @param {Object} data Forwarded wheel payload (`wheel`, modifiers)
     * @protected
     */
    onWheel(data) {
        let me    = this,
            plate = me.hitTestPlate(me.mouse.x, me.mouse.y);

        if (!plate) {
            return
        }

        let dy   = data.wheel?.deltaY ?? 0,
            step = Math.max(-1, Math.min(1, dy / 100));

        if (step === 0) {
            return
        }

        if (data.ctrlKey || data.metaKey) {
            let factor = Math.pow(step > 0 ? 1.12 : 0.89, Math.abs(step));

            me.baseYMax = Math.max(2.5, Math.min(10.0, me.baseYMax * factor));
            me.yMax     = Math.max(me.baseYMax, ModularSurface.tauFromBasis(me.reducedBasis).y * 1.18);
            me.rebuildModuliCache();
            return
        }

        me.nudgeState({dAlpha: step * 0.08})
    }

    /**
     * @summary Rebuilds precomputed modular tessellation and Ford circle caches for the current viewport window.
     * @protected
     */
    rebuildModuliCache() {
        let me = this;

        me.tessellationCache = ModularSurface.modularTessellation({maxDepth: 7, minSpan: 0.025, xMax: me.xHalfSpan, xMin: -me.xHalfSpan});
        me.fordCirclesCache  = ModularSurface.fordCircles({maxQ: 12, xMax: me.xHalfSpan, xMin: -me.xHalfSpan})
    }

    /**
     * @summary Main `rAF` draw pass rendering both synchronized plates and the cross-plate correspondence bridge.
     */
    render() {
        let me  = this,
            ctx = me.context;

        if (!ctx || me.isPaused) {
            return
        }

        let now = performance.now();

        if (me.playing && !me.dragState) {
            let dtSec = me.lastFrameMs === null ? 0 : Math.min(0.05, Math.max(0, (now - me.lastFrameMs) * 0.001));

            if (dtSec > 0) {
                me.advanceFlow(dtSec * me.flowSpeed)
            }
        }

        me.lastFrameMs = now;

        let width   = me.canvasSize?.width  || ctx.canvas.width,
            height  = me.canvasSize?.height || ctx.canvas.height,
            dpr     = me.canvasSize?.devicePixelRatio || 1,
            palette = me.getColors();

        if (!me.plates) {
            me.plates = me.computePlates(width, height)
        }

        let markedBasis = me.getMarkedBasis(),
            rawTau      = ModularSurface.tauFromBasis(markedBasis),
            tauRed      = ModularSurface.tauFromBasis(me.reducedBasis),
            voronoi     = ModularSurface.dirichletVoronoiCell(me.reducedBasis),
            saddles     = ModularSurface.shortestSaddleConnections(me.reducedBasis, {limit: 6, searchBound: 4});

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        // Background
        ctx.fillStyle = palette.background;
        ctx.fillRect(0, 0, width, height);

        // Draw both plates
        let pHandle = me.drawTorusPlate({ctx, markedBasis, palette, plate: me.plates.torus, saddles, voronoi}),
            pModuli = me.drawModuliPlate({ctx, palette, plate: me.plates.moduli, rawTau, tauRed});

        // Subtle cross-plate bridge arc linking v_2 on the torus directly to tau in H^2
        if (!me.plates.stacked) {
            let midX = (pHandle.x + pModuli.x) * 0.5,
                midY = Math.min(pHandle.y, pModuli.y) - 24;

            ctx.save();
            ctx.strokeStyle = palette.geodesicGlow;
            ctx.lineWidth   = 1.4;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(pHandle.x, pHandle.y);
            ctx.quadraticCurveTo(midX, midY, pModuli.x, pModuli.y);
            ctx.stroke();
            ctx.restore()
        }

        me.drawLegend({ctx, height, palette, width});
        ctx.restore();

        me.animationId = requestAnimationFrame(me.renderLoop)
    }

    /**
     * @summary Resets the currently selected preset to its initial modulus, aim angle, and clean trail.
     * @returns {Object} Updated telemetry snapshot.
     */
    resetPreset() {
        let me = this;

        me.loadPreset(me.presetId);
        return me.getTelemetry()
    }

    /**
     * @summary Clears accumulated trail/geometric-code history and seeds the trail at the current `tau_red`.
     * @protected
     */
    resetTrailAtCurrent() {
        let me     = this,
            tauRed = ModularSurface.tauFromBasis(me.reducedBasis),
            inCusp = tauRed.y > ModularSurface.CUSP_HEIGHT;

        me.set({
            cuspExcursions: inCusp ? 1 : 0,
            geometricRuns : [],
            inCusp,
            maxHeight     : tauRed.y,
            trailSegments : [[tauRed]]
        });

        if (me.dragState?.kind !== 'tau') {
            me.updateCuspWindow(0)
        }
    }

    /**
     * @summary Converts CSS pixel coordinates on the right plate back into upper half-plane coordinates `z in H^2`.
     * @param {{x: Number, y: Number}} pt
     * @param {Object}                 plate
     * @returns {{x: Number, y: Number}}
     * @protected
     */
    screenToModuli(pt, plate) {
        let {padBottom, sx, sy} = this.moduliScale(plate);
        return {x: (pt.x - (plate.x + plate.w * 0.5)) / sx, y: (plate.y + plate.h - padBottom - pt.y) / sy}
    }

    /**
     * @summary Converts CSS pixel coordinates on the left plate into flat-torus lattice coordinates.
     * @param {{x: Number, y: Number}} pt
     * @param {Object}                 plate
     * @returns {{x: Number, y: Number}}
     * @protected
     */
    screenToTorus(pt, plate) {
        let scale = this.torusScale(plate, this.getMarkedBasis());
        return {x: (pt.x - (plate.x + plate.w * 0.5)) / scale, y: (plate.y + plate.h * 0.5 - pt.y) / scale}
    }

    /**
     * @summary Updates overlay visibility flags (`voronoi`, `fordCircles`, `saddles`, `tessellation`).
     * @param {Object} data
     */
    setOptions(data) {
        if (!Neo.isObject(data)) {
            return
        }

        let {options} = this;

        for (let key of ['fordCircles', 'saddles', 'tessellation', 'voronoi']) {
            if (typeof data[key] === 'boolean') {
                options[key] = data[key]
            }
        }
    }

    /**
     * @summary Starts or pauses live Teichmüller geodesic flow.
     * @param {Object|Boolean} data `{playing: Boolean}` or boolean.
     * @returns {Object} Updated telemetry snapshot.
     */
    setPlaying(data) {
        let me      = this,
            playing = Neo.isObject(data) ? Boolean(data.playing) : Boolean(data);

        me.playing     = playing;
        me.lastFrameMs = null;

        return me.getTelemetry()
    }

    /**
     * @summary Switches to a curated preset by id.
     * @param {Object|String} data `{preset: String}` or preset id string.
     * @returns {Object} Updated telemetry snapshot.
     */
    setPreset(data) {
        let id = Neo.isObject(data) ? data.preset : data;

        if (id) {
            this.loadPreset(id)
        }

        return this.getTelemetry()
    }

    /**
     * @summary Sets the marked modulus to an arbitrary `rawTau in H^2` with tangent angle `alpha`, computing its
     * exact Gauss–Lagrange reduction into `F_strict` and preserving the `SL(2, Z)` offset `markGamma = gamma^{-1}`.
     * @param {{x: Number, y: Number}} rawTau
     * @param {Number}                 alpha
     * @protected
     */
    setRawTauAndAngle(rawTau, alpha) {
        let me   = this,
            rawB = ModularSurface.basisFromTauAndAngle(rawTau, alpha),
            red  = ModularSurface.gaussLagrangeReduce(rawB),
            g    = red.gamma;

        // Since red.tau = g . rawTau, rawTau = g^{-1} . red.tau with g^{-1} = [[s, -q], [-r, p]]
        me.set({
            markGamma     : {p: g.s, q: -g.q, r: -g.r, s: g.p},
            periodicBase  : null,
            periodicLength: null,
            reducedBasis  : red.reduced
        });
        me.resetTrailAtCurrent()
    }

    /**
     * @summary Computes the pixels-per-unit scale factor for the left flat-torus lattice plate,
     * smoothly scaling down when `T`/`S` shears the marked parallelogram so `v_1 + v_2` never clips off-plate.
     * @param {Object}      plate
     * @param {Object|null} [markedBasis=null]
     * @returns {Number}
     * @protected
     */
    torusScale(plate, markedBasis=null) {
        let baseScale = Math.max(26, Math.min(plate.w, plate.h) * 0.22);

        if (!markedBasis) {
            return baseScale
        }

        let maxX = Math.max(1.8, Math.abs(markedBasis.a), Math.abs(markedBasis.b), Math.abs(markedBasis.a + markedBasis.b)),
            maxY = Math.max(1.8, Math.abs(markedBasis.c), Math.abs(markedBasis.d), Math.abs(markedBasis.c + markedBasis.d)),
            fitX = (plate.w * 0.44) / (maxX * 1.12),
            fitY = (plate.h * 0.44) / (maxY * 1.12);

        return Math.max(4, Math.min(baseScale, fitX, fitY))
    }

    /**
     * @summary Converts flat-torus lattice coordinates `(x, y)` into CSS pixels on the left plate.
     * @param {{x: Number, y: Number}} pt
     * @param {Object}                 data
     * @param {Object|null}            [data.markedBasis=null]
     * @param {Object}                 data.plate
     * @returns {{x: Number, y: Number}}
     * @protected
     */
    torusToScreen(pt, {markedBasis=null, plate}) {
        let scale = this.torusScale(plate, markedBasis);
        return {x: plate.x + plate.w * 0.5 + pt.x * scale, y: plate.y + plate.h * 0.5 - pt.y * scale}
    }

    /**
     * @summary Traces an exact hyperbolic geodesic segment between `z1` and `z2` in `H^2` onto `ctx`
     * (assumes the current path point is already at `z1` in screen coordinates).
     * @param {Object}                            data
     * @param {OffscreenCanvasRenderingContext2D} data.ctx
     * @param {Object}                            data.plate
     * @param {{x: Number, y: Number}}            data.z1
     * @param {{x: Number, y: Number}}            data.z2
     * @protected
     */
    traceHyperbolicArc({ctx, plate, z1, z2}) {
        let me  = this,
            seg = ModularSurface.hyperbolicSegmentArc(z1, z2),
            p2  = me.moduliToScreen(z2, plate);

        if (seg.vertical || seg.r > 200) {
            ctx.lineTo(p2.x, p2.y);
            return
        }

        let {sx, sy} = me.moduliScale(plate),
            center   = me.moduliToScreen({x: seg.cx, y: 0}, plate),
            // Flip angles vertically because canvas Y points downward
            s1       = -seg.a1,
            s2       = -seg.a2;

        ctx.ellipse(center.x, center.y, seg.r * sx, seg.r * sy, 0, s1, s2, !seg.ccw)
    }

    /**
     * @summary Traces the hyperbolic boundary of a modular tessellation tile `gamma(F)` onto `ctx`.
     * @param {Object}                            data
     * @param {OffscreenCanvasRenderingContext2D} data.ctx
     * @param {Object}                            data.plate
     * @param {Object}                            data.tile
     * @protected
     */
    traceTilePath({ctx, plate, tile}) {
        let me = this,
            pL = me.moduliToScreen(tile.zLeft, plate),
            pR = me.moduliToScreen(tile.zRight, plate);

        ctx.beginPath();

        if (!tile.zTop) {
            // Vertical strip copy T^n(F) extending upward to infinity
            let topL = me.moduliToScreen({x: tile.zLeft.x,  y: me.yMax + 0.5}, plate),
                topR = me.moduliToScreen({x: tile.zRight.x, y: me.yMax + 0.5}, plate);

            ctx.moveTo(topL.x, topL.y);
            ctx.lineTo(pL.x, pL.y);
            me.traceHyperbolicArc({ctx, plate, z1: tile.zLeft, z2: tile.zRight});
            ctx.lineTo(topR.x, topR.y)
        } else {
            ctx.moveTo(pL.x, pL.y);
            me.traceHyperbolicArc({ctx, plate, z1: tile.zLeft,  z2: tile.zRight});
            me.traceHyperbolicArc({ctx, plate, z1: tile.zRight, z2: tile.zTop});
            me.traceHyperbolicArc({ctx, plate, z1: tile.zTop,   z2: tile.zLeft})
        }
    }

    /**
     * @summary Dynamically adjusts the moduli-plate vertical ceiling `yMax` so `tau_red` (and marked `rawTau`)
     * remain visible inside the plate throughout arbitrarily deep cusp excursions, easing back toward `baseYMax` on descent.
     * @param {Number} [dt=0] Hyperbolic step elapsed since the previous update.
     * @protected
     */
    updateCuspWindow(dt=0) {
        let me     = this,
            tauRed = ModularSurface.tauFromBasis(me.reducedBasis),
            rawTau = me.getRawTau(),
            needed = Math.max(me.baseYMax, tauRed.y * 1.18, rawTau.y * 1.12);

        if (needed >= me.yMax || dt === 0) {
            me.yMax = needed
        } else {
            let next = needed + (me.yMax - needed) * Math.exp(-Math.abs(dt) * 1.8);
            me.yMax = Math.abs(next - needed) < 0.02 ? needed : next
        }
    }

    /**
     * @summary Processes forwarded pointer reports immediately so leave clears drag/hover state,
     * active drags remain responsive, and hover telemetry stays in sync.
     * @param {Object} data
     */
    updateMouseState(data) {
        let me = this;

        super.updateMouseState(data);

        if (data.leave) {
            me.dragState  = null;
            me.hoverPlate = null;
            return
        }

        if ((me.mouse.pressedButtons & 1) && me.dragState) {
            me.applyDrag()
        } else if (!(me.mouse.pressedButtons & 1)) {
            if (me.dragState && !data.up && !data.click) {
                me.dragState = null
            }

            me.hoverPlate = me.hitTestPlate(me.mouse.x, me.mouse.y)
        }
    }

    /**
     * @summary Sizes the backing OffscreenCanvas at full `devicePixelRatio` resolution and refreshes plate bounds.
     * @param {Object} size `{width, height, devicePixelRatio}`.
     */
    updateSize(size) {
        let me  = this,
            dpr = Math.max(1, Math.min(3, size.devicePixelRatio || 1));

        me.canvasSize = {...size, devicePixelRatio: dpr};
        me.plates     = me.computePlates(size.width, size.height);

        if (me.context) {
            me.context.canvas.width  = Math.max(1, Math.round(size.width * dpr));
            me.context.canvas.height = Math.max(1, Math.round(size.height * dpr))
        }
    }
}

export default Neo.setupClass(Renderer);
