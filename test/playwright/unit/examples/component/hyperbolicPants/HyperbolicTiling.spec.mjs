/**
 * @file test/playwright/unit/examples/component/hyperbolicPants/HyperbolicTiling.spec.mjs
 * @summary Verifies the free-product Coxeter reflection tiling, smooth continuous basepoint & projection
 * across H_1^+ cup H_1^-, exact critical spiraling rays to dD, and exact correspondence between dual
 * folded/unfolded ray shooting and every Mirzakhani–McShane partition threshold across all presets.
 */

import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {
        isMounted        : () => true,
        name             : 'HyperbolicPantsTilingTest',
        vnodeInitialising: false
    },
    neoConfig: {
        unitTestMode: true
    }
});

import {expect, test}   from '@playwright/test';
import Neo              from '../../../../../../src/Neo.mjs';
import * as core        from '../../../../../../src/core/_export.mjs';
import HyperbolicTiling from '../../../../../../examples/component/hyperbolicPants/HyperbolicTiling.mjs';
import PantsMath        from '../../../../../../examples/component/hyperbolicPants/PantsMath.mjs';

test.describe('Neo.examples.component.hyperbolicPants.HyperbolicTiling', () => {
    test('buildTiling generates unique alternating-sheet Coxeter tiles respecting depth and tile budgets', () => {
        const hex   = PantsMath.buildHexagon({l1: 2.0, l2: 2.0, l3: 2.0});
        const tiles = HyperbolicTiling.buildTiling({hexagon: hex, maxDepth: 5, maxTiles: 120});

        expect(tiles.length).toBeGreaterThan(10);
        expect(tiles.length).toBeLessThanOrEqual(120);
        expect(tiles[0].depth).toBe(0);
        expect(tiles[0].sheet).toBe(1);

        // Depth-1 tiles are the 3 immediate seam reflections on sheet -1
        const depth1 = tiles.filter(t => t.depth === 1);
        expect(depth1).toHaveLength(3);
        expect(depth1.every(t => t.sheet === -1)).toBe(true);

        // Every tile has a distinct boosted orthocenter W * [1, 0, 0] and alternating sheet parity (-1)^depth
        const centers = new Set();
        for (const tile of tiles) {
            expect(tile.sheet).toBe(tile.depth % 2 === 0 ? 1 : -1);
            const ctr = PantsMath.minkowskiToDisk(PantsMath.mulMat3Vec(tile.W, [1, 0, 0]));
            const key = `${ctr.x.toFixed(5)},${ctr.y.toFixed(5)}`;
            expect(centers.has(key)).toBe(false);
            centers.add(key)
        }
    });

    test('pointAndFrameOnCuff1 and projectPointToCuff1 stay smooth and exact across H_1^+ cup H_1^-', () => {
        const hex = PantsMath.buildHexagon({l1: 2.6, l2: 0.8, l3: 3.4});
        const eps = 1e-6;

        // Smooth continuity across the seam vertex v_1 at x = h_1
        const left  = HyperbolicTiling.pointAndFrameOnCuff1({hexagon: hex, x: hex.h1 - eps});
        const right = HyperbolicTiling.pointAndFrameOnCuff1({hexagon: hex, x: hex.h1 + eps});

        expect(left.sheet).toBe(1);
        expect(right.sheet).toBe(-1);
        expect(Math.hypot(left.diskPoint.x - right.diskPoint.x, left.diskPoint.y - right.diskPoint.y)).toBeLessThan(1e-5);

        // Orthogonal projection recovers x to 1e-11 for points perturbed off cuff beta_1 on both sheets
        for (const frac of [0.05, 0.25, 0.48, 0.52, 0.75, 0.95]) {
            const x     = frac * hex.l1;
            const frame = HyperbolicTiling.pointAndFrameOnCuff1({hexagon: hex, x});

            // W maps folded point back onto unfolded point identically
            const mapped = PantsMath.mulMat3Vec(frame.W, frame.foldedPoint);
            expect(mapped[0]).toBeCloseTo(frame.unfoldedPoint[0], 11);
            expect(mapped[1]).toBeCloseTo(frame.unfoldedPoint[1], 11);
            expect(mapped[2]).toBeCloseTo(frame.unfoldedPoint[2], 11);

            const off       = PantsMath.linComb({a: frame.unfoldedPoint, b: frame.unfoldedNormal, ca: Math.cosh(0.35), cb: Math.sinh(0.35)});
            const recovered = HyperbolicTiling.projectPointToCuff1({hexagon: hex, pointDisk: PantsMath.minkowskiToDisk(off)});
            expect(recovered).toBeCloseTo(x, 11)
        }
    });

    test('shootRay reproduces every exact Mirzakhani–McShane fate transition across all 4 presets', () => {
        const eps = 2e-4;

        for (const preset of PantsMath.presets) {
            const hex  = PantsMath.buildHexagon({l1: preset.l1, l2: preset.l2, l3: preset.l3});
            const part = PantsMath.mirzakhaniPartition({l1: preset.l1, l2: preset.l2, l3: preset.l3});
            const a    = part.anatomy;

            // Front sheet H_1^+ thresholds: ub3, uSelfL, uOrtho, uSelfR, ua2
            expect(HyperbolicTiling.shootRay({hexagon: hex, x: a.ub3 - eps}).fate).toBe('cuff3');
            expect(HyperbolicTiling.shootRay({hexagon: hex, x: a.ub3 + eps}).fate).toBe('self');
            expect(HyperbolicTiling.shootRay({hexagon: hex, x: a.uSelfL - eps}).fate).toBe('self');
            expect(HyperbolicTiling.shootRay({hexagon: hex, x: a.uSelfL + eps}).fate).toBe('cuff1');
            expect(HyperbolicTiling.shootRay({hexagon: hex, x: a.uSelfR - eps}).fate).toBe('cuff1');
            expect(HyperbolicTiling.shootRay({hexagon: hex, x: a.uSelfR + eps}).fate).toBe('self');
            expect(HyperbolicTiling.shootRay({hexagon: hex, x: a.ua2 - eps}).fate).toBe('self');
            expect(HyperbolicTiling.shootRay({hexagon: hex, x: a.ua2 + eps}).fate).toBe('cuff2');

            // Exact altitude A_1 at uOrtho crosses S_23 once and returns cleanly to beta_1 with length 2 * len(A_1)
            const orthoRay = HyperbolicTiling.shootRay({hexagon: hex, x: a.uOrtho});
            expect(orthoRay.fate).toBe('cuff1');
            expect(orthoRay.crossings).toBe(1);
            expect(orthoRay.totalLength).toBeCloseTo(2 * hex.altitudes[0].length, 9);

            // Mirror back-sheet H_1^- thresholds
            expect(HyperbolicTiling.shootRay({hexagon: hex, x: hex.l1 - a.ua2 - eps}).fate).toBe('cuff2');
            expect(HyperbolicTiling.shootRay({hexagon: hex, x: hex.l1 - a.ua2 + eps}).fate).toBe('self');
            expect(HyperbolicTiling.shootRay({hexagon: hex, x: hex.l1 - a.uOrtho}).fate).toBe('cuff1');
            expect(HyperbolicTiling.shootRay({hexagon: hex, x: hex.l1 - a.ub3 - eps}).fate).toBe('self');
            expect(HyperbolicTiling.shootRay({hexagon: hex, x: hex.l1 - a.ub3 + eps}).fate).toBe('cuff3');

            // Verify unfolded segment continuity and exact self-intersection marker on a lasso ray
            const lassoRay = HyperbolicTiling.shootRay({hexagon: hex, x: (a.ub3 + a.uSelfL) * 0.5});
            expect(lassoRay.fate).toBe('self');
            expect(lassoRay.selfPointDisk).toBeTruthy();

            let   sumFold = 0, sumUnfold = 0;
            const uNorm0  = PantsMath.normSpace(PantsMath.mCross(lassoRay.unfoldedSegments[0].p, lassoRay.unfoldedSegments[0].q));
            for (let i = 0; i < lassoRay.unfoldedSegments.length; i++) {
                const uSeg = lassoRay.unfoldedSegments[i];
                const fSeg = lassoRay.foldedSegments[i];

                sumFold   += fSeg.length;
                sumUnfold += uSeg.length;

                // Unfolded ray collinearity: every unfolded endpoint stays on the initial geodesic plane (< 1e-11)
                expect(Math.abs(PantsMath.mDot(uSeg.p, uNorm0))).toBeLessThan(1e-11);
                expect(Math.abs(PantsMath.mDot(uSeg.q, uNorm0))).toBeLessThan(1e-11);

                if (i > 0) {
                    const prevQ = lassoRay.unfoldedSegments[i - 1].q;
                    expect(Math.hypot(prevQ[0] - uSeg.p[0], prevQ[1] - uSeg.p[1], prevQ[2] - uSeg.p[2])).toBeLessThan(1e-11)
                }
            }
            expect(sumFold).toBeCloseTo(lassoRay.totalLength, 11);
            expect(sumUnfold).toBeCloseTo(lassoRay.totalLength, 11)
        }
    });

    test('uniform Monte Carlo ray sampling agrees with analytical Mirzakhani–McShane measures (D, B_2, B_3)', () => {
        const hex  = PantsMath.buildHexagon({l1: 2.6, l2: 0.8, l3: 3.4});
        const part = PantsMath.mirzakhaniPartition({l1: 2.6, l2: 0.8, l3: 3.4});
        const n    = 240;
        let   cD   = 0, cB2 = 0, cB3 = 0;

        for (let i = 0; i < n; i++) {
            const x    = ((i + 0.5) / n) * hex.l1;
            const fate = HyperbolicTiling.shootRay({hexagon: hex, x}).fate;

            if (fate === 'cuff2') cB2++;
            else if (fate === 'cuff3') cB3++;
            else if (fate === 'cuff1' || fate === 'self') cD++
        }

        expect(Math.abs((cD  / n) * hex.l1 - part.D)).toBeLessThan(0.04);
        expect(Math.abs((cB2 / n) * hex.l1 - part.B2)).toBeLessThan(0.04);
        expect(Math.abs((cB3 / n) * hex.l1 - part.B3)).toBeLessThan(0.04)
    });

    test('aimed rays match independent upper-half-plane fate and totalLength references across sheets', () => {
        // Independent half-plane reference fates & lengths exercising front/back sheet crossings and earliest self-intersection
        for (const [[l1, l2, l3], x, theta, fate, length] of [
            [[2, 2, 2], 0.13, -1.2, 'cuff1', 5.1387],
            [[0.6, 2.4, 2.4], 0.04, -1.3, 'self', 8.9584],
            [[2.6, 0.8, 3.4], 0.35, 1.1, 'self', 6.3857],
            [[4, 1, 1.2], 3.47, 1.3, 'self', 4.2750],
            [[5, 0.4, 0.4], 3.17, 1.3, 'cuff3', 5.0724],
            [[1, 0.6, 1], 0.15, -1.3, 'self', 5.1078]
        ]) {
            const ray = HyperbolicTiling.shootRay({hexagon: PantsMath.buildHexagon({l1, l2, l3}), theta, x});

            expect(ray.fate).toBe(fate);
            expect(ray.totalLength).toBeCloseTo(length, 4)
        }
    });

    test('criticalRays launch from the 4 Mirzakhani critical points and terminate on ideal boundary dD', () => {
        const hex  = PantsMath.buildHexagon({l1: 2.6, l2: 0.8, l3: 3.4});
        const part = PantsMath.mirzakhaniPartition({l1: 2.6, l2: 0.8, l3: 3.4});
        const rays = HyperbolicTiling.criticalRays({hexagon: hex, partition: part});

        expect(rays.map(ray => ray.cuffTarget)).toEqual(['cuff3', 'cuff2', 'cuff2', 'cuff3']);
        for (let i = 0; i < 4; i++) {
            expect(rays[i].x).toBeCloseTo(part.criticalPoints[i], 12);
            expect(Math.hypot(rays[i].endDisk.x, rays[i].endDisk.y)).toBeCloseTo(1, 11)
        }
    })
});
