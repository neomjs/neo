import Base from '../../../src/core/Base.mjs';

/**
 * @summary Pure mathematical engine for the moduli space of unit-area flat tori (`M_1 = H^2 / SL(2, Z)`)
 * and exact unit-speed Teichmüller geodesic flow (`g_t = diag(e^{-t/2}, e^{t/2})`).
 *
 * Represents every marked unit-area flat torus `R^2 / Lambda` by an oriented unimodular column matrix
 * `B = [v_1 | v_2] = [[a, b], [c, d]] in SL(2, R)` (`det(B) = 1`), projecting onto the upper half-plane via
 * the left-`SO(2)`-invariant modulus map `tau(B) = (v_1 . v_2 + i) / |v_1|^2`. Provides exact Gauss–Lagrange
 * reduction into the strict fundamental domain `F_strict`, Dirichlet–Voronoi cell clipping, `SL(2, Z)`-invariant
 * systole and primitive saddle-connection spectra, Series (1985) cutting-sequence continued-fraction coding,
 * Farey/Stern–Brocot Ford circles, and modular tessellation tiles.
 *
 * @class Neo.examples.component.modularTorus.ModularSurface
 * @extends Neo.core.Base
 */
class ModularSurface extends Base {
    /**
     * Golden ratio `phi = (1 + sqrt(5)) / 2`.
     * @member {Number} PHI
     * @static
     */
    static PHI = (1 + Math.sqrt(5)) * 0.5
    /**
     * Numerical tolerance for strict fundamental-domain boundary tiebreaks and matrix invariants.
     * @member {Number} EPS=1e-11
     * @static
     */
    static EPS = 1e-11
    /**
     * Cusp excursion height threshold (`Im(tau_red) > CUSP_HEIGHT`).
     * @member {Number} CUSP_HEIGHT=2.0
     * @static
     */
    static CUSP_HEIGHT = 2.0
    /**
     * Curated flat-torus and Teichmüller geodesic flow presets.
     * @member {Object[]} presets
     * @static
     */
    static presets = [{
        alpha  : Math.atan2(1, Math.sqrt(19)),
        id     : 'golden',
        label  : 'Golden Loop',
        period : 4 * Math.log((1 + Math.sqrt(5)) * 0.5),
        playing: true,
        summary: 'Shortest closed geodesic A = [[2,1],[1,1]] · L = 4 ln φ ≈ 1.925 · cutting sequence [1; 1, 1, …]',
        tau    : {x: 0.25, y: Math.sqrt(19) * 0.25}
    }, {
        alpha  : Math.atan(Math.SQRT2),
        id     : 'square',
        label  : 'Square (i)',
        period : null,
        playing: false,
        summary: 'Order-2 orbifold τ = i (j = 1728) · ℓ₁ = 1.000 (mult 2) · square Voronoi cell · ergodic aim',
        tau    : {x: 0, y: 1}
    }, {
        alpha  : Math.PI * 0.5 - 0.35,
        id     : 'hexagonal',
        label  : 'Hexagonal (ρ)',
        period : null,
        playing: false,
        summary: 'Order-3 orbifold τ = ρ = ½ + i√3/2 (j = 0) · global systole max ℓ₁ = (4/3)^¼ ≈ 1.075 (mult 3)',
        tau    : {x: 0.5, y: Math.sqrt(3) * 0.5}
    }, {
        alpha  : Math.atan2(((1 / (Math.PI - 3)) - 0.35) * 0.5, Math.sqrt((1 / (Math.PI - 3)) * 0.35)),
        id     : 'cusp',
        label  : 'π Cusp Arch',
        period : null,
        playing: true,
        summary: 'Deep cusp excursion along π = [3; 7, 15, 1, 292, …] · peak y ≈ 3.71 · ℓ₁ pinches to 0.519',
        tau    : {x: 0, y: Math.sqrt((1 / (Math.PI - 3)) * 0.35)}
    }]

    static config = {
        /**
         * @member {String} className='Neo.examples.component.modularTorus.ModularSurface'
         * @protected
         */
        className: 'Neo.examples.component.modularTorus.ModularSurface'
    }

