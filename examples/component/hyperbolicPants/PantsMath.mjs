import Minkowski from './Minkowski.mjs';

/**
 * @summary Pure hyperbolic pair-of-pants (`P(l_1, l_2, l_3)`) geometry engine building canonical
 * right-angled hexagons, concurrent altitudes, Keen–Buser standard collars (`Area -> 2`), and the exact
 * Mirzakhani–McShane orthogonal geodesic partition identity (`D + B_2 + B_3 = l_1`).
 *
 * Extends {@link Neo.examples.component.hyperbolicPants.Minkowski} so all `R^{2,1}` Lorentz and Poincaré
 * disk primitives remain directly accessible on `PantsMath`.
 *
 * @class Neo.examples.component.hyperbolicPants.PantsMath
 * @extends Neo.examples.component.hyperbolicPants.Minkowski
 */
class PantsMath extends Minkowski {
    /**
     * Maximum allowed cuff boundary length.
     * @member {Number} CLAMP_MAX=5.0
     * @static
     */
    static CLAMP_MAX = 5.0
    /**
     * Minimum allowed cuff boundary length.
     * @member {Number} CLAMP_MIN=0.4
     * @static
     */
    static CLAMP_MIN = 0.4
    /**
     * Curated pair-of-pants presets spanning symmetric, pinched-collar, skewed-wing, and wide-waist regimes.
     * @member {Object[]} presets
     * @static
     */
    static presets = [{
        id     : 'regular',
        l1     : 2.0,
        l2     : 2.0,
        l3     : 2.0,
        label  : 'Regular',
        summary: 'Symmetric pants ℓ=(2.0, 2.0, 2.0) · equal collars w≈0.771 · balanced B₂=B₃ & simple core',
        sweep  : false,
        theta  : 0,
        xFrac  : 0.25
    }, {
        id     : 'pinched',
        l1     : 0.6,
        l2     : 2.4,
        l3     : 2.4,
        label  : 'Pinched β₁',
        summary: 'Pinched waist ℓ₁=0.60 · deep Keen–Buser collar w₁≈1.90 (Area→2) · elongated seams s₁₂,s₃₁',
        sweep  : false,
        theta  : 0,
        xFrac  : 0.25
    }, {
        id     : 'asymmetric',
        l1     : 2.6,
        l2     : 0.8,
        l3     : 3.4,
        label  : 'Asymmetric',
        summary: 'Skewed cuffs ℓ=(2.6, 0.8, 3.4) · lopsided Mirzakhani wings B₃ ≫ B₂ · live x-sweep across β₁',
        sweep  : true,
        theta  : 0,
        xFrac  : 0.27
    }, {
        id     : 'wideWaist',
        l1     : 4.0,
        l2     : 1.0,
        l3     : 1.2,
        label  : 'Wide Waist',
        summary: 'Wide waist ℓ₁=4.00 · thin collar w₁≈0.272 · dominant D core & long spiraling wings',
        sweep  : false,
        theta  : 0,
        xFrac  : 0.25
    }]

    static config = {
        /**
         * @member {String} className='Neo.examples.component.hyperbolicPants.PantsMath'
         * @protected
         */
        className: 'Neo.examples.component.hyperbolicPants.PantsMath'
    }

    /**
     * @summary Computes the three concurrent altitudes `A_1, A_2, A_3` joining each cuff orthogonally to its
     * opposite seam through the orthocenter `O = (1, 0, 0)`.
     * @param {Object} hexagon Hexagon descriptor returned by {@link #buildHexagon}.
     * @returns {Array<Object>}
     */
    static altitudeEndpoints(hexagon) {
        let me      = this,
            normals = hexagon.normals,
            items   = [];

        for (let c = 0; c < 3; c++) {
            let u        = normals[2 * c],
                wOpp     = normals[(2 * c + 3) % 6],
                nAlt     = me.normSpace(me.mCross(u, wOpp)),
                footCuff = me.normTime(me.mCross(u, nAlt)),
                footSeam = me.normTime(me.mCross(wOpp, nAlt)),
                mid      = me.normTime(me.linComb({a: footCuff, b: footSeam, ca: 1, cb: 1})),
                arc      = me.arcSpecFromPoints({a: footCuff, b: footSeam, mid, normal: nAlt});

            items.push({arc, cuffIndex: c, footCuff, footSeam, length: me.hyperbolicDistance(footCuff, footSeam), mid, normal: nAlt})
        }

        return items
    }

