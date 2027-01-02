import {expect, test}                              from '../../fixtures.mjs';
import {attachPageSharedAppWorker}                 from '../../sharedWorkerAppWorker.mjs';

const
    URL      = '/examples/worker/insideNeo/index.html?theme=neo-theme-neo-light',
    WATCHER  = `${URL}&watch=1`;

/**
 * @summary Opens the watched Calendar and its watcher window, both sharing one App Worker.
 * @param {Object} context Playwright browser context
 * @param {import('@playwright/test').Page} watched
 * @returns {Promise<import('@playwright/test').Page>}
 */
async function openWatcher(context, watched) {
    await watched.setViewportSize({width: 1440, height: 900});
    await watched.goto(URL);
    await expect(watched.locator('.neo-calendar-weekcomponent .neo-event').first()).toBeAttached({timeout: 30000});

    const watcher = await context.newPage();

    await watcher.setViewportSize({width: 1440, height: 900});
    await watcher.goto(WATCHER);
    await expect(watcher.locator('.inside-neo-canvas[data-drawn="true"]')).toBeVisible({timeout: 30000});

    return watcher
}

test.describe('examples/worker/insideNeo — watching a running app from the inside', () => {
    test.setTimeout(90000);

    test('AC-1: for three moments the number of lights equals the component count; AC-3 the watcher is excluded', async ({browser, context, page}) => {
        const watcher = await openWatcher(context, page),
              worker  = await attachPageSharedAppWorker({browser, page: watcher});

        expect(worker).toBeTruthy();

        const lights = () => worker.evaluate(() => {
            const canvas = Neo.manager.Component.items.find(item => item.className === 'Neo.examples.worker.insideNeo.WatcherCanvas'),
                  state  = Neo.ns('Neo.examples.worker.insideNeo.WatcherState'),
                  watched = Neo.manager.Component.items.filter(item => item.appName !== 'Neo.examples.worker.insideNeo.watcher');

            return {
                excludedCount: state.getData('excludedCount'),
                lights       : canvas?.nodeIds?.length || 0,
                watchedCount : watched.length
            }
        });

        for (const action of [async () => {}, async () => {
            await page.getByRole('button', {name: 'Open a dialog'}).click();
            await expect(page.locator('.neo-dialog')).toBeVisible()
        }, async () => {
            await page.getByRole('button', {name: 'Close dialog'}).click();
            await expect(page.locator('.neo-dialog')).toBeHidden()
        }]) {
            await action();
            await expect.poll(async () => {
                const {lights: count, watchedCount} = await lights();
                return count === watchedCount
            }, {message: 'lights equal the watched component count'}).toBe(true)
        }

        const {excludedCount} = await lights();
        expect(excludedCount, 'the watcher does not watch itself, and says so').toBeGreaterThan(0);
        await expect(watcher.locator('.inside-neo-counts')).toContainText(`${excludedCount} watcher component`);

        await worker.close()
    });

    test('AC-2: opening and closing a dialog adds and removes its components, the rest keeps its place; AC-6 idle draws nothing', async ({browser, context, page}) => {
        const watcher = await openWatcher(context, page),
              worker  = await attachPageSharedAppWorker({browser, page: watcher});

        const snapshot = () => worker.evaluate(() => {
            const canvas = Neo.manager.Component.items.find(item => item.className === 'Neo.examples.worker.insideNeo.WatcherCanvas');
            return {ids: [...canvas.nodeIds], positions: Array.from(canvas.scenePositions || [])}
        });

        const before = await snapshot();

        await page.getByRole('button', {name: 'Open a dialog'}).click();
        await expect(page.locator('.neo-dialog')).toBeVisible();

        await expect.poll(async () => (await snapshot()).ids.length, {message: 'the dialog adds lights'}).toBeGreaterThan(before.ids.length);
        const opened = await snapshot();

        await page.getByRole('button', {name: 'Close dialog'}).click();
        await expect(page.locator('.neo-dialog')).toHaveCount(0);

        await expect.poll(async () => (await snapshot()).ids.length, {message: 'closing the dialog removes its lights'}).toBe(before.ids.length);
        const closed = await snapshot();

        expect(closed.ids, 'the rest keeps its place').toEqual(before.ids);
        expect(closed.positions, 'and its position').toEqual(before.positions);
        expect(opened.ids).toEqual(expect.arrayContaining(before.ids));

        const stats = () => worker.evaluate(() => {
            const canvas = Neo.manager.Component.items.find(item => item.className === 'Neo.examples.worker.insideNeo.WatcherCanvas');
            return Neo.examples.worker.insideNeo.canvas.Renderer.getStats({windowId: canvas.windowId})
        });

        // Glow and store coalescing settle shortly after the close; idle starts from two reads that agree.
        await expect.poll(async () => {
            const previous = (await stats()).frames;

            await watcher.waitForTimeout(300);
            return (await stats()).frames === previous
        }, {message: 'frames settle after the dialog closes', timeout: 10000}).toBe(true);

        const frames = (await stats()).frames;

        await watcher.waitForTimeout(1000);
        expect((await stats()).frames, 'when nothing happens the watcher draws nothing').toBe(frames);

        await worker.close()
    });

    test('hovering marks the component in its window; clicking names its class and links to docs; AC-5 window opening adds a bough', async ({browser, context, page}) => {
        const watcher = await openWatcher(context, page),
              worker  = await attachPageSharedAppWorker({browser, page: watcher});

        const box = await watcher.locator('.inside-neo-canvas').boundingBox();

        await watcher.mouse.move(box.x + 740, box.y + 240);
        await expect(page.locator('.inside-neo-mark-overlay')).toBeVisible({timeout: 10000});

        await watcher.mouse.click(box.x + 740, box.y + 240);
        await expect(watcher.locator('.inside-neo-selected')).toContainText('Neo.');
        await expect(watcher.locator('.inside-neo-docs-link')).toHaveAttribute('href', /docs\/index\.html#\/reference\/Neo\./);

        await expect(watcher.locator('.inside-neo-counts')).toContainText('1 window');

        const popupPromise = context.waitForEvent('page');
        await page.getByRole('button', {name: 'Open another window'}).click();
        const popup = await popupPromise;
        await popup.waitForLoadState();
        await expect.poll(async () => watcher.locator('.inside-neo-counts').innerText(), {timeout: 20000}).toContain('2 windows');

        await worker.close()
    })
});
