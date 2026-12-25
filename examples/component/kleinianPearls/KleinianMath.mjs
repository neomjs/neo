import Mobius from './Mobius.mjs';

const GEN_NAMES = ['a', 'b', 'A', 'B'];

/**
 * @summary Pure `SL(2, C)` Kleinian group engine implementing Grandma's parabolic-commutator trace recipe,
 * the Maskit slice under unit-disk Cayley framing, exact dual-number Newton Farey boundary `dM`,
 * 4-circle Schottky generators, cyclic-order DFS limit sets, and Hermitian nested-pearl BFS with hit-testing.
 *
 * Extends {@link Neo.examples.component.kleinianPearls.Mobius} so all complex, matrix, isometric-circle,
 * and Hermitian circle/line primitives remain directly accessible on `KleinianMath`.
 *
 * @class Neo.examples.component.kleinianPearls.KleinianMath
 * @extends Neo.examples.component.kleinianPearls.Mobius
 */
class KleinianMath extends Mobius {
    /**
     * Parameter bounds for Grandma (`u, v`) and Maskit (`Re mu, Im mu`) interactive slices.
     * @member {Object} bounds
     * @static
     */
    static bounds = {
        grandma: {imMax: 0.90, imMin: 0.00, reMax: 3.30, reMin: 1.82},
        maskit : {imMax: 2.60, imMin: 1.50, reMax: 2.20, reMin: -0.20}
    }
    /**
     * Memoized exact Farey Maskit boundary curves keyed by `maxQ`.
     * @member {Map} boundaryCache
     * @protected
     * @static
     */
    static boundaryCache = new Map()
    /**
     * Cached `SL(2, C)` Cayley unit-disk framing matrix `T`.
     * @member {Object|null} cayleyCache=null
     * @protected
     * @static
     */
    static cayleyCache = null
    /**
     * Six curated Kleinian limit-set presets spanning quasi-Fuchsian bending, pure Fuchsian circles,
     * loxodromic double spirals, integral Apollonian gaskets, Maskit cusps, and torus pinching.
     * @member {Object[]} presets
     * @static
     */
    static presets = [{
        halfSpan: 1.30, id: 'quasiFuchsian',    label: 'Quasi-Fuchsian', mode: 'grandma', paramIm: 0.45,    paramRe: 2.35, playing: false,
        summary : 'Grandma slice tₐ = 2.35 + 0.45i (conjugate pair) · bent fractal Jordan quasicircle'
    }, {
        halfSpan: 1.25, id: 'fuchsianCircle',   label: 'Fuchsian',       mode: 'grandma', paramIm: 0.00,    paramRe: 3.00, playing: false,
        summary : 'Symmetric Markov triple (3, 3, 3) · pure Fuchsian group with exact unit-circle limit set |z| = 1'
    }, {
        halfSpan: 1.85, id: 'doubleSpiral',     label: 'Double Spiral',  mode: 'grandma', paramIm: 0.14,    paramRe: 1.90, playing: false,
        summary : 'Deep quasi-Fuchsian cusp tₐ = 1.90 + 0.14i · tight double-spiral whorls approaching pinching'
    }, {
        halfSpan: 1.18, id: 'apollonianGasket', label: 'Apollonian',     mode: 'maskit',  paramIm: 2.00,    paramRe: 0.00, playing: false,
        summary : 'Maskit 0/1 cusp μ = 2i under Cayley framing · integral Soddy–Descartes (−1, 2, 2, 3, 3, 6, …) gasket'
    }, {
        halfSpan: 1.18, id: 'maskitCusp',       label: 'Maskit 1/2',     mode: 'maskit',  paramIm: 1.73205, paramRe: 1.00, playing: false,
        summary : 'Maskit 1/2 cusp μ = 1 + i√3 · pinched period-2 tangent-circle archipelago along ∂M'
    }, {
        halfSpan: 1.30, id: 'torusPinch',       label: 'Torus Pinch',    mode: 'grandma', paramIm: 0.05,    paramRe: 2.02, playing: false,
        summary : 'Near-parabolic pinch tₐ = 2.02 + 0.05i · kissing necklace beads heralding punctured-torus degeneration'
    }]

