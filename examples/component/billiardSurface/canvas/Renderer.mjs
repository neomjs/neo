import Base               from '../../../../src/canvas/Base.mjs';
import TranslationSurface from '../TranslationSurface.mjs';

/**
 * @summary OffscreenCanvas 2D renderer running in the Neo Canvas SharedWorker that pairs a rational
 * polygonal billiard table (`P`) with its exact Katok–Zemlyakov unfolded flat translation surface (`M`)
 * under live area-preserving `SL(2, R)` Teichmüller flow.
 *
 * Dragging inside `P` aims the ray angle continuously (or repositions the launch origin handle).
 * Dragging inside `M` applies area-preserving `SL(2, R)` stretch (`g_t`) and horocycle shear (`u_s`)
 * while watching the unfolded straight-line geodesics and color-coded opposite edge portals deform in lockstep.
 *
 * @class Neo.examples.component.billiardSurface.Renderer
 * @extends Neo.canvas.Base
 * @singleton
 */
class Renderer extends Base {
    /**
     * Built-in light and dark fallback palettes (overridden dynamically by `SurfaceCanvas#buildThemePalette`).
     * @member {Object} colors
     * @static
     */
    static colors = {
        dark: {
            background : '#0b1014',
            badgeInk   : '#09100c',
            coneColor  : '#ff6b7a',
            originColor: '#ffbe4d',
            plateFill  : '#121b22',
            plateStroke: '#4c6578',
            portals    : ['#3ee8ff', '#ffbe4d', '#6be596', '#d18cff'],
            rayColor   : '#3ee8ff',
            rayGlow    : 'rgba(62, 232, 255, 0.36)',
            seamStroke : 'rgba(180, 205, 224, 0.24)',
            subtitleInk: '#93a8b8',
            titleInk   : '#edf3f7'
        },
        light: {
            background : '#f4f1ea',
            badgeInk   : '#ffffff',
            coneColor  : '#c12629',
            originColor: '#b56300',
            plateFill  : '#fdfbf7',
            plateStroke: '#485a54',
            portals    : ['#006fb8', '#c96a00', '#038140', '#8438b8'],
            rayColor   : '#006fb8',
            rayGlow    : 'rgba(0, 111, 184, 0.26)',
            seamStroke : 'rgba(42, 62, 58, 0.22)',
            subtitleInk: '#4d5d56',
            titleInk   : '#121c17'
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.component.billiardSurface.Renderer'
         * @protected
         */
        className: 'Neo.examples.component.billiardSurface.Renderer',
        /**
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'clearGraph',
                'getTelemetry',
                'initGraph',
                'pause',
                'resetFlow',
                'resume',
                'setOptions',
                'setPalette',
                'setPreset',
                'setTheme',
                'snapSlope',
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
     * Active launch angle in radians.
     * @member {Number} angle=0.5535743588970452
     * @protected
     */
    angle = Math.atan2(1, (1 + Math.sqrt(5)) * 0.5)
    /**
     * Maximum reflection count per trajectory trace.
     * @member {Number} bounces=110
     * @protected
     */
    bounces = 110
    /**
     * Active pointer drag state (`kind: 'aim' | 'origin' | 'sl2'`), or `null` when idle.
     * @member {Object|null} dragState=null
     * @protected
     */
    dragState = null
    /**
     * Cached empirical equidistribution result for the current trajectory.
     * @member {Object|null} equidistribution=null
     * @protected
     */
    equidistribution = null
    /**
     * Active preset geometry structure from {@link Neo.examples.component.billiardSurface.TranslationSurface#buildPreset}.
     * @member {Object|null} geometry=null
     * @protected
     */
    geometry = null
    /**
     * Hovered plate id (`'billiard'`, `'surface'`, or `null`).
     * @member {String|null} hoverPlate=null
     * @protected
     */
    hoverPlate = null
    /**
     * Overlay visibility flags.
     * @member {Object} options={heatmap: true, portals: true, unfoldingGrid: true}
     * @protected
     */
    options = {heatmap: true, portals: true, unfoldingGrid: true}
    /**
     * Active ray launch point in billiard table coordinates.
     * @member {{x: Number, y: Number}} origin={x: 0.42, y: 0.37}
     * @protected
     */
    origin = {x: 0.42, y: 0.37}
    /**
     * Cached layout rectangles and scale factors for both plates in CSS pixels.
     * @member {Object|null} plates=null
     * @protected
     */
    plates = null
    /**
     * Active preset id (`'golden-l'`, `'square-l'`, `'equilateral'`, `'golden-rect'`).
     * @member {String} presetId='golden-l'
     * @protected
     */
    presetId = 'golden-l'
    /**
     * Resolvers waiting for the current `resetFlow()` ease to finish or be cancelled.
     * @member {Function[]} resetWaiters=[]
     * @protected
     */
    resetWaiters = []
    /**
     * Horocycle shear parameter `s` of `SL(2, R)`.
     * @member {Number} shear=0
     * @protected
     */
    shear = 0
    /**
     * Human-readable slope annotation (`'slope 1/φ (Veech periodic)'`, `'custom θ = ...'`, etc.).
     * @member {String} slopeLabel='slope 1/φ (Veech periodic)'
     * @protected
     */
    slopeLabel = 'slope 1/φ (Veech periodic)'
    /**
     * Teichmüller geodesic stretch parameter `t` of `SL(2, R)`.
     * @member {Number} stretch=0
     * @protected
     */
    stretch = 0
    /**
     * Target `{stretch, shear}` for smooth animated `resetFlow()`.
     * @member {Object|null} targetFlow=null
     * @protected
     */
    targetFlow = null
    /**
     * Cached ray trace result from {@link Neo.examples.component.billiardSurface.TranslationSurface#traceTrajectory}.
     * @member {Object|null} trajectory=null
     * @protected
     */
    trajectory = null

    /**
     * @summary Loads the default `'golden-l'` genus-2 Veech preset upon construction.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);
        this.loadPreset('golden-l')
    }

    /**
     * @summary Applies the active primary-button drag (`'aim'`, `'origin'`, or `'sl2'`).
     * @protected
     */
    applyDrag() {
        let me = this;

        if (!(me.mouse.pressedButtons & 1) || !me.dragState?.active || !me.plates) {
            return
        }

        let drag = me.dragState,
            dist = Math.hypot(me.mouse.x - drag.startX, me.mouse.y - drag.startY);

        if (dist > 3) {
            drag.moved = true
        }

        if (drag.kind === 'aim') {
            let world = me.screenToWorld({plate: me.plates.billiard, x: me.mouse.x, y: me.mouse.y}),
                dx    = world.x - me.origin.x,
                dy    = world.y - me.origin.y;

            if (Math.hypot(dx, dy) > 1e-3) {
                me.angle      = Math.atan2(dy, dx);
                me.slopeLabel = `θ = ${((me.angle * 180) / Math.PI).toFixed(1)}°`;
                me.recomputeTrajectory()
            }

            return
        }

        if (drag.kind === 'origin') {
            let world = me.screenToWorld({plate: me.plates.billiard, x: me.mouse.x, y: me.mouse.y});

            if (TranslationSurface.pointInPolygon(world, me.geometry.billiardVerts)) {
                me.origin = world;
                me.recomputeTrajectory()
            }

            return
        }

        if (drag.kind === 'sl2' && drag.moved) {
            let plate = me.plates.surface,
                dx    = (me.mouse.x - drag.startX) / Math.max(80, plate.halfW),
                dy    = (drag.startY - me.mouse.y) / Math.max(80, plate.halfH);

            me.stretch = Math.max(-0.75, Math.min(0.75, drag.startStretch + dx * 0.65));
            me.shear   = Math.max(-1.25, Math.min(1.25, drag.startShear + dy * 0.95));

            if (me.canvasSize) {
                me.plates = me.computePlates(me.canvasSize.width, me.canvasSize.height)
            }
        }
    }

    /**
     * @summary Stops the render loop and settles any pending `resetFlow()` waiters, unless a newer
     * canvas or window already owns the graph.
     * @param {Object} [data]
     * @param {String} [data.canvasId]
     * @param {String} [data.windowId]
     */
    clearGraph(data) {
        let me = this;

        if (data?.canvasId && me.canvasId && me.canvasId !== data.canvasId) {
            return
        }

        if (data?.windowId && me.windowId && me.windowId !== data.windowId) {
            return
        }

        me.targetFlow = null;
        me.settleResetWaiters(false);
        super.clearGraph(data)
    }

    /**
     * @summary Computes the side-by-side (or stacked on narrow viewports) plate centers and world-to-pixel
     * scales for the billiard table (`billiard`) and live `SL(2, R)`-deformed unfolded flat surface (`surface`),
     * fitting the entire deformed polygon and its portals inside its slot across the full flow range without
     * altering the physical `SL(2, R)` matrix or determinant.
     * @param {Number} width  Canvas width in CSS pixels.
     * @param {Number} height Canvas height in CSS pixels.
     * @returns {Object} `{billiard, surface, stacked}`.
     * @protected
     */
    computePlates(width, height) {
        let me        = this,
            geo       = me.geometry,
            padTop    = 54,
            padBot    = width < 640 ? 44 : 34,
            padSide   = 24,
            portalPad = width < 480 ? 12 : 16,
            availW    = Math.max(120, width - padSide * 2),
            availH    = Math.max(120, height - padTop - padBot),
            stacked   = width < 720 && height > width,
            bBox      = geo.billiardBounds,
            sBox      = geo.surfaceBounds,
            bW        = bBox.maxX - bBox.minX,
            bH        = bBox.maxY - bBox.minY,
            sW        = sBox.maxX - sBox.minX,
            sH        = sBox.maxY - sBox.minY,
            bCx       = (bBox.minX + bBox.maxX) * 0.5,
            bCy       = (bBox.minY + bBox.maxY) * 0.5,
            mat       = TranslationSurface.sl2Matrix({shear: me.shear, stretch: me.stretch}),
            dMinX     = Infinity,
            dMaxX     = -Infinity,
            dMinY     = Infinity,
            dMaxY     = -Infinity;

        for (let v of geo.surfaceVerts) {
            let p = TranslationSurface.applySl2(v, mat);

            if (p.x < dMinX) dMinX = p.x;
            if (p.x > dMaxX) dMaxX = p.x;
            if (p.y < dMinY) dMinY = p.y;
            if (p.y > dMaxY) dMaxY = p.y
        }

        let dW  = Math.max(1e-6, dMaxX - dMinX),
            dH  = Math.max(1e-6, dMaxY - dMinY),
            dCx = (dMinX + dMaxX) * 0.5,
            dCy = (dMinY + dMaxY) * 0.5;

        if (stacked) {
            let gap       = 48,
                slotH     = Math.max(80, (availH - gap) * 0.5),
                halfW     = availW * 0.46,
                halfH     = slotH * 0.44,
                innerW    = Math.max(40, halfW * 2 - portalPad * 2),
                innerH    = Math.max(40, halfH * 2 - portalPad * 2),
                bScale    = Math.min((halfW * 2) / bW, (halfH * 2) / bH),
                baseScale = Math.min((halfW * 2) / (sW * 1.55), (halfH * 2) / (sH * 1.55)),
                fitScale  = Math.min(innerW / dW, innerH / dH),
                sScale    = Math.min(baseScale, fitScale);

            return {
                billiard: {cx: width * 0.5, cy: padTop + slotH * 0.5,        halfH, halfW, scale: bScale, worldCx: bCx, worldCy: bCy},
                stacked : true,
                surface : {cx: width * 0.5, cy: padTop + slotH * 1.5 + gap,  halfH, halfW, scale: sScale, worldCx: dCx, worldCy: dCy}
            }
        }

        let gap       = Math.min(56, Math.max(24, width * 0.04)),
            slotW     = (availW - gap) * 0.5,
            halfW     = slotW * 0.46,
            halfH     = availH * 0.44,
            innerW    = Math.max(40, halfW * 2 - portalPad * 2),
            innerH    = Math.max(40, halfH * 2 - portalPad * 2),
            cy        = padTop + availH * 0.5,
            bScale    = Math.min((halfW * 2) / bW, (halfH * 2) / bH),
            baseScale = Math.min((halfW * 2) / (sW * 1.55), (halfH * 2) / (sH * 1.55)),
            fitScale  = Math.min(innerW / dW, innerH / dH),
            sScale    = Math.min(baseScale, fitScale);

        return {
            billiard: {cx: padSide + slotW * 0.5,          cy, halfH, halfW, scale: bScale, worldCx: bCx, worldCy: bCy},
            stacked : false,
            surface : {cx: padSide + slotW * 1.5 + gap,    cy, halfH, halfW, scale: sScale, worldCx: dCx, worldCy: dCy}
        }
    }

    /**
     * @summary Settles pending `resetFlow()` waiters before the renderer is destroyed.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        this.targetFlow = null;
        this.settleResetWaiters(false);
        super.destroy(...args)
    }

    /**
     * @summary Draws the left/top Rational Polygonal Billiard plate `P`, including optional equidistribution
     * heatmap, bouncing ray segments, launch handle, and synchronized animated photon bead.
     * @param {Object}                            data
     * @param {Object|null}                       data.bead    Current photon position `{segIdx, frac}` or `null`.
     * @param {OffscreenCanvasRenderingContext2D} data.ctx
     * @param {Object}                            data.palette Active theme colors.
     * @param {Object}                            data.plate   Plate geometry `{cx, cy, halfH, halfW, scale, worldCx, worldCy}`.
     * @returns {{x: Number, y: Number}|null} Screen coordinates of the billiard photon bead.
     * @protected
     */
    drawBilliardPlate({bead, ctx, palette, plate}) {
        let me      = this,
            geo     = me.geometry,
            compact = (me.canvasSize?.width ?? 1000) < 480,
            topY    = plate.cy - plate.halfH;

        // Plate title & subtitle
        ctx.save();
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle    = palette.titleInk;
        ctx.font         = compact
            ? '600 12.5px system-ui, -apple-system, sans-serif'
            : '600 14px system-ui, -apple-system, sans-serif';
        ctx.fillText(`Polygonal Billiard  P  (${geo.preset.label})`, plate.cx, topY - 22);
        ctx.fillStyle    = palette.subtitleInk;
        ctx.font         = compact
            ? '10px ui-monospace, SFMono-Regular, Menlo, monospace'
            : '11.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText('drag inside to aim ray · drag origin dot to move', plate.cx, topY - 7);
        ctx.restore();

        // Polygon body + clip
        ctx.save();
        me.tracePolygon({ctx, project: pt => me.worldToScreen(pt, plate), verts: geo.billiardVerts});
        ctx.fillStyle = palette.plateFill;
        ctx.fill();

        ctx.save();
        ctx.clip();

        // Optional empirical equidistribution heatmap
        if (me.options.heatmap && me.equidistribution) {
            let maxD = Math.max(1.5, me.equidistribution.maxDensity);

            for (let cell of me.equidistribution.cells) {
                if (cell.density <= 0) {
                    continue
                }

                let tl    = me.worldToScreen({x: cell.x,          y: cell.y + cell.h}, plate),
                    br    = me.worldToScreen({x: cell.x + cell.w, y: cell.y},          plate),
                    alpha = Math.min(0.42, 0.06 + 0.34 * (cell.density / maxD));

                ctx.globalAlpha = alpha;
                ctx.fillStyle   = palette.rayColor;
                ctx.fillRect(tl.x, tl.y, br.x - tl.x + 0.5, br.y - tl.y + 0.5)
            }

            ctx.globalAlpha = 1
        }

        // Draw bouncing billiard trajectory
        let segs = me.trajectory?.billiardSegments || [];

        if (segs.length > 0) {
            ctx.save();
            ctx.strokeStyle = palette.rayColor;
            ctx.lineWidth   = me.trajectory.periodic ? 2.2 : 1.35;
            ctx.lineCap     = 'round';
            ctx.lineJoin    = 'round';
            ctx.globalAlpha = me.trajectory.periodic ? 0.92 : 0.68;
            ctx.beginPath();

            for (let seg of segs) {
                let p1 = me.worldToScreen({x: seg.x1, y: seg.y1}, plate),
                    p2 = me.worldToScreen({x: seg.x2, y: seg.y2}, plate);

                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y)
            }

            ctx.stroke();
            ctx.restore()
        }

        ctx.restore();

        // Crisp polygon wall outline (re-trace path because Canvas2D save/restore preserves clip, not path)
        me.tracePolygon({ctx, project: pt => me.worldToScreen(pt, plate), verts: geo.billiardVerts});
        ctx.lineWidth   = me.hoverPlate === 'billiard' ? 2.4 : 1.8;
        ctx.strokeStyle = palette.plateStroke;
        ctx.stroke();
        ctx.restore();

        // Launch origin handle + short directional indicator traced strictly along the physical launch path inside P
        let origPt = me.worldToScreen(me.origin, plate);

        ctx.save();

        if (segs.length > 0) {
            let rem = 26;

            ctx.beginPath();
            ctx.moveTo(origPt.x, origPt.y);

            for (let seg of segs) {
                let p1  = me.worldToScreen({x: seg.x1, y: seg.y1}, plate),
                    p2  = me.worldToScreen({x: seg.x2, y: seg.y2}, plate),
                    len = Math.hypot(p2.x - p1.x, p2.y - p1.y);

                if (len <= 1e-6) {
                    continue
                }

                if (len >= rem) {
                    let frac = rem / len;
                    ctx.lineTo(p1.x + (p2.x - p1.x) * frac, p1.y + (p2.y - p1.y) * frac);
                    break
                }

                ctx.lineTo(p2.x, p2.y);
                rem -= len
            }

            ctx.strokeStyle = palette.originColor;
            ctx.lineWidth   = 2;
            ctx.stroke()
        }

        ctx.beginPath();
        ctx.arc(origPt.x, origPt.y, 6.2, 0, Math.PI * 2);
        ctx.fillStyle   = palette.originColor;
        ctx.fill();
        ctx.strokeStyle = palette.plateFill;
        ctx.lineWidth   = 1.8;
        ctx.stroke();
        ctx.restore();

        // Synchronized animated photon bead on P
        if (bead && segs[bead.segIdx]) {
            let seg = segs[bead.segIdx],
                pt  = me.worldToScreen({
                    x: seg.x1 + (seg.x2 - seg.x1) * bead.frac,
                    y: seg.y1 + (seg.y2 - seg.y1) * bead.frac
                }, plate);

            ctx.save();
            ctx.shadowColor = palette.rayColor;
            ctx.shadowBlur  = 10;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 4.6, 0, Math.PI * 2);
            ctx.fillStyle = palette.rayColor;
            ctx.fill();
            ctx.restore();

            return pt
        }

        return null
    }

