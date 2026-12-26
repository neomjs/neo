import {test, expect} from '@playwright/test';

/**
 * @file test/playwright/component/container/LateFlightReference.spec.mjs
 * @summary AC-2 shown in a page: a referenced card the host empties and hides in one step
 * comes back when the host seats the reference again.
 *
 * The card's reactive `text` config re-renders it from its own afterSet, so its update flight
 * is still collecting when the host's flight dispatches: both merge into one cycle and the
 * card rides it as a second emitted root while the covering adoption unmounts it. Storing the
 * late tree left an unmounted component owning a vnode, and the show-again update then sent a
 * `neoIgnore` placeholder for a node the page no longer had — visibly, the card never came
 * back. The fixture app is apps/late-flight-reference/app.mjs.
 */

const HOST_ID = 'late-flight-host';

const readHost = async (page, keys) => {
    // The main-realm remote answers with the worker-message envelope; the values ride `.data`.
    const reply = await page.evaluate(data => Neo.worker.App.getConfigs(data), {id: HOST_ID, keys});

    return reply?.data ?? reply
};

const setHost = (page, configs) => page.evaluate(
    data => Neo.worker.App.setConfigs(data),
    {id: HOST_ID, ...configs}
);

const card = page => page.locator('.late-flight-card-text');

test.beforeEach(async ({page}) => {
    await page.goto('test/playwright/component/apps/late-flight-reference/index.html');
    await page.waitForSelector(`#${HOST_ID}`, {state: 'attached'});
    await expect(card(page)).toHaveText('hello')
});

test.describe('a referenced card emptied and hidden in one step', () => {
    test('showing it again renders its node in full instead of staying empty', async ({page}) => {
        await setHost(page, {emptyHideCount: 1});
        await expect(card(page)).toHaveCount(0);

        const state = JSON.parse((await readHost(page, ['cardStateJson']))[0]);

        expect(state, JSON.stringify(state)).toEqual({hasVnode: false, mounted: false, text: ''});

        await setHost(page, {reshowCount: 1});
        await expect(card(page), 'the card comes back after the show-again update').toHaveCount(1);

        const after = JSON.parse((await readHost(page, ['cardStateJson']))[0]);

        expect(after, JSON.stringify(after)).toEqual({hasVnode: true, mounted: true, text: ''})
    })
});
