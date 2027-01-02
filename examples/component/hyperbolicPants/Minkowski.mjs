import Base from '../../../src/core/Base.mjs';

/**
 * @summary Pure Minkowski `R^{2,1}` Lorentz algebra and Poincaré disk (`D`) projection primitives for
 * hyperbolic geometry (`<u, v> = -u_0 v_0 + u_1 v_1 + u_2 v_2`).
 *
 * Provides exact Minkowski dot/cross products, timelike/spacelike normalization, stereographic projection
 * `Pi: H^2 -> D` and inverse `Pi^{-1}`, light-cone ideal boundary projection, Lorentz reflection matrices,
 * and exact circular-arc descriptors with midpoint-verified Canvas2D orientation.
 *
 * @class Neo.examples.component.hyperbolicPants.Minkowski
 * @extends Neo.core.Base
 */
class Minkowski extends Base {
    /**
     * Numerical tolerance for collinearity, straight-chord detection, and Lorentz invariants.
     * @member {Number} EPS=1e-11
     * @static
     */
    static EPS = 1e-11

    static config = {
        /**
         * @member {String} className='Neo.examples.component.hyperbolicPants.Minkowski'
         * @protected
         */
        className: 'Neo.examples.component.hyperbolicPants.Minkowski'
    }

    /**
     * @summary Computes an exact Poincaré-disk circular arc (or straight chord) for a geodesic (`sinhW = 0`)
     * or hypercycle (`<x, normal> = sinhW`) joining `a` and `b` through midpoint `mid`.
     * @param {Object}   data
     * @param {Number[]} data.a               Start point on `H^2`.
     * @param {Number[]} data.b               End point on `H^2` (or light cone when `isIdealB` is true).
     * @param {Boolean}  [data.isIdealB=false] True when `b` is an ideal light-cone vector on `dD`.
     * @param {Number[]} data.mid             Exact curve midpoint on `H^2`.
     * @param {Number[]} data.normal          Unit spacelike normal of the geodesic or hypercycle.
     * @param {Number}   [data.sinhW=0]       Hypercycle offset `sinh(w)`.
     * @returns {Object}
     */
    static arcSpecFromPoints({a, b, isIdealB=false, mid, normal, sinhW=0}) {
        let me  = this,
            z1  = me.minkowskiToDisk(a),
            z2  = isIdealB ? me.lightConeToDisk(b) : me.minkowskiToDisk(b),
            zm  = me.minkowskiToDisk(mid),
            den = normal[0] - sinhW,
            chW = Math.hypot(1, sinhW);

        if (Math.hypot(z2.x - z1.x, z2.y - z1.y) < 1e-10 || Math.abs(den) < me.EPS || chW / Math.abs(den) > 1e4) {
            return {a1: 0, a2: 0, am: 0, anticlockwise: false, cx: 0, cy: 0, r: 0, straight: true, z1, z2, zm}
        }

        let cx      = normal[1] / den,
            cy      = normal[2] / den,
            r       = chW / Math.abs(den),
            a1      = Math.atan2(z1.y - cy, z1.x - cx),
            a2      = Math.atan2(z2.y - cy, z2.x - cx),
            am      = Math.atan2(zm.y - cy, zm.x - cx),
            twoPi   = Math.PI * 2,
            delta12 = ((a2 - a1) % twoPi + twoPi) % twoPi,
            delta1m = ((am - a1) % twoPi + twoPi) % twoPi;

        return {a1, a2, am, anticlockwise: delta1m < delta12, cx, cy, r, straight: false, z1, z2, zm}
    }

    /**
     * @summary Lifts a Poincaré disk point `z in D` back onto the hyperboloid `H^2 subset R^{2,1}`.
     * @param {{x: Number, y: Number}} z
     * @returns {Number[]}
     */
    static diskToMinkowski(z) {
        let r2  = z.x * z.x + z.y * z.y,
            lim = 0.999999;

        if (r2 >= lim) {
            let s = Math.sqrt(lim / r2);

            z  = {x: z.x * s, y: z.y * s};
            r2 = lim
        }

        let d = 1 - r2;

        return [(1 + r2) / d, (2 * z.x) / d, (2 * z.y) / d]
    }

    /**
     * @summary Computes the exact hyperbolic distance `acosh(-<a, b>)` between two points on `H^2`.
     * @param {Number[]} a
     * @param {Number[]} b
     * @returns {Number}
     */
    static hyperbolicDistance(a, b) {
        return Math.acosh(Math.max(1, -this.mDot(a, b)))
    }

    /**
     * @summary Projects a positive light-cone vector `e` (`<e, e> = 0, e_0 > 0`) onto `dD`.
     * @param {Number[]} e
     * @returns {{x: Number, y: Number}}
     */
    static lightConeToDisk(e) {
        let inv = 1 / Math.max(1e-18, e[0]);

        return {x: e[1] * inv, y: e[2] * inv}
    }