    static config = {
        /**
         * @member {String} className='Neo.examples.component.kleinianPearls.KleinianMath'
         * @protected
         */
        className: 'Neo.examples.component.kleinianPearls.KleinianMath'
    }

    /**
     * @summary Builds the active 4-generator tuple `[a, b, A, B]` plus metadata for `(mode, re, im)`.
     * @param {Object} data      Slice query payload.
     * @param {Number} data.im   Imaginary parameter (`v` or `Im mu`).
     * @param {String} data.mode Slice mode (`'grandma'` or `'maskit'`).
     * @param {Number} data.re   Real parameter (`u` or `Re mu`).
     * @returns {Object|null}
     */
    static buildSliceGroup({im, mode, re}) {
        return mode === 'maskit' ? this.maskitGenerators({im, re}) : this.grandmaSliceGenerators({u: re, v: im})
    }

    /**
     * @summary Returns the `SL(2, C)` Cayley unit-disk framing matrix `T = (1 / (2 sqrt(i))) [[1, -1 - 2i], [1, -1 + 2i]]`.
     * @returns {Object}
     */
    static cayleyMatrix() {
        let me = this;

        if (!me.cayleyCache) {
            let s = me.scale(me.sqrt({im: 1, re: 0}), 2);

            me.cayleyCache = {
                a: me.div({im: 0,  re: 1},  s),
                b: me.div({im: -2, re: -1}, s),
                c: me.div({im: 0,  re: 1},  s),
                d: me.div({im: 2,  re: -1}, s)
            }
        }

        return me.cayleyCache
    }

    /**
     * @summary Clamps a `(re, im)` coordinate into the safe interactive domain of the requested slice mode.
     * @param {Object} data      Parameter payload.
     * @param {Number} data.im   Imaginary coordinate.
     * @param {String} data.mode Slice mode (`'grandma'` or `'maskit'`).
     * @param {Number} data.re   Real coordinate.
     * @returns {{im: Number, re: Number}}
     */
    static clampParam({im, mode, re}) {
        let b  = this.bounds[mode] || this.bounds.grandma,
            nr = Number.isFinite(re) ? Math.max(b.reMin, Math.min(b.reMax, re)) : b.reMin,
            ni = Number.isFinite(im) ? Math.max(b.imMin, Math.min(b.imMax, im)) : b.imMin;

        return {im: ni, re: nr}
    }

