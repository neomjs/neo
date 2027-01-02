import {expect, test} from '../../fixtures.mjs';

const
    url    = '/examples/fileExplorer/index.html?theme=neo-theme-neo-dark',
    items  = '.fe-tree li.neo-list-item',
    detail = '.fe-detail';

/**
 * @summary The tree item that shows `name`, matched on its whole text.
 * @param {import('@playwright/test').Page} page
 * @param {String} name
 * @returns {import('@playwright/test').Locator}
 */
function item(page, name) {
    return page.locator(items).filter({has: page.getByText(name, {exact: true})})
}

/**
 * @summary The names a folder holds directly, or null while it renders no list.
 * @param {import('@playwright/test').Page} page
 * @param {String} name
 * @returns {Promise<String[]|null>}
 */
function inside(page, name) {
    return page.evaluate(({items, name}) => {
        const li = [...document.querySelectorAll(items)].find(el => el.textContent === name),
              ul = li?.nextElementSibling;

        return ul?.tagName === 'UL' ? [...ul.children].filter(el => el.tagName === 'LI').map(el => el.textContent) : null
    }, {items, name})
}

/**
 * @summary The focused tree item's text.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<String|undefined>}
 */
function focusedText(page) {
    return page.evaluate(() => document.activeElement?.textContent)
}

test.describe('File explorer type-ahead', () => {
    test.setTimeout(60000);

    test('wraps to logs without opening the folder, changing the filter or activating the detail pane', async ({page}) => {
        const requests = [];

        page.on('request', request => request.url().includes('/fileExplorer/logs.json') && requests.push(request.url()));

        await page.goto(url);
        await item(page, 'README.md').click();
        await page.keyboard.press('l');

        await expect.poll(() => focusedText(page)).toBe('logs');
        expect(await inside(page, 'logs')).toBeNull();
        expect(requests).toHaveLength(0);
        await expect(page.locator(detail)).toContainText('/README.md');
        await expect(page.locator('.file-explorer-viewport input').first()).toHaveValue('')
    });

    test('an editing input does not consume type-ahead and Escape restores normal tree keys', async ({page}) => {
        await page.goto(url);
        await item(page, 'README.md').click();
        await page.keyboard.press('F2');

        const editor = page.locator('.fe-tree li.neo-list-item-editing input');

        await expect(editor).toBeVisible();
        await page.keyboard.type('x');
        await expect(editor).toHaveValue('x');
        await page.keyboard.press('Escape');
        await expect(editor).toHaveCount(0);
        await expect(item(page, 'README.md')).toHaveCount(1);

        await page.keyboard.press('l');

        await expect.poll(() => focusedText(page)).toBe('logs');
        await expect(page.locator(detail)).toContainText('/README.md')
    });

    for (const {width, height} of [{width: 1440, height: 300}, {width: 390, height: 800}]) {
        test(`scrolls an offscreen match into view at ${width}x${height}`, async ({page}) => {
            await page.setViewportSize({width, height});
            await page.goto(url);
            await item(page, 'README.md').click();
            await page.keyboard.press('l');

            await expect.poll(() => focusedText(page)).toBe('logs');
            await expect.poll(async () => {
                const box = await item(page, 'logs').boundingBox();
                return Boolean(box && box.y >= 0 && box.y + box.height <= height)
            }).toBe(true);
            expect(await inside(page, 'logs')).toBeNull()
        })
    }
});
