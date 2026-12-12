import {expect, test}              from '../../fixtures.mjs';
import {attachPageSharedAppWorker} from '../../sharedWorkerAppWorker.mjs';

const URL = '/examples/worker/aetherTunnel/index.html';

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

test.describe('examples/worker/aetherTunnel — Across the Desk multi-window wake and telemetry', () => {
    test.setTimeout(90000);

    test('spawns Wake Chamber, Secondary Obstacle, and detached Telemetry popups sharing workers, propagates wake across desktop gaps, updates live on AoA tilt, and cleans up on popup close', async ({browser, context, page}) => {
        const
            errors      = [],
            watchErrors = target => {
                target.on('console',   msg => msg.type() === 'error' && !msg.location().url.endsWith('/favicon.ico') && errors.push(msg.text()));
                target.on('pageerror', err => errors.push(String(err)))
            };

        watchErrors(page);

        await page.setViewportSize({width: 1280, height: 800});
        await page.goto(`${URL}?theme=neo-theme-neo-dark`);
        await expect(page.locator('.aether-tunnel-canvas')).toBeVisible({timeout: 25000});

        const worker = await attachPageSharedAppWorker({browser, page});
        expect(worker).toBeTruthy();

        const popups = [];
        context.on('page', p => {
            watchErrors(p);
            popups.push(p)
        });

        // AC-1: Launch Across the Desk -> spawns Wake Chamber and detached Telemetry sharing App & Canvas Workers
        await page.getByRole('button', {name: 'Across the Desk'}).click();
        await expect(page.locator('.aether-desk-canvas[data-drawn="true"]'), 'Intake DeskCanvas painted').toBeVisible({timeout: 25000});

        await expect.poll(() => Boolean(
            popups.find(p => p.url().includes('desk=wake')) &&
            popups.find(p => p.url().includes('desk=telemetry'))
        ), {timeout: 20000}).toBe(true);

        const
            wakePage = popups.find(p => p.url().includes('desk=wake')),
            telPage  = popups.find(p => p.url().includes('desk=telemetry'));

        try {
            await page.setViewportSize({width: 540, height: 420});
            await wakePage.setViewportSize({width: 420, height: 380});
            await telPage.setViewportSize({width: 560, height: 500});

            await expect(wakePage.locator('.aether-desk-canvas[data-drawn="true"]'), 'Wake Chamber DeskCanvas painted').toBeVisible({timeout: 25000});
            await expect(telPage.locator('.aether-desk-polar'), 'Detached Telemetry PolarCanvas visible').toBeVisible({timeout: 25000});

            // Spawn Secondary Obstacle popup on demand as well (full AC-1 coverage)
            await page.getByRole('button', {name: '+ Obstacle'}).click();
            await expect.poll(() => Boolean(popups.find(p => p.url().includes('desk=obstacle'))), {timeout: 20000}).toBe(true);

            const obsPage = popups.find(p => p.url().includes('desk=obstacle'));
            await obsPage.setViewportSize({width: 420, height: 380});
            await expect(obsPage.locator('.aether-desk-canvas[data-drawn="true"]'), 'Secondary Obstacle DeskCanvas painted').toBeVisible({timeout: 25000});

            // Verify all 4 OS windows share the exact same App SharedWorker instance
            const [wakeWorker, telWorker, obsWorker] = await Promise.all([
                attachPageSharedAppWorker({browser, page: wakePage}),
                attachPageSharedAppWorker({browser, page: telPage}),
                attachPageSharedAppWorker({browser, page: obsPage})
            ]);

            expect(wakeWorker?.targetId).toBe(worker.targetId);
            expect(telWorker?.targetId).toBe(worker.targetId);
            expect(obsWorker?.targetId).toBe(worker.targetId);

            // Wait for all 4 windows to register in DeskCoordinator
            await expect.poll(async () => worker.evaluate(() => {
                const wins = [...Neo.examples.worker.aetherTunnel.DeskCoordinator.windows.values()];
                return wins.length === 4 && wins.filter(w => w.role !== 'telemetry').every(w => w.canvasRect && w.canvasRect.width > 0)
            }), {timeout: 20000}).toBe(true);

            const ids = await worker.evaluate(() => {
                const map = {};
                for (const [winId, entry] of Neo.examples.worker.aetherTunnel.DeskCoordinator.windows.entries()) {
                    map[entry.role] = winId
                }
                return map
            });

            expect(ids.intake).toBeTruthy();
            expect(ids.wake).toBeTruthy();
            expect(ids.obstacle).toBeTruthy();
            expect(ids.telemetry).toBeTruthy();

            // Close Secondary Obstacle first so Intake -> Wake Chamber gap is clean for AC-2 vertical wake sweep
            await obsPage.close();
            await expect.poll(async () => worker.evaluate(() => {
                return Neo.examples.worker.aetherTunnel.DeskCoordinator.windows.size
            }), {timeout: 15000}).toBe(3);

            // Switch to High-Lift / Steep AoA (16°) so strong vortices shed across the desktop gap
            await page.getByRole('button', {name: '+4°'}).click();
            await page.getByRole('button', {name: '+4°'}).click();
            await page.getByRole('button', {name: '+4°'}).click();

            // AC-2: Place Intake (0,0) -> 40 px desktop gap -> Wake Chamber inline downstream (540,0)
            await moveDeskWindow(worker, ids.intake, {chromeTop: 0, innerHeight: 380, innerWidth: 500, screenLeft: 0,   screenTop: 0});
            await moveDeskWindow(worker, ids.wake,   {chromeTop: 0, innerHeight: 380, innerWidth: 420, screenLeft: 540, screenTop: 0});

            await expect.poll(async () => {
                const
                    curl   = parseFloat(await wakePage.locator('.aether-desk-window').getAttribute('data-wake-curl') || '0'),
                    inWake = await wakePage.locator('.aether-desk-window').getAttribute('data-wake-in');

                return curl > 0.15 && inWake === 'true'
            }, {timeout: 20000}).toBe(true);

            const
                inlineCurl    = parseFloat(await wakePage.locator('.aether-desk-window').getAttribute('data-wake-curl')),
                inlineDeficit = parseFloat(await wakePage.locator('.aether-desk-window').getAttribute('data-wake-deficit')),
                inlineRect    = await wakePage.locator('.aether-desk-window').getAttribute('data-desk-rect');

            // Slide Wake Chamber vertically out of the wake band -> drops immediately into Calm Laminar
            await moveDeskWindow(worker, ids.wake, {chromeTop: 0, innerHeight: 380, innerWidth: 420, screenLeft: 540, screenTop: 380});

            await expect.poll(async () => {
                return await wakePage.locator('.aether-desk-window').getAttribute('data-desk-rect')
            }, {timeout: 10000}).not.toBe(inlineRect);

            await expect.poll(async () => {
                const
                    curl    = parseFloat(await wakePage.locator('.aether-desk-window').getAttribute('data-wake-curl')    || '99'),
                    deficit = parseFloat(await wakePage.locator('.aether-desk-window').getAttribute('data-wake-deficit') || '99'),
                    regime  = await wakePage.locator('.aether-desk-window').getAttribute('data-wake-regime');

                return curl < inlineCurl * 0.5 && deficit < inlineDeficit && regime === 'Calm Laminar'
            }, {timeout: 15000}).toBe(true);

            // AC-3: Return Wake Chamber inline and tilt Angle of Attack in Window 1 -> updates detached Telemetry & Wake live
            await moveDeskWindow(worker, ids.wake, {chromeTop: 0, innerHeight: 380, innerWidth: 420, screenLeft: 540, screenTop: 0});

            const revBeforeTilt = parseInt(await telPage.locator('.aether-desk-window').getAttribute('data-telemetry-rev') || '0', 10);

            await page.getByRole('button', {name: '+4°'}).click();

            await expect.poll(async () => {
                const
                    angle = await telPage.locator('.aether-desk-window').getAttribute('data-telemetry-angle'),
                    rev   = parseInt(await telPage.locator('.aether-desk-window').getAttribute('data-telemetry-rev') || '0', 10),
                    cl    = await telPage.locator('.aether-desk-window').getAttribute('data-telemetry-cl');

                return angle === '20' && rev > revBeforeTilt && cl !== null
            }, {timeout: 15000}).toBe(true);

            // Record Run inside the detached Telemetry window
            await expect(telPage.getByRole('button', {name: 'Record Run'})).toBeEnabled({timeout: 10000});
            await telPage.getByRole('button', {name: 'Record Run'}).click();
            await expect.poll(async () => {
                return await telPage.locator('.aether-desk-grid .neo-grid-row').count()
            }, {timeout: 10000}).toBeGreaterThanOrEqual(1);

            // AC-4: Closing popups cleanly unregisters them without errors or leaked loops
            await wakePage.close();
            await telPage.close();

            await expect.poll(async () => worker.evaluate(() => {
                return Neo.examples.worker.aetherTunnel.DeskCoordinator.windows.size
            }), {timeout: 15000}).toBe(1);

            await page.getByRole('button', {name: 'Bench'}).click();
            await expect(page.locator('.aether-tunnel-canvas')).toBeVisible({timeout: 15000});
            await expect.poll(async () => worker.evaluate(() => {
                const coord = Neo.examples.worker.aetherTunnel.DeskCoordinator;
                return coord.windows.size === 0 && coord.telemetryTimer === null
            }), {timeout: 15000}).toBe(true);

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
