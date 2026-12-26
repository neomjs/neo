import {execFileSync}     from 'node:child_process';
import fs                 from 'node:fs';
import path               from 'node:path';
import {fileURLToPath}    from 'node:url';
import {ensureDocsOutput} from '../../util/docsOutput.mjs';
import {expect, test}     from '../../fixtures.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/**
 * @summary Matches unbuilt Engine/Docs/App source ES modules (including `node_modules/neo.mjs/` equivalents)
 * that compiled modes (`dist/development`, `dist/production`, `dist/esm`) must never request.
 * @param {String} pathname
 * @returns {Boolean}
 */
function isUnbuiltSourceModule(pathname) {
    return /^\/(?:node_modules\/neo\.mjs\/)?(?:src\/.*|docs\/app(?:\/.*)?|apps\/.*)\.mjs$/.test(pathname)
}

const MODES = [
    {
        name           : 'source',
        htmlFile       : 'docs/index.html',
        url            : '/docs/index.html#/reference/Neo.button.Base',
        expectedLoader : '/src/MicroLoader.mjs',
        expectedMain   : '/src/Main.mjs',
        expectedExample: '/examples/button/base/index.html',
        compiled       : false
    },
    {
        name           : 'dist/development',
        htmlFile       : 'dist/development/docs/index.html',
        url            : '/dist/development/docs/index.html#/reference/Neo.button.Base',
        expectedLoader : '/dist/development/src/MicroLoader.mjs',
        expectedMain   : '/dist/development/main.js',
        expectedExample: '/dist/development/examples/button/base/index.html',
        compiled       : true
    },
    {
        name           : 'dist/production',
        htmlFile       : 'dist/production/docs/index.html',
        url            : '/dist/production/docs/index.html#/reference/Neo.button.Base',
        expectedLoader : '/dist/production/src/MicroLoader.mjs',
        expectedMain   : '/dist/production/main.js',
        expectedExample: '/dist/production/examples/button/base/index.html',
        compiled       : true
    },
    {
        name           : 'dist/esm',
        htmlFile       : 'dist/esm/docs/index.html',
        url            : '/dist/esm/docs/index.html#/reference/Neo.button.Base',
        expectedLoader : '/dist/esm/src/MicroLoader.mjs',
        expectedMain   : '/dist/esm/src/Main.mjs',
        expectedExample: '/dist/esm/examples/button/base/index.html',
        compiled       : true
    }
];

/**
 * @summary Ensures compiled `dist/{development,production,esm}/docs` outputs exist before probing all four modes.
 * Reuses an already-built `dist/` tree locally without rebuilding; builds on demand when absent.
 */
function ensureCompiledDocsModes() {
    ensureDocsOutput();

    const ready = MODES.filter(mode => mode.compiled).every(mode => {
        const dir = path.dirname(path.join(REPO_ROOT, mode.htmlFile));

        return fs.existsSync(path.join(dir, 'index.html')) &&
            fs.existsSync(path.join(dir, 'neo-config.json')) &&
            fs.existsSync(path.join(dir, 'output/index.json')) &&
            fs.existsSync(path.join(dir, 'output/practice.json'))
    });

    if (!ready) {
        execFileSync(process.execPath, ['buildScripts/build/all.mjs', '-f', '-n', '-l', 'no'], {
            cwd    : REPO_ROOT,
            timeout: 240000
        })
    }
}

/**
 * @summary Verifies standalone `/docs` across all four build modes (`source`, `dist/development`, `dist/production`,
 * `dist/esm`) using standard `../src/MicroLoader.mjs`, checking emitted loader + main entry URLs while actively
 * blocking unbuilt source JS in compiled modes.
 */