    /**
     * @summary Builds the canonical right-angled hyperbolic hexagon `H(h_1, h_2, h_3)` with orthocenter at
     * `(1, 0, 0)`, cuff `beta_1` centered horizontally at 12 o'clock, altitude `A_1` vertical, and CCW order in `D`.
     * @param {Object} [data={}]
     * @param {Number} [data.l1=2.0] Full cuff 1 length.
     * @param {Number} [data.l2=2.0] Full cuff 2 length.
     * @param {Number} [data.l3=2.0] Full cuff 3 length.
     * @returns {Object}
     */
    static buildHexagon({l1=2.0, l2=2.0, l3=2.0}={}) {
        let me    = this,
            c1    = me.clampLength(l1),
            c2    = me.clampLength(l2),
            c3    = me.clampLength(l3),
            h1    = c1 * 0.5,
            h2    = c2 * 0.5,
            h3    = c3 * 0.5,
            ch1   = Math.cosh(h1),
            ch2   = Math.cosh(h2),
            ch3   = Math.cosh(h3),
            sh1   = Math.sinh(h1),
            sh2   = Math.sinh(h2),
            sh3   = Math.sinh(h3),
            s12   = Math.acosh(Math.max(1, (ch1 * ch2 + ch3) / (sh1 * sh2))),
            s23   = Math.acosh(Math.max(1, (ch2 * ch3 + ch1) / (sh2 * sh3))),
            s31   = Math.acosh(Math.max(1, (ch3 * ch1 + ch2) / (sh3 * sh1))),
            u1    = [0, 0, 1],
            u2    = [-Math.sinh(s12), 0, -Math.cosh(s12)],
            u3    = [-ch1 * Math.sinh(s31), sh1 * Math.sinh(s31), -Math.cosh(s31)],
            w12   = me.scaleVec(me.mCross(u1, u2), 1 / Math.sinh(s12)),
            w23   = me.scaleVec(me.mCross(u2, u3), 1 / Math.sinh(s23)),
            w31   = me.scaleVec(me.mCross(u3, u1), 1 / Math.sinh(s31)),
            m     = [u1, w12, u2, w23, u3, w31],
            sides = [h1, s12, h2, s23, h3, s31],
            verts = m.map((_, k) => me.normTime(me.mCross(m[(k + 5) % 6], m[k]))),
            O     = me.normTime(me.mCross(me.mCross(u1, w23), me.mCross(u2, w31))),
            boost = x => {
                let odx = O[1] * x[1] + O[2] * x[2],
                    f   = odx / (O[0] + 1) - x[0];

                return [O[0] * x[0] - odx, x[1] + f * O[1], x[2] + f * O[2]]
            };

        m     = m.map(boost);
        verts = verts.map(boost);

        let u1b = m[0],
            phi = Math.PI * 0.5 - Math.atan2(-u1b[2], -u1b[1]),
            cos = Math.cos(phi),
            sin = Math.sin(phi),
            rot = x => [x[0], cos * x[1] - sin * x[2], sin * x[1] + cos * x[2]];

        m     = m.map(x => me.normSpace(rot(x)));
        verts = verts.map(x => me.normTime(rot(x)));

        let diskVerts = verts.map(v => me.minkowskiToDisk(v)),
            area2     = 0;

        for (let i = 0; i < 6; i++) {
            let a = diskVerts[i],
                b = diskVerts[(i + 1) % 6];

            area2 += a.x * b.y - b.x * a.y
        }

        if (area2 < 0) {
            m         = m.map(x => [x[0], -x[1], x[2]]);
            verts     = verts.map(x => [x[0], -x[1], x[2]]);
            diskVerts = verts.map(v => me.minkowskiToDisk(v))
        }

        let cuff1Tangent = me.linComb({a: verts[1], b: verts[0], ca: 1 / sh1, cb: -ch1 / sh1}),
            edges        = [];

        for (let k = 0; k < 6; k++) {
            let a   = verts[k],
                b   = verts[(k + 1) % 6],
                mid = me.normTime(me.linComb({a, b, ca: 1, cb: 1}));

            edges.push({arc: me.arcSpecFromPoints({a, b, mid, normal: m[k]}), index: k, kind: k % 2 === 0 ? 'cuff' : 'seam', length: sides[k]})
        }

        let hex = {
            cuff1Tangent,
            diskVertices: diskVerts,
            edges,
            h1, h2, h3,
            l1         : c1,
            l2         : c2,
            l3         : c3,
            normals    : m,
            orthocenter: [1, 0, 0],
            s12, s23, s31,
            sides,
            vertices    : verts
        };

        hex.altitudes = me.altitudeEndpoints(hex);

        return hex
    }

