/**
 * @file test/playwright/unit/examples/component/hopfFibration/HopfFibration.spec.mjs
 * @summary Mathematical falsifier, renderer, and App-Worker integration suite for the Hopf Fibration
 * (`S³ → S²`) showcase: verifies complex-pair Hopf map normalization and `S¹` invariance, `2π`-periodic
 * North chart & 2-chart Cartesian atlas conditioning, cancellation-free stereographic geometry & exact
 * Villarceau torus radii `R = sec(θ/2), r = tan(θ/2)`, unified Taylor-safe `sinc`/`asinc` arc-length
 * sampling smooth across the `m = 1` projection pole, `SO(4)` left-isoclinic Clifford eversion & explicit
 * right-isoclinic `M(q_R)` base-sphere equivariance, 24-cell pole-safe Gauss linking integral `lk = +1`
 * (including North + South poles), exact loxodrome log-spiral `‖C(s)‖ = e^{-as}`, demand-driven idle `rAF`
 * halt, DPR scaling, `Paint S²`, touch/pinch forwarding, and ping-pong-free `ViewportController + HopfCanvas + Renderer` sync.
 */

import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {
        isMounted        : () => true,
        name             : 'HopfFibrationUnitTest',
        vnodeInitialising: false
    },
    neoConfig: {
        unitTestMode: true
    }
});

import {expect, test}        from '@playwright/test';
import Neo                   from '../../../../../../src/Neo.mjs';
import * as core             from '../../../../../../src/core/_export.mjs';
import BundlePlateDraw       from '../../../../../../examples/component/hopfFibration/canvas/BundlePlateDraw.mjs';
import CanvasBase            from '../../../../../../src/canvas/Base.mjs';
import HopfMath              from '../../../../../../examples/component/hopfFibration/HopfMath.mjs';
import PlateDraw             from '../../../../../../examples/component/hopfFibration/canvas/PlateDraw.mjs';
import Quaternion            from '../../../../../../examples/component/hopfFibration/Quaternion.mjs';
import Renderer              from '../../../../../../examples/component/hopfFibration/canvas/Renderer.mjs';
import SpherePlateDraw       from '../../../../../../examples/component/hopfFibration/canvas/SpherePlateDraw.mjs';
import Viewport              from '../../../../../../examples/component/hopfFibration/Viewport.mjs';
import ViewportController    from '../../../../../../examples/component/hopfFibration/ViewportController.mjs';
import ViewportStateProvider from '../../../../../../examples/component/hopfFibration/ViewportStateProvider.mjs';

const DEG = Math.PI / 180;

const createStubContext = (width, height) => {
    const arcs  = [];
    const texts = [];
    const noop  = () => {};
    const grad  = {addColorStop: noop};

    const ctx = {
        arc                 : (x, y, r) => arcs.push({r, x, y}),
        beginPath           : noop,
        canvas              : {height, width},
        clip                : noop,
        closePath           : noop,
        createRadialGradient: () => grad,
        fill                : noop,
        fillRect            : noop,
        fillText            : (text, x, y) => texts.push({text, x, y}),
        lineTo              : noop,
        moveTo              : noop,
        rect                : noop,
        restore             : noop,
        roundRect           : noop,
        save                : noop,
        setLineDash         : noop,
        setTransform        : noop,
        stroke              : noop,
        strokeRect          : noop,
        strokeText          : noop
    };

    return {arcs, ctx, texts}
};

const resetRenderer = (width=1200, height=800, preset='cliffordTori') => {
    Renderer.clearGraph();
    Renderer.setTheme('dark');
    Renderer.setPalette({palette: null});
    Renderer.setPreset({preset});
    Renderer.setOptions({flow4d: false, paintMode: false, showTorus: true, spin3d: false});
    Renderer.updateSize({devicePixelRatio: 1, height, width})
};

