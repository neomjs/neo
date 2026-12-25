import Base from '../../../src/core/Base.mjs';

/**
 * @summary Pure complex arithmetic, `SL(2, C)` Möbius transformation algebra, isometric circles,
 * and Hermitian matrix circle/line transforms on the Riemann sphere `C hat`.
 *
 * Represents complex scalars as `{re, im}` objects, `SL(2, C)` matrices as `{a, b, c, d}`, and
 * generalized circles (circles and Euclidean lines) as `2 x 2` Hermitian forms
 * `H = [[A, bBar], [conj(bBar), D]]` transforming via `H' = (M^{-1})^dagger H M^{-1}`.
 *
 * @class Neo.examples.component.kleinianPearls.Mobius
 * @extends Neo.core.Base
 */
class Mobius extends Base {
    /**
     * Numerical tolerance for Möbius singularities, parabolic classification, and Hermitian degeneracies.
     * @member {Number} EPS=1e-12
     * @static
     */
    static EPS = 1e-12
    /**
     * Identity matrix in `SL(2, C)`.
     * @member {Object} IDENTITY
     * @static
     */
    static IDENTITY = Object.freeze({
        a: Object.freeze({im: 0, re: 1}),
        b: Object.freeze({im: 0, re: 0}),
        c: Object.freeze({im: 0, re: 0}),
        d: Object.freeze({im: 0, re: 1})
    })

    static config = {
        /**
         * @member {String} className='Neo.examples.component.kleinianPearls.Mobius'
         * @protected
         */
        className: 'Neo.examples.component.kleinianPearls.Mobius'
    }

    /**
     * @summary Returns the Euclidean modulus `|z|` of a complex number.
     * @param {{im: Number, re: Number}} z Complex scalar.
     * @returns {Number}
     */
    static abs(z) {
        return Math.hypot(z.re, z.im)
    }

    /**
     * @summary Returns the squared modulus `|z|^2` of a complex number.
     * @param {{im: Number, re: Number}} z Complex scalar.
     * @returns {Number}
     */
    static abs2(z) {
        return z.re * z.re + z.im * z.im
    }

    /**
     * @summary Adds two complex numbers `u + v`.
     * @param {{im: Number, re: Number}} u Left addend.
     * @param {{im: Number, re: Number}} v Right addend.
     * @returns {{im: Number, re: Number}}
     */
    static add(u, v) {
        return {im: u.im + v.im, re: u.re + v.re}
    }

    /**
     * @summary Constructs a complex number `{re, im}`.
     * @param {Number} re     Real part.
     * @param {Number} [im=0] Imaginary part.
     * @returns {{im: Number, re: Number}}
     */
    static c(re, im=0) {
        return {im, re}
    }

    /**
     * @summary Encodes a Euclidean circle `|z - (cx + i cy)| = r` as a `2 x 2` Hermitian matrix
     * `H = [[A, bBar], [conj(bBar), D]]` with `A = 1`, `bBar = (-cx, -cy)`, and `D = cx^2 + cy^2 - r^2`.
     * @param {Object} circle    Circle descriptor.
     * @param {Number} circle.cx Circle center x-coordinate.
     * @param {Number} circle.cy Circle center y-coordinate.
     * @param {Number} circle.r  Positive circle radius.
     * @returns {{A: Number, bBar: {im: Number, re: Number}, D: Number}}
     */
    static circleToHermitian({cx, cy, r}) {
        return {
            A   : 1,
            bBar: {im: -cy, re: -cx},
            D   : cx * cx + cy * cy - r * r
        }
    }

    /**
     * @summary Returns the complex conjugate `re - i im`.
     * @param {{im: Number, re: Number}} z Complex scalar.
     * @returns {{im: Number, re: Number}}
     */
    static conj(z) {
        return {im: -z.im, re: z.re}
    }

