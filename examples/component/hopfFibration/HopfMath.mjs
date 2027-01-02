import Quaternion from './Quaternion.mjs';

const DEG = Math.PI / 180;

/**
 * @summary Core mathematical engine for the Hopf Fibration (`π: S³ → S²`), stereographic Villarceau
 * geometry, `SO(4)` isoclinic torus eversion, pole-safe Gauss linking integral, and curated fiber presets.
 *
 * Implements the complex-pair Hopf map `π(x₁, x₂, x₃, x₄) = (2(x₁x₃+x₂x₄), 2(x₂x₃−x₁x₄), x₁²+x₂²−x₃²−x₄²)`,
 * a `2π`-periodic North chart paired with a 2-chart Cartesian atlas (`b_z ≥ 0` vs `b_z < 0`), cancellation-free
 * stereographic circle/line parameters (`c = hypot(e₁x, e₁y, e₁z)`), unified Taylor-safe `sinc`/`asinc`
 * arc-length sampling `γ(ℓ)` smooth across the projection pole `m = 1`, exact Villarceau torus radii
 * `R(θ) = sec(θ/2)`, `r(θ) = tan(θ/2)`, exact loxodrome spiral `‖C(s)‖ = e^{-as}`, and 24-cell pole-safe
 * Gauss linking quadrature guaranteeing `|lk − 1| < 10⁻¹⁰` even for North + South pole fibers.
 *
 * @class Neo.examples.component.hopfFibration.HopfMath
 * @extends Neo.examples.component.hopfFibration.Quaternion
 */
class HopfMath extends Quaternion {
    /**
     * Default front-hemisphere `S²` base points (`F₁`, `F₂`) for the interactive `Hopf Link` preset.
     * @member {Array<Object>} DEFAULT_LINK_POINTS
     * @static
     */
    static DEFAULT_LINK_POINTS = Object.freeze([
        {x: Math.sin(48 * DEG) * Math.cos(-25 * DEG), y: Math.sin(48 * DEG) * Math.sin(-25 * DEG), z: Math.cos(48 * DEG)},
        {x: Math.sin(84 * DEG) * Math.cos(85 * DEG),  y: Math.sin(84 * DEG) * Math.sin(85 * DEG),  z: Math.cos(84 * DEG)}
    ])
    /**
     * Eight unit quaternions from the 24-cell used for pole-safe `SO(4)` frame rotation in Gauss linking.
     * @member {Array<Object>} LINK_24CELL
     * @static
     */
    static LINK_24CELL = Object.freeze([
        {w: 0,   x: 1,    y: 0,    z: 0},
        {w: 0,   x: 0,    y: 1,    z: 0},
        {w: 0,   x: 0,    y: 0,    z: 1},
        {w: 0.5, x: 0.5,  y: 0.5,  z: 0.5},
        {w: 0.5, x: -0.5, y: 0.5,  z: 0.5},
        {w: 0.5, x: 0.5,  y: -0.5, z: 0.5},
        {w: 0.5, x: 0.5,  y: 0.5,  z: -0.5},
        {w: 0.5, x: -0.5, y: -0.5, z: 0.5}
    ])
    /**
     * Default loxodrome rhumb-line slope `a` yielding exact center spiral `‖C(s)‖ = e^{-a·s}`.
     * @member {Number} LOXODROME_A=0.22
     * @static
     */
    static LOXODROME_A = 0.22
    /**
     * Minimum admitted `S²` Euclidean chord between the two draggable `Hopf Link` base points.
     * @member {Number} MIN_LINK_CHORD=0.06
     * @static
     */
    static MIN_LINK_CHORD = 0.06
    /**
     * Machine-roundoff threshold on stereographic curvature `c = hypot(e₁)` below which a fiber is
     * treated as an exact stereographic pole line (`radius = Infinity`, `center = null`).
     * @member {Number} POLE_EPSILON=1e-12
     * @static
     */
    static POLE_EPSILON = 1e-12
    /**
     * Maximum colatitude angle `θ` in degrees for the latitude slider.
     * @member {Number} THETA_MAX=156
     * @static
     */
    static THETA_MAX = 156
    /**
     * Minimum colatitude angle `θ` in degrees for the latitude slider.
     * @member {Number} THETA_MIN=18
     * @static
     */
    static THETA_MIN = 18
    /**
     * Default stereographic clipping sphere radius `R_clip` in `R³`.
     * @member {Number} R_CLIP=6.5
     * @static
     */
    static R_CLIP = 6.5
    /**
     * Extended clipping radius for open pole-transit fibers so receding lines glide smoothly to their vanishing point.
     * @member {Number} R_CLIP_OPEN=42
     * @static
     */
    static R_CLIP_OPEN = 42
    /**
     * Safe clipping radius for the ghost torus wireframe so pole-transit cyclides fade without jagged corner chords.
     * @member {Number} R_CLIP_TORUS=4.2
     * @static
     */
    static R_CLIP_TORUS = 4.2
    /**
     * Six curated mathematical presets spanning Hopf tori, rosettes, meridians, rhumb spirals, and Hopf links.
     * @member {Array<Object>} presets
     * @static
     */
    static presets = Object.freeze([
        {
            cameraDist : 8.2,
            cameraPitch: 0.44,
            cameraYaw  : 0.72,
            id         : 'cliffordTori',
            label      : 'Clifford',
            psiDeg     : 0,
            showTorus  : true,
            summary    : '3 nested Hopf tori (Villarceau fibers)',
            thetaDeg   : 90
        },
        {
            cameraDist : 6.4,
            cameraPitch: 0.44,
            cameraYaw  : 0.72,
            id         : 'villarceauRibbon',
            label      : 'Villarceau',
            psiDeg     : 0,
            showTorus  : true,
            summary    : 'Single-latitude Hopf torus · Villarceau circles',
            thetaDeg   : 90
        },
        {
            cameraDist : 6.8,
            cameraPitch: 0.44,
            cameraYaw  : 0.72,
            id         : 'hopfFlower',
            label      : 'Flower',
            psiDeg     : 0,
            showTorus  : false,
            summary    : '5-petal spherical rosette lifted to S³',
            thetaDeg   : 84
        },
        {
            cameraDist : 6.8,
            cameraPitch: 0.44,
            cameraYaw  : 0.72,
            id         : 'meridians',
            label      : 'Meridians',
            psiDeg     : 0,
            showTorus  : false,
            summary    : 'Orthogonal S² meridians · North circle & South pole axis',
            thetaDeg   : 90
        },
        {
            cameraDist : 6.6,
            cameraPitch: 0.44,
            cameraYaw  : 0.72,
            id         : 'loxodrome',
            label      : 'Loxodrome',
            psiDeg     : 0,
            showTorus  : false,
            summary    : 'Spherical rhumb line · exact log-spiral ‖C(s)‖\u00a0=\u00a0e⁻ᵃˢ',
            thetaDeg   : 90
        },
        {
            cameraDist : 4.8,
            cameraPitch: 0.80,
            cameraYaw  : 2.62,
            id         : 'hopfLink',
            label      : 'Hopf Link',
            psiDeg     : 0,
            showTorus  : false,
            summary    : 'Two draggable fibers · invariant Gauss linking lk\u00a0=\u00a0+1',
            thetaDeg   : 84
        }
    ])

