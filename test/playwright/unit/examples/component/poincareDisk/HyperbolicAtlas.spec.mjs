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

    test('Coxeter {p, q} tilings satisfy exact dual degrees and analytical Balanced Forman Ric_B fractions', () => {
        // Invalid Euclidean/spherical pairs are explicitly rejected
        expect(() => HyperbolicAtlas.buildTiling({p: 4, q: 4})).toThrow(RangeError);
        expect(() => HyperbolicAtlas.buildTiling({p: 6, q: 3})).toThrow(RangeError);

        // {7, 3}: triangular dual (q=3), central heptagon has degree 7 and 7 central spokes have Ric_B = -4/7
        const t73 = HyperbolicAtlas.buildTiling({maxLayers: 3, maxTiles: 120, p: 7, q: 3});
        expect(t73.adj[0].length).toBe(7);

        const ric73 = HyperbolicAtlas.computeBalancedForman({edges: t73.edges, nodeCount: t73.tiles.length});
        for (const nb of t73.adj[0]) {
            expect(t73.adj[nb].length).toBe(7);
            expect(ric73.edgeCurvature.get(`0:${nb}`)).toBeCloseTo(-4 / 7, 11)
        }

        // {5, 4}: square dual (q=4, 4-cycles without triangles), interior spokes have Ric_B = -2/5
        const t54 = HyperbolicAtlas.buildTiling({maxLayers: 3, maxTiles: 120, p: 5, q: 4});
        expect(t54.adj[0].length).toBe(5);

        const ric54 = HyperbolicAtlas.computeBalancedForman({edges: t54.edges, nodeCount: t54.tiles.length});
        for (const nb of t54.adj[0]) {
            expect(t54.adj[nb].length).toBe(5);
            expect(ric54.edgeCurvature.get(`0:${nb}`)).toBeCloseTo(-2 / 5, 11)
        }

        // {4, 5}: girth-5 dual (q=5, zero triangles & zero 4-cycles), interior spokes have Ric_B = 4/4 - 2 = -1
        const t45 = HyperbolicAtlas.buildTiling({maxLayers: 4, maxTiles: 140, p: 4, q: 5});
        expect(t45.adj[0].length).toBe(4);

        const ric45 = HyperbolicAtlas.computeBalancedForman({edges: t45.edges, nodeCount: t45.tiles.length});
        for (const nb of t45.adj[0]) {
            expect(t45.adj[nb].length).toBe(4);
            expect(ric45.edgeCurvature.get(`0:${nb}`)).toBeCloseTo(-1, 11)
        }
    });

    test('findSecondRoad yields exact internally vertex-disjoint (P1, P2) paths and detects cut-vertex bridges', () => {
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
