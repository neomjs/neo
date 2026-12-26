import Base       from '../../../../src/core/Base.mjs';
import HopfMath   from '../HopfMath.mjs';
import PlateDraw  from './PlateDraw.mjs';
import Quaternion from '../Quaternion.mjs';

/**
 * @summary Right Plate 3D renderer for the stereographic Hopf bundle `σ(S³) ⊂ R³`.
 *
 * Performs a simultaneous segment-level Painter's depth sort across all fibers and the dynamic
 * `SO(4)`-everting ghost Clifford torus mesh so linked Villarceau circles visibly pass OVER and UNDER
 * one another. Renders each tube seamlessly using tangent-inset butt-capped crossing flank halos (zero
 * joint seams), full round-capped cylindrical cores, offset translucent specular highlights, atmospheric
 * depth fog, smooth `R_clip` tapering beyond the viewport, `F₁`/`F₂` Hopf Link ring badges, and traveling
 * `S¹` phase beads.
 *
 * @class Neo.examples.component.hopfFibration.canvas.BundlePlateDraw
 * @extends Neo.core.Base
 */
class BundlePlateDraw extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.hopfFibration.canvas.BundlePlateDraw'
         * @protected
         */
        className: 'Neo.examples.component.hopfFibration.canvas.BundlePlateDraw'
    }

    /**
     * @summary Builds the perspective camera metrics `{basis, cx, cy, focal}` centered in the safe plot box below
     * the header, applying smooth adaptive pull-back during 4D `ψ` eversion (`|sin(2ψ)|`) so Dupin cyclides sit
     * comfortably composed inside the `R³` plate.
     * @param {Object} data       Camera metric inputs.
     * @param {Object} data.plate Right plate bounds `{x, y, w, h}`.
     * @param {Object} data.state Renderer state.
     * @returns {{basis: Object, cx: Number, cy: Number, effDist: Number, focal: Number, plotH: Number, plotY: Number}}
     */
    static bundleCamera({plate, state}) {
        let plotY    = plate.y + 34,
            plotH    = Math.max(80, plate.h - 46),
            innerW   = Math.max(80, plate.w - 20),
            focal    = Math.min(innerW, plotH) * 0.90,
            psiRad   = (state.psiDeg || 0) * Math.PI / 180,
            eversion = Math.abs(Math.sin(2 * psiRad)),
            effDist  = state.cameraDist * (1 + 0.24 * eversion),
            basis    = Quaternion.cameraBasis({
                dist : effDist,
                pitch: state.cameraPitch,
                yaw  : state.cameraYaw
            });

        return {
            basis,
            cx: plate.x + plate.w * 0.5,
            cy: plotY + plotH * 0.47,
            effDist,
            focal,
            plotH,
            plotY
        }
    }

    /**
     * @summary Projects all fiber ribbons and optional ghost torus polylines into a single depth-sortable array.
     * @param {Object} data         Collection inputs.
     * @param {Object} data.cam     Camera frame `{basis, cx, cy, focal}`.
     * @param {Object} data.palette Resolved color palette.
     * @param {Object} data.plate   Right plate bounds.
     * @param {Object} data.state   Renderer state.
     * @returns {{hitSegments: Array<Object>, linkAnchors: Array<Object>, segments: Array<Object>}}
     * @protected
     */
    static collectSegments({cam, palette, plate, state}) {
        let {basis, cx, cy, effDist, focal, plotH, plotY} = cam,
            isDark                                        = state.theme !== 'light',
            segments                                      = [],
            hitSegments                                   = [],
            linkAnchors                                   = [],
            lightDir                                      = Quaternion.vec3Normalize({
                x: basis.right.x * 0.45 + basis.up.x * 0.65 - basis.forward.x * 0.62,
                y: basis.right.y * 0.45 + basis.up.y * 0.65 - basis.forward.y * 0.62,
                z: basis.right.z * 0.45 + basis.up.z * 0.65 - basis.forward.z * 0.62
            }),
            margin   = 110,
            minX     = plate.x - margin,
            maxX     = plate.x + plate.w + margin,
            minY     = plotY - margin,
            maxY     = plate.y + plate.h + margin,
            clipTop  = plate.y + 31,
            clipBot  = plate.y + plate.h - 1,
            clipL    = plate.x + 1,
            clipR    = plate.x + plate.w - 1,
            edgeFade = Math.max(26, Math.min(plate.w, plate.h) * 0.16),
            fogNear  = Math.max(0.5, (effDist ?? state.cameraDist) - 3.2),
            fogSpan  = 9.2,
            fogMin   = isDark ? 0.36 : 0.58;

        if (state.options.showTorus && state.torusMesh) {
            for (let pIdx = 0; pIdx < state.torusMesh.length; pIdx++) {
                let poly = state.torusMesh[pIdx],
                    prev = null;

                for (let i = 0; i < poly.length; i++) {
                    let pt   = poly[i],
                        proj = Quaternion.projectPerspective({basis, cx, cy, focal, point: pt});

                    if (prev && proj) {
                        if (!(prev.sx < minX && proj.sx < minX) && !(prev.sx > maxX && proj.sx > maxX) &&
                            !(prev.sy < minY && proj.sy < minY) && !(prev.sy > maxY && proj.sy > maxY)) {
                            let depth = (prev.depth + proj.depth) * 0.5,
                                alpha = Math.min(prev.alpha, pt.alpha);

                            if (alpha > 0.02) {
                                segments.push({
                                    alpha,
                                    depth,
                                    isTorus: true,
                                    x0     : prev.sx,
                                    x1     : proj.sx,
                                    y0     : prev.sy,
                                    y1     : proj.sy
                                })
                            }
                        }
                    }

                    prev = proj ? {...proj, alpha: pt.alpha} : null
                }
            }
        }

        let fibers   = state.sampledFibers || [],
            hoverId  = state.hoverFiberId,
            hasHover = hoverId !== null && hoverId !== undefined;

        for (let fIdx = 0; fIdx < fibers.length; fIdx++) {
            let f          = fibers[fIdx],
                pts        = f.points,
                rgb        = PlateDraw.sampleRamp({palette, t: f.colorT}),
                isHover    = f.id === hoverId,
                dimmed     = hasHover && !isHover,
                prevPt     = null,
                prevPr     = null,
                bestAnchor = null;

            for (let i = 0; i < pts.length; i++) {
                let pt   = pts[i],
                    proj = Quaternion.projectPerspective({basis, cx, cy, focal, point: pt});

                if (f.isLink && proj && pt.alpha > 0.7 &&
                    proj.sx >= plate.x + 28 && proj.sx <= plate.x + plate.w - 28 &&
                    proj.sy >= plotY + 18 && proj.sy <= plotY + plotH - 36) {
                    let score = (f.linkIndex === 0 ? -proj.sy - proj.sx * 0.25 : -proj.sy + proj.sx * 0.25) - proj.depth * 6;

                    if (!bestAnchor || score > bestAnchor.score) {
                        bestAnchor = {color: PlateDraw.rgbaString({a: 1, b: rgb.b, g: rgb.g, r: rgb.r}), linkIndex: f.linkIndex, score, x: proj.sx, y: proj.sy}
                    }
                }

                if (prevPt) {
                    let pA   = prevPt,
                        pB   = pt,
                        prA  = prevPr,
                        prB  = proj,
                        near = 0.18;

                    // 3D near-plane clip so approaching pole-transit lines glide cleanly past the viewport edge
                    if ((prA && !prB) || (!prA && prB)) {
                        let dA = Quaternion.vec3Dot(Quaternion.vec3Sub(pA, basis.eye), basis.forward),
                            dB = Quaternion.vec3Dot(Quaternion.vec3Sub(pB, basis.eye), basis.forward),
                            t  = (near - dA) / (dB - dA),
                            cl = {
                                alpha: pA.alpha + (pB.alpha - pA.alpha) * t,
                                taper: (pA.taper ?? 1) + ((pB.taper ?? 1) - (pA.taper ?? 1)) * t,
                                x    : pA.x + (pB.x - pA.x) * t,
                                y    : pA.y + (pB.y - pA.y) * t,
                                z    : pA.z + (pB.z - pA.z) * t
                            },
                            prCl = Quaternion.projectPerspective({basis, cx, cy, focal, point: cl});

                        if (prA) {
                            pB  = cl;
                            prB = prCl
                        } else {
                            pA  = cl;
                            prA = prCl
                        }
                    }

                    if (prA && prB) {
                        if (!(prA.sx < minX && prB.sx < minX) && !(prA.sx > maxX && prB.sx > maxX) &&
                            !(prA.sy < minY && prB.sy < minY) && !(prA.sy > maxY && prB.sy > maxY)) {
                            let depth         = (prA.depth + prB.depth) * 0.5,
                                isPoleTransit = !f.closed,
                                alpha         = Math.min(pA.alpha, pB.alpha);

                            // Soft 2D radial border fade for unbounded pole-transit rays heading toward stereographic infinity
                            if (isPoleTransit && alpha > 0.015) {
                                let midX = (prA.sx + prB.sx) * 0.5,
                                    midY = (prA.sy + prB.sy) * 0.5,
                                    dMin = Math.min(midX - clipL, clipR - midX, midY - clipTop, clipBot - midY),
                                    u    = Math.max(0, Math.min(1, (dMin - 3) / edgeFade));

                                alpha *= u * u * (3 - 2 * u)
                            }

                            if (alpha > 0.015) {
                                let mid   = {x: (pA.x + pB.x) * 0.5, y: (pA.y + pB.y) * 0.5, z: (pA.z + pB.z) * 0.5},
                                    tang  = Quaternion.vec3Normalize(Quaternion.vec3Sub(pB, pA)),
                                    viewV = Quaternion.vec3Normalize(Quaternion.vec3Sub(basis.eye, mid)),
                                    vt    = Quaternion.vec3Dot(viewV, tang),
                                    normV = Quaternion.vec3Normalize({
                                        x: viewV.x - vt * tang.x,
                                        y: viewV.y - vt * tang.y,
                                        z: viewV.z - vt * tang.z
                                    }),
                                    ndotl = Math.max(0, Quaternion.vec3Dot(normV, lightDir)),
                                    diff  = 0.44 + 0.56 * ndotl,
                                    halfV = Quaternion.vec3Normalize({
                                        x: lightDir.x + viewV.x,
                                        y: lightDir.y + viewV.y,
                                        z: lightDir.z + viewV.z
                                    }),
                                    spec  = Math.pow(Math.max(0, Quaternion.vec3Dot(normV, halfV)), 12),
                                    fog   = Math.max(isPoleTransit ? 0.78 : fogMin, Math.min(1, 1 - (depth - fogNear) / fogSpan)),
                                    taper = isPoleTransit ? Math.max(0.64, Math.min(pA.taper ?? 1, pB.taper ?? 1)) : Math.min(pA.taper ?? 1, pB.taper ?? 1),
                                    sc    = isPoleTransit ? focal / Math.max(2.0, depth) : (prA.scale + prB.scale) * 0.5,
                                    rawW  = f.weight * taper * sc * 0.036 * (isHover ? 1.35 : 1),
                                    width = Math.max(isPoleTransit ? 2.6 : 1.1, Math.min(isPoleTransit ? 5.2 : 10.5, isPoleTransit ? rawW * 1.18 : rawW));

                                segments.push({
                                    alpha  : alpha * (dimmed ? 0.34 : 1),
                                    b      : rgb.b,
                                    depth,
                                    diff,
                                    fog,
                                    g      : rgb.g,
                                    hover  : isHover,
                                    isLink : f.isLink,
                                    isPoleTransit,
                                    isTorus: false,
                                    r      : rgb.r,
                                    spec,
                                    width,
                                    x0     : prA.sx,
                                    x1     : prB.sx,
                                    y0     : prA.sy,
                                    y1     : prB.sy
                                });

                                hitSegments.push({
                                    depth,
                                    fiberId: f.id,
                                    x0     : prA.sx,
                                    x1     : prB.sx,
                                    y0     : prA.sy,
                                    y1     : prB.sy
                                })
                            }
                        }
                    }
                }

                prevPt = pt;
                prevPr = proj
            }

            bestAnchor && linkAnchors.push(bestAnchor)
        }

        return {hitSegments, linkAnchors, segments}
    }

    /**
     * @summary Draws the complete Right `R³` Stereographic Bundle plate and returns screen segments for hover hit-testing.
     * @param {Object} data         Draw arguments.
     * @param {Object} data.ctx     Canvas 2D context.
     * @param {Object} data.palette Resolved color palette.
     * @param {Object} data.plate   Right plate bounds `{x, y, w, h}`.
     * @param {Object} data.state   Renderer state.
     * @returns {Array<Object>} Lightweight projected fiber segments for pointer hover hit-testing.
     */
    static drawBundlePlate({ctx, palette, plate, state}) {
        let me      = this,
            cam     = me.bundleCamera({plate, state}),
            isDark  = state.theme !== 'light',
            narrow  = plate.w < 480,
            subText = state.flow4d
                ? (narrow ? '4D flow' : '4D isoclinic flow')
                : state.spin3d
                    ? (narrow ? '3D spin' : '3D orbit spin')
                    : narrow
                        ? ''
                        : 'Drag to orbit · wheel zoom';

        PlateDraw.drawPlateFrame({ctx, palette, plate, subtitle: subText, title: 'R³ Stereographic Bundle · σ(S³)'});

        ctx.save();
        ctx.beginPath();
        ctx.rect(plate.x + 1, plate.y + 31, plate.w - 2, plate.h - 32);
        ctx.clip();

        let {hitSegments, linkAnchors, segments} = me.collectSegments({cam, palette, plate, state});

        segments.sort((a, b) => b.depth - a.depth);
        me.strokeSortedSegments({ctx, isDark, palette, segments});
        me.drawPhaseBeads({cam, ctx, palette, state});
        me.drawLinkLabels({anchors: linkAnchors, ctx, palette});
        me.drawEversionBadge({ctx, palette, plate, state});

        ctx.restore();
        return hitSegments
    }

    /**
     * @summary Draws a soft rounded milestone pill in the bottom-left corner for `Hopf Link` Gauss linking
     * or torus-preset 4D eversion milestones (`cliffordTori`, `villarceauRibbon`).
     * @param {Object} data         Badge draw payload.
     * @param {Object} data.ctx     Canvas 2D context.
     * @param {Object} data.palette Resolved color palette.
     * @param {Object} data.plate   Right plate bounds.
     * @param {Object} data.state   Renderer state.
     * @protected
     */
    static drawEversionBadge({ctx, palette, plate, state}) {
        let psi           = state.psiDeg,
            isTorusPreset = state.presetId === 'cliffordTori' || state.presetId === 'villarceauRibbon',
            label         = null;

        if (state.presetId === 'hopfLink') {
            if (Number.isFinite(state.linkingNumber)) {
                let sign = state.linkingNumber >= 0 ? '+' : '';

                label = `Gauss integral lk(F₁, F₂) = ${sign}${state.linkingNumber.toFixed(6)}`
            }
        } else if (isTorusPreset) {
            let hasOpenFiber  = Boolean(state.sampledFibers?.some(f => !f.closed)),
                isCliffordLat = Math.abs((state.torusTheta ?? Math.PI * 0.5) - Math.PI * 0.5) <= 6 * (Math.PI / 180);

            if (Math.abs(psi - 45) <= 5 || Math.abs(psi - 135) <= 5) {
                label = hasOpenFiber
                    ? `Dupin cyclide · pole transit (ψ = ${Math.round(psi)}°)`
                    : `Dupin cyclide (ψ = ${Math.round(psi)}°)`
            } else if (Math.abs(psi - 90) <= 5) {
                label = isCliffordLat
                    ? `Clifford torus everted inside-out (ψ = ${Math.round(psi)}°)`
                    : `Hopf torus inverted (ψ = ${Math.round(psi)}°)`
            }
        }

        if (!label || plate.w < 240) {
            return
        }

        ctx.save();
        ctx.font = '600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';

        let dotGap = 13,
            padX   = 11,
            boxH   = 24,
            textW  = typeof ctx.measureText === 'function' ? ctx.measureText(label).width : label.length * 6.4,
            boxW   = Math.min(plate.w - 24, textW + padX * 2 + dotGap),
            bx     = plate.x + 12,
            by     = plate.y + plate.h - boxH - 10,
            pill   = () => {
                ctx.beginPath();

                if (typeof ctx.roundRect === 'function') {
                    ctx.roundRect(bx, by, boxW, boxH, 999)
                } else {
                    ctx.rect(bx, by, boxW, boxH)
                }
            };

        pill();
        ctx.strokeStyle = palette.halo;
        ctx.lineWidth   = 3;
        ctx.stroke();

        pill();
        ctx.fillStyle = palette.calloutBg;
        ctx.fill();

        ctx.strokeStyle = palette.calloutBorder;
        ctx.lineWidth   = 1.2;
        ctx.stroke();

        ctx.fillStyle = palette.fiberA;
        ctx.beginPath();
        ctx.arc(bx + padX + 3, by + boxH * 0.5, 3.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle    = palette.titleInk;
        ctx.textAlign    = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, bx + padX + dotGap, by + boxH * 0.5 + 0.5);
        ctx.restore()
    }

    /**
     * @summary Draws crisp haloed `F₁` and `F₂` labels near the two linked rings in `R³` for the `Hopf Link` preset.
     * @param {Object}        data         Label draw payload.
     * @param {Array<Object>} data.anchors Best screen anchors for each link ring.
     * @param {Object}        data.ctx     Canvas 2D context.
     * @param {Object}        data.palette Resolved color palette.
     * @protected
     */
    static drawLinkLabels({anchors, ctx, palette}) {
        if (!anchors || anchors.length === 0) {
            return
        }

        for (let i = 0; i < anchors.length; i++) {
            let a    = anchors[i],
                lbl  = a.linkIndex === 0 ? 'F₁' : 'F₂',
                offX = a.linkIndex === 0 ? -14 : 14;

            PlateDraw.drawHaloText({
                align: offX > 0 ? 'left' : 'right',
                color: a.color,
                ctx,
                font : '700 11px ui-monospace, SFMono-Regular, Menlo, monospace',
                halo : palette.halo,
                text : lbl,
                x    : a.x + offX,
                y    : a.y - 10
            })
        }
    }

    /**
     * @summary Draws luminous `S¹` phase beads gliding along fibers during motion or on the Hopf Link preset.
     * @param {Object} data         Phase bead draw payload.
     * @param {Object} data.cam     Camera frame `{basis, cx, cy, focal}`.
     * @param {Object} data.ctx     Canvas 2D context.
     * @param {Object} data.palette Resolved color palette.
     * @param {Object} data.state   Renderer state.
     * @protected
     */
    static drawPhaseBeads({cam, ctx, palette, state}) {
        let showAll = state.flow4d || state.spin3d;

        if (!showAll && state.presetId !== 'hopfLink') {
            return
        }

        let {basis, cx, cy, focal} = cam,
            fibers                 = state.sampledFibers || [],
            phaseBase              = state.phaseAngle;

        ctx.save();

        for (let i = 0; i < fibers.length; i++) {
            let f = fibers[i];

            if (!showAll && !f.isLink) {
                continue
            }

            let phase = phaseBase + (f.basis.phaseShift || 0) + f.colorT * Math.PI * 2,
                pt    = HopfMath.samplePhaseBead({A: f.rotatedBasis.A, B: f.rotatedBasis.B, phase, rClip: HopfMath.R_CLIP});

            if (!pt) {
                continue
            }

            let proj = Quaternion.projectPerspective({basis, cx, cy, focal, point: pt});

            if (!proj) {
                continue
            }

            let rad = Math.max(2.0, Math.min(5.0, (f.isLink ? 0.042 : 0.025) * proj.scale));

            ctx.fillStyle = palette.halo;
            ctx.beginPath();
            ctx.arc(proj.sx, proj.sy, rad + 1.4, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = palette.highlight;
            ctx.beginPath();
            ctx.arc(proj.sx, proj.sy, rad, 0, Math.PI * 2);
            ctx.fill()
        }

        ctx.restore()
    }

    /**
     * @summary Hit-tests pointer coordinates against cached projected 3D fiber segments, returning the frontmost fiber id.
     * @param {Object}        data          Hit-test payload.
     * @param {Array<Object>} data.segments Cached projected fiber segments.
     * @param {Number}        data.x        Pointer CSS x-coordinate.
     * @param {Number}        data.y        Pointer CSS y-coordinate.
     * @returns {Number|null}
     */
    static hitTestFiberSegment({segments, x, y}) {
        if (!segments || segments.length === 0) {
            return null
        }

        let bestId    = null,
            bestDepth = Infinity,
            threshSq  = 11 * 11;

        for (let i = 0; i < segments.length; i++) {
            let seg = segments[i],
                dx  = seg.x1 - seg.x0,
                dy  = seg.y1 - seg.y0,
                len = dx * dx + dy * dy,
                t   = len > 1e-6 ? Math.max(0, Math.min(1, ((x - seg.x0) * dx + (y - seg.y0) * dy) / len)) : 0,
                px  = seg.x0 + t * dx - x,
                py  = seg.y0 + t * dy - y,
                d2  = px * px + py * py;

            if (d2 <= threshSq && seg.depth < bestDepth) {
                bestDepth = seg.depth;
                bestId    = seg.fiberId
            }
        }

        return bestId
    }

    /**
     * @summary Strokes back-to-front sorted torus and cylindrical fiber segments with tangent-inset butt-capped
     * crossing flank halos (zero joint seams), seamless round-capped tube cores, and offset glass specular ridges.
     * @param {Object}        data          Stroke draw payload.
     * @param {Object}        data.ctx      Canvas 2D context.
     * @param {Boolean}       data.isDark   True when rendering in dark scheme.
     * @param {Object}        data.palette  Resolved color palette.
     * @param {Array<Object>} data.segments Depth-sorted segments array.
     * @protected
     */
    static strokeSortedSegments({ctx, isDark, palette, segments}) {
        let bgRgb   = PlateDraw.parseColor(palette.plateFill),
            specRgb = PlateDraw.parseColor(palette.fiberSpec);

        ctx.save();

        for (let i = 0; i < segments.length; i++) {
            let seg = segments[i];

            if (seg.isTorus) {
                ctx.lineCap     = 'round';
                ctx.globalAlpha = seg.alpha * (isDark ? 0.50 : 0.64);
                ctx.strokeStyle = palette.torusStroke;
                ctx.lineWidth   = isDark ? 0.85 : 1.05;
                ctx.beginPath();
                ctx.moveTo(seg.x0, seg.y0);
                ctx.lineTo(seg.x1, seg.y1);
                ctx.stroke();
                continue
            }

            let dx    = seg.x1 - seg.x0,
                dy    = seg.y1 - seg.y0,
                len   = Math.hypot(dx, dy),
                w     = seg.width,
                lit   = isDark ? (0.48 + 0.62 * seg.diff) : (0.52 + 0.48 * seg.diff),
                fog   = seg.fog,
                coreR = bgRgb.r + (seg.r * lit - bgRgb.r) * fog,
                coreG = bgRgb.g + (seg.g * lit - bgRgb.g) * fog,
                coreB = bgRgb.b + (seg.b * lit - bgRgb.b) * fog;

            if (seg.isPoleTransit) {
                let lift = isDark ? 0.24 : 0.08;

                coreR = isDark ? coreR * (1 - lift) + specRgb.r * lift : seg.r * 0.92;
                coreG = isDark ? coreG * (1 - lift) + specRgb.g * lift : seg.g * 0.92;
                coreB = isDark ? coreB * (1 - lift) + specRgb.b * lift : seg.b * 0.92;

                // Luminous accent outer glow so unbounded pole-transit rays read as unmistakable landmarks
                ctx.lineCap     = 'round';
                ctx.globalAlpha = seg.alpha * (isDark ? 0.34 : 0.24);
                ctx.strokeStyle = PlateDraw.rgbaString({a: 1, b: seg.b, g: seg.g, r: seg.r});
                ctx.lineWidth   = w * 2.5;
                ctx.beginPath();
                ctx.moveTo(seg.x0, seg.y0);
                ctx.lineTo(seg.x1, seg.y1);
                ctx.stroke()
            } else if (seg.hover) {
                coreR = coreR * 0.72 + specRgb.r * 0.28;
                coreG = coreG * 0.72 + specRgb.g * 0.28;
                coreB = coreB * 0.72 + specRgb.b * 0.28
            }

            // 1. Dual outer flank rails strictly outside [-w/2, +w/2] — separates crossings with zero joint stippling
            if (len > 0.75) {
                let ux    = dx / len,
                    uy    = dy / len,
                    nx    = -uy,
                    ny    = ux,
                    railW = seg.isLink ? 1.8 : 1.3,
                    off   = w * 0.5 + railW * 0.48;

                ctx.lineCap     = 'butt';
                ctx.globalAlpha = seg.alpha * 0.78;
                ctx.strokeStyle = palette.halo;
                ctx.lineWidth   = railW;
                ctx.beginPath();
                ctx.moveTo(seg.x0 + nx * off, seg.y0 + ny * off);
                ctx.lineTo(seg.x1 + nx * off, seg.y1 + ny * off);
                ctx.moveTo(seg.x0 - nx * off, seg.y0 - ny * off);
                ctx.lineTo(seg.x1 - nx * off, seg.y1 - ny * off);
                ctx.stroke()
            }

            // 2. Seamless round-capped cylindrical tube core across the full segment
            ctx.lineCap     = 'round';
            ctx.globalAlpha = seg.alpha;
            ctx.strokeStyle = PlateDraw.rgbaString({a: 1, b: coreB, g: coreG, r: coreR});
            ctx.lineWidth   = w;
            ctx.beginPath();
            ctx.moveTo(seg.x0, seg.y0);
            ctx.lineTo(seg.x1, seg.y1);
            ctx.stroke();

            // 3. Offset translucent specular glass ridge toward top-left key light
            let ox     = seg.isPoleTransit ? 0 : -w * 0.16,
                oy     = seg.isPoleTransit ? 0 : -w * 0.16,
                sAlpha = seg.isPoleTransit
                    ? seg.alpha * (isDark ? 0.78 : 0.62)
                    : seg.alpha * fog * Math.min(0.82, 0.18 + seg.spec * 0.70 + (seg.hover ? 0.26 : 0));

            if (sAlpha > 0.04) {
                ctx.globalAlpha = sAlpha;
                ctx.strokeStyle = palette.fiberSpec;
                ctx.lineWidth   = Math.max(0.8, w * 0.30);
                ctx.beginPath();
                ctx.moveTo(seg.x0 + ox, seg.y0 + oy);
                ctx.lineTo(seg.x1 + ox, seg.y1 + oy);
                ctx.stroke()
            }
        }

        ctx.globalAlpha = 1;
        ctx.restore()
    }
}

export default Neo.setupClass(BundlePlateDraw);
