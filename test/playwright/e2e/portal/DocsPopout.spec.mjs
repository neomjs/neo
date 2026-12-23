import {ensureDocsOutput} from '../../util/docsOutput.mjs';
import {expect, test}     from '../../fixtures.mjs';

const PORTAL = '/docs/';

/**
 * @summary Moves the running example of a class page into a second window and back.
 */
test.describe('API reference example in its own window', () => {
    let button, entries, errors, stage;

    test.beforeAll(ensureDocsOutput);

    test.beforeEach(({page}) => {
        errors  = [];
        stage   = page.locator('.class-stage');
        button  = stage.locator('.stage-popout');
        entries = stage.locator('.events-list li')
    });

    /**
     * @param {Page} page
     * @returns {Promise<Page>} The second window, once it shows the grid
     */
    async function popOut(page) {
        const [popup] = await Promise.all([page.waitForEvent('popup'), button.click()]);

        popup.on('pageerror', error => errors.push(error.message));
        await expect(popup.locator('.neo-grid-row').first()).toBeVisible();

        return popup
    }

    test('the same grid goes there and back, and page and window work together', async ({page}) => {
        const field = page.getByRole('spinbutton', {name: 'rowHeight', exact: true}),
              grid  = '.neo-grid-container';

        await page.goto(PORTAL + 'Neo.grid.Container');

        const id    = await stage.locator(grid).getAttribute('id'),
              theme = await page.locator('.neo-viewport').first().evaluate(node => [...node.classList].find(cls => cls.startsWith('neo-theme-'))),
              popup = await popOut(page);

        await expect(stage.locator(grid)).toHaveCount(0);
        await expect(button).toHaveText('Bring back');
        await expect(stage).toContainText('The same instance runs in its own window now');
        await expect(popup.locator(grid)).toHaveAttribute('id', id);
        await expect(popup.locator('.neo-viewport').first()).toHaveClass(new RegExp(theme));

        // From the page into the window
        await field.fill('44');
        await expect(popup.locator('.neo-grid-row').first()).toHaveCSS('height', '44px');

        // And from the window onto the page
        await popup.locator('.neo-grid-row').nth(2).click();
        await expect(entries.first()).toHaveText(/^rowClick\{record: \{id: 'c03'/);

        await page.getByRole('button', {name: 'Switch Theme', exact: true}).click();
        await expect(popup.locator('.neo-viewport').first()).not.toHaveClass(new RegExp(theme));

        await button.click();
        await expect.poll(() => popup.isClosed()).toBe(true);
        await expect(stage.locator(grid)).toHaveAttribute('id', id);
        await expect(stage.locator('.neo-grid-row').first()).toHaveCSS('height', '44px');
        await expect(stage).not.toContainText('The same instance runs in its own window now');

        // The visitor can close the window too
        await (await popOut(page)).close();
        await expect(stage.locator(grid)).toHaveAttribute('id', id);
        expect(errors).toEqual([])
    });

    for (const [name, leave] of [
        ['Reset',            async () => {await stage.getByRole('button', {name: 'Reset the example'}).click()}],
        ['the way to another page', async page => {await page.locator('.class-intro a').getByText('Neo.container.Base', {exact: true}).click()}]
    ]) {
        test(`${name} closes the window`, async ({page}) => {
            await page.goto(PORTAL + 'Neo.grid.Container');

            const id    = await stage.locator('.neo-grid-container').getAttribute('id'),
                  popup = await popOut(page);

            await leave(page);
            await expect.poll(() => popup.isClosed()).toBe(true);
            await expect(page.locator('.docs-example-stage > *').first()).toBeVisible();
            await expect(page.locator(`#${id}`)).toHaveCount(0)
        })
    }

    test('the window loads no editor, and neither a phone nor the reader alone has the button', async ({page}) => {
        const requests = [];

        page.context().on('request', request => {
            request.frame().page() !== page && requests.push(request.url())
        });
        await page.goto(PORTAL + 'Neo.grid.Container');

        const popup = await popOut(page);

        await popup.waitForLoadState('networkidle');
        expect(requests.length).toBeGreaterThan(0);
        expect(requests.filter(url => /monaco/i.test(url))).toEqual([]);

        await popup.close();
        await expect(stage.locator('.neo-grid-container')).toBeVisible();
        await page.setViewportSize({width: 390, height: 844});
        await expect(button).toBeHidden();

        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/docs/index.html#/reference/Neo.grid.Container');
        await expect(stage.locator('.neo-grid-container')).toBeVisible();
        await expect(button).toHaveCount(0)
    })
});
