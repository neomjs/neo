/**
 * @file test/playwright/unit/examples/component/modularTorus/ModularSurface.spec.mjs
 * @summary Mathematical falsifier suite verifying SL(2, Z) systole & length-spectrum invariance, strict
 * Gauss–Lagrange reduction into F_strict, Dirichlet–Voronoi unit-area symmetry, hexagonal systole supremum,
 * exact quadratic-irrational periodic geodesic closure & Katok geometric codes via stepAndFold, Ford circle
 * Farey tangency, and deep pi-cusp excursions without run-length truncation.
 */

import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {
        isMounted        : () => true,
        name             : 'ModularTorusSurfaceMathTest',
        vnodeInitialising: false
    },
    neoConfig: {
        unitTestMode: true
    }
});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import ModularSurface from '../../../../../../examples/component/modularTorus/ModularSurface.mjs';

const PHI = (1 + Math.sqrt(5)) * 0.5;

const hyperbolicDistance = (z1, z2) => {
    const dx  = z1.x - z2.x,
          dy  = z1.y - z2.y,
          arg = 1 + (dx * dx + dy * dy) / (2 * z1.y * z2.y);

    return Math.acosh(Math.max(1, arg))
};

const periodicFromMatrix = ({p, q, r, s}) => {
    const tr      = Math.abs(p + s),
          period  = 2 * Math.acosh(tr * 0.5),
          disc    = Math.sqrt((p - s) * (p - s) + 4 * q * r),
          sign    = (p + s) >= 0 ? 1 : -1,
          uPlus   = ((p - s) + sign * disc) / (2 * r),
          uMinus  = ((p - s) - sign * disc) / (2 * r),
          cx      = 0.5 * (uPlus + uMinus),
          rad     = 0.5 * Math.abs(uPlus - uMinus),
          tauApex = {x: cx, y: rad},
          alpha0  = uPlus > uMinus ? 0 : Math.PI,
          rawB    = ModularSurface.applyGeodesicFlow(ModularSurface.basisFromTauAndAngle(tauApex, alpha0), 0.13),
          red     = ModularSurface.gaussLagrangeReduce(rawB);

    return {
        alpha: ModularSurface.tangentFromBasis(red.reduced),
        basis: red.reduced,
        period,
        tau  : red.tau,
        uMinus,
        uPlus
    }
};

/**
 * Drives the same single-step primitive `ModularSurface.stepAndFold` + `recordGeometricEvents` used by `Renderer.advanceFlow`.
 */
const traceWithStepAndFold = ({startBasis, stepSize=0.04, totalTime}) => {
    let cur            = ModularSurface.gaussLagrangeReduce(startBasis).reduced,
        tau            = ModularSurface.tauFromBasis(cur),
        events         = [],
        runs           = [],
        maxHeight      = tau.y,
        inCusp         = tau.y > ModularSurface.CUSP_HEIGHT,
        cuspExcursions = inCusp ? 1 : 0,
        steps          = Math.max(1, Math.ceil(Math.abs(totalTime) / stepSize)),
        dt             = totalTime / steps;

    for (let i = 0; i < steps; i++) {
        const step = ModularSurface.stepAndFold(cur, dt);

        if (step.events.length > 0) {
            events.push(...step.events);
            ModularSurface.recordGeometricEvents({events: step.events, maxRuns: 0, runs})
        }

        cur = step.basis;
        tau = step.tau;

        if (tau.y > maxHeight) {
            maxHeight = tau.y
        }

        const nowCusp = tau.y > ModularSurface.CUSP_HEIGHT;

        if (nowCusp && !inCusp) {
            cuspExcursions++
        }

        inCusp = nowCusp
    }

    return {
        cuspExcursions,
        endBasis     : cur,
        events,
        geometricRuns: runs.map(r => r.count),
        maxHeight
    }
};

