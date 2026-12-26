import fs                         from 'node:fs';
import os                         from 'node:os';
import path                       from 'node:path';
import {createFileServer, listen} from '../../../../buildScripts/util/fileServer.mjs';
import {ensureDocsOutput}         from '../../util/docsOutput.mjs';
import {expect, test}             from '../../fixtures.mjs';

const ENGINE    = path.resolve(import.meta.dirname, '../../../..'),
      PORTAL    = '/docs/',
      HOSTS     = [['Docs', '/docs/index.html#/reference/'], ['Portal', PORTAL]],
      VIEWPORTS = [{width: 1440, height: 900}, {width: 390, height: 844}];

/**
 * @summary Creates a workspace whose reader runs this Engine as its installed package. Themes and class index are the
 * workspace's own, the data and pictures of the Engine's examples are not among its `resources`.
 * @returns {String} Path of the temporary folder.
 */
function createDocsWorkspace() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-docs-workspace-')),
          read = file => fs.readFileSync(path.join(ENGINE, file), 'utf8');

    for (const [source, target = source] of [
        ['.', 'node_modules/neo.mjs'],
        ['node_modules/@fortawesome'],
        ['dist/development/css'],
        ['docs/index.html'],
        ['docs/output'],
        ['resources/theme-hooks.json'],
        ['resources/theme-map.json'],
        ['src/MicroLoader.mjs']
    ]) {
        fs.mkdirSync(path.dirname(path.join(root, target)), {recursive: true});
        fs.symlinkSync(path.join(ENGINE, source), path.join(root, target))
    }

    fs.writeFileSync(path.join(root, 'docs/app.mjs'),
        read('docs/app.mjs').replace('./app/', '../node_modules/neo.mjs/docs/app/'));
    fs.writeFileSync(path.join(root, 'docs/neo-config.json'), JSON.stringify({
        ...JSON.parse(read('docs/neo-config.json')),
        appPath       : '../../docs/app.mjs',
        mainPath      : '../node_modules/neo.mjs/src/Main.mjs',
        workerBasePath: '../node_modules/neo.mjs/src/worker/'
    }));

    return root
}

/**
 * @summary Runs the first example of a class on its page, in every host of the API reference.
 */
test.describe('API reference examples', () => {
    let workspace;

    test.beforeAll(ensureDocsOutput);

    // Not in the test: its server may still open a file after the page has left
    test.afterAll(() => workspace && fs.rmSync(workspace, {recursive: true, force: true}));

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

            await page.goto(PORTAL + id);
            await expect(node).toBeVisible();

            const inner = await node.boundingBox(),
                  outer = await stage.boundingBox();

            expect(inner.y).toBeGreaterThan(outer.y);
            expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height)
        })
    }

    test('an example leaves the focus where the visitor has it, and finds its own files', async ({page}) => {
        const stage = page.locator('.stage-body');

        await page.goto(PORTAL + 'Neo.component.Gallery');
        await expect(stage.locator('.neo-gallery-item').first()).toBeVisible();
        expect(await stage.evaluate(node => node.contains(document.activeElement))).toBe(false);

        await page.goto(PORTAL + 'Neo.toolbar.Base');
        await expect(stage.getByText('Toolbar ready')).toBeVisible()
    });

    test('sheets on their way hold neither the text of a page nor the way back', async ({page}) => {
        const article = page.locator('.reference-content'),
              clock   = article.locator('.class-stage .neo-clock'),
              held    = [],
              sheets  = Promise.withResolvers();

        await page.goto(PORTAL + 'Neo.component.Base');
        await expect(article.locator('h1')).toHaveText('Neo.component.Base');

        await page.route('**/css/**', async route => {
            held.push(route.request().url());
            await sheets.promise;
            await route.continue()
        });

        try {
            await article.locator('.subclass-list').getByRole('link', {name: 'Neo.component.Clock', exact: true}).click();
            await expect(article.locator('h1')).toHaveText('Neo.component.Clock');
            await expect.poll(() => held.some(url => url.includes('/component/Clock.css'))).toBe(true);
            await expect(clock).toHaveCount(0);

            await page.goBack();
            await expect(article.locator('h1')).toHaveText('Neo.component.Base');

            await page.goForward();
            await expect(article.locator('h1')).toHaveText('Neo.component.Clock');

            sheets.resolve();
            await expect(clock).toBeVisible()
        } finally {
            sheets.resolve()
        }
    });

    test('an example finds its data and pictures in the reader of a workspace', async ({page}) => {
        workspace = createDocsWorkspace();

        const server = createFileServer({root: workspace, freshness: {onListening() {}, onRequest() {}}});

        try {
            const port = await listen(server, {port: 0, strict: true});

            // The first takes the path of its pictures from the app worker's config, the second from the window's
            for (const id of ['Neo.component.Carousel', 'Neo.component.Gallery']) {
                await page.goto(`http://localhost:${port}/docs/index.html#/reference/${id}`);
                await expect(page.locator('.class-intro h1').getByText(id, {exact: true})).toBeVisible();
                await expect.poll(() => page.locator('.stage-body img').evaluateAll(
                    images => images.some(image => image.naturalWidth > 0))).toBe(true)
            }
        } finally {
            server.closeAllConnections();
            server.close()
        }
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
                await page.goto(PORTAL + id);

                await expect(article.locator(`.class-stage ${component}`).first()).toBeInViewport({ratio: .9});
                await expect(article.locator('.member-card').first()).toBeInViewport({ratio: 1});
                expect(await article.evaluate(node => node.scrollTop)).toBe(0)
            })
        }
    }

    for (const size of [{width: 1280, height: 720}, {width: 390, height: 844}]) {
        test(`a month and a clock are whole on the stage at ${size.width}×${size.height}`, async ({page}) => {
            const stage = page.locator('.stage-body');

            await page.setViewportSize(size);

            for (const [id, last] of [
                ['Neo.component.DateSelector', '.neo-cell'],
                ['Neo.date.SelectorContainer', '.neo-cell'],
                ['Neo.component.Clock',        '.neo-clock']
            ]) {
                await page.goto(PORTAL + id);

                const part = stage.locator(last).last();

                await expect(part, id).toBeVisible();

                const [inner, outer] = await Promise.all([part.boundingBox(), stage.boundingBox()]);

                expect(inner.y + inner.height, id).toBeLessThanOrEqual(outer.y + outer.height)
            }
        })
    }
});
