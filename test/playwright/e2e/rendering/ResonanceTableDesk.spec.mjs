import {expect, test}              from '../../fixtures.mjs';
import {attachPageSharedAppWorker} from '../../sharedWorkerAppWorker.mjs';

const URL = '/examples/worker/resonanceTable/index.html';

/**
 * @summary Publishes a window's OS frame geometry through `Neo.manager.Window#onWindowPositionChange`
 * so `DeskCoordinator` updates its desktop `viewRect` deterministically across headless Chromium windows.
 * @param {Object} worker Playwright CDP SharedWorker handle
 * @param {String} windowId
 * @param {{chromeTop?: Number, innerHeight: Number, innerWidth: Number, screenLeft: Number, screenTop: Number}} geom
 */
async function moveDeskWindow(worker, windowId, {chromeTop = 44, innerHeight, innerWidth, screenLeft, screenTop}) {
    await worker.evaluate(({chromeTop, innerHeight, innerWidth, screenLeft, screenTop, windowId}) => {
        Neo.manager.Window.onWindowPositionChange({
            innerHeight,
            innerWidth,
            outerHeight   : innerHeight + chromeTop,
            outerWidth    : innerWidth,
            screenLeft,
            screenTop,
            viewportOffset: {x: 0, y: chromeTop},
            windowId
        })
    }, {chromeTop, innerHeight, innerWidth, screenLeft, screenTop, windowId})
}