    static config = {
        /**
         * @member {String} className='Neo.examples.component.hopfFibration.HopfMath'
         * @protected
         */
        className: 'Neo.examples.component.hopfFibration.HopfMath'
    }

    /**
     * @summary Taylor-safe `asinc(x) = arcsin(x) / x` continuous through `x = 0` (`|x| < 1e-4`).
     * @param {Number} x Input scalar in `[-1, 1]`.
     * @returns {Number}
     */
    static asinc(x) {
        let ax = Math.abs(x);

        if (ax < 1e-4) {
            let x2 = x * x;

            return 1 + x2 * (1 / 6 + x2 * (3 / 40))
        }

        let clamped = Math.max(-1, Math.min(1, x));

        return Math.asin(clamped) / clamped
    }

    /**
     * @summary Builds the base-sphere curves, fiber descriptors, and active torus colatitude for a preset
     * plus any user-painted `S²` strokes.
     * @param {Object}        data                 Preset synthesis inputs.
     * @param {Array<Object>} [data.linkPoints]    Optional 2-element array of custom `hopfLink` base points.
     * @param {Array<Object>} [data.paintedStrokes] Optional user-painted strokes `[{points: [...]}]`.
     * @param {String}        data.presetId        Active preset identifier.
     * @param {Number}        data.thetaDeg        Active colatitude slider value in degrees.
     * @returns {{baseCurves: Array<Object>, fibers: Array<Object>, linkPair: Array<Object>|null, torusTheta: Number}}
     */
    static buildPresetFibers({linkPoints, paintedStrokes=[], presetId, thetaDeg}) {
        let me         = this,
            theta      = me.clampTheta(thetaDeg) * DEG,
            baseCurves = [],
            fibers     = [],
            linkPair   = null,
            torusTheta = theta,
            idCounter  = 0,
            addFiber   = opts => {
                let b     = me.vec3Normalize(opts.b),
                    basis = me.fiberBasis(b);

                fibers.push({
                    b,
                    basis,
                    colorT   : opts.colorT,
                    group    : opts.group ?? 0,
                    id       : idCounter++,
                    isLink   : Boolean(opts.isLink),
                    isPainted: Boolean(opts.isPainted),
                    linkIndex: opts.linkIndex ?? -1,
                    weight   : opts.weight ?? 1
                })
            };

        if (presetId === 'cliffordTori') {
            let [innerDeg, midDeg, outerDeg] = me.cliffordRingAngles(thetaDeg),
                rings                        = [
                    {count: 14, group: 0, phase: 0.06,   theta: innerDeg * DEG},
                    {count: 20, group: 1, phase: 0,      theta: midDeg * DEG},
                    {count: 16, group: 2, phase: 0.3068, theta: outerDeg * DEG}
                ];

            for (let rIdx = 0; rIdx < rings.length; rIdx++) {
                let ring  = rings[rIdx],
                    curve = [];

                for (let k = 0; k <= 64; k++) {
                    curve.push(me.sphericalToPoint({phi: (k / 64) * Math.PI * 2, theta: ring.theta}))
                }

                baseCurves.push({closed: true, colorT: rIdx / 3, group: ring.group, points: curve});

                for (let j = 0; j < ring.count; j++) {
                    let frac = j / ring.count,
                        phi  = frac * Math.PI * 2 + ring.phase;

                    addFiber({
                        b     : me.sphericalToPoint({phi, theta: ring.theta}),
                        colorT: (rIdx * 0.31 + frac * 0.28) % 1,
                        group : ring.group,
                        weight: rIdx === 1 ? 1.15 : 0.92
                    })
                }
            }
        } else if (presetId === 'villarceauRibbon') {
            let count = 36,
                curve = [];

            for (let k = 0; k <= 72; k++) {
                curve.push(me.sphericalToPoint({phi: (k / 72) * Math.PI * 2, theta}))
            }

            baseCurves.push({closed: true, colorT: 0.15, group: 0, points: curve});

            for (let j = 0; j < count; j++) {
                let frac = j / count;

                addFiber({
                    b     : me.sphericalToPoint({phi: frac * Math.PI * 2, theta}),
                    colorT: frac,
                    group : 0,
                    weight: 1.08
                })
            }
        } else if (presetId === 'hopfFlower') {
            let count = 45,
                amp   = 30 * DEG,
                curve = [];

            for (let k = 0; k <= 120; k++) {
                let phi = (k / 120) * Math.PI * 2,
                    th  = Math.max(14 * DEG, Math.min(158 * DEG, theta + amp * Math.sin(5 * phi)));

                curve.push(me.sphericalToPoint({phi, theta: th}))
            }

            baseCurves.push({closed: true, colorT: 0.5, group: 0, neutral: true, points: curve});

            for (let j = 0; j < count; j++) {
                let frac = j / count,
                    phi  = frac * Math.PI * 2,
                    th   = Math.max(14 * DEG, Math.min(158 * DEG, theta + amp * Math.sin(5 * phi)));

                addFiber({
                    b     : me.sphericalToPoint({phi, theta: th}),
                    colorT: frac,
                    group : 0,
                    weight: 1.04
                })
            }
        } else if (presetId === 'meridians') {
            let tilt      = theta - Math.PI * 0.5,
                ct        = Math.cos(tilt),
                st        = Math.sin(tilt),
                tiltPt    = pt => ({x: pt.x, y: pt.y * ct - pt.z * st, z: pt.y * st + pt.z * ct}),
                meridians = [0, Math.PI * 0.5];

            for (let mIdx = 0; mIdx < meridians.length; mIdx++) {
                let phi0  = meridians[mIdx],
                    curve = [],
                    count = 20;

                for (let k = 0; k <= 72; k++) {
                    let ang = (k / 72) * Math.PI * 2,
                        raw = {x: Math.sin(ang) * Math.cos(phi0), y: Math.sin(ang) * Math.sin(phi0), z: Math.cos(ang)};

                    curve.push(tiltPt(raw))
                }

                baseCurves.push({closed: true, colorT: mIdx * 0.48, group: mIdx, points: curve});

                for (let j = 0; j < count; j++) {
                    if (mIdx === 1 && (j === 0 || j === count / 2)) {
                        continue
                    }

                    let ang = (j / count) * Math.PI * 2,
                        raw = {x: Math.sin(ang) * Math.cos(phi0), y: Math.sin(ang) * Math.sin(phi0), z: Math.cos(ang)};

                    addFiber({
                        b     : tiltPt(raw),
                        colorT: (mIdx * 0.5 + (j / count) * 0.42) % 1,
                        group : mIdx,
                        weight: (j === 0 || j === count / 2) ? 1.35 : 0.96
                    })
                }
            }
        } else if (presetId === 'loxodrome') {
            let a     = me.LOXODROME_A,
                sMax  = Math.PI * 2.1,
                shift = (theta - Math.PI * 0.5) * 1.4,
                count = 40,
                curve = [];

            for (let k = 0; k <= 120; k++) {
                let s = -sMax + (k / 120) * (2 * sMax);

                curve.push(me.loxodromePoint({a, s: s + shift}).b)
            }

            baseCurves.push({closed: false, colorT: 0.25, group: 0, points: curve});

            for (let j = 0; j < count; j++) {
                let frac = j / (count - 1),
                    s    = -sMax + frac * (2 * sMax);

                addFiber({
                    b     : me.loxodromePoint({a, s: s + shift}).b,
                    colorT: frac * 0.88,
                    group : 0,
                    weight: 1.02
                })
            }
        } else if (presetId === 'hopfLink') {
            let b1 = linkPoints?.[0] ? me.vec3Normalize(linkPoints[0]) : me.DEFAULT_LINK_POINTS[0],
                b2 = linkPoints?.[1] ? me.vec3Normalize(linkPoints[1]) : me.DEFAULT_LINK_POINTS[1];

            addFiber({b: b1, colorT: 0.0, group: 0, isLink: true, linkIndex: 0, weight: 2.15});
            addFiber({b: b2, colorT: 0.6, group: 1, isLink: true, linkIndex: 1, weight: 2.15});
            linkPair = [fibers[0], fibers[1]]
        }

        for (let sIdx = 0; sIdx < paintedStrokes.length; sIdx++) {
            let stroke = paintedStrokes[sIdx],
                pts    = stroke?.points || [];

            if (pts.length === 0) {
                continue
            }

            if (pts.length > 1) {
                baseCurves.push({closed: false, colorT: 0.55, group: 9, isPainted: true, points: pts})
            }

            for (let pIdx = 0; pIdx < pts.length; pIdx++) {
                addFiber({
                    b        : pts[pIdx],
                    colorT   : (0.48 + (sIdx * 0.19) + (pIdx / Math.max(1, pts.length)) * 0.34) % 1,
                    group    : 9,
                    isPainted: true,
                    weight   : 1.38
                })
            }
        }

        return {baseCurves, fibers, linkPair, torusTheta}
    }

