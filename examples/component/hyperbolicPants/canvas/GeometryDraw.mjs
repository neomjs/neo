import Base             from '../../../../src/core/Base.mjs';
import HyperbolicTiling from '../HyperbolicTiling.mjs';
import PantsMath        from '../PantsMath.mjs';
import PlateDraw        from './PlateDraw.mjs';

/**
 * @summary Pure Canvas2D hyperbolic geometry drawing helpers for the Universal Cover (`P~ subset D`)
 * and Zoomed Quotient Hexagon (`H`) plates.
 *
 * Renders exact Poincaré-disk circular geodesic and hypercycle arcs, alternating `H+` / `H-` Coxeter
 * reflection tiles, translucent Keen–Buser standard collars, concurrent altitudes through `O = (0, 0)`,
 * critical spiraling rays, unfolded/folded geodesic traces, self-intersection crosses, and aim handles.
 *
 * @class Neo.examples.component.hyperbolicPants.canvas.GeometryDraw
 * @extends Neo.core.Base
 */
class GeometryDraw extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.hyperbolicPants.canvas.GeometryDraw'
         * @protected
         */
        className: 'Neo.examples.component.hyperbolicPants.canvas.GeometryDraw'
    }

    /**
     * @summary Computes the screen position of the interactive aim-angle handle offset from the basepoint.
     * @param {Object} data
     * @param {Object} data.ray
     * @param {Object} data.view
     * @returns {{x: Number, y: Number}}
     */
    static aimHandleScreen({ray, view}) {
        let p0  = this.diskToScreen(ray.startDisk, view),
            len = Math.max(24, Math.min(44, view.r * 0.2));

        return {x: p0.x + ray.aimDirDisk.x * len, y: p0.y - ray.aimDirDisk.y * len}
    }

    /**
     * @summary Computes the inward deviation angle `theta in [-1.3, 1.3]` implied by dragging the aim handle.
     * @param {Object} data
     * @param {Object} data.hexagon
     * @param {Object} data.mouse
     * @param {Object} data.plate
     * @param {Number} data.rayX
     * @returns {Number|null}
     */
    static computeAimTheta({hexagon, mouse, plate, rayX}) {
        let view  = this.coverView(plate),
            frame = HyperbolicTiling.pointAndFrameOnCuff1({hexagon, x: rayX}),
            p0    = this.diskToScreen(frame.diskPoint, view),
            dx    = mouse.x - p0.x,
            dy    = p0.y - mouse.y;

        if (Math.hypot(dx, dy) <= 3) {
            return null
        }

        let ch   = Math.cosh(0.05),
            sh   = Math.sinh(0.05),
            z0   = frame.diskPoint,
            zN   = PantsMath.minkowskiToDisk(PantsMath.linComb({a: frame.unfoldedPoint, b: frame.unfoldedNormal,  ca: ch, cb: sh})),
            zT   = PantsMath.minkowskiToDisk(PantsMath.linComb({a: frame.unfoldedPoint, b: frame.unfoldedTangent, ca: ch, cb: sh})),
            nx   = zN.x - z0.x,
            ny   = zN.y - z0.y,
            tx   = zT.x - z0.x,
            ty   = zT.y - z0.y,
            dotN = (dx * nx + dy * ny) / (Math.hypot(nx, ny) || 1),
            dotT = (dx * tx + dy * ty) / (Math.hypot(tx, ty) || 1);

        return Math.max(-1.3, Math.min(1.3, Math.atan2(dotT, Math.max(1e-6, dotN))))
    }

    /**
     * @summary Computes the fitted disk-to-screen transform for the universal cover plate (`P~ subset D`).
     * @param {Object} plate `{h, w, x, y}` CSS pixel rectangle.
     * @returns {{cx: Number, cy: Number, r: Number}}
     */
    static coverView(plate) {
        let topPad = 34,
            botPad = 14,
            availW = Math.max(40, plate.w - 24),
            availH = Math.max(40, plate.h - topPad - botPad);

        return {cx: plate.x + plate.w * 0.5, cy: plate.y + topPad + availH * 0.5, r: Math.min(availW, availH) * 0.48}
    }

    /**
     * @summary Converts a Poincaré disk point `(x, y)` (math +y up) into CSS pixel coordinates.
     * @param {{x: Number, y: Number}}             z
     * @param {{cx: Number, cy: Number, r: Number}} view
     * @returns {{x: Number, y: Number}}
     */
    static diskToScreen(z, view) {
        return {x: view.cx + z.x * view.r, y: view.cy - z.y * view.r}
    }

    /**
     * @summary Draws the three concurrent altitudes `A_1, A_2, A_3` and orthocenter marker `O = (0, 0)`.
     * @param {Object} data
     * @param {Object} data.ctx
     * @param {Object} data.hexagon
     * @param {Object} data.palette
     * @param {Object} data.view
     */
    static drawAltitudes({ctx, hexagon, palette, view}) {
        let me = this;

        ctx.save();
        ctx.strokeStyle = palette.altitudeStroke;
        ctx.lineWidth   = 1.25;
        ctx.setLineDash([4, 4]);

        for (let i = 0; i < hexagon.altitudes.length; i++) {
            ctx.beginPath();
            me.traceDiskArc({arc: hexagon.altitudes[i].arc, ctx, moveFirst: true, view});
            ctx.stroke()
        }

        let ctr = me.diskToScreen({x: 0, y: 0}, view);

        ctx.setLineDash([]);
        ctx.fillStyle   = palette.plateFill;
        ctx.strokeStyle = palette.altitudeStroke;
        ctx.lineWidth   = 1.5;
        ctx.beginPath();
        ctx.arc(ctr.x, ctr.y, 3.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = palette.plateFill;
        ctx.beginPath();
        ctx.arc(ctr.x + 11, ctr.y - 9, 6.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle    = palette.subtitleInk;
        ctx.font         = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('O', ctr.x + 11, ctr.y - 9);
        ctx.restore()
    }

    /**
     * @summary Draws one Keen–Buser standard collar region (translucent fill + dashed hypercycle border).
     * @param {Object} data
     * @param {Object} data.collar
     * @param {Object} data.ctx
     * @param {String} data.fill
     * @param {String} data.stroke
     * @param {Object} data.view
     */
    static drawCollar({collar, ctx, fill, stroke, view}) {
        let me = this;

        ctx.save();
        ctx.beginPath();
        me.traceDiskArc({arc: collar.cuffArc, ctx, moveFirst: true, view});
        me.traceDiskArc({arc: collar.seamB, ctx, moveFirst: false, view});
        me.traceDiskArc({arc: collar.reverseArc, ctx, moveFirst: false, view});
        me.traceDiskArc({arc: collar.seamA, ctx, moveFirst: false, view});
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();

        ctx.beginPath();
        me.traceDiskArc({arc: collar.arc, ctx, moveFirst: true, view});
        ctx.strokeStyle = stroke;
        ctx.lineWidth   = 1.25;
        ctx.setLineDash([3, 3]);
        ctx.stroke();
        ctx.restore()
    }

    /**
     * @summary Renders the left plate: Universal Cover `P~ subset D` with Coxeter tiles, collars, altitudes,
     * critical spiraling rays, unfolded geodesic ray, and draggable basepoint + aim-angle handles.
     * @param {Object} data
     * @param {Object} data.ctx
     * @param {Object} data.palette
     * @param {Object} data.plate
     * @param {Object} data.state
     */
    static drawCoverPlate({ctx, palette, plate, state}) {
        let me         = this,
            view       = me.coverView(plate),
            cuffColors = [palette.cuff1, palette.cuff2, palette.cuff3],
            cuffFills  = [palette.cuff1Fill, palette.cuff2Fill, palette.cuff3Fill];

        let title = plate.w < 360 ? 'Universal Cover (𝔻)' : 'Universal Cover · Poincaré Disk 𝔻';

        PlateDraw.drawPlateFrame({ctx, palette, plate, subtitle: `${state.tiling.length} tiles · O=(0,0)`, title});

        ctx.save();
        ctx.beginPath();
        ctx.arc(view.cx, view.cy, view.r, 0, Math.PI * 2);
        ctx.fillStyle = palette.diskFill;
        ctx.fill();
        ctx.clip();

        let tiles = state.options.tiling ? state.tiling : state.tiling.slice(0, 2);

        for (let i = tiles.length - 1; i >= 0; i--) {
            let tile = tiles[i];

            me.traceHexPath({ctx, edges: tile.edges, view});
            ctx.fillStyle   = tile.sheet > 0 ? palette.tileFrontFill : palette.tileBackFill;
            ctx.fill();
            ctx.strokeStyle = palette.seamStroke;
            ctx.lineWidth   = tile.depth === 0 ? 1.1 : 0.7;
            ctx.stroke();

            for (let c = 0; c < 3; c++) {
                ctx.beginPath();
                me.traceDiskArc({arc: tile.edges[2 * c].arc, ctx, moveFirst: true, view});
                ctx.strokeStyle = cuffColors[c];
                ctx.lineWidth   = tile.depth <= 1 ? 2.4 : 1.15;
                ctx.stroke()
            }
        }

        if (state.options.collars) {
            for (let c = 0; c < 3; c++) {
                me.drawCollar({collar: state.collars[c], ctx, fill: cuffFills[c], stroke: cuffColors[c], view})
            }
        }

        state.options.altitudes && me.drawAltitudes({ctx, hexagon: state.hexagon, palette, view});

        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.lineWidth   = 1.25;
        ctx.globalAlpha = 0.7;

        for (let i = 0; i < state.criticalRays.length; i++) {
            let crit = state.criticalRays[i];

            ctx.beginPath();
            me.traceDiskArc({arc: crit.arc, ctx, moveFirst: true, view});
            ctx.strokeStyle = crit.cuffTarget === 'cuff2' ? palette.cuff2 : palette.cuff3;
            ctx.stroke()
        }

        ctx.restore();

        let rayColor = PlateDraw.fateColor(state.ray.fate, palette);

        if (state.ray.unfoldedArc) {
            ctx.save();
            ctx.beginPath();
            me.traceDiskArc({arc: state.ray.unfoldedArc, ctx, moveFirst: true, view});
            ctx.strokeStyle = rayColor;
            ctx.lineWidth   = 6;
            ctx.globalAlpha = 0.22;
            ctx.stroke();
            ctx.lineWidth   = 2.35;
            ctx.globalAlpha = 1;
            ctx.stroke();
            ctx.restore()
        }

        let p0   = me.diskToScreen(state.ray.startDisk, view),
            pAim = me.aimHandleScreen({ray: state.ray, view});

        ctx.save();
        ctx.strokeStyle = rayColor;
        ctx.lineWidth   = 1.6;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(pAim.x, pAim.y);
        ctx.stroke();

        ctx.fillStyle = palette.plateFill;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(pAim.x, pAim.y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle   = rayColor;
        ctx.strokeStyle = palette.plateFill;
        ctx.lineWidth   = 2;
        ctx.beginPath();
        ctx.arc(p0.x, p0.y, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
        ctx.restore();

        ctx.save();
        ctx.strokeStyle = palette.diskStroke;
        ctx.lineWidth   = 1.5;
        ctx.beginPath();
        ctx.arc(view.cx, view.cy, view.r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore()
    }

    /**
     * @summary Resolves a primary press on the Universal Cover plate into `'aim'`, `'basepoint'`, or `null`.
     * @param {Object} data
     * @param {Object} data.mouse
     * @param {Object} data.plate
     * @param {Object} data.ray
     * @returns {String|null}
     */
    static resolveCoverDrag({mouse, plate, ray}) {
        let me   = this,
            view = me.coverView(plate),
            p0   = me.diskToScreen(ray.startDisk, view),
            pAim = me.aimHandleScreen({ray, view}),
            d0   = Math.hypot(mouse.x - p0.x, mouse.y - p0.y),
            dAim = Math.hypot(mouse.x - pAim.x, mouse.y - pAim.y);

        if (dAim <= 16 && dAim < d0) return 'aim';
        return Math.hypot(mouse.x - view.cx, mouse.y - view.cy) <= view.r + 6 ? 'basepoint' : null
    }

    /**
     * @summary Converts a CSS pixel point back into Poincaré disk coordinates `(x, y)` (math +y up).
     * @param {{x: Number, y: Number}}             pt
     * @param {{cx: Number, cy: Number, r: Number}} view
     * @returns {{x: Number, y: Number}}
     */
    static screenToDisk(pt, view) {
        return {x: (pt.x - view.cx) / view.r, y: (view.cy - pt.y) / view.r}
    }

    /**
     * @summary Traces an exact Poincaré disk arc or straight chord onto `ctx`.
     * @param {Object}  data
     * @param {Object}  data.arc
     * @param {Object}  data.ctx
     * @param {Boolean} [data.moveFirst=true]
     * @param {Object}  data.view
     */
    static traceDiskArc({arc, ctx, moveFirst=true, view}) {
        let me = this,
            p1 = me.diskToScreen(arc.z1, view),
            p2 = me.diskToScreen(arc.z2, view);

        moveFirst && ctx.moveTo(p1.x, p1.y);

        if (arc.straight) {
            ctx.lineTo(p2.x, p2.y);
            return
        }

        let ctr = me.diskToScreen({x: arc.cx, y: arc.cy}, view);

        ctx.arc(ctr.x, ctr.y, arc.r * view.r, -arc.a1, -arc.a2, arc.anticlockwise)
    }

    /**
     * @summary Traces the closed 6-edge hyperbolic boundary path of a right-angled hexagon onto `ctx`.
     * @param {Object}   data
     * @param {Object}   data.ctx
     * @param {Object[]} data.edges
     * @param {Object}   data.view
     */
    static traceHexPath({ctx, edges, view}) {
        ctx.beginPath();

        for (let k = 0; k < 6; k++) {
            this.traceDiskArc({arc: edges[k].arc, ctx, moveFirst: k === 0, view})
        }

        ctx.closePath()
    }
}

export default Neo.setupClass(GeometryDraw);
