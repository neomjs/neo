import {expect, test}              from '../../fixtures.mjs';
import {attachPageSharedAppWorker} from '../../sharedWorkerAppWorker.mjs';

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

        // 1. Switch to Geodesic Well preset and verify shared store updates
        await page.getByRole('button', {name: 'Geodesic Well'}).click();
        await expect.poll(async () => worker.evaluate(() => {
            const ws = Neo.manager.Instance.find({className: 'Neo.examples.worker.neonOptics.Workspace'})[0];
            return ws?.getStateProvider().getData('presetId')
        })).toBe('geodesic-well');

        // 2. Pop out Optical Elements into a separate OS browser window sharing the exact same SharedWorker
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

        // 4. Main-thread 3s freeze proof: page rAF stalls while Canvas Worker keeps painting WebGL2 caustics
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
        await expect(page.locator('.neon-optics-status')).toHaveAttribute('data-freeze-result', /frames/, {timeout: 20000});

        const
            freezeResult = JSON.parse(await page.locator('.neon-optics-status').getAttribute('data-freeze-result')),
            pageGap      = await page.evaluate(() => window.__opticsGap.max);

        expect(freezeResult.blockedMs).toBeGreaterThanOrEqual(2900);
        expect(pageGap).toBeGreaterThanOrEqual(2400);
        expect(freezeResult.frames, 'Canvas Worker kept painting WebGL2 frames under CI SwiftShader while main-thread rAF painted 0').toBeGreaterThanOrEqual(3);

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
    })
});