    /**
     * @summary Synthesizes the dynamic `SO(4)`-everting ghost Villarceau/Clifford torus wireframe directly on `S³`
     * and stereographically projects its rings into `R³`, clipping cleanly at `rClip`.
     * @param {Object} data            Torus wireframe parameters.
     * @param {Object} [data.qL]       Left-isoclinic `SO(4)` quaternion.
     * @param {Object} [data.qR]       Right-isoclinic `SO(4)` quaternion.
     * @param {Number} [data.rClip]    Clipping radius in `R³` (defaults to `HopfMath.R_CLIP`).
     * @param {Number} [data.theta]    Colatitude `θ` in radians (defaults to `π/2` Clifford torus).
     * @param {Number} [data.uSteps=12] Number of `u` latitude rings.
     * @param {Number} [data.vSteps=16] Number of `v` meridian rings.
     * @returns {Array<Array<{alpha: Number, x: Number, y: Number, z: Number}>>}
     */
    static buildTorusMesh({qL, qR, rClip=this.R_CLIP_TORUS, theta=Math.PI * 0.5, uSteps=12, vSteps=16}={}) {
        let me        = this,
            half      = theta * 0.5,
            cHalf     = Math.cos(half),
            sHalf     = Math.sin(half),
            fadeStart = Math.min(2.8, rClip * 0.66),
            fadeSpan  = Math.max(1e-4, rClip - fadeStart),
            polylines = [],
            projectUV = (u, v) => {
                let p  = {w: cHalf * Math.cos(u), x: cHalf * Math.sin(u), y: sHalf * Math.cos(v), z: sHalf * Math.sin(v)},
                    pr = me.applyIsoclinic({p, qL, qR});

                if (1 - pr.z < 0.08) {
                    return null
                }

                let pt = me.stereographic(pr),
                    r  = Math.hypot(pt.x, pt.y, pt.z);

                if (r > rClip) {
                    return null
                }

                let t     = r > fadeStart ? Math.min(1, (r - fadeStart) / fadeSpan) : 0,
                    alpha = 1 - t * t * (3 - 2 * t);

                return {alpha, x: pt.x, y: pt.y, z: pt.z}
            },
            pushGridLine = (count, evalFn) => {
                let current = [];

                for (let i = 0; i <= count; i++) {
                    let pt   = evalFn((i / count) * Math.PI * 2),
                        prev = current.length > 0 ? current[current.length - 1] : null,
                        jump = pt && prev ? Math.hypot(pt.x - prev.x, pt.y - prev.y, pt.z - prev.z) : 0;

                    if (pt && jump <= 1.2) {
                        current.push(pt)
                    } else {
                        current.length > 1 && polylines.push(current);
                        current = pt ? [pt] : []
                    }
                }

                current.length > 1 && polylines.push(current)
            };

        for (let i = 0; i < uSteps; i++) {
            let u0 = (i / uSteps) * Math.PI * 2;

            pushGridLine(48, v => projectUV(u0, v))
        }

        for (let j = 0; j < vSteps; j++) {
            let v0 = (j / vSteps) * Math.PI * 2;

            pushGridLine(48, u => projectUV(u, v0))
        }

        return polylines
    }

