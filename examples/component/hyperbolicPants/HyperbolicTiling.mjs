import Base      from '../../../src/core/Base.mjs';
import PantsMath from './PantsMath.mjs';

/**
 * @summary Universal cover Coxeter reflection tiling (`P~ subset D`) and dual folded/unfolded geodesic
 * ray-shooting engine for a hyperbolic pair of pants `P(l_1, l_2, l_3)`.
 *
 * Generates the free-product reflection tiling `Z_2 * Z_2 * Z_2` across the three seams `S_{12}, S_{23}, S_{31}`
 * with alternating front/back sheets (`H^+` / `H^-`), projects pointer drags smoothly onto `beta_1 = H_1^+ cup H_1^-`,
 * builds the four critical Mirzakhani spiraling rays, and shoots geodesics simultaneously in the quotient hexagon
 * `H` (detecting exact same-sheet self-intersections) and unfolded across `P~`.
 *
 * @class Neo.examples.component.hyperbolicPants.HyperbolicTiling
 * @extends Neo.core.Base
 */
class HyperbolicTiling extends Base {
    /**
     * Identity 3x3 Lorentz matrix in row-major order.
     * @member {Number[]} IDENTITY_MAT
     * @static
     */
    static IDENTITY_MAT = [1, 0, 0, 0, 1, 0, 0, 0, 1]
    /**
     * Edge indices of the three reflection seams `S_{12}, S_{23}, S_{31}` inside `hexagon.normals`.
     * @member {Number[]} SEAM_INDICES=[1,3,5]
     * @static
     */
    static SEAM_INDICES = [1, 3, 5]

    static config = {
        /**
         * @member {String} className='Neo.examples.component.hyperbolicPants.HyperbolicTiling'
         * @protected
         */
        className: 'Neo.examples.component.hyperbolicPants.HyperbolicTiling'
    }

    /**
     * @summary Generates the universal cover Coxeter reflection tiling `P~ subset D` via bounded BFS across
     * the three seams (`lastSeam` excluded so every reduced word is unique).
     * @param {Object} data
     * @param {Object} data.hexagon           Hexagon descriptor from `PantsMath.buildHexagon`.
     * @param {Number} [data.maxDepth=5]      Maximum Coxeter word length.
     * @param {Number} [data.maxRadius=0.985] Prune tiles deeper than 1 whose closest vertex exceeds this radius.
     * @param {Number} [data.maxTiles=120]    Maximum tile budget.
     * @param {Number} [data.minSpan=0.014]   Prune tiles deeper than 1 whose bounding-box span falls below this threshold.
     * @returns {Array<Object>}
     */
    static buildTiling({hexagon, maxDepth=5, maxRadius=0.985, maxTiles=120, minSpan=0.014}) {
        let me       = this,
            seamMats = {
                1: PantsMath.reflectMat3(hexagon.normals[1]),
                3: PantsMath.reflectMat3(hexagon.normals[3]),
                5: PantsMath.reflectMat3(hexagon.normals[5])
            },
            queue    = [{W: me.IDENTITY_MAT, depth: 0, lastSeam: -1, sheet: 1}],
            tiles    = [];

        while (queue.length > 0 && tiles.length < maxTiles) {
            let item      = queue.shift(),
                verts     = hexagon.vertices.map(v => PantsMath.mulMat3Vec(item.W, v)),
                diskVerts = verts.map(v => PantsMath.minkowskiToDisk(v)),
                minR      = Infinity,
                minX      = Infinity,
                maxX      = -Infinity,
                minY      = Infinity,
                maxY      = -Infinity;

            for (let i = 0; i < 6; i++) {
                let d = diskVerts[i],
                    r = Math.hypot(d.x, d.y);

                if (r < minR) minR = r;
                if (d.x < minX) minX = d.x;
                if (d.x > maxX) maxX = d.x;
                if (d.y < minY) minY = d.y;
                if (d.y > maxY) maxY = d.y
            }

            if (item.depth > 1 && (minR > maxRadius || Math.max(maxX - minX, maxY - minY) < minSpan)) {
                continue
            }

            let tileNormals = hexagon.normals.map(n => PantsMath.mulMat3Vec(item.W, n)),
                edges       = [];

            for (let k = 0; k < 6; k++) {
                let a   = verts[k],
                    b   = verts[(k + 1) % 6],
                    mid = PantsMath.normTime(PantsMath.linComb({a, b, ca: 1, cb: 1}));

                edges.push({arc: PantsMath.arcSpecFromPoints({a, b, mid, normal: tileNormals[k]}), index: k, kind: k % 2 === 0 ? 'cuff' : 'seam'})
            }

            tiles.push({W: item.W, depth: item.depth, diskVertices: diskVerts, edges, lastSeam: item.lastSeam, normals: tileNormals, sheet: item.sheet, vertices: verts});

            if (item.depth < maxDepth) {
                for (let seam of me.SEAM_INDICES) {
                    if (seam !== item.lastSeam) {
                        queue.push({W: PantsMath.mulMat3(item.W, seamMats[seam]), depth: item.depth + 1, lastSeam: seam, sheet: -item.sheet})
                    }
                }
            }
        }

        return tiles
    }

