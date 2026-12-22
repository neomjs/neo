import {expect, test}             from '../../fixtures.mjs';
import {withComposedNpmIgnore}    from '../../../../buildScripts/util/npmIgnoreComposition.mjs';
import {createFileServer, listen} from '../../../../buildScripts/util/fileServer.mjs';
import {execFileSync}             from 'node:child_process';
import fs                         from 'fs-extra';
import os                         from 'node:os';
import path                       from 'node:path';
import {pathToFileURL}            from 'node:url';

// Standalone hosted release rehearsal. Keep this networked installation out of the regular test tier.
const root = path.resolve(import.meta.dirname, '../../../..'),
      pin  = 'a99cf19efbb389d2be4b51d897bf436fdc6a1fa1';

test('installed package serves its member lessons through the current neo-app workspace entry', async ({page}) => {
    test.setTimeout(1200000);

    const scratch     = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-lessons-')),
          cliRoot     = path.join(scratch, 'tool'),
          cli         = path.join(cliRoot, 'node_modules/neo-app/tasks'),
          work        = path.join(scratch, 'reader'),
          installed   = path.join(work, 'node_modules/neo.mjs'),
          packageFile = path.join(work, 'package.json'),
          run         = (cwd, command, args, offline = false) => {
              const env = {
                  HOME           : scratch, PATH: process.env.PATH, CI: 'true', npm_config_audit: 'false',
                  npm_config_fund: 'false', npm_config_offline: String(offline), npm_config_fetch_retries: '1'
              };
              return execFileSync(command, args, {
                  cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
                  stdio: ['ignore', 'pipe', 'inherit'], timeout: 600000
              })
          };
    let server;

    try {
        const packed = withComposedNpmIgnore(root, () => JSON.parse(run(root, 'npm', [
            'pack', '--json', '--ignore-scripts', '--loglevel=error', '--pack-destination', scratch
        ]))[0]);
        console.log('INSTALLED_PACK', packed.filename, packed.size, packed.files.length);
        const files = packed.files.map(row => row.path);
        expect(files).toEqual(expect.arrayContaining([
            'learn/tree.json', 'learn/guides/datahandling/Grids.md', 'apps/portal/resources/data/examples/grid-table.json',
            'buildScripts/docs/referencePreview/practice.mjs', 'docs/app/view/Viewport.mjs'
        ]));
        expect(files.some(name => name.startsWith('docs/output/'))).toBe(false);

        fs.mkdirSync(cliRoot);
        fs.writeJsonSync(path.join(cliRoot, 'package.json'), {name: 'rehearsal', private: true});
        run(cliRoot, 'npm', ['install', '--ignore-scripts', '--no-package-lock', 'https://codeload.github.com/neomjs/create-app/tar.gz/' + pin]);
        const {default: manifest} = await import(pathToFileURL(path.join(cli, 'createPackageJson.mjs')).href);
        fs.mkdirSync(work);
        manifest.init('Reader', work, fs, os, path, false);
        const pkg = fs.readJsonSync(packageFile);
        pkg.dependencies['neo.mjs'] = 'file:../' + packed.filename;
        fs.writeJsonSync(packageFile, pkg);
        console.log('INSTALLED_CLI', pin);
        run(scratch, process.execPath, [path.join(cli, 'neo-app.mjs'), '-w', 'reader', '-n', 'Reader',
            '-u', 'no', '-v', 'no', '-t', 'all', '-s', 'false', '--docs', '--no-agent']);

        expect(fs.lstatSync(installed).isSymbolicLink()).toBe(false);
        expect(fs.existsSync(path.join(work, 'docs/app'))).toBe(false);
        const entry = fs.readFileSync(path.join(work, 'docs/app.mjs'), 'utf8');
        expect(entry).toContain('../node_modules/neo.mjs/docs/app/view/Viewport.mjs');
        expect(entry.split('\n').filter(Boolean)).toHaveLength(2);
        console.log('INSTALLED_ENTRY', entry.split('\n').filter(Boolean).length);
        run(work, 'npm', ['run', 'add-build-tools']);
        run(work, 'npm', ['run', 'generate-docs-json'], true);
        const index   = fs.readJsonSync(path.join(work, 'docs/output/index.json')),
              lessons = fs.readFileSync(path.join(work, 'docs/output/practice.json'), 'utf8');
        expect(index.practice.packageVersion).toBe(fs.readJsonSync(path.join(installed, 'package.json')).version);
        expect(index.classes.some(row => row.id === 'Reader.view.Viewport')).toBe(true);
        console.log('INSTALLED_SOURCE', JSON.stringify({classes:index.classes.length, keys:index.practice.keys, bytes:Buffer.byteLength(lessons)}));
        const requested = [];
        server = createFileServer({root: work, spaRoot: false, freshness: {
            onListening() {}, onRequest(name) {requested.push(name)}
        }});
        const origin = 'http://localhost:' + await listen(server, {port: 0, strict: true});
        const opened = [], documents = new Map();
        page.on('pageerror', err => console.log('INSTALLED_ERROR', String(err).slice(0, 320)));

        const visit = async (mode, width, cls, member, demo, guide) => {
            const start = requested.length;
            await page.setViewportSize({width, height: width === 390 ? 844 : 900});
            await page.goto(origin + '/' + mode + 'docs/index.html#/reference/' + cls + '/config/' + member);
            const article = page.locator('.reference-content'),
                  nav     = article.locator('.practice-links');
            await expect(article.locator('h1')).toHaveText(member, {timeout: 20000});
            await expect(nav).toContainText('Live site');
            const links = await nav.locator('a').evaluateAll(nodes => nodes.map(a => [a.href, a.target, a.rel]));
            expect(links).toHaveLength(2);
            expect(links[0][0]).toBe('https://neomjs.com/learn/guides/datahandling/' + guide);
            expect(links[1][0]).toContain('https://neomjs.com/dist/production/examples/grid/' + demo + '/index.html');
            for (const [, target, rel] of links) {
                expect(target).toBe('_blank');
                expect(rel).toBe('noopener noreferrer')
            }
            const calls   = requested.slice(start),
                  stamp   = await page.evaluate(() => performance.timeOrigin),
                  cold    = !documents.has(mode),
                  lookups = calls.filter(s => /practice\.json$/.test(s)).length;
            if (cold) {
                expect(calls.some(s => s.endsWith('/docs/output/index.json'))).toBe(true);
                documents.set(mode, stamp)
            } else {
                expect(stamp).toBe(documents.get(mode))
            }
            expect(lookups).toBe(cold ? 1 : 0);
            expect(calls.some(s => /monaco|LivePreview|\/examples\//i.test(s))).toBe(false);
            console.log('INSTALLED_OPEN', JSON.stringify({mode:mode||'source',width,member,lookups,requests:calls.length,links}));
            opened.push(member)
        };
        for (const mode of ['', 'dist/development/', 'dist/production/', 'dist/esm/']) {
            if (mode === 'dist/development/') {
                console.log('INSTALLED_BUILD offline');
                run(work, 'npm', ['run', 'build-all', '--', '-l', 'no'], true)
            }
            if (mode) {
                expect(fs.readFileSync(path.join(work, mode, 'docs/output/practice.json'), 'utf8')).toBe(lessons);
                expect(fs.existsSync(path.join(work, mode, 'examples/grid/headerGroups/index.html'))).toBe(false)
            }
            for (const width of [1440,390]) {
                await visit(mode, width, 'Neo.data.Store', 'pageSize', 'serverSide', 'Tables#loading-changes-what-all-rows-means');
                await visit(mode, width, 'Neo.grid.Container', 'columns', 'headerGroups', 'Grids#grouped-column-headers')
            }
        }
        expect(opened).toHaveLength(16);
        expect(documents.size).toBe(4);
        expect(requested.filter(s => s.endsWith('/practice.json'))).toHaveLength(4);
        await page.goto(origin + '/docs/index.html#/reference/Reader.view.Viewport');
        await expect(page.locator('.reference-content h1')).toHaveText('Reader.view.Viewport');
        await expect(page.locator('.practice-links')).toHaveCount(0);
        console.log('INSTALLED_WORKSPACE', opened.length, 'plus workspace class')
    } finally {
        await page.close();
        if (server) await new Promise(resolve => server.close(resolve));
        fs.rmSync(scratch, {recursive: true, force: true})
    }
});
