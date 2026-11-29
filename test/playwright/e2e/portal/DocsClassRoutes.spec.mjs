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

    test('CSS variables share member search and carry into a subclass reference', async ({page}) => {
        await page.route('**/resources/theme-hooks.json', route => route.fulfill({json: {
            schemaVersion: 1,
            components   : {
                'button/Base.css': [{
                    name      : '--neo-button-primary-background-color-hover',
                    roles     : ['--neo-color-background-accent-hover'],
                    declaredIn: ['theme-base/button/Base.css'],
                    readers   : [{property: 'background-color', selector: '.neo-button-primary:hover', line: 248}]
                }, {
                    name: '--neo-button-secondary-background-color-hover'
                }]
            }
        }}));
        const index = page.waitForResponse(response => response.url().endsWith('/docs/output/all.json') && response.ok());
        await page.goto(DOCS);
        await (await index).finished();
        await page.evaluate(() => {location.hash = '/viewClass/Neo.button.Base'});

        const doc     = page.locator('[id="Neo.button.Base"]'),
              header  = doc.locator('.neo-docs-classdetails-headercomponent'),
              results = doc.locator('.neo-docs-css-variable');

        await expect(doc.getByRole('button', {name: 'CSS variables 2'})).toBeVisible();
        await doc.getByPlaceholder('Filter Members').fill('primary-background-color-hover');
        await doc.getByRole('button', {name: 'CSS variables 1'}).click();
        await expect(results).toHaveCount(1);
        await expect(results.locator('.neo-highlight-search')).toHaveText('primary-background-color-hover');
        await results.locator('summary').press('Enter');
        await expect(results.getByText('resources/css/theme-base/button/Base.css')).toBeVisible();
        await expect(results).toContainText('resources/css/src/button/Base.css:248');
        await expect(header).toHaveText('Neo.button.Base');
        await expect(page).toHaveURL(/#\/viewClass\/Neo\.button\.Base$/);

        await page.evaluate(() => {location.hash = '/viewClass/Neo.button.Split'});
        const child = page.locator('[id="Neo.button.Split"]');
        await child.getByRole('button', {name: 'CSS variables 2'}).click();
        await expect(child.locator('.neo-docs-css-variable').first()).toContainText('Neo.button.Base')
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