    /**
     * @summary Builds the four critical orthogonal spiraling rays from `{u_{b3}, u_{a2}, l_1 - u_{a2}, l_1 - u_{b3}}`
     * out to their ideal endpoints on `dD`.
     * @param {Object} data
     * @param {Object} data.hexagon
     * @param {Object} data.partition
     * @returns {Array<{arc: Object, cuffTarget: String, endDisk: Object, startDisk: Object, x: Number}>}
     */
    static criticalRays({hexagon, partition}) {
        let me      = this,
            targets = ['cuff3', 'cuff2', 'cuff2', 'cuff3'],
            rays    = [];

        for (let i = 0; i < partition.criticalPoints.length; i++) {
            let x      = partition.criticalPoints[i],
                frame  = me.pointAndFrameOnCuff1({hexagon, x}),
                p      = frame.unfoldedPoint,
                v      = frame.unfoldedNormal,
                ideal  = PantsMath.linComb({a: p, b: v, ca: 1, cb: 1}),
                mid    = PantsMath.linComb({a: p, b: v, ca: Math.cosh(1.2), cb: Math.sinh(1.2)}),
                normal = PantsMath.normSpace(PantsMath.mCross(p, v)),
                arc    = PantsMath.arcSpecFromPoints({a: p, b: ideal, isIdealB: true, mid, normal});

            rays.push({arc, cuffTarget: targets[i], endDisk: arc.z2, startDisk: arc.z1, x})
        }

        return rays
    }

    /**
     * @summary Evaluates the continuous basepoint and orthonormal launch frame at `x in [0, l_1)` along
     * `beta_1 = H_1^+ cup H_1^-` (`W = I` on `[0, h_1]`, `W = rho_{S_{12}}` on `(h_1, l_1)`).
     * @param {Object} data
     * @param {Object} data.hexagon
     * @param {Number} data.x
     * @returns {Object}
     */
    static pointAndFrameOnCuff1({hexagon, x}) {
        let l1      = hexagon.l1,
            h1      = hexagon.h1,
            wrapped = ((x % l1) + l1) % l1,
            v0      = hexagon.vertices[0],
            e1      = hexagon.cuff1Tangent,
            u1      = hexagon.normals[0],
            chX     = Math.cosh(wrapped),
            shX     = Math.sinh(wrapped),
            unfoldP = PantsMath.linComb({a: v0, b: e1, ca: chX, cb: shX}),
            unfoldT = PantsMath.linComb({a: v0, b: e1, ca: shX, cb: chX}),
            onFront = wrapped <= h1,
            W       = onFront ? this.IDENTITY_MAT : PantsMath.reflectMat3(hexagon.normals[1]),
            foldP   = onFront ? unfoldP : PantsMath.mulMat3Vec(W, unfoldP),
            foldT   = onFront ? unfoldT : PantsMath.mulMat3Vec(W, unfoldT),
            foldN   = onFront ? u1 : PantsMath.mulMat3Vec(W, u1);

        return {
            W,
            diskPoint      : PantsMath.minkowskiToDisk(unfoldP),
            foldedDiskPoint: PantsMath.minkowskiToDisk(foldP),
            foldedNormal   : foldN,
            foldedPoint    : foldP,
            foldedTangent  : foldT,
            sheet          : onFront ? 1 : -1,
            u              : onFront ? wrapped : l1 - wrapped,
            unfoldedNormal : u1,
            unfoldedPoint  : unfoldP,
            unfoldedTangent: unfoldT,
            x              : wrapped
        }
    }

