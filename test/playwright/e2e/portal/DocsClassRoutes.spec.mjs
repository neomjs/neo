import {ensureDocsOutput} from '../../util/docsOutput.mjs';
import {expect, test}     from '../../fixtures.mjs';

const DOCS = '/docs/index.html';

/**
 * @summary The content tab header a route opens: the header carries its route as an anchor href.
 * @param {Object} page
 * @param {String} route e.g. `/viewClass/Neo.form.field.TextArea`
 * @returns {Object} The header locator
 */
const tabHeader = (page, route) => page.locator(`.neo-tab-header-button[href="#${route}"]`);

/**
 * The Docs app opens class and source tabs as routes, so the URL names the active tab and a reload or deep link
 * reopens it, even though a route fired on load arrives before the class index has loaded. The class index is
 * generated first, because `docs/output` is not tracked.
 */
test.describe('Docs app class and source routes', () => {
    test.beforeAll(ensureDocsOutput);

    test('a class detail reads its theme hooks once and leaves other classes unchanged', async ({page}) => {
        let requests = 0;

        await page.route('**/resources/theme-hooks.json', route => {
            requests++;
            return route.fulfill({json: {
                schemaVersion: 1,
                components   : {
                    'button/Base.css': [{
                        name      : '--neo-button-primary-background-color-hover',
                        roles     : ['--neo-color-background-accent-hover'],
                        declaredIn: ['theme-base/button/Base.css'],
                        readers   : [{property: '--neo-button-background-color-hover', selector: '&.neo-button-primary', line: 248}]
                    }]
                }
            }})
        });

        await page.goto(DOCS + '#/viewClass/Neo.button.Base');
        const details = page.locator('[id="Neo.button.Base"] .neo-docs-theme-hooks');
        await details.locator(':scope > summary').press('Enter');
        const hook = details.locator('li details').filter({hasText: '--neo-button-primary-background-color-hover'});
        const sources = hook.locator('.neo-docs-theme-hook-details');
        await expect(sources).toBeHidden();
        await hook.locator('summary').press('Enter');
        await expect(sources).toBeVisible();
        await expect(sources).toContainText('--neo-color-background-accent-hover');
        await expect(sources).toContainText('resources/css/theme-base/button/Base.css');
        await expect(sources).toContainText('resources/css/src/button/Base.css:248');

        await page.evaluate(() => {location.hash = '/viewClass/Neo.component.DateSelector'});
        await expect(tabHeader(page, '/viewClass/Neo.component.DateSelector')).toHaveClass(/pressed/);
        await expect(page.locator('[id="Neo.component.DateSelector"] .neo-docs-theme-hooks')).toHaveCount(0);
        expect(requests).toBe(1)
    });

    test('a class tree click moves the URL to the class route, and a reload restores the active tab', async ({page}) => {
        const route = '/viewClass/Neo.form.field.TextArea';

        await page.goto(DOCS);
        await page.locator('input[placeholder="Filter Navigation"]').fill('TextArea');
        await page.locator('.neo-docs-navigation-tab-container .neo-list-item-leaf', {hasText: 'TextArea'}).first().click();

        await expect(page).toHaveURL(new RegExp(`#${route}$`));
        await expect(tabHeader(page, route)).toHaveClass(/pressed/);

        await page.reload();
        await expect(tabHeader(page, route), 'the reload reopens the class tab').toHaveClass(/pressed/)
    });

    test('a class or source deep link opens its tab on a fresh load', async ({page}) => {
        for (const route of ['/viewClass/Neo.component.DateSelector', '/viewSource/Neo.component.DateSelector']) {
            await page.goto('about:blank');
            await page.goto(`${DOCS}#${route}`);
            await expect(tabHeader(page, route), route).toHaveClass(/pressed/)
        }
    });

    test('a closed class tab reopens from the tree although its route is still the URL', async ({page}) => {
        const route = '/viewClass/Neo.form.field.TextArea',
              leaf  = page.locator('.neo-docs-navigation-tab-container .neo-list-item-leaf', {hasText: 'TextArea'}).first();

        await page.goto(DOCS);
        await page.locator('input[placeholder="Filter Navigation"]').fill('TextArea');
        await leaf.click();
        await expect(tabHeader(page, route)).toHaveClass(/pressed/);

        await tabHeader(page, route).hover();
        await tabHeader(page, route).locator('.neo-tab-close').click();
        await expect(tabHeader(page, route)).toHaveCount(0);
        await expect(page, 'the URL still names the closed tab').toHaveURL(new RegExp(`#${route}$`));

        await leaf.click();
        await expect(tabHeader(page, route), 'the same click reopens it').toHaveClass(/pressed/)
    });

    test('inside the Portal a class click keeps the Portal route, so a reload keeps the docs view', async ({page}) => {
        await page.goto('/apps/portal/index.html#/docs');
        await page.locator('input[placeholder="Filter Navigation"]').fill('TextArea');
        await page.locator('.neo-docs-navigation-tab-container .neo-list-item-leaf', {hasText: 'TextArea'}).first().click();

        await expect(page.locator('.neo-docs-maincontainer .neo-tab-header-button', {hasText: 'TextArea'})).toHaveClass(/pressed/);
        await expect(page, 'the Portal owns the route').toHaveURL(/\/docs$/);

        await page.reload();
        await expect(page.locator('.neo-docs-maincontainer'), 'the reload keeps the docs view').toBeVisible()
    });

    test('activating an open tab moves the URL back to its route', async ({page}) => {
        const first  = '/viewClass/Neo.component.DateSelector',
              second = '/viewClass/Neo.form.field.TextArea';

        await page.goto(`${DOCS}#${first}`);
        await expect(tabHeader(page, first)).toHaveClass(/pressed/);
        await page.evaluate(route => {location.hash = route}, second);
        await expect(tabHeader(page, second)).toHaveClass(/pressed/);

        await tabHeader(page, first).click();
        await expect(page).toHaveURL(new RegExp(`#${first}$`));
        await expect(tabHeader(page, first)).toHaveClass(/pressed/)
    });
});