    /**
     * @summary Draws the bottom legend bar, wrapping cleanly onto two compact lines on narrow viewports.
     * @param {Object}                            data
     * @param {OffscreenCanvasRenderingContext2D} data.ctx
     * @param {Number}                            data.height  Canvas CSS height.
     * @param {Object}                            data.palette Active theme colors.
     * @param {Number}                            data.width   Canvas CSS width.
     * @protected
     */
    drawLegend({ctx, height, palette, width}) {
        ctx.save();
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle    = palette.subtitleInk;

        if (width < 640) {
            ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.fillText('P bounces ↔ M straight chords (det = 1)', width * 0.5, height - 24);
            ctx.fillText('drag P to aim · drag M for SL(2,ℝ) · scroll θ', width * 0.5, height - 10)
        } else {
            ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.fillText(
                'Bouncing ray in P  ↔  straight geodesic on unfolded M  ·  drag M for area-preserving SL(2,ℝ) flow · scroll to rotate θ',
                width * 0.5,
                height - 12
            )
        }

        ctx.restore()
    }

    /**
     * @summary Draws the right/bottom Unfolded Flat Translation Surface `M` deformed by live `SL(2, R)`
     * Teichmüller stretch/shear, with internal fold seams, color-coded opposite glued portals, cone points,
     * straight-line unfolded geodesic chords, and the synchronized photon bead.
     * @param {Object}                            data
     * @param {Object|null}                       data.bead    Current photon position `{segIdx, frac}` or `null`.
     * @param {OffscreenCanvasRenderingContext2D} data.ctx
     * @param {Object}                            data.mat     Active `SL(2, R)` matrix `{a, b, c, d}`.
     * @param {Object}                            data.palette Active theme colors.
     * @param {Object}                            data.plate   Plate geometry `{cx, cy, halfH, halfW, scale, worldCx, worldCy}`.
     * @returns {{x: Number, y: Number}|null} Screen coordinates of the unfolded photon bead.
     * @protected
     */
    drawSurfacePlate({bead, ctx, mat, palette, plate}) {
        let me      = this,
            geo     = me.geometry,
            compact = (me.canvasSize?.width ?? 1000) < 480,
            topY    = plate.cy - plate.halfH,
            toPt    = pt => me.worldToScreen(TranslationSurface.applySl2(pt, mat), plate);

        // Plate title & subtitle
        ctx.save();
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle    = palette.titleInk;
        ctx.font         = compact
            ? '600 12.5px system-ui, -apple-system, sans-serif'
            : '600 14px system-ui, -apple-system, sans-serif';
        ctx.fillText(`Unfolded Translation Surface  M  (genus ${geo.genus})`, plate.cx, topY - 22);
        ctx.fillStyle    = palette.subtitleInk;
        ctx.font         = compact
            ? '10px ui-monospace, SFMono-Regular, Menlo, monospace'
            : '11.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(`drag for SL(2,ℝ) flow · t = ${me.stretch.toFixed(2)}, s = ${me.shear.toFixed(2)}, det = 1.00`, plate.cx, topY - 7);
        ctx.restore();

        // Polygon body + clip
        ctx.save();
        me.tracePolygon({ctx, project: toPt, verts: geo.surfaceVerts});
        ctx.fillStyle = palette.plateFill;
        ctx.fill();

        ctx.save();
        ctx.clip();

        // Optional internal reflection-sheet fold seams
        if (me.options.unfoldingGrid) {
            ctx.save();
            ctx.strokeStyle = palette.seamStroke;
            ctx.lineWidth   = 1;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();

            for (let seam of geo.internalSeams) {
                let p1 = toPt(seam.a),
                    p2 = toPt(seam.b);

                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y)
            }

            ctx.stroke();
            ctx.restore()
        }

