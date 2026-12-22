import {ensureDocsOutput} from '../../util/docsOutput.mjs';
import {expect, test}     from '../../fixtures.mjs';

const HOSTS     = [['Docs', '/docs/index.html#/reference/'], ['Portal', '/docs-preview/']],
      VIEWPORTS = [{width: 1440, height: 900}, {width: 390, height: 844}];

/**
 * @summary Runs the first example of a class on its page, in both hosts of the API reference.
 */
test.describe('API reference examples', () => {
    test.beforeAll(ensureDocsOutput);

    for (const [host, root] of HOSTS) {
        test(`${host} runs the component of an example without its workbench or an editor`, async ({page}) => {
            const article = page.locator('.reference-content'),
                  stage   = article.locator('.class-stage'),
                  tabs    = stage.locator('.neo-tab-header-button'),
                  // Portal starts its editor addon itself, with or without a class page
                  editor  = host === 'Docs' ? /monaco|LivePreview/i : /LivePreview/,
                  errors  = [],
                  loads   = [];

            page.on('pageerror', error => errors.push(error.message));
            page.context().on('request', request => {
                const path = new URL(request.url()).pathname;

                if (editor.test(path)) loads.push(path)
            });

            await page.goto(root + 'Neo.component.Base');
            await expect(article.locator('h1')).toHaveText('Neo.component.Base');
            await expect(stage).toHaveCount(0);

            await page.goto(root + 'Neo.tab.Container');
            await expect(stage.locator('.example-link').first()).toHaveAttribute('href', '/examples/tab/container/index.html');
            await tabs.nth(1).click();
            await expect(tabs.nth(1)).toHaveClass(/pressed/);

            // The article renders again. The component stays, with what the visitor did to it
            await article.locator('.member-filter-input').fill('activeIndex');
            await expect(article.locator('.member-card-name').first()).toHaveText('activeIndex');
            await expect(tabs.nth(1)).toHaveClass(/pressed/);

            await expect(page).toHaveURL(root + 'Neo.tab.Container');
            await expect(page.locator('.neo-workbench, .neo-monaco-editor')).toHaveCount(0);

            await article.locator('.class-path a').first().click();
            await expect(article.locator('h1')).toHaveText('Neo.mjs API Reference');
            await expect(tabs).toHaveCount(0);

            expect(loads).toEqual([]);
            expect(errors).toEqual([])
        });

        test(`${host} shows a part inside the class it belongs to, and says so`, async ({page}) => {
            const stage = page.locator('.class-stage');

            await page.goto(root + 'Neo.grid.Row');
            await expect(stage.locator('.stage-live')).toHaveText('Live: grid.Container');
            await expect(stage.locator('.neo-grid-row').first()).toBeVisible()
        });

        test(`${host} keeps the link where an example needs more than the host has`, async ({page}) => {
            await page.goto(root + 'Neo.plugin.Popover');
            await expect(page.locator('.example-link')).toHaveAttribute('href', '/examples/popover/index.html');
            await expect(page.locator('.class-stage')).toHaveCount(0)
        })
    }

    for (const [id, component] of [
        ['Neo.button.FloatingAction', '.neo-floating-action-button'],
        ['Neo.sheet.Base',            '.neo-sheet']
    ]) {
        test(`${id} stands at an edge of its stage instead of the window`, async ({page}) => {
            const node  = page.locator(`.stage-body ${component}`).first(),
                  stage = page.locator('.stage-body');

            await page.goto('/docs-preview/' + id);
            await expect(node).toBeVisible();

            const inner = await node.boundingBox(),
                  outer = await stage.boundingBox();

            expect(inner.y).toBeGreaterThan(outer.y);
            expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height)
        })
    }

    test('an example leaves the focus where the visitor has it, and finds its own files', async ({page}) => {
        const stage = page.locator('.stage-body');

        await page.goto('/docs-preview/Neo.component.Gallery');
        await expect(stage.locator('.neo-gallery-item').first()).toBeVisible();
        expect(await stage.evaluate(node => node.contains(document.activeElement))).toBe(false);

        await page.goto('/docs-preview/Neo.toolbar.Base');
        await expect(stage.getByText('Toolbar ready')).toBeVisible()
    });

    for (const size of VIEWPORTS) {
        for (const [id, component] of [
            ['Neo.button.Base',    '.neo-button'],
            ['Neo.grid.Container', '.neo-grid-container'],
            ['Neo.tab.Container',  '.neo-tab-container']
        ]) {
            test(`${id} and its first config share the first screen at ${size.width}×${size.height}`, async ({page}) => {
                const article = page.locator('.reference-content');

                await page.setViewportSize(size);
                await page.goto('/docs-preview/' + id);

                await expect(article.locator(`.class-stage ${component}`).first()).toBeInViewport({ratio: .9});
                await expect(article.locator('.member-card').first()).toBeInViewport({ratio: 1});
                expect(await article.evaluate(node => node.scrollTop)).toBe(0)
            })
        }
    }
});