    /**
     * @summary Divides two complex numbers `u / v`.
     * @param {{im: Number, re: Number}} u Numerator.
     * @param {{im: Number, re: Number}} v Denominator.
     * @returns {{im: Number, re: Number}}
     */
    static div(u, v) {
        let den = v.re * v.re + v.im * v.im;

        if (den < 1e-30) {
            return {im: NaN, re: NaN}
        }

        return {
            im: (u.im * v.re - u.re * v.im) / den,
            re: (u.re * v.re + u.im * v.im) / den
        }
    }

    /**
     * @summary Computes the fixed points of a Möbius matrix `m in SL(2, C)`.
     * Returns `[Infinity]` (plus finite fixed point if `|d - a| > 1e-12`) when `|c| <= 1e-12`,
     * a single exact parabolic fixed point `(a - d) / (2c)` when `|tr(m) +/- 2| < 1e-7`,
     * and `[zAttracting, zRepelling]` ordered by descending `|c z + d|` otherwise.
     * @param {Object} m Matrix `{a, b, c, d}` in `SL(2, C)`.
     * @returns {Array<{im: Number, re: Number}>}
     */
    static fixedPoints(m) {
        let me = this;

        if (me.abs(m.c) <= me.EPS) {
            let pts  = [{im: 0, re: Infinity}],
                diff = me.sub(m.d, m.a);

            if (me.abs(diff) > me.EPS) {
                pts.push(me.div(m.b, diff))
            }

            return pts
        }

        let tr   = me.matTrace(m),
            twoC = me.scale(m.c, 2),
            ad   = me.sub(m.a, m.d);

        if (me.abs(me.sub(tr, {im: 0, re: 2})) < 1e-7 || me.abs(me.add(tr, {im: 0, re: 2})) < 1e-7) {
            return [me.div(ad, twoC)]
        }

        let disc = me.sub(me.mul(tr, tr), me.scale(me.matDet(m), 4)),
            s    = me.sqrt(disc),
            z1   = me.div(me.add(ad, s), twoC),
            z2   = me.div(me.sub(ad, s), twoC),
            m1   = me.abs(me.add(me.mul(m.c, z1), m.d)),
            m2   = me.abs(me.add(me.mul(m.c, z2), m.d));

        return m1 >= m2 ? [z1, z2] : [z2, z1]
    }

    /**
     * @summary Converts a `2 x 2` Hermitian generalized-circle matrix back to Euclidean circle or line geometry.
     * @param {Object} h      Hermitian form `{A, bBar, D}`.
     * @param {Number} h.A    Top-left real entry.
     * @param {Object} h.bBar Top-right complex entry.
     * @param {Number} h.D    Bottom-right real entry.
     * @returns {Object} Circle `{kind: 'circle', cx, cy, r, inverted}` or line `{kind: 'line', nx, ny, px, py, tx, ty}`.
     */
    static hermitianToGeometry(h) {
        let me  = this,
            abs = Math.abs(h.A);

        if (abs > 1e-9) {
            let disc = Math.max(0, me.abs2(h.bBar) - h.A * h.D);

            return {
                cx      : -h.bBar.re / h.A,
                cy      : -h.bBar.im / h.A,
                inverted: h.A < 0,
                kind    : 'circle',
                r       : Math.sqrt(disc) / abs
            }
        }

        let mag = me.abs(h.bBar) || 1,
            nx  = h.bBar.re / mag,
            ny  = h.bBar.im / mag,
            off = -h.D / (2 * mag);

        return {
            kind: 'line',
            nx,
            ny,
            px  : off * nx,
            py  : off * ny,
            tx  : -ny,
            ty  : nx
        }
    }

