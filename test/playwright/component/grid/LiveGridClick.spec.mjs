import {test, expect} from '@playwright/test';

const read = (page, keys) => page.evaluate(keys => Neo.worker.App.getConfigs({id: 'live-grid', keys}), keys);

/**
 * @summary Presses buttons in a grid that keeps sorting, and compares the row under the pointer with what the handlers got.
 *
 * Every record has a row on the screen, so no click may get lost either. The symbol comes from the cell next to the button:
 * the cells of a row change together with its record id, while a button that is being drawn itself can be some ms ahead.
 */
[{clicks: 300, hold: 0}, {clicks: 50, hold: 80}].forEach(({clicks, hold}) => {
    test(`${clicks} clicks of ${hold} ms in a live grid buy what was pressed`, async ({page}) => {
        test.setTimeout(60000);

        await page.goto('/test/playwright/component/apps/live-grid/index.html');
        await expect(page.locator('.neo-grid-row .neo-button:visible')).toHaveCount(12);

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

        for (let i = 0; i < clicks; i++) {
            await page.mouse.click(x + width / 2, y + height / 2 + rowHeight * (i % 12), {delay: hold})
        }

        const presses = await page.evaluate(() => window.presses);

        expect(presses).toHaveLength(clicks);
        await expect.poll(() => read(page, 'orders')).toEqual(presses);
        expect(await read(page, 'sorts')).toBeGreaterThan(5)
    })
});
