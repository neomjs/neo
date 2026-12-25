/**
 * @file test/playwright/unit/examples/component/hyperbolicPants/PantsMath.spec.mjs
 * @summary Mathematical falsifier suite verifying Minkowski R^{2,1} right-angled hexagon edge lengths,
 * right-angle orthogonality, orthocenter boost & alignment, Keen–Buser collar hypercycles and Collar Lemma
 * disjointness, midpoint-based Canvas2D arc orientation, and exact Mirzakhani–McShane partition identities.
 */

import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {
        isMounted        : () => true,
        name             : 'HyperbolicPantsMathTest',
        vnodeInitialising: false
    },
    neoConfig: {
        unitTestMode: true
    }
});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import PantsMath      from '../../../../../../examples/component/hyperbolicPants/PantsMath.mjs';

const samples = [
    [2.0, 2.0, 2.0],
    [0.6, 2.4, 2.4],
    [2.6, 0.8, 3.4],
    [4.0, 1.0, 1.2],
    [0.4, 0.4, 0.4],
    [0.4, 5.0, 0.4],
    [0.4, 0.4, 5.0],
    [5.0, 5.0, 5.0],
    [5.0, 0.4, 2.2]
];

test.describe('Neo.examples.component.hyperbolicPants.PantsMath', () => {
    test('Minkowski stereographic projection round-trips cleanly and buildHexagon satisfies all hyperboloid invariants', () => {
        for (const [l1, l2, l3] of samples) {
            const hex = PantsMath.buildHexagon({l1, l2, l3});

            expect(hex.l1).toBeCloseTo(l1, 12);
            expect(hex.l2).toBeCloseTo(l2, 12);
            expect(hex.l3).toBeCloseTo(l3, 12);

            // All 6 vertices lie on upper sheet H^2 and round-trip cleanly through D
            for (let k = 0; k < 6; k++) {
                const v = hex.vertices[k];

                expect(v[0]).toBeGreaterThanOrEqual(1 - 1e-12);
                expect(PantsMath.mDot(v, v)).toBeCloseTo(-1, 11);

                const lifted = PantsMath.diskToMinkowski(hex.diskVertices[k]);
                expect(lifted[0]).toBeCloseTo(v[0], 11);
                expect(lifted[1]).toBeCloseTo(v[1], 11);
                expect(lifted[2]).toBeCloseTo(v[2], 11);

                // Unit spacelike inward normals and exact pi/2 right angles at every vertex
                const m = hex.normals[k];
                expect(PantsMath.mDot(m, m)).toBeCloseTo(1, 11);
                expect(PantsMath.mDot(m, hex.normals[(k + 1) % 6])).toBeCloseTo(0, 11);

                // Exact hyperbolic side lengths [h1, s12, h2, s23, h3, s31]
                const edgeLen = PantsMath.hyperbolicDistance(v, hex.vertices[(k + 1) % 6]);
                expect(edgeLen).toBeCloseTo(hex.sides[k], 10);

                // Inward normal convention: <v_j, m_k> >= 0 for all vertices j
                for (let j = 0; j < 6; j++) {
                    expect(PantsMath.mDot(hex.vertices[j], m)).toBeGreaterThanOrEqual(-1e-11)
                }
            }

            // Counter-clockwise orientation in Poincaré disk D
            let signedArea2 = 0;
            for (let k = 0; k < 6; k++) {
                const a = hex.diskVertices[k];
                const b = hex.diskVertices[(k + 1) % 6];
                signedArea2 += a.x * b.y - b.x * a.y
            }
            expect(signedArea2).toBeGreaterThan(0);

            // Orthocenter concurrency: all 3 altitudes pass through O = (1, 0, 0), so n_0 = 0
            for (const alt of hex.altitudes) {
                expect(alt.normal[0]).toBeCloseTo(0, 11);
                expect(alt.arc.straight).toBe(true);
                expect(PantsMath.mDot(alt.footCuff, hex.normals[2 * alt.cuffIndex])).toBeCloseTo(0, 11);
                expect(PantsMath.mDot(alt.footSeam, hex.normals[(2 * alt.cuffIndex + 3) % 6])).toBeCloseTo(0, 11)
            }

            // Cuff beta_1 sits horizontally centered at 12 o'clock and altitude A_1 is vertical (x = 0)
            expect(hex.altitudes[0].arc.z1.x).toBeCloseTo(0, 10);
            expect(hex.altitudes[0].arc.z1.y).toBeGreaterThan(0);
            expect(hex.altitudes[0].arc.z2.x).toBeCloseTo(0, 10)
        }
    });

    test('Keen–Buser collars satisfy exact hypercycle circle equations, Collar Lemma disjointness, and Area -> 2', () => {
        for (const [l1, l2, l3] of samples) {
            const hex     = PantsMath.buildHexagon({l1, l2, l3});
            const collars = PantsMath.collarSpecs(hex);
            const lengths = [l1, l2, l3];

            expect(collars).toHaveLength(3);

            for (let c = 0; c < 3; c++) {
                const col = collars[c];
                const l   = lengths[c];
                const u   = hex.normals[2 * c];

                expect(col.width).toBeCloseTo(Math.asinh(1 / Math.sinh(l * 0.5)), 12);
                expect(col.area).toBeCloseTo(l / Math.sinh(l * 0.5), 12);
                expect(col.area).toBeGreaterThan(0);
                expect(col.area).toBeLessThan(2);

                // Endpoints and midpoint satisfy <x, x> = -1 and <x, u> = sinh(w)
                for (const pt of [col.pa, col.pb, col.mid]) {
                    expect(PantsMath.mDot(pt, pt)).toBeCloseTo(-1, 11);
                    expect(PantsMath.mDot(pt, u)).toBeCloseTo(col.sinhW, 9)
                }

                // Endpoints lie on the two adjacent seams
                expect(PantsMath.mDot(col.pa, hex.normals[(2 * c + 5) % 6])).toBeCloseTo(0, 10);
                expect(PantsMath.mDot(col.pb, hex.normals[(2 * c + 1) % 6])).toBeCloseTo(0, 10);

                // Circle equation & midpoint-based Canvas2D anticlockwise sweep check
                if (!col.arc.straight) {
                    for (const z of [col.za, col.zb, col.zm]) {
                        expect(Math.hypot(z.x - col.arc.cx, z.y - col.arc.cy)).toBeCloseTo(col.arc.r, 10)
                    }

                    // Verify that sweeping Canvas2D angle from -a1 to -a2 in direction `anticlockwise` passes through -am
                    const twoPi = Math.PI * 2;
                    const s1    = -col.arc.a1;
                    const s2    = -col.arc.a2;
                    const sm    = -col.arc.am;
                    const sweep = col.arc.anticlockwise
                        ? (((s1 - s2) % twoPi) + twoPi) % twoPi
                        : (((s2 - s1) % twoPi) + twoPi) % twoPi;
                    const toMid = col.arc.anticlockwise
                        ? (((s1 - sm) % twoPi) + twoPi) % twoPi
                        : (((sm - s1) % twoPi) + twoPi) % twoPi;

                    expect(toMid).toBeGreaterThan(0);
                    expect(toMid).toBeLessThan(sweep)
                }
            }

            // Keen's Collar Lemma: pairwise disjoint collars (w_i + w_j < s_{ij})
            expect(collars[0].width + collars[1].width).toBeLessThan(hex.s12);
            expect(collars[1].width + collars[2].width).toBeLessThan(hex.s23);
            expect(collars[2].width + collars[0].width).toBeLessThan(hex.s31)
        }

        // Pinched limit: as l -> 0.4, collar area approaches 2 from below
        const pinched = PantsMath.collarSpecs(PantsMath.buildHexagon({l1: 0.4, l2: 2.0, l3: 2.0}))[0];
        expect(pinched.area).toBeGreaterThan(1.98);
        expect(pinched.area).toBeLessThan(2)
    });

    test('Mirzakhani–McShane identities and half-plane internal anatomy match hexagon geometry to 1e-12', () => {
        for (const [l1, l2, l3] of samples) {
            const hex  = PantsMath.buildHexagon({l1, l2, l3});
            const part = PantsMath.mirzakhaniPartition({l1, l2, l3});
            const a    = part.anatomy;

            // Exact Mirzakhani–McShane identities
            expect(part.D + part.B2 + part.B3).toBeCloseTo(l1, 13);
            expect(part.r123 + part.r132 - part.D).toBeCloseTo(l1, 13);

            // Strict anatomical ordering inside [0, h1]
            expect(0).toBeLessThan(a.ub3);
            expect(a.ub3).toBeLessThan(a.uSelfL);
            expect(a.uSelfL).toBeLessThan(a.uOrtho);
            expect(a.uOrtho).toBeLessThan(a.uSelfR);
            expect(a.uSelfR).toBeLessThan(a.ua2);
            expect(a.ua2).toBeLessThan(hex.h1);

            // uOrtho matches the exact hyperbolic distance along cuff beta_1 from v_0 to the foot of altitude A_1
            const footDist = PantsMath.hyperbolicDistance(hex.vertices[0], hex.altitudes[0].footCuff);
            expect(a.uOrtho).toBeCloseTo(footDist, 11);

            // Partition segments tile [0, l1] with exact summed measure matching B2, B3, and D
            let sumB2 = 0, sumB3 = 0, sumD = 0;
            for (let i = 0; i < part.segments.length; i++) {
                const seg = part.segments[i];
                const len = seg.end - seg.start;

                expect(len).toBeGreaterThan(0);
                if (i > 0) expect(seg.start).toBeCloseTo(part.segments[i - 1].end, 13);
                if (seg.kind === 'B2') sumB2 += len;
                else if (seg.kind === 'B3') sumB3 += len;
                else sumD += len
            }

            expect(sumB2).toBeCloseTo(part.B2, 12);
            expect(sumB3).toBeCloseTo(part.B3, 12);
            expect(sumD).toBeCloseTo(part.D, 12)
        }
    })
});
