import {expect, test}                                      from '../../fixtures.mjs';
import {attachPageSharedAppWorker, attachPageSharedWorker} from '../../sharedWorkerAppWorker.mjs';
import {keepResolutionQueries, setRatio}                   from '../utils/pixelRatio.mjs';

/**
 * @summary A canvas is as sharp as the monitor its own window is on. Two windows share one App Worker, as on a laptop
 * with an external monitor beside it, and a window that is dragged from one to the other changes its ratio on the way.
 *
 * Fixture: `examples/component/graphScene` with SharedWorkers, and a sparkline in the second window.
 */
const
    EXAMPLE = '/examples/component/graphScene/index.html',
    SIZE    = {height: 600, width: 800};

/**
 * @summary Opens the example and waits until its canvas is there.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<String>} The window's id
 */
const openWindow = async page => {
    await page.goto(EXAMPLE);
    await expect(page.locator('canvas.neo-graph-scene')).toBeVisible({timeout: 30000});

    return page.evaluate(() => Neo.worker.Manager.windowId)
};

test.describe('A canvas follows the pixel ratio of its own window', () => {
    test.use({deviceScaleFactor: 2, viewport: SIZE});

    test('two windows of one app draw at their own ratios, and a window that changes monitors follows', async ({browser, context, page}) => {
        await context.route('**/examples/component/graphScene/neo-config.json*', async route => {
            const response = await route.fetch({maxRetries: 2}), json = JSON.parse(await response.text());

            await route.fulfill({response, body: JSON.stringify({...json, useSharedWorkers: true})})
        });

        const first = await openWindow(page);

        // opened by the first window, so that both use one Canvas Worker, too
        const [popup] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => {window.open('about:blank')})]),
              session = await context.newCDPSession(popup),
              moveTo  = deviceScaleFactor => setRatio({deviceScaleFactor, page: popup, session, size: SIZE});

        await popup.addInitScript(keepResolutionQueries);
        await moveTo(1);

        const second       = await openWindow(popup),
              appWorker    = await attachPageSharedAppWorker({browser, page}),
              canvasWorker = await attachPageSharedWorker({browser, name: 'canvas', page});

        try {
            // device pixels per CSS pixel of the buffer that the window's renderer draws into
            const drawnRatio = windowId => appWorker.evaluate(async windowId => {
                const host    = Neo.apps[windowId].mainView.getReference('canvas'),
                      stats   = await host.getStats(),
                      {width} = await host.getDomRect();

                return stats ? Math.round(stats.canvas[0] / width * 100) / 100 : 0
            }, windowId);

            const sparkline = await appWorker.evaluate(async windowId => {
                const {default: module} = await import(`${location.origin}/src/component/Sparkline.mjs`);

                return Neo.apps[windowId].mainView.add({module, flex: 'none', height: 40, values: [1, 3, 2, 5], width: 200}).id
            }, second);

            const sparklineRatio = () => canvasWorker.evaluate(id => {
                const item = Neo.canvas.Sparkline?.items.get(id);

                return item?.width ? Math.round(item.canvas.width / item.width * 100) / 100 : 0
            }, sparkline);

            await expect.poll(() => drawnRatio(first),  {message: 'the first window, ratio 2'}).toBe(2);
            await expect.poll(() => drawnRatio(second), {message: 'the second window, ratio 1'}).toBe(1);
            await expect.poll(sparklineRatio,           {message: 'the sparkline beside it'}).toBe(1);

            await moveTo(1.5);
            await expect.poll(() => drawnRatio(second), {message: 'the second window on a sharper monitor'}).toBe(1.5);
            await expect.poll(sparklineRatio,           {message: 'the sparkline goes with it'}).toBe(1.5);
            expect(await drawnRatio(first), 'the first window stays as it is').toBe(2);

            await moveTo(1);
            await expect.poll(() => drawnRatio(second), {message: 'and back'}).toBe(1)
        } finally {
            await appWorker.close();
            await canvasWorker.close()
        }
    })
});