    /**
     * @summary Orthogonally projects a Poincaré disk pointer point onto `x in [0, l_1)` across `H_1^+ cup H_1^-`.
     * @param {Object}                 data
     * @param {Object}                 data.hexagon
     * @param {{x: Number, y: Number}} data.pointDisk
     * @returns {Number}
     */
    static projectPointToCuff1({hexagon, pointDisk}) {
        let P   = PantsMath.diskToMinkowski(pointDisk),
            u1  = hexagon.normals[0],
            Q   = PantsMath.normTime(PantsMath.linComb({a: P, b: u1, ca: 1, cb: -PantsMath.mDot(P, u1)})),
            s   = Math.asinh(PantsMath.mDot(Q, hexagon.cuff1Tangent)),
            pad = 0.002;

        return Math.max(pad, Math.min(hexagon.l1 - pad, s))
    }

    /**
     * @summary Tests whether two same-sheet hyperbolic segments intersect strictly in their interiors.
     * @param {{p: Number[], q: Number[]}} segA
     * @param {{p: Number[], q: Number[]}} segB
     * @returns {{point: Number[], t1: Number, t2: Number}|null}
     */
    static segmentIntersection(segA, segB) {
        let x = PantsMath.mCross(PantsMath.mCross(segA.p, segA.q), PantsMath.mCross(segB.p, segB.q));

        if (PantsMath.mDot(x, x) >= -1e-16) {
            return null
        }

        let r     = PantsMath.normTime(x),
            inSeg = (p, q) => {
                let c = -PantsMath.mDot(p, q);

                if (c <= 1 + 1e-13) {
                    return null
                }

                let rp    = PantsMath.mDot(r, p),
                    rq    = PantsMath.mDot(r, q),
                    denom = c * c - 1,
                    a     = (rp - c * rq) / denom,
                    b     = (rq - c * rp) / denom;

                return a > 1e-8 && b > 1e-8 ? Math.acosh(Math.max(1, -rp)) : null
            },
            t1    = inSeg(segA.p, segA.q),
            t2    = inSeg(segB.p, segB.q);

        return t1 !== null && t2 !== null ? {point: r, t1, t2} : null
    }

