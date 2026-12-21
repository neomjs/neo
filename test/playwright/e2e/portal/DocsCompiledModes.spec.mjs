import {execFileSync}     from 'node:child_process';
import fs                 from 'node:fs';
import path               from 'node:path';
import {fileURLToPath}    from 'node:url';
import {ensureDocsOutput} from '../../util/docsOutput.mjs';
import {expect, test}     from '../../fixtures.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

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
            fs.existsSync(path.join(dir, 'output/index.json'))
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

                    if (/^\/(?:src|docs\/app|apps)\/.*\.mjs$/.test(pathname)) {
                        unbuiltSource.push(pathname);
                        return route.abort('blockedbyclient')
                    }

                    return route.continue()
                })
            }

            await page.goto(mode.url);

            const shell   = page.locator('.docs-shell'),
                  article = shell.locator('.reference-content'),
                  search  = shell.locator('input.reference-search');

            await expect(article.locator('h1')).toHaveText('Neo.button.Base');
            await expect(article.locator('.example-link')).toHaveAttribute('href', mode.expectedExample);

            await article.locator('.member-card-head a', {hasText: /^text$/}).click();
            await expect(article.locator('h1')).toHaveText('text');
            await expect(article.locator('.facts dt', {hasText: 'Default'}).locator('+ dd code')).toHaveText('null');

            await search.fill('Neo.grid.Container');
            await expect(shell.locator('.reference-nav [role="listbox"] [role="option"]').first().locator('span'))
                .toHaveText('Neo.grid.Container');
            await search.press('Enter');
            await expect(article.locator('h1')).toHaveText('Neo.grid.Container');

            expect(okPaths.has(mode.expectedLoader), `expected loader ${mode.expectedLoader}`).toBe(true);
            expect(okPaths.has(mode.expectedMain),   `expected main ${mode.expectedMain}`).toBe(true);
            expect(unbuiltSource, 'compiled mode must not request unbuilt source JS').toEqual([]);
            expect(errors).toEqual([])
        })
    }
});