    /**
     * @summary Computes the closed fractal limit set `Lambda(Gamma)` via cyclic-order parabolic-commutator DFS.
     * @param {Object}   data            DFS parameters.
     * @param {Number}   [data.epsWorld] World-space subdivision threshold.
     * @param {Object[]} data.gens       Generator tuple `[a, b, A, B]` in `SL(2, C)`.
     * @param {Number}   [data.maxDepth] Maximum word recursion depth.
     * @param {Number}   [data.maxPts]   Maximum polyline point budget.
     * @returns {{commutators: Array<Object>, points: Array<{im: Number, re: Number}>}}
     */
    static computeLimitSet({epsWorld=0.004, gens, maxDepth=44, maxPts=12000}) {
        let me           = this,
            [a, b, A, B] = gens,
            P            = [
                me.fixedPoints(me.matMul(me.matMul(a, b), me.matMul(A, B)))[0],
                me.fixedPoints(me.matMul(me.matMul(b, A), me.matMul(B, a)))[0],
                me.fixedPoints(me.matMul(me.matMul(A, B), me.matMul(a, b)))[0],
                me.fixedPoints(me.matMul(me.matMul(B, a), me.matMul(b, A)))[0]
            ],
            eps          = Math.max(1e-6, epsWorld),
            pts          = [],
            valid        = z => Boolean(z && Number.isFinite(z.re) && Number.isFinite(z.im) && Math.hypot(z.re, z.im) < 1e4),
            push         = z => {
                if (!valid(z)) return;
                let prev = pts[pts.length - 1];
                (!prev || Math.hypot(z.re - prev.re, z.im - prev.im) > 1e-12) && pts.push(z)
            },
            dfs          = (W, g, depth, budget) => {
                let zL = me.mobius(W, P[(g + 2) & 3]),
                    z1 = me.mobius(W, P[(g + 3) & 3]),
                    z2 = me.mobius(W, P[g]),
                    zR = me.mobius(W, P[(g + 1) & 3]);

                if (!valid(zL) || !valid(z1) || !valid(z2) || !valid(zR)) {
                    push(z1); push(z2); push(zR);
                    return
                }

                let d1   = Math.hypot(z1.re - zL.re, z1.im - zL.im),
                    d2   = Math.hypot(z2.re - z1.re, z2.im - z1.im),
                    d3   = Math.hypot(zR.re - z2.re, zR.im - z2.im),
                    dMax = Math.max(d1, d2, d3);

                if (dMax < eps || depth >= maxDepth || budget < 9) {
                    d1 > eps * 0.35 && push(z1);
                    d2 > eps * 0.35 && push(z2);
                    push(zR);
                    return
                }

                let w1   = d1 >= eps ? d1 : 0,
                    w2   = d2 >= eps ? d2 : 0,
                    w3   = d3 >= eps ? d3 : 0,
                    wSum = w1 + w2 + w3 || (d1 + d2 + d3) || 1,
                    rem  = budget - 9,
                    b1   = 3 + Math.floor(rem * (w1 / wSum)),
                    b2   = 3 + Math.floor(rem * (w2 / wSum)),
                    b3   = Math.max(3, budget - b1 - b2),
                    g1   = (g + 3) & 3,
                    g3   = (g + 1) & 3;

                dfs(me.matMul(W, gens[g1]), g1, depth + 1, b1);
                dfs(me.matMul(W, gens[g]),  g,  depth + 1, b2);
                dfs(me.matMul(W, gens[g3]), g3, depth + 1, b3)
            };

        valid(P[3]) && pts.push(P[3]);

        let perBranch = Math.max(9, Math.floor(maxPts / 4));

        for (let g = 0; g < 4; g++) {
            dfs(gens[g], g, 1, perBranch)
        }

        return {commutators: P, points: pts}
    }

    /**
     * @summary Computes and caches the exact Farey Maskit boundary `dM` over `p/q in [0, 1]` up to denominator `maxQ`.
     * @param {Object} [data={}]      Options payload.
     * @param {Number} [data.maxQ=15] Maximum Farey denominator.
     * @returns {Array<{mu: {im: Number, re: Number}, p: Number, q: Number}>}
     */
    static computeMaskitBoundary({maxQ=15}={}) {
        let me = this;

        if (me.boundaryCache.has(maxQ)) return me.boundaryCache.get(maxQ);

        let fractions = [{p: 0, q: 1}],
            walk      = (lp, lq, rp, rq) => {
                let mp = lp + rp, mq = lq + rq;
                if (mq > maxQ) return;
                walk(lp, lq, mp, mq);
                fractions.push({p: mp, q: mq});
                walk(mp, mq, rp, rq)
            };

        walk(0, 1, 1, 1);
        fractions.push({p: 1, q: 1});

        let seed   = {im: 2, re: 0},
            result = [];

        for (let i = 0; i < fractions.length; i++) {
            let {p, q} = fractions[i],
                mu     = p === 0 && q === 1 ? {im: 2, re: 0} : p === 1 && q === 1 ? {im: 2, re: 2} : {im: seed.im, re: seed.re};

            if (p > 0 && p < q) {
                for (let iter = 0; iter < 20; iter++) {
                    let {der, val} = me.evalFareyTrace({mu, p, q}),
                        err        = me.sub(val, {im: 0, re: 2});

                    if (me.abs(err) < 1e-13 || me.abs(der) < 1e-15) break;
                    mu = me.sub(mu, me.div(err, der))
                }
            }

            seed = mu;
            result.push({mu, p, q})
        }

        me.boundaryCache.set(maxQ, result);
        return result
    }