test.describe('Docs compiled 4-mode startup and source-isolation gate', () => {
    test.beforeAll(() => {
        test.setTimeout(300000);
        ensureCompiledDocsModes()
    });

    for (const mode of MODES) {
        test(`${mode.name} boots with standard ../src/MicroLoader.mjs and isolated runtime entries`, async ({page}) => {
            const htmlSource = fs.readFileSync(path.join(REPO_ROOT, mode.htmlFile), 'utf8');

            expect(htmlSource).toContain('src="../src/MicroLoader.mjs"');
            expect(htmlSource).not.toContain('/node_modules/neo.mjs/');

            const errors        = [],
                  okPaths       = new Set(),
                  unbuiltSource = [];

            page.on('pageerror', error => errors.push(error.message));
            page.on('response', response => {
                if (response.ok()) {
                    okPaths.add(new URL(response.url()).pathname)
                }
            });

            if (mode.compiled) {
                await page.route('**/*', route => {
                    const {pathname} = new URL(route.request().url());

                    if (isUnbuiltSourceModule(pathname)) {
                        unbuiltSource.push(pathname);
                        return route.abort('blockedbyclient')
                    }

                    return route.continue()
                })
            }

            await page.goto(mode.url);

            const shell   = page.locator('.docs-shell'),
                  article = shell.locator('.reference-content'),
                  search  = shell.getByRole('combobox', {name: 'Search API'});

            await expect(article.locator('h1')).toHaveText('Neo.button.Base');
            await expect(article.locator('.example-link')).toHaveAttribute('href', mode.expectedExample);

            await article.getByRole('textbox', {name: 'text', exact: true}).fill('Compiled');
            await expect(article.locator('.stage-body .neo-button-text')).toHaveText('Compiled');

            await article.locator('.member-card-name', {hasText: /^text$/}).click();
            await expect(article.locator('h1')).toHaveText('text');
            await expect(article.locator('.facts dt', {hasText: 'Default'}).locator('+ dd code')).toHaveText('null');

            await search.fill('Neo.grid.Container');
            await expect(shell.locator('.reference-nav [role="listbox"] [role="option"]').first().locator('span'))
                .toHaveText('Neo.grid.Container');
            await search.press('Enter');
            await expect(article.locator('h1')).toHaveText('Neo.grid.Container');

            await article.locator('.member-card-name', {hasText: /^columns$/}).click();
            await expect(article.locator('h1')).toHaveText('columns');
            const demo  = article.locator('.practice-demo'),
                  guide = article.locator('.practice-guide');
            await expect(demo).toBeVisible();
            const destination = new URL(await demo.getAttribute('href'), page.url()),
                  passage     = new URL(await guide.getAttribute('href'), page.url());

            expect(destination.pathname).toBe(mode.expectedExample.replace('button/base', 'grid/headerGroups'));
            expect(destination.searchParams.get('theme')).toMatch(/^neo-theme-/);
            expect(passage.pathname + passage.hash).toBe('/learn/guides/datahandling/Grids#grouped-column-headers');
            await expect(guide).toHaveAttribute('target', '_blank');
            await expect(article.locator('.neo-code-live-preview, .neo-monaco-editor')).toHaveCount(0);

            expect(okPaths.has(mode.expectedLoader), `expected loader ${mode.expectedLoader}`).toBe(true);
            expect(okPaths.has(mode.expectedMain),   `expected main ${mode.expectedMain}`).toBe(true);
            expect(unbuiltSource, 'compiled mode must not request unbuilt source JS').toEqual([]);
            expect(errors).toEqual([])
        })
    }

    test('compiled-mode guard actively blocks unbuilt entry modules while admitting compiled dist/esm entries', async ({page}) => {
        const unbuiltSource = [];

        await page.route('**/*', route => {
            const {pathname} = new URL(route.request().url());

            if (isUnbuiltSourceModule(pathname)) {
                unbuiltSource.push(pathname);
                return route.abort('blockedbyclient')
            }

            return route.continue()
        });

        await page.goto('/dist/esm/docs/index.html#/reference/Neo.button.Base');
        await expect(page.locator('.docs-shell .reference-content h1')).toHaveText('Neo.button.Base');
        expect(unbuiltSource, 'normal compiled boot triggers zero unbuilt source requests').toEqual([]);

        const negativeTargets = [
            '/docs/app.mjs',
            '/docs/app/view/Viewport.mjs',
            '/src/MicroLoader.mjs',
            '/node_modules/neo.mjs/src/Main.mjs',
            '/node_modules/neo.mjs/docs/app.mjs'
        ];

        const probeResults = await page.evaluate(async targets => {
            const blocked = [];

            for (const target of targets) {
                try {
                    await import(target);
                    blocked.push({target, blocked: false})
                } catch {
                    blocked.push({target, blocked: true})
                }
            }

            let compiledEntryOk = false;

            try {
                const mod = await import('/dist/esm/docs/app.mjs');
                compiledEntryOk = typeof mod.onStart === 'function'
            } catch {
                compiledEntryOk = false
            }

            return {blocked, compiledEntryOk}
        }, negativeTargets);

        expect(probeResults.blocked).toEqual(negativeTargets.map(target => ({target, blocked: true})));
        expect(unbuiltSource).toEqual(negativeTargets);
        expect(probeResults.compiledEntryOk, 'compiled /dist/esm/docs/app.mjs positive control still imports cleanly').toBe(true)
    })
});