    /**
     * @summary Shoots a dual folded/unfolded geodesic ray from `x in [0, l_1)` at inward deviation angle `theta`
     * (`0` = orthogonal to `beta_1`), detecting exact same-sheet self-intersections and cuff terminations.
     * @param {Object} data
     * @param {Object} data.hexagon
     * @param {Number} [data.maxCrossings=28]
     * @param {Number} [data.theta=0]
     * @param {Number} data.x
     * @returns {Object}
     */
    static shootRay({hexagon, maxCrossings=28, theta=0, x}) {
        let me          = this,
            clampedT    = Math.max(-1.35, Math.min(1.35, Number.isFinite(theta) ? theta : 0)),
            frame       = me.pointAndFrameOnCuff1({hexagon, x}),
            m           = hexagon.normals,
            vUnfold0    = PantsMath.linComb({a: frame.unfoldedNormal, b: frame.unfoldedTangent, ca: Math.cos(clampedT), cb: Math.sin(clampedT)}),
            p           = frame.foldedPoint,
            v           = frame.sheet === 1 ? vUnfold0 : PantsMath.mulMat3Vec(frame.W, vUnfold0),
            W           = frame.W,
            sheet       = frame.sheet,
            lastEdge    = 0,
            crossings   = 0,
            totalLength = 0,
            fate        = 'spiraling',
            selfPoint   = null,
            folded      = [],
            unfolded    = [];

        for (let step = 0; step < maxCrossings; step++) {
            let bestT = Infinity,
                bestK = -1;

            for (let k = 0; k < 6; k++) {
                if (k === lastEdge) continue;

                let vm = PantsMath.mDot(v, m[k]);

                if (vm < -1e-13) {
                    let ratio = -PantsMath.mDot(p, m[k]) / vm;

                    if (ratio > 1e-12 && ratio < 1 - 1e-15) {
                        let t = Math.atanh(ratio);

                        if (t < bestT) {
                            bestT = t;
                            bestK = k
                        }
                    }
                }
            }

            if (bestK === -1) break;

            let q        = PantsMath.linComb({a: p, b: v, ca: Math.cosh(bestT), cb: Math.sinh(bestT)}),
                vEnd     = PantsMath.linComb({a: p, b: v, ca: Math.sinh(bestT), cb: Math.cosh(bestT)}),
                earliest = null;

            for (let i = 0; i < folded.length; i++) {
                if (folded[i].sheet === sheet) {
                    let hit = me.segmentIntersection(folded[i], {p, q});

                    if (hit && hit.t2 < bestT - 1e-9 && (!earliest || hit.t2 < earliest.t2)) {
                        earliest = hit
                    }
                }
            }

            let segLen  = earliest ? earliest.t2 : bestT,
                qEnd    = earliest ? earliest.point : q,
                midFold = PantsMath.linComb({a: p, b: v, ca: Math.cosh(segLen * 0.5), cb: Math.sinh(segLen * 0.5)}),
                nFold   = PantsMath.normSpace(PantsMath.mCross(p, v)),
                uP      = PantsMath.mulMat3Vec(W, p),
                uQ      = PantsMath.mulMat3Vec(W, qEnd),
                uMid    = PantsMath.mulMat3Vec(W, midFold),
                uNorm   = PantsMath.mulMat3Vec(W, nFold);

            folded.push({arc: PantsMath.arcSpecFromPoints({a: p, b: qEnd, mid: midFold, normal: nFold}), length: segLen, p, q: qEnd, sheet});
            unfolded.push({arc: PantsMath.arcSpecFromPoints({a: uP, b: uQ, mid: uMid, normal: uNorm}), length: segLen, p: uP, q: uQ, sheet});
            totalLength += segLen;

            if (earliest) { fate = 'self'; selfPoint = earliest.point; break }
            if (bestK === 0) { fate = 'cuff1'; break }
            if (bestK === 2) { fate = 'cuff2'; break }
            if (bestK === 4) { fate = 'cuff3'; break }

            crossings++;
            W        = PantsMath.mulMat3(W, PantsMath.reflectMat3(m[bestK]));
            p        = q;
            v        = PantsMath.reflect(vEnd, m[bestK]);
            sheet    = -sheet;
            lastEdge = bestK
        }

        let pAim      = PantsMath.linComb({a: frame.unfoldedPoint, b: vUnfold0, ca: Math.cosh(0.08), cb: Math.sinh(0.08)}),
            zStart    = frame.diskPoint,
            zAim      = PantsMath.minkowskiToDisk(pAim),
            adx       = zAim.x - zStart.x,
            ady       = zAim.y - zStart.y,
            aLen      = Math.hypot(adx, ady) || 1,
            endUnfold = unfolded.length > 0 ? unfolded[unfolded.length - 1].q : frame.unfoldedPoint,
            midUnfold = PantsMath.linComb({a: frame.unfoldedPoint, b: vUnfold0, ca: Math.cosh(totalLength * 0.5), cb: Math.sinh(totalLength * 0.5)}),
            uNorm0    = PantsMath.normSpace(PantsMath.mCross(frame.unfoldedPoint, vUnfold0));

        return {
            aimDirDisk      : {x: adx / aLen, y: ady / aLen},
            crossings,
            fate,
            foldedSegments  : folded,
            selfPoint,
            selfPointDisk   : selfPoint ? PantsMath.minkowskiToDisk(selfPoint) : null,
            sheet           : frame.sheet,
            startDisk       : zStart,
            startFoldedDisk : frame.foldedDiskPoint,
            theta           : clampedT,
            totalLength,
            unfoldedArc     : totalLength > 1e-9 ? PantsMath.arcSpecFromPoints({a: frame.unfoldedPoint, b: endUnfold, mid: midUnfold, normal: uNorm0}) : null,
            unfoldedSegments: unfolded,
            x               : frame.x
        }
    }
}

export default Neo.setupClass(HyperbolicTiling);
