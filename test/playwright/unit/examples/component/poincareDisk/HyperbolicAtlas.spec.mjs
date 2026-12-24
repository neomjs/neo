import {setup} from '../../../../setup.mjs';

const appName = 'PoincareDiskHyperbolicAtlasTest';

setup({
    appConfig: {
        isMounted        : () => true,
        name             : appName,
        vnodeInitialising: false
    },
    neoConfig: {
        unitTestMode: true
    }
});

import {expect, test}  from '@playwright/test';
import Neo             from '../../../../../../src/Neo.mjs';
import * as core       from '../../../../../../src/core/_export.mjs';
import HyperbolicAtlas from '../../../../../../examples/component/poincareDisk/HyperbolicAtlas.mjs';

test.describe('Neo.examples.component.poincareDisk.HyperbolicAtlas', () => {
    test('PSU(1,1) Möbius group composition, inversion, and hyperbolic distance invariance', () => {
        const
            t1 = {a: {x: 0.32, y: -0.18}, theta: 0.41},
            t2 = {a: {x: -0.24, y: 0.37}, theta: -0.63},
            z1 = {x: 0.45, y: 0.21},
            z2 = {x: -0.31, y: 0.52};

        // Round-trip inverse recovers z1 to machine precision
        const roundTrip = HyperbolicAtlas.mobiusApplyInverse(HyperbolicAtlas.mobiusApply(z1, t1), t1);
        expect(roundTrip.x).toBeCloseTo(z1.x, 12);
        expect(roundTrip.y).toBeCloseTo(z1.y, 12);

        // Exact composition T2(T1(z)) === (T2 o T1)(z) including hyperbolic holonomy rotation
        const
            composed   = HyperbolicAtlas.mobiusCompose(t2, t1),
            sequential = HyperbolicAtlas.mobiusApply(HyperbolicAtlas.mobiusApply(z1, t1), t2),
            direct     = HyperbolicAtlas.mobiusApply(z1, composed);

        expect(direct.x).toBeCloseTo(sequential.x, 11);
        expect(direct.y).toBeCloseTo(sequential.y, 11);

        // Hyperbolic metric d_H is strictly invariant under PSU(1,1)
        const
            dBefore = HyperbolicAtlas.hyperbolicDistance(z1, z2),
            dAfter  = HyperbolicAtlas.hyperbolicDistance(
                HyperbolicAtlas.mobiusApply(z1, composed),
                HyperbolicAtlas.mobiusApply(z2, composed)
            );

        expect(dAfter).toBeCloseTo(dBefore, 11)
    });

    test('Poincaré D <-> Beltrami–Klein K bijection is an exact inverse and fixes boundary points', () => {
        const samples = [
            {x: 0,     y: 0},
            {x: 0.42,  y: -0.31},
            {x: -0.68, y: 0.54},
            {x: 0.89,  y: 0.12}
        ];

        for (const z of samples) {
            const
                k    = HyperbolicAtlas.poincareToKlein(z),
                back = HyperbolicAtlas.kleinToPoincare(k);

            expect(back.x).toBeCloseTo(z.x, 12);
            expect(back.y).toBeCloseTo(z.y, 12);
            expect(Math.hypot(k.x, k.y)).toBeLessThan(1)
        }

        // Ideal boundary |z| = 1 is fixed pointwise by k(z) = 2z / (1 + |z|^2)
        const boundary = {x: Math.cos(1.1), y: Math.sin(1.1)};
        const mapped   = HyperbolicAtlas.poincareToKlein(boundary);
        expect(mapped.x).toBeCloseTo(boundary.x, 12);
        expect(mapped.y).toBeCloseTo(boundary.y, 12)
    });

    test('geodesicArc produces exact circles orthogonal to |z| = 1 and diameters through the origin', () => {
        const
            z1  = {x: 0.4,  y: 0.25},
            z2  = {x: -0.3, y: 0.55},
            arc = HyperbolicAtlas.geodesicArc(z1, z2);

        expect(arc.type).toBe('arc');
        // Exact orthogonality to the unit circle: cx^2 + cy^2 = 1 + r^2
        expect(arc.cx * arc.cx + arc.cy * arc.cy - arc.r * arc.r).toBeCloseTo(1, 11);
        // Both endpoints lie on the circle
        expect(Math.hypot(z1.x - arc.cx, z1.y - arc.cy)).toBeCloseTo(arc.r, 11);
        expect(Math.hypot(z2.x - arc.cx, z2.y - arc.cy)).toBeCloseTo(arc.r, 11);

        // Collinear points through the origin produce a straight Euclidean diameter
        const diam = HyperbolicAtlas.geodesicArc({x: 0.2, y: 0.4}, {x: -0.3, y: -0.6});
        expect(diam.type).toBe('line')
    });

    test('Coxeter {p, q} tilings satisfy exact dual degrees and analytical Balanced Forman Ric_B fractions across all presets', () => {
        // Invalid Euclidean/spherical pairs are explicitly rejected
        expect(() => HyperbolicAtlas.buildTiling({p: 4, q: 4})).toThrow(RangeError);
        expect(() => HyperbolicAtlas.buildTiling({p: 6, q: 3})).toThrow(RangeError);

        const expectedRic = {
            '4-5': -1,
            '5-4': -2 / 5,
            '5-5': -6 / 5,
            '6-4': -2 / 3,
            '7-3': -4 / 7
        };

        for (const preset of HyperbolicAtlas.presets) {
            const atlas = HyperbolicAtlas.buildTiling({
                maxLayers: preset.layers,
                maxTiles : preset.maxTiles,
                p        : preset.p,
                q        : preset.q
            });

            expect(atlas.adj[0].length).toBe(preset.p);
            expect(atlas.interiorTiles.size).toBeGreaterThan(1);

            const ric = HyperbolicAtlas.computeBalancedForman({
                edges        : atlas.edges,
                interiorNodes: atlas.interiorTiles,
                nodeCount    : atlas.tiles.length
            });

            expect(ric.interiorEdgeCount).toBeGreaterThan(0);
            expect(ric.mean).toBeCloseTo(expectedRic[preset.id], 11);
            expect(ric.min).toBeCloseTo(expectedRic[preset.id], 11);
            expect(ric.max).toBeCloseTo(expectedRic[preset.id], 11);

            // Every full-degree tile connected to another interior tile matches the exact plane value; rim tiles stay NaN
            for (const tile of atlas.tiles) {
                if (!atlas.interiorTiles.has(tile.id)) {
                    expect(Number.isNaN(ric.nodeCurvature[tile.id])).toBe(true)
                }
            }
        }

        // Cutting an interior tile immediately shifts bulk interior curvature away from the uncut constant
        const
            t73     = HyperbolicAtlas.buildTiling({maxLayers: 3, maxTiles: 92, p: 7, q: 3}),
            cutNode = t73.adj[0][0],
            after   = HyperbolicAtlas.computeBalancedForman({
                blocked      : new Set([cutNode]),
                edges        : t73.edges,
                interiorNodes: t73.interiorTiles,
                nodeCount    : t73.tiles.length
            });

        expect(after.min).toBeLessThan(-4 / 7 - 1e-6);
        expect(after.mean).not.toBeCloseTo(-4 / 7, 3)
    });

    test('pointInKleinPolygon identifies exact convex tile membership and rejects uncovered rim space', () => {
        const atlas = HyperbolicAtlas.buildTiling({maxLayers: 3, maxTiles: 92, p: 7, q: 3});

        // Every tile contains its own Klein center and no other tile contains it
        for (const tile of atlas.tiles) {
            const centerK = HyperbolicAtlas.poincareToKlein(tile.center);
            expect(HyperbolicAtlas.pointInKleinPolygon(centerK, tile.kleinVertices)).toBe(true);

            let matches = 0;

            for (const other of atlas.tiles) {
                if (HyperbolicAtlas.pointInKleinPolygon(centerK, other.kleinVertices)) {
                    matches++
                }
            }

            expect(matches).toBe(1)
        }

        // Points hugging the ideal boundary outside the finite patch lie in zero tiles
        let uncoveredCount = 0;

        for (let i = 0; i < 24; i++) {
            const
                angle = (2 * Math.PI * i) / 24,
                ptK   = HyperbolicAtlas.poincareToKlein({x: 0.992 * Math.cos(angle), y: 0.992 * Math.sin(angle)}),
                hit   = atlas.tiles.some(tile => HyperbolicAtlas.pointInKleinPolygon(ptK, tile.kleinVertices));

            if (!hit) {
                uncoveredCount++
            }
        }

        expect(uncoveredCount).toBe(24)
    });

    test('findSecondRoad yields exact minimum-total-length vertex-disjoint (P1, P2) pair including Suurballe trap graphs', () => {
        const
            t73   = HyperbolicAtlas.buildTiling({maxLayers: 3, maxTiles: 92, p: 7, q: 3}),
            route = HyperbolicAtlas.findSecondRoad({
                adj      : t73.adj,
                nodeCount: t73.tiles.length,
                source   : t73.defaultSource,
                target   : t73.defaultTarget
            });

        expect(route.reachable).toBe(true);
        expect(route.p1).not.toBeNull();
        expect(route.p2).not.toBeNull();
        expect(route.d1).toBeLessThanOrEqual(route.d2);
        expect(route.stretch).toBeCloseTo(route.d2 / route.d1, 12);

        // Verify internal vertex disjointness between P1 and P2
        const internalP1 = new Set(route.p1.slice(1, -1));
        for (const v of route.p2.slice(1, -1)) {
            expect(internalP1.has(v)).toBe(false)
        }

        // Classic Suurballe trap: unique shortest path 0-1-2-5 (3 hops) leaves no disjoint second path if fixed greedily,
        // while min-cost 2-flow uncovers two disjoint 3-hop paths (0-1-4-5 and 0-3-2-5)
        const trapAdj = [
            [1, 3],    // 0 (S)
            [0, 2, 4], // 1
            [1, 3, 5], // 2
            [0, 2],    // 3
            [1, 5],    // 4
            [2, 4]     // 5 (T)
        ];
        const trap = HyperbolicAtlas.findSecondRoad({adj: trapAdj, nodeCount: 6, source: 0, target: 5});
        expect(trap.reachable).toBe(true);
        expect(trap.d1).toBe(3);
        expect(trap.d2).toBe(3);
        expect(trap.stretch).toBeCloseTo(1, 12);

        // Punch a synthetic bridge topology on a small graph: 0 - 1 - 2 (cut-vertex 1 => P2 = null, stretch = Infinity)
        const bridge = HyperbolicAtlas.findSecondRoad({adj: [[1], [0, 2], [1]], nodeCount: 3, source: 0, target: 2});
        expect(bridge.reachable).toBe(true);
        expect(bridge.p1).toEqual([0, 1, 2]);
        expect(bridge.p2).toBeNull();
        expect(bridge.stretch).toBe(Infinity);

        // Blocking the only internal vertex disconnects source and target cleanly
        const cut = HyperbolicAtlas.findSecondRoad({adj: [[1], [0, 2], [1]], blocked: new Set([1]), nodeCount: 3, source: 0, target: 2});
        expect(cut.reachable).toBe(false);
        expect(cut.p1).toBeNull()
    })
});
