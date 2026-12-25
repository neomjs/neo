import Base         from '../../../../src/core/Base.mjs';
import GeometryDraw from './GeometryDraw.mjs';
import PlateDraw    from './PlateDraw.mjs';

/**
 * @summary Pure Canvas2D drawing helpers for the Zoomed Quotient Hexagon (`H`) plate.
 *
 * Fits the right-angled hyperbolic hexagon `H` into the upper-right plate, renders Keen–Buser standard
 * collars, concurrent altitudes, color-coded cuffs `beta_1, beta_2, beta_3`, solid front-sheet (`H+`)
 * and dashed back-sheet (`H-`) geodesic bounces, and a glowing `x` at any same-sheet self-intersection.
 *
 * @class Neo.examples.component.hyperbolicPants.canvas.QuotientDraw
 * @extends Neo.core.Base
 */
class QuotientDraw extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.hyperbolicPants.canvas.QuotientDraw'
         * @protected
         */
        className: 'Neo.examples.component.hyperbolicPants.canvas.QuotientDraw'
    }

    /**
     * @summary Renders the upper-right Zoomed Quotient Hexagon `H` plate with folded ray bounces and `x` marker.
     * @param {Object} data
     * @param {Object} data.ctx
     * @param {Object} data.palette
     * @param {Object} data.plate
     * @param {Object} data.state
     */
    static drawQuotientPlate({ctx, palette, plate, state}) {
        let me         = this,
            hex        = state.hexagon,
            view       = me.quotientView({hexagon: hex, plate}),
            cuffColors = [palette.cuff1, palette.cuff2, palette.cuff3],
            cuffFills  = [palette.cuff1Fill, palette.cuff2Fill, palette.cuff3Fill],
            cuffLabels = ['β₁', 'β₂', 'β₃'];

        PlateDraw.drawPlateFrame({ctx, palette, plate, subtitle: 'solid H⁺ · dashed H⁻', title: 'Quotient Hexagon H'});

        ctx.save();
        ctx.beginPath();
        ctx.rect(plate.x + 1, plate.y + 26, plate.w - 2, Math.max(1, plate.h - 27));
        ctx.clip();

        GeometryDraw.traceHexPath({ctx, edges: hex.edges, view});
        ctx.fillStyle = palette.tileFrontFill;
        ctx.fill();

        if (state.options.collars) {
            for (let c = 0; c < 3; c++) {
                GeometryDraw.drawCollar({collar: state.collars[c], ctx, fill: cuffFills[c], stroke: cuffColors[c], view})
            }
        }

        state.options.altitudes && GeometryDraw.drawAltitudes({ctx, hexagon: hex, palette, view});

        for (let k = 0; k < 6; k++) {
            let edge = hex.edges[k];

            ctx.beginPath();
            GeometryDraw.traceDiskArc({arc: edge.arc, ctx, moveFirst: true, view});

            if (edge.kind === 'cuff') {
                let c   = k / 2,
                    p1  = GeometryDraw.diskToScreen(edge.arc.z1, view),
                    p2  = GeometryDraw.diskToScreen(edge.arc.z2, view),
                    mid = GeometryDraw.diskToScreen(edge.arc.zm, view),
                    nx  = -(p2.y - p1.y),
                    ny  = p2.x - p1.x,
                    nl  = Math.hypot(nx, ny) || 1;

                if (nx * (mid.x - view.cx) + ny * (mid.y - view.cy) < 0) {
                    nx = -nx;
                    ny = -ny
                }

                ctx.strokeStyle = cuffColors[c];
                ctx.lineWidth   = 3;
                ctx.stroke();
                ctx.fillStyle    = cuffColors[c];
                ctx.font         = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
                ctx.textAlign    = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(cuffLabels[c], mid.x + (nx / nl) * 16, mid.y + (ny / nl) * 16)
            } else {
                ctx.strokeStyle = palette.seamStroke;
                ctx.lineWidth   = 1.4;
                ctx.stroke()
            }
        }

        let rayColor = PlateDraw.fateColor(state.ray.fate, palette),
            segs     = state.ray.foldedSegments;

        for (let i = 0; i < segs.length; i++) {
            let seg = segs[i];

            ctx.save();
            ctx.beginPath();
            GeometryDraw.traceDiskArc({arc: seg.arc, ctx, moveFirst: true, view});
            ctx.strokeStyle = rayColor;
            ctx.lineWidth   = seg.sheet > 0 ? 2.4 : 2.0;
            ctx.setLineDash(seg.sheet > 0 ? [] : [6, 4]);
            ctx.stroke();
            ctx.restore()
        }

        let startPt = GeometryDraw.diskToScreen(state.ray.startFoldedDisk, view);

        ctx.fillStyle   = state.ray.sheet > 0 ? rayColor : palette.plateFill;
        ctx.strokeStyle = rayColor;
        ctx.lineWidth   = 2;
        ctx.beginPath();
        ctx.arc(startPt.x, startPt.y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        if (state.ray.selfPointDisk) {
            let sp = GeometryDraw.diskToScreen(state.ray.selfPointDisk, view),
                s  = 6;

            ctx.fillStyle = palette.selfFill;
            ctx.beginPath();
            ctx.arc(sp.x, sp.y, 12, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = palette.selfColor;
            ctx.lineWidth   = 2.6;
            ctx.lineCap     = 'round';
            ctx.beginPath();
            ctx.moveTo(sp.x - s, sp.y - s);
            ctx.lineTo(sp.x + s, sp.y + s);
            ctx.moveTo(sp.x + s, sp.y - s);
            ctx.lineTo(sp.x - s, sp.y + s);
            ctx.stroke()
        } else if (segs.length > 0) {
            let endPt = GeometryDraw.diskToScreen(segs[segs.length - 1].arc.z2, view);

            ctx.fillStyle = rayColor;
            ctx.beginPath();
            ctx.arc(endPt.x, endPt.y, 4, 0, Math.PI * 2);
            ctx.fill()
        }

        ctx.restore()
    }

    /**
     * @summary Computes the fitted zoomed disk-to-screen transform framing the quotient hexagon `H`.
     * @param {Object} data
     * @param {Object} data.hexagon
     * @param {Object} data.plate
     * @returns {{cx: Number, cy: Number, r: Number}}
     */
    static quotientView({hexagon, plate}) {
        let minX = Infinity,
            maxX = -Infinity,
            minY = Infinity,
            maxY = -Infinity;

        for (let i = 0; i < 6; i++) {
            for (let pt of [hexagon.diskVertices[i], hexagon.edges[i].arc.zm]) {
                if (pt.x < minX) minX = pt.x;
                if (pt.x > maxX) maxX = pt.x;
                if (pt.y < minY) minY = pt.y;
                if (pt.y > maxY) maxY = pt.y
            }
        }

        let spanX  = Math.max(0.25, maxX - minX),
            spanY  = Math.max(0.25, maxY - minY),
            topPad = 42,
            availW = Math.max(40, plate.w - 56),
            availH = Math.max(40, plate.h - topPad - 24),
            r      = Math.min(availW / spanX, availH / spanY) * 0.86;

        return {cx: plate.x + plate.w * 0.5 - (minX + maxX) * 0.5 * r, cy: plate.y + topPad + availH * 0.5 + (minY + maxY) * 0.5 * r, r}
    }
}

export default Neo.setupClass(QuotientDraw);