    /**
     * @summary Clamps a cuff boundary length into `[CLAMP_MIN, CLAMP_MAX]`.
     * @param {Number} value
     * @returns {Number}
     */
    static clampLength(value) {
        let num = Number(value);

        return Number.isFinite(num) ? Math.max(this.CLAMP_MIN, Math.min(this.CLAMP_MAX, num)) : 2.0
    }

    /**
     * @summary Computes the three disjoint Keen–Buser standard collar hypercycles (`w_i = asinh(1 / sinh(l_i / 2))`,
     * `Area(C_i) = l_i / sinh(l_i / 2) -> 2`) for the given right-angled hexagon.
     * @param {Object} hexagon Hexagon descriptor returned by {@link #buildHexagon}.
     * @returns {Array<Object>}
     */
    static collarSpecs(hexagon) {
        let me       = this,
            lengths  = [hexagon.l1, hexagon.l2, hexagon.l3],
            normals  = hexagon.normals,
            vertices = hexagon.vertices,
            collars  = [];

        for (let c = 0; c < 3; c++) {
            let l      = lengths[c],
                shHalf = Math.sinh(l * 0.5),
                w      = Math.asinh(1 / shHalf),
                area   = l / shHalf,
                cw     = Math.cosh(w),
                sw     = Math.sinh(w),
                u      = normals[2 * c],
                va     = vertices[2 * c],
                vb     = vertices[(2 * c + 1) % 6],
                vMid   = me.normTime(me.linComb({a: va, b: vb, ca: 1, cb: 1})),
                pa     = me.normTime(me.linComb({a: va, b: u, ca: cw, cb: sw})),
                pb     = me.normTime(me.linComb({a: vb, b: u, ca: cw, cb: sw})),
                mid    = me.normTime(me.linComb({a: vMid, b: u, ca: cw, cb: sw})),
                midA   = me.normTime(me.linComb({a: pa, b: va, ca: 1, cb: 1})),
                midB   = me.normTime(me.linComb({a: vb, b: pb, ca: 1, cb: 1})),
                arc    = me.arcSpecFromPoints({a: pa, b: pb, mid, normal: u, sinhW: sw}),
                rev    = me.arcSpecFromPoints({a: pb, b: pa, mid, normal: u, sinhW: sw}),
                seamA  = me.arcSpecFromPoints({a: pa, b: va, mid: midA, normal: normals[(2 * c + 5) % 6]}),
                seamB  = me.arcSpecFromPoints({a: vb, b: pb, mid: midB, normal: normals[(2 * c + 1) % 6]});

            collars.push({
                arc, area, coshW: cw, cuffArc: hexagon.edges[2 * c].arc, cuffIndex: c,
                mid, pa, pb, reverseArc: rev, seamA, seamB, sinhW: sw, width: w,
                za: arc.z1, zb: arc.z2, zm: arc.zm
            })
        }

        return collars
    }

    /**
     * @summary Looks up a curated preset by id, falling back to `presets[0]` (`'regular'`).
     * @param {String} id
     * @returns {Object}
     */
    static getPreset(id) {
        return this.presets.find(p => p.id === id) || this.presets[0]
    }