    /**
     * @summary Generates nested circles ("pearls") via level-by-level Hermitian BFS for Maskit or Grandma slices.
     * Maskit uses left-action BFS from `H_0 = {|w| = 1}` (plus Apollonian seed `H_1` near `mu = 2i`);
     * Grandma uses right-action BFS from the four isometric disks `D_g = I(gens[(g+2)%4])`.
     * @param {Object}   data             BFS options.
     * @param {Object[]} data.gens        Generator tuple `[a, b, A, B]`.
     * @param {Number}   [data.maxDepth]  Maximum BFS depth.
     * @param {Number}   [data.maxPearls] Maximum number of returned pearls.
     * @param {Number}   [data.minR]      Minimum pearl radius.
     * @param {String}   [data.mode]      `'maskit'` or `'grandma'`.
     * @param {Object}   [data.mu]        Complex Maskit parameter `{re, im}` when `mode === 'maskit'`.
     * @returns {Array<Object>}
     */
    static computePearls({gens, maxDepth, maxPearls, minR, mode='grandma', mu=null}) {
        let me       = this,
            isMaskit = mode === 'maskit',
            depthLim = maxDepth  ?? (isMaskit ? 9 : 5),
            pearlLim = maxPearls ?? (isMaskit ? 260 : 240),
            rMin     = minR      ?? (isMaskit ? 0.015 : 0.025),
            rMax     = isMaskit ? 0.999 : 1.5,
            seen     = new Set(),
            pearls   = [],
            frontier = [],
            baseH    = [],
            keyOf    = g => `${Math.round(g.cx * 1e4)},${Math.round(g.cy * 1e4)},${Math.round(g.r * 1e4)}`,
            addSeen  = g => {
                let k = keyOf(g);
                if (seen.has(k)) return false;
                seen.add(k);
                return true
            },
            toPearl  = ({cx, cy, depth, det, gen, r, tr, word}) => ({cx, cy, depth, det, gen, r, tr, word});

        if (isMaskit) {
            seen.add(keyOf({cx: 0, cy: 0, r: 1}));
            frontier.push({depth: 0, gen: -1, H: me.circleToHermitian({cx: 0, cy: 0, r: 1}), W: me.IDENTITY, word: ''});

            if (mu && Math.hypot(mu.re, mu.im - 2) < 0.05) {
                let g1 = me.hermitianToGeometry(me.transformHermitian(me.cayleyMatrix(), me.circleToHermitian({cx: 1, cy: 1, r: 1})));

                if (g1.kind === 'circle' && g1.r <= rMax && g1.r >= rMin && addSeen(g1)) {
                    let seed1 = {cx: g1.cx, cy: g1.cy, depth: 0, det: {im: 0, re: 1}, gen: -1, H: me.circleToHermitian(g1), r: g1.r, tr: {im: 0, re: 2}, W: me.IDENTITY, word: 'H₁'};
                    pearls.push(toPearl(seed1));
                    frontier.push({...seed1, word: ''})
                }
            }
        } else {
            for (let g = 0; g < 4; g++) {
                let iso = me.isometricCircle(gens[(g + 2) & 3]);
                baseH.push(iso ? me.circleToHermitian(iso) : null);

                if (iso && iso.r >= rMin && iso.r <= rMax && addSeen(iso)) {
                    let entry = {cx: iso.cx, cy: iso.cy, depth: 1, det: me.matDet(gens[g]), gen: g, r: iso.r, tr: me.matTrace(gens[g]), W: gens[g], word: GEN_NAMES[g]};
                    pearls.push(toPearl(entry));
                    frontier.push(entry)
                }
            }
        }

        for (let depth = isMaskit ? 1 : 2; depth <= depthLim && frontier.length > 0 && pearls.length < pearlLim; depth++) {
            let nextLevel = [];

            for (let f = 0; f < frontier.length; f++) {
                let cur = frontier[f];

                for (let i = 0; i < 4; i++) {
                    if ((cur.gen !== -1 && i === ((cur.gen + 2) & 3)) || (!isMaskit && !baseH[i])) continue;

                    let hNext = isMaskit ? me.transformHermitian(gens[i], cur.H) : me.transformHermitian(cur.W, baseH[i]),
                        geom  = me.hermitianToGeometry(hNext);

                    if (geom.kind !== 'circle' || !Number.isFinite(geom.r) || geom.r > rMax || geom.r < rMin || !addSeen(geom)) continue;

                    let wNext = isMaskit ? me.matMul(gens[i], cur.W) : me.matMul(cur.W, gens[i]),
                        word  = isMaskit ? GEN_NAMES[i] + cur.word : cur.word + GEN_NAMES[i];

                    nextLevel.push({
                        cx: geom.cx, cy: geom.cy, depth, det: me.matDet(wNext), gen: i,
                        H : isMaskit ? me.circleToHermitian(geom) : null,
                        r : geom.r, tr: me.matTrace(wNext), W: wNext, word
                    })
                }
            }

            nextLevel.sort((p1, p2) => p2.r - p1.r);
            frontier = [];

            for (let n = 0; n < nextLevel.length && pearls.length < pearlLim; n++) {
                pearls.push(toPearl(nextLevel[n]));
                frontier.push(nextLevel[n])
            }
        }

        return pearls
    }