    /**
     * @summary Computes the isometric circle `I(m) = {z : |c z + d| = 1}` of `m in SL(2, C)`.
     * Returns `{cx, cy, r}` with center `-d/c` and radius `1/|c|`, or `null` when `|c| <= 1e-12`.
     * @param {Object} m Matrix `{a, b, c, d}` in `SL(2, C)`.
     * @returns {{cx: Number, cy: Number, r: Number}|null}
     */
    static isometricCircle(m) {
        let me = this,
            mc = me.abs(m.c);

        if (mc <= me.EPS) {
            return null
        }

        let ctr = me.neg(me.div(m.d, m.c));

        return {cx: ctr.re, cy: ctr.im, r: 1 / mc}
    }

    /**
     * @summary Conjugates a matrix `T * M * T^{-1}` in `SL(2, C)`.
     * @param {Object} data        Conjugation payload.
     * @param {Object} data.by     Conjugating matrix `T`.
     * @param {Object} data.matrix Target matrix `M`.
     * @returns {Object}
     */
    static matConj({by, matrix}) {
        let me = this;

        return me.matMul(me.matMul(by, matrix), me.matInv(by))
    }

    /**
     * @summary Computes the determinant `a d - b c` of a `2 x 2` complex matrix.
     * @param {Object} m Matrix `{a, b, c, d}`.
     * @returns {{im: Number, re: Number}}
     */
    static matDet(m) {
        let me = this;

        return me.sub(me.mul(m.a, m.d), me.mul(m.b, m.c))
    }

    /**
     * @summary Returns the `SL(2, C)` inverse `[[d, -b], [-c, a]]`.
     * @param {Object} m Unit-determinant matrix `{a, b, c, d}`.
     * @returns {Object}
     */
    static matInv(m) {
        return {
            a: m.d,
            b: this.neg(m.b),
            c: this.neg(m.c),
            d: m.a
        }
    }

    /**
     * @summary Multiplies two `2 x 2` complex matrices `m1 * m2`.
     * @param {Object} m1 Left matrix `{a, b, c, d}`.
     * @param {Object} m2 Right matrix `{a, b, c, d}`.
     * @returns {Object}
     */
    static matMul(m1, m2) {
        let me = this;

        return {
            a: me.add(me.mul(m1.a, m2.a), me.mul(m1.b, m2.c)),
            b: me.add(me.mul(m1.a, m2.b), me.mul(m1.b, m2.d)),
            c: me.add(me.mul(m1.c, m2.a), me.mul(m1.d, m2.c)),
            d: me.add(me.mul(m1.c, m2.b), me.mul(m1.d, m2.d))
        }
    }

    /**
     * @summary Computes the trace `a + d` of a `2 x 2` complex matrix.
     * @param {Object} m Matrix `{a, b, c, d}`.
     * @returns {{im: Number, re: Number}}
     */
    static matTrace(m) {
        return this.add(m.a, m.d)
    }

    /**
     * @summary Applies the fractional linear transformation `(a z + b) / (c z + d)` to `z`.
     * Returns `null` when `z` is null or `|c z + d| < 1e-12`; routes infinite `z` to {@link #mobiusInf}.
     * @param {Object}                        m Matrix `{a, b, c, d}`.
     * @param {{im: Number, re: Number}|null} z Input point on `C hat`.
     * @returns {{im: Number, re: Number}|null}
     */
    static mobius(m, z) {
        let me = this;

        if (!z) {
            return null
        }

        if (!Number.isFinite(z.re) || !Number.isFinite(z.im)) {
            return me.mobiusInf(m)
        }

        let den = me.add(me.mul(m.c, z), m.d);

        if (me.abs(den) < me.EPS) {
            return null
        }

        return me.div(me.add(me.mul(m.a, z), m.b), den)
    }

    /**
     * @summary Evaluates the Möbius image of infinity `m(Infinity) = a / c`, or `null` when `|c| <= 1e-12`.
     * @param {Object} m Matrix `{a, b, c, d}`.
     * @returns {{im: Number, re: Number}|null}
     */
    static mobiusInf(m) {
        let me = this;

        return me.abs(m.c) > me.EPS ? me.div(m.a, m.c) : null
    }