test.describe('Neo.examples.component.modularTorus.ModularSurface', () => {
    test('SL(2, Z) action leaves reduced modulus, systole, and top-10 saddle length spectrum strictly invariant', () => {
        const samples = [
            {x:  0.0,   y: 1.0},
            {x:  0.5,   y: Math.sqrt(3) * 0.5},
            {x: -0.5,   y: Math.sqrt(3) * 0.5},
            {x:  0.23,  y: 1.41},
            {x: -0.37,  y: 0.94},
            {x:  0.12,  y: 2.85},
            {x:  1.73,  y: 0.42},
            {x: -2.18,  y: 0.31},
            {x:  0.499, y: 0.87},
            {x: -0.499, y: 1.15},
            {x:  0.0,   y: 0.35},
            {x:  0.31,  y: 1.02}
        ];

        // Composite SL(2, Z) generators & words: T, T^{-1}, S, TS, T^3 S T^{-2}, A = [[2,1],[1,1]]
        const words = [
            {p: 1, q:  1, r: 0, s:  1}, // T
            {p: 1, q: -1, r: 0, s:  1}, // T^{-1}
            {p: 0, q: -1, r: 1, s:  0}, // S
            {p: 1, q: -1, r: 1, s:  0}, // T S
            {p: 3, q: -7, r: 1, s: -2}, // T^3 S T^{-2}
            {p: 2, q:  1, r: 1, s:  1}  // Golden hyperbolic matrix A
        ];

        for (const tau of samples) {
            const
                base    = ModularSurface.basisFromTau(tau),
                baseRed = ModularSurface.gaussLagrangeReduce(base),
                baseSys = ModularSurface.systole(base),
                baseLen = ModularSurface.shortestSaddleConnections(base, {limit: 10, searchBound: 5}).map(item => item.length);

            // Strict fundamental domain bounds on reduced modulus
            expect(ModularSurface.det(baseRed.reduced)).toBeCloseTo(1, 11);
            expect(baseRed.tau.x).toBeGreaterThan(-0.5 - 1e-10);
            expect(baseRed.tau.x).toBeLessThanOrEqual(0.5 + 1e-10);
            expect(Math.hypot(baseRed.tau.x, baseRed.tau.y)).toBeGreaterThanOrEqual(1 - 1e-10);
            expect(baseSys.length).toBeCloseTo(1 / Math.sqrt(baseRed.tau.y), 11);

            // Brute-force lattice check over |p|,|q| <= 6 confirms no shorter nonzero vector exists
            for (let p = -6; p <= 6; p++) {
                for (let q = -6; q <= 6; q++) {
                    if (p === 0 && q === 0) {
                        continue
                    }

                    const len = Math.hypot(
                        p * baseRed.reduced.a + q * baseRed.reduced.b,
                        p * baseRed.reduced.c + q * baseRed.reduced.d
                    );

                    expect(len).toBeGreaterThanOrEqual(baseSys.length - 1e-10)
                }
            }

            // Left SO(2) rotation leaves tau(B) invariant
            const rotated = ModularSurface.basisFromTauAndAngle(tau, 1.2345);
            const rotTau  = ModularSurface.tauFromBasis(rotated);
            expect(rotTau.x).toBeCloseTo(tau.x, 11);
            expect(rotTau.y).toBeCloseTo(tau.y, 11);

            // Every SL(2, Z) word preserves reduced modulus, systole, and sorted top-10 length spectrum
            for (const gamma of words) {
                const
                    transformed = ModularSurface.applySL2Z(base, gamma),
                    mobiusTau   = ModularSurface.mobiusApply(gamma, tau),
                    directTau   = ModularSurface.tauFromBasis(transformed),
                    transRed    = ModularSurface.gaussLagrangeReduce(transformed),
                    transSys    = ModularSurface.systole(transformed),
                    transLen    = ModularSurface.shortestSaddleConnections(transformed, {limit: 10, searchBound: 5}).map(item => item.length);

                expect(directTau.x).toBeCloseTo(mobiusTau.x, 10);
                expect(directTau.y).toBeCloseTo(mobiusTau.y, 10);
                expect(ModularSurface.det(transRed.reduced)).toBeCloseTo(1, 11);
                expect(transRed.tau.x).toBeCloseTo(baseRed.tau.x, 10);
                expect(transRed.tau.y).toBeCloseTo(baseRed.tau.y, 10);
                expect(transSys.length).toBeCloseTo(baseSys.length, 11);

                for (let k = 0; k < baseLen.length; k++) {
                    expect(transLen[k]).toBeCloseTo(baseLen[k], 10)
                }
            }
        }
    });

    test('Dirichlet–Voronoi cells have unit area, central symmetry, inscribed systole disk, and hexagonal supremum', () => {
        const cases = [
            {expectedSides: 4, tau: {x: 0,    y: 1.0}},
            {expectedSides: 4, tau: {x: 0,    y: 1.85}},
            {expectedSides: 6, tau: {x: 0.5,  y: Math.sqrt(3) * 0.5}},
            {expectedSides: 6, tau: {x: 0.28, y: 1.32}},
            {expectedSides: 6, tau: {x: -0.35, y: 1.11}}
        ];

        for (const item of cases) {
            const
                basis = ModularSurface.basisFromTau(item.tau),
                cell  = ModularSurface.dirichletVoronoiCell(basis),
                sys   = ModularSurface.systole(basis),
                n     = cell.vertices.length;

            expect(n).toBe(item.expectedSides);
            expect(cell.area).toBeCloseTo(1, 9);
            expect(cell.radius).toBeCloseTo(sys.length * 0.5, 11);

            // Central symmetry v_k = -v_{k + n/2} and every vertex distance >= ell_1 / 2
            let minMidpointDist = Infinity;

            for (let k = 0; k < n; k++) {
                const
                    v   = cell.vertices[k],
                    opp = cell.vertices[(k + n / 2) % n],
                    nxt = cell.vertices[(k + 1) % n],
                    mid = Math.hypot((v.x + nxt.x) * 0.5, (v.y + nxt.y) * 0.5);

                expect(v.x + opp.x).toBeCloseTo(0, 9);
                expect(v.y + opp.y).toBeCloseTo(0, 9);
                expect(Math.hypot(v.x, v.y)).toBeGreaterThanOrEqual(cell.radius - 1e-9);

                if (mid < minMidpointDist) {
                    minMidpointDist = mid
                }
            }

            // Inscribed systole circle touches the closest Voronoi edge midpoint exactly
            expect(minMidpointDist).toBeCloseTo(cell.radius, 9)
        }

        // Hexagonal supremum: ell_1(e^{i pi/3}) = (4/3)^{1/4} with multiplicity 3 > ell_1(i) = 1 with multiplicity 2
        const
            hexSys = ModularSurface.systole(ModularSurface.basisFromTau({x: 0.5, y: Math.sqrt(3) * 0.5})),
            sqSys  = ModularSurface.systole(ModularSurface.basisFromTau({x: 0,   y: 1.0}));

        expect(hexSys.length).toBeCloseTo(Math.pow(4 / 3, 0.25), 11);
        expect(hexSys.multiplicity).toBe(3);
        expect(sqSys.length).toBeCloseTo(1, 11);
        expect(sqSys.multiplicity).toBe(2);
        expect(hexSys.length).toBeGreaterThan(sqSys.length)
    });

    test('Golden Geodesic and secondary quadratic irrational close at exact hyperbolic period with exact Katok geometric codes', () => {
        // 1. Golden Geodesic: A = [[2,1],[1,1]], L = 4 ln(phi), geometric code R -> S -> L -> S ([1, 1])
        const
            golden = ModularSurface.getPreset('golden'),
            b0     = ModularSurface.basisFromTauAndAngle(golden.tau, golden.alpha),
            L      = 4 * Math.log(PHI),
            bL     = ModularSurface.applyGeodesicFlow(b0, L),
            tau0   = ModularSurface.tauFromBasis(b0),
            tauL   = ModularSurface.tauFromBasis(bL),
            redL   = ModularSurface.gaussLagrangeReduce(bL);

        // Unreduced hyperbolic arc length equals L exactly
        expect(hyperbolicDistance(tau0, tauL)).toBeCloseTo(L, 10);

        // B_0^{-1} g_L B_0 is an integer unimodular matrix in SL(2, Z)
        const invB0 = {a: b0.d, b: -b0.b, c: -b0.c, d: b0.a};
        const mon   = {
            a: invB0.a * bL.a + invB0.b * bL.c,
            b: invB0.a * bL.b + invB0.b * bL.d,
            c: invB0.c * bL.a + invB0.d * bL.c,
            d: invB0.c * bL.b + invB0.d * bL.d
        };

        expect(mon.a).toBeCloseTo(1, 10);
        expect(mon.b).toBeCloseTo(1, 10);
        expect(mon.c).toBeCloseTo(1, 10);
        expect(mon.d).toBeCloseTo(2, 10);

        // Reduced endpoint and reduced tangent angle match the start identically
        expect(redL.tau.x).toBeCloseTo(golden.tau.x, 10);
        expect(redL.tau.y).toBeCloseTo(golden.tau.y, 10);
        expect(ModularSurface.tangentFromBasis(redL.reduced)).toBeCloseTo(golden.alpha, 10);

        // Folded trace across one full period L emits exact R, S, L, S -> geometric code [1, 1]
        const trace = traceWithStepAndFold({startBasis: b0, stepSize: 0.01, totalTime: L});
        expect(trace.events.map(e => e.dir)).toEqual(['R', 'S', 'L', 'S']);
        expect(trace.geometricRuns).toEqual([1, 1]);

        // 2. Secondary quadratic irrational: M_{2,3} = T^2 S T^{-3} S^{-1} = [[7,2],[3,1]] (tr = 8, L = 2 acosh(4))
        const
            m23    = periodicFromMatrix({p: 7, q: 2, r: 3, s: 1}),
            m23End = ModularSurface.gaussLagrangeReduce(ModularSurface.applyGeodesicFlow(m23.basis, m23.period)),
            m23Tr  = traceWithStepAndFold({startBasis: m23.basis, stepSize: 0.005, totalTime: m23.period});

        expect(m23.period).toBeCloseTo(2 * Math.acosh(4), 10);
        expect(m23End.tau.x).toBeCloseTo(m23.tau.x, 9);
        expect(m23End.tau.y).toBeCloseTo(m23.tau.y, 9);
        expect(ModularSurface.tangentFromBasis(m23End.reduced)).toBeCloseTo(m23.alpha, 9);

        const count = (arr, dir) => arr.reduce((sum, ev) => sum + (ev.dir === dir ? ev.count : 0), 0);
        expect(count(m23Tr.events, 'R')).toBe(2);
        expect(count(m23Tr.events, 'L')).toBe(3);
        expect(count(m23Tr.events, 'S')).toBe(2);

        // 3. Modular relation (ST)^3 = I check: C_5 = [[6,5],[1,1]] = T^{-1}(T^7 S)T closes at L = 2 acosh(7/2) with R^7 S
        const
            c5    = periodicFromMatrix({p: 6, q: 5, r: 1, s: 1}),
            c5End = ModularSurface.gaussLagrangeReduce(ModularSurface.applyGeodesicFlow(c5.basis, c5.period)),
            c5Tr  = traceWithStepAndFold({startBasis: c5.basis, stepSize: 0.005, totalTime: c5.period});

        expect(c5.period).toBeCloseTo(2 * Math.acosh(3.5), 10);
        expect(c5End.tau.x).toBeCloseTo(c5.tau.x, 9);
        expect(c5End.tau.y).toBeCloseTo(c5.tau.y, 9);
        expect(ModularSurface.tangentFromBasis(c5End.reduced)).toBeCloseTo(c5.alpha, 9);
        expect(count(c5Tr.events, 'R')).toBe(7);
        expect(count(c5Tr.events, 'S')).toBe(1)
    });

    test('Ford circles satisfy exact Farey tangency and pi-cusp preset reaches deep excursion and systole pinch', () => {
        const circles = ModularSurface.fordCircles({maxQ: 8, xMax: 1.5, xMin: -1.5});
        const find    = (p, q) => circles.find(c => c.p === p && c.q === q);

        // Adjacent Farey pairs |p1 q2 - p2 q1| = 1 are externally tangent: dist(centers) = r1 + r2
        const adjacentPairs = [
            [[0, 1], [1, 1]],
            [[0, 1], [1, 2]],
            [[1, 2], [1, 3]],
            [[1, 3], [2, 5]],
            [[-1, 2], [-1, 3]]
        ];

        for (const [[p1, q1], [p2, q2]] of adjacentPairs) {
            const
                c1   = find(p1, q1),
                c2   = find(p2, q2),
                dist = Math.hypot(c1.cx - c2.cx, c1.cy - c2.cy);

            expect(c1).toBeTruthy();
            expect(c2).toBeTruthy();
            expect(dist).toBeCloseTo(c1.r + c2.r, 11)
        }

        // Non-adjacent pair (0/1 and 2/3, |0*3 - 2*1| = 2 > 1) is strictly separated
        const
            cA = find(0, 1),
            cB = find(2, 3);

        expect(Math.hypot(cA.cx - cB.cx, cA.cy - cB.cy)).toBeGreaterThan(cA.r + cB.r + 1e-4);

        // pi-cusp preset climbs cleanly above y > 3.5 on arch 1, reaches deep 294-run arch without 64-symbol truncation
        const
            cusp  = ModularSurface.getPreset('cusp'),
            cuspB = ModularSurface.basisFromTauAndAngle(cusp.tau, cusp.alpha),
            trace = traceWithStepAndFold({startBasis: cuspB, stepSize: 0.02, totalTime: 22.0});

        expect(trace.maxHeight).toBeGreaterThan(100);
        expect(trace.cuspExcursions).toBeGreaterThanOrEqual(3);
        expect(1 / Math.sqrt(trace.maxHeight)).toBeLessThan(0.1);
        expect(trace.geometricRuns.slice(0, 3)).toEqual([7, 16, 294])
    })
});