    /**
     * @summary Evaluates the Farey word trace `t_{p/q}(mu)` and its exact derivative `dt_{p/q}/dmu` via dual numbers.
     * @param {Object} data    Evaluation payload.
     * @param {Object} data.mu Complex Maskit parameter `{re, im}`.
     * @param {Number} data.p  Farey numerator (`0 <= p <= q`).
     * @param {Number} data.q  Farey denominator (`q >= 1`).
     * @returns {{der: {im: Number, re: Number}, val: {im: Number, re: Number}}}
     */
    static evalFareyTrace({mu, p, q}) {
        let me   = this,
            negI = {im: -1, re: 0},
            t01  = {der: negI, val: me.mul(negI, mu)},
            t10  = {der: {im: 0, re: 0}, val: {im: 0, re: 2}},
            t11  = {der: negI, val: me.add(t01.val, {im: 2, re: 0})},
            dMul = (x, y) => ({der: me.add(me.mul(x.der, y.val), me.mul(x.val, y.der)), val: me.mul(x.val, y.val)}),
            dSub = (x, y) => ({der: me.sub(x.der, y.der), val: me.sub(x.val, y.val)});

        if (p === 0 && q === 1) return t01;
        if (p === 1 && q === 0) return t10;
        if (p === 1 && q === 1) return t11;

        let lp = 0, lq = 1, rp = 1, rq = 1, tl = t01, tr = t11, tPrev = t10;

        for (let step = 0; step < 128; step++) {
            let mp = lp + rp,
                mq = lq + rq,
                tm = dSub(dMul(tl, tr), tPrev);

            if (mp === p && mq === q) return tm;

            if (p * mq < mp * q) {
                tPrev = tr; rp = mp; rq = mq; tr = tm
            } else {
                tPrev = tl; lp = mp; lq = mq; tl = tm
            }
        }

        return tl
    }

    /**
     * @summary Looks up a curated preset by id, falling back to `presets[0]` (`'quasiFuchsian'`).
     * @param {String} id Preset identifier.
     * @returns {Object}
     */
    static getPreset(id) {
        return this.presets.find(p => p.id === id) || this.presets[0]
    }