    /**
     * @summary Applies the left Teichmüller diagonal geodesic stretch `g_t = diag(e^{-t/2}, e^{t/2})` to a basis `B`.
     * @param {{a: Number, b: Number, c: Number, d: Number}} basis Oriented unimodular column matrix `B`.
     * @param {Number}                                       t     Hyperbolic arc-length parameter (`d_H2 = |t|`, `d_T = |t|/2`).
     * @returns {{a: Number, b: Number, c: Number, d: Number}}
     */
    static applyGeodesicFlow(basis, t) {
        let em = Math.exp(-0.5 * t),
            ep = Math.exp(0.5 * t);

        return {
            a: basis.a * em,
            b: basis.b * em,
            c: basis.c * ep,
            d: basis.d * ep
        }
    }

    /**
     * @summary Applies the modular inversion generator `S: tau -> -1/tau` to the marked lattice basis (`(v_1, v_2) -> (v_2, -v_1)`).
     * Leaves the underlying lattice `Lambda`, Voronoi cell, and systole strictly invariant.
     * @param {{a: Number, b: Number, c: Number, d: Number}} basis
     * @returns {{a: Number, b: Number, c: Number, d: Number}}
     */
    static applyS(basis) {
        return {
            a: basis.b,
            b: -basis.a,
            c: basis.d,
            d: -basis.c
        }
    }

    /**
     * @summary Applies a right-action `SL(2, Z)` lattice basis change corresponding to Möbius map `gamma = [[p,q],[r,s]]`.
     * Uses `B' = B * [[s, q], [r, p]]` so that `tau(B') = (p*tau(B) + q) / (r*tau(B) + s)` identically.
     * @param {{a: Number, b: Number, c: Number, d: Number}} basis
     * @param {{p: Number, q: Number, r: Number, s: Number}} gamma
     * @returns {{a: Number, b: Number, c: Number, d: Number}}
     */
    static applySL2Z(basis, gamma) {
        return {
            a: basis.a * gamma.s + basis.b * gamma.r,
            b: basis.a * gamma.q + basis.b * gamma.p,
            c: basis.c * gamma.s + basis.d * gamma.r,
            d: basis.c * gamma.q + basis.d * gamma.p
        }
    }

    /**
     * @summary Applies the modular Dehn twist generator `T^k: tau -> tau + k` to the marked lattice basis (`v_2 -> v_2 + k v_1`).
     * Leaves the underlying lattice `Lambda`, Voronoi cell, and systole strictly invariant.
     * @param {{a: Number, b: Number, c: Number, d: Number}} basis
     * @param {Number}                                       [k=1] Integer shear step.
     * @returns {{a: Number, b: Number, c: Number, d: Number}}
     */
    static applyT(basis, k=1) {
        return {
            a: basis.a,
            b: basis.b + k * basis.a,
            c: basis.c,
            d: basis.d + k * basis.c
        }
    }

    /**
     * @summary Constructs the canonical upper-triangular unit-area lattice basis `B_tau in SL(2, R)` for modulus `tau = x + iy`.
     * @param {{x: Number, y: Number}} tau Modulus in the upper half-plane (`y > 0`).
     * @returns {{a: Number, b: Number, c: Number, d: Number}}
     */
    static basisFromTau(tau) {
        let y = Math.max(1e-6, tau.y),
            s = 1 / Math.sqrt(y);

        return {
            a: s,
            b: tau.x * s,
            c: 0,
            d: y * s
        }
    }

    /**
     * @summary Constructs an initial basis `B_0 = R_{-phi} B_{tau_0}` whose geodesic flow `tau(g_t B_0)` launches from
     * `tau_0` at exact unit hyperbolic speed in Euclidean tangent direction angle `alpha` (`tau'(0) = y_0 e^{i alpha}`).
     * @param {{x: Number, y: Number}} tau   Initial modulus in `H^2`.
     * @param {Number}                 alpha Tangent direction angle in radians (`pi/2` points vertically into the cusp).
     * @returns {{a: Number, b: Number, c: Number, d: Number}}
     */
    static basisFromTauAndAngle(tau, alpha) {
        let base = this.basisFromTau(tau),
            phi  = alpha * 0.5 - Math.PI * 0.25,
            c    = Math.cos(phi),
            s    = Math.sin(phi);

        // Left-multiply by R_{-phi} = [[cos(phi), sin(phi)], [-sin(phi), cos(phi)]]
        return {
            a: c * base.a + s * base.c,
            b: c * base.b + s * base.d,
            c: -s * base.a + c * base.c,
            d: -s * base.b + c * base.d
        }
    }

