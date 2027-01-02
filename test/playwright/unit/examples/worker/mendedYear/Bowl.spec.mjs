/**
 * @file test/playwright/unit/examples/worker/mendedYear/Bowl.spec.mjs
 * @summary Holds the bowl of the Mended Year example to a shape that can stand, and checks the way back: whoever looks at a place on
 * the wall gets the name of that place.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'MendedYearBowlTest'}});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import Bowl           from '../../../../../../examples/worker/mendedYear/Bowl.mjs';

const
    eye    = [0, 3.5, 6.3],
    parts  = Array.from({length: 41}, (value, index) => index / 40),
    lookAt = point => {
        const way  = point.map((value, axis) => value - eye[axis]),
              size = Math.hypot(...way);

        return {from: eye, way: way.map(value => value / size)}
    };

test.describe('Neo.examples.worker.mendedYear.Bowl', () => {
    test('has a wall from the foot to a rim of radius 1, that rises all the way and is thin', () => {
        const heights = parts.map(up => Bowl.sample('outside', up).height);

        expect(Bowl.sample('outside', 1).radius).toBeCloseTo(1, 9);
        expect(Bowl.sample('outside', 0).radius).toBeCloseTo(Bowl.sample('foot', 0).radius, 9);
        expect(heights.every((height, index) => !index || height > heights[index - 1])).toBe(true);

        const thick = heights.filter(height => height > .2).map(height => Bowl.radiusAt('outside', height) - Bowl.radiusAt('inside', height));

        expect(Math.min(...thick)).toBeGreaterThan(.03);
        expect(Math.max(...thick)).toBeLessThan(.17)
    });

    test('lays its places out in even steps, so a crack is as long as it seems', () => {
        for (const side of ['outside', 'inside']) {
            const steps = parts.slice(1).map((up, index) => {
                const [a, b] = [parts[index], up].map(part => Bowl.sample(side, part));
                return Math.hypot(a.radius - b.radius, a.height - b.height)
            });

            expect(Math.max(...steps) / Math.min(...steps), side).toBeLessThan(1.02);
            expect(steps.reduce((sum, step) => sum + step, 0), side).toBeCloseTo(Bowl.trace(side).length, 2)
        }
    });

    test('faces away from the clay on both sides', () => {
        for (const up of parts) {
            for (const turn of [0, 1, 2.5, 4]) {
                const [outside, inside] = ['outside', 'inside'].map(side => Bowl.placeOf({side, turn, up})),
                      out               = [Math.sin(turn), 0, Math.cos(turn)],
                      dot               = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

                expect(Math.hypot(...outside.normal)).toBeCloseTo(1, 2);
                expect(dot(outside.normal, out)).toBeGreaterThan(0);
                expect(outside.normal[1]).toBeLessThan(0);

                // Inside, the wall looks to the middle and up
                expect(dot(inside.normal, out)).toBeLessThan(0);
                expect(inside.normal[1]).toBeGreaterThan(0)
            }
        }
    });

    test('names the place one looks at, on the front and through the opening on the inside of the back', () => {
        let seen = 0;

        for (const turn of [-1, -.4, 0, .3, .9]) {
            for (const up of [.12, .35, .5, .65, .8, .97]) {
                const {normal, point} = Bowl.placeOf({turn, up});

                // Low on the wall, the bowl hides its own places from an eye above it
                if (normal.reduce((sum, value, axis) => sum + value * (eye[axis] - point[axis]), 0) > .2) {
                    const found = Bowl.meet(lookAt(point));

                    seen++;
                    expect(found.isInside).toBe(false);
                    expect(Math.sin(found.turn - turn)).toBeCloseTo(0, 3);
                    expect(found.up).toBeCloseTo(up, 2)
                }
            }

            // Lower down, the lip in front hides them
            for (const up of [.6, .75, .95]) {
                const found = Bowl.meet(lookAt(Bowl.placeOf({side: 'inside', turn: turn + Math.PI, up}).point));

                expect(found.isInside).toBe(true);
                expect(Math.sin(found.turn - turn)).toBeCloseTo(0, 3);
                expect(Math.cos(found.turn - turn)).toBeLessThan(0);
                expect(found.up).toBeCloseTo(up, 2)
            }
        }

        expect(seen).toBeGreaterThan(18)
    });

    test('counts the round lip to the wall in front, and does not look through it', () => {
        const [outer, inner] = ['outside', 'inside'].map(side => Bowl.radiusAt(side, .95)),
              found          = Bowl.meet(lookAt([0, .95 + (outer - inner) * .45, (outer + inner) / 2]));

        expect(Math.cos(found.turn)).toBeCloseTo(1, 3);
        expect(found.up).toBeCloseTo(1, 2)
    });

    test('names no place for a look that goes by, or falls into the pool at the bottom', () => {
        expect(Bowl.meet(lookAt([1.4, .5, 0]))).toBeNull();
        expect(Bowl.meet(lookAt([0, 1.6, 0]))).toBeNull();
        expect(Bowl.meet({from: [0, 5, 0], way: [0, -1, 0]})).toBeNull()
    });
});