    /**
     * @summary Clamps a 4D isoclinic flow angle `ψ` into `[0, 180]` degrees.
     * @param {Number} value Angle in degrees.
     * @returns {Number}
     */
    static clampPsi(value) {
        if (!Number.isFinite(value)) {
            return 0
        }

        return Math.max(0, Math.min(180, value))
    }

    /**
     * @summary Clamps a base colatitude angle `θ` into `[THETA_MIN, THETA_MAX]` degrees.
     * @param {Number} value Angle in degrees.
     * @returns {Number}
     */
    static clampTheta(value) {
        if (!Number.isFinite(value)) {
            return 90
        }

        return Math.max(this.THETA_MIN, Math.min(this.THETA_MAX, value))
    }

    /**
     * @summary Computes three strictly ordered Clifford latitude ring colatitudes `[innerDeg, midDeg, outerDeg]`
     * across `[THETA_MIN, THETA_MAX]`, preserving the canonical `[46°, 90°, 124°]` spacing at `θ = 90°` while
     * smoothly compressing polar margins so adjacent rings never collide or invert.
     * @param {Number} thetaDeg Active colatitude slider value in degrees.
     * @returns {Number[]} Three strictly increasing colatitude angles in degrees.
     */
    static cliffordRingAngles(thetaDeg) {
        let me       = this,
            midDeg   = me.clampTheta(thetaDeg),
            minSpan  = 90 - me.THETA_MIN,
            maxSpan  = me.THETA_MAX - 90,
            innerDeg = midDeg < 90
                ? 8 + ((midDeg - me.THETA_MIN) / minSpan) * 38
                : midDeg - 44,
            outerDeg = midDeg > 90
                ? 124 + ((midDeg - 90) / maxSpan) * 42
                : midDeg + 34;

        return [innerDeg, midDeg, outerDeg]
    }