    /**
     * @summary Computes the exact Mirzakhani–McShane orthogonal geodesic partition of cuff `beta_1` (`[0, l_1)`),
     * including `D`, `B_2`, `B_3`, Mirzakhani kernels `R(l_1, l_2, l_3)` and `R(l_1, l_3, l_2)`, the 4 critical
     * spiraling points, and exact half-plane anatomy splitting `D` into simple returns vs lasso wings.
     * @param {Object} data
     * @param {Number} data.l1
     * @param {Number} data.l2
     * @param {Number} data.l3
     * @returns {Object}
     */
    static mirzakhaniPartition({l1, l2, l3}) {
        let me     = this,
            c1     = me.clampLength(l1),
            c2     = me.clampLength(l2),
            c3     = me.clampLength(l3),
            h1     = c1 * 0.5,
            h2     = c2 * 0.5,
            h3     = c3 * 0.5,
            ch1    = Math.cosh(h1),
            ch2    = Math.cosh(h2),
            ch3    = Math.cosh(h3),
            sh1    = Math.sinh(h1),
            sh2    = Math.sinh(h2),
            sh3    = Math.sinh(h3),
            s12    = Math.acosh(Math.max(1, (ch1 * ch2 + ch3) / (sh1 * sh2))),
            s23    = Math.acosh(Math.max(1, (ch2 * ch3 + ch1) / (sh2 * sh3))),
            s31    = Math.acosh(Math.max(1, (ch3 * ch1 + ch2) / (sh3 * sh1))),
            B2     = 2 * Math.log(1 / Math.tanh(s12 * 0.5)),
            B3     = 2 * Math.log(1 / Math.tanh(s31 * 0.5)),
            eSum   = Math.exp((c2 + c3) * 0.5),
            D      = 2 * Math.log((Math.exp(h1) + eSum) / (Math.exp(-h1) + eSum)),
            rFn    = (x, y, z) => x - Math.log((Math.cosh(y * 0.5) + Math.cosh((x + z) * 0.5)) / (Math.cosh(y * 0.5) + Math.cosh((x - z) * 0.5))),
            r123   = rFn(c1, c2, c3),
            r132   = rFn(c1, c3, c2),
            ub3    = B3 * 0.5,
            ua2    = h1 - B2 * 0.5,
            a3     = Math.tanh(s31 * 0.5),
            eh1    = Math.exp(h1),
            a2     = eh1 * Math.tanh(s12 * 0.5),
            c3Ctr  = 0.5 * (a3 + 1 / a3),
            c2Ctr  = 0.5 * (a2 + eh1 / Math.tanh(s12 * 0.5)),
            c23    = (eh1 * eh1 - 1) / (2 * (c2Ctr - c3Ctr)),
            r23    = Math.sqrt(Math.max(0, c23 * c23 - (2 * c3Ctr * c23 - 1))),
            p23    = c23 - r23,
            q23    = c23 + r23,
            pF     = eh1 / q23,
            qF     = eh1 / p23,
            cF     = 0.5 * (pF + qF),
            pq23   = p23 * q23,
            pqF    = pF * qF,
            uOrtho = 0.5 * Math.log(pq23),
            uSelfL = 0.5 * Math.asinh((pq23 * pq23 - 1) / (2 * c23 * c23)),
            uSelfR = h1 - 0.5 * Math.asinh((pqF * pqF - 1) / (2 * cF * cF));

        return {
            anatomy       : {c23, cF, p23, pF, q23, qF, uOrtho, uSelfL, uSelfR, ua2, ub3},
            B2, B3, D, h1,
            criticalPoints: [ub3, ua2, c1 - ua2, c1 - ub3],
            l1            : c1,
            l2            : c2,
            l3            : c3,
            r123, r132, s12, s23, s31,
            segments      : [
                {end: ub3,        fate: 'cuff3', kind: 'B3',     sheet:  1, start: 0},
                {end: uSelfL,     fate: 'self',  kind: 'lasso',  sheet:  1, start: ub3},
                {end: uSelfR,     fate: 'cuff1', kind: 'simple', sheet:  1, start: uSelfL},
                {end: ua2,        fate: 'self',  kind: 'lasso',  sheet:  1, start: uSelfR},
                {end: c1 - ua2,   fate: 'cuff2', kind: 'B2',     sheet:  0, start: ua2},
                {end: c1 - uSelfR, fate: 'self', kind: 'lasso',  sheet: -1, start: c1 - ua2},
                {end: c1 - uSelfL, fate: 'cuff1', kind: 'simple', sheet: -1, start: c1 - uSelfR},
                {end: c1 - ub3,   fate: 'self',  kind: 'lasso',  sheet: -1, start: c1 - uSelfL},
                {end: c1,         fate: 'cuff3', kind: 'B3',     sheet: -1, start: c1 - ub3}
            ]
        }
    }
}

export default Neo.setupClass(PantsMath);