    /**
     * @summary Multiplies two complex numbers `u * v`.
     * @param {{im: Number, re: Number}} u Left factor.
     * @param {{im: Number, re: Number}} v Right factor.
     * @returns {{im: Number, re: Number}}
     */
    static mul(u, v) {
        return {
            im: u.re * v.im + u.im * v.re,
            re: u.re * v.re - u.im * v.im
        }
    }

    /**
     * @summary Negates a complex number `-z`.
     * @param {{im: Number, re: Number}} z Complex scalar.
     * @returns {{im: Number, re: Number}}
     */
    static neg(z) {
        return {im: -z.im, re: -z.re}
    }

    /**
     * @summary Scales a complex number by a real scalar `s * z`.
     * @param {{im: Number, re: Number}} z Complex scalar.
     * @param {Number}                   s Real scale factor.
     * @returns {{im: Number, re: Number}}
     */
    static scale(z, s) {
        return {im: z.im * s, re: z.re * s}
    }

    /**
     * @summary Computes the principal square root of a complex number with continuous branch cut on the negative real axis.
     * @param {{im: Number, re: Number}} z Complex scalar.
     * @returns {{im: Number, re: Number}}
     */
    static sqrt(z) {
        let r  = Math.hypot(z.re, z.im),
            sr = Math.sqrt(Math.max(0, (r + z.re) * 0.5)),
            si = Math.sqrt(Math.max(0, (r - z.re) * 0.5)) * (z.im < 0 ? -1 : 1);

        return {im: si, re: sr}
    }

    /**
     * @summary Subtracts two complex numbers `u - v`.
     * @param {{im: Number, re: Number}} u Minuend.
     * @param {{im: Number, re: Number}} v Subtrahend.
     * @returns {{im: Number, re: Number}}
     */
    static sub(u, v) {
        return {im: u.im - v.im, re: u.re - v.re}
    }

    /**
     * @summary Transforms a Euclidean circle under Möbius matrix `m`, returning circle or line geometry.
     * @param {Object} m      Matrix `{a, b, c, d}` in `SL(2, C)`.
     * @param {Object} circle Circle `{cx, cy, r}`.
     * @returns {Object}
     */
    static transformCircle(m, circle) {
        let me = this;

        return me.hermitianToGeometry(me.transformHermitian(m, me.circleToHermitian(circle)))
    }

    /**
     * @summary Applies exact projective Hermitian pushforward `H' = (M^{-1})^dagger H M^{-1}` in `SL(2, C)`.
     * @param {Object} m Matrix `{a, b, c, d}` in `SL(2, C)`.
     * @param {Object} h Hermitian form `{A, bBar, D}`.
     * @returns {{A: Number, bBar: {im: Number, re: Number}, D: Number}}
     */
    static transformHermitian(m, h) {
        let me    = this,
            inv   = me.matInv(m),
            b     = me.conj(h.bBar),
            hA    = {im: 0, re: h.A},
            hD    = {im: 0, re: h.D},
            t11   = me.add(me.mul(hA, inv.a), me.mul(h.bBar, inv.c)),
            t12   = me.add(me.mul(hA, inv.b), me.mul(h.bBar, inv.d)),
            t21   = me.add(me.mul(b, inv.a), me.mul(hD, inv.c)),
            t22   = me.add(me.mul(b, inv.b), me.mul(hD, inv.d)),
            aStar = me.conj(inv.a),
            bStar = me.conj(inv.b),
            cStar = me.conj(inv.c),
            dStar = me.conj(inv.d),
            nA    = me.add(me.mul(aStar, t11), me.mul(cStar, t21)),
            nBBar = me.add(me.mul(aStar, t12), me.mul(cStar, t22)),
            nD    = me.add(me.mul(bStar, t12), me.mul(dStar, t22));

        return {A: nA.re, bBar: nBBar, D: nD.re}
    }
}

export default Neo.setupClass(Mobius);
