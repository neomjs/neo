import Base         from '../../../../src/core/Base.mjs';
import KleinianMath from '../KleinianMath.mjs';
import PlateDraw    from './PlateDraw.mjs';

const ISO_LABELS = ['I(a)', 'I(b)', 'I(A)', 'I(B)'];

/**
 * @summary Right-plate Canvas2D drafting helpers for the Riemann Sphere `C hat` showcase.
 *
 * Renders the closed fractal Kleinian limit set `Lambda(Gamma)`, depth-graded translucent nested pearls
 * with restrained specular rim highlights, generator isometric circles `I(a), I(b), I(A), I(B)`, parabolic
 * commutator fixed points, Maskit unit-circle framing, and an auto-clamped hover inspection pill.
 *
 * @class Neo.examples.component.kleinianPearls.canvas.RiemannPlateDraw
 * @extends Neo.core.Base
 */
class RiemannPlateDraw extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.kleinianPearls.canvas.RiemannPlateDraw'
         * @protected
         */
        className: 'Neo.examples.component.kleinianPearls.canvas.RiemannPlateDraw'
    }

    /**
     * @summary Draws the on-canvas inspection callout pill for the hovered pearl without clipping plate edges.
     * @param {Object} data         Callout options.
     * @param {Object} data.ctx     Canvas 2D context.
     * @param {Object} data.inner   Clipped inner stage rectangle.
     * @param {String} data.mode    Active slice mode (`'grandma'` or `'maskit'`).
     * @param {Object} data.palette Resolved color palette.
     * @param {Object} data.pearl   Hovered pearl record.
     * @param {Object} data.view    Riemann view transform.
     */
    static drawHoverCallout({ctx, inner, mode, palette, pearl, view}) {
        let pt    = this.worldToScreen({im: pearl.cy, re: pearl.cx}, view),
            sr    = pearl.r * view.scale,
            line1 = `word ${pearl.word || 'H₁'} · depth ${pearl.depth}`,
            line2 = mode === 'maskit'
                ? `r = ${pearl.r.toFixed(4)} · κ = ${(1 / pearl.r).toFixed(2)}`
                : `r = ${pearl.r.toFixed(4)} · (${pearl.cx.toFixed(2)}, ${pearl.cy.toFixed(2)})`,
            line3 = `tr(W) = ${KleinianMath.formatComplex(pearl.tr, 2)}`,
            boxW  = Math.min(inner.w - 16, 206),
            boxH  = 52,
            pad   = 8,
            boxX  = pt.x + Math.min(sr + 10, 46),
            boxY  = pt.y - boxH * 0.5;

        if (boxX + boxW > inner.x + inner.w - pad) boxX = pt.x - Math.min(sr + 10, 46) - boxW;
        boxX = Math.max(inner.x + pad, Math.min(inner.x + inner.w - boxW - pad, boxX));
        boxY = Math.max(inner.y + pad, Math.min(inner.y + inner.h - boxH - pad, boxY));

        ctx.save();
        ctx.fillStyle   = palette.calloutBg;
        ctx.strokeStyle = palette.calloutBorder;
        ctx.lineWidth   = 1;
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(boxX, boxY, boxW, boxH, 6) : ctx.rect(boxX, boxY, boxW, boxH);
        ctx.fill();
        ctx.stroke();

        ctx.textAlign    = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle    = palette.titleInk;
        ctx.font         = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(line1, boxX + 9, boxY + 7);
        ctx.fillStyle = palette.subtitleInk;
        ctx.font      = '500 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(line2, boxX + 9, boxY + 22);
        ctx.fillText(line3, boxX + 9, boxY + 36);
        ctx.restore()
    }

    /**
     * @summary Draws generator isometric circles `I(a), I(b), I(A), I(B)` and commutator fixed points `P_0..P_3`.
     * @param {Object}   data             Draw options.
     * @param {Object[]} data.commutators Parabolic commutator fixed points.
     * @param {Object}   data.ctx         Canvas 2D context.
     * @param {Object}   data.inner       Clipped inner stage rectangle.
     * @param {Object[]} data.isometrics  Isometric circle descriptors.
     * @param {Object}   data.palette     Resolved color palette.
     * @param {Object}   data.view        Riemann view transform.
     */
    static drawIsometrics({commutators, ctx, inner, isometrics, palette, view}) {
        let me      = this,
            stageCx = inner ? inner.x + inner.w * 0.5 : view.cx,
            stageCy = inner ? inner.y + inner.h * 0.5 : view.cy;

        ctx.save();
        ctx.strokeStyle  = palette.isoStroke;
        ctx.fillStyle    = palette.isoStroke;
        ctx.lineWidth    = 1.75;
        ctx.setLineDash([5, 4]);
        ctx.font         = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'middle';

        for (let i = 0; i < isometrics.length; i++) {
            let iso = isometrics[i];
            if (!iso || iso.r * view.scale > 4000) continue;

            let ctr = me.worldToScreen({im: iso.cy, re: iso.cx}, view),
                sr  = iso.r * view.scale;

            ctx.beginPath();
            ctx.arc(ctr.x, ctr.y, sr, 0, Math.PI * 2);
            ctx.stroke();

            if (sr >= 18) {
                let ang = Math.atan2(stageCy - ctr.y, stageCx - ctr.x),
                    rad = Math.max(12, sr - 14),
                    lx  = ctr.x + Math.cos(ang) * rad,
                    ly  = ctr.y + Math.sin(ang) * rad;

                if (inner) {
                    lx = Math.max(inner.x + 24, Math.min(inner.x + inner.w - 24, lx));
                    ly = Math.max(inner.y + 14, Math.min(inner.y + inner.h - 14, ly))
                }

                ctx.save();
                ctx.setLineDash([]);
                ctx.fillStyle   = palette.calloutBg;
                ctx.strokeStyle = palette.isoStroke;
                ctx.lineWidth   = 1;
                ctx.beginPath();
                ctx.roundRect ? ctx.roundRect(lx - 18, ly - 9, 36, 18, 4) : ctx.rect(lx - 18, ly - 9, 36, 18);
                ctx.fill();
                ctx.stroke();
                ctx.fillStyle = palette.isoStroke;
                ctx.fillText(ISO_LABELS[i], lx, ly + 0.5);
                ctx.restore()
            }
        }

        ctx.setLineDash([]);

        if (commutators?.length) {
            ctx.strokeStyle = palette.boundaryStroke;
            ctx.fillStyle   = palette.plateFill;
            ctx.lineWidth   = 1.5;

            for (let i = 0; i < commutators.length; i++) {
                let z = commutators[i];
                if (!z || !Number.isFinite(z.re) || !Number.isFinite(z.im)) continue;

                let pt = me.worldToScreen(z, view),
                    sz = 3.4;

                ctx.beginPath();
                ctx.moveTo(pt.x, pt.y - sz);
                ctx.lineTo(pt.x + sz, pt.y);
                ctx.lineTo(pt.x, pt.y + sz);
                ctx.lineTo(pt.x - sz, pt.y);
                ctx.closePath();
                ctx.fill();
                ctx.stroke()
            }
        }

        ctx.restore()
    }

    /**
     * @summary Draws the closed fractal Kleinian limit set `Lambda(Gamma)` with soft halo and razor-sharp ink stroke.
     * @param {Object}   data         Draw options.
     * @param {Object}   data.ctx     Canvas 2D context.
     * @param {Object}   data.inner   Inner stage rectangle.
     * @param {Object}   data.palette Resolved color palette.
     * @param {Object[]} data.points  Ordered limit-set polyline points `{re, im}`.
     * @param {Object}   data.view    Riemann view transform.
     */
    static drawLimitSet({ctx, inner, palette, points, view}) {
        if (!points?.length) return;

        let me      = this,
            maxJump = Math.max(inner.w, inner.h) * 2.5,
            prev    = null;

        ctx.save();
        ctx.beginPath();

        for (let i = 0; i < points.length; i++) {
            let pt = me.worldToScreen(points[i], view);
            !prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > maxJump ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y);
            prev = pt
        }

        let first = me.worldToScreen(points[0], view);
        prev && Math.hypot(first.x - prev.x, first.y - prev.y) <= maxJump && ctx.lineTo(first.x, first.y);

        ctx.lineJoin    = 'round';
        ctx.lineCap     = 'round';
        ctx.strokeStyle = palette.limitGlow;
        ctx.lineWidth   = 4.4;
        ctx.stroke();

        ctx.strokeStyle = palette.limitStroke;
        ctx.lineWidth   = 1.65;
        ctx.stroke();
        ctx.restore()
    }

    /**
     * @summary Draws translucent jewel-toned nested pearls with depth shading, specular rim crescent, and hover halo.
     * @param {Object}      data         Draw options.
     * @param {Object}      data.ctx     Canvas 2D context.
     * @param {Object|null} data.hovered Currently hovered pearl (if any).
     * @param {String}      [data.mode]  Active slice mode (`'grandma'` or `'maskit'`).
     * @param {Object}      data.palette Resolved color palette.
     * @param {Object[]}    data.pearls  Nested pearl list.
     * @param {Object}      data.view    Riemann view transform.
     */
    static drawPearls({ctx, hovered, mode='grandma', palette, pearls, view}) {
        if (!pearls?.length) return;

        let me        = this,
            isGrandma = mode === 'grandma',
            fills     = [palette.pearlFillA, palette.pearlFillB, palette.pearlFillA, palette.pearlFillC],
            order     = pearls.slice().sort((p1, p2) => p2.r - p1.r);

        ctx.save();

        for (let i = 0; i < order.length; i++) {
            let p  = order[i],
                sr = p.r * view.scale;

            if (sr < 0.8 || sr > 3200) continue;

            let pt    = me.worldToScreen({im: p.cy, re: p.cx}, view),
                alpha = isGrandma
                    ? (sr > 110 ? 0.36 : sr > 64 ? 0.54 : p.depth >= 4 ? 0.45 : 0.72)
                    : 1;

            ctx.globalAlpha = alpha;
            ctx.fillStyle   = p.gen >= 0 ? fills[p.gen & 3] : palette.pearlFillC;
            ctx.strokeStyle = palette.pearlStroke;
            ctx.lineWidth   = sr > 24 ? (isGrandma ? 0.85 : 1.1) : 0.75;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, sr, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            let maxSpec = isGrandma ? 64 : 360;

            if (sr >= 12 && sr <= maxSpec) {
                ctx.strokeStyle = palette.pearlSpec;
                ctx.lineWidth   = Math.min(2.0, Math.max(0.9, sr * 0.045));
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, sr * 0.85, -Math.PI * 0.80, -Math.PI * 0.36);
                ctx.stroke()
            }
        }

        ctx.globalAlpha = 1;

        if (hovered) {
            let pt = me.worldToScreen({im: hovered.cy, re: hovered.cx}, view),
                sr = hovered.r * view.scale;

            ctx.strokeStyle = palette.hoverStroke;
            ctx.lineWidth   = 4.5;
            ctx.globalAlpha = 0.24;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, sr, 0, Math.PI * 2);
            ctx.stroke();
            ctx.globalAlpha = 1;
            ctx.lineWidth   = 2.1;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, sr, 0, Math.PI * 2);
            ctx.stroke()
        }

        ctx.restore()
    }

    /**
     * @summary Renders the full Right Plate: Riemann Sphere `C hat` with guides, pearls, isometrics, limit set,
     * hover callout pill, and zoom badge.
     * @param {Object} data         Render options.
     * @param {Object} data.ctx     Canvas 2D context.
     * @param {Object} data.palette Resolved color palette.
     * @param {Object} data.plate   Right plate rectangle `{x, y, w, h}`.
     * @param {Object} data.state   Renderer instance.
     */
    static drawRiemannPlate({ctx, palette, plate, state}) {
        let me     = this,
            inner  = me.innerRect(plate),
            view   = me.riemannView({halfSpan: state.halfSpan, plate, viewCenter: state.viewCenter}),
            preset = KleinianMath.getPreset(state.presetId),
            zoom   = preset.halfSpan / Math.max(1e-4, state.halfSpan),
            title  = plate.w < 340 ? 'Riemann Sphere ℂP¹' : 'Riemann Sphere ℂP¹ · Limit Set Λ(Γ)',
            sub    = `${state.limitSet?.points?.length || 0} pts · ${state.pearls?.length || 0} pearls`;

        PlateDraw.drawPlateFrame({ctx, palette, plate, subtitle: sub, title});

        ctx.save();
        ctx.beginPath();
        ctx.rect(inner.x, inner.y, inner.w, inner.h);
        ctx.fillStyle = palette.sphereFill;
        ctx.fill();
        ctx.clip();

        me.drawStageGuides({ctx, inner, mode: state.mode, palette, view});
        state.options.pearls    && me.drawPearls({ctx, hovered: state.hoveredPearl, mode: state.mode, palette, pearls: state.pearls, view});
        state.options.isometric && me.drawIsometrics({commutators: state.limitSet?.commutators, ctx, inner, isometrics: state.isometricCircles, palette, view});
        state.options.limit     && me.drawLimitSet({ctx, inner, palette, points: state.limitSet?.points, view});
        state.options.pearls && state.hoveredPearl && me.drawHoverCallout({ctx, inner, mode: state.mode, palette, pearl: state.hoveredPearl, view});

        if (Math.abs(zoom - 1) > 0.04 || Math.hypot(state.viewCenter.re, state.viewCenter.im) > 0.02) {
            let label = `${zoom.toFixed(1)}× · 0 reset`,
                bw    = label.length * 6.2 + 14,
                bh    = 20,
                bx    = inner.x + inner.w - bw - 8,
                by    = inner.y + inner.h - bh - 8;

            ctx.fillStyle   = palette.calloutBg;
            ctx.strokeStyle = palette.calloutBorder;
            ctx.lineWidth   = 1;
            ctx.beginPath();
            ctx.roundRect ? ctx.roundRect(bx, by, bw, bh, 4) : ctx.rect(bx, by, bw, bh);
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle    = palette.subtitleInk;
            ctx.font         = '500 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.textAlign    = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, bx + bw * 0.5, by + bh * 0.5 + 0.5)
        }

        ctx.restore();

        ctx.save();
        ctx.strokeStyle = palette.plateStroke;
        ctx.lineWidth   = 1;
        ctx.strokeRect(inner.x, inner.y, inner.w, inner.h);
        ctx.restore()
    }

    /**
     * @summary Draws faint coordinate axes and unit-circle reference bezel on the Riemann Sphere stage.
     * @param {Object} data         Guide options.
     * @param {Object} data.ctx     Canvas 2D context.
     * @param {Object} data.inner   Inner stage rectangle.
     * @param {String} data.mode    Active slice mode.
     * @param {Object} data.palette Resolved color palette.
     * @param {Object} data.view    Riemann view transform.
     */
    static drawStageGuides({ctx, inner, mode, palette, view}) {
        let origin = this.worldToScreen({im: 0, re: 0}, view);

        ctx.save();
        ctx.strokeStyle = palette.gridStroke;
        ctx.lineWidth   = 1;
        ctx.beginPath();
        ctx.moveTo(inner.x, origin.y);
        ctx.lineTo(inner.x + inner.w, origin.y);
        ctx.moveTo(origin.x, inner.y);
        ctx.lineTo(origin.x, inner.y + inner.h);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(origin.x, origin.y, view.scale, 0, Math.PI * 2);

        if (mode === 'maskit') {
            ctx.strokeStyle = palette.fuchsianStroke;
            ctx.lineWidth   = 1.5;
            ctx.stroke()
        } else {
            ctx.strokeStyle = palette.gridStroke;
            ctx.setLineDash([3, 4]);
            ctx.stroke();
            ctx.setLineDash([])
        }

        ctx.restore()
    }

    /**
     * @summary Computes the clipped inner drawing stage rectangle inside the Right Plate.
     * @param {Object} plate Right plate rectangle `{x, y, w, h}`.
     * @returns {{h: Number, w: Number, x: Number, y: Number}}
     */
    static innerRect(plate) {
        return {h: Math.max(40, plate.h - 44), w: Math.max(40, plate.w - 24), x: plate.x + 12, y: plate.y + 32}
    }

    /**
     * @summary Computes the square-aspect world-to-screen transform for the Riemann Sphere stage.
     * @param {Object} data            View parameters.
     * @param {Number} data.halfSpan   World half-span visible along the shorter axis.
     * @param {Object} data.plate      Right plate rectangle `{x, y, w, h}`.
     * @param {Object} data.viewCenter World center `{re, im}`.
     * @returns {{centerX: Number, centerY: Number, cx: Number, cy: Number, scale: Number}}
     */
    static riemannView({halfSpan, plate, viewCenter}) {
        let inner = this.innerRect(plate);

        return {
            centerX: viewCenter.re,
            centerY: viewCenter.im,
            cx     : inner.x + inner.w * 0.5,
            cy     : inner.y + inner.h * 0.5,
            scale  : (Math.min(inner.w, inner.h) * 0.5) / Math.max(1e-4, halfSpan)
        }
    }

    /**
     * @summary Converts a CSS pixel point into Riemann-sphere world coordinates `{re, im}`.
     * @param {{x: Number, y: Number}} pt   CSS pixel coordinates.
     * @param {Object}                 view Transform from {@link #riemannView}.
     * @returns {{im: Number, re: Number}}
     */
    static screenToWorld(pt, view) {
        return {im: view.centerY - (pt.y - view.cy) / view.scale, re: view.centerX + (pt.x - view.cx) / view.scale}
    }

    /**
     * @summary Converts a Riemann-sphere world coordinate `{re, im}` into CSS pixel coordinates.
     * @param {{im: Number, re: Number}} z    World point.
     * @param {Object}                   view Transform from {@link #riemannView}.
     * @returns {{x: Number, y: Number}}
     */
    static worldToScreen(z, view) {
        return {x: view.cx + (z.re - view.centerX) * view.scale, y: view.cy - (z.im - view.centerY) * view.scale}
    }
}

export default Neo.setupClass(RiemannPlateDraw);
