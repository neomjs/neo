/**
 * @file test/playwright/unit/examples/NeonOpticsClockGap.spec.mjs
 * @summary Verifies that `BenchRenderer`'s block-window clock gap measurement resets `clock.last` at
 * `announceBlock()` and clamps intervals to `[start, end]`, preventing pre-block delays and post-block
 * VDOM flush latency from inflating `clockGap` while still catching a genuinely blocked clock.
 */

import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'NeonOpticsClockGapTest'}});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import BenchRenderer  from '../../../../examples/worker/neonOptics/canvas/BenchRenderer.mjs';

test.describe('BenchRenderer block-window clockGap measurement', () => {
    const realNow = performance.now.bind(performance);
    let   fakeNow = 0;

    test.beforeEach(() => {
        fakeNow = 1000;
        performance.now = () => fakeNow;
        BenchRenderer.clearGraph()
    });

    test.afterEach(() => {
        BenchRenderer.clearGraph();
        performance.now = realNow
    });

    test('resets clock.last on announceBlock so pre-block delays never leak into clockGap', () => {
        // Pre-block tick arrives 550 ms before announceBlock (e.g. during preset switch + WebGL render)
        BenchRenderer.setClock({text: '06:00:00.0'});

        fakeNow = 1550;
        BenchRenderer.announceBlock({duration: 3000});

        // First in-block tick arrives 110 ms after announceBlock
        fakeNow = 1660;
        BenchRenderer.setClock({text: '06:00:00.1'});

        expect(BenchRenderer.getClockGap(), 'pre-block 550 ms gap must not contaminate the block window').toBeLessThanOrEqual(110)
    });

    test('clamps setClock and getClockGap to clock.end so post-block flush latency never inflates clockGap', () => {
        fakeNow = 2000;
        BenchRenderer.announceBlock({duration: 3000}); // block window [2000, 5000]

        for (let t = 2100; t <= 4950; t += 100) {
            fakeNow = t;
            BenchRenderer.setClock({text: `t=${t}`})
        }

        // Main thread unblocks at 5000 and queued VDOM flush delays getStats() until 5636
        fakeNow = 5636;
        expect(BenchRenderer.getClockGap(), 'getClockGap must clamp to clock.end (5000 - 4900 = 100 ms)').toBe(100);

        // Even if the next setClock arrives late after unblock (t = 5700), clock.gap stays clamped to clock.end
        fakeNow = 5700;
        BenchRenderer.setClock({text: 't=5700'});
        expect(BenchRenderer.getClockGap(), 'late post-block setClock must not record post-end elapsed time').toBe(100)
    });

    test('still reports the full block duration when zero clock ticks arrive during the block', () => {
        fakeNow = 3000;
        BenchRenderer.announceBlock({duration: 3000}); // block window [3000, 6000]

        // Zero setClock arrivals during [3000, 6000]; read occurs shortly after unblock
        fakeNow = 6120;
        expect(BenchRenderer.getClockGap(), 'a genuinely blocked clock must report the full 3000 ms block').toBe(3000)
    })
});
