import {expect, test} from '../../fixtures.mjs';

test.use({viewport: {width: 1280, height: 800}});

for (const scheme of ['light', 'dark']) {
    for (const example of ['list/base', 'menu/list']) {
        test('Material ' + scheme + ' draws an inset focus ring in ' + example, async ({page}) => {
            const theme = 'neo-theme-material-' + scheme;

            await page.route('**/examples/' + example + '/neo-config.json', async route => {
                const response = await route.fetch(),
                      config   = await response.json();

                await route.fulfill({response, json: {...config, themes: [theme]}})
            });
            await page.goto('/examples/' + example + '/index.html');

            const isMenu = example === 'menu/list',
                  row    = page.locator(isMenu ? '.neo-menu-list .neo-list-item' : '.neo-list .neo-list-item').first();

            await expect.poll(() => row.evaluate((node, name) => Boolean(node.closest('.' + name)), theme)).toBe(true);

            if (isMenu) {
                await row.focus();
                await expect(row).toBeFocused()
            } else {
                await row.click();
                await expect(row).toHaveClass(/\bneo-navigator-active-item\b/)
            }

            await expect(row).toHaveCSS('outline-style', 'solid');
            await expect(row).toHaveCSS('outline-width', '3px');
            await expect(row).toHaveCSS('outline-offset', '-3px')
        })
    }
}