    /**
     * @summary Evaluates the unified arc-length stereographic point `γ(ℓ)` for a fiber geometry descriptor.
     * Smoothly limits to the exact straight line `−ℓ·e₂` as `c → 0, m → 1` with zero cancellation.
     * @param {Object} data      Evaluation inputs.
     * @param {Object} data.geom Geometry descriptor from {@link #fiberGeometry}.
     * @param {Number} data.l    Signed arc-length parameter `ℓ ∈ [-lMax, lMax]`.
     * @returns {{x: Number, y: Number, z: Number}}
     */
    static evalArcPoint({geom, l}) {
        let {c, e1, e2, m} = geom,
            sHalf          = this.sinc(0.5 * c * l),
            sFull          = this.sinc(c * l),
            k1             = 0.5 * l * l * sHalf * sHalf - 1 / (1 + m),
            k2             = -l * sFull;

        return {
            x: k1 * e1.x + k2 * e2.x,
            y: k1 * e1.y + k2 * e2.y,
            z: k1 * e1.z + k2 * e2.z
        }
    }

    /**
     * @summary Computes the orthonormal fiber basis `(A, B)` in `S³` for a base point `b ∈ S²` using the
     * 2-chart Cartesian atlas (`b_z ≥ 0` North chart vs `b_z < 0` South chart), with `B = i·A = (-A₂, A₁, -A₄, A₃)`.
     * @param {{x: Number, y: Number, z: Number}} b Point on `S²`.
     * @returns {{A: Object, B: Object, chart: String, phaseShift: Number}}
     */
    static fiberBasis(b) {
        let me = this,
            u  = me.vec3Normalize(b);

        if (u.z >= 0) {
            return me.fiberBasisNorth(u)
        }

        let halfMinus = Math.sqrt(0.5 * (1 - u.z)),
            invDenom  = 1 / (2 * halfMinus),
            A         = {w: u.x * invDenom, x: u.y * invDenom, y: halfMinus, z: 0},
            B         = me.mulLeftI(A);

        return {
            A,
            B,
            chart     : 'south',
            phaseShift: -Math.atan2(u.y, u.x)
        }
    }

    /**
     * @summary Computes the `2π`-periodic North-chart orthonormal fiber basis `(A, B)` for any `b ∈ S²`
     * away from the exact South pole (`b_z > -1`), free of any `φ/2` branch-cut seam.
     * @param {{x: Number, y: Number, z: Number}} b Point on `S²`.
     * @returns {{A: Object, B: Object, chart: String, phaseShift: Number}}
     */
    static fiberBasisNorth(b) {
        let u        = this.vec3Normalize(b),
            halfPlus = Math.sqrt(0.5 * Math.max(1e-16, 1 + u.z)),
            invDenom = 1 / (2 * halfPlus),
            A        = {w: halfPlus, x: 0, y: u.x * invDenom, z: -u.y * invDenom},
            B        = this.mulLeftI(A);

        return {
            A,
            B,
            chart     : 'north',
            phaseShift: 0
        }
    }

    /**
     * @summary Computes the exact `S³` / Fubini-Study geodesic distance `½ arccos(b₁ · b₂) ∈ [0, π/2]`
     * between two Hopf fibers `π⁻¹(b₁)` and `π⁻¹(b₂)` using the cancellation-free half-chord formula
     * `atan2(‖u₁ − u₂‖, ‖u₁ + u₂‖)`.
     * @param {{x: Number, y: Number, z: Number}} b1 First base point on `S²`.
     * @param {{x: Number, y: Number, z: Number}} b2 Second base point on `S²`.
     * @returns {Number} Geodesic distance in radians within `[0, π/2]`.
     */
    static fiberGeodesicDistance(b1, b2) {
        let me    = this,
            u1    = me.vec3Normalize(b1),
            u2    = me.vec3Normalize(b2),
            minus = Math.hypot(u1.x - u2.x, u1.y - u2.y, u1.z - u2.z),
            plus  = Math.hypot(u1.x + u2.x, u1.y + u2.y, u1.z + u2.z);

        return Math.atan2(minus, plus)
    }

    /**
     * @summary Extracts cancellation-free stereographic circle/line parameters from an orthonormal great-circle
     * basis `(A, B)` in `S³`. Computes `c = hypot(e₁x, e₁y, e₁z)` directly rather than `√(1 − m²)`.
     * @param {Object} data         Fiber basis and clipping radius.
     * @param {Object} data.A       First unit quaternion of the fiber basis.
     * @param {Object} data.B       Second orthogonal unit quaternion of the fiber basis.
     * @param {Number} [data.rClip] Clipping sphere radius in `R³`.
     * @returns {{c: Number, center: Object|null, closed: Boolean, e1: Object, e2: Object, lMax: Number, m: Number, radius: Number, t0: Number}}
     */
    static fiberGeometry({A, B, rClip=this.R_CLIP}) {
        let me = this,
            m  = Math.hypot(A.z, B.z),
            ct = 1,
            st = 0,
            t0 = 0;

        if (m > 1e-15) {
            ct = A.z / m;
            st = B.z / m;
            t0 = Math.atan2(B.z, A.z)
        }

        let e1     = {x: ct * A.w + st * B.w, y: ct * A.x + st * B.x, z: ct * A.y + st * B.y},
            e2     = {x: -st * A.w + ct * B.w, y: -st * A.x + ct * B.x, z: -st * A.y + ct * B.y},
            c      = Math.hypot(e1.x, e1.y, e1.z),
            isPole = c <= me.POLE_EPSILON,
            radius = isPole ? Infinity : 1 / c,
            center = isPole ? null : {x: (m / (c * c)) * e1.x, y: (m / (c * c)) * e1.y, z: (m / (c * c)) * e1.z},
            closed = (1 + m) <= c * rClip,
            lMax;

        if (closed) {
            lMax = Math.PI / c
        } else {
            let rMinSq = (1 - m) / (1 + m),
                uArg   = Math.sqrt(Math.max(0, (rClip * rClip - rMinSq) / Math.max(m, 1e-15)));

            lMax = uArg * me.asinc(0.5 * c * uArg)
        }

        return {c, center, closed, e1, e2, lMax, m, radius, t0}
    }

