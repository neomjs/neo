import {expect, test}                                      from '../../fixtures.mjs';
import {attachPageSharedAppWorker, attachPageSharedWorker} from '../../sharedWorkerAppWorker.mjs';

const URL = '/examples/worker/neonOptics/index.html';

/**
 * @summary Pops out a named resident pane using the real Dock tab tear-out action button.
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').BrowserContext} context
 * @param {String} title
 * @param {String} key
 * @param {String} selector
 * @returns {Promise<import('@playwright/test').Page>}
 */
async function popOut(page, context, title, key, selector) {
    const header = page.locator('.neo-tab-header-toolbar').filter({
        has: page.getByRole('tab', {name: title, exact: true})
    });
    await header.getByRole('tab', {name: title, exact: true}).click();
    const action = header.locator('.neo-toolbar-action:has(.fa-window-restore)').filter({visible: true});
    await expect(action, `tear-out button visible for ${title}`).toHaveCount(1, {timeout: 8000});
    const [popup] = await Promise.all([context.waitForEvent('page', {timeout: 15000}), action.click({timeout: 8000})]);
    await popup.waitForURL(new RegExp(`[?&]tearout=${key}(?:&|#|$)`));
    await expect(popup.locator(selector)).toBeVisible({timeout: 20000});
    return popup
}

