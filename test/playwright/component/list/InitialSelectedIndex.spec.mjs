import {expect, test} from '@playwright/test';

/**
 * @summary Saves the running list examples after a late `selectedIndex`, and opens the saved text in a new App
 * worker twice. Only the factory of the example is replaced, the pattern of `WorkbenchRoundTrip.spec.mjs`.
 */
test.describe('initial selectedIndex (#25387)', () => {
    /**
     * @param {Object} data
     * @param {Object} data.browser
     * @param {String} data.baseURL
     * @param {String} data.key The example folder
     * @param {Number} [data.index] Set on the mounted example
     * @param {String} [data.saved] The JSON text to open instead of the example's own config
     * @returns {Promise<Object>}
     */
    const open = async ({browser, baseURL, key, index, saved}) => {
        const page   = await browser.newPage({baseURL}),
              prefix = `/examples/${key}/`,
              errors = [];

        page.on('pageerror', error => errors.push(error.message));

        try {
            await page.route(`**${prefix}neo-config.json`, async route => {
                const response = await route.fetch();
                await route.fulfill({json: {...await response.json(), useAiClient: false, useSharedWorkers: false}})
            });

            saved && await page.route(url => url.pathname === `${prefix}app.mjs` && !url.search, route => route.fulfill({
                contentType: 'text/javascript',
                body       : `
                    const target = Neo.ns('Neo.examples.${key.replaceAll('/', '.')}.MainContainer', true, Neo.overwrites ??= {});
                    target.createExampleComponent = function() {
                        this.usedSnapshot = true;
                        return JSON.parse(${JSON.stringify(saved)})
                    };
                    const original = await import('./app.mjs?original');
                    export const onStart = () => original.onStart()
                `
            }));

            await page.goto(`${prefix}index.html`);
            await expect(page.locator('.neo-example-container .neo-list-item')).toHaveCount(6);

            const app = page.workers().find(worker => worker.url().includes('/worker/App'));

            const result = await app.evaluate(async index => {
                const view = Object.values(Neo.apps)[0].mainView,
                      list = view.exampleComponent;

                await list.store.ready?.();
                if (index !== null) list.selectedIndex = index;

                const {selectionModel, store} = list,
                      missing                 = [];

                return {
                    json    : JSON.stringify(list.toConfig({missing})),
                    missing,
                    replay  : !!view.usedSnapshot,
                    selected: store.items.flatMap((record, i) =>
                        selectionModel.isSelected(selectionModel.getSelectionItemId(record)) ? [i] : [])
                }
            }, index ?? null);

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
            test(`${key} opens with row ${index} selected in two fresh workers`, async ({browser, baseURL}) => {
                const first    = await open({browser, baseURL, key, index}),
                      expected = {errors: [], json: first.json, missing: [], row: [index], selected: [index]};

                expect(first).toEqual({...expected, replay: false});
                expect(JSON.parse(first.json).selectedIndex).toBe(index);

                const second = await open({browser, baseURL, key, saved: first.json});
                expect(second).toEqual({...expected, replay: true});

                expect(await open({browser, baseURL, key, saved: second.json})).toEqual({...expected, replay: true})
            })
        }
    }
});