        // Draw straight-line unfolded geodesic chords on M
        let uSegs = me.trajectory?.unfoldedSegments || [];

        if (uSegs.length > 0) {
            ctx.save();
            ctx.strokeStyle = palette.rayColor;
            ctx.lineWidth   = me.trajectory.periodic ? 2.2 : 1.35;
            ctx.lineCap     = 'round';
            ctx.globalAlpha = me.trajectory.periodic ? 0.92 : 0.68;
            ctx.beginPath();

            for (let seg of uSegs) {
                let p1 = toPt({x: seg.x1, y: seg.y1}),
                    p2 = toPt({x: seg.x2, y: seg.y2});

                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y)
            }

            ctx.stroke();
            ctx.restore()
        }

        ctx.restore();

        // Base surface outline (re-trace path cleanly after ray segments)
        me.tracePolygon({ctx, project: toPt, verts: geo.surfaceVerts});
        ctx.lineWidth   = me.hoverPlate === 'surface' ? 2.2 : 1.4;
        ctx.strokeStyle = palette.plateStroke;
        ctx.stroke();
        ctx.restore();

        // Color-coded glued opposite edge portals
        if (me.options.portals) {
            let portalColors = palette.portals || Renderer.colors.dark.portals;

            for (let pair of geo.portalPairs) {
                let color = portalColors[pair.colorIdx % portalColors.length];

                ctx.save();
                ctx.strokeStyle = color;
                ctx.lineWidth   = 3;
                ctx.lineCap     = 'round';

                for (let [u, v] of [[pair.a1, pair.a2], [pair.b1, pair.b2]]) {
                    let p1 = toPt(u),
                        p2 = toPt(v);

                    ctx.beginPath();
                    ctx.moveTo(p1.x, p1.y);
                    ctx.lineTo(p2.x, p2.y);
                    ctx.stroke()
                }

                ctx.restore()
            }
        }

        // Genus-2 6π cone singularity diamonds
        if (geo.conePoints.length > 0) {
            ctx.save();
            ctx.fillStyle   = palette.coneColor;
            ctx.strokeStyle = palette.plateFill;
            ctx.lineWidth   = 1.5;

            for (let cp of geo.conePoints) {
                let p = toPt(cp);

                ctx.beginPath();
                ctx.moveTo(p.x,     p.y - 5.2);
                ctx.lineTo(p.x + 5.2, p.y);
                ctx.lineTo(p.x,     p.y + 5.2);
                ctx.lineTo(p.x - 5.2, p.y);
                ctx.closePath();
                ctx.fill();
                ctx.stroke()
            }

            ctx.restore()
        }

        // Unfolded origin marker on the active starting sheet (follows zero-time boundary reflections cleanly)
        let origM = toPt(uSegs.length > 0 ? {x: uSegs[0].x1, y: uSegs[0].y1} : me.origin);

        ctx.save();
        ctx.beginPath();
        ctx.arc(origM.x, origM.y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = palette.originColor;
        ctx.fill();
        ctx.restore();

        // Synchronized animated photon bead on M
        if (bead && uSegs[bead.segIdx]) {
            let seg = uSegs[bead.segIdx],
                pt  = toPt({
                    x: seg.x1 + (seg.x2 - seg.x1) * bead.frac,
                    y: seg.y1 + (seg.y2 - seg.y1) * bead.frac
                });

            ctx.save();
            ctx.shadowColor = palette.rayColor;
            ctx.shadowBlur  = 10;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 4.6, 0, Math.PI * 2);
            ctx.fillStyle = palette.rayColor;
            ctx.fill();
            ctx.restore();

            return pt
        }

        return null
    }

    /**
     * @summary Returns live mathematical telemetry consumed by `ViewportController#formatTelemetry`.
     * @returns {Object}
     */
    getTelemetry() {
        let me  = this,
            geo = me.geometry,
            mat = TranslationSurface.sl2Matrix({shear: me.shear, stretch: me.stretch});

        return {
            bounces      : me.trajectory?.bounces ?? 0,
            coveredPct   : Math.round((me.equidistribution?.coveredFraction ?? 0) * 100),
            det          : TranslationSurface.sl2Determinant(mat),
            genus        : geo?.genus ?? 1,
            hitCorner    : Boolean(me.trajectory?.hitCorner),
            hoverPlate   : me.hoverPlate,
            l2Error      : me.equidistribution?.l2Error ?? 0,
            periodBounces: me.trajectory?.periodBounces ?? null,
            periodic     : Boolean(me.trajectory?.periodic),
            presetLabel  : geo?.preset.label ?? '',
            shear        : me.shear,
            slopeLabel   : me.slopeLabel,
            stretch      : me.stretch
        }
    }

    /**
     * @summary Tests whether CSS-pixel coordinate `(x, y)` lies strictly inside either the billiard table `P`
     * or the `SL(2, R)`-deformed translation surface `M`, returning `null` for empty background space.
     * @param {Number} x Canvas-relative CSS X.
     * @param {Number} y Canvas-relative CSS Y.
     * @returns {{plate: String, world: {x: Number, y: Number}}|null}
     * @protected
     */
    hitTestPlate(x, y) {
        let me = this;

        if (!me.plates || !me.geometry) {
            return null
        }

        let bWorld = me.screenToWorld({plate: me.plates.billiard, x, y});

        if (TranslationSurface.pointInPolygon(bWorld, me.geometry.billiardVerts)) {
            return {plate: 'billiard', world: bWorld}
        }

        let mat          = TranslationSurface.sl2Matrix({shear: me.shear, stretch: me.stretch}),
            deformedVert = me.geometry.surfaceVerts.map(v => TranslationSurface.applySl2(v, mat)),
            sWorld       = me.screenToWorld({plate: me.plates.surface, x, y});

        if (TranslationSurface.pointInPolygon(sWorld, deformedVert)) {
            return {plate: 'surface', world: sWorld}
        }

        return null
    }

    /**
     * @summary Loads a preset geometry, resets `SL(2, R)` flow to identity, sets its Veech periodic showcase
     * angle, and traces the initial trajectory.
     * @param {String} presetId
     * @protected
     */
    loadPreset(presetId) {
        let me  = this,
            geo = TranslationSurface.buildPreset(presetId);

        me.set({
            angle     : geo.preset.periodicAngle,
            dragState : null,
            geometry  : geo,
            hoverPlate: null,
            origin    : {...geo.defaultOrigin},
            presetId  : geo.id,
            shear     : 0,
            slopeLabel: geo.preset.periodicLabel,
            stretch   : 0,
            targetFlow: null
        });

        me.settleResetWaiters(false);

        if (me.canvasSize) {
            me.plates = me.computePlates(me.canvasSize.width, me.canvasSize.height)
        }

        me.recomputeTrajectory()
    }

    /**
     * @summary Clicks inside billiard polygon `P` (without dragging) aim the launch direction toward the click.
     * Clicks outside both polygons do nothing.
     * @param {Object} data Forwarded mouse payload.
     */
    onMouseClick(data) {
        let me    = this,
            moved = Boolean(me.dragState?.moved);

        me.dragState = null;

        if (moved) {
            return
        }

        let hit = me.hitTestPlate(data.x, data.y);

        if (!hit || hit.plate !== 'billiard') {
            return
        }

        let dx = hit.world.x - me.origin.x,
            dy = hit.world.y - me.origin.y;

        if (Math.hypot(dx, dy) > 1e-3) {
            me.angle      = Math.atan2(dy, dx);
            me.slopeLabel = `θ = ${((me.angle * 180) / Math.PI).toFixed(1)}°`;
            me.recomputeTrajectory()
        }
    }

    /**
     * @summary Begins an aim/origin drag inside `P` or an `SL(2, R)` flow drag inside `M`, clearing stale
     * drag state on any press outside both polygons.
     * @param {Object} data Forwarded pointer payload.
     */
    onMouseDown(data) {
        let me = this;

        if (!(me.mouse.pressedButtons & 1)) {
            me.dragState = null;
            return
        }

        let hit = me.hitTestPlate(data.x, data.y);

        if (!hit) {
            me.dragState = null;
            return
        }

        if (hit.plate === 'billiard') {
            let origPt = me.worldToScreen(me.origin, me.plates.billiard),
                nearO  = Math.hypot(data.x - origPt.x, data.y - origPt.y) <= 14;

            me.dragState = {
                active: true,
                kind  : nearO ? 'origin' : 'aim',
                moved : false,
                startX: data.x,
                startY: data.y
            };

            if (!nearO) {
                me.applyDrag()
            }

            return
        }

        me.targetFlow = null;
        me.settleResetWaiters(false);
        me.dragState  = {
            active      : true,
            kind        : 'sl2',
            moved       : false,
            startShear  : me.shear,
            startStretch: me.stretch,
            startX      : data.x,
            startY      : data.y
        }
    }

    /**
     * @summary Ends active drag tracking while retaining `moved` for the paired click event.
     * @param {Object} data Forwarded pointer payload.
     */
    onMouseUp(data) {
        if (this.dragState) {
            this.dragState.active = false
        }
    }

    /**
     * @summary Fine-tunes the billiard launch angle `θ` smoothly on wheel input.
     * @param {Object} data Forwarded wheel payload.
     */
    onWheel(data) {
        let me     = this,
            deltaY = data.wheel?.deltaY ?? 0;

        me.angle += deltaY * 0.0012;

        while (me.angle > Math.PI) {
            me.angle -= 2 * Math.PI
        }

        while (me.angle <= -Math.PI) {
            me.angle += 2 * Math.PI
        }

        me.slopeLabel = `θ = ${((me.angle * 180) / Math.PI).toFixed(1)}°`;
        me.recomputeTrajectory()
    }

    /**
     * @summary Re-traces the billiard trajectory, its exact unfolding on `M`, and the equidistribution heatmap.
     * @protected
     */
    recomputeTrajectory() {
        let me = this;

        if (!me.geometry) {
            return
        }

        me.trajectory = TranslationSurface.traceTrajectory({
            angle     : me.angle,
            maxBounces: me.bounces,
            origin    : me.origin,
            presetId  : me.presetId
        });

        me.equidistribution = TranslationSurface.computeEquidistribution({
            bounds  : me.geometry.billiardBounds,
            polygon : me.geometry.billiardVerts,
            segments: me.trajectory.billiardSegments
        })
    }

    /**
     * @summary Main 60 fps `OffscreenCanvas` render loop in the Canvas SharedWorker.
     */
    render() {
        let me = this;

        if (!me.canRender) {
            me.animationId = null;
            return
        }

        let ctx     = me.context,
            width   = me.canvasSize?.width || ctx.canvas.width,
            height  = me.canvasSize?.height || ctx.canvas.height,
            dpr     = me.canvasSize?.devicePixelRatio || 1,
            palette = me.getColors();

        me.time += 0.016;

        // Smooth easing back to identity SL(2, R) flow
        if (me.targetFlow) {
            me.stretch *= 0.84;
            me.shear   *= 0.84;

            if (Math.abs(me.stretch) < 1e-3 && Math.abs(me.shear) < 1e-3) {
                me.set({shear: 0, stretch: 0, targetFlow: null});
                me.settleResetWaiters(true)
            }
        }

        me.plates = me.computePlates(width, height);

        if ((me.mouse.pressedButtons & 1) && me.dragState?.active) {
            me.applyDrag()
        }

        let mat  = TranslationSurface.sl2Matrix({shear: me.shear, stretch: me.stretch}),
            bead = null,
            segs = me.trajectory?.billiardSegments || [],
            tot  = me.trajectory?.totalLength ?? 0;

        if (segs.length > 0 && tot > 1e-6) {
            let target = (me.time * 1.15) % tot,
                acc    = 0;

            for (let i = 0; i < segs.length; i++) {
                let len = segs[i].length;

                if (acc + len >= target || i === segs.length - 1) {
                    bead = {frac: len > 1e-9 ? Math.max(0, Math.min(1, (target - acc) / len)) : 0, segIdx: i};
                    break
                }

                acc += len
            }
        }

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = palette.background;
        ctx.fillRect(0, 0, width, height);

        let beadP = me.drawBilliardPlate({bead, ctx, palette, plate: me.plates.billiard}),
            beadM = me.drawSurfacePlate({bead, ctx, mat, palette, plate: me.plates.surface});

        // Subtle synchronized correspondence arc linking the bouncing bead on P and straight-line bead on M
        if (beadP && beadM) {
            let midX = (beadP.x + beadM.x) * 0.5,
                midY = Math.min(beadP.y, beadM.y) - 20;

            ctx.save();
            ctx.beginPath();
            ctx.moveTo(beadP.x, beadP.y);
            ctx.quadraticCurveTo(midX, midY, beadM.x, beadM.y);
            ctx.strokeStyle = palette.rayGlow;
            ctx.lineWidth   = 1.25;
            ctx.setLineDash([4, 5]);
            ctx.stroke();
            ctx.restore()
        }

        me.drawLegend({ctx, height, palette, width});
        ctx.restore();

        me.animationId = requestAnimationFrame(me.renderLoop)
    }

    /**
     * @summary Smoothly eases the `SL(2, R)` Teichmüller flow back to `(stretch=0, shear=0)`.
     * Resolves `true` when identity is reached, or `false` if a later drag, preset change,
     * `clearGraph()`, or `destroy()` cancels the ease. Snaps immediately when the canvas is gone,
     * because `render()` will not run to finish the ease.
     * @returns {Promise<Boolean>}
     */
    resetFlow() {
        let me = this;

        me.settleResetWaiters(false);

        if (!me.context || (Math.abs(me.stretch) < 1e-3 && Math.abs(me.shear) < 1e-3)) {
            me.set({shear: 0, stretch: 0, targetFlow: null});
            return Promise.resolve(true)
        }

        me.targetFlow = {shear: 0, stretch: 0};

        return new Promise(resolve => {
            me.resetWaiters.push(resolve)
        })
    }

    /**
     * @summary Maps canvas-relative CSS coordinates `(x, y)` into world coordinates of `plate`.
     * @param {Object} data
     * @param {Object} data.plate `{cx, cy, scale, worldCx, worldCy}`.
     * @param {Number} data.x
     * @param {Number} data.y
     * @returns {{x: Number, y: Number}}
     * @protected
     */
    screenToWorld({plate, x, y}) {
        return {
            x: plate.worldCx + (x - plate.cx) / plate.scale,
            y: plate.worldCy + (plate.cy - y) / plate.scale
        }
    }

    /**
     * @summary Updates reflection depth and overlay toggles (`bounces`, `heatmap`, `portals`, `unfoldingGrid`).
     * @param {Object} data Option overrides.
     */
    setOptions(data) {
        if (!Neo.isObject(data)) {
            return
        }

        let me          = this,
            needRetrace = false;

        if (Number.isInteger(data.bounces) && data.bounces >= 12 && data.bounces <= 300 && data.bounces !== me.bounces) {
            me.bounces  = data.bounces;
            needRetrace = true
        }

        for (let key of ['heatmap', 'portals', 'unfoldingGrid']) {
            if (typeof data[key] === 'boolean') {
                me.options[key] = data[key]
            }
        }

        if (needRetrace) {
            me.recomputeTrajectory()
        }
    }

    /**
     * @summary Switches the active billiard / flat translation surface preset.
     * @param {Object|String} data `{preset: String}` or preset id.
     */
    setPreset(data) {
        let id = Neo.isObject(data) ? data.preset : data;

        if (id) {
            this.loadPreset(id)
        }
    }

    /**
     * @summary Resolves every pending `resetFlow()` waiter with `completed`.
     * @param {Boolean} completed
     * @protected
     */
    settleResetWaiters(completed) {
        let waiters = this.resetWaiters;

        this.resetWaiters = [];

        for (let resolve of waiters) {
            resolve(completed)
        }
    }

    /**
     * @summary Snaps launch angle to the preset's exact `'periodic'` (Veech cylinder) or `'ergodic'` slope.
     * @param {Object|String} data `{kind: 'periodic' | 'ergodic'}` or kind string.
     */
    snapSlope(data) {
        let me     = this,
            kind   = Neo.isObject(data) ? data.kind : data,
            preset = me.geometry?.preset;

        if (!preset) {
            return
        }

        if (kind === 'periodic') {
            me.angle      = preset.periodicAngle;
            me.slopeLabel = preset.periodicLabel;
            me.recomputeTrajectory()
        } else if (kind === 'ergodic') {
            me.angle      = preset.ergodicAngle;
            me.slopeLabel = preset.ergodicLabel;
            me.recomputeTrajectory()
        }
    }

    /**
     * @summary Traces a closed polygon path onto `ctx` using coordinate projection `project`.
     * @param {Object}                            data
     * @param {OffscreenCanvasRenderingContext2D} data.ctx
     * @param {Function}                          data.project
     * @param {{x: Number, y: Number}[]}          data.verts
     * @protected
     */
    tracePolygon({ctx, project, verts}) {
        ctx.beginPath();

        for (let i = 0; i < verts.length; i++) {
            let pt = project(verts[i]);
            i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)
        }

        ctx.closePath()
    }

    /**
     * @summary Processes forwarded pointer reports immediately so leave resets drag/hover state and
     * drags/hover readouts stay responsive between frames.
     * @param {Object} data Pointer report payload.
     */
    updateMouseState(data) {
        let me = this;

        super.updateMouseState(data);

        if (data.leave) {
            me.dragState  = null;
            me.hoverPlate = null;
            return
        }

        if ((me.mouse.pressedButtons & 1) && me.dragState?.active) {
            me.applyDrag()
        } else if (!(me.mouse.pressedButtons & 1)) {
            if (me.dragState && !data.up && !data.click) {
                me.dragState = null
            }

            let hit = me.hitTestPlate(me.mouse.x, me.mouse.y);
            me.hoverPlate = hit?.plate ?? null
        }
    }

    /**
     * @summary Sizes the backing OffscreenCanvas at full `devicePixelRatio` resolution for crisp vector geometry.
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

    /**
     * @summary Maps world coordinates `{x, y}` onto canvas-relative CSS pixels for `plate`.
     * @param {{x: Number, y: Number}} pt
     * @param {Object}                 plate `{cx, cy, scale, worldCx, worldCy}`.
     * @returns {{x: Number, y: Number}}
     * @protected
     */
    worldToScreen(pt, plate) {
        return {
            x: plate.cx + (pt.x - plate.worldCx) * plate.scale,
            y: plate.cy - (pt.y - plate.worldCy) * plate.scale
        }
    }
}

export default Neo.setupClass(Renderer);
