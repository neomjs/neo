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
    test('classifies all 8 curated landmarks accurately under the Fatou–Julia Dichotomy', () => {
        const expectedConnected = {
            airplane: true,
            basilica: true,
            cusp    : true,
            dendrite: true,
            dust    : false,
            rabbit  : true,
            siegel  : true,
            star5   : true
        };

        expect(ComplexDynamics.landmarks).toHaveLength(8);

        for (const lm of ComplexDynamics.landmarks) {
            const verdict = ComplexDynamics.classifyParameter({ci: lm.ci, cr: lm.cr, maxIter: 256});

            expect(verdict.connected, `landmark ${lm.id}`).toBe(expectedConnected[lm.id]);

            if (!verdict.connected) {
                expect(verdict.escapeStep).toBeGreaterThan(0);
                expect(verdict.region).toBe('exterior');
            }
        }
    });

    test('detects exact period-1, period-2, period-3, and Misiurewicz critical orbits', () => {
        const basilica = ComplexDynamics.classifyParameter({ci: 0, cr: -1});
        expect(basilica.region).toBe('period-2-bulb');
        expect(basilica.period).toBe(2);

        const cusp = ComplexDynamics.classifyParameter({ci: 0, cr: 0.25});
        expect(cusp.region).toBe('cardioid-cusp');
        expect(cusp.period).toBe(1);

        const rabbit      = ComplexDynamics.getLandmark('rabbit');
        const rabbitClass = ComplexDynamics.classifyParameter({ci: rabbit.ci, cr: rabbit.cr, maxIter: 256});
        expect(rabbitClass.connected).toBe(true);
        expect(rabbitClass.period).toBe(3);

        const dendriteOrbit = ComplexDynamics.traceOrbit({ci: 1, cr: 0, maxSteps: 64, zi: 0, zr: 0});
        expect(dendriteOrbit.bounded).toBe(true);
        expect(dendriteOrbit.period).toBe(2);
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
