import {test, expect}            from '@playwright/test';
import {execFileSync, spawnSync} from 'node:child_process';
import fs                        from 'node:fs';
import os                        from 'node:os';
import path                      from 'node:path';
import {fileURLToPath}           from 'node:url';

const generator = fileURLToPath(new URL('../../../../../buildScripts/docs/generateDocsJson.mjs', import.meta.url));

/** @summary Runs the single-pass native generator across Engine and consumer workspaces. */
test.describe('Docs generated source paths', () => {
    let tempDir;

    test.beforeEach(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-paths-'))
    });

    test.afterEach(() => {
        fs.rmSync(tempDir, {recursive: true, force: true})
    });

    for (const {directory, installed} of [
        {directory: 'neo/neo/engine', installed: false},
        {directory: 'arbitrary-checkout', installed: false},
        {directory: 'consumer', installed: true}
    ]) {
        test(`canonical docs/output resolves source paths from ${directory}`, () => {
            const root    = path.join(tempDir, directory),
                  neoPath = installed ? 'node_modules/neo.mjs/' : '',
                  sources = [
                      {file: `${neoPath}src/core/Observable.mjs`, className: 'Neo.core.Observable', name: 'Observable'},
                      {file: `${neoPath}docs/app/view/Fixture.mjs`, className: 'Docs.view.Fixture', name: 'Fixture'},
                      {file: 'apps/demo/MainContainer.mjs', className: 'Demo.MainContainer', name: 'MainContainer'}
                  ];

            const write = (file, content) => {
                const target = path.join(root, file);
                fs.mkdirSync(path.dirname(target), {recursive: true});
                fs.writeFileSync(target, content)
            };

            write('package.json', JSON.stringify({name: installed ? 'docs-consumer' : 'neo.mjs'}));
            write('buildScripts/myApps.json', JSON.stringify({apps: ['Demo']}));
            for (const source of sources) {
                write(source.file, `/**\n * @class ${source.className}\n */\nexport default class ${source.name} {\n` +
                    `    static config = {className: '${source.className}'}\n` +
                    `    /** @summary A documented instance method. */\n    inspect() {}\n}\n`)
            }

            execFileSync(process.execPath, [generator], {cwd: root, timeout: 30000});

            const index     = JSON.parse(fs.readFileSync(path.join(root, 'docs/output/index.json'), 'utf8')),
                  search    = JSON.parse(fs.readFileSync(path.join(root, 'docs/output/search.json'), 'utf8')),
                  hierarchy = JSON.parse(fs.readFileSync(path.join(root, 'docs/output/class-hierarchy.json'), 'utf8'));

            expect(index.schemaVersion).toBe(2);
            expect(search.schemaVersion).toBe(2);
            expect(fs.existsSync(path.join(root, 'docs/output/all.json'))).toBe(false);
            expect(fs.existsSync(path.join(root, 'docs/output/structure.json'))).toBe(false);
            expect(fs.existsSync(path.join(root, 'docs/output/reference-preview'))).toBe(false);

            for (const source of sources) {
                const entry        = index.classes.find(item => item.id === source.className),
                      shard        = JSON.parse(fs.readFileSync(path.join(root, 'docs/output', entry.file), 'utf8')),
                      isEngine     = !installed || source.file.startsWith('node_modules/neo.mjs/'),
                      expectedPath = source.file.replace(/^node_modules\/neo\.mjs\//, '');

                expect(entry, source.className).toBeDefined();
                expect(entry.isEngineSource).toBe(isEngine);
                expect(entry.source).toBe(expectedPath);
                expect(fs.existsSync(path.join(root, source.file))).toBe(true);
                expect(shard.members.some(item => item.name === 'inspect')).toBe(true);
                expect(shard.members.every(item => item.source?.path === expectedPath)).toBe(true);
                expect(Object.hasOwn(hierarchy, source.className)).toBe(true)
            }
        })
    }

    test('prints actionable Option E migration guidance including docs/neo-config.json delta when a consumer workspace contains copied docs/app/store/Api.mjs', () => {
        const root  = path.join(tempDir, 'stale-consumer'),
              write = (file, content) => {
                  const target = path.join(root, file);
                  fs.mkdirSync(path.dirname(target), {recursive: true});
                  fs.writeFileSync(target, content)
              };

        write('package.json', JSON.stringify({name: 'stale-consumer'}));
        write('buildScripts/myApps.json', JSON.stringify({apps: []}));
        write('node_modules/neo.mjs/src/core/Base.mjs', 'export default class Base { static config = {className: \'Neo.core.Base\'} }\n');
        write('docs/app/store/Api.mjs', 'export default class Api {}\n');

        const result = spawnSync(process.execPath, [generator], {cwd: root, encoding: 'utf8', timeout: 30000});

        expect(result.status).toBe(0);
        expect(result.stderr).toContain('docs/app/store/Api.mjs');
        expect(result.stderr).toContain('node_modules/neo.mjs/docs/app/view/Viewport.mjs');
        expect(result.stderr).toContain('Delete the legacy copied `docs/app/` directory');
        expect(result.stderr).toContain('docs/neo-config.json');
        expect(result.stderr).toContain('LocalStorage');
        expect(result.stderr).toContain('"themeStorageKey" : "docsTheme"');
        expect(result.stderr).toContain('src/MicroLoader.mjs');
        expect(fs.existsSync(path.join(root, 'docs/output/index.json'))).toBe(true)
    })
});
