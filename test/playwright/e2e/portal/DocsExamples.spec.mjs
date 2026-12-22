import {ensureDocsOutput} from '../../util/docsOutput.mjs';
import {expect, test}     from '../../fixtures.mjs';

const BUTTON = 'Neo.button.Base',
      PORTAL = '/docs-preview/';

/**
 * @summary Verifies the two hosts with the same class data, including the absence of an editor on a link-only route.
 */
test.describe('API reference examples', () => {
    test.beforeAll(ensureDocsOutput);

    for (let [host, root] of [['Docs', '/docs/index.html#/reference/'], ['Portal', PORTAL]]) {
        test(`${host} links verified examples without starting the editor`, async ({page}) => {
            const article = page.locator('.reference-content'),
                  errors  = [],
                  loads   = [];

            page.on('pageerror', error => errors.push(error.message));
            page.context().on('request', request => {
                let path = new URL(request.url()).pathname;

                if (/monaco|LivePreview/i.test(path)) loads.push(path)
            });

            await page.goto(root + 'Neo.component.Base');
            await expect(article.locator('h1')).toHaveText('Neo.component.Base');
            await expect(article.locator('.class-examples')).toHaveCount(0);

            if (host === 'Portal') {
                // Portal starts its addon independently of the reader. Measure after its assets arrive.
                await page.waitForFunction(() => window.monaco?.editor?.getModels)
            }

            const baseline = [...loads];

            await article.locator('.class-path a').click();
            await article.locator('a', {hasText: BUTTON}).click();
            await expect(article.locator('.example-link')).toHaveAttribute('href', '/examples/button/base/index.html');
            await expect(article.locator('.try-example')).toHaveCount(host === 'Portal' ? 1 : 0);
            await expect(article.locator('.neo-code-live-preview, iframe')).toHaveCount(0);
            await expect(page.locator('.neo-monaco-editor')).toHaveCount(0);
            expect(loads).toEqual(host === 'Docs' ? [] : baseline);
            expect(errors).toEqual([])
        })
    }

    test('Portal without the editor addon keeps the working link', async ({page}) => {
        await page.route('**/apps/portal/neo-config.json', async route => {
            const response = await route.fetch(),
                  config   = await response.json();

            config.mainThreadAddons = config.mainThreadAddons.filter(name => name !== 'MonacoEditor');
            await route.fulfill({response, json: config})
        });

        await page.goto(PORTAL + BUTTON);
        await expect(page.locator('.example-link')).toHaveAttribute('href', '/examples/button/base/index.html');
        await expect(page.locator('.try-example')).toHaveCount(0)
    });

    test('the fullscreen control stays above the Portal header and returns to the article', async ({page}) => {
        await page.setViewportSize({width: 390, height: 844});
        await page.goto(PORTAL + BUTTON);
        await page.locator('.try-example').click();

        const live   = page.locator('.reference-content .neo-code-live-preview'),
              expand = live.getByRole('button', {name: 'Toggle fullscreen preview'});

        await expect(live.getByRole('button', {name: 'Add item (0)'})).toBeVisible();
        await expand.click();
        await expect.poll(() => live.boundingBox()).toEqual({x: 0, y: 0, width: 390, height: 844});
        await expand.click();
        await expect(live).not.toHaveCSS('position', 'fixed');
        await expect(page.locator('.try-example')).toBeVisible()
    });

    test('Portal edits the example inline and moves the edited button through its preview child', async ({page}) => {
        test.setTimeout(60000);

        const article = page.locator('.reference-content'),
              toggle  = article.locator('.try-example'),
              preview = article.locator('.neo-code-live-preview'),
              errors  = [],
              button  = (root, name) => root.getByRole('button', {name, exact: true});

        page.context().on('weberror', event => errors.push(event.error().message));
        await page.goto(PORTAL + BUTTON);
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await button(preview, 'Add item (0)').click();
        await expect(button(preview, 'Add item (1)')).toBeVisible();

        await preview.getByRole('tab', {name: 'Source'}).click();
        await expect(preview.locator('.view-lines')).toContainText('Add item');
        const source = await page.evaluate(() => window.monaco.editor.getModels()
            .map(model => model.getValue()).find(value => value.includes('Add item')));

        await preview.locator('.monaco-editor').first().click();
        await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.insertText(source.replace('Add item', 'Save'));
        // Monaco virtualizes its lines. An edit that leaves the caret at the end can hide the label.
        await expect.poll(() => page.evaluate(() => window.monaco.editor.getModels()
            .some(model => model.getValue().includes("const label = 'Save'")))).toBe(true);
        await preview.getByRole('tab', {name: 'Preview'}).click();
        await expect(button(preview, 'Save (0)')).toBeVisible();

        await article.locator('.member-filter-input').fill('icon');
        await expect(article.locator('.member-card').first()).toContainText(/icon/i);
        await expect(button(preview, 'Save (0)')).toBeVisible();
        const [child] = await Promise.all([
            page.waitForEvent('popup'),
            button(preview, 'Open preview in a separate window').click()
        ]);

        await expect(child).toHaveURL(/\/apps\/portal\/childapps\/preview\/index\.html\?id=/);
        await button(child, 'Save (0)').click();
        await expect(button(child, 'Save (1)')).toBeVisible();
        await child.close();
        await expect(button(preview, 'Save (1)')).toBeVisible();

        await toggle.click();
        await expect(preview).toHaveCount(0);
        await toggle.click();
        await expect(button(preview, 'Add item (0)')).toBeVisible();
        await article.locator('.class-path a').click();
        await expect(article.locator('h1')).toHaveText('Neo.mjs API Reference');
        await expect(preview).toHaveCount(0);
        await expect(article.locator('.class-examples')).toHaveCount(0);
        expect(errors).toEqual([])
    });
});
