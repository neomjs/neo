import Base       from '../../../../src/core/Base.mjs';
import HopfMath   from '../HopfMath.mjs';
import PlateDraw  from './PlateDraw.mjs';
import Quaternion from '../Quaternion.mjs';

const DEG         = Math.PI / 180,
      GLOBE_BASIS = Quaternion.cameraBasis({dist: 1, pitch: 0.34, yaw: 0.56});

/**
 * @summary Left Plate renderer for the `S²` base sphere of the Hopf fibration (`π: S³ → S²`).
 *
 * Draws the shaded orthographic unit globe, back/front latitude-longitude graticule, highlighted
 * Clifford equator (`b_z = 0`), North & South pole glyphs, preset base curves, color-matched fiber
 * base dots, interactive `Paint S²` stroke preview, and draggable `Hopf Link` (`F₁`/`F₂`) handles,
 * coupled bidirectionally to the right-isoclinic `SO(3)` rotation matrix `M(q_R)`.
 *
 * @class Neo.examples.component.hopfFibration.canvas.SpherePlateDraw
 * @extends Neo.core.Base
 */
class SpherePlateDraw extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.hopfFibration.canvas.SpherePlateDraw'
         * @protected
         */
        className: 'Neo.examples.component.hopfFibration.canvas.SpherePlateDraw'
    }

    /**
     * @summary Draws the complete Left `S²` Base Sphere plate.
     * @param {Object} data         Draw arguments.
     * @param {Object} data.ctx     Canvas 2D context.
     * @param {Object} data.palette Resolved color palette.
     * @param {Object} data.plate   Left plate bounds `{x, y, w, h}`.
     * @param {Object} data.state   Renderer state.
     */
    static drawSpherePlate({ctx, palette, plate, state}) {
        let me      = this,
            view    = me.sphereView(plate),
            mR      = state.baseMatrix,
            isDark  = state.theme !== 'light',
            subText = state.paintMode
                ? 'Drag to paint fibers'
                : state.presetId === 'hopfLink'
                    ? 'Drag F₁ / F₂'
                    : 'Drag globe to rotate';

        PlateDraw.drawPlateFrame({ctx, palette, plate, subtitle: subText, title: 'S² Base Sphere'});

        ctx.save();
        ctx.beginPath();
        ctx.rect(plate.x + 1, plate.y + 28, plate.w - 2, plate.h - 29);
        ctx.clip();

        me.drawGlobeBody({ctx, isDark, palette, view});
        me.drawGraticule({back: true, ctx, mR, palette, view});
        me.drawBaseCurves({back: true, ctx, mR, palette, state, view});
        me.drawFiberDots({back: true, ctx, mR, palette, state, view});
        me.drawGraticule({back: false, ctx, mR, palette, view});
        me.drawBaseCurves({back: false, ctx, mR, palette, state, view});
        me.drawActivePaintStroke({ctx, mR, palette, state, view});
        me.drawPoleGlyphs({ctx, mR, palette, view});
        me.drawPoleTransitCue({ctx, mR, palette, plate, state, view});
        me.drawFiberDots({back: false, ctx, mR, palette, state, view});

        ctx.strokeStyle = palette.globeRim;
        ctx.lineWidth   = 1.35;
        ctx.beginPath();
        ctx.arc(view.cx, view.cy, view.radius, 0, Math.PI * 2);
        ctx.stroke();

        ctx.restore()
    }

    /**
     * @summary Renders an in-progress `Paint S²` stroke preview directly on the globe surface.
     * @param {Object} data         Stroke draw payload.
     * @param {Object} data.ctx     Canvas 2D context.
     * @param {Array}  data.mR      Right-isoclinic `SO(3)` rotation matrix.
     * @param {Object} data.palette Resolved color palette.
     * @param {Object} data.state   Renderer state.
     * @param {Object} data.view    Orthographic globe geometry `{cx, cy, radius}`.
     * @protected
     */
    static drawActivePaintStroke({ctx, mR, palette, state, view}) {
        let pts = state.activeStroke;

        if (!pts || pts.length < 2) {
            return
        }

        let me = this;

        ctx.save();
        ctx.strokeStyle = palette.paintStroke;
        ctx.lineWidth   = 2.2;
        ctx.lineCap     = 'round';
        ctx.lineJoin    = 'round';
        ctx.beginPath();

        let started = false;

        for (let i = 0; i < pts.length; i++) {
            let p = me.projectPoint({b: pts[i], mR, view});

            if (p.depth >= -0.08) {
                started ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
                started = true
            } else {
                started = false
            }
        }

        ctx.stroke();
        ctx.restore()
    }

    /**
     * @summary Draws preset and painted base curves on either the back (`back=true`) or front hemisphere.
     * @param {Object}  data         Base curve draw payload.
     * @param {Boolean} data.back    True to draw occluded back-hemisphere segments.
     * @param {Object}  data.ctx     Canvas 2D context.
     * @param {Array}   data.mR      Right-isoclinic `SO(3)` rotation matrix.
     * @param {Object}  data.palette Resolved color palette.
     * @param {Object}  data.state   Renderer state.
     * @param {Object}  data.view    Orthographic globe geometry.
     * @protected
     */
    static drawBaseCurves({back, ctx, mR, palette, state, view}) {
        let me     = this,
            curves = state.baseCurves || [];

        ctx.save();
        ctx.lineCap  = 'round';
        ctx.lineJoin = 'round';

        for (let cIdx = 0; cIdx < curves.length; cIdx++) {
            let curve = curves[cIdx],
                pts   = curve.points;

            if (curve.neutral) {
                ctx.strokeStyle = back ? palette.graticuleBack : palette.graticuleFront
            } else {
                let rgb = curve.isPainted
                    ? PlateDraw.parseColor(palette.paintStroke)
                    : PlateDraw.sampleRamp({palette, t: curve.colorT});

                ctx.strokeStyle = PlateDraw.rgbaString({a: back ? 0.24 : 0.72, b: rgb.b, g: rgb.g, r: rgb.r})
            }

            ctx.lineWidth = back ? 1.05 : (curve.isPainted ? 1.9 : 1.45);
            ctx.setLineDash(back ? [3, 3] : []);
            ctx.beginPath();

            let open = false;

            for (let i = 0; i < pts.length; i++) {
                let p  = me.projectPoint({b: pts[i], mR, view}),
                    ok = back ? p.depth < 0 : p.depth >= 0;

                if (ok) {
                    open ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
                    open = true
                } else {
                    open = false
                }
            }

            ctx.stroke()
        }

        ctx.setLineDash([]);
        ctx.restore()
    }

    /**
     * @summary Draws color-matched fiber base dots (and draggable `F₁`/`F₂` Hopf Link handles) on `S²`.
     * @param {Object}  data         Fiber dot draw payload.
     * @param {Boolean} data.back    True for back hemisphere (`depth < 0`).
     * @param {Object}  data.ctx     Canvas 2D context.
     * @param {Array}   data.mR      Right-isoclinic `SO(3)` rotation matrix.
     * @param {Object}  data.palette Resolved color palette.
     * @param {Object}  data.state   Renderer state.
     * @param {Object}  data.view    Orthographic globe geometry.
     * @protected
     */
    static drawFiberDots({back, ctx, mR, palette, state, view}) {
        let me     = this,
            fibers = state.sampledFibers || [],
            hover  = state.hoverFiberId;

        ctx.save();

        for (let i = 0; i < fibers.length; i++) {
            let f = fibers[i],
                p = me.projectPoint({b: f.b, mR, view});

            if (back ? p.depth >= 0 : p.depth < 0) {
                continue
            }

            let isHover   = f.id === hover,
                isTransit = Math.abs(state.psiDeg) >= 1 && (f.geom?.m ?? 0) > 0.96,
                rgb       = PlateDraw.sampleRamp({palette, t: f.colorT}),
                inkColor  = PlateDraw.rgbaString({a: 1, b: rgb.b, g: rgb.g, r: rgb.r}),
                rad       = f.isLink ? (isHover ? 7.6 : 6.4) : (isHover ? 5.6 : (isTransit ? 4.6 : (back ? 2.4 : 3.3)));

            if (f.isLink && back) {
                ctx.fillStyle = PlateDraw.rgbaString({a: 0.28, b: rgb.b, g: rgb.g, r: rgb.r});
                ctx.beginPath();
                ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
                ctx.fill();

                ctx.strokeStyle = PlateDraw.rgbaString({a: 0.88, b: rgb.b, g: rgb.g, r: rgb.r});
                ctx.lineWidth   = 2.0;
                ctx.setLineDash([3, 2.5]);
                ctx.stroke();
                ctx.setLineDash([])
            } else {
                if (!back || isHover || isTransit) {
                    ctx.fillStyle = palette.halo;
                    ctx.beginPath();
                    ctx.arc(p.x, p.y, rad + (f.isLink ? 2.2 : 1.4), 0, Math.PI * 2);
                    ctx.fill()
                }

                ctx.fillStyle = PlateDraw.rgbaString({a: back ? 0.38 : 0.96, b: rgb.b, g: rgb.g, r: rgb.r});
                ctx.beginPath();
                ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
                ctx.fill();

                if (isHover || f.isLink || isTransit) {
                    ctx.strokeStyle = isHover || isTransit ? palette.highlight : palette.halo;
                    ctx.lineWidth   = isHover || isTransit ? 1.8 : 1.3;
                    ctx.stroke()
                }
            }

            if (f.isLink) {
                let lbl  = f.linkIndex === 0 ? 'F₁' : 'F₂',
                    offX = p.x >= view.cx ? 11 : -11,
                    offY = p.y >= view.cy ? 11 : -11;

                PlateDraw.drawHaloText({
                    align: offX > 0 ? 'left' : 'right',
                    color: inkColor,
                    ctx,
                    font : '700 11px ui-monospace, SFMono-Regular, Menlo, monospace',
                    halo : palette.halo,
                    text : lbl,
                    x    : p.x + offX,
                    y    : p.y + offY
                })
            }
        }

        ctx.restore()
    }

    /**
     * @summary Fills the shaded 3D orthographic `S²` globe body with subtle studio directional shading.
     * @param {Object}  data         Globe fill payload.
     * @param {Object}  data.ctx     Canvas 2D context.
     * @param {Boolean} data.isDark  True when rendering in dark scheme.
     * @param {Object}  data.palette Resolved color palette.
     * @param {Object}  data.view    Orthographic globe geometry.
     * @protected
     */
    static drawGlobeBody({ctx, isDark, palette, view}) {
        let {cx, cy, radius} = view,
            fillRgb          = PlateDraw.parseColor(palette.globeFill),
            hlShift          = isDark ? 38 : 14,
            midShift         = isDark ? 10 : 0,
            shShift          = isDark ? -10 : -20,
            grad             = ctx.createRadialGradient(
                cx - radius * 0.34,
                cy - radius * 0.34,
                radius * 0.06,
                cx,
                cy,
                radius * 1.04
            );

        grad.addColorStop(0, PlateDraw.rgbaString({
            a: 1,
            b: fillRgb.b + hlShift + (isDark ? 10 : 0),
            g: fillRgb.g + hlShift,
            r: fillRgb.r + hlShift
        }));
        grad.addColorStop(0.62, PlateDraw.rgbaString({
            a: 1,
            b: fillRgb.b + midShift + (isDark ? 4 : 0),
            g: fillRgb.g + midShift,
            r: fillRgb.r + midShift
        }));
        grad.addColorStop(1, PlateDraw.rgbaString({
            a: 1,
            b: fillRgb.b + shShift,
            g: fillRgb.g + shShift,
            r: fillRgb.r + shShift
        }));

        ctx.save();
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.fill();

        if (isDark) {
            let accent  = PlateDraw.parseColor(palette.fiberA),
                rimGrad = ctx.createRadialGradient(cx, cy, radius * 0.80, cx, cy, radius);

            rimGrad.addColorStop(0, PlateDraw.rgbaString({a: 0,    b: accent.b, g: accent.g, r: accent.r}));
            rimGrad.addColorStop(1, PlateDraw.rgbaString({a: 0.16, b: accent.b, g: accent.g, r: accent.r}));
            ctx.fillStyle = rimGrad;
            ctx.beginPath();
            ctx.arc(cx, cy, radius, 0, Math.PI * 2);
            ctx.fill()
        }

        ctx.restore()
    }

    /**
     * @summary Draws latitude rings (highlighting the Clifford equator `b_z = 0`) and longitude meridians.
     * @param {Object}  data         Graticule draw payload.
     * @param {Boolean} data.back    True for back hemisphere (`depth < 0`).
     * @param {Object}  data.ctx     Canvas 2D context.
     * @param {Array}   data.mR      Right-isoclinic `SO(3)` rotation matrix.
     * @param {Object}  data.palette Resolved color palette.
     * @param {Object}  data.view    Orthographic globe geometry.
     * @protected
     */
    static drawGraticule({back, ctx, mR, palette, view}) {
        let me      = this,
            latDegs = [30, 60, 90, 120, 150],
            lonCnt  = 6,
            deg     = Math.PI / 180;

        ctx.save();

        for (let i = 0; i < latDegs.length; i++) {
            let degVal    = latDegs[i],
                isEquator = degVal === 90,
                th        = degVal * deg,
                st        = Math.sin(th),
                ct        = Math.cos(th);

            ctx.strokeStyle = isEquator ? palette.equatorStroke : (back ? palette.graticuleBack : palette.graticuleFront);
            ctx.lineWidth   = isEquator ? (back ? 1.0 : 1.55) : 0.85;
            ctx.setLineDash(back ? [3, 3] : (isEquator ? [5, 3] : []));
            ctx.beginPath();

            let open = false;

            for (let k = 0; k <= 64; k++) {
                let phi = (k / 64) * Math.PI * 2,
                    p   = me.projectPoint({b: {x: st * Math.cos(phi), y: st * Math.sin(phi), z: ct}, mR, view}),
                    ok  = back ? p.depth < 0 : p.depth >= 0;

                if (ok) {
                    open ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
                    open = true
                } else {
                    open = false
                }
            }

            ctx.stroke()
        }

        ctx.strokeStyle = back ? palette.graticuleBack : palette.graticuleFront;
        ctx.lineWidth   = 0.8;
        ctx.setLineDash(back ? [3, 3] : []);

        for (let j = 0; j < lonCnt; j++) {
            let phi0 = (j / lonCnt) * Math.PI,
                cp   = Math.cos(phi0),
                sp   = Math.sin(phi0),
                open = false;

            ctx.beginPath();

            for (let k = 0; k <= 64; k++) {
                let ang = (k / 64) * Math.PI * 2,
                    p   = me.projectPoint({b: {x: Math.sin(ang) * cp, y: Math.sin(ang) * sp, z: Math.cos(ang)}, mR, view}),
                    ok  = back ? p.depth < 0 : p.depth >= 0;

                if (ok) {
                    open ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
                    open = true
                } else {
                    open = false
                }
            }

            ctx.stroke()
        }

        ctx.setLineDash([]);
        ctx.restore()
    }

    /**
     * @summary Draws North (`N`) and South (`S`) pole diamond glyphs and non-overlapping haloed labels.
     * @param {Object} data         Pole glyph draw payload.
     * @param {Object} data.ctx     Canvas 2D context.
     * @param {Array}  data.mR      Right-isoclinic `SO(3)` rotation matrix.
     * @param {Object} data.palette Resolved color palette.
     * @param {Object} data.view    Orthographic globe geometry.
     * @protected
     */
    static drawPoleGlyphs({ctx, mR, palette, view}) {
        let me    = this,
            poles = [
                {b: {x: 0, y: 0, z: 1},  color: palette.poleNorth, label: 'N'},
                {b: {x: 0, y: 0, z: -1}, color: palette.poleSouth, label: 'S'}
            ];

        ctx.save();

        for (let i = 0; i < poles.length; i++) {
            let pole  = poles[i],
                p     = me.projectPoint({b: pole.b, mR, view}),
                front = p.depth >= 0,
                sz    = front ? 4.4 : 3.2;

            ctx.globalAlpha = front ? 0.96 : 0.42;
            ctx.fillStyle   = pole.color;
            ctx.strokeStyle = palette.halo;
            ctx.lineWidth   = 1.6;

            ctx.beginPath();
            ctx.moveTo(p.x, p.y - sz);
            ctx.lineTo(p.x + sz, p.y);
            ctx.lineTo(p.x, p.y + sz);
            ctx.lineTo(p.x - sz, p.y);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();

            ctx.globalAlpha = front ? 1 : 0.72;

            let dx   = p.x - view.cx,
                dy   = p.y - view.cy,
                dist = Math.hypot(dx, dy),
                lx   = p.x,
                ly   = p.y + (pole.b.z > 0 ? -13 : 13);

            if (dist >= view.radius * 0.68) {
                let outDist = view.radius + 13;

                lx = view.cx + (dx / dist) * outDist;
                ly = view.cy + (dy / dist) * outDist
            }

            PlateDraw.drawHaloText({
                align: 'center',
                color: pole.color,
                ctx,
                font : '700 10.5px ui-monospace, SFMono-Regular, Menlo, monospace',
                halo : palette.halo,
                text : pole.label,
                x    : lx,
                y    : ly
            })
        }

        ctx.restore()
    }

    /**
     * @summary Marks the exact 4D stereographic pole preimage `π(q̄_L · k · q̄_R)` on `S²` with a crisp `∞` badge
     * and draws a compact frosted `∞ pole transit` legend pill whenever `ψ ≠ 0°` so first-time visitors immediately
     * connect the white-ringed base dots with the stereographic pole-transit ray.
     * @param {Object} data         Cue draw payload.
     * @param {Object} data.ctx     Canvas 2D context.
     * @param {Array}  data.mR      Right-isoclinic `SO(3)` rotation matrix.
     * @param {Object} data.palette Resolved color palette.
     * @param {Object} data.plate   Left plate bounds `{x, y, w, h}`.
     * @param {Object} data.state   Renderer state.
     * @param {Object} data.view    Orthographic globe geometry.
     * @protected
     */
    static drawPoleTransitCue({ctx, mR, palette, plate, state, view}) {
        if (Math.abs(state.psiDeg) < 1) {
            return
        }

        let qL    = Quaternion.isoclinicLeft(state.psiDeg * DEG),
            bPole = HopfMath.polePreimageOnS2({qL, qR: state.qR}),
            p     = this.projectPoint({b: bPole, mR, view}),
            front = p.depth >= 0;

        ctx.save();
        ctx.globalAlpha = front ? 0.96 : 0.56;
        ctx.strokeStyle = palette.highlight;
        ctx.lineWidth   = 1.8;
        ctx.setLineDash(front ? [] : [3, 2.5]);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 7.8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Crisp ∞ micro-pill beside the pole-transit preimage on S²
        let pillW = 20,
            pillH = 16,
            rawX  = p.x >= view.cx ? p.x + 10 : p.x - 10 - pillW,
            rawY  = p.y - pillH * 0.5 - 6,
            bx    = Math.max(plate.x + 8, Math.min(plate.x + plate.w - pillW - 8, rawX)),
            by    = Math.max(plate.y + 32, Math.min(plate.y + plate.h - pillH - 8, rawY));

        ctx.globalAlpha = 1;
        ctx.beginPath();

        if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(bx, by, pillW, pillH, 999)
        } else {
            ctx.rect(bx, by, pillW, pillH)
        }

        ctx.fillStyle   = palette.calloutBg;
        ctx.fill();
        ctx.strokeStyle = palette.highlight;
        ctx.lineWidth   = 1.1;
        ctx.stroke();

        ctx.fillStyle    = palette.highlight;
        ctx.font         = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign    = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('∞', bx + pillW * 0.5, by + pillH * 0.5 + 0.5);

        // Compact frosted bottom-left legend pill explaining white-ringed pole-transit dots
        if (plate.w >= 210 && plate.h >= 140) {
            let label = '∞ pole transit',
                padX  = 10,
                dotSp = 14,
                boxH  = 21,
                font  = '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';

            ctx.font = font;

            let textW = typeof ctx.measureText === 'function' ? ctx.measureText(label).width : label.length * 5.8,
                boxW  = Math.min(plate.w - 20, textW + padX * 2 + dotSp),
                lx    = plate.x + 10,
                ly    = plate.y + plate.h - boxH - 9;

            ctx.beginPath();

            if (typeof ctx.roundRect === 'function') {
                ctx.roundRect(lx, ly, boxW, boxH, 999)
            } else {
                ctx.rect(lx, ly, boxW, boxH)
            }

            ctx.fillStyle   = palette.calloutBg;
            ctx.fill();
            ctx.strokeStyle = palette.calloutBorder;
            ctx.lineWidth   = 1.1;
            ctx.stroke();

            ctx.fillStyle   = palette.fiberA;
            ctx.strokeStyle = palette.highlight;
            ctx.lineWidth   = 1.6;
            ctx.beginPath();
            ctx.arc(lx + padX + 3.5, ly + boxH * 0.5, 3.6, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle    = palette.titleInk;
            ctx.textAlign    = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, lx + padX + dotSp, ly + boxH * 0.5 + 0.5)
        }

        ctx.restore()
    }

    /**
     * @summary Hit-tests the pointer against visible `S²` fiber base dots (prioritizing draggable `hopfLink` dots).
     * @param {Object} data       Hit-test inputs.
     * @param {Object} data.plate Left plate bounds.
     * @param {Object} data.state Renderer state.
     * @param {Number} data.x     Pointer CSS x-coordinate.
     * @param {Number} data.y     Pointer CSS y-coordinate.
     * @returns {{fiber: Object, dist: Number}|null}
     */
    static hitTestFiberDot({plate, state, x, y}) {
        let me     = this,
            view   = me.sphereView(plate),
            mR     = state.baseMatrix,
            fibers = state.sampledFibers || [],
            best   = null;

        for (let i = 0; i < fibers.length; i++) {
            let f = fibers[i],
                p = me.projectPoint({b: f.b, mR, view});

            if (p.depth < -0.15) {
                continue
            }

            let d   = Math.hypot(x - p.x, y - p.y),
                lim = f.isLink ? 18 : 11;

            if (d <= lim && (!best || (f.isLink && !best.fiber.isLink) || d < best.dist)) {
                best = {dist: d, fiber: f}
            }
        }

        return best
    }

    /**
     * @summary Projects a canonical `S²` point through `M(q_R)` onto the Left Plate's orthographic globe.
     * @param {Object} data      Projection payload.
     * @param {Object} data.b    Canonical unit point `{x, y, z}` on `S²`.
     * @param {Array}  data.mR   9-element row-major `SO(3)` matrix `M(q_R)`.
     * @param {Object} data.view Orthographic globe geometry `{cx, cy, radius}`.
     * @returns {{depth: Number, x: Number, y: Number}}
     */
    static projectPoint({b, mR, view}) {
        let rot = mR ? Quaternion.applyMatrix3({m: mR, v: b}) : b,
            u   = Quaternion.vec3Dot(rot, GLOBE_BASIS.right),
            v   = Quaternion.vec3Dot(rot, GLOBE_BASIS.up),
            d   = -Quaternion.vec3Dot(rot, GLOBE_BASIS.forward);

        return {
            depth: d,
            x    : view.cx + u * view.radius,
            y    : view.cy - v * view.radius
        }
    }

    /**
     * @summary Unprojects a Left Plate CSS pixel `(x, y)` onto the canonical front hemisphere of `S²`,
     * inverting `M(q_R)` so painting and `Hopf Link` dragging stay exact at any globe rotation.
     * @param {Object}  data            Unprojection payload.
     * @param {Boolean} [data.clampRim=false] True to clamp outside-rim points onto the limb.
     * @param {Object}  data.plate      Left plate bounds.
     * @param {Object}  data.qR         Active right-isoclinic unit quaternion.
     * @param {Number}  data.x          CSS x-coordinate.
     * @param {Number}  data.y          CSS y-coordinate.
     * @returns {{x: Number, y: Number, z: Number}|null}
     */
    static screenToSphere({clampRim=false, plate, qR, x, y}) {
        let view = this.sphereView(plate),
            u    = (x - view.cx) / view.radius,
            v    = -(y - view.cy) / view.radius,
            r2   = u * u + v * v;

        if (r2 > 1) {
            if (!clampRim) {
                return null
            }

            let inv = 1 / Math.sqrt(r2);

            u *= inv;
            v *= inv;
            r2 = 1
        }

        let w    = Math.sqrt(Math.max(0, 1 - r2)),
            bRot = {
                x: u * GLOBE_BASIS.right.x + v * GLOBE_BASIS.up.x - w * GLOBE_BASIS.forward.x,
                y: u * GLOBE_BASIS.right.y + v * GLOBE_BASIS.up.y - w * GLOBE_BASIS.forward.y,
                z: u * GLOBE_BASIS.right.z + v * GLOBE_BASIS.up.z - w * GLOBE_BASIS.forward.z
            };

        return Quaternion.vec3Normalize(Quaternion.rotateBasePoint({b: bRot, qR: Quaternion.conj(qR)}))
    }

    /**
     * @summary Computes the centered orthographic globe circle `{cx, cy, radius}` inside the Left Plate.
     * @param {Object} plate Left plate bounds `{x, y, w, h}`.
     * @returns {{cx: Number, cy: Number, radius: Number}}
     */
    static sphereView(plate) {
        let topPad = 36,
            botPad = 26,
            availW = Math.max(40, plate.w - 48),
            availH = Math.max(40, plate.h - topPad - botPad),
            radius = Math.max(22, Math.min(availW * 0.45, availH * 0.42));

        return {
            cx: plate.x + plate.w * 0.5,
            cy: plate.y + topPad + availH * 0.5,
            radius
        }
    }
}

export default Neo.setupClass(SpherePlateDraw);