    /**
     * @summary Clips a convex polygon against half-plane `x * nx + y * ny <= limit` via Sutherland–Hodgman.
     * @param {Object}                        data
     * @param {Number}                        data.limit
     * @param {Number}                        data.nx
     * @param {Number}                        data.ny
     * @param {Array<{x: Number, y: Number}>} data.poly
     * @returns {Array<{x: Number, y: Number}>}
     */
    static clipHalfPlane({limit, nx, ny, poly}) {
        let n   = poly.length,
            out = [];

        if (n === 0) {
            return out
        }

        let prev   = poly[n - 1],
            prevD  = prev.x * nx + prev.y * ny - limit,
            prevIn = prevD <= 1e-12;

        for (let i = 0; i < n; i++) {
            let curr   = poly[i],
                currD  = curr.x * nx + curr.y * ny - limit,
                currIn = currD <= 1e-12;

            if (currIn !== prevIn) {
                let denom = prevD - currD,
                    t     = Math.abs(denom) > 1e-15 ? prevD / denom : 0.5;

                out.push({
                    x: prev.x + t * (curr.x - prev.x),
                    y: prev.y + t * (curr.y - prev.y)
                })
            }

            if (currIn) {
                out.push(curr)
            }

            prev   = curr;
            prevD  = currD;
            prevIn = currIn
        }

        return out
    }

    /**
     * @summary Extracts Series (1985) continued-fraction partial-quotient run-lengths from a cutting symbol array.
     * Counts consecutive `'R'` or `'L'` crossings between consecutive `'S'` inversions.
     * @param {String[]} symbols Array of `'R'`, `'L'`, `'S'` tokens.
     * @returns {Number[]}
     */
    static cuttingRunLengths(symbols) {
        let runs    = [],
            run     = 0,
            lastDir = null;

        for (let i = 0; i < symbols.length; i++) {
            let sym = symbols[i];

            if (sym === 'S') {
                if (run > 0) {
                    runs.push(run);
                    run     = 0;
                    lastDir = null
                }
            } else if (sym === 'R' || sym === 'L') {
                if (lastDir && lastDir !== sym && run > 0) {
                    runs.push(run);
                    run = 0
                }

                lastDir = sym;
                run++
            }
        }

        if (run > 0) {
            runs.push(run)
        }

        return runs
    }

    /**
     * @summary Computes the determinant `ad - bc` of a 2x2 basis matrix.
     * @param {{a: Number, b: Number, c: Number, d: Number}} basis
     * @returns {Number}
     */
    static det(basis) {
        return basis.a * basis.d - basis.b * basis.c
    }

    /**
     * @summary Computes the exact Dirichlet–Voronoi cell `D(Lambda)` of a unit-area lattice from its reduced basis.
     * Uses the six Voronoi-relevant reduced vectors `+-u_1, +-u_2, +-u_3` via Sutherland–Hodgman half-plane clipping.
     * Always centrally symmetric with exact Euclidean area `1` and inscribed systole disk radius `ell_1 / 2`.
     * @param {{a: Number, b: Number, c: Number, d: Number}} basis Any basis of the lattice (reduced internally).
     * @returns {{area: Number, radius: Number, vertices: Array<{x: Number, y: Number}>}}
     */
    static dirichletVoronoiCell(basis) {
        let me        = this,
            {reduced} = me.gaussLagrangeReduce(basis),
            u1x       = reduced.a,
            u1y       = reduced.c,
            u2x       = reduced.b,
            u2y       = reduced.d,
            dot       = u1x * u2x + u1y * u2y,
            u3x       = dot >= 0 ? u2x - u1x : u2x + u1x,
            u3y       = dot >= 0 ? u2y - u1y : u2y + u1y,
            bound     = Math.max(Math.hypot(u1x, u1y), Math.hypot(u2x, u2y), Math.hypot(u3x, u3y)) * 2 + 2,
            poly      = [
                {x: -bound, y: -bound},
                {x:  bound, y: -bound},
                {x:  bound, y:  bound},
                {x: -bound, y:  bound}
            ],
            vecs      = [
                {x:  u1x, y:  u1y},
                {x: -u1x, y: -u1y},
                {x:  u2x, y:  u2y},
                {x: -u2x, y: -u2y},
                {x:  u3x, y:  u3y},
                {x: -u3x, y: -u3y}
            ];

        for (let i = 0; i < vecs.length; i++) {
            let v     = vecs[i],
                limit = 0.5 * (v.x * v.x + v.y * v.y);

            poly = me.clipHalfPlane({limit, nx: v.x, ny: v.y, poly})
        }

        // Deduplicate near-coincident vertices produced at exact rectangular degeneracy (tau = iy)
        let vertices = [];

        for (let i = 0; i < poly.length; i++) {
            let pt   = poly[i],
                prev = vertices[vertices.length - 1];

            if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > 1e-9) {
                vertices.push(pt)
            }
        }