    /**
     * @summary Computes the pole-safe Gauss linking integral `lk(γ₁, γ₂)` between two Hopf fibers via
     * spectrally accurate `S³`-parameter `t_j = 2πj/N` trapezoidal quadrature, automatically applying an
     * orientation-preserving 8-quaternion 24-cell `SO(4)` rotation whenever `max(m₁, m₂) > 0.90`.
     * @param {Object} data           Linking integral inputs.
     * @param {Object} data.basis1    First fiber basis `{A, B}`.
     * @param {Object} data.basis2    Second fiber basis `{A, B}`.
     * @param {Number} [data.steps=64] Quadrature points `N` per circle.
     * @returns {Number} Linking number (`+1.000000` for any two distinct Hopf fibers).
     */
    static gaussLinkingNumber({basis1, basis2, steps=64}) {
        let me = this,
            f1 = basis1,
            f2 = basis2,
            m1 = Math.hypot(f1.A.z, f1.B.z),
            m2 = Math.hypot(f2.A.z, f2.B.z);

        if (Math.max(m1, m2) > 0.90) {
            let bestMax = Math.max(m1, m2),
                bestQ   = null;

            for (let i = 0; i < me.LINK_24CELL.length; i++) {
                let q   = me.LINK_24CELL[i],
                    a1  = me.mul(q, f1.A),
                    b1  = me.mul(q, f1.B),
                    a2  = me.mul(q, f2.A),
                    b2  = me.mul(q, f2.B),
                    cur = Math.max(Math.hypot(a1.z, b1.z), Math.hypot(a2.z, b2.z));

                if (cur < bestMax) {
                    bestMax = cur;
                    bestQ   = q
                }
            }

            if (bestQ) {
                f1 = {A: me.mul(bestQ, f1.A), B: me.mul(bestQ, f1.B)};
                f2 = {A: me.mul(bestQ, f2.A), B: me.mul(bestQ, f2.B)}
            }
        }

        let a1a2    = f1.A.w * f2.A.w + f1.A.x * f2.A.x + f1.A.y * f2.A.y + f1.A.z * f2.A.z,
            a1b2    = f1.A.w * f2.B.w + f1.A.x * f2.B.x + f1.A.y * f2.B.y + f1.A.z * f2.B.z,
            sinHalf = Math.sqrt(Math.max(1e-6, 1 - a1a2 * a1a2 - a1b2 * a1b2)),
            adaptN  = Math.min(1536, Math.ceil(34 / sinHalf)),
            n       = Math.max(32, steps, adaptN),
            dt      = (Math.PI * 2) / n,
            g1x     = new Float64Array(n),
            g1y     = new Float64Array(n),
            g1z     = new Float64Array(n),
            d1x     = new Float64Array(n),
            d1y     = new Float64Array(n),
            d1z     = new Float64Array(n),
            g2x     = new Float64Array(n),
            g2y     = new Float64Array(n),
            g2z     = new Float64Array(n),
            d2x     = new Float64Array(n),
            d2y     = new Float64Array(n),
            d2z     = new Float64Array(n),
            a1w     = f1.A.w,
            a1x     = f1.A.x,
            a1y     = f1.A.y,
            a1z     = f1.A.z,
            b1w     = f1.B.w,
            b1x     = f1.B.x,
            b1y     = f1.B.y,
            b1z     = f1.B.z,
            a2w     = f2.A.w,
            a2x     = f2.A.x,
            a2y     = f2.A.y,
            a2z     = f2.A.z,
            b2w     = f2.B.w,
            b2x     = f2.B.x,
            b2y     = f2.B.y,
            b2z     = f2.B.z;

        for (let i = 0; i < n; i++) {
            let t   = i * dt,
                ct  = Math.cos(t),
                st  = Math.sin(t),
                p1w = a1w * ct + b1w * st,
                p1x = a1x * ct + b1x * st,
                p1y = a1y * ct + b1y * st,
                p1z = a1z * ct + b1z * st,
                v1w = -a1w * st + b1w * ct,
                v1x = -a1x * st + b1x * ct,
                v1y = -a1y * st + b1y * ct,
                v1z = -a1z * st + b1z * ct,
                q1  = 1 / (1 - p1z),
                r1x = p1w * q1,
                r1y = p1x * q1,
                r1z = p1y * q1;

            g1x[i] = r1x;
            g1y[i] = r1y;
            g1z[i] = r1z;
            d1x[i] = (v1w + r1x * v1z) * q1;
            d1y[i] = (v1x + r1y * v1z) * q1;
            d1z[i] = (v1y + r1z * v1z) * q1;

            let p2w = a2w * ct + b2w * st,
                p2x = a2x * ct + b2x * st,
                p2y = a2y * ct + b2y * st,
                p2z = a2z * ct + b2z * st,
                v2w = -a2w * st + b2w * ct,
                v2x = -a2x * st + b2x * ct,
                v2y = -a2y * st + b2y * ct,
                v2z = -a2z * st + b2z * ct,
                q2  = 1 / (1 - p2z),
                r2x = p2w * q2,
                r2y = p2x * q2,
                r2z = p2y * q2;

            g2x[i] = r2x;
            g2y[i] = r2y;
            g2z[i] = r2z;
            d2x[i] = (v2w + r2x * v2z) * q2;
            d2y[i] = (v2x + r2y * v2z) * q2;
            d2z[i] = (v2y + r2z * v2z) * q2
        }

        let sum = 0;

        for (let i = 0; i < n; i++) {
            let p1x = g1x[i],
                p1y = g1y[i],
                p1z = g1z[i],
                t1x = d1x[i],
                t1y = d1y[i],
                t1z = d1z[i];

            for (let j = 0; j < n; j++) {
                let rx = p1x - g2x[j],
                    ry = p1y - g2y[j],
                    rz = p1z - g2z[j],
                    r2 = rx * rx + ry * ry + rz * rz;

                if (r2 > 1e-18) {
                    let t2x = d2x[j],
                        t2y = d2y[j],
                        t2z = d2z[j],
                        cx  = t1y * t2z - t1z * t2y,
                        cy  = t1z * t2x - t1x * t2z,
                        cz  = t1x * t2y - t1y * t2x;

                    sum += (rx * cx + ry * cy + rz * cz) / (r2 * Math.sqrt(r2))
                }
            }
        }

        return (sum * dt * dt) / (4 * Math.PI)
    }

