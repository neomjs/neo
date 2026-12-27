import {test, expect} from '@playwright/test';

const
    change = (page, configs) => page.evaluate(configs => Neo.worker.App.setConfigs({id: 'live-grid', ...configs}), configs),
    read   = (page, keys)    => page.evaluate(keys    => Neo.worker.App.getConfigs({id: 'live-grid', keys}), keys);

/**
 * @param {Page} page
 */
async function open(page) {
    await page.goto('/test/playwright/component/apps/live-grid/index.html');
    await expect(page.locator('.neo-grid-row .neo-button:visible')).toHaveCount(24)
}

/**
 * @param {Page} page
 * @returns {Promise<String[]>}
 */
async function readOrders(page) {
    return (await read(page, 'orders')).map(({sell, symbol}) => sell ? `sell ${sell}` : `buy ${symbol}`)
}

/**
 * @summary Presses buttons in a grid that keeps sorting, and compares the row under the pointer with what the handlers got.
 *
 * Every record has a row on the screen, so no click may get lost either. The symbol comes from the cell next to the button:
 * the cells of a row change together with its record id, while a button that is being drawn itself can be some ms ahead.
 */
[{clicks: 300, hold: 0}, {clicks: 50, hold: 80}].forEach(({clicks, hold}) => {
    test(`${clicks} clicks of ${hold} ms in a live grid buy what was pressed`, async ({page}) => {
        test.setTimeout(60000);

        await open(page);

        const {height, width, x, y} = await page.locator('.neo-grid-row .neo-button').first().boundingBox(),
              rowHeight             = await page.locator('.neo-grid-row').first().evaluate(row => row.offsetHeight);

        await page.evaluate(() => {
            let symbol;

            window.presses = [];

            document.addEventListener('pointerdown', ({target}) => {
                symbol = target.closest('.neo-grid-row').querySelector('[data-field="symbol"]').textContent
            }, true);

            document.addEventListener('click', ({timeStamp}) => {window.presses.push({symbol, timeStamp})}, true);

            return Neo.worker.App.setConfigs({id: 'live-grid', interval: 100})
        });

        let count = 0;

        // A fast machine is through before the grid has sorted often enough
        for (; count < clicks || await read(page, 'sorts') < 10; count++) {
            await page.mouse.click(x + width / 2, y + height / 2 + rowHeight * (count % 12), {delay: hold})
        }

        const presses = await page.evaluate(() => window.presses);

        expect(presses).toHaveLength(count);
        await expect.poll(() => read(page, 'orders')).toEqual(presses)
    })
});

/**
 * @summary Presses "Sell S11" in the first row, which then takes S0, a symbol that nobody can sell.
 *
 * The browser gives a click to what press and release have in common. With the button disabled, that is only the cell.
 */
Object.entries({
    'gets the click'                                : {expected: ['sell S11', 'buy S0']},
    'gets no click after the pointer has left it'   : {expected: ['buy S0'], leave: true},
    'gets no click if it is disabled itself by then': {expected: ['buy S0'], locked: 'S11'}
}).forEach(([result, {expected, leave, locked}]) => {
    test(`a pressed button whose row takes a record with a disabled one ${result}`, async ({page}) => {
        await open(page);

        const row    = page.locator('.neo-grid-row').first(),
              button = row.locator('[data-field="locked"] .neo-button'),
              box    = await button.boundingBox(),
              cell   = await row.locator('[data-field="locked"]').boundingBox(),
              y      = box.y + box.height / 2;

        await expect(button).toHaveText('Sell S11');
        await page.mouse.move(box.x + box.width / 2, y);
        await page.mouse.down();

        locked && await change(page, {locked});
        await change(page, {direction: 'ASC'});
        await expect(button).toHaveText('Sell S0');
        await expect(button).toBeDisabled();

        leave && await page.mouse.move(cell.x + cell.width - 5, y);
        await page.mouse.up();

        // This click arrives after the one in question
        await row.locator('.neo-button').first().click();
        await expect.poll(() => readOrders(page)).toEqual(expected)
    })
});

/**
 * @summary Locks S11 right before the click on its button leaves the page, with and without another row for it.
 */
['disabled', 'hidden'].forEach(lockedAs => ['ASC', 'DESC'].forEach(direction => {
    test(`a click that is on its way sells nothing once its button is ${lockedAs}, sorted ${direction}`, async ({page}) => {
        await open(page);
        await change(page, {lockedAs});

        const row = page.locator('.neo-grid-row').first(), button = row.locator('[data-field="locked"] .neo-button');

        await button.click();

        await page.evaluate(direction => window.addEventListener('click', () => {
            Neo.worker.App.setConfigs({id: 'live-grid', direction, locked: 'S11'})
        }, {capture: true, once: true}), direction);

        await button.click();
        await expect(row.locator('[data-field="symbol"]')).toHaveText(direction === 'ASC' ? 'S0' : 'S11');

        // This click arrives after the one in question
        await row.locator('.neo-button').first().click();
        await expect.poll(() => readOrders(page)).toEqual(['sell S11', direction === 'ASC' ? 'buy S0' : 'buy S11'])
    })
}));
