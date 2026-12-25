import Base         from '../../../../src/core/Base.mjs';
import KleinianMath from '../KleinianMath.mjs';
import PlateDraw    from './PlateDraw.mjs';

const GRANDMA_LABEL_OFFSETS = {
    doubleSpiral  : {align: 'left',   dx:  8, dy: -8},
    fuchsianCircle: {align: 'center', dx:  0, dy: 13},
    quasiFuchsian : {align: 'right',  dx: -9, dy: -8},
    torusPinch    : {align: 'left',   dx:  8, dy:  4}
};

const MASKIT_CUSPS = [
    {label: '0/1', p: 0, q: 1},
    {label: '1/3', p: 1, q: 3},
    {label: '1/2', p: 1, q: 2},
    {label: '2/3', p: 2, q: 3},
    {label: '1/1', p: 1, q: 1}
];

/**
 * @summary Left-plate Canvas2D drafting helpers for the Kleinian Parameter Slice Atlas.
 *
 * Renders both the Grandma symmetric trace slice `(u, v)` — with Bernoulli lemniscate branch locus
 * `(u^2 + v^2)^2 = 8(u^2 - v^2)` and glowing Fuchsian ray `v = 0, u >= 2 sqrt(2)` — and the Maskit
 * `mu`-plane slice — with the exact Newton-solved Farey boundary `dM`, labeled rational cusps, and
 * periodic extensions.
 *
 * @class Neo.examples.component.kleinianPearls.canvas.ParamPlateDraw
 * @extends Neo.core.Base
 */
