/**
 * @file test/playwright/unit/examples/component/billiardSurface/TranslationSurface.spec.mjs
 * @summary Verifies Katok–Zemlyakov unfolding straight-line invariance, Veech periodic closure vs. ergodic
 * equidistribution, area-preserving `SL(2, R)` Teichmüller flow, and exact non-convex polygon inclusion
 * across all four rational billiard / flat translation surface presets.
 */

import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {
        isMounted        : () => true,
        name             : 'BilliardSurfaceTranslationSurfaceTest',
        vnodeInitialising: false
    },
    neoConfig: {
        unitTestMode: true
    }
});

import {expect, test}     from '@playwright/test';
import Neo                from '../../../../../../src/Neo.mjs';
import * as core          from '../../../../../../src/core/_export.mjs';
import TranslationSurface from '../../../../../../examples/component/billiardSurface/TranslationSurface.mjs';

test.describe('Neo.examples.component.billiardSurface.TranslationSurface', () => {
    test('all four presets unfold exactly: area scales by sheet count and every unfolded segment shares constant velocity', () => {
        for (const preset of TranslationSurface.presets) {
            const geo = TranslationSurface.buildPreset(preset.id);

            expect(geo.surfaceArea).toBeCloseTo(geo.billiardArea * geo.sheets.length, 10);

            const trace = TranslationSurface.traceTrajectory({
                angle     : preset.ergodicAngle,
                maxBounces: 48,
                presetId  : preset.id
            });

            expect(trace.billiardSegments.length).toBeGreaterThan(20);
            expect(trace.unfoldedSegments.length).toBe(trace.billiardSegments.length);

            const {x: vx0, y: vy0} = trace.unfoldedVelocity;

            for (let i = 0; i < trace.unfoldedSegments.length; i++) {
                const
                    bSeg = trace.billiardSegments[i],
                    uSeg = trace.unfoldedSegments[i],
                    dx   = uSeg.x2 - uSeg.x1,
                    dy   = uSeg.y2 - uSeg.y1,
                    len  = Math.hypot(dx, dy);

                // Segment length preserved identically under isometric sheet unfolding
                expect(len).toBeCloseTo(bSeg.length, 10);

                // Unfolded ray keeps the exact initial direction across every reflection
                if (len > 1e-7) {
                    const dot = (dx / len) * vx0 + (dy / len) * vy0;
                    expect(dot).toBeCloseTo(1, 10)
                }

                // Across internal fold seams, consecutive unfolded chords meet continuously with zero jump
                if (uSeg.fold && i + 1 < trace.unfoldedSegments.length) {
                    const next = trace.unfoldedSegments[i + 1];
                    expect(Math.hypot(next.x1 - uSeg.x2, next.y1 - uSeg.y2)).toBeLessThan(1e-8)
                }
            }
        }
    });

    test('periodic Veech slopes close cleanly into exact loops while irrational slopes equidistribute', () => {
        for (const preset of TranslationSurface.presets) {
            const
                geo      = TranslationSurface.buildPreset(preset.id),
                periodic = TranslationSurface.traceTrajectory({
                    angle     : preset.periodicAngle,
                    maxBounces: 120,
                    presetId  : preset.id
                }),
                ergodic  = TranslationSurface.traceTrajectory({
                    angle     : preset.ergodicAngle,
                    maxBounces: 220,
                    presetId  : preset.id
                });

            expect(periodic.periodic, `${preset.id} periodic slope should close`).toBe(true);
            expect(periodic.periodBounces).toBeGreaterThan(0);
            expect(periodic.periodBounces).toBeLessThanOrEqual(40);

            expect(ergodic.periodic, `${preset.id} irrational slope should stay open`).toBe(false);

            const
                eqPer = TranslationSurface.computeEquidistribution({
                    bounds  : geo.billiardBounds,
                    polygon : geo.billiardVerts,
                    segments: periodic.billiardSegments
                }),
                eqErg = TranslationSurface.computeEquidistribution({
                    bounds  : geo.billiardBounds,
                    polygon : geo.billiardVerts,
                    segments: ergodic.billiardSegments
                });

            expect(eqErg.coveredFraction).toBeGreaterThanOrEqual(0.88);
            expect(eqErg.l2Error).toBeLessThan(eqPer.l2Error)
        }
    });

    test('SL(2, R) Teichmüller stretch and horocycle shear conserve unit determinant and exact surface area', () => {
        const samples = [
            {shear:  0,     stretch:  0},
            {shear:  0.65,  stretch:  0.42},
            {shear: -0.95,  stretch: -0.58},
            {shear:  1.15,  stretch: -0.31}
        ];

        for (const params of samples) {
            const mat = TranslationSurface.sl2Matrix(params);
            expect(TranslationSurface.sl2Determinant(mat)).toBeCloseTo(1, 12);

            for (const preset of TranslationSurface.presets) {
                const
                    geo      = TranslationSurface.buildPreset(preset.id),
                    deformed = geo.surfaceVerts.map(v => TranslationSurface.applySl2(v, mat));

                expect(TranslationSurface.polygonArea(deformed)).toBeCloseTo(geo.surfaceArea, 10)
            }
        }
    });

    test('pointInPolygon handles non-convex L-tables, Swiss crosses, and exterior points accurately', () => {
        const lGeo = TranslationSurface.buildPreset('golden-l');

        expect(TranslationSurface.pointInPolygon({x: 0.5,  y: 0.5},  lGeo.billiardVerts)).toBe(true);
        expect(TranslationSurface.pointInPolygon({x: 1.3,  y: 0.5},  lGeo.billiardVerts)).toBe(true);
        expect(TranslationSurface.pointInPolygon({x: 0.5,  y: 1.3},  lGeo.billiardVerts)).toBe(true);
        // Excised upper-right notch of the L-table is strictly exterior
        expect(TranslationSurface.pointInPolygon({x: 1.3,  y: 1.3},  lGeo.billiardVerts)).toBe(false);
        expect(TranslationSurface.pointInPolygon({x: -0.2, y: 0.5},  lGeo.billiardVerts)).toBe(false);

        // Unfolded Swiss Cross corners outside arms are strictly exterior
        expect(TranslationSurface.pointInPolygon({x: 0,    y: 0},    lGeo.surfaceVerts)).toBe(true);
        expect(TranslationSurface.pointInPolygon({x: 1.3,  y: 1.3},  lGeo.surfaceVerts)).toBe(false);
        expect(TranslationSurface.pointInPolygon({x: -1.3, y: -1.3}, lGeo.surfaceVerts)).toBe(false)
    })
});
