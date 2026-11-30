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

    test('compiled CSS variables follow the checked sources and member search', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 1000});

        const index    = page.waitForResponse(response => response.url().endsWith('/docs/output/all.json') && response.ok()),
              manifest = page.waitForResponse(response => response.url().endsWith('/resources/theme-hooks.json') && response.ok());
        await page.goto(DOCS);
        await (await index).finished();
        await page.evaluate(() => {location.hash = '/viewClass/Neo.button.Base'});
        await manifest;

        const doc       = page.locator('[id="Neo.button.Base"]'),
              header    = doc.locator('.neo-docs-classdetails-headercomponent'),
              results   = doc.locator('.neo-docs-css-variable'),
              sourceRow = (classDoc, name) => classDoc.locator('.docs-classhierarchy-treelist .neo-list-item')
                  .filter({has: page.getByText(name, {exact: true})}),
              parent    = sourceRow(doc, 'Neo.component.Base'),
              hooks     = doc.getByRole('button', {name: /^CSS variables [1-9]/i}),
              inherited = results.locator('summary > span').filter({hasText: /^Neo\.component\.Base$/});

        await expect(hooks).toBeVisible();
        await expect(inherited).toHaveCount(0);

        const initialCount = await hooks.textContent();

        await parent.click();
        await expect(inherited.first()).toBeAttached();
        await expect(hooks).not.toHaveText(initialCount);
        await parent.click();
        await expect(inherited).toHaveCount(0);
        await expect(hooks).toHaveText(initialCount);

        await hooks.click();
        const section = doc.locator('[data-list-header="CSS variables"]');

        await expect.poll(() => section.evaluate(heading => {
            const {left, top} = heading.getBoundingClientRect(),
                  hit         = document.elementFromPoint(left + 20, top + 15),
                  listTop     = heading.closest('.docs-classhierarchy-memberslist').getBoundingClientRect().top;

            return heading === hit && Math.abs(top - listTop) < 10
        }), 'the CSS variables heading paints above the previous sticky heading').toBe(true);
        await doc.getByPlaceholder('Filter Members').fill('primary-background-color-hover');
        await doc.getByRole('button', {name: 'CSS variables 1'}).click();
        await expect(results).toHaveCount(1);
        await expect(results.locator('.neo-highlight-search')).toHaveText('primary-background-color-hover');
        await results.locator('summary').press('Enter');
        await expect(results.getByText('resources/css/theme-base/button/Base.css')).toBeVisible();
        await expect(results).toContainText(/resources\/css\/src\/button\/Base\.css:\d+/);
        await expect(header.locator('.neo-docs-header-text')).toHaveText('Neo.button.Base');
        await expect(page).toHaveURL(/#\/viewClass\/Neo\.button\.Base$/);

        await sourceRow(doc, 'Neo.button.Base').click();
        await expect(results).toHaveCount(0);

        await page.evaluate(() => {location.hash = '/viewClass/Neo.button.Split'});
        const child       = page.locator('[id="Neo.button.Split"]'),
              childSource = sourceRow(child, 'Neo.button.Base');

        await child.getByPlaceholder('Filter Members').fill('primary-background-color-hover');
        await expect(child.locator('.neo-docs-css-variable')).toHaveCount(0);
        await childSource.click();
        await child.getByRole('button', {name: 'CSS variables 1'}).click();
        await expect(child.locator('.neo-docs-css-variable')).toContainText('Neo.button.Base');
        await childSource.click();
        await expect(child.locator('.neo-docs-css-variable')).toHaveCount(0);

        await page.evaluate(() => {location.hash = '/viewClass/Neo.dashboard.dock.Workspace'});
        const workspace = page.locator('[id="Neo.dashboard.dock.Workspace"]'),
              hook      = workspace.locator('.neo-docs-css-variable');

        await workspace.getByPlaceholder('Filter Members').fill('dock-arrival-outline');
        await workspace.getByRole('button', {name: 'CSS variables 1'}).click();
        await expect(hook).toContainText('Neo.dashboard.Container');
        await hook.locator('summary').press('Enter');
        await expect(hook.getByText(/resources\/css\/src\/dashboard\/Container\.css:\d+/)).toBeVisible()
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

    test('a class deep link shows its members after the index arrives and a source link opens its tab', async ({page}) => {
        const className   = 'Neo.button.Base',
              classRoute  = `/viewClass/${className}`,
              sourceRoute = `/viewSource/${className}`,
              pending     = Promise.withResolvers();

        await page.route('**/docs/output/all.json', async route => {
            await pending.promise;
            await route.continue()
        });

        const doc = page.locator(`[id="${className}"]`);

        try {
            await page.goto(`${DOCS}#${classRoute}`);
            await expect(tabHeader(page, classRoute)).toHaveClass(/pressed/);
            await expect(doc.locator('.neo-docs-header-text')).toHaveText(className)
        } finally {
            pending.resolve()
        }

        await expect(doc.getByRole('button', {name: /^Configs [1-9]/})).toBeVisible();
        await expect(doc.getByRole('button', {name: /^Methods [1-9]/})).toBeVisible();

        await page.goto('about:blank');
        await page.goto(`${DOCS}#${sourceRoute}`);
        await expect(tabHeader(page, sourceRoute)).toHaveClass(/pressed/)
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

    test('prose written after @summary renders under the class title and in the member list', async ({page}) => {
        // Neo.button.Base keeps all of its class prose in @summary
        await page.goto(`${DOCS}#/viewClass/Neo.button.Base`);
        await expect(page.locator('[id="Neo.button.Base"] .neo-docs-header-description'))
            .toContainText('The default button component for the Neo.mjs framework.');

        // Neo.component.Base has a description and no @summary, its addCls() a @summary and no description
        await page.evaluate(() => {location.hash = '/viewClass/Neo.component.Base'});
        const doc = page.locator('[id="Neo.component.Base"]');

        await expect(doc.locator('.neo-docs-header-description')).toHaveText('Base class for all Components which have a DOM representation');
        await doc.getByPlaceholder('Filter Members').fill('addCls');
        await expect(doc.locator('.docs-classhierarchy-memberslist')).toContainText('Adds one or more classes to the VDOM root.')
    });
});
