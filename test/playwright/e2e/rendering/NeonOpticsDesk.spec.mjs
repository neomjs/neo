import {expect, test}                                      from '../../fixtures.mjs';
import {attachPageSharedAppWorker, attachPageSharedWorker} from '../../sharedWorkerAppWorker.mjs';

const URL = '/examples/worker/neonOptics/index.html';

/**
 * @summary Publishes a window's OS frame geometry through the real `Neo.manager.Window#onWindowPositionChange`
 * pipeline (including OS chrome offset) so `DeskCoordinator` updates its desktop `viewRect` deterministically.
 * @param {Object} worker Playwright CDP worker handle
 * @param {String} windowId
 * @param {{innerHeight: Number, innerWidth: Number, screenLeft: Number, screenTop: Number, chromeTop?: Number}} geom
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

test.describe('examples/worker/neonOptics — Across the Desk (Catch the Light) multi-window bench', () => {
    test.setTimeout(60000);

    test('aligns beams pixel-accurately across 3 OS windows, catches & drops spectrum on Receiver, and reflects back across the desk', async ({browser, context, page}) => {
        const errors = [];

        const watchErrors = target => {
            target.on('console',   msg => msg.type() === 'error' && !msg.location().url.endsWith('/favicon.ico') && errors.push(msg.text()));
            target.on('pageerror', err => errors.push(String(err)))
        };

        watchErrors(page);

        await page.setViewportSize({width: 1280, height: 800});
        await page.goto(`${URL}?theme=neo-theme-neo-dark`);
        await expect(page.locator('.neon-optics-bench-canvas[data-drawn="true"]')).toBeVisible({timeout: 30000});

        const worker = await attachPageSharedAppWorker({browser, page});
        expect(worker).toBeTruthy();

        // 1. Launch Across the Desk from Neon Optics' top bar and capture the spawned Prism & Receiver popups
        const popups = [];
        context.on('page', p => {
            watchErrors(p);
            popups.push(p)
        });

        await page.getByRole('button', {name: 'Across the Desk'}).click();
        await expect(page.locator('.neon-optics-desk-canvas[data-drawn="true"]'), 'Lamp OffscreenCanvas painted').toBeVisible({timeout: 20000});

        await expect.poll(() => popups.length, {timeout: 15000}).toBeGreaterThanOrEqual(2);

        const
            prismPage = popups.find(p => p.url().includes('desk=prism')) || popups[0],
            recPage   = popups.find(p => p.url().includes('desk=receiver')) || popups[1];

        try {
            await page.setViewportSize({width: 400, height: 360});
            await prismPage.setViewportSize({width: 360, height: 360});
            await recPage.setViewportSize({width: 360, height: 360});

            await expect(prismPage.locator('.neon-optics-desk-canvas[data-drawn="true"]'), 'Prism OffscreenCanvas painted').toBeVisible({timeout: 20000});
            await expect(recPage.locator('.neon-optics-desk-canvas[data-drawn="true"]'),   'Receiver OffscreenCanvas painted').toBeVisible({timeout: 20000});

            // All 3 windows share the exact same App SharedWorker and register into DeskCoordinator
            const [prismWorker, recWorker] = await Promise.all([
                attachPageSharedAppWorker({browser, page: prismPage}),
                attachPageSharedAppWorker({browser, page: recPage})
            ]);

            expect(prismWorker?.targetId).toBe(worker.targetId);
            expect(recWorker?.targetId).toBe(worker.targetId);

            // Wait until all 3 windows registered and their post-resize canvasRects settled before simulating desktop moves
            await expect.poll(async () => worker.evaluate(() => {
                const wins = [...Neo.examples.worker.neonOptics.DeskCoordinator.windows.values()];
                return wins.length === 3 && wins.every(w => w.canvasRect && w.canvasRect.width <= 400 && w.canvasRect.height <= 360)
            }), {timeout: 15000}).toBe(true);

            // Resolve windowIds by role
            const ids = await worker.evaluate(() => {
                const map = {};
                for (const [winId, entry] of Neo.examples.worker.neonOptics.DeskCoordinator.windows.entries()) {
                    map[entry.role] = {
                        canvasTop: entry.canvasRect?.top || 0,
                        height   : entry.canvasRect?.height || 320,
                        width    : entry.canvasRect?.width || 360,
                        winId
                    }
                }
                return map
            });

            expect(ids.lamp?.winId).toBeTruthy();
            expect(ids.prism?.winId).toBeTruthy();
            expect(ids.receiver?.winId).toBeTruthy();

            // 1b. Same-origin fallback (e.g. Wayland reporting 0,0 for every window): manual virtual offset controls unhide and shift viewRect
            await moveDeskWindow(worker, ids.lamp.winId,  {innerHeight: 360, innerWidth: 400, screenLeft: 0, screenTop: 0});
            await moveDeskWindow(worker, ids.prism.winId, {innerHeight: 360, innerWidth: 360, screenLeft: 0, screenTop: 0});
            await expect(prismPage.locator('.neon-optics-desk-offset-row')).toBeVisible({timeout: 5000});
            await prismPage.getByRole('button', {name: 'Move virtual window right'}).click();
            await expect.poll(async () => worker.evaluate(winId => {
                const e = Neo.examples.worker.neonOptics.DeskCoordinator.windows.get(winId);
                return {
                    applied: e && e.viewRect.x === Math.round(e.innerRect.x + (e.canvasRect?.left || 0) + e.virtualOffset.x),
                    vx     : e?.virtualOffset?.x ?? null
                }
            }, ids.prism.winId)).toEqual({applied: true, vx: 40});
            // Re-pin simulated 0,0 in case first pointer click triggered WindowPosition's one-shot armViewportProbe
            await moveDeskWindow(worker, ids.prism.winId, {innerHeight: 360, innerWidth: 360, screenLeft: 0, screenTop: 0});
            await expect(prismPage.locator('.neon-optics-desk-offset-row')).toBeVisible({timeout: 5000});
            await prismPage.getByRole('button', {name: 'Move virtual window left'}).click();
            await expect.poll(async () => worker.evaluate(winId => {
                const e = Neo.examples.worker.neonOptics.DeskCoordinator.windows.get(winId);
                return e?.virtualOffset?.x ?? null
            }, ids.prism.winId)).toBe(0);

            // 2. Position Lamp at (60, 200) and start Prism ABOVE the beam; verify offset row hides & Prism is dark
            await moveDeskWindow(worker, ids.lamp.winId,     {innerHeight: 360, innerWidth: 400, screenLeft: 60,  screenTop: 156});
            await moveDeskWindow(worker, ids.prism.winId,    {innerHeight: 360, innerWidth: 360, screenLeft: 540, screenTop: -240});
            await moveDeskWindow(worker, ids.receiver.winId, {innerHeight: 360, innerWidth: 360, screenLeft: 980, screenTop: 346});

            await expect(prismPage.locator('.neon-optics-desk-offset-row')).toBeHidden({timeout: 5000});
            await expect.poll(async () => worker.evaluate(() => {
                const prism = [...Neo.examples.worker.neonOptics.DeskCoordinator.windows.values()].find(e => e.role === 'prism');
                return prism?.canvasRect?.top || 0
            }), {timeout: 5000}).toBeLessThan(85);

            await expect.poll(async () => {
                const raw = await prismPage.locator('.neon-optics-desk-window').getAttribute('data-desk-capture');
                return raw ? JSON.parse(raw).beamsInWindow : -1
            }).toBe(0);
            await expect(prismPage.locator('.neon-optics-desk-window')).toHaveAttribute('data-desk-lit', 'false');
            await expect(recPage.locator('.neon-optics-desk-window')).toHaveAttribute('data-desk-lit', 'false');

            // Read Lamp's exact desktop beam Y coordinate (innerRect.y + canvasRect.top + localY)
            const lampGeom = await worker.evaluate(() => {
                const
                    coord = Neo.examples.worker.neonOptics.DeskCoordinator,
                    lamp  = [...coord.windows.values()].find(e => e.role === 'lamp'),
                    prism = [...coord.windows.values()].find(e => e.role === 'prism'),
                    rec   = [...coord.windows.values()].find(e => e.role === 'receiver');

                return {
                    lampBeamY   : lamp.worldElement.y,
                    prismCanvasT: prism.canvasRect?.top || 0,
                    prismLocalY : prism.localY,
                    recCanvasT  : rec.canvasRect?.top || 0,
                    recLocalY   : rec.localY
                }
            });

            // 3. Slide Prism down from ABOVE so its optical center meets Lamp's exact world Y across an 80 px desktop gap
            const
                prismInnerTop = Math.round(lampGeom.lampBeamY - lampGeom.prismCanvasT - lampGeom.prismLocalY),
                recInnerTop   = Math.round(lampGeom.lampBeamY + 205 - lampGeom.recCanvasT - lampGeom.recLocalY);

            await moveDeskWindow(worker, ids.prism.winId,    {chromeTop: 44, innerHeight: 360, innerWidth: 360, screenLeft: 540, screenTop: prismInnerTop - 44});
            await moveDeskWindow(worker, ids.receiver.winId, {chromeTop: 44, innerHeight: 360, innerWidth: 360, screenLeft: 980, screenTop: recInnerTop - 44});

            // Verify pixel-exact beam entry at Prism's left window edge AND full spectral capture on Receiver
            await expect.poll(async () => {
                const raw = await prismPage.locator('.neon-optics-desk-window').getAttribute('data-desk-capture');
                if (!raw) return {aligned: false, count: 0};
                const leftEntries = (JSON.parse(raw).entryPoints || []).filter(p => p.edge === 'left');
                return {
                    aligned: leftEntries.length > 0 && leftEntries.every(pt => Math.abs(pt.y - lampGeom.lampBeamY) <= 15),
                    count  : leftEntries.length
                }
            }, {
                message: 'white beam enters Prism window through its left edge at exact Lamp desktop Y (±15 px)',
                timeout: 10000
            }).toMatchObject({aligned: true});

            await expect(recPage.locator('.neon-optics-desk-window')).toHaveAttribute('data-desk-lit', 'true');
            const recCapture = JSON.parse(await recPage.locator('.neon-optics-desk-window').getAttribute('data-desk-capture'));
            expect(recCapture.receiver.capturedBands, 'Receiver catches dispersed rainbow bands across the second desktop gap').toBeGreaterThanOrEqual(9);
            expect(await recPage.locator('.neon-optics-band-pip.neon-optics-band-lit').count()).toBeGreaterThanOrEqual(9);

            // 4. Emmy's deliberate miss: slide Prism away to the LEFT/above -> Receiver goes dark immediately
            await moveDeskWindow(worker, ids.prism.winId, {chromeTop: 44, innerHeight: 360, innerWidth: 360, screenLeft: -500, screenTop: prismInnerTop - 44});

            await expect(recPage.locator('.neon-optics-desk-window')).toHaveAttribute('data-desk-lit', 'false');
            const darkCapture = JSON.parse(await recPage.locator('.neon-optics-desk-window').getAttribute('data-desk-capture'));
            expect(darkCapture.receiver.capturedBands, 'Receiver goes completely dark when Prism leaves the beam').toBe(0);
            expect(await recPage.locator('.neon-optics-band-pip.neon-optics-band-lit').count()).toBe(0);

            // Slide Prism back in from the LEFT -> Receiver lights back up immediately
            await moveDeskWindow(worker, ids.prism.winId, {chromeTop: 44, innerHeight: 360, innerWidth: 360, screenLeft: 540, screenTop: prismInnerTop - 44});
            await expect(recPage.locator('.neon-optics-desk-window')).toHaveAttribute('data-desk-lit', 'true');
            const relitCapture = JSON.parse(await recPage.locator('.neon-optics-desk-window').getAttribute('data-desk-capture'));
            expect(relitCapture.receiver.capturedBands).toBeGreaterThanOrEqual(9);

            // 5. Vega's back-reflection proof: switch Prism window to Mirror and position it across from Lamp -> rays reflect back into Lamp Window 1
            await prismPage.getByRole('button', {name: 'Mirror', exact: true}).click();
            await expect(prismPage.locator('.neon-optics-desk-window')).toHaveAttribute('data-desk-role', 'mirror');
            // Pointer click triggers WindowPosition's real armViewportProbe -> publishGeometry() on headless (0,0), so re-place the Mirror window across from Lamp
            await moveDeskWindow(worker, ids.prism.winId, {chromeTop: 44, innerHeight: 360, innerWidth: 360, screenLeft: 540, screenTop: prismInnerTop - 44});
            await expect.poll(async () => {
                const raw = await page.locator('.neon-optics-desk-window').getAttribute('data-desk-capture');
                return raw ? JSON.parse(raw).leftwardBeams : 0
            }, {timeout: 10000}).toBeGreaterThan(0);

            // Confirm DeskRenderer in the shared Canvas Worker rendered all 3 surfaces cleanly
            const workerStats = await worker.evaluate(async () => {
                const lamp = [...Neo.examples.worker.neonOptics.DeskCoordinator.windows.values()].find(e => e.role === 'lamp');
                return lamp.canvas.renderer.getDeskStats({windowId: lamp.windowId})
            });
            expect(workerStats.surfaceCount).toBe(3);
            expect(workerStats.totalSegments).toBeGreaterThan(10)
        } finally {
            for (const p of popups) {
                !p.isClosed() && await p.close().catch(() => null)
            }
        }

        // 6. Departed popups are evicted cleanly from both DeskCoordinator and Canvas-Worker DeskRenderer, and Bench restores
        await expect.poll(async () => worker.evaluate(() => Neo.examples.worker.neonOptics.DeskCoordinator.windows.size), {timeout: 10000}).toBe(1);
        await expect.poll(async () => worker.evaluate(async () => {
            const lamp  = [...Neo.examples.worker.neonOptics.DeskCoordinator.windows.values()].find(e => e.role === 'lamp');
            const stats = lamp && await lamp.canvas.renderer.getDeskStats({windowId: lamp.windowId});
            return stats?.surfaceCount ?? -1
        }), {timeout: 10000}).toBe(1);

        await page.getByRole('button', {name: 'Bench'}).click();
        await expect(page.locator('.neon-optics-workspace')).toBeVisible({timeout: 10000});

        expect(errors).toEqual([])
    });

    test('recovers a DeskSurface WebGL2 context loss inside the Canvas SharedWorker and repaints', async ({browser, context, page}) => {
        const errors = [],
              popups = [];

        const watchErrors = target => {
            target.on('console',   msg => msg.type() === 'error' && !msg.location().url.endsWith('/favicon.ico') && errors.push(msg.text()));
            target.on('pageerror', err => errors.push(String(err)))
        };

        watchErrors(page);
        context.on('page', p => {
            watchErrors(p);
            popups.push(p)
        });

        await page.setViewportSize({width: 1280, height: 800});
        await page.goto(`${URL}?theme=neo-theme-neo-dark`);
        await expect(page.locator('.neon-optics-bench-canvas[data-drawn="true"]')).toBeVisible({timeout: 30000});

        await page.getByRole('button', {name: 'Across the Desk'}).click();
        await expect(page.locator('.neon-optics-desk-canvas[data-drawn="true"]')).toBeVisible({timeout: 20000});

        const canvasWorker = await attachPageSharedWorker({browser, name: 'canvas', page});
        expect(canvasWorker).toBeTruthy();

        try {
            const targetCanvasId = await canvasWorker.evaluate(() => {
                const desk = Neo.examples.worker.neonOptics.canvas.DeskRenderer;

                for (const [id, surface] of desk.surfaces.entries()) {
                    if (surface.canRender) {
                        globalThis.__deskLoseExt = surface.context.getExtension('WEBGL_lose_context');
                        globalThis.__deskLoseExt.loseContext();
                        return id
                    }
                }

                return null
            });

            expect(targetCanvasId).toBeTruthy();

            await expect.poll(async () => canvasWorker.evaluate(id => {
                const surface = Neo.examples.worker.neonOptics.canvas.DeskRenderer.surfaces.get(id);
                return {
                    canRender    : surface?.canRender,
                    hasPrograms  : Boolean(surface?.glPrograms),
                    isContextLost: surface?.isContextLost
                }
            }, targetCanvasId)).toEqual({canRender: false, hasPrograms: false, isContextLost: true});

            const framesWhileLost = await canvasWorker.evaluate(id => Neo.examples.worker.neonOptics.canvas.DeskRenderer.surfaces.get(id)?.frames, targetCanvasId);

            await canvasWorker.evaluate(() => {
                globalThis.__deskLoseExt.restoreContext();
                return true
            });

            await expect.poll(async () => canvasWorker.evaluate(id => {
                const surface = Neo.examples.worker.neonOptics.canvas.DeskRenderer.surfaces.get(id);
                return {
                    canRender    : surface?.canRender,
                    frames       : surface?.frames,
                    hasPrograms  : Boolean(surface?.glPrograms),
                    isContextLost: surface?.isContextLost
                }
            }, targetCanvasId)).toMatchObject({canRender: true, hasPrograms: true, isContextLost: false});

            await expect.poll(async () => canvasWorker.evaluate(id => Neo.examples.worker.neonOptics.canvas.DeskRenderer.surfaces.get(id)?.frames, targetCanvasId))
                .toBeGreaterThan(framesWhileLost)
        } finally {
            await canvasWorker.close();

            for (const p of popups) {
                !p.isClosed() && await p.close().catch(() => null)
            }
        }

        expect(errors).toEqual([])
    })
});