class ParamPlateDraw extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.kleinianPearls.canvas.ParamPlateDraw'
         * @protected
         */
        className: 'Neo.examples.component.kleinianPearls.canvas.ParamPlateDraw'
    }

    /**
     * @summary Draws the active parameter crosshair and luminous handle marker inside the plot box.
     * @param {Object} data         Draw options.
     * @param {Object} data.ctx     Canvas 2D context.
     * @param {Object} data.palette Resolved color palette.
     * @param {Object} data.plot    Inner plot rectangle.
     * @param {Object} data.pt      Screen position `{x, y}`.
     */
    static drawActiveHandle({ctx, palette, plot, pt}) {
        ctx.save();
        ctx.strokeStyle = palette.hoverStroke;
        ctx.globalAlpha = 0.45;
        ctx.lineWidth   = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(plot.x, pt.y);
        ctx.lineTo(plot.x + plot.w, pt.y);
        ctx.moveTo(pt.x, plot.y);
        ctx.lineTo(pt.x, plot.y + plot.h);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.globalAlpha = 0.24;
        ctx.fillStyle   = palette.hoverStroke;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 10, 0, Math.PI * 2);
        ctx.fill();

        ctx.globalAlpha = 1;
        ctx.fillStyle   = palette.hoverStroke;
        ctx.strokeStyle = palette.plateFill;
        ctx.lineWidth   = 2;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 5.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore()
    }

    /**
     * @summary Draws the Grandma Bernoulli lemniscate `(u^2 + v^2)^2 = 8(u^2 - v^2)` and Fuchsian ray.
     * @param {Object} data         Draw options.
     * @param {Object} data.bounds  Plot bounds.
     * @param {Object} data.ctx     Canvas 2D context.
     * @param {Object} data.palette Resolved color palette.
     * @param {Object} data.plot    Plot rectangle.
     */
    static drawGrandmaLandmarks({bounds, ctx, palette, plot}) {
        let me    = this,
            steps = 160;

        ctx.save();
        ctx.beginPath();

        for (let i = 0; i <= steps; i++) {
            let phi = -Math.PI * 0.25 + (Math.PI * 0.5 * i) / steps,
                r   = Math.sqrt(Math.max(0, 8 * Math.cos(2 * phi))),
                pt  = me.paramToScreen({bounds, im: r * Math.sin(phi), plot, re: r * Math.cos(phi)});

            i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)
        }

        ctx.closePath();
        ctx.fillStyle   = palette.boundaryFill;
        ctx.strokeStyle = palette.boundaryStroke;
        ctx.lineWidth   = 1.6;
        ctx.fill();
        ctx.stroke();

        let apex   = me.paramToScreen({bounds, im: 0, plot, re: Math.SQRT2 * 2}),
            rayEnd = me.paramToScreen({bounds, im: 0, plot, re: bounds.reMax});

        ctx.strokeStyle = palette.fuchsianStroke;
        ctx.lineWidth   = 2.6;
        ctx.beginPath();
        ctx.moveTo(apex.x, apex.y);
        ctx.lineTo(rayEnd.x, rayEnd.y);
        ctx.stroke();

        ctx.fillStyle   = palette.fuchsianStroke;
        ctx.strokeStyle = palette.plateFill;
        ctx.lineWidth   = 1.4;
        ctx.beginPath();
        ctx.arc(apex.x, apex.y, 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        if (plot.w >= 210) {
            let lemLbl = me.paramToScreen({bounds, im: 0.78, plot, re: 2.54}),
                rayLbl = me.paramToScreen({bounds, im: 0.08, plot, re: 3.10});

            ctx.font        = '500 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.lineJoin    = 'round';
            ctx.lineWidth   = 3;
            ctx.strokeStyle = palette.sphereFill;

            ctx.fillStyle = palette.boundaryStroke;
            ctx.textAlign = 'left';
            ctx.strokeText('lemniscate Δ=0', lemLbl.x, lemLbl.y);
            ctx.fillText('lemniscate Δ=0', lemLbl.x, lemLbl.y);

            ctx.fillStyle = palette.fuchsianStroke;
            ctx.textAlign = 'center';
            ctx.strokeText('Fuchsian ray', rayLbl.x, rayLbl.y);
            ctx.fillText('Fuchsian ray', rayLbl.x, rayLbl.y)
        }

        ctx.restore()
    }

    /**
     * @summary Draws coordinate gridlines, primary axes, and numeric axis ticks around the plot box.
     * @param {Object} data         Draw options.
     * @param {Object} data.bounds  Plot bounds.
     * @param {Object} data.ctx     Canvas 2D context.
     * @param {String} data.mode    Active slice mode (`'grandma'` or `'maskit'`).
     * @param {Object} data.palette Resolved color palette.
     * @param {Object} data.plot    Plot rectangle.
     */
    static drawGrid({bounds, ctx, mode, palette, plot}) {
        let me = this;

        ctx.save();
        ctx.fillStyle = palette.sphereFill;
        ctx.fillRect(plot.x, plot.y, plot.w, plot.h);
        ctx.lineWidth = 1;
        ctx.font      = '500 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';

        for (let i = 0; i < bounds.reTicks.length; i++) {
            let v  = bounds.reTicks[i],
                pt = me.paramToScreen({bounds, im: bounds.imMin, plot, re: v});

            ctx.strokeStyle = Math.abs(v) < 1e-6 ? palette.axisStroke : palette.gridStroke;
            ctx.beginPath();
            ctx.moveTo(pt.x, plot.y);
            ctx.lineTo(pt.x, plot.y + plot.h);
            ctx.stroke();

            ctx.fillStyle    = palette.subtitleInk;
            ctx.textAlign    = 'center';
            ctx.textBaseline = 'top';
            ctx.fillText(v.toFixed(1), pt.x, plot.y + plot.h + 5)
        }

        for (let i = 0; i < bounds.imTicks.length; i++) {
            let v  = bounds.imTicks[i],
                pt = me.paramToScreen({bounds, im: v, plot, re: bounds.reMin});

            ctx.strokeStyle = Math.abs(v) < 1e-6 ? palette.axisStroke : palette.gridStroke;
            ctx.beginPath();
            ctx.moveTo(plot.x, pt.y);
            ctx.lineTo(plot.x + plot.w, pt.y);
            ctx.stroke();

            ctx.fillStyle    = palette.subtitleInk;
            ctx.textAlign    = 'right';
            ctx.textBaseline = 'middle';
            ctx.fillText(v.toFixed(1), plot.x - 6, pt.y)
        }

        ctx.fillStyle    = palette.subtitleInk;
        ctx.textAlign    = 'right';
        ctx.textBaseline = 'top';
        ctx.fillText(mode === 'maskit' ? 'Re μ' : 'u = Re tₐ', plot.x + plot.w, plot.y + plot.h + 5);
        ctx.textAlign    = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(mode === 'maskit' ? 'Im μ' : 'v = Im tₐ', plot.x + 4, plot.y - 6);
        ctx.restore()
    }

    /**
     * @summary Draws the exact Newton-solved Farey Maskit boundary `dM` (with period-2 shifts) and cusp ticks.
     * @param {Object}   data          Draw options.
     * @param {Object[]} data.boundary Sorted Farey boundary points over `p/q in [0, 1]`.
     * @param {Object}   data.bounds   Plot bounds.
     * @param {Object}   data.ctx      Canvas 2D context.
     * @param {Object}   data.palette  Resolved color palette.
     * @param {Object}   data.plot     Plot rectangle.
     */
    static drawMaskitBoundary({boundary, bounds, ctx, palette, plot}) {
        if (!boundary?.length) return;

        let me     = this,
            shifts = [-2, 0, 2],
            pts    = [];

        for (let s = 0; s < shifts.length; s++) {
            for (let i = s > 0 ? 1 : 0; i < boundary.length; i++) {
                let mu = boundary[i].mu;
                pts.push(me.paramToScreen({bounds, im: mu.im, plot, re: mu.re + shifts[s]}))
            }
        }

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(pts[0].x, plot.y + plot.h + 2);
        for (let i = 0; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.lineTo(pts[pts.length - 1].x, plot.y + plot.h + 2);
        ctx.closePath();
        ctx.fillStyle = palette.boundaryFill;
        ctx.fill();

        ctx.beginPath();
        for (let i = 0; i < pts.length; i++) i === 0 ? ctx.moveTo(pts[i].x, pts[i].y) : ctx.lineTo(pts[i].x, pts[i].y);
        ctx.strokeStyle = palette.boundaryStroke;
        ctx.lineWidth   = 1.9;
        ctx.lineJoin    = 'round';
        ctx.stroke();

        ctx.font         = '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'middle';

        let botLblY  = plot.y + plot.h - 9,
            railBase = me.paramToScreen({bounds, im: 1.44, plot, re: 1.00}).y,
            railY    = Math.min(botLblY - 14, railBase);

        for (let i = 0; i < MASKIT_CUSPS.length; i++) {
            let cusp  = MASKIT_CUSPS[i],
                match = boundary.find(item => item.p === cusp.p && item.q === cusp.q);

            if (!match) continue;

            let pt = me.paramToScreen({bounds, im: match.mu.im, plot, re: match.mu.re});

            if (railY - 8 > pt.y + 4) {
                ctx.save();
                ctx.strokeStyle = palette.boundaryStroke;
                ctx.globalAlpha = 0.50;
                ctx.lineWidth   = 1;
                ctx.setLineDash([2, 3]);
                ctx.beginPath();
                ctx.moveTo(pt.x, pt.y + 4);
                ctx.lineTo(pt.x, railY - 8);
                ctx.stroke();
                ctx.restore()
            }

            ctx.lineJoin    = 'round';
            ctx.lineWidth   = 3.5;
            ctx.strokeStyle = palette.sphereFill;
            ctx.strokeText(cusp.label, pt.x, railY);
            ctx.fillStyle = palette.boundaryStroke;
            ctx.fillText(cusp.label, pt.x, railY)
        }

        if (plot.w >= 210) {
            let topLbl = me.paramToScreen({bounds, im: 2.48, plot, re: 1.00}),
                botLbl = {x: topLbl.x, y: botLblY};

            ctx.font         = '500 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.textAlign    = 'center';
            ctx.textBaseline = 'middle';
            ctx.lineJoin     = 'round';
            ctx.lineWidth    = 3.5;
            ctx.strokeStyle  = palette.sphereFill;
            ctx.fillStyle    = palette.fuchsianStroke;
            ctx.strokeText('Maskit slice M (discrete)', topLbl.x, topLbl.y);
            ctx.fillText('Maskit slice M (discrete)', topLbl.x, topLbl.y);
            ctx.save();
            ctx.globalAlpha = 0.78;
            ctx.fillStyle   = palette.titleInk;
            ctx.strokeText('indiscrete · below ∂M', botLbl.x, botLbl.y);
            ctx.fillText('indiscrete · below ∂M', botLbl.x, botLbl.y);
            ctx.restore()
        }

        ctx.restore()
    }

    /**
     * @summary Draws the subtle dotted Play/Pause orbit loop in parameter space.
     * @param {Object} data         Draw options.
     * @param {Object} data.bounds  Plot bounds.
     * @param {Object} data.ctx     Canvas 2D context.
     * @param {String} data.mode    Active slice mode.
     * @param {Object} data.palette Resolved color palette.
     * @param {Object} data.plot    Plot rectangle.
     */
    static drawOrbitGuide({bounds, ctx, mode, palette, plot}) {
        let me    = this,
            steps = 72;

        ctx.save();
        ctx.strokeStyle = palette.limitStroke;
        ctx.globalAlpha = 0.54;
        ctx.lineWidth   = 1.2;
        ctx.setLineDash([3, 4]);
        ctx.beginPath();

        for (let i = 0; i <= steps; i++) {
            let p  = KleinianMath.orbitParam({mode, t: (Math.PI * 2 * i) / steps}),
                pt = me.paramToScreen({bounds, im: p.im, plot, re: p.re});

            i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)
        }

        ctx.closePath();
        ctx.stroke();
        ctx.restore()
    }

    /**
     * @summary Renders the full Left Parameter Slice Plate (Grandma `(u, v)` or Maskit `mu`-plane).
     * @param {Object} data         Render options.
     * @param {Object} data.ctx     Canvas 2D context.
     * @param {Object} data.palette Resolved color palette.
     * @param {Object} data.plate   Left plate rectangle `{x, y, w, h}`.
     * @param {Object} data.state   Renderer instance.
     */
    static drawParamPlate({ctx, palette, plate, state}) {
        let me     = this,
            mode   = state.mode,
            bounds = me.paramBounds(mode),
            plot   = me.plotRect(plate),
            title  = mode === 'maskit'
                ? (plate.w < 330 ? 'Maskit Slice (μ)' : 'Parameter Slice · Maskit Boundary ∂M')
                : (plate.w < 330 ? 'Grandma Slice (u, v)' : 'Parameter Slice · Grandma Trace Plane'),
            subtitle = mode === 'maskit'
                ? `μ = ${KleinianMath.formatComplex({im: state.paramIm, re: state.paramRe}, 3)}`
                : `tₐ = ${KleinianMath.formatComplex({im: state.paramIm, re: state.paramRe}, 2)}`;

        PlateDraw.drawPlateFrame({ctx, palette, plate, subtitle, title});
        me.drawGrid({bounds, ctx, mode, palette, plot});

        ctx.save();
        ctx.beginPath();
        ctx.rect(plot.x, plot.y, plot.w, plot.h);
        ctx.clip();

        mode === 'maskit'
            ? me.drawMaskitBoundary({boundary: state.fareyBoundary, bounds, ctx, palette, plot})
            : me.drawGrandmaLandmarks({bounds, ctx, palette, plot});

        me.drawOrbitGuide({bounds, ctx, mode, palette, plot});
        me.drawPresetMarkers({bounds, ctx, mode, palette, plot, presetId: state.presetId});
        me.drawActiveHandle({ctx, palette, plot, pt: me.paramToScreen({bounds, im: state.paramIm, plot, re: state.paramRe})});
        ctx.restore();

        ctx.save();
        ctx.strokeStyle = palette.plateStroke;
        ctx.lineWidth   = 1;
        ctx.strokeRect(plot.x, plot.y, plot.w, plot.h);
        ctx.restore()
    }

    /**
     * @summary Draws curated preset landmark dots and non-overlapping labels belonging to the active slice mode.
     * @param {Object} data          Draw options.
     * @param {Object} data.bounds   Plot bounds.
     * @param {Object} data.ctx      Canvas 2D context.
     * @param {String} data.mode     Active slice mode.
     * @param {Object} data.palette  Resolved color palette.
     * @param {Object} data.plot     Plot rectangle.
     * @param {String} data.presetId Active preset id.
     */
    static drawPresetMarkers({bounds, ctx, mode, palette, plot, presetId}) {
        let me      = this,
            presets = KleinianMath.presets.filter(p => p.mode === mode);

        ctx.save();
        ctx.font         = '500 9.5px ui-sans-serif, system-ui, -apple-system, sans-serif';
        ctx.textBaseline = 'middle';

        for (let i = 0; i < presets.length; i++) {
            let p      = presets[i],
                pt     = me.paramToScreen({bounds, im: p.paramIm, plot, re: p.paramRe}),
                active = p.id === presetId;

            ctx.fillStyle   = active ? palette.limitStroke : palette.plateFill;
            ctx.strokeStyle = palette.limitStroke;
            ctx.lineWidth   = active ? 1.8 : 1.2;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, active ? 3.8 : 3.0, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            if (plot.w >= 210) {
                let off = mode === 'grandma'
                    ? (GRANDMA_LABEL_OFFSETS[p.id] || {align: 'left', dx: 7, dy: -8})
                    : (p.id === 'apollonianGasket' ? {align: 'left', dx: 8, dy: -12} : {align: 'center', dx: 0, dy: -13});

                ctx.textAlign   = off.align;
                ctx.lineJoin    = 'round';
                ctx.lineWidth   = 3.5;
                ctx.strokeStyle = palette.sphereFill;
                ctx.strokeText(p.label, pt.x + off.dx, pt.y + off.dy);
                ctx.fillStyle = active ? palette.titleInk : palette.subtitleInk;
                ctx.fillText(p.label, pt.x + off.dx, pt.y + off.dy)
            }
        }

        ctx.restore()
    }

    /**
     * @summary Hit-tests CSS pixels against same-mode preset landmark dots inside the Left Plate.
     * @param {Object} data         Hit-test payload.
     * @param {String} data.mode    Active slice mode (`'grandma'` or `'maskit'`).
     * @param {Object} data.plate   Left plate rectangle.
     * @param {Number} [data.tol=9] Pixel hit radius.
     * @param {Number} data.x       CSS x-coordinate.
     * @param {Number} data.y       CSS y-coordinate.
     * @returns {Object|null}
     */
    static hitTestPreset({mode, plate, tol=9, x, y}) {
        let me      = this,
            bounds  = me.paramBounds(mode),
            plot    = me.plotRect(plate),
            presets = KleinianMath.presets.filter(p => p.mode === mode);

        for (let i = 0; i < presets.length; i++) {
            let p  = presets[i],
                pt = me.paramToScreen({bounds, im: p.paramIm, plot, re: p.paramRe});

            if (Math.hypot(x - pt.x, y - pt.y) <= tol) {
                return p
            }
        }

        return null
    }

    /**
     * @summary Returns the visible parameter-plane coordinate bounds and axis ticks for the given mode.
     * @param {String} mode `'grandma'` or `'maskit'`.
     * @returns {Object}
     */
    static paramBounds(mode) {
        return mode === 'maskit'
            ? {imMax: 2.66, imMin: 1.28,  imTicks: [1.5, 2.0, 2.5],           reMax: 2.30, reMin: -0.30, reTicks: [0.0, 0.5, 1.0, 1.5, 2.0]}
            : {imMax: 0.96, imMin: -0.14, imTicks: [0.0, 0.2, 0.4, 0.6, 0.8], reMax: 3.38, reMin: 1.72,  reTicks: [2.0, 2.5, 3.0]}
    }

    /**
     * @summary Maps a complex parameter `(re, im)` into screen CSS pixels inside `plot`.
     * @param {Object} data        Transform options.
     * @param {Object} data.bounds Plot bounds.
     * @param {Number} data.im     Imaginary coordinate.
     * @param {Object} data.plot   Plot rectangle.
     * @param {Number} data.re     Real coordinate.
     * @returns {{x: Number, y: Number}}
     */
    static paramToScreen({bounds, im, plot, re}) {
        return {
            x: plot.x + ((re - bounds.reMin) / (bounds.reMax - bounds.reMin)) * plot.w,
            y: plot.y + (1 - (im - bounds.imMin) / (bounds.imMax - bounds.imMin)) * plot.h
        }
    }

    /**
     * @summary Computes the inner plot rectangle of the Left Plate, reserving margins for header and axis ticks.
     * @param {Object} plate Left plate rectangle `{x, y, w, h}`.
     * @returns {{h: Number, w: Number, x: Number, y: Number}}
     */
    static plotRect(plate) {
        return {h: Math.max(40, plate.h - 70), w: Math.max(60, plate.w - 56), x: plate.x + 40, y: plate.y + 44}
    }

    /**
     * @summary Converts a CSS pixel position inside the Left Plate into a clamped parameter `{re, im}`.
     * @param {Object} data       Inverse transform payload.
     * @param {String} data.mode  Active slice mode.
     * @param {Object} data.plate Left plate rectangle.
     * @param {Number} data.x     CSS x-coordinate.
     * @param {Number} data.y     CSS y-coordinate.
     * @returns {{im: Number, re: Number}}
     */
    static screenToParam({mode, plate, x, y}) {
        let bounds = this.paramBounds(mode),
            plot   = this.plotRect(plate),
            re     = bounds.reMin + ((x - plot.x) / plot.w) * (bounds.reMax - bounds.reMin),
            im     = bounds.imMin + (1 - (y - plot.y) / plot.h) * (bounds.imMax - bounds.imMin);

        return KleinianMath.clampParam({im, mode, re})
    }
}

export default Neo.setupClass(ParamPlateDraw);