    /**
     * @summary Looks up a curated preset descriptor by id, defaulting to the first preset.
     * @param {String} id Preset identifier.
     * @returns {Object}
     */
    static getPreset(id) {
        return this.presets.find(item => item.id === id) || this.presets[0]
    }

    /**
     * @summary Evaluates the complex-pair Hopf map `π: S³ → S²`:
     * `π(x₁, x₂, x₃, x₄) = (2(x₁x₃ + x₂x₄), 2(x₂x₃ − x₁x₄), x₁² + x₂² − x₃² − x₄²)`.
     * @param {{w: Number, x: Number, y: Number, z: Number}} p Unit quaternion `(x₁, x₂, x₃, x₄)`.
     * @returns {{x: Number, y: Number, z: Number}}
     */
    static hopfMap(p) {
        return {
            x: 2 * (p.w * p.y + p.x * p.z),
            y: 2 * (p.x * p.y - p.w * p.z),
            z: p.w * p.w + p.x * p.x - p.y * p.y - p.z * p.z
        }
    }

    /**
     * @summary Evaluates a spherical loxodrome (rhumb line) point on `S²` whose stereographic fiber centers
     * trace the exact logarithmic spiral `‖C(s)‖ = e^{-a·s}`.
     * @param {Object} data          Loxodrome evaluation inputs.
     * @param {Number} [data.a=0.22] Spiral decay parameter `a > 0`.
     * @param {Number} data.s        Azimuthal arc parameter `s`.
     * @returns {{b: Object, phi: Number, theta: Number}}
     */
    static loxodromePoint({a=this.LOXODROME_A, s}) {
        let u     = a * s,
            expN  = Math.exp(-u),
            sech  = 1 / Math.cosh(u),
            tanh  = Math.tanh(u),
            theta = 2 * Math.atan(expN);

        return {
            b  : {x: sech * Math.cos(s), y: sech * Math.sin(s), z: tanh},
            phi: s,
            theta
        }
    }

    /**
     * @summary Converts a unit point `b ∈ S²` to colatitude `theta ∈ [0, π]` and azimuth `phi ∈ (-π, π]`.
     * @param {{x: Number, y: Number, z: Number}} b Point on `S²`.
     * @returns {{phi: Number, theta: Number}}
     */
    static pointToSpherical(b) {
        let u = this.vec3Normalize(b);

        return {
            phi  : Math.atan2(u.y, u.x),
            theta: Math.acos(Math.max(-1, Math.min(1, u.z)))
        }
    }

    /**
     * @summary Computes the exact canonical `S²` base point whose fiber transits the stereographic pole `(0,0,0,1)`
     * under the active `SO(4)` isoclinic rotation `(qL, qR)`: `π(q̄L · k · q̄R)`.
     * @param {Object} data      Isoclinic rotation state.
     * @param {Object} [data.qL] Left-isoclinic unit quaternion.
     * @param {Object} [data.qR] Right-isoclinic unit quaternion.
     * @returns {{x: Number, y: Number, z: Number}}
     */
    static polePreimageOnS2({qL, qR}={}) {
        let me  = this,
            k   = {w: 0, x: 0, y: 0, z: 1},
            pre = me.applyIsoclinic({p: k, qL: qL ? me.conj(qL) : null, qR: qR ? me.conj(qR) : null});

        return me.vec3Normalize(me.hopfMap(pre))
    }

    /**
     * @summary Applies an `SO(4)` isoclinic rotation `(A, B) ↦ (qL·A·qR, qL·B·qR)` to a fiber basis.
     * @param {Object} data       Fiber rotation payload.
     * @param {Object} data.basis Orthonormal fiber basis `{A, B}`.
     * @param {Object} [data.qL]  Left-isoclinic unit quaternion.
     * @param {Object} [data.qR]  Right-isoclinic unit quaternion.
     * @returns {{A: Object, B: Object}}
     */
    static rotateFiber({basis, qL, qR}) {
        return {
            A: this.applyIsoclinic({p: basis.A, qL, qR}),
            B: this.applyIsoclinic({p: basis.B, qL, qR})
        }
    }