test.describe('Neo.examples.component.hopfFibration', () => {
    test('1. Complex-pair Hopf map, 2π-periodic North chart, and 2-chart Cartesian atlas invariants hold to < 1e-13', () => {
        const samples = [
            {w: 1,   x: 0,    y: 0,    z: 0},
            {w: 0,   x: 1,    y: 0,    z: 0},
            {w: 0,   x: 0,    y: 1,    z: 0},
            {w: 0,   x: 0,    y: 0,    z: 1},
            {w: 0.5, x: 0.5,  y: 0.5,  z: 0.5},
            Quaternion.normalize({w: 0.73, x: -0.41, y: 0.29, z: 0.46}),
            Quaternion.normalize({w: -0.18, x: 0.88, y: -0.31, z: -0.27})
        ];

        for (const p of samples) {
            const b = HopfMath.hopfMap(p);

            expect(Math.abs(Quaternion.vec3Norm(b) - 1)).toBeLessThan(1e-14);

            // S¹ left-action e^{αi} · p leaves π(p) identically invariant
            for (const alpha of [0.37, 1.57, 3.14159, 5.12]) {
                const rot = Quaternion.mul({w: Math.cos(alpha), x: Math.sin(alpha), y: 0, z: 0}, p),
                      b2  = HopfMath.hopfMap(rot);

                expect(Math.hypot(b2.x - b.x, b2.y - b.y, b2.z - b.z)).toBeLessThan(1e-14)
            }
        }

        // 2-chart Cartesian atlas across North pole, equator, Southern hemisphere, and exact South pole
        const basePoints = [
            {x: 0, y: 0, z: 1},
            {x: 0, y: 0, z: -1},
            {x: 1, y: 0, z: 0},
            {x: 0, y: -1, z: 0},
            HopfMath.sphericalToPoint({phi: 0.7, theta: 38 * DEG}),
            HopfMath.sphericalToPoint({phi: -2.1, theta: 142 * DEG}),
            HopfMath.sphericalToPoint({phi: 1.4, theta: 179.99 * DEG})
        ];

        for (const b of basePoints) {
            const {A, B, chart} = HopfMath.fiberBasis(b);

            expect(chart).toBe(b.z >= 0 ? 'north' : 'south');
            expect(Math.abs(Quaternion.norm(A) - 1)).toBeLessThan(1e-14);
            expect(Math.abs(Quaternion.norm(B) - 1)).toBeLessThan(1e-14);
            expect(Math.abs(A.w * B.w + A.x * B.x + A.y * B.y + A.z * B.z)).toBeLessThan(1e-14);

            // B = i·A = (-A₂, A₁, -A₄, A₃)
            expect(B.w).toBeCloseTo(-A.x, 14);
            expect(B.x).toBeCloseTo(A.w, 14);
            expect(B.y).toBeCloseTo(-A.z, 14);
            expect(B.z).toBeCloseTo(A.y, 14);

            // Every point A·cos(t) + B·sin(t) maps strictly back to b under π
            for (const t of [0, 0.9, 2.3, 4.7]) {
                const p = {
                        w: A.w * Math.cos(t) + B.w * Math.sin(t),
                        x: A.x * Math.cos(t) + B.x * Math.sin(t),
                        y: A.y * Math.cos(t) + B.y * Math.sin(t),
                        z: A.z * Math.cos(t) + B.z * Math.sin(t)
                    },
                    img = HopfMath.hopfMap(p);

                expect(Math.hypot(img.x - b.x, img.y - b.y, img.z - b.z)).toBeLessThan(1e-13)
            }
        }

        // Strict 2π-periodicity of North chart (zero φ/2 branch-cut sign flip)
        const b0 = HopfMath.sphericalToPoint({phi: 0.45, theta: 65 * DEG}),
              b1 = HopfMath.sphericalToPoint({phi: 0.45 + Math.PI * 2, theta: 65 * DEG}),
              n0 = HopfMath.fiberBasisNorth(b0),
              n1 = HopfMath.fiberBasisNorth(b1);

        expect(Math.hypot(n1.A.w - n0.A.w, n1.A.x - n0.A.x, n1.A.y - n0.A.y, n1.A.z - n0.A.z)).toBeLessThan(1e-14);

        // Explicit North / South chart overlap transition equivalence:
        // South chart (As, Bs) shifted by phaseShift = -φ reproduces North chart (An, Bn) to < 1e-14
        for (const {phi, theta} of [
            {phi: 0.65,  theta: 108 * DEG},
            {phi: -2.15, theta: 142 * DEG},
            {phi: 2.85,  theta: 165 * DEG}
        ]) {
            const b     = HopfMath.sphericalToPoint({phi, theta}),
                  north = HopfMath.fiberBasisNorth(b),
                  south = HopfMath.fiberBasis(b);

            expect(south.chart).toBe('south');

            for (const t of [0, 0.73, 2.18, 4.91]) {
                const ts = t + south.phaseShift,
                      pn = {
                          w: north.A.w * Math.cos(t) + north.B.w * Math.sin(t),
                          x: north.A.x * Math.cos(t) + north.B.x * Math.sin(t),
                          y: north.A.y * Math.cos(t) + north.B.y * Math.sin(t),
                          z: north.A.z * Math.cos(t) + north.B.z * Math.sin(t)
                      },
                      ps = {
                          w: south.A.w * Math.cos(ts) + south.B.w * Math.sin(ts),
                          x: south.A.x * Math.cos(ts) + south.B.x * Math.sin(ts),
                          y: south.A.y * Math.cos(ts) + south.B.y * Math.sin(ts),
                          z: south.A.z * Math.cos(ts) + south.B.z * Math.sin(ts)
                      };

                expect(Math.hypot(ps.w - pn.w, ps.x - pn.x, ps.y - pn.y, ps.z - pn.z)).toBeLessThan(1e-14)
            }
        }
    });

    test('2. Exact Villarceau tori, cancellation-free stereographic geometry, and smooth m = 1 arc-length pole limit', () => {
        // Exact Villarceau ring torus containment (R = sec(θ/2), r = tan(θ/2), ρ = R, plane tilt β = θ/2) up to θ = 0.99π
        for (const theta of [24 * DEG, 52 * DEG, 90 * DEG, 126 * DEG, 152 * DEG, 0.99 * Math.PI]) {
            const {R, r} = HopfMath.villarceauTorusRadii(theta);

            expect(Math.abs(R * R - r * r - 1)).toBeLessThan(1e-12);

            if (Math.abs(theta - Math.PI * 0.5) < 1e-15) {
                expect(R).toBeCloseTo(Math.SQRT2, 14);
                expect(r).toBeCloseTo(1, 14)
            }

            for (const phi of [0, 1.1, 2.7, 4.9]) {
                const b       = HopfMath.sphericalToPoint({phi, theta}),
                      {A, B}  = HopfMath.fiberBasis(b),
                      sampled = HopfMath.sampleFiber({A, B, rClip: R + r + 5, samples: 48}),
                      planeN  = Quaternion.vec3Normalize(Quaternion.vec3Cross(sampled.geom.e1, sampled.geom.e2)),
                      tilt    = Math.acos(Math.min(1, Math.abs(planeN.z)));

                expect(sampled.closed).toBe(true);
                expect(Math.abs(sampled.geom.radius - R)).toBeLessThan(1e-12);
                expect(Math.abs(Quaternion.vec3Norm(sampled.geom.center) - r)).toBeLessThan(1e-12);
                expect(Math.abs(tilt - theta * 0.5)).toBeLessThan(1e-12);

                for (const pt of sampled.points) {
                    const rho      = Math.hypot(pt.x, pt.y),
                          surfDist = Math.hypot(rho - R, pt.z) - r;

                    expect(Math.abs(surfDist)).toBeLessThan(1e-12)
                }
            }
        }

        // Taylor-safe sinc and asinc continuity across |x| = 1e-4 threshold
        expect(Math.abs(HopfMath.sinc(0.9999e-4) - HopfMath.sinc(1.0001e-4))).toBeLessThan(1e-11);
        expect(Math.abs(HopfMath.asinc(0.9999e-4) - HopfMath.asinc(1.0001e-4))).toBeLessThan(1e-11);
        expect(HopfMath.sinc(0)).toBe(1);
        expect(HopfMath.asinc(0)).toBe(1);

        // Unified γ(ℓ) unit speed ‖γ'(ℓ)‖ = 1 via 4th-order central difference across closed, near-pole, and exact-pole fibers
        const unitSpeedAt = (geom, l) => {
            const h  = 1e-4,
                  p1 = HopfMath.evalArcPoint({geom, l: l + h}),
                  m1 = HopfMath.evalArcPoint({geom, l: l - h}),
                  p2 = HopfMath.evalArcPoint({geom, l: l + 2 * h}),
                  m2 = HopfMath.evalArcPoint({geom, l: l - 2 * h}),
                  dx = (-p2.x + 8 * p1.x - 8 * m1.x + m2.x) / (12 * h),
                  dy = (-p2.y + 8 * p1.y - 8 * m1.y + m2.y) / (12 * h),
                  dz = (-p2.z + 8 * p1.z - 8 * m1.z + m2.z) / (12 * h);

            return Math.hypot(dx, dy, dz)
        };

        // Exact South pole fiber (m = 1, c = 0): straight line along z-axis, clipped exactly to R_clip
        const southBasis = HopfMath.fiberBasis({x: 0, y: 0, z: -1}),
              southCurve = HopfMath.sampleFiber({A: southBasis.A, B: southBasis.B, rClip: HopfMath.R_CLIP, samples: 40});

        expect(southCurve.closed).toBe(false);
        expect(southCurve.geom.m).toBeCloseTo(1, 14);
        expect(southCurve.geom.c).toBeLessThan(1e-15);
        expect(southCurve.geom.lMax).toBeCloseTo(HopfMath.R_CLIP, 13);

        for (const pt of southCurve.points) {
            expect(Number.isFinite(pt.x) && Number.isFinite(pt.y) && Number.isFinite(pt.z)).toBe(true);
            expect(Math.hypot(pt.x, pt.y)).toBeLessThan(1e-14)
        }

        const firstPt = southCurve.points[0],
              lastPt  = southCurve.points[southCurve.points.length - 1];

        expect(Math.abs(Math.hypot(firstPt.x, firstPt.y, firstPt.z) - HopfMath.R_CLIP)).toBeLessThan(1e-12);
        expect(Math.abs(Math.hypot(lastPt.x, lastPt.y, lastPt.z) - HopfMath.R_CLIP)).toBeLessThan(1e-12);

        // Exact m = 1 - 1e-14 fiber: cancellation-free c = hypot(e1), exact inverse-stereographic containment,
        // exact R_clip sphere clipping, unit speed, and smooth C^∞ limit to m = 1 (zero NaNs)
        const halfGap     = Math.acos(1 - 1e-14),
              bNearPole   = {x: Math.sin(2 * halfGap), y: 0, z: -Math.cos(2 * halfGap)},
              nearPoleBas = HopfMath.fiberBasis(bNearPole),
              nearPoleCur = HopfMath.sampleFiber({A: nearPoleBas.A, B: nearPoleBas.B, rClip: HopfMath.R_CLIP, samples: 36}),
              nearEnd     = nearPoleCur.points[nearPoleCur.points.length - 1];

        expect(nearPoleCur.closed).toBe(false);
        expect(Math.abs(nearPoleCur.geom.m - (1 - 1e-14))).toBeLessThan(1e-15);
        expect(Math.abs(nearPoleCur.geom.c - Math.sin(halfGap))).toBeLessThan(1e-14);
        expect(Math.abs(Math.hypot(nearEnd.x, nearEnd.y, nearEnd.z) - HopfMath.R_CLIP)).toBeLessThan(1e-11);

        for (const pt of nearPoleCur.points) {
            expect(Number.isFinite(pt.x) && Number.isFinite(pt.y) && Number.isFinite(pt.z)).toBe(true);

            // Inverse stereographic projection lifts γ(ℓ) back onto the exact S³ fiber π⁻¹(bNearPole)
            const r2  = pt.x * pt.x + pt.y * pt.y + pt.z * pt.z,
                  inv = 1 / (r2 + 1),
                  pS3 = {w: 2 * pt.x * inv, x: 2 * pt.y * inv, y: 2 * pt.z * inv, z: (r2 - 1) * inv},
                  img = HopfMath.hopfMap(pS3);

            expect(Math.hypot(img.x - bNearPole.x, img.y - bNearPole.y, img.z - bNearPole.z)).toBeLessThan(1e-12)
        }

        // Ultra-near pole fiber (c = 1e-13, m = cos(1e-13) = 1 in float64) converges to the exact m = 1 pole line to < 1e-11
        const tinyGap  = 1e-13,
              tinyBas  = HopfMath.fiberBasis({x: Math.sin(2 * tinyGap), y: 0, z: -Math.cos(2 * tinyGap)}),
              tinyGeom = HopfMath.fiberGeometry({A: tinyBas.A, B: tinyBas.B, rClip: HopfMath.R_CLIP}),
              clGeom   = HopfMath.fiberGeometry({A: HopfMath.fiberBasis({x: 1, y: 0, z: 0}).A, B: HopfMath.fiberBasis({x: 1, y: 0, z: 0}).B, rClip: HopfMath.R_CLIP});

        expect(Math.abs(tinyGeom.lMax - southCurve.geom.lMax)).toBeLessThan(1e-11);

        for (const l of [-4.5, -1.2, 0, 1.8, 5.4]) {
            const pTiny  = HopfMath.evalArcPoint({geom: tinyGeom, l}),
                  pSouth = HopfMath.evalArcPoint({geom: southCurve.geom, l});

            expect(Math.hypot(pTiny.x - pSouth.x, pTiny.y - pSouth.y, pTiny.z - pSouth.z)).toBeLessThan(1e-11);
            expect(Math.abs(unitSpeedAt(southCurve.geom, l) - 1)).toBeLessThan(1e-11);
            expect(Math.abs(unitSpeedAt(nearPoleCur.geom, l) - 1)).toBeLessThan(1e-11)
        }

        for (const l of [-1.8, 0, 1.3]) {
            expect(Math.abs(unitSpeedAt(clGeom, l) - 1)).toBeLessThan(1e-11)
        }
    });

    test('3. SO(4) isoclinic Clifford eversion (ψ = π/4 Dupin cyclide, ψ = π/2 inside-out) and right-isoclinic M(qR) equivariance', () => {
        // Explicit right-isoclinic SO(3) equivariance: π(p · qR) = M(qR) π(p)
        const qR = Quaternion.normalize({w: 0.62, x: -0.35, y: 0.54, z: -0.44}),
              mR = Quaternion.baseMatrixFromRight(qR);

        // M(qR) is orthogonal with det = +1
        const c1  = {x: mR[0], y: mR[3], z: mR[6]},
              c2  = {x: mR[1], y: mR[4], z: mR[7]},
              c3  = {x: mR[2], y: mR[5], z: mR[8]},
              det = Quaternion.vec3Dot(c1, Quaternion.vec3Cross(c2, c3));

        expect(Math.abs(det - 1)).toBeLessThan(1e-13);

        for (const p of [
            Quaternion.normalize({w: 0.4, x: 0.5, y: -0.6, z: 0.47}),
            Quaternion.normalize({w: -0.8, x: 0.1, y: 0.3, z: 0.51})
        ]) {
            const lhs = HopfMath.hopfMap(Quaternion.mul(p, qR)),
                  rhs = Quaternion.applyMatrix3({m: mR, v: HopfMath.hopfMap(p)});

            expect(Math.hypot(lhs.x - rhs.x, lhs.y - rhs.y, lhs.z - rhs.z)).toBeLessThan(1e-13)
        }

        // Left-isoclinic Clifford eversion qL(ψ) = cos(ψ) + k·sin(ψ)
        // At ψ = π/4, equator point b = (0, -1, 0) transits the stereographic pole cleanly with zero NaNs
        const qDupin    = Quaternion.isoclinicLeft(Math.PI * 0.25),
              eqBasis   = HopfMath.fiberBasis({x: 0, y: -1, z: 0}),
              rotDupin  = HopfMath.rotateFiber({basis: eqBasis, qL: qDupin}),
              dupinSamp = HopfMath.sampleFiber({A: rotDupin.A, B: rotDupin.B, rClip: HopfMath.R_CLIP, samples: 40});

        expect(dupinSamp.geom.m).toBeCloseTo(1, 13);
        expect(dupinSamp.closed).toBe(false);

        for (const pt of dupinSamp.points) {
            expect(Number.isFinite(pt.x) && Number.isFinite(pt.y) && Number.isFinite(pt.z)).toBe(true)
        }

        // At ψ = π/2, Clifford torus maps back onto itself inside-out, and North pole fiber becomes South pole line
        const qEvert  = Quaternion.isoclinicLeft(Math.PI * 0.5),
              clBasis = HopfMath.fiberBasis(HopfMath.sphericalToPoint({phi: 0.85, theta: Math.PI * 0.5})),
              rotCl   = HopfMath.rotateFiber({basis: clBasis, qL: qEvert}),
              evSamp  = HopfMath.sampleFiber({A: rotCl.A, B: rotCl.B, rClip: 12, samples: 48});

        for (const pt of evSamp.points) {
            const rho = Math.hypot(pt.x, pt.y);

            expect(Math.abs((rho - Math.SQRT2) * (rho - Math.SQRT2) + pt.z * pt.z - 1)).toBeLessThan(1e-11)
        }

        const northEvert = HopfMath.rotateFiber({basis: HopfMath.fiberBasis({x: 0, y: 0, z: 1}), qL: qEvert}),
              northGeom  = HopfMath.fiberGeometry({A: northEvert.A, B: northEvert.B, rClip: HopfMath.R_CLIP});

        expect(northGeom.m).toBeCloseTo(1, 14);
        expect(northGeom.closed).toBe(false);

        // Full 0..180° sweep through dynamic ghost torus mesh stays 100% finite
        for (const psiDeg of [0, 30, 45, 60, 90, 135, 180]) {
            const mesh = HopfMath.buildTorusMesh({qL: Quaternion.isoclinicLeft(psiDeg * DEG), theta: Math.PI * 0.5});

            expect(mesh.length).toBeGreaterThan(0);

            for (const poly of mesh) {
                for (const pt of poly) {
                    expect(Number.isFinite(pt.x) && Number.isFinite(pt.y) && Number.isFinite(pt.z)).toBe(true)
                }
            }
        }
    });

    test('4. Pole-safe Gauss linking integral yields |lk - 1| < 1e-10 across general, rotated, and North+South pole fibers', () => {
        const pairs = [
            // General well-separated fibers
            [HopfMath.sphericalToPoint({phi: 0.4, theta: 55 * DEG}), HopfMath.sphericalToPoint({phi: 3.7, theta: 110 * DEG})],
            // Both on the Clifford equator
            [{x: 1, y: 0, z: 0}, {x: 0, y: 1, z: 0}],
            // Exact North pole (m = 0) + exact South pole (m = 1): exercises 24-cell fallback!
            [{x: 0, y: 0, z: 1}, {x: 0, y: 0, z: -1}],
            // Extreme near-South-pole pair (m > 0.99)
            [HopfMath.sphericalToPoint({phi: 0.2, theta: 176 * DEG}), HopfMath.sphericalToPoint({phi: 2.8, theta: 179.5 * DEG})]
        ];

        for (const [b1, b2] of pairs) {
            const lk = HopfMath.gaussLinkingNumber({
                basis1: HopfMath.fiberBasis(b1),
                basis2: HopfMath.fiberBasis(b2)
            });

            expect(Math.abs(lk - 1)).toBeLessThan(1e-10)
        }

        // SO(4) isoclinic rotation preserves lk = +1 identically (even through ψ = π/4 Dupin cyclide!)
        const qL = Quaternion.isoclinicLeft(Math.PI * 0.25),
              f1 = HopfMath.rotateFiber({basis: HopfMath.fiberBasis({x: 0, y: -1, z: 0}), qL}),
              f2 = HopfMath.rotateFiber({basis: HopfMath.fiberBasis({x: 1, y: 0, z: 0}), qL}),
              lk = HopfMath.gaussLinkingNumber({basis1: f1, basis2: f2});

        expect(Math.abs(lk - 1)).toBeLessThan(1e-10);

        // Exact S³ / Fubini-Study fiber geodesic distance ½ arccos(b₁ · b₂) matches direct S³ inner-product distance (< 1e-14)
        for (const [b1, b2] of pairs) {
            const dGeo   = HopfMath.fiberGeodesicDistance(b1, b2),
                  dot    = Math.max(-1, Math.min(1, Quaternion.vec3Dot(Quaternion.vec3Normalize(b1), Quaternion.vec3Normalize(b2)))),
                  exact  = 0.5 * Math.acos(dot),
                  bas1   = HopfMath.fiberBasis(b1),
                  bas2   = HopfMath.fiberBasis(b2),
                  a1a2   = bas1.A.w * bas2.A.w + bas1.A.x * bas2.A.x + bas1.A.y * bas2.A.y + bas1.A.z * bas2.A.z,
                  a1b2   = bas1.A.w * bas2.B.w + bas1.A.x * bas2.B.x + bas1.A.y * bas2.B.y + bas1.A.z * bas2.B.z,
                  s3Dist = Math.acos(Math.min(1, Math.hypot(a1a2, a1b2)));

            expect(Math.abs(dGeo - exact)).toBeLessThan(1e-14);
            expect(Math.abs(dGeo - s3Dist)).toBeLessThan(1e-14)
        }
    });

    test('5. All 6 presets synthesize cleanly and Loxodrome centers trace exact log-spiral ‖C(s)‖ = e^{-as}', () => {
        expect(HopfMath.presets).toHaveLength(6);

        for (const preset of HopfMath.presets) {
            const spec = HopfMath.buildPresetFibers({presetId: preset.id, thetaDeg: preset.thetaDeg});

            expect(spec.fibers.length).toBeGreaterThanOrEqual(2);

            for (const f of spec.fibers) {
                const samp = HopfMath.sampleFiber({A: f.basis.A, B: f.basis.B, rClip: HopfMath.R_CLIP, samples: 24});

                for (const pt of samp.points) {
                    expect(Number.isFinite(pt.x) && Number.isFinite(pt.y) && Number.isFinite(pt.z)).toBe(true)
                }
            }
        }

        // Exact loxodrome logarithmic spiral: ‖C(s)‖ = tan(θ(s)/2) = e^{-a·s}
        const a = HopfMath.LOXODROME_A;

        for (const s of [-5.2, -2.4, 0, 1.8, 4.6]) {
            const pt   = HopfMath.loxodromePoint({a, s}),
                  bas  = HopfMath.fiberBasis(pt.b),
                  geom = HopfMath.fiberGeometry({A: bas.A, B: bas.B, rClip: 40});

            expect(geom.center).not.toBeNull();
            expect(Math.abs(Quaternion.vec3Norm(geom.center) - Math.exp(-a * s))).toBeLessThan(1e-13)
        }
    });

    test('6. Renderer DPR scaling, 37%/63% layout, demand-driven idle rAF halt, Paint S², Hopf Link drag, and portrait legend', () => {
        // Verify Renderer.remote.app inherits CanvasBase remotes via deepArrays merge without duplicating them
        const baseRemotes     = new Set(CanvasBase.config.remote.app),
              rendererRemotes = Renderer.constructor.config.remote.app;

        expect(rendererRemotes.length).toBeGreaterThan(baseRemotes.size);
        expect(new Set(rendererRemotes).size).toBe(rendererRemotes.length);

        for (const method of ['clearPainted', 'getTelemetry', 'nudgeState', 'resetPreset', 'setAngles', 'setOptions', 'setPreset']) {
            expect(rendererRemotes).toContain(method)
        }

        resetRenderer(1200, 800, 'cliffordTori');
        expect(Renderer.plates.stacked).toBe(false);
        expect(Renderer.plates.sphere.w / (Renderer.plates.sphere.w + Renderer.plates.bundle.w)).toBeCloseTo(0.37, 1);

        // DPR scaling on OffscreenCanvas backing store
        const desktop = createStubContext(1200, 800),
              origRaf = globalThis.requestAnimationFrame;

        let rafCalls = 0;

        globalThis.requestAnimationFrame = () => ++rafCalls;

        try {
            Renderer.context = desktop.ctx;
            Renderer.updateSize({devicePixelRatio: 2, height: 800, width: 1200});
            expect(desktop.ctx.canvas.width).toBe(2400);
            expect(desktop.ctx.canvas.height).toBe(1600);

            // Demand-driven idle rAF halt: idle render draws frame and leaves animationId === null
            Renderer.render();
            expect(Renderer.animationId).toBeNull();
            expect(desktop.texts.some(t => t.text.includes('S² Base Sphere'))).toBe(true);
            expect(desktop.texts.some(t => t.text.includes('Stereographic Bundle'))).toBe(true);

            // Active 4D flow schedules continuous rAF
            Renderer.setOptions({flow4d: true});
            Renderer.render();
            expect(Renderer.animationId).not.toBeNull();
            Renderer.setOptions({flow4d: false});
            Renderer.render();
            expect(Renderer.animationId).toBeNull();

            // Paint S² tap + drag spawns painted fibers; clearPainted resets to 0
            Renderer.setOptions({paintMode: true});
            const sView = SpherePlateDraw.sphereView(Renderer.plates.sphere);
            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: sView.cx, y: sView.cy});
            Renderer.updateMouseState({buttons: 1, x: sView.cx + 30, y: sView.cy - 20});
            Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: sView.cx + 30, y: sView.cy - 20});
            expect(Renderer.paintedCount).toBeGreaterThanOrEqual(2);
            Renderer.clearPainted();
            expect(Renderer.paintedCount).toBe(0);

            // Right Plate orbit drag and wheel zoom
            const bPlate    = Renderer.plates.bundle,
                  bx        = bPlate.x + bPlate.w * 0.5,
                  by        = bPlate.y + bPlate.h * 0.5,
                  yawBefore = Renderer.cameraYaw,
                  dstBefore = Renderer.cameraDist;

            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: bx, y: by});
            Renderer.updateMouseState({buttons: 1, x: bx + 40, y: by - 20});
            Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: bx + 40, y: by - 20});
            expect(Renderer.cameraYaw).not.toBeCloseTo(yawBefore, 3);

            Renderer.updateMouseState({wheel: {deltaX: 0, deltaY: -120}, x: bx, y: by});
            expect(Renderer.cameraDist).toBeLessThan(dstBefore);

            // Clifford at ψ=0° has 0 clipped open fibers (all 50 closed) and ψ=45° pole transit has no coarse torus chords
            Renderer.setPreset({preset: 'cliffordTori'});
            expect(Renderer.sampledFibers).toHaveLength(50);
            expect(Renderer.sampledFibers.every(f => f.closed)).toBe(true);

            Renderer.setAngles({psiDeg: 45});
            const cam0       = BundlePlateDraw.bundleCamera({plate: Renderer.plates.bundle, state: {...Renderer, psiDeg: 0}}),
                  cam45      = BundlePlateDraw.bundleCamera({plate: Renderer.plates.bundle, state: Renderer}),
                  {segments} = BundlePlateDraw.collectSegments({cam: cam45, palette: Renderer.getColors(), plate: Renderer.plates.bundle, state: Renderer}),
                  torusLens  = segments.filter(s => s.isTorus).map(s => Math.hypot(s.x1 - s.x0, s.y1 - s.y0));

            expect(cam45.effDist).toBeGreaterThan(cam0.effDist * 1.2);
            expect(segments.some(s => s.isPoleTransit)).toBe(true);
            expect(Math.max(0, ...torusLens)).toBeLessThan(95);
            expect(Renderer.sampledFibers.some(f => !f.closed && f.geom.lMax >= HopfMath.R_CLIP_OPEN - 1e-6)).toBe(true);

            // S² renders the '∞ pole transit' legend pill during ψ = 45° eversion
            const eversionStub = createStubContext(1200, 800);
            Renderer.context = eversionStub.ctx;
            Renderer.render();
            expect(eversionStub.texts.some(t => t.text === '∞ pole transit')).toBe(true);
            expect(eversionStub.texts.some(t => t.text.includes('Dupin cyclide · pole transit'))).toBe(true);
            Renderer.context = desktop.ctx;
            Renderer.setAngles({psiDeg: 0});

            // Hopf Link defaults showTorus=false, places BOTH F₁ & F₂ on the front hemisphere of S² (depth > 0.25),
            // drags F₁/F₂ preserving lk = +1, and syncs desktop/mobile legends
            Renderer.setPreset({preset: 'hopfLink'});
            expect(Renderer.options.showTorus).toBe(false);
            expect(PlateDraw.getLegendLines(1200, 'hopfLink')[0]).toContain('drag F₁ / F₂');

            const link0  = Renderer.sampledFibers[0],
                  link1  = Renderer.sampledFibers[1],
                  dotPos = SpherePlateDraw.projectPoint({b: link0.b, mR: Renderer.baseMatrix, view: sView}),
                  dot1   = SpherePlateDraw.projectPoint({b: link1.b, mR: Renderer.baseMatrix, view: sView});

            expect(dotPos.depth).toBeGreaterThan(0.25);
            expect(dot1.depth).toBeGreaterThan(0.25);

            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: dotPos.x, y: dotPos.y});
            Renderer.updateMouseState({buttons: 1, x: sView.cx - 25, y: sView.cy + 15});
            Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: sView.cx - 25, y: sView.cy + 15});
            expect(Math.abs(Renderer.linkingNumber - 1)).toBeLessThan(1e-10);

            // Bi-directional hover state transition across Left S² dot (SpherePlateDraw.hitTestFiberDot)
            // and Right R³ segment (BundlePlateDraw.hitTestFiberSegment), cleared on pointer leave
            Renderer.render();
            const movedDot = SpherePlateDraw.projectPoint({b: Renderer.sampledFibers[0].b, mR: Renderer.baseMatrix, view: sView});

            expect(SpherePlateDraw.hitTestFiberDot({plate: Renderer.plates.sphere, state: Renderer, x: movedDot.x, y: movedDot.y})?.fiber.id)
                .toBe(Renderer.sampledFibers[0].id);

            Renderer.updateMouseState({buttons: 0, x: movedDot.x, y: movedDot.y});
            expect(Renderer.hoverPlate).toBe('sphere');
            expect(Renderer.hoverFiberId).toBe(Renderer.sampledFibers[0].id);
            expect(Renderer.getTelemetry().activeInfo?.id).toBe(Renderer.sampledFibers[0].id);

            const sampleSeg = Renderer.screenSegments.find(s =>
                s.x0 >= bPlate.x + 2 && s.x0 <= bPlate.x + bPlate.w - 2 &&
                s.y0 >= bPlate.y + 32 && s.y0 <= bPlate.y + bPlate.h - 2
            );

            expect(sampleSeg).toBeDefined();
            const segMidX = (sampleSeg.x0 + sampleSeg.x1) * 0.5,
                  segMidY = (sampleSeg.y0 + sampleSeg.y1) * 0.5,
                  hitId   = BundlePlateDraw.hitTestFiberSegment({segments: Renderer.screenSegments, x: segMidX, y: segMidY});

            expect(hitId).not.toBeNull();
            Renderer.updateMouseState({buttons: 0, x: segMidX, y: segMidY});
            expect(Renderer.hoverPlate).toBe('bundle');
            expect(Renderer.hoverFiberId).toBe(hitId);
            expect(Renderer.getTelemetry().activeInfo?.id).toBe(hitId);

            Renderer.updateMouseState({leave: true});
            expect(Renderer.hoverPlate).toBeNull();
            expect(Renderer.hoverFiberId).toBeNull();

            // Portrait layout omits redundant narrow R³ header hint (zero title collision) and keeps <= 48 char mobile legend
            Renderer.updateSize({devicePixelRatio: 2, height: 844, width: 390});
            expect(Renderer.plates.stacked).toBe(true);
            const portraitLegend = PlateDraw.getLegendLines(390, Renderer.presetId);
            expect(portraitLegend.length).toBeGreaterThanOrEqual(1);
            for (const line of portraitLegend) {
                expect(line.length).toBeLessThanOrEqual(48)
            }

            const portrait = createStubContext(390, 844);
            Renderer.context = portrait.ctx;
            Renderer.render();
            expect(portrait.texts.map(t => t.text)).toContain(portraitLegend[0]);
            expect(portrait.texts.some(t => t.text.includes('pinch zoom'))).toBe(true);
            expect(portrait.texts.some(t => t.text === 'Drag to orbit · pinch zoom')).toBe(false);
            expect(portrait.texts.map(t => t.text)).toContain('F₁');
            expect(portrait.texts.map(t => t.text)).toContain('F₂');

            // PlateDraw.parseColor parses CSS Color 4 oklch/oklab alongside srgb/rgb/hex without sky-blue fallback
            const okGreen = PlateDraw.parseColor('oklch(0.79 0.14 150)'),
                  okAmber = PlateDraw.parseColor('oklch(79% 0.14 70deg / 0.9)'),
                  okCoral = PlateDraw.parseColor('oklch(0.79 0.11 0.4537856rad)'),
                  okTurn  = PlateDraw.parseColor('oklch(0.79 0.14 0.4166667turn)'),
                  okNone  = PlateDraw.parseColor('oklch(0.5 0 none)'),
                  okLabG  = PlateDraw.parseColor('oklab(0.79 -0.12124 0.07)'),
                  srgbCol = PlateDraw.parseColor('color(srgb 0.25 0.5 0.75)'),
                  rgbCol  = PlateDraw.parseColor('rgba(114, 212, 138, 0.85)'),
                  hexCol  = PlateDraw.parseColor('#72d48a');

            // Exact neo-theme-neo-dark success (#72d48a), warning (#f3a949), danger (#f99e95) channel targets
            expect(Math.abs(okGreen.r - 114)).toBeLessThanOrEqual(2);
            expect(Math.abs(okGreen.g - 212)).toBeLessThanOrEqual(2);
            expect(Math.abs(okGreen.b - 138)).toBeLessThanOrEqual(2);
            expect(okGreen.g).toBeGreaterThan(okGreen.r + 60);

            expect(Math.abs(okAmber.r - 243)).toBeLessThanOrEqual(2);
            expect(Math.abs(okAmber.g - 169)).toBeLessThanOrEqual(2);
            expect(Math.abs(okAmber.b - 73)).toBeLessThanOrEqual(2);
            expect(okAmber.r).toBeGreaterThan(okAmber.b + 120);

            expect(Math.abs(okCoral.r - 249)).toBeLessThanOrEqual(2);
            expect(Math.abs(okCoral.g - 158)).toBeLessThanOrEqual(2);
            expect(Math.abs(okCoral.b - 149)).toBeLessThanOrEqual(2);
            expect(okCoral.r).toBeGreaterThan(okCoral.b + 70);

            expect(Math.abs(okTurn.r - okGreen.r)).toBeLessThanOrEqual(1);
            expect(Math.abs(okTurn.g - okGreen.g)).toBeLessThanOrEqual(1);
            expect(Math.abs(okTurn.b - okGreen.b)).toBeLessThanOrEqual(1);
            expect(Math.abs(okNone.r - okNone.g)).toBeLessThanOrEqual(1);
            expect(Math.abs(okNone.g - okNone.b)).toBeLessThanOrEqual(1);
            expect(Math.abs(okLabG.r - okGreen.r)).toBeLessThanOrEqual(1);
            expect(Math.abs(okLabG.g - okGreen.g)).toBeLessThanOrEqual(1);
            expect(Math.abs(okLabG.b - okGreen.b)).toBeLessThanOrEqual(1);
            expect(srgbCol).toEqual({b: 191, g: 128, r: 64});
            expect(rgbCol).toEqual({b: 138, g: 212, r: 114});
            expect(hexCol).toEqual({b: 138, g: 212, r: 114});

            // PlateDraw.sampleRamp produces distinct multi-hue RGB stops when fed neo-theme-neo-dark oklch tokens
            const okPalette = {
                fiberA: 'color(srgb 0.62 0.82 0.96)',
                fiberB: 'oklch(0.79 0.14 150)',
                fiberC: 'oklch(0.79 0.14 70)',
                fiberD: 'oklch(0.79 0.11 26)',
                fiberE: 'color(srgb 0.72 0.61 0.82)'
            };

            const s0 = PlateDraw.sampleRamp({palette: okPalette, t: 0.0}),
                  s1 = PlateDraw.sampleRamp({palette: okPalette, t: 0.2}),
                  s2 = PlateDraw.sampleRamp({palette: okPalette, t: 0.4}),
                  s3 = PlateDraw.sampleRamp({palette: okPalette, t: 0.6});

            expect(s0.b).toBeGreaterThan(s0.r + 50);
            expect(s1.g).toBeGreaterThan(s1.r + 60);
            expect(s2.r).toBeGreaterThan(s2.b + 120);
            expect(s3.r).toBeGreaterThan(s3.g + 60)
        } finally {
            globalThis.requestAnimationFrame = origRaf;
            Renderer.clearGraph()
        }
    });

    test('7. Integrated Viewport + ViewportController + HopfCanvas + Renderer flow without telemetry RPC ping-pong', async () => {
        // Declarative [isDescriptor] hooks and a11y telemetry/announcer separation
        const cfg = Viewport.config;

        expect(cfg.items.telemetry.role).toBeUndefined();
        expect(cfg.items.announcer.role).toBe('status');
        expect(Object.hasOwn(cfg, 'canvasConfig')).toBe(true);
        expect(Object.hasOwn(cfg, 'controlsConfig')).toBe(true);
        expect(Object.hasOwn(cfg, 'headerConfig')).toBe(true);
        expect(Object.hasOwn(cfg, 'telemetryConfig')).toBe(true);

        // StateProvider formulas keep header subtitle conceptual and disable θ slider strictly on Hopf Link
        const spOnly = Neo.create(ViewportStateProvider);

        expect(spOnly.getData('psiLabel')).toBe('ψ 4D 0°');
        expect(spOnly.getData('thetaLabel')).toBe('θ lat 90°');
        expect(spOnly.getData('thetaDisabled')).toBe(false);
        spOnly.setData({psiDeg: 45, thetaDeg: 112});
        expect(spOnly.getData('psiLabel')).toBe('ψ 4D 45°');
        expect(spOnly.getData('thetaLabel')).toBe('θ lat 112°');
        expect(spOnly.getData('presetSummary')).toContain('3 nested Hopf tori');
        expect(spOnly.getData('presetSummary')).not.toContain('ψ=45°');
        spOnly.setData('preset', 'hopfLink');
        expect(spOnly.getData('thetaDisabled')).toBe(true);
        spOnly.destroy();

        // Integrated Viewport -> Controller -> HopfCanvas -> Renderer wiring
        resetRenderer(1200, 800, 'cliffordTori');

        const domAccess     = Neo.ns('Neo.main.DomAccess', true),
              origApplyBody = domAccess.applyBodyCls;

        domAccess.applyBodyCls = () => {};

        const viewport   = Neo.create(Viewport, {appName: 'HopfFibrationUnitTest', canvasConfig: {rendererImportPath: null}}),
              controller = viewport.controller,
              sp         = viewport.getStateProvider(),
              canvas     = viewport.getReference('canvas');

        let setAnglesCalls = 0;

        // Spy on Renderer.setAngles while bridging HopfCanvas directly to live Renderer singleton
        const origSetAngles = Renderer.setAngles.bind(Renderer);

        Renderer.setAngles = data => {
            setAnglesCalls++;
            return origSetAngles(data)
        };

        // Prevent SharedCanvas.afterSetIsCanvasReady from invoking main-thread Stylesheet addon in unit test
        canvas.readThemeVariables = () => Promise.resolve();
        canvas.canvasRect         = {height: 800, left: 0, top: 0, width: 1200};

        const flush = () => new Promise(resolve => setTimeout(resolve, 0));

        try {
            canvas.isCanvasReady = true;
            await flush();

            const thetaSlider = viewport.getReference('slider-theta');

            // Clifford at ψ=0° shows accurate mid-torus R/r, renders orphan-free flex telemetry items, and keeps θ slider enabled
            const telemetryBar = viewport.getReference('telemetry');

            expect(sp.getData('telemetryText')).toContain('mid\u00a0torus\u00a0R=1.41');
            expect(sp.getData('telemetryText')).toContain('r=1.00');
            expect(telemetryBar.vdom.cn.length).toBeGreaterThanOrEqual(4);
            expect(telemetryBar.vdom.cn.every(item => !item.text.startsWith('·'))).toBe(true);
            expect(thetaSlider.disabled).toBe(false);

            // Flower (non-torus preset) omits R= and r=
            controller.onPresetChange({value: 'hopfFlower'});
            await flush();
            expect(sp.getData('telemetryText')).not.toContain('R=');
            expect(sp.getData('telemetryText')).not.toContain('r=');
            expect(thetaSlider.disabled).toBe(false);

            // Preset switching to Hopf Link disables θ slider and omits torus R/r telemetry
            controller.onPresetChange({value: 'hopfLink'});
            await flush();
            expect(sp.getData('preset')).toBe('hopfLink');
            expect(Renderer.presetId).toBe('hopfLink');
            expect(thetaSlider.disabled).toBe(true);
            expect(sp.getData('telemetryText')).toContain('lk=+1.000000');
            expect(sp.getData('telemetryText')).not.toContain('R=');
            expect(sp.getData('telemetryText')).not.toContain('r=');

            // Clifford at ψ=45° re-enables θ slider, omits Euclidean torus R/r (deformed Dupin cyclide!), and reports unhyphenated 'pole transit'
            controller.onPresetChange({value: 'cliffordTori'});
            await flush();
            expect(thetaSlider.disabled).toBe(false);
            controller.onAngleSliderChange({component: {angleKey: 'psiDeg'}, value: 45});
            await flush();
            expect(sp.getData('telemetryText')).toContain('pole transit');
            expect(sp.getData('telemetryText')).not.toContain('pole-transit');
            expect(sp.getData('telemetryText')).not.toContain('R=');
            expect(sp.getData('telemetryText')).not.toContain('r=');

            // Back to hopfLink for slider / 4D flow / Gesture / reset integration assertions
            controller.onPresetChange({value: 'hopfLink'});
            await flush();

            // User slider mutation flows to Renderer
            setAnglesCalls = 0;
            controller.onAngleSliderChange({component: {angleKey: 'psiDeg'}, value: 45});
            await flush();
            expect(setAnglesCalls).toBe(1);
            expect(Renderer.psiDeg).toBeCloseTo(45, 5);

            // Worker-mutated psiDeg during 4D flow syncs back to StateProvider with ZERO ping-pong setAngles RPC
            controller.onToggleFlow4d();
            await flush();
            expect(Renderer.flow4d).toBe(true);
            expect(canvas.motionTimerId).not.toBeNull();

            setAnglesCalls = 0;
            Renderer.advanceMotion(0.5);
            const advancedPsi = Renderer.psiDeg;
            expect(advancedPsi).toBeGreaterThan(45);

            await canvas.publishTelemetry();
            expect(sp.getData('psiDeg')).toBeCloseTo(advancedPsi, 4);
            expect(setAnglesCalls).toBe(0);

            // Real Neo Gesture payloads (pan:start/move/end, pinch:start/move/end, tap) — canvas-local (x, y)
            const bPlate    = Renderer.plates.bundle,
                  bx        = bPlate.x + bPlate.w * 0.5,
                  by        = bPlate.y + bPlate.h * 0.5,
                  yawBefore = Renderer.cameraYaw,
                  dstBefore = Renderer.cameraDist;

            // Mouse-originated Gesture payloads MUST be ignored so mouse drag never double-fires
            canvas.onGesturePanStart({deltaX: 10, deltaY: 0, phase: 'start', pointerType: 'mouse', x: bx + 10, y: by});
            canvas.onGesturePanMove({deltaX: 40, deltaY: 0, phase: 'move', pointerType: 'mouse', x: bx + 40, y: by});
            await canvas.onGesturePanEnd({phase: 'end', pointerType: 'mouse', x: bx + 40, y: by});
            expect(Renderer.cameraYaw).toBeCloseTo(yawBefore, 10);

            // 1-finger touch pan orbits the 3D bundle cleanly
            canvas.onGesturePanStart({deltaX: 9, deltaY: -3, phase: 'start', pointerType: 'touch', x: bx + 9, y: by - 3});
            canvas.onGesturePanMove({deltaX: 42, deltaY: -14, phase: 'move', pointerType: 'touch', x: bx + 42, y: by - 14});
            await canvas.onGesturePanEnd({phase: 'end', pointerType: 'touch', x: bx + 42, y: by - 14});
            expect(Renderer.cameraYaw).not.toBeCloseTo(yawBefore, 3);

            // 2-finger touch pinch zooms in smoothly when cumulative scale > 1
            canvas.onGesturePinchStart({phase: 'start', pointerType: 'touch', scale: 1.0, x: bx, y: by});
            canvas.onGesturePinchMove({phase: 'move', pointerType: 'touch', scale: 1.25, x: bx, y: by});
            await canvas.onGesturePinchEnd({phase: 'end', pointerType: 'touch', scale: 1.25, x: bx, y: by});
            expect(Renderer.cameraDist).toBeLessThan(dstBefore);

            // Single-finger touch tap on S² in Paint S² mode plants exactly one painted fiber and suppresses trailing mouse compat event
            controller.onTogglePaintMode();
            await flush();
            const sView = SpherePlateDraw.sphereView(Renderer.plates.sphere);
            await canvas.onGestureTap({contactCount: 1, count: 1, pointerType: 'touch', x: sView.cx, y: sView.cy});
            await canvas.onSurfaceDown({button: 0, buttons: 1, clientX: sView.cx, clientY: sView.cy});
            await canvas.onSurfaceUp({button: 0, buttons: 0, clientX: sView.cx, clientY: sView.cy});
            expect(Renderer.paintedCount).toBe(1);
            expect(sp.getData('paintedCount')).toBe(1);

            // Reset restores canonical state & halts motion cleanly
            await controller.onResetClick();
            expect(sp.getData('flow4d')).toBe(false);
            expect(Renderer.flow4d).toBe(false);
            expect(Renderer.psiDeg).toBe(0);
            expect(canvas.motionTimerId).toBeNull()
        } finally {
            domAccess.applyBodyCls = origApplyBody;
            Renderer.setAngles     = origSetAngles;
            canvas.isCanvasReady   = false;
            viewport.destroy();
            expect(canvas.hoverTimerId).toBeFalsy();
            expect(canvas.motionTimerId).toBeFalsy();
            Renderer.clearGraph()
        }
    });

    test('8. Renderer separates pointer contact from drag motion and enforces the 60-fiber Paint S² cap on press', () => {
        resetRenderer(1000, 600, 'cliffordTori');

        const stub    = createStubContext(1000, 600),
              origRaf = globalThis.requestAnimationFrame;

        let rafCalls = 0;

        globalThis.requestAnimationFrame = () => ++rafCalls;

        try {
            Renderer.context = stub.ctx;
            Renderer.updateSize({devicePixelRatio: 1, height: 600, width: 1000});

            // (a) Two separated stationary down/up taps on the bundle plate must NOT jump camera yaw or pitch
            const yawBefore   = Renderer.cameraYaw,
                  pitchBefore = Renderer.cameraPitch;

            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: 500, y: 200});
            Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: 500, y: 200});
            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: 700, y: 300});
            Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: 700, y: 300});

            expect(Renderer.cameraYaw).toBe(yawBefore);
            expect(Renderer.cameraPitch).toBe(pitchBefore);

            // Separated stationary taps on the Left S² globe must NOT spin qR
            const sView    = SpherePlateDraw.sphereView(Renderer.plates.sphere),
                  qRBefore = {...Renderer.qR};

            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: sView.cx - 35, y: sView.cy - 20});
            Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: sView.cx - 35, y: sView.cy - 20});
            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: sView.cx + 40, y: sView.cy + 25});
            Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: sView.cx + 40, y: sView.cy + 25});

            expect(Renderer.qR).toEqual(qRBefore);

            // (b) A real down + move + up drag on the bundle plate orbits smoothly by the actual drag delta
            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: 700, y: 300});
            expect(Renderer.cameraYaw).toBe(yawBefore);
            expect(Renderer.cameraPitch).toBe(pitchBefore);

            Renderer.updateMouseState({buttons: 1, x: 740, y: 280});
            Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: 740, y: 280});

            expect(Renderer.cameraYaw).toBeCloseTo(yawBefore - 40 * 0.0095, 10);
            expect(Renderer.cameraPitch).toBeCloseTo(pitchBefore - 20 * 0.0085, 10);

            // (c) 61 painted presses on S² cap cleanly at MAX_PAINTED_FIBERS (60)
            Renderer.setOptions({paintMode: true});

            for (let i = 0; i < 61; i++) {
                const angle = (i / 61) * Math.PI * 2,
                      r     = sView.radius * (0.2 + 0.5 * ((i % 7) / 7)),
                      px    = sView.cx + Math.cos(angle) * r,
                      py    = sView.cy + Math.sin(angle) * r;

                Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: px, y: py});
                Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: px, y: py})
            }

            expect(Renderer.paintedCount).toBe(Renderer.constructor.MAX_PAINTED_FIBERS);
            expect(Renderer.paintedCount).toBe(60);
            expect(Renderer.sampledFibers.filter(f => f.isPainted)).toHaveLength(60);
            expect(Renderer.dragState).toBeNull()
        } finally {
            globalThis.requestAnimationFrame = origRaf;
            Renderer.clearGraph()
        }
    });

    test('9. Renderer#clearGraph guards active graph ownership on mismatched canvasId/windowId and cleans up on match', () => {
        resetRenderer(1200, 800, 'cliffordTori');

        const stub            = createStubContext(1200, 800),
              origRaf         = globalThis.requestAnimationFrame,
              origCancelFrame = Renderer.cancelFrame.bind(Renderer);

        let cancelCalls = 0,
            rafCalls    = 0;

        globalThis.requestAnimationFrame = () => ++rafCalls;
        Renderer.cancelFrame             = () => {
            cancelCalls++;
            return origCancelFrame()
        };

        try {
            Renderer.set({
                canvasId: 'hopf-canvas-active',
                context : stub.ctx,
                windowId: 'hopf-win-active'
            });
            Renderer.updateSize({devicePixelRatio: 1, height: 800, width: 1200});
            Renderer.render();
            Renderer.set({
                hoverFiberId: 7,
                hoverPlate  : 'bundle'
            });
            Renderer.requestRender();

            const activeAnimId  = Renderer.animationId,
                  segCountStart = Renderer.screenSegments.length;

            expect(activeAnimId).not.toBeNull();
            expect(segCountStart).toBeGreaterThan(0);

            // Mismatched canvasId must NOT cancel the active frame or clear active state
            Renderer.clearGraph({canvasId: 'hopf-canvas-stale', windowId: 'hopf-win-active'});

            expect(cancelCalls).toBe(0);
            expect(Renderer.animationId).toBe(activeAnimId);
            expect(Renderer.context).toBe(stub.ctx);
            expect(Renderer.canvasId).toBe('hopf-canvas-active');
            expect(Renderer.windowId).toBe('hopf-win-active');
            expect(Renderer.hoverFiberId).toBe(7);
            expect(Renderer.hoverPlate).toBe('bundle');
            expect(Renderer.screenSegments).toHaveLength(segCountStart);

            // Active graph can still finish a frame and schedule subsequent frames via requestRender()
            Renderer.render();
            expect(Renderer.animationId).toBeNull();
            const rafBefore = rafCalls;
            Renderer.requestRender();
            expect(rafCalls).toBe(rafBefore + 1);
            expect(Renderer.animationId).not.toBeNull();

            const nextAnimId = Renderer.animationId;

            // Mismatched windowId must NOT cancel the active frame or clear active state
            Renderer.clearGraph({canvasId: 'hopf-canvas-active', windowId: 'hopf-win-stale'});

            expect(cancelCalls).toBe(0);
            expect(Renderer.animationId).toBe(nextAnimId);
            expect(Renderer.context).toBe(stub.ctx);
            expect(Renderer.hoverFiberId).toBe(7);
            expect(Renderer.hoverPlate).toBe('bundle');

            // Matching canvasId + windowId cancels the frame and resets animationId + transient caches cleanly
            Renderer.clearGraph({canvasId: 'hopf-canvas-active', windowId: 'hopf-win-active'});

            expect(cancelCalls).toBe(1);
            expect(Renderer.animationId).toBeNull();
            expect(Renderer.context).toBeNull();
            expect(Renderer.canvasId).toBeNull();
            expect(Renderer.windowId).toBeNull();
            expect(Renderer.hoverFiberId).toBeNull();
            expect(Renderer.hoverPlate).toBeNull();
            expect(Renderer.dragState).toBeNull();
            expect(Renderer.activeStroke).toBeNull();
            expect(Renderer.screenSegments).toEqual([])
        } finally {
            Renderer.cancelFrame             = origCancelFrame;
            globalThis.requestAnimationFrame = origRaf;
            Renderer.clearGraph()
        }
    });

    test('10. BundlePlateDraw hit-tests every drawn pole-transit ray segment and formats exact pole vs finite near-pole radii', () => {
        resetRenderer(1200, 800, 'cliffordTori');

        const stub    = createStubContext(1200, 800),
              origRaf = globalThis.requestAnimationFrame;

        globalThis.requestAnimationFrame = () => 1;

        try {
            Renderer.context = stub.ctx;
            Renderer.updateSize({devicePixelRatio: 1, height: 800, width: 1200});
            Renderer.setAngles({psiDeg: 45});
            Renderer.render();

            const plate         = Renderer.plates.bundle,
                  cam45         = BundlePlateDraw.bundleCamera({plate, state: Renderer}),
                  {segments}    = BundlePlateDraw.collectSegments({cam: cam45, palette: Renderer.getColors(), plate, state: Renderer}),
                  poleFiber     = Renderer.sampledFibers.find(f => !f.closed),
                  poleDrawnSegs = segments.filter(s => s.isPoleTransit);

            expect(poleFiber).toBeDefined();
            expect(poleFiber.geom.radius).toBe(Infinity);
            expect(poleDrawnSegs.length).toBeGreaterThan(20);

            // (a) Derive test points independently from drawn segments (never from screenSegments)
            for (const seg of poleDrawnSegs) {
                const mx = (seg.x0 + seg.x1) * 0.5,
                      my = (seg.y0 + seg.y1) * 0.5;

                if (mx >= plate.x + 1 && mx <= plate.x + plate.w - 1 && my >= plate.y + 31 && my <= plate.y + plate.h - 1) {
                    const hitId = BundlePlateDraw.hitTestFiberSegment({segments: Renderer.screenSegments, x: mx, y: my});

                    expect(hitId).not.toBeNull()
                }
            }

            // Explicitly verify the drawn 38.16 px ray segment midpoint at (977.51, 440.50) hits the pole fiber
            const midRaySeg = poleDrawnSegs.find(s =>
                Math.hypot((s.x0 + s.x1) * 0.5 - 977.51, (s.y0 + s.y1) * 0.5 - 440.50) < 0.2
            );

            expect(midRaySeg).toBeDefined();
            expect(BundlePlateDraw.hitTestFiberSegment({segments: Renderer.screenSegments, x: 977.51, y: 440.50})).toBe(poleFiber.id);

            // (b) Hovering the exact pole ray formats as roundoff-aware straight pole line (never 4161613830167655.50)
            Renderer.updateMouseState({buttons: 0, x: 977.51, y: 440.50});
            expect(Renderer.hoverFiberId).toBe(poleFiber.id);

            const telPole     = Renderer.getTelemetry(),
                  formatParts = data => ViewportController.prototype.buildTelemetryParts.call({constructor: ViewportController}, data),
                  poleHover   = formatParts(telPole).find(part => part.startsWith('hover'));

            expect(telPole.activeInfo?.radius).toBe(Infinity);
            expect(poleHover).toContain('ρ=∞ (pole line)');
            expect(poleHover).not.toMatch(/ρ=\d{10,}/);

            // Defensive formatting check: machine-roundoff overflow passed in telemetry also renders as pole line
            const roundoffHover = formatParts({
                ...telPole,
                activeInfo: {...telPole.activeInfo, radius: 4161613830167655.5}
            }).find(part => part.startsWith('hover'));

            expect(roundoffHover).toContain('ρ=∞ (pole line)');

            // (c) Genuinely finite near-pole fibers (ρ = 100 and ρ = 5000) preserve finite numeric ρ formatting
            for (const targetRho of [100, 5000]) {
                const halfGap = Math.asin(1 / targetRho),
                      bNear   = {x: Math.sin(2 * halfGap), y: 0, z: -Math.cos(2 * halfGap)},
                      bas     = HopfMath.fiberBasis(bNear),
                      geom    = HopfMath.fiberGeometry({A: bas.A, B: bas.B, rClip: HopfMath.R_CLIP_OPEN}),
                      hover   = formatParts({
                          ...telPole,
                          activeInfo: {
                              closed  : geom.closed,
                              id      : 99,
                              m       : geom.m,
                              phiDeg  : 0,
                              radius  : geom.radius,
                              thetaDeg: (Math.PI - 2 * halfGap) / DEG
                          }
                      }).find(part => part.startsWith('hover'));

                expect(Math.abs(geom.radius - targetRho)).toBeLessThan(1e-9);
                expect(hover).toContain(`ρ=${targetRho.toFixed(2)}`);
                expect(hover).not.toContain('∞')
            }
        } finally {
            globalThis.requestAnimationFrame = origRaf;
            Renderer.clearGraph()
        }
    });

    test('11. Eversion badges match actual preset geometry and Clifford rings stay strictly ordered across full θ range', () => {
        resetRenderer(1200, 800, 'hopfLink');

        const origRaf = globalThis.requestAnimationFrame;

        globalThis.requestAnimationFrame = () => 1;

        try {
            // (a) Hopf Link keeps Gauss linking badge across all ψ and never announces Dupin cyclide / Clifford eversion
            for (const psiDeg of [0, 45, 90, 135, 180]) {
                const stub = createStubContext(1200, 800);

                Renderer.context = stub.ctx;
                Renderer.updateSize({devicePixelRatio: 1, height: 800, width: 1200});
                Renderer.setAngles({psiDeg});
                Renderer.render();

                const allTexts = stub.texts.map(t => t.text);

                expect(allTexts.some(t => t.startsWith('Gauss integral lk(F₁, F₂) = +1.000000'))).toBe(true);
                expect(allTexts.some(t => t.includes('Dupin cyclide'))).toBe(false);
                expect(allTexts.some(t => t.includes('Clifford torus everted'))).toBe(false)
            }

            // Non-torus presets never announce Dupin cyclide or Clifford torus eversion
            for (const preset of ['hopfFlower', 'meridians', 'loxodrome']) {
                Renderer.setPreset({preset});

                for (const psiDeg of [45, 90]) {
                    const stub = createStubContext(1200, 800);

                    Renderer.context = stub.ctx;
                    Renderer.updateSize({devicePixelRatio: 1, height: 800, width: 1200});
                    Renderer.setAngles({psiDeg});
                    Renderer.render();

                    const allTexts = stub.texts.map(t => t.text);

                    expect(allTexts.some(t => t.includes('Dupin cyclide'))).toBe(false);
                    expect(allTexts.some(t => t.includes('Clifford torus everted'))).toBe(false)
                }
            }

            // Torus presets (cliffordTori, villarceauRibbon) announce accurate eversion badges at θ = 90°
            for (const preset of ['cliffordTori', 'villarceauRibbon']) {
                Renderer.setPreset({preset});

                const stub45 = createStubContext(1200, 800);
                Renderer.context = stub45.ctx;
                Renderer.updateSize({devicePixelRatio: 1, height: 800, width: 1200});
                Renderer.setAngles({psiDeg: 45, thetaDeg: 90});
                Renderer.render();
                expect(stub45.texts.some(t => t.text === 'Dupin cyclide · pole transit (ψ = 45°)')).toBe(true);

                const stub90 = createStubContext(1200, 800);
                Renderer.context = stub90.ctx;
                Renderer.setAngles({psiDeg: 90, thetaDeg: 90});
                Renderer.render();
                expect(stub90.texts.some(t => t.text === 'Clifford torus everted inside-out (ψ = 90°)')).toBe(true)
            }

            // Non-equatorial Clifford preset at ψ = 90° reports Hopf torus inversion rather than Clifford self-eversion
            const stub60 = createStubContext(1200, 800);
            Renderer.setPreset({preset: 'cliffordTori'});
            Renderer.context = stub60.ctx;
            Renderer.updateSize({devicePixelRatio: 1, height: 800, width: 1200});
            Renderer.setAngles({psiDeg: 90, thetaDeg: 60});
            Renderer.render();
            expect(stub60.texts.some(t => t.text === 'Hopf torus inverted (ψ = 90°)')).toBe(true);
            expect(stub60.texts.some(t => t.text.includes('Clifford torus everted'))).toBe(false);

            // (b) Sweep the ENTIRE accepted θ slider range [THETA_MIN, THETA_MAX] verifying 3 strictly distinct ordered Clifford rings
            let prevRings = null;

            for (let thetaDeg = HopfMath.THETA_MIN; thetaDeg <= HopfMath.THETA_MAX; thetaDeg++) {
                const spec       = HopfMath.buildPresetFibers({presetId: 'cliffordTori', thetaDeg}),
                      ringAngles = spec.baseCurves.map(curve => HopfMath.pointToSpherical(curve.points[0]).theta / DEG);

                expect(ringAngles).toHaveLength(3);
                expect(ringAngles[0]).toBeGreaterThan(0);
                expect(ringAngles[1]).toBeCloseTo(thetaDeg, 10);
                expect(ringAngles[2]).toBeLessThan(180);
                expect(ringAngles[1] - ringAngles[0]).toBeGreaterThanOrEqual(10 - 1e-9);
                expect(ringAngles[2] - ringAngles[1]).toBeGreaterThanOrEqual(10 - 1e-9);

                if (prevRings) {
                    expect(ringAngles[0]).toBeGreaterThan(prevRings[0]);
                    expect(ringAngles[1]).toBeGreaterThan(prevRings[1]);
                    expect(ringAngles[2]).toBeGreaterThan(prevRings[2])
                }

                prevRings = ringAngles
            }

            // Explicit boundary & previously-collapsing angles (18°, 22°, 90°, 148°, 156°)
            const rings22  = HopfMath.cliffordRingAngles(22),
                  rings90  = HopfMath.cliffordRingAngles(90),
                  rings148 = HopfMath.cliffordRingAngles(148);

            expect(rings22[0]).toBeLessThan(rings22[1] - 10);
            expect(rings22[1]).toBe(22);
            expect(rings22[2]).toBe(56);

            expect(rings90).toEqual([46, 90, 124]);

            expect(rings148[0]).toBe(104);
            expect(rings148[1]).toBe(148);
            expect(rings148[2]).toBeGreaterThan(rings148[1] + 10)
        } finally {
            globalThis.requestAnimationFrame = origRaf;
            Renderer.clearGraph()
        }
    });

    test('12. Gauss linking quadrature meets |lk - 1| < 1e-10 unrounded down to minimum admitted link separation (0.06)', () => {
        resetRenderer(1200, 800, 'hopfLink');

        try {
            // (a) Exact 1200×800 drag of F₂ from (363.38, 415.12) to (130, 306) near chord 0.0603161351
            const sView = SpherePlateDraw.sphereView(Renderer.plates.sphere),
                  f2Pos = SpherePlateDraw.projectPoint({b: Renderer.sampledFibers[1].b, mR: Renderer.baseMatrix, view: sView});

            Renderer.updateMouseState({button: 0, buttons: 1, down: true, x: f2Pos.x, y: f2Pos.y});
            Renderer.updateMouseState({buttons: 1, x: 130, y: 306});
            Renderer.updateMouseState({button: 0, buttons: 0, up: true, x: 130, y: 306});

            const dragChord = Quaternion.vec3Norm(Quaternion.vec3Sub(Renderer.linkPoints[0], Renderer.linkPoints[1]));

            expect(dragChord).toBeGreaterThan(HopfMath.MIN_LINK_CHORD);
            expect(dragChord).toBeLessThan(0.062);
            expect(Math.abs(Renderer.linkingNumber - 1)).toBeLessThan(1e-10);

            // (b) Direct quadrature sweep at chords 0.0603161351, 0.0601, and 0.06 across S² orientations (unrounded + fast)
            const configs = [
                {b1: HopfMath.DEFAULT_LINK_POINTS[0], dir: Quaternion.vec3Sub(HopfMath.DEFAULT_LINK_POINTS[1], HopfMath.DEFAULT_LINK_POINTS[0])},
                {b1: {x: 1, y: 0, z: 0}, dir: {x: 0, y: 1, z: 0}},
                {b1: HopfMath.sphericalToPoint({phi: 0.3, theta: 128 * DEG}), dir: {x: 0, y: 0, z: 1}},
                {b1: {x: 0, y: 0, z: -1}, dir: {x: 1, y: 0, z: 0}}
            ];

            const tStart = performance.now();

            for (const cfg of configs) {
                const b1   = Quaternion.vec3Normalize(cfg.b1),
                      dot  = Quaternion.vec3Dot(cfg.dir, b1),
                      tang = Quaternion.vec3Normalize({
                          x: cfg.dir.x - dot * b1.x,
                          y: cfg.dir.y - dot * b1.y,
                          z: cfg.dir.z - dot * b1.z
                      });

                for (const chord of [0.0603161351, 0.0601, HopfMath.MIN_LINK_CHORD]) {
                    const ang = 2 * Math.asin(chord * 0.5),
                          b2  = {
                              x: Math.cos(ang) * b1.x + Math.sin(ang) * tang.x,
                              y: Math.cos(ang) * b1.y + Math.sin(ang) * tang.y,
                              z: Math.cos(ang) * b1.z + Math.sin(ang) * tang.z
                          },
                          lk  = HopfMath.gaussLinkingNumber({
                              basis1: HopfMath.fiberBasis(b1),
                              basis2: HopfMath.fiberBasis(b2)
                          });

                    expect(Math.abs(lk - 1)).toBeLessThan(1e-10)
                }
            }

            const elapsedMs = performance.now() - tStart;

            expect(elapsedMs).toBeLessThan(2000)
        } finally {
            Renderer.clearGraph()
        }
    })
});
