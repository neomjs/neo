/**
 * @file test/playwright/unit/examples/component/juliaAtlas/ComplexDynamics.spec.mjs
 * @summary Verifies pure IEEE-754 quadratic holomorphic dynamics in `ComplexDynamics`:
 * Fatou–Julia connectivity across all curated landmarks, analytic cardioid/bulb interior checks,
 * orbit cycle-period detection, smooth escape times, exterior distance estimation, boundary tour math,
 * and deterministic palette colorization.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'JuliaAtlasComplexDynamicsTest'}});

import {expect, test}  from '@playwright/test';
import Neo             from '../../../../../../src/Neo.mjs';
import * as core       from '../../../../../../src/core/_export.mjs';
import ComplexDynamics from '../../../../../../examples/component/juliaAtlas/ComplexDynamics.mjs';

test.describe('Neo.examples.component.juliaAtlas.ComplexDynamics', () => {
    test('classifies all 8 curated landmarks honestly without overclaiming finite non-escape', () => {
        const expected = {
            airplane: {connected: true,  period: 3,    region: 'hyperbolic-component'},
            basilica: {connected: true,  period: 2,    region: 'period-2-bulb'},
            cusp    : {connected: true,  period: 1,    region: 'cardioid-cusp'},
            dendrite: {connected: null,  period: null, region: 'undetermined'},
            dust    : {connected: false, period: null, region: 'exterior'},
            rabbit  : {connected: true,  period: 3,    region: 'hyperbolic-component'},
            siegel  : {connected: null,  period: null, region: 'undetermined'},
            star5   : {connected: true,  period: 5,    region: 'hyperbolic-component'}
        };

        expect(ComplexDynamics.landmarks).toHaveLength(8);

        for (const lm of ComplexDynamics.landmarks) {
            const verdict = ComplexDynamics.classifyParameter({ci: lm.ci, cr: lm.cr, maxIter: 180});

            expect(verdict.connected, `landmark ${lm.id} connected`).toBe(expected[lm.id].connected);
            expect(verdict.period,    `landmark ${lm.id} period`).toBe(expected[lm.id].period);
            expect(verdict.region,    `landmark ${lm.id} region`).toBe(expected[lm.id].region);

            if (verdict.connected === false) {
                expect(verdict.escapeStep).toBeGreaterThan(0);
            } else if (verdict.connected === null) {
                expect(verdict.summary).toBe('No escape within 180 iterations');
            }
        }
    });

    test('falsifies slow exterior escape, repelling Misiurewicz cycles, and non-minimal periods on classifyParameter', () => {
        // c = 0.2501 escapes at n = 314: must NOT claim Connected or period 1 at 96 or 180
        for (const maxIter of [96, 180]) {
            const slow = ComplexDynamics.classifyParameter({ci: 0, cr: 0.2501, maxIter});
            expect(slow.connected).toBeNull();
            expect(slow.period).toBeNull();
            expect(slow.region).toBe('undetermined');
            expect(slow.summary).toBe(`No escape within ${maxIter} iterations`);
        }

        const slowEsc = ComplexDynamics.classifyParameter({ci: 0, cr: 0.2501, maxIter: 320});
        expect(slowEsc.connected).toBe(false);
        expect(slowEsc.escapeStep).toBe(314);
        expect(slowEsc.region).toBe('exterior');

        // 0.2500001 lies outside the cardioid cusp and must not be captured by a loose cusp radius
        const nearCusp = ComplexDynamics.classifyParameter({ci: 0, cr: 0.2500001, maxIter: 180});
        expect(nearCusp.connected).toBeNull();
        expect(nearCusp.region).toBe('undetermined');

        // Misiurewicz points (c = i, c = -2): preperiodic onto repelling cycles -> no attracting period
        for (const pt of [{ci: 1, cr: 0}, {ci: 0, cr: -2}]) {
            const mis = ComplexDynamics.classifyParameter({...pt, maxIter: 180});
            expect(mis.connected).toBeNull();
            expect(mis.period).toBeNull();
            expect(mis.region).toBe('undetermined');
            expect(mis.summary).toBe('No escape within 180 iterations');
        }

        // Near-boundary hyperbolic components: minimal attracting periods 3 and 4 (not multiples 6 and 12)
        const p3 = ComplexDynamics.classifyParameter({ci: 0.8314, cr: -0.1267, maxIter: 180});
        expect(p3.connected).toBe(true);
        expect(p3.period).toBe(3);
        expect(p3.region).toBe('hyperbolic-component');

        const p4 = ComplexDynamics.classifyParameter({ci: 0.5155, cr: 0.3187, maxIter: 180});
        expect(p4.connected).toBe(true);
        expect(p4.period).toBe(4);
        expect(p4.region).toBe('hyperbolic-component');

        // Primitive real-axis mini-Mandelbrot center (Airplane): hyperbolic-component, never satellite-bulb
        const airplane = ComplexDynamics.classifyParameter({ci: 0, cr: -1.7548776662466927, maxIter: 180});
        expect(airplane.connected).toBe(true);
        expect(airplane.period).toBe(3);
        expect(airplane.region).toBe('hyperbolic-component');
    });

    test('matches exact landmarks via findLandmark and returns null for free parameters', () => {
        const dendrite = ComplexDynamics.findLandmark({ci: 1, cr: 0});
        expect(dendrite?.id).toBe('dendrite');

        const rabbit = ComplexDynamics.getLandmark('rabbit');
        expect(ComplexDynamics.findLandmark({ci: rabbit.ci, cr: rabbit.cr})?.id).toBe('rabbit');

        expect(ComplexDynamics.findLandmark({ci: -0.0518, cr: 0.1991})).toBeNull();
    });

    test('identifies main cardioid and period-2 bulb analytically and skips exterior points', () => {
        expect(ComplexDynamics.isInsideCardioidOrBulb({ci: 0, cr: 0})).toBe(true);
        expect(ComplexDynamics.isInsideCardioidOrBulb({ci: 0, cr: -1})).toBe(true);
        expect(ComplexDynamics.isInsideCardioidOrBulb({ci: 0.355, cr: 0.355})).toBe(false);
        expect(ComplexDynamics.isInsideCardioidOrBulb({ci: 1, cr: 0})).toBe(false);
    });

    test('computes finite smooth escape counts and monotone exterior distance estimates', () => {
        const near   = ComplexDynamics.iterateQuadratic({ci: 0, cr: 0.32, isMandelbrot: true, maxIter: 200});
        const far    = ComplexDynamics.iterateQuadratic({ci: 0, cr: 1.4, isMandelbrot: true, maxIter: 200});
        const inside = ComplexDynamics.iterateQuadratic({ci: 0, cr: -0.1, isMandelbrot: true, maxIter: 200});

        expect(inside.escaped).toBe(false);
        expect(near.escaped).toBe(true);
        expect(far.escaped).toBe(true);
        expect(near.smooth).toBeGreaterThan(far.smooth);
        expect(near.dist).toBeGreaterThan(0);
        expect(far.dist).toBeGreaterThan(near.dist);

        const juliaEsc = ComplexDynamics.iterateQuadratic({
            ci: 0, cr: -1, isMandelbrot: false, maxIter: 180, zi: 0.4, zr: 1.8
        });
        expect(juliaEsc.escaped).toBe(true);
        expect(Number.isFinite(juliaEsc.smooth)).toBe(true);
        expect(juliaEsc.dist).toBeGreaterThan(0);
    });

    test('evaluates the exact cardioid boundary curve at offset 0', () => {
        const cusp = ComplexDynamics.boundaryPoint({angle: 0, offset: 0});
        expect(cusp.cr).toBeCloseTo(0.25, 10);
        expect(cusp.ci).toBeCloseTo(0, 10);

        const neck = ComplexDynamics.boundaryPoint({angle: Math.PI, offset: 0});
        expect(neck.cr).toBeCloseTo(-0.75, 10);
        expect(neck.ci).toBeCloseTo(0, 10);
    });

    test('samples valid bounded RGB triples across palettes, themes, and filament states', () => {
        for (const palette of ['campanile', 'blueprint', 'ink']) {
            for (const theme of ['dark', 'light']) {
                const interior = ComplexDynamics.sampleColor({escaped: false, palette, theme});
                const exterior = ComplexDynamics.sampleColor({
                    dist: 0.002, escaped: true, palette, pixelScale: 0.005, showDistance: true, smooth: 14.5, theme
                });

                for (const channel of [...interior, ...exterior]) {
                    expect(channel).toBeGreaterThanOrEqual(0);
                    expect(channel).toBeLessThanOrEqual(255);
                }

                expect(exterior).not.toEqual(interior);
            }
        }
    });

    test('formats complex coordinates cleanly with minus glyph and fixed decimals', () => {
        expect(ComplexDynamics.formatComplex({decimals: 2, im: -0.5, prefix: 'z₀', re: -1.25}))
            .toBe('z₀ = −1.25 − 0.50i');
        expect(ComplexDynamics.formatComplex({decimals: 3, im: 0.745, prefix: 'c', re: 0.25}))
            .toBe('c = 0.250 + 0.745i');
    });
});