    /**
     * @summary Computes the linear combination `ca * a + cb * b` of two 3-vectors.
     * @param {Object}   data
     * @param {Number[]} data.a
     * @param {Number[]} data.b
     * @param {Number}   data.ca
     * @param {Number}   data.cb
     * @returns {Number[]}
     */
    static linComb({a, b, ca, cb}) {
        return [ca * a[0] + cb * b[0], ca * a[1] + cb * b[1], ca * a[2] + cb * b[2]]
    }

    /**
     * @summary Computes the Minkowski cross product `a x_M b` orthogonal to `a` and `b` under `<., .>`.
     * @param {Number[]} a
     * @param {Number[]} b
     * @returns {Number[]}
     */
    static mCross(a, b) {
        return [-(a[1] * b[2] - a[2] * b[1]), a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
    }

    /**
     * @summary Computes the Minkowski inner product `<a, b> = -a_0 b_0 + a_1 b_1 + a_2 b_2`.
     * @param {Number[]} a
     * @param {Number[]} b
     * @returns {Number}
     */
    static mDot(a, b) {
        return -a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
    }

    /**
     * @summary Stereographically projects a hyperboloid point `x in H^2` onto the Poincaré disk `D`.
     * @param {Number[]} x
     * @returns {{x: Number, y: Number}}
     */
    static minkowskiToDisk(x) {
        let inv = 1 / (1 + x[0]);

        return {x: x[1] * inv, y: x[2] * inv}
    }

    /**
     * @summary Multiplies two row-major 3x3 Lorentz matrices `A * B`.
     * @param {Number[]} a
     * @param {Number[]} b
     * @returns {Number[]}
     */
    static mulMat3(a, b) {
        return [
            a[0] * b[0] + a[1] * b[3] + a[2] * b[6], a[0] * b[1] + a[1] * b[4] + a[2] * b[7], a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
            a[3] * b[0] + a[4] * b[3] + a[5] * b[6], a[3] * b[1] + a[4] * b[4] + a[5] * b[7], a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
            a[6] * b[0] + a[7] * b[3] + a[8] * b[6], a[6] * b[1] + a[7] * b[4] + a[8] * b[7], a[6] * b[2] + a[7] * b[5] + a[8] * b[8]
        ]
    }

    /**
     * @summary Applies a row-major 3x3 matrix `M` to a 3-vector `v`.
     * @param {Number[]} m
     * @param {Number[]} v
     * @returns {Number[]}
     */
    static mulMat3Vec(m, v) {
        return [
            m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
            m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
            m[6] * v[0] + m[7] * v[1] + m[8] * v[2]
        ]
    }

    /**
     * @summary Normalizes a spacelike Minkowski vector `v` to `<v, v> = +1`.
     * @param {Number[]} v
     * @returns {Number[]}
     */
    static normSpace(v) {
        let n = Math.sqrt(Math.max(1e-18, this.mDot(v, v)));

        return [v[0] / n, v[1] / n, v[2] / n]
    }

    /**
     * @summary Normalizes a timelike Minkowski vector `v` onto the upper sheet `H^2` (`<v, v> = -1, v_0 > 0`).
     * @param {Number[]} v
     * @returns {Number[]}
     */
    static normTime(v) {
        let n = Math.sqrt(Math.max(1e-18, -this.mDot(v, v))),
            s = v[0] < 0 ? -1 / n : 1 / n;

        return [v[0] * s, v[1] * s, v[2] * s]
    }

    /**
     * @summary Reflects `x` across the geodesic with unit spacelike normal `n`: `rho_n(x) = x - 2<x, n>n`.
     * @param {Number[]} x
     * @param {Number[]} n
     * @returns {Number[]}
     */
    static reflect(x, n) {
        return this.linComb({a: x, b: n, ca: 1, cb: -2 * this.mDot(x, n)})
    }

    /**
     * @summary Builds the row-major 3x3 Lorentz reflection matrix `rho_n`.
     * @param {Number[]} n Unit spacelike normal vector.
     * @returns {Number[]}
     */
    static reflectMat3(n) {
        let [n0, n1, n2] = n;

        return [
            1 + 2 * n0 * n0, -2 * n0 * n1,    -2 * n0 * n2,
            2 * n1 * n0,     1 - 2 * n1 * n1, -2 * n1 * n2,
            2 * n2 * n0,     -2 * n2 * n1,    1 - 2 * n2 * n2
        ]
    }

    /**
     * @summary Scales a 3-vector by scalar `s`.
     * @param {Number[]} v
     * @param {Number}   s
     * @returns {Number[]}
     */
    static scaleVec(v, s) {
        return [v[0] * s, v[1] * s, v[2] * s]
    }
}

export default Neo.setupClass(Minkowski);
