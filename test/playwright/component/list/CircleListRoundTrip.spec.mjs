import {test, expect} from '@playwright/test';

const example = '/examples/list/circle/';

/**
 * @summary Opens the circle list example in a page, and so in an App Worker, of its own.
 *
 * The example keeps its normal imports. With `saved`, only its factory changes and returns that data.
 * @param {Object} browser
 * @param {String} baseURL
 * @param {String} [saved]
 * @returns {Promise<{app: Object, errors: String[], page: Object}>}
 */
async function open(browser, baseURL, saved) {
    const page   = await browser.newPage({baseURL, viewport: {width: 1440, height: 900}}),
          errors = [];

    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => message.type() === 'error' && errors.push(message.text()));

    await page.route(`**${example}neo-config.json`, async route => {
        const response = await route.fetch();

        // A dedicated worker belongs to this page alone
        return route.fulfill({json: {...await response.json(), useAiClient: false, useSharedWorkers: false}})
    });

    saved && await page.route(url => url.pathname === `${example}app.mjs` && !url.search, route => route.fulfill({
        contentType: 'text/javascript',
        body       : `
            const target = Neo.ns('Neo.examples.list.circle.MainContainer', true, Neo.overwrites ??= {});
            target.createExampleComponent = () => JSON.parse(${JSON.stringify(saved)});
            export const {onStart} = await import('./app.mjs?original');
        `
    }));

    await page.goto(`${example}index.html`);
    await expect(page.locator('.neo-animated-list .neo-list-item')).toHaveCount(6);

    const app = page.workers().find(worker => worker.url().includes('/worker/App'));

    // The layout is done once the plugin has measured the list
    await expect.poll(() => app.evaluate(() =>
        Object.values(Neo.apps)[0].mainView.exampleComponent.getPlugin('list-animate')?.columns ?? 0)).toBeGreaterThan(0);

    return {app, errors, page}
}

/**
 * @param {Object} app
 * @returns {Promise<{json: String, missing: String[], owned: Boolean, plugins: String[]}>}
 */
const read = app => app.evaluate(() => {
    const list    = Object.values(Neo.apps)[0].mainView.exampleComponent,
          missing = [],
          json    = JSON.stringify(list.toConfig({missing}));

    return {
        json,
        missing,
        owned  : list.plugins.every(plugin => plugin.owner === list),
        plugins: list.plugins.map(plugin => plugin.className)
    }
});

/**
 * @summary The names in the order of the Store, and in the order in which the items stand on the screen.
 * @param {Object} app
 * @param {Object} page
 * @returns {Promise<{shown: String[], store: String[]}>}
 */
async function getOrder(app, page) {
    const records = await app.evaluate(() => {
              const list = Object.values(Neo.apps)[0].mainView.exampleComponent;

              return list.store.items.map(record => ({id: list.getItemId(record), name: record.name}))
          }),
          boxes   = await page.locator('.neo-animated-list .neo-list-item').evaluateAll(nodes => nodes.map(node => {
              const {x, y} = node.getBoundingClientRect();

              return {id: node.id, x: Math.round(x), y: Math.round(y)}
          }));

    return {
        shown: boxes.sort((a, b) => a.y - b.y || a.x - b.x).map(({id}) => records.find(record => record.id === id)?.name),
        store: records.map(({name}) => name)
    }
}

test('CircleList: the saved example opens in a fresh App Worker and still animates its sort', async ({browser, baseURL}) => {
    const ascending  = ['Blue', 'Green', 'Orange', 'Pink', 'Red', 'Yellow'],
          descending = ascending.toReversed(),
          source     = await open(browser, baseURL),
          saved      = await read(source.app);

    await source.page.close();

    expect(saved.plugins).toEqual(['Neo.list.plugin.Animate']);
    expect(JSON.parse(saved.json)).toMatchObject({animate: true, className: 'Neo.list.Circle'});

    const {app, errors, page} = await open(browser, baseURL, saved.json);

    try {
        // One plugin, owned by the new list, and nothing piles up in what it says
        expect(await read(app)).toEqual({...saved, missing: [], owned: true});
        await expect.poll(() => getOrder(app, page)).toEqual({shown: ascending, store: ascending});

        await app.evaluate(() => {
            Object.values(Neo.apps)[0].mainView.exampleComponent.store.sort({direction: 'DESC', property: 'name'})
        });

        await expect.poll(() => getOrder(app, page)).toEqual({shown: descending, store: descending});
        expect(errors).toEqual([])
    } finally {
        await page.close()
    }
});