test.describe('examples/worker/neonOptics — multi-window WebGL2 caustic bench in Canvas Worker', () => {
    test.setTimeout(45000);

    test('renders WebGL2 caustics, survives 3s main-thread freeze, tears out across windows, and restores share URL', async ({page, context, browser}) => {
        const errors = [];

        page.on('console',   msg => msg.type() === 'error' && !msg.location().url.endsWith('/favicon.ico') && errors.push(msg.text()));
        page.on('pageerror', err => errors.push(String(err)));

        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(`${URL}?theme=neo-theme-neo-dark`);

        await expect(page.locator('.neon-optics-bench-canvas[data-drawn="true"]'), 'WebGL2 bench painted frame 1').toBeVisible({timeout: 30000});
        await expect(page.locator('.neon-optics-spectrum-canvas[data-drawn="true"]'), 'Spectral analyzer painted frame 1').toBeVisible({timeout: 30000});
        await expect(page.locator('.neon-optics-viewport')).toHaveClass(/neo-theme-neo-dark/);

        const worker = await attachPageSharedAppWorker({browser, page});
        expect(worker).toBeTruthy();

        // 1. Bidirectional Grid <-> Bench selection and collision-free element addition on default Chromatic Prism
        const historyBefore = await page.evaluate(() => history.length);

        await page.locator('.neon-optics-grid .neo-grid-row', {hasText: 'Concave Collector Mirror'}).click();
        await expect(page.locator('.neon-optics-grid .neo-grid-row.neo-selected')).toContainText('Concave Collector Mirror');
        await expect.poll(async () => worker.evaluate(() => {
            const ws = Neo.manager.Instance.find({className: 'Neo.examples.worker.neonOptics.Workspace'})[0];
            return ws?.getStateProvider().getData('selectedId')
        })).toBe('mirror-1');

        // Bench -> Grid selection sync via Workspace#selectElement (same path as BenchCanvas pointer hit)
        await worker.evaluate(() => {
            const ws = Neo.manager.Instance.find({className: 'Neo.examples.worker.neonOptics.Workspace'})[0];
            ws.selectElement('prism-2')
        });
        await expect(page.locator('.neon-optics-grid .neo-grid-row.neo-selected')).toContainText('Crown Analyzer Prism');

        // Adding + Prism and + Mirror on Chromatic Prism must not collide with preset ids prism-1/prism-2/mirror-1
        const defaultCount = await worker.evaluate(() => {
            const ws = Neo.manager.Instance.find({className: 'Neo.examples.worker.neonOptics.Workspace'})[0];
            return ws.getElementsStore().getCount()
        });
        await page.getByRole('button', {name: '+ Prism'}).click();
        await expect.poll(async () => worker.evaluate(() => {
            const ws = Neo.manager.Instance.find({className: 'Neo.examples.worker.neonOptics.Workspace'})[0];
            return {count: ws.getElementsStore().getCount(), selectedId: ws.getStateProvider().getData('selectedId')}
        })).toEqual({count: defaultCount + 1, selectedId: 'prism-3'});

        await page.getByRole('button', {name: '+ Mirror'}).click();
        await expect.poll(async () => worker.evaluate(() => {
            const ws = Neo.manager.Instance.find({className: 'Neo.examples.worker.neonOptics.Workspace'})[0];
            return {count: ws.getElementsStore().getCount(), selectedId: ws.getStateProvider().getData('selectedId')}
        })).toEqual({count: defaultCount + 2, selectedId: 'mirror-2'});

        // Edits use history.replaceState (replace: true) so Back history never grows
        expect(await page.evaluate(() => history.length), 'hash edits use replaceState rather than pushing history').toBe(historyBefore);

        // 2. Switch to Geodesic Well preset and verify shared store updates
        await page.getByRole('button', {name: 'Geodesic Well'}).click();
        await expect.poll(async () => worker.evaluate(() => {
            const ws = Neo.manager.Instance.find({className: 'Neo.examples.worker.neonOptics.Workspace'})[0];
            return ws?.getStateProvider().getData('presetId')
        })).toBe('geodesic-well');

        // 3. Pop out Optical Elements into a separate OS browser window sharing the exact same SharedWorker
        const popup = await popOut(page, context, 'Elements', 'elements', '.neon-optics-elements-pane');
        try {
            const popupWorker = await attachPageSharedAppWorker({browser, page: popup});
            expect(popupWorker?.targetId).toBe(worker.targetId);

            // Add a prism from the detached window and confirm the shared store receives it
            const beforeCount = await worker.evaluate(() => {
                const ws = Neo.manager.Instance.find({className: 'Neo.examples.worker.neonOptics.Workspace'})[0];
                return ws.getElementsStore().getCount()
            });

            await popup.getByRole('button', {name: '+ Prism'}).click();
            await expect.poll(async () => worker.evaluate(() => {
                const ws = Neo.manager.Instance.find({className: 'Neo.examples.worker.neonOptics.Workspace'})[0];
                return ws.getElementsStore().getCount()
            })).toBe(beforeCount + 1);

            // Mutate angle from the detached window
            const beforeAngle = await worker.evaluate(() => {
                const ws = Neo.manager.Instance.find({className: 'Neo.examples.worker.neonOptics.Workspace'})[0];
                const id = ws.getStateProvider().getData('selectedId');
                return ws.getElementsStore().get(id)?.angle
            });
            await popup.getByRole('button', {name: '+10°'}).click();
            await expect.poll(async () => worker.evaluate(() => {
                const ws = Neo.manager.Instance.find({className: 'Neo.examples.worker.neonOptics.Workspace'})[0];
                const id = ws.getStateProvider().getData('selectedId');
                return ws.getElementsStore().get(id)?.angle
            })).toBe(beforeAngle + 10)
        } finally {
            await popup.close()
        }

        // Pane returns back to the main window after popup close
        await expect(page.locator('.neon-optics-elements-pane')).toBeVisible({timeout: 15000});

        // 3. Share URL hash round-trip on reload
        await page.getByRole('button', {name: 'Share URL'}).click();
        const status = page.locator('.neon-optics-status');
        await expect(status).toHaveAttribute('data-share-hash', /^#bench=/, {timeout: 10000});
        const shareHash     = await status.getAttribute('data-share-hash');
        const expectedCount = await worker.evaluate(() => {
            const ws = Neo.manager.Instance.find({className: 'Neo.examples.worker.neonOptics.Workspace'})[0];
            return ws.getElementsStore().getCount()
        });

        await page.goto(`${URL}?theme=neo-theme-neo-dark${shareHash}`);
        await expect(page.locator('.neon-optics-bench-canvas[data-drawn="true"]')).toBeVisible({timeout: 30000});
        const reloadedWorker = await attachPageSharedAppWorker({browser, page});
        await expect.poll(async () => reloadedWorker.evaluate(() => {
            const ws = Neo.manager.Instance.find({className: 'Neo.examples.worker.neonOptics.Workspace'})[0];
            return {
                count   : ws?.getElementsStore().getCount(),
                presetId: ws?.getStateProvider().getData('presetId')
            }
        })).toEqual({count: expectedCount, presetId: 'geodesic-well'});

        // 4. Main-thread 3s freeze proof on Chromatic Prism: page rAF stalls while Canvas Worker & App Worker keep running
        await page.getByRole('button', {name: 'Chromatic Prism'}).click();
        await expect.poll(async () => reloadedWorker.evaluate(() => {
            const ws = Neo.manager.Instance.find({className: 'Neo.examples.worker.neonOptics.Workspace'})[0];
            return ws?.getStateProvider().getData('presetId')
        })).toBe('chromatic-prism');

        await page.evaluate(() => {
            window.__opticsGap = {last: performance.now(), max: 0};
            const tick = now => {
                window.__opticsGap.max  = Math.max(window.__opticsGap.max, now - window.__opticsGap.last);
                window.__opticsGap.last = now;
                requestAnimationFrame(tick)
            };
            requestAnimationFrame(tick)
        });

        await page.getByRole('button', {name: 'Freeze Main Thread (3s)'}).click();
        await expect(page.locator('.neon-optics-status')).toHaveAttribute('data-freeze-result', /clockGap/, {timeout: 20000});

        const
            freezeResult = JSON.parse(await page.locator('.neon-optics-status').getAttribute('data-freeze-result')),
            pageGap      = await page.evaluate(() => window.__opticsGap.max);

        expect(freezeResult.blockedMs,   'main thread blocked for the full 3 s window').toBeGreaterThanOrEqual(2900);
        expect(pageGap,                  'page requestAnimationFrame painted 0 frames during the block').toBeGreaterThanOrEqual(2400);
        expect(freezeResult.clockWrites, 'App Worker kept emitting 10 Hz clock ticks throughout the 3 s block').toBeGreaterThanOrEqual(20);
        expect(freezeResult.clockGap,    'Canvas Worker received App Worker clock continuously with < 800 ms max gap').toBeLessThan(800);
        expect(freezeResult.frames,      'Canvas Worker rAF loop painted live WebGL2 frames strictly inside the block window').toBeGreaterThanOrEqual(15);

        // 5. Light theme switch works cleanly
        await page.locator('.neo-themeswitcher').first().click();
        await expect(page.locator('.neon-optics-viewport')).toHaveClass(/neo-theme-neo-light/);

        expect(errors).toEqual([])
    });

    test('renders cleanly in tabbed layout on a phone viewport (390 × 844) with zero console errors', async ({page}) => {
        const errors = [];

        page.on('console',   msg => msg.type() === 'error' && !msg.location().url.endsWith('/favicon.ico') && errors.push(msg.text()));
        page.on('pageerror', err => errors.push(String(err)));

        await page.setViewportSize({width: 390, height: 844});
        await page.goto(`${URL}?theme=neo-theme-neo-dark`);

        await expect(page.locator('.neon-optics-bench-canvas[data-drawn="true"]')).toBeVisible({timeout: 30000});
        await expect(page.getByRole('tab', {name: 'Elements', exact: true})).toBeVisible();
        await expect(page.getByRole('tab', {name: 'Spectrum', exact: true})).toBeVisible();

        await page.getByRole('tab', {name: 'Elements', exact: true}).click();
        await expect(page.locator('.neon-optics-elements-pane')).toBeVisible();

        await page.getByRole('tab', {name: 'Spectrum', exact: true}).click();
        await expect(page.locator('.neon-optics-spectrum-canvas[data-drawn="true"]')).toBeVisible({timeout: 20000});

        expect(errors).toEqual([])
    });

    test('recovers cleanly from real WebGL2 context loss inside the Canvas SharedWorker and resumes drawing', async ({browser, page}) => {
        const errors = [];

        page.on('console',   msg => msg.type() === 'error' && !msg.location().url.endsWith('/favicon.ico') && errors.push(msg.text()));
        page.on('pageerror', err => errors.push(String(err)));

        await page.setViewportSize({width: 1280, height: 800});
        await page.goto(`${URL}?theme=neo-theme-neo-dark`);
        await expect(page.locator('.neon-optics-bench-canvas[data-drawn="true"]')).toBeVisible({timeout: 30000});

        const canvasWorker = await attachPageSharedWorker({browser, name: 'canvas', page});
        expect(canvasWorker).toBeTruthy();

        try {
            await canvasWorker.evaluate(() => {
                const renderer = Neo.examples.worker.neonOptics.canvas.BenchRenderer;
                globalThis.__neonOpticsLoseExt = renderer.context.getExtension('WEBGL_lose_context');
                globalThis.__neonOpticsLoseExt.loseContext();
                return true
            });

            await expect.poll(async () => canvasWorker.evaluate(() => {
                const renderer = Neo.examples.worker.neonOptics.canvas.BenchRenderer;
                return {
                    canRender    : renderer.canRender,
                    hasPrograms  : Boolean(renderer.glPrograms),
                    isContextLost: renderer.isContextLost
                }
            })).toEqual({canRender: false, hasPrograms: false, isContextLost: true});

            await canvasWorker.evaluate(() => {
                globalThis.__neonOpticsLoseExt.restoreContext();
                return true
            });

            await expect.poll(async () => canvasWorker.evaluate(() => {
                const renderer = Neo.examples.worker.neonOptics.canvas.BenchRenderer;
                return {
                    canRender    : renderer.canRender,
                    hasPrograms  : Boolean(renderer.glPrograms),
                    isContextLost: renderer.isContextLost
                }
            })).toEqual({canRender: true, hasPrograms: true, isContextLost: false});

            // A lost canvas keeps its last bitmap on screen, so consecutive captures verify live frames resumed
            const box  = await page.locator('.neon-optics-bench-canvas').boundingBox();
            const clip = {
                height: Math.round(box.height * 0.6),
                width : Math.round(box.width  * 0.6),
                x     : Math.round(box.x + box.width  * 0.2),
                y     : Math.round(box.y + box.height * 0.2)
            };

            let previous = await page.screenshot({clip});

            await expect.poll(async () => {
                const current = await page.screenshot({clip}),
                      changed = !current.equals(previous);

                previous = current;
                return changed
            }, {message: 'bench canvas paints new animated frames after WebGL context restore', timeout: 10000}).toBe(true)
        } finally {
            await canvasWorker.close()
        }

        expect(errors).toEqual([])
    })
});