    /**
     * @summary Computes `SL(2, C)` generators `[a, b, A, B]` from Grandma's special parabolic-commutator recipe.
     * @param {Object} data           Recipe parameters.
     * @param {Number} [data.sign=-1] Quadratic branch sign (`-1` or `+1`) for `t_ab`.
     * @param {Object} data.ta        Complex trace `t_a = {re, im}`.
     * @param {Object} data.tb        Complex trace `t_b = {re, im}`.
     * @returns {Object|null}
     */
    static grandmaGenerators({sign=-1, ta, tb}) {
        let me    = this,
            tatb  = me.mul(ta, tb),
            disc  = me.sub(me.mul(tatb, tatb), me.scale(me.add(me.mul(ta, ta), me.mul(tb, tb)), 4)),
            tab   = me.scale(me.add(tatb, me.scale(me.sqrt(disc), sign)), 0.5),
            tabM2 = me.sub(tab, {im: 0, re: 2}),
            tabP2 = me.add(tab, {im: 0, re: 2});

        if (me.abs(tabM2) < 1e-9 || me.abs(tabP2) < 1e-9) return null;

        let twoI  = {im: 2, re: 0},
            z0Den = me.add(me.sub(me.mul(tb, tab), me.scale(ta, 2)), me.mul(twoI, tab));

        if (me.abs(z0Den) < 1e-10) return null;

        let z0 = me.div(me.mul(tabM2, tb), z0Den);

        if (me.abs(z0) < 1e-10) return null;

        let core  = me.sub(me.mul(ta, tab), me.scale(tb, 2)),
            fourI = {im: 4, re: 0},
            a     = {
                a: me.scale(ta, 0.5),
                b: me.div(me.add(core, fourI), me.mul(me.scale(tabP2, 2), z0)),
                c: me.div(me.mul(me.sub(core, fourI), z0), me.scale(tabM2, 2)),
                d: me.scale(ta, 0.5)
            },
            b     = {
                a: me.scale(me.sub(tb, twoI), 0.5),
                b: me.scale(tb, 0.5),
                c: me.scale(tb, 0.5),
                d: me.scale(me.add(tb, twoI), 0.5)
            },
            A     = me.matInv(a),
            B     = me.matInv(b);

        return {a, A, b, B, gens: [a, b, A, B], ta, tab, tb, z0}
    }

    /**
     * @summary Builds the symmetric conjugate Grandma slice `ta = u + iv`, `tb = u - iv`.
     * @param {Object} data           Slice coordinates.
     * @param {Number} [data.sign=-1] Quadratic branch sign.
     * @param {Number} data.u         Real part of `t_a` and `t_b`.
     * @param {Number} data.v         Imaginary part of `t_a` (`-v` for `t_b`).
     * @returns {Object|null}
     */
    static grandmaSliceGenerators({sign=-1, u, v}) {
        return this.grandmaGenerators({sign, ta: {im: v, re: u}, tb: {im: -v, re: u}})
    }

    /**
     * @summary Hit-tests `(zx, zy)` against `pearls`, returning the smallest-radius matching pearl or `null`.
     * @param {Object}   data               Hit-test payload.
     * @param {Object[]} data.pearls        Pearl list from {@link #computePearls}.
     * @param {Number}   [data.tolerance=0] Extra radius tolerance in world coordinates.
     * @param {Number}   data.zx            World x-coordinate.
     * @param {Number}   data.zy            World y-coordinate.
     * @returns {Object|null}
     */
    static hitTestPearl({pearls, tolerance=0, zx, zy}) {
        if (!pearls?.length) return null;

        let best = null;

        for (let i = 0; i < pearls.length; i++) {
            let p = pearls[i];
            if (Math.hypot(zx - p.cx, zy - p.cy) <= p.r + tolerance && (!best || p.r < best.r)) best = p
        }

        return best
    }

