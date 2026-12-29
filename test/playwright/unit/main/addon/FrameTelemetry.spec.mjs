import {setup} from '../../../setup.mjs';

setup({
    appConfig: {
        name: 'FrameTelemetryTest'
    },
    neoConfig: {
        unitTestMode: true
    }
});

import fs             from 'node:fs';
import path           from 'node:path';
import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import FrameTelemetry from '../../../../../src/main/addon/FrameTelemetry.mjs';

test.describe('Neo.main.addon.FrameTelemetry', () => {
    let addon,
        nextRafId,
        originalCancelAnimationFrame,
        originalPerformanceObserver,
        originalRequestAnimationFrame,
        rafCallbacks,
        cancelledRafIds;

    test.beforeEach(() => {
        nextRafId                     = 1;
        rafCallbacks                  = new Map();
        cancelledRafIds               = [];
        originalRequestAnimationFrame = globalThis.requestAnimationFrame;
        originalCancelAnimationFrame  = globalThis.cancelAnimationFrame;
        originalPerformanceObserver   = globalThis.PerformanceObserver;

        globalThis.requestAnimationFrame = callback => {
            const id = nextRafId++;
            rafCallbacks.set(id, callback);
            return id
        };

        globalThis.cancelAnimationFrame = id => {
            cancelledRafIds.push(id);
            rafCallbacks.delete(id)
        }
    });

    test.afterEach(() => {
        addon?.destroy();
        addon = null;

        originalRequestAnimationFrame === undefined
            ? delete globalThis.requestAnimationFrame
            : globalThis.requestAnimationFrame = originalRequestAnimationFrame;

        originalCancelAnimationFrame === undefined
            ? delete globalThis.cancelAnimationFrame
            : globalThis.cancelAnimationFrame = originalCancelAnimationFrame;

        originalPerformanceObserver === undefined
            ? delete globalThis.PerformanceObserver
            : globalThis.PerformanceObserver = originalPerformanceObserver
    });

    const tickRaf = timestamp => {
        const entry = rafCallbacks.entries().next().value;
        expect(entry, 'expected an active requestAnimationFrame callback').toBeTruthy();
        const [id, callback] = entry;
        rafCallbacks.delete(id);
        callback(timestamp)
    };

    test('declares immediate readiness, expected remote methods, and honest null metrics before sampling', async () => {
        delete globalThis.PerformanceObserver;

        addon = Neo.create(FrameTelemetry);
        await addon.ready();

        expect(addon.isMainThreadAddon).toBe(true);
        expect(addon.preloadFilesDelay).toBe(false);
        expect(addon.remote.app).toEqual(expect.arrayContaining(['getSnapshot', 'reset', 'start', 'stop']));

        const snapshot = addon.getSnapshot();

        expect(snapshot).toEqual({
            isSampling: false,
            longTasks : {
                count          : null,
                maxDurationMs  : null,
                supported      : false,
                totalBlockingMs: null
            },
            raf        : {
                maxMs: null,
                p50Ms: null,
                p95Ms: null
            },
            sampleCount: 0,
            totalFrames: 0
        })
    });

    test('samples RAF p50/p95/max intervals, honors rolling sampleLimit clamping, and cleans up on stop/destroy', () => {
        delete globalThis.PerformanceObserver;

        addon = Neo.create(FrameTelemetry, {sampleLimit: 5});

        // Clamped to minSampleLimit (10)
        expect(addon.sampleLimit).toBe(FrameTelemetry.minSampleLimit);

        addon.start({reset: true});
        expect(addon.isSampling).toBe(true);
        expect(rafCallbacks.size).toBe(1);

        // First timestamp establishes baseline (0 intervals yet — never fabricates 0 ms)
        tickRaf(100);
        expect(addon.getSnapshot().raf).toEqual({maxMs: null, p50Ms: null, p95Ms: null});

        // Feed 12 intervals (rolling window of 10 keeps the last 10: [16, 16, 16, 16, 16, 16, 16, 20, 24, 48])
        const intervals = [100, 90, 16, 16, 16, 16, 16, 16, 16, 20, 24, 48];
        let   now       = 100;

        for (const dt of intervals) {
            now += dt;
            tickRaf(now)
        }

        const snapshot = addon.getSnapshot();

        expect(snapshot.totalFrames).toBe(12);
        expect(snapshot.sampleCount).toBe(10);
        expect(snapshot.raf).toEqual({
            maxMs: 48,
            p50Ms: 16,
            p95Ms: 48
        });

        const afterReset = addon.reset();
        expect(afterReset.isSampling).toBe(true);
        expect(afterReset.sampleCount).toBe(0);
        expect(afterReset.totalFrames).toBe(0);
        expect(afterReset.raf).toEqual({maxMs: null, p50Ms: null, p95Ms: null});

        const stopped = addon.stop();
        expect(stopped.isSampling).toBe(false);
        expect(rafCallbacks.size).toBe(0);
        expect(cancelledRafIds.length).toBeGreaterThanOrEqual(1)
    });

    test('observes PerformanceObserver longtask entries accurately and disconnects on stop/destroy', () => {
        const observerEvents = [];
        let   observerCb     = null;

        class MockPerformanceObserver {
            static supportedEntryTypes = ['mark', 'measure', 'longtask']

            constructor(cb) {
                observerCb = cb
            }

            disconnect() {
                observerEvents.push('disconnect')
            }

            observe(options) {
                observerEvents.push(['observe', options])
            }
        }

        globalThis.PerformanceObserver = MockPerformanceObserver;

        addon = Neo.create(FrameTelemetry);
        addon.start();

        expect(observerEvents).toEqual([['observe', {buffered: false, type: 'longtask'}]]);
        expect(addon.getSnapshot().longTasks).toEqual({
            count          : 0,
            maxDurationMs  : null,
            supported      : true,
            totalBlockingMs: 0
        });

        observerCb({
            getEntries: () => [
                {duration: 62.5},
                {duration: 115.25},
                {duration: NaN}
            ]
        });

        expect(addon.getSnapshot().longTasks).toEqual({
            count          : 2,
            maxDurationMs  : 115.25,
            supported      : true,
            totalBlockingMs: 77.75
        });

        addon.stop();
        expect(observerEvents).toContain('disconnect')
    });

    test('reports unsupported honestly when PerformanceObserver.observe throws for longtask', () => {
        class ThrowingObserver {
            static supportedEntryTypes = ['longtask']

            disconnect() {}

            observe() {
                throw new TypeError('longtask unsupported in this context')
            }
        }

        globalThis.PerformanceObserver = ThrowingObserver;

        addon = Neo.create(FrameTelemetry);
        addon.start();

        expect(addon.getSnapshot().longTasks).toEqual({
            count          : null,
            maxDurationMs  : null,
            supported      : false,
            totalBlockingMs: null
        })
    });

    test('resets RAF baseline across hidden-tab pauses so background time never inflates maxMs', () => {
        delete globalThis.PerformanceObserver;

        const originalDocument = globalThis.document;
        const listeners        = new Map();
        const mockDoc          = {
            hidden: false,
            addEventListener(type, fn) {
                if (!listeners.has(type)) listeners.set(type, new Set());
                listeners.get(type).add(fn)
            },
            removeEventListener(type, fn) {
                listeners.get(type)?.delete(fn)
            },
            dispatch(type) {
                for (const fn of [...(listeners.get(type) || [])]) fn({type})
            }
        };

        globalThis.document = mockDoc;

        try {
            addon = Neo.create(FrameTelemetry, {sampleLimit: 300});
            addon.start({reset: true});

            expect(listeners.get('visibilitychange')?.size).toBe(1);

            let now = 1000;
            tickRaf(now);

            // 100 foreground frames at 16 ms
            for (let i = 0; i < 100; i++) {
                now += 16;
                tickRaf(now)
            }

            // Tab goes hidden for 8 seconds
            mockDoc.hidden = true;
            mockDoc.dispatch('visibilitychange');

            now += 8000;

            // Tab returns to foreground
            mockDoc.hidden = false;
            mockDoc.dispatch('visibilitychange');

            // First resumed frame re-establishes baseline; 100 more foreground frames at 16 ms
            tickRaf(now);

            for (let i = 0; i < 100; i++) {
                now += 16;
                tickRaf(now)
            }

            const snapshot = addon.getSnapshot();

            expect(snapshot.sampleCount).toBe(200);
            expect(snapshot.raf).toEqual({
                maxMs: 16,
                p50Ms: 16,
                p95Ms: 16
            });

            // Hidden RAF tick (if fired while hidden) is also ignored without recording a delta
            mockDoc.hidden = true;
            now += 5000;
            tickRaf(now);
            mockDoc.hidden = false;
            now += 16;
            tickRaf(now);
            now += 16;
            tickRaf(now);

            expect(addon.getSnapshot().raf.maxMs).toBe(16);

            addon.stop();
            expect(listeners.get('visibilitychange')?.size).toBe(0)
        } finally {
            originalDocument === undefined
                ? delete globalThis.document
                : globalThis.document = originalDocument
        }
    });

    test('examples/grid/localFirstDesk neo-config.json opts into FrameTelemetry and SharedWorkers', () => {
        const cfgPath = path.resolve(process.cwd(), 'examples/grid/localFirstDesk/neo-config.json');
        const cfg     = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));

        expect(cfg.mainThreadAddons).toContain('FrameTelemetry');
        expect(cfg.useSharedWorkers).toBe(true)
    })
});