        if (vertices.length > 1) {
            let first = vertices[0],
                last  = vertices[vertices.length - 1];

            if (Math.hypot(first.x - last.x, first.y - last.y) <= 1e-9) {
                vertices.pop()
            }
        }

        return {
            area  : me.polygonArea(vertices),
            radius: 0.5 * Math.hypot(u1x, u1y),
            vertices
        }
    }

    /**
     * @summary Generates Ford circles `C(p/q)` for reduced rationals `p/q` with `1 <= q <= maxQ` in `[xMin, xMax]`.
     * Each Ford circle has Euclidean center `(p/q, 1 / (2 q^2))` and radius `1 / (2 q^2)`, tangent to `R` at `p/q`.
     * Adjacent Farey fractions `|p1 q2 - p2 q1| = 1` are externally tangent.
     * @param {Object} [data={}]
     * @param {Number} [data.maxQ=12]
     * @param {Number} [data.xMax=2.5]
     * @param {Number} [data.xMin=-2.5]
     * @returns {Array<{cx: Number, cy: Number, p: Number, q: Number, r: Number}>}
     */
    static fordCircles({maxQ=12, xMax=2.5, xMin=-2.5}={}) {
        let circles = [];

        for (let q = 1; q <= maxQ; q++) {
            let r    = 0.5 / (q * q),
                pMin = Math.floor(xMin * q),
                pMax = Math.ceil(xMax * q);

            for (let p = pMin; p <= pMax; p++) {
                if (this.gcd(Math.abs(p), q) === 1) {
                    let cx = p / q;

                    if (cx + r >= xMin && cx - r <= xMax) {
                        circles.push({cx, cy: r, p, q, r})
                    }
                }
            }
        }

        return circles
    }

    /**
     * @summary Performs exact Gauss–Lagrange lattice reduction on an oriented unimodular basis `B in SL(2, R)`.
     * Projects `tau(B)` uniquely into the strict fundamental domain `F_strict = {z in H^2 : -1/2 < Re(z) <= 1/2, |z| >= 1, |z|=1 => Re(z) >= 0}`.
     * @param {{a: Number, b: Number, c: Number, d: Number}} basis
     * @returns {{gamma: Object, reduced: Object, symbols: String[], tau: Object}}
     */
    static gaussLagrangeReduce(basis) {
        let me      = this,
            eps     = me.EPS,
            u       = me.normalizeBasis(basis),
            gamma   = {p: 1, q: 0, r: 0, s: 1},
            symbols = [];

        for (let iter = 0; iter < 64; iter++) {
            let n1  = u.a * u.a + u.c * u.c,
                dot = u.a * u.b + u.c * u.d,
                x   = dot / n1,
                k   = Math.ceil(x - 0.5 - eps);

            if (k !== 0) {
                u = me.applyT(u, -k);
                // Left-multiply gamma by T^{-k} = [[1, -k], [0, 1]]
                gamma = {
                    p: gamma.p - k * gamma.r,
                    q: gamma.q - k * gamma.s,
                    r: gamma.r,
                    s: gamma.s
                };

                let sym   = k > 0 ? 'R' : 'L',
                    count = Math.min(Math.abs(k), 64);

                for (let j = 0; j < count; j++) {
                    symbols.push(sym)
                }
            }

            let n1Now  = u.a * u.a + u.c * u.c,
                n2Now  = u.b * u.b + u.d * u.d,
                dotNow = u.a * u.b + u.c * u.d;

            if (n2Now < n1Now - eps || (Math.abs(n2Now - n1Now) <= eps && dotNow < -eps)) {
                u = me.applyS(u);
                // Left-multiply gamma by S = [[0, -1], [1, 0]]
                gamma = {
                    p: -gamma.r,
                    q: -gamma.s,
                    r: gamma.p,
                    s: gamma.q
                };
                symbols.push('S')
            } else {
                break
            }
        }

        return {
            gamma,
            reduced: u,
            symbols,
            tau    : me.tauFromBasis(u)
        }
    }

    /**
     * @summary Computes the greatest common divisor of two non-negative integers.
     * @param {Number} a
     * @param {Number} b
     * @returns {Number}
     */
    static gcd(a, b) {
        let x = Math.abs(Math.trunc(a)),
            y = Math.abs(Math.trunc(b));

        while (y !== 0) {
            let t = x % y;

            x = y;
            y = t
        }

        return x
    }

    /**
     * @summary Computes the exact Euclidean semicircle (or vertical ray) representing the full hyperbolic geodesic
     * through `tau(B)` with tangent direction determined by `B` (`g_t B`, `t in (-infty, +infty)`).
     * @param {{a: Number, b: Number, c: Number, d: Number}} basis
     * @returns {{center: Number|null, radius: Number|null, uMinus: Number, uPlus: Number, vertical: Boolean, x: Number|null}}
     */
    static geodesicGeometry(basis) {
        let eps = 1e-9;

        if (Math.abs(basis.c) < eps || Math.abs(basis.a) < eps) {
            let tau = this.tauFromBasis(basis);

            return {
                center  : null,
                radius  : null,
                uMinus  : Math.abs(basis.a) < eps ? Infinity : basis.b / basis.a,
                uPlus   : Math.abs(basis.c) < eps ? Infinity : basis.d / basis.c,
                vertical: true,
                x       : tau.x
            }
        }

        let uPlus  = basis.d / basis.c,
            uMinus = basis.b / basis.a,
            center = 0.5 * (uPlus + uMinus),
            radius = 0.5 * Math.abs(uPlus - uMinus);

        return {
            center,
            radius,
            uMinus,
            uPlus,
            vertical: !Number.isFinite(radius) || radius > 1e6,
            x       : null
        }
    }

    /**
     * @summary Looks up a curated preset by id, falling back to `presets[0]` (`'golden'`).
     * @param {String} id
     * @returns {Object}
     */
    static getPreset(id) {
        return this.presets.find(p => p.id === id) || this.presets[0]
    }

    /**
     * @summary Computes the exact Poincaré upper half-plane hyperbolic distance between `z1` and `z2`.
     * @param {{x: Number, y: Number}} z1
     * @param {{x: Number, y: Number}} z2
     * @returns {Number}
     */
    static hyperbolicDistance(z1, z2) {
        let dx  = z1.x - z2.x,
            dy  = z1.y - z2.y,
            arg = 1 + (dx * dx + dy * dy) / (2 * z1.y * z2.y);

        return Math.acosh(Math.max(1, arg))
    }

    /**
     * @summary Computes the exact hyperbolic geodesic arc (semicircle center & radius on `R`, or vertical segment)
     * joining two points `z1, z2 in H^2`.
     * @param {{x: Number, y: Number}} z1
     * @param {{x: Number, y: Number}} z2
     * @returns {{a1: Number, a2: Number, ccw: Boolean, cx: Number, r: Number, vertical: Boolean}}
     */
    static hyperbolicSegmentArc(z1, z2) {
        if (Math.abs(z1.x - z2.x) < 1e-8) {
            return {a1: 0, a2: 0, ccw: false, cx: z1.x, r: 0, vertical: true}
        }

        let cx = ((z1.x * z1.x + z1.y * z1.y) - (z2.x * z2.x + z2.y * z2.y)) / (2 * (z1.x - z2.x)),
            r  = Math.hypot(z1.x - cx, z1.y),
            a1 = Math.atan2(z1.y, z1.x - cx),
            a2 = Math.atan2(z2.y, z2.x - cx);

        // In H^2 (y > 0), angles lie strictly in (0, pi); travel along the upper semicircle without crossing R.
        return {
            a1,
            a2,
            ccw     : a2 < a1,
            cx,
            r,
            vertical: false
        }
    }

    /**
     * @summary Generates visible `SL(2, Z)` tessellation copies `gamma(F)` around the fundamental domain via bounded BFS.
     * Each tile stores the three ideal/finite boundary vertices `zLeft = gamma(-1/2 + i sqrt(3)/2)`,
     * `zRight = gamma(1/2 + i sqrt(3)/2)`, and `zTop = gamma(infinity)` (`null` for vertical strips).
     * @param {Object} [data={}]
     * @param {Number} [data.maxDepth=7]
     * @param {Number} [data.minSpan=0.025]
     * @param {Number} [data.xMax=2.5]
     * @param {Number} [data.xMin=-2.5]
     * @returns {Array<{depth: Number, isFundamental: Boolean, zLeft: Object, zRight: Object, zTop: Object|null}>}
     */
    static modularTessellation({maxDepth=7, minSpan=0.025, xMax=2.5, xMin=-2.5}={}) {
        let sqrt3Over2 = Math.sqrt(3) * 0.5,
            rhoL       = {x: -0.5, y: sqrt3Over2},
            rhoR       = {x:  0.5, y: sqrt3Over2},
            seen       = new Set(),
            tiles      = [],
            queue      = [{depth: 0, p: 1, q: 0, r: 0, s: 1}],
            keyOf      = m => {
                // Canonical PSL(2, Z) sign: first nonzero of (p, r, q, s) positive
                let sign = (m.p !== 0 ? m.p : (m.r !== 0 ? m.r : (m.q !== 0 ? m.q : m.s))) < 0 ? -1 : 1;

                return `${m.p * sign},${m.q * sign},${m.r * sign},${m.s * sign}`
            },
            gens       = [
                {p: 1, q:  1, r: 0, s: 1}, // T
                {p: 1, q: -1, r: 0, s: 1}, // T^{-1}
                {p: 0, q: -1, r: 1, s: 0}  // S
            ];

        seen.add(keyOf(queue[0]));

        while (queue.length > 0 && tiles.length < 420) {
            let cur    = queue.shift(),
                zLeft  = this.mobiusApply(cur, rhoL),
                zRight = this.mobiusApply(cur, rhoR),
                zTop   = cur.r === 0 ? null : {x: cur.p / cur.r, y: 0},
                minX   = Math.min(zLeft.x, zRight.x, zTop ? zTop.x : zLeft.x),
                maxX   = Math.max(zLeft.x, zRight.x, zTop ? zTop.x : zRight.x),
                span   = Math.max(Math.hypot(zRight.x - zLeft.x, zRight.y - zLeft.y), maxX - minX);

            if (maxX < xMin - 1.2 || minX > xMax + 1.2) {
                continue
            }

            if (zTop && span < minSpan) {
                continue
            }

            tiles.push({
                depth        : cur.depth,
                isFundamental: cur.depth === 0,
                zLeft,
                zRight,
                zTop
            });

            if (cur.depth >= maxDepth) {
                continue
            }

            for (let i = 0; i < gens.length; i++) {
                let g    = gens[i],
                    next = {
                        depth: cur.depth + 1,
                        p    : cur.p * g.p + cur.q * g.r,
                        q    : cur.p * g.q + cur.q * g.s,
                        r    : cur.r * g.p + cur.s * g.r,
                        s    : cur.r * g.q + cur.s * g.s
                    },
                    k    = keyOf(next);

                if (!seen.has(k)) {
                    seen.add(k);
                    queue.push(next)
                }
            }
        }

        return tiles
    }

    /**
     * @summary Applies a real `SL(2, R)` Möbius transformation `(p z + q) / (r z + s)` to `z in H^2`.
     * @param {{p: Number, q: Number, r: Number, s: Number}} m
     * @param {{x: Number, y: Number}}                       z
     * @returns {{x: Number, y: Number}}
     */
    static mobiusApply(m, z) {
        let numRe = m.p * z.x + m.q,
            numIm = m.p * z.y,
            denRe = m.r * z.x + m.s,
            denIm = m.r * z.y,
            denom = denRe * denRe + denIm * denIm;

        return {
            x: (numRe * denRe + numIm * denIm) / denom,
            y: (numIm * denRe - numRe * denIm) / denom
        }
    }

    /**
     * @summary Re-normalizes an oriented basis matrix `B` to exact unit determinant `det(B) = +1`.
     * @param {{a: Number, b: Number, c: Number, d: Number}} basis
     * @returns {{a: Number, b: Number, c: Number, d: Number}}
     */
    static normalizeBasis(basis) {
        let a   = basis.a,
            b   = basis.b,
            c   = basis.c,
            d   = basis.d,
            det = a * d - b * c;

        if (det < 0) {
            b   = -b;
            d   = -d;
            det = -det
        }

        let inv = 1 / Math.sqrt(Math.max(1e-18, det));

        return {
            a: a * inv,
            b: b * inv,
            c: c * inv,
            d: d * inv
        }
    }

    /**
     * @summary Computes exact initial basis, hyperbolic period `L`, endpoints `u_+`/`u_-`, and reduced start `(tau_0, alpha_0)`
     * for the closed periodic geodesic on `H^2 / SL(2, Z)` associated with any hyperbolic matrix `A = [[p,q],[r,s]] in SL(2, Z)`
     * (`|p + s| > 2`).
     * @param {Object} data
     * @param {Number} data.p
     * @param {Number} data.q
     * @param {Number} data.r
     * @param {Number} data.s
     * @returns {{alpha: Number, basis: Object, period: Number, tau: Object, uMinus: Number, uPlus: Number}}
     */
    static periodicFromMatrix({p, q, r, s}) {
        let me     = this,
            tr     = Math.abs(p + s),
            period = 2 * Math.acosh(tr * 0.5),
            disc   = Math.sqrt((p - s) * (p - s) + 4 * q * r),
            sign   = (p + s) >= 0 ? 1 : -1,
            uPlus  = ((p - s) + sign * disc) / (2 * r),
            uMinus = ((p - s) - sign * disc) / (2 * r),
            cx     = 0.5 * (uPlus + uMinus),
            rad    = 0.5 * Math.abs(uPlus - uMinus),
            // Offset slightly along the geodesic from the apex so start lies strictly in the interior of F_strict
            tauApex = {x: cx, y: rad},
            alpha0  = uPlus > uMinus ? 0 : Math.PI,
            rawB    = me.applyGeodesicFlow(me.basisFromTauAndAngle(tauApex, alpha0), 0.13),
            red     = me.gaussLagrangeReduce(rawB);

        return {
            alpha: me.tangentFromBasis(red.reduced),
            basis: red.reduced,
            period,
            tau  : red.tau,
            uMinus,
            uPlus
        }
    }

    /**
     * @summary Computes the unsigned area of a simple polygon via the shoelace formula.
     * @param {Array<{x: Number, y: Number}>} vertices
     * @returns {Number}
     */
    static polygonArea(vertices) {
        let sum = 0,
            n   = vertices.length;

        for (let i = 0; i < n; i++) {
            let a = vertices[i],
                b = vertices[(i + 1) % n];

            sum += a.x * b.y - b.x * a.y
        }

        return Math.abs(sum) * 0.5
    }

    /**
     * @summary Computes the shortest `limit` primitive closed geodesic saddle connections of a unit-area flat torus.
     * Guaranteed invariant as a length multiset under every `gamma in SL(2, Z)`.
     * @param {{a: Number, b: Number, c: Number, d: Number}} basis
     * @param {Object}                                       [options={}]
     * @param {Number}                                       [options.limit=6]
     * @param {Number}                                       [options.searchBound=4]
     * @returns {Array<{isSystole: Boolean, length: Number, p: Number, q: Number, x: Number, y: Number}>}
     */
    static shortestSaddleConnections(basis, {limit=6, searchBound=4}={}) {
        let me        = this,
            {reduced} = me.gaussLagrangeReduce(basis),
            items     = [];

        for (let q = 0; q <= searchBound; q++) {
            let pStart = q === 0 ? 1 : -searchBound,
                pEnd   = q === 0 ? 1 :  searchBound;

            for (let p = pStart; p <= pEnd; p++) {
                if (me.gcd(Math.abs(p), q) === 1) {
                    let vx  = p * reduced.a + q * reduced.b,
                        vy  = p * reduced.c + q * reduced.d,
                        len = Math.hypot(vx, vy);

                    items.push({isSystole: false, length: len, p, q, x: vx, y: vy})
                }
            }
        }

        items.sort((a, b) => a.length - b.length || Math.abs(a.q) - Math.abs(b.q) || a.p - b.p);

        let top = items.slice(0, limit),
            min = top.length > 0 ? top[0].length : 0;

        for (let i = 0; i < top.length; i++) {
            top[i].isSystole = Math.abs(top[i].length - min) <= 1e-9
        }

        return top
    }

    /**
     * @summary Advances a geodesic basis `B` by hyperbolic step `dt`, folds into `F_strict` via Gauss–Lagrange reduction,
     * and returns the updated reduced basis, modulus, tangent angle, and emitted cutting symbols.
     * @param {{a: Number, b: Number, c: Number, d: Number}} basis
     * @param {Number}                                       dt
     * @returns {{alpha: Number, basis: Object, gamma: Object, symbols: String[], tau: Object}}
     */
    static stepAndFold(basis, dt) {
        let me     = this,
            flowed = me.normalizeBasis(me.applyGeodesicFlow(basis, dt)),
            red    = me.gaussLagrangeReduce(flowed);

        return {
            alpha  : me.tangentFromBasis(red.reduced),
            basis  : red.reduced,
            gamma  : red.gamma,
            symbols: red.symbols,
            tau    : red.tau
        }
    }

    /**
     * @summary Computes the exact `SL(2, Z)`-invariant systole `ell_1(tau) = 1 / sqrt(Im(tau_red))` and its multiplicity.
     * @param {{a: Number, b: Number, c: Number, d: Number}} basis
     * @returns {{length: Number, multiplicity: Number, tauRed: Object}}
     */
    static systole(basis) {
        let me             = this,
            {reduced, tau} = me.gaussLagrangeReduce(basis),
            len            = 1 / Math.sqrt(tau.y),
            saddles        = me.shortestSaddleConnections(reduced, {limit: 6, searchBound: 3}),
            multiplicity   = saddles.filter(s => s.isSystole).length;

        return {
            length: len,
            multiplicity,
            tauRed: tau
        }
    }

    /**
     * @summary Extracts the exact Euclidean tangent direction angle `alpha in (-pi, pi]` of `tau(g_t B)` at `t = 0`.
     * Derived from `tau'(0) = (2ac + i(a^2 - c^2)) / (a^2 + c^2)^2`, strictly invariant under right scaling by `B_tau`.
     * @param {{a: Number, b: Number, c: Number, d: Number}} basis
     * @returns {Number}
     */
    static tangentFromBasis(basis) {
        return Math.atan2(basis.a * basis.a - basis.c * basis.c, 2 * basis.a * basis.c)
    }

    /**
     * @summary Projects an oriented unimodular lattice basis `B = [v_1 | v_2]` onto its modulus `tau(B) in H^2`.
     * Strictly invariant under left `SO(2)` rotations of the flat torus.
     * @param {{a: Number, b: Number, c: Number, d: Number}} basis
     * @returns {{x: Number, y: Number}}
     */
    static tauFromBasis(basis) {
        let n1  = basis.a * basis.a + basis.c * basis.c,
            dot = basis.a * basis.b + basis.c * basis.d,
            det = Math.abs(basis.a * basis.d - basis.b * basis.c);

        return {
            x: dot / n1,
            y: det / n1
        }
    }

    /**
     * @summary Traces a folded Teichmüller geodesic trajectory in `F_strict` by sub-stepping `dt` across `[0, totalTime]`.
     * Returns segments broken cleanly at each fold (`R`/`L`/`S`) so the renderer draws true folded hyperbolic arcs without
     * spurious straight jump lines across fundamental-domain boundaries.
     * @param {Object}                                       data
     * @param {{a: Number, b: Number, c: Number, d: Number}} data.startBasis
     * @param {Number}                                       [data.stepSize=0.04]
     * @param {Number}                                       data.totalTime
     * @returns {{cuspExcursions: Number, endBasis: Object, maxHeight: Number, runLengths: Number[], segments: Array<Array<{x: Number, y: Number}>>, symbols: String[]}}
     */
    static traceFoldedGeodesic({startBasis, stepSize=0.04, totalTime}) {
        let me             = this,
            cur            = me.gaussLagrangeReduce(startBasis).reduced,
            tau            = me.tauFromBasis(cur),
            segments       = [[tau]],
            symbols        = [],
            maxHeight      = tau.y,
            inCusp         = tau.y > me.CUSP_HEIGHT,
            cuspExcursions = inCusp ? 1 : 0,
            steps          = Math.max(1, Math.ceil(Math.abs(totalTime) / stepSize)),
            dt             = totalTime / steps;

        for (let i = 0; i < steps; i++) {
            let flowed = me.normalizeBasis(me.applyGeodesicFlow(cur, dt)),
                rawTau = me.tauFromBasis(flowed),
                red    = me.gaussLagrangeReduce(flowed);

            if (red.symbols.length > 0) {
                // Close outgoing segment cleanly at rawTau before jumping to the folded image
                segments[segments.length - 1].push(rawTau);
                segments.push([red.tau]);

                for (let j = 0; j < red.symbols.length; j++) {
                    symbols.push(red.symbols[j])
                }
            } else {
                segments[segments.length - 1].push(red.tau)
            }

            cur = red.reduced;
            tau = red.tau;

            if (tau.y > maxHeight) {
                maxHeight = tau.y
            }

            let nowCusp = tau.y > me.CUSP_HEIGHT;

            if (nowCusp && !inCusp) {
                cuspExcursions++
            }

            inCusp = nowCusp
        }

        return {
            cuspExcursions,
            endBasis  : cur,
            maxHeight,
            runLengths: me.cuttingRunLengths(symbols),
            segments,
            symbols
        }
    }
}

export default Neo.setupClass(ModularSurface);