test.describe('examples/worker/resonanceTable — Across the Desk multi-window wave propagation', () => {
    test.setTimeout(60000);

    test('spawns Slit Barrier & Hydrophone popups sharing workers, propagates wave energy across desktop gaps, updates live on WindowPosition drag, and cleans up on popup close', async ({browser, context, page}) => {
        const errors      = [];
        const watchErrors = target => {
            target.on('console',   msg => msg.type() === 'error' && !msg.location().url.endsWith('/favicon.ico') && errors.push(msg.text()));
            target.on('pageerror', err => errors.push(String(err)))
        };

        watchErrors(page);

        await page.setViewportSize({width: 1280, height: 800});
        await page.goto(`${URL}?theme=neo-theme-neo-dark`);
        await expect(page.locator('.resonance-bench-canvas')).toBeVisible({timeout: 25000});

        const worker = await attachPageSharedAppWorker({browser, page});
        expect(worker).toBeTruthy();

        const popups = [];
        context.on('page', p => {
            watchErrors(p);
            popups.push(p)
        });

        // AC-1: Launch Across the Desk and spawn Slit Barrier & Hydrophone popups sharing the same App & Canvas Workers.
        await page.getByRole('button', {name: 'Across the Desk'}).click();
        await expect(page.locator('.resonance-desk-canvas[data-drawn="true"]'), 'Source DeskCanvas painted').toBeVisible({timeout: 20000});

        await expect.poll(() => Boolean(popups.find(p => p.url().includes('desk=slit')) && popups.find(p => p.url().includes('desk=hydrophone'))), {timeout: 15000}).toBe(true);

        const
            slitPage = popups.find(p => p.url().includes('desk=slit')),
            hydPage  = popups.find(p => p.url().includes('desk=hydrophone'));

        try {
            await page.setViewportSize({width: 400, height: 360});
            await slitPage.setViewportSize({width: 360, height: 360});
            await hydPage.setViewportSize({width: 360, height: 360});

            await expect(slitPage.locator('.resonance-desk-canvas[data-drawn="true"]'), 'Slit Barrier DeskCanvas painted').toBeVisible({timeout: 20000});
            await expect(hydPage.locator('.resonance-desk-canvas[data-drawn="true"]'),  'Hydrophone DeskCanvas painted').toBeVisible({timeout: 20000});

            // Verify all 3 windows share the exact same App SharedWorker instance.
            const [slitWorker, hydWorker] = await Promise.all([
                attachPageSharedAppWorker({browser, page: slitPage}),
                attachPageSharedAppWorker({browser, page: hydPage})
            ]);

            expect(slitWorker?.targetId).toBe(worker.targetId);
            expect(hydWorker?.targetId).toBe(worker.targetId);

            // Wait for all 3 desk windows to register in DeskCoordinator.
            await expect.poll(async () => worker.evaluate(() => {
                const wins = [...Neo.examples.worker.resonanceTable.DeskCoordinator.windows.getRange()];
                return wins.length === 3 && wins.every(w => w.canvasRect && w.canvasRect.width > 0)
            }), {timeout: 15000}).toBe(true);

            const ids = await worker.evaluate(() => {
                const map = {};
                for (const entry of Neo.examples.worker.resonanceTable.DeskCoordinator.windows.getRange()) {
                    map[entry.role] = entry.windowId
                }
                return map
            });

            expect(ids.source).toBeTruthy();
            expect(ids.slit).toBeTruthy();
            expect(ids.hydrophone).toBeTruthy();

            // AC-2: Position Source -> Slit Barrier -> Hydrophone across real desktop gaps (40 px each) and measure live wave arrival.
            await moveDeskWindow(worker, ids.source,     {innerHeight: 360, innerWidth: 400, screenLeft: 60,  screenTop: 120});
            await moveDeskWindow(worker, ids.slit,       {innerHeight: 360, innerWidth: 360, screenLeft: 500, screenTop: 120});
            await moveDeskWindow(worker, ids.hydrophone, {innerHeight: 360, innerWidth: 360, screenLeft: 900, screenTop: 120});

            // Wait for live PDE waves from Source to cross both desktop gaps through Slit Barrier into Hydrophone.
            await expect.poll(async () => {
                const raw = await hydPage.locator('.resonance-desk-window').getAttribute('data-desk-rms');
                return raw ? parseFloat(raw) : 0
            }, {timeout: 20000}).toBeGreaterThan(0.02);

            const
                initialRect   = await hydPage.locator('.resonance-desk-window').getAttribute('data-desk-rect'),
                initialRms    = parseFloat(await hydPage.locator('.resonance-desk-window').getAttribute('data-desk-rms')),
                getDeskSample = (probeWindowId = ids.hydrophone) => worker.evaluate(async winId => {
                    const
                        coord   = Neo.examples.worker.resonanceTable.DeskCoordinator,
                        carrier = coord.getCarrierWindow(),
                        entry   = coord.windows.get(winId),
                        tel     = await carrier?.canvas?.renderer?.getDeskTelemetry({windowId: carrier.windowId}),
                        probe   = tel?.probes?.find(p => p.id === `desk-${winId}`) || null;

                    return {
                        expectedX : entry?.viewRect && coord.worldRect ? Math.round(entry.viewRect.x + entry.localX - coord.worldRect.x) : null,
                        expectedY : entry?.viewRect && coord.worldRect ? Math.round(entry.viewRect.y + entry.localY - coord.worldRect.y) : null,
                        frameCount: tel?.frameCount || 0,
                        probe,
                        stepCount : tel?.stepCount || 0,
                        worldRect : coord.worldRect ? {...coord.worldRect} : null
                    }
                }, probeWindowId),
                getDeskStep   = () => getDeskSample().then(sample => sample.stepCount),
                initialStep   = await getDeskStep();

            // AC-3: Drag Hydrophone window inside padded margin and verify live coordinate update, continuous solver clock, and energized RMS shift.
            await moveDeskWindow(worker, ids.hydrophone, {innerHeight: 360, innerWidth: 360, screenLeft: 900, screenTop: 220});

            await expect.poll(async () => {
                return await hydPage.locator('.resonance-desk-window').getAttribute('data-desk-rect')
            }, {timeout: 10000}).not.toBe(initialRect);

            await expect.poll(async () => {
                const raw = await hydPage.locator('.resonance-desk-window').getAttribute('data-desk-rms');
                return raw ? Math.abs(parseFloat(raw) - initialRms) : 0
            }, {timeout: 10000}).toBeGreaterThan(0.001);
            expect(await getDeskStep()).toBeGreaterThan(initialStep);

            // AC-3 (bounds-crossing continuity): move Hydrophone to the padded edge, then 1 px past it;
            // verify worldRect expands while the GPU solver clock advances monotonically and live wave energy survives.
            const edgeInfo = await worker.evaluate(() => {
                const rect = Neo.examples.worker.resonanceTable.DeskCoordinator.worldRect;
                return {edgeX: rect.x + rect.width - 50 - 360, width: rect.width}
            });

            await moveDeskWindow(worker, ids.hydrophone, {innerHeight: 360, innerWidth: 360, screenLeft: edgeInfo.edgeX, screenTop: 120});

            let beforeCross = null;

            await expect.poll(async () => {
                const sample = await getDeskSample();

                if (sample.probe && sample.probe.x === sample.expectedX && sample.probe.y === sample.expectedY && sample.probe.rms > 0.015) {
                    beforeCross = sample;
                    return true
                }

                return false
            }, {timeout: 15000}).toBe(true);

            await moveDeskWindow(worker, ids.hydrophone, {innerHeight: 360, innerWidth: 360, screenLeft: edgeInfo.edgeX + 1, screenTop: 120});

            await expect.poll(async () => worker.evaluate(() => {
                return Neo.examples.worker.resonanceTable.DeskCoordinator.worldRect.width
            }), {timeout: 10000}).toBeGreaterThan(edgeInfo.width);

            const expectedAfter = await getDeskSample();
            expect(expectedAfter.expectedX, '1-px bounds cross must shift world-relative probe coordinate').not.toBe(beforeCross.expectedX);

            let landedFrame = null,
                afterCross  = null;

            await expect.poll(async () => {
                const sample = await getDeskSample();

                if (!sample.probe || sample.probe.x !== sample.expectedX || sample.probe.y !== sample.expectedY) {
                    return false
                }

                if (landedFrame === null) {
                    landedFrame = sample.frameCount;
                    return false
                }

                if (sample.frameCount >= landedFrame + 1) {
                    afterCross = sample;
                    return true
                }

                return false
            }, {intervals: [25, 50, 100], timeout: 10000}).toBe(true);

            expect(afterCross.stepCount, 'GPU solver clock must advance monotonically across 1-px bounds expansion').toBeGreaterThan(beforeCross.stepCount + 3);
            expect(afterCross.stepCount - beforeCross.stepCount, 'post-cross check must sample before a reset wave could re-traverse the desk').toBeLessThan(120);
            expect(afterCross.probe.rms, 'in-flight GPU wave field must remain energized across 1-px bounds expansion').toBeGreaterThan(0.012);

            // Surface-aware pause & resume: pausing just the Slit host keeps visible peers and shared solver stepping, and resume stays live.
            const stepBeforeSlitPause = await getDeskStep();
            await worker.evaluate(slitWinId => {
                const entry = Neo.examples.worker.resonanceTable.DeskCoordinator.windows.get(slitWinId);
                entry?.canvas?.pause()
            }, ids.slit);

            await expect.poll(async () => await getDeskStep(), {timeout: 10000}).toBeGreaterThan(stepBeforeSlitPause + 6);

            const stepBeforeSlitResume = await getDeskStep();
            await worker.evaluate(slitWinId => {
                const entry = Neo.examples.worker.resonanceTable.DeskCoordinator.windows.get(slitWinId);
                entry?.canvas?.resume()
            }, ids.slit);

            await expect.poll(async () => await getDeskStep(), {timeout: 10000}).toBeGreaterThan(stepBeforeSlitResume + 6);

            // AC-1: Spawn an additional Lens popup from the primary Source window.
            await page.getByRole('button', {name: 'Lens'}).click();
            await expect.poll(() => Boolean(popups.find(p => p.url().includes('desk=lens'))), {timeout: 15000}).toBe(true);
            const lensPage = popups.find(p => p.url().includes('desk=lens'));
            await expect(lensPage.locator('.resonance-desk-canvas[data-drawn="true"]')).toBeVisible({timeout: 20000});

            await expect.poll(async () => worker.evaluate(() => {
                return Neo.examples.worker.resonanceTable.DeskCoordinator.windows.count
            }), {timeout: 10000}).toBe(4);

            // AC-4: Closing spawned popups cleanly unregisters them without errors or orphaned animation loops.
            await lensPage.close();
            await slitPage.close();
            await hydPage.close();

            await expect.poll(async () => worker.evaluate(() => {
                return Neo.examples.worker.resonanceTable.DeskCoordinator.windows.count
            }), {timeout: 10000}).toBe(1);

            // Return to Bench mode cleanly.
            await page.getByRole('button', {name: 'Bench'}).click();
            await expect(page.locator('.resonance-bench-canvas')).toBeVisible({timeout: 10000});
            await expect.poll(async () => worker.evaluate(() => {
                return Neo.examples.worker.resonanceTable.DeskCoordinator.windows.count
            }), {timeout: 10000}).toBe(0);

            expect(errors, 'zero console or page errors across multi-window lifecycle').toEqual([])
        } finally {
            for (const p of popups) {
                if (!p.isClosed()) {
                    await p.close().catch(() => {})
                }
            }
        }
    })
});