    /**
     * @summary Samples a stereographic Hopf fiber uniformly in arc length `ℓ ∈ [-lMax, lMax]` with exact
     * `rClip` sphere clipping and smooth alpha/width tapering beyond `fadeStart`.
     * @param {Object} data                Sampling inputs.
     * @param {Object} data.A              First orthonormal fiber basis quaternion.
     * @param {Object} data.B              Second orthonormal fiber basis quaternion.
     * @param {Number} [data.fadeStart]    Radius where open pole-transit fibers begin smooth tapering.
     * @param {Number} [data.rClip]        Clipping sphere radius in `R³`.
     * @param {Number} [data.samples=64]   Number of curve intervals.
     * @returns {{closed: Boolean, geom: Object, points: Array<{alpha: Number, l: Number, taper: Number, x: Number, y: Number, z: Number}>}}
     */
    static sampleFiber({A, B, fadeStart, rClip=this.R_CLIP, samples=64}) {
        let me       = this,
            geom     = me.fiberGeometry({A, B, rClip}),
            count    = Math.max(12, samples),
            points   = new Array(count + 1),
            stretch  = !geom.closed && rClip >= 18,
            fadeFrom = Number.isFinite(fadeStart) ? fadeStart : rClip * 0.78,
            fadeEnd  = stretch ? Math.max(fadeFrom + 4, rClip * 0.70) : rClip,
            fadeSpan = Math.max(1e-6, fadeEnd - fadeFrom);

        for (let i = 0; i <= count; i++) {
            let s     = (i / count) * 2 - 1,
                l     = stretch ? geom.lMax * (0.42 * s + 0.58 * s * s * s) : geom.lMax * s,
                pt    = me.evalArcPoint({geom, l}),
                r     = Math.hypot(pt.x, pt.y, pt.z),
                u     = !geom.closed && r > fadeFrom ? Math.min(1, (r - fadeFrom) / fadeSpan) : 0,
                alpha = 1 - u * u * (3 - 2 * u),
                taper = 1 - 0.56 * u;

            points[i] = {alpha, l, taper, x: pt.x, y: pt.y, z: pt.z}
        }

        return {closed: geom.closed, geom, points}
    }

    /**
     * @summary Evaluates a traveling `S¹` phase bead `σ(A·cos(phase) + B·sin(phase))` along a rotated fiber.
     * @param {Object} data         Phase bead evaluation payload.
     * @param {Object} data.A       First orthonormal fiber basis quaternion.
     * @param {Object} data.B       Second orthonormal fiber basis quaternion.
     * @param {Number} data.phase   Phase angle in radians.
     * @param {Number} [data.rClip] Clipping sphere radius in `R³`.
     * @returns {{x: Number, y: Number, z: Number}|null}
     */
    static samplePhaseBead({A, B, phase, rClip=this.R_CLIP}) {
        let ct = Math.cos(phase),
            st = Math.sin(phase),
            p  = {
                w: A.w * ct + B.w * st,
                x: A.x * ct + B.x * st,
                y: A.y * ct + B.y * st,
                z: A.z * ct + B.z * st
            };

        if (1 - p.z < 1e-3) {
            return null
        }

        let pt = this.stereographic(p);

        return Math.hypot(pt.x, pt.y, pt.z) <= rClip * 0.94 ? pt : null
    }

    /**
     * @summary Taylor-safe `sinc(x) = sin(x) / x` continuous through `x = 0` (`|x| < 1e-4`).
     * @param {Number} x Input angle in radians.
     * @returns {Number}
     */
    static sinc(x) {
        if (Math.abs(x) < 1e-4) {
            let x2 = x * x;

            return 1 - x2 * (1 / 6 - x2 / 120)
        }

        return Math.sin(x) / x
    }

    /**
     * @summary Converts spherical coordinates `(theta, phi)` to a unit point on `S²`.
     * @param {Object} data       Spherical coordinates.
     * @param {Number} data.phi   Azimuth in radians.
     * @param {Number} data.theta Colatitude in radians (`0` = North pole, `π` = South pole).
     * @returns {{x: Number, y: Number, z: Number}}
     */
    static sphericalToPoint({phi, theta}) {
        let st = Math.sin(theta);

        return {
            x: st * Math.cos(phi),
            y: st * Math.sin(phi),
            z: Math.cos(theta)
        }
    }

    /**
     * @summary Stereographic projection `σ: S³ \ {(0,0,0,1)} → R³` from the 4D North pole `x₄ = 1`.
     * @param {{w: Number, x: Number, y: Number, z: Number}} p Unit quaternion `(x₁, x₂, x₃, x₄)`.
     * @returns {{x: Number, y: Number, z: Number}}
     */
    static stereographic(p) {
        let inv = 1 / (1 - p.z);

        return {x: p.w * inv, y: p.x * inv, z: p.y * inv}
    }

    /**
     * @summary Returns the exact Villarceau ring torus major and minor radii `R = sec(θ/2)`, `r = tan(θ/2)`
     * satisfying `R² − r² = 1`.
     * @param {Number} theta Base colatitude `θ ∈ (0, π)` in radians.
     * @returns {{R: Number, r: Number}}
     */
    static villarceauTorusRadii(theta) {
        let half = theta * 0.5;

        return {
            R: 1 / Math.cos(half),
            r: Math.tan(half)
        }
    }
}

export default Neo.setupClass(HopfMath);