    /**
     * @summary Builds the Cayley-framed Maskit generators `a = T a_0 T^{-1}`, `b = T b_0 T^{-1}` inside `|w| <= 1`.
     * @param {{im: Number, re: Number}} mu Complex Maskit parameter.
     * @returns {Object}
     */
    static maskitGenerators(mu) {
        let me     = this,
            native = me.maskitNativeGenerators(mu),
            T      = me.cayleyMatrix(),
            a      = me.matConj({by: T, matrix: native.a}),
            b      = me.matConj({by: T, matrix: native.b}),
            A      = me.matInv(a),
            B      = me.matInv(b);

        return {a, A, b, B, gens: [a, b, A, B], mu, ta: me.matTrace(a), tab: me.matTrace(me.matMul(a, b)), tb: me.matTrace(b)}
    }

    /**
     * @summary Builds native upper-half-plane Maskit generators `a_0 = [[-i mu, -i], [-i, 0]]`, `b_0 = [[1, 2], [0, 1]]`.
     * @param {{im: Number, re: Number}} mu Complex Maskit parameter.
     * @returns {Object}
     */
    static maskitNativeGenerators(mu) {
        let me   = this,
            negI = {im: -1, re: 0},
            zero = {im: 0,  re: 0},
            one  = {im: 0,  re: 1},
            a    = {a: me.mul(negI, mu), b: negI, c: negI, d: zero},
            b    = {a: one, b: {im: 0, re: 2}, c: zero, d: one},
            A    = me.matInv(a),
            B    = me.matInv(b);

        return {a, A, b, B, gens: [a, b, A, B], mu}
    }

    /**
     * @summary Evaluates the smooth Play/Pause parameter orbit at phase `t` (radians) for Grandma or Maskit mode.
     * @param {Object} data      Orbit query payload.
     * @param {String} data.mode Slice mode (`'grandma'` or `'maskit'`).
     * @param {Number} data.t    Orbit angle in radians.
     * @returns {{im: Number, re: Number}}
     */
    static orbitParam({mode, t}) {
        return mode === 'maskit'
            ? {im: 2.08 + 0.22 * Math.sin(t), re: 1.00 + 0.85 * Math.cos(t)}
            : {im: 0.28 + 0.22 * Math.sin(t), re: 2.45 + 0.45 * Math.cos(t)}
    }

    /**
     * @summary Builds the classical symmetric 4-circle Schottky group (`k = 1` tangent, `0 < k < 1` disjoint).
     * @param {Object} [data={}]                Schottky parameters.
     * @param {Number} [data.k=1.0]             Radius scale factor (`1.0` yields tangent kissing circles).
     * @param {Number} [data.theta=Math.PI / 4] Angular balance between horizontal and vertical circles.
     * @returns {Object}
     */
    static schottky4Circle({k=1.0, theta=Math.PI / 4}={}) {
        let me = this,
            x0 = 1 / Math.cos(theta),
            y0 = 1 / Math.sin(theta),
            ra = k * Math.tan(theta),
            rb = k * (1 / Math.tan(theta)),
            a  = {a: {im: 0, re: x0 / ra}, b: {im: 0, re: (x0 * x0 - ra * ra) / ra}, c: {im: 0, re: 1 / ra}, d: {im: 0, re: x0 / ra}},
            b  = {a: {im: 0, re: y0 / rb}, b: {im: (y0 * y0 - rb * rb) / rb, re: 0}, c: {im: -1 / rb, re: 0}, d: {im: 0, re: y0 / rb}},
            A  = me.matInv(a),
            B  = me.matInv(b);

        return {
            a, A, b, B,
            circles: {Ca: {cx: x0, cy: 0, r: ra}, CA: {cx: -x0, cy: 0, r: ra}, Cb: {cx: 0, cy: y0, r: rb}, CB: {cx: 0, cy: -y0, r: rb}},
            gens   : [a, b, A, B],
            k, ra, rb, theta, x0, y0
        }
    }
}

export default Neo.setupClass(KleinianMath);
