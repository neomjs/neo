import {expect, test} from '@playwright/test';

/**
 * @summary Verifies that passing an initial `selectedIndex` in a list example's config selects the matching row on mount.
 */
test.describe('initial selectedIndex (#25387)', () => {
    /**
     * @param {Object} data
     * @param {Object} data.browser
     * @param {String} data.baseURL
     * @param {String} data.key The example folder
     * @param {Number} data.index Initial `selectedIndex` applied to the list config
     * @returns {Promise<Object>}
     */
    const open = async ({browser, baseURL, key, index}) => {
        const page   = await browser.newPage({baseURL}),
              prefix = `/examples/${key}/`,
              errors = [];

        page.on('pageerror', error => errors.push(error.message));

        try {
            await page.route(`**${prefix}neo-config.json`, async route => {
                const response = await route.fetch();
                await route.fulfill({json: {...await response.json(), useAiClient: false, useSharedWorkers: false}})
            });

            await page.route(url => url.pathname === `${prefix}app.mjs` && !url.search, route => route.fulfill({
                contentType: 'text/javascript',
                body       : `
                    const original = await import('./app.mjs?original');
                    const cls = Neo.ns('Neo.examples.${key.replaceAll('/', '.')}.MainContainer');
                    const orig = cls.prototype.createExampleComponent;
                    cls.prototype.createExampleComponent = function() {
                        return {...orig.call(this), selectedIndex: ${JSON.stringify(index)}}
                    };
                    export const onStart = () => original.onStart()
                `
            }));

            await page.goto(`${prefix}index.html`);
            await expect(page.locator('.neo-example-container .neo-list-item')).toHaveCount(6);

            const app = page.workers().find(worker => worker.url().includes('/worker/App'));

            const result = await app.evaluate(async () => {
                const view = Object.values(Neo.apps)[0].mainView,
                      list = view.exampleComponent;

                await list.store.ready?.();

                const {selectionModel, store} = list;

                return {
                    selectedIndex: list.selectedIndex,
                    selected     : store.items.flatMap((record, i) =>
                        selectionModel.isSelected(selectionModel.getSelectionItemId(record)) ? [i] : [])
                }
            });

            return {...result, errors, row: await selectedRows(page)}
        } finally {
            await page.close()
        }
    };

    /**
     * @summary Waits for the marked row, so a missing one fails here with its count.
     * @param {Object} page
     * @returns {Promise<Number[]>}
     */
    const selectedRows = async page => {
        const items = page.locator('.neo-example-container .neo-list-item');

        await expect(items.and(page.locator('.neo-selected[aria-selected="true"]'))).toHaveCount(1);

        return items.evaluateAll(nodes => nodes.flatMap((node, i) => node.classList.contains('neo-selected') ? [i] : []))
    };

    for (const key of ['list/base', 'list/chip']) {
        for (const index of [0, 1]) {
            test(`${key} opens with row ${index} selected from initial selectedIndex`, async ({browser, baseURL}) => {
                const result = await open({browser, baseURL, key, index});

                expect(result).toEqual({
                    errors       : [],
                    row          : [index],
                    selected     : [index],
                    selectedIndex: index
                })
            })
        }
    }
});
