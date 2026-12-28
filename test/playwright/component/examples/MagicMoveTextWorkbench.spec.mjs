import {expect, test} from '@playwright/test';

const prefix = '/examples/component/magicmovetext/';

/**
 * @summary Opens the Magic Move Text workbench. A `saved` JSON string replaces only the example's
 * factory, the way WorkbenchRoundTrip.spec.mjs reopens a saved view in a fresh App Worker.
 * @param {Object} browser
 * @param {String} baseURL
 * @param {String} [saved]
 * @returns {Promise<Object>} The page, its App Worker, the component id and the collected errors
 */
async function open(browser, baseURL, saved) {
    const page   = await browser.newPage({baseURL, viewport: {width: 1440, height: 900}}),
          errors = [];

    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => message.type() === 'error' && errors.push(message.text()));

    await page.route('**/*', async route => {
        const url = new URL(route.request().url());

        if (url.pathname === prefix + 'neo-config.json') {
            const response = await route.fetch();

            return route.fulfill({json: {...await response.json(), useAiClient: false, useSharedWorkers: false}})
        }
        if (saved && url.pathname === prefix + 'app.mjs' && !url.search) {
            return route.fulfill({contentType: 'text/javascript', body: `
                const target = Neo.ns('Neo.examples.component.magicmovetext.MainContainer', true, Neo.overwrites ??= {});
                target.createExampleComponent = () => JSON.parse(${JSON.stringify(saved)});
                export const {onStart} = await import('./app.mjs?original');
            `})
        }
        return route.continue()
    });

    await page.goto(prefix + 'index.html');
    await page.locator('.neo-example-container').first().waitFor({state: 'visible'});
    await page.evaluate(() => document.fonts.ready);

    const app = page.workers().find(worker => worker.url().includes('/worker/App')),
          id  = await app.evaluate(() => Object.values(Neo.apps)[0].mainView.exampleComponent.id);

    return {app, errors, id, page}
}

/**
 * @summary Waits until the worker finished its transition and the DOM shows the worker's text.
 * Polls often, since the example's cycle keeps a text settled for less than two seconds.
 * @param {Object} workbench
 * @param {String} text
 * @returns {Promise<Array[]>} [text, left, top] per visible character, in DOM order
 */
async function settled({app, id, page}, text) {
    const read = () => page.locator(`[id="${id}"] .neo-content .neo-char`).evaluateAll(nodes => nodes.map(node => [
        node.textContent,
        node.offsetLeft,
        node.offsetTop
    ]));

    await expect.poll(async () => [
        await app.evaluate(id => [Neo.get(id).isTransitioning, Neo.get(id).text], id),
        (await read()).map(([char]) => char).join('')
    ], {intervals: [50]}).toEqual([[false, text], text]);

    return read()
}

test('MagicMoveText reopens a workbench saved after its first cycle with readable letters', async ({browser, baseURL}) => {
    const source = await open(browser, baseURL),
          before = await settled(source, 'Magic Move'),
          saved  = await source.app.evaluate(id => JSON.stringify(Neo.get(id).toConfig()), source.id);

    await source.page.close();

    expect(JSON.parse(saved)).toMatchObject({text: 'Magic Move'});
    expect(new Set(before.map(([, left]) => left)).size).toBe(10);

    const reopened = await open(browser, baseURL, saved);

    try {
        expect(await settled(reopened, 'Magic Move')).toEqual(before);

        // Stop the cycle first, so only the probe assignments change the text
        await reopened.app.evaluate(id => {Neo.get(id).autoCycle = false}, reopened.id);

        for (const text of ['Probe A', 'Magic Move']) {
            await reopened.app.evaluate(([id, text]) => {Neo.get(id).text = text}, [reopened.id, text]);

            const lefts = (await settled(reopened, text)).map(([, left]) => left);

            // The DOM order follows the visual order once the transition settled
            expect(lefts).toEqual(lefts.toSorted((a, b) => a - b))
        }

        expect(reopened.errors).toEqual([])
    } finally {
        await reopened.page.close()
    }
});
