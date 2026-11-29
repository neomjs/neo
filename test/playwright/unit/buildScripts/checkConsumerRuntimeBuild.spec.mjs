import {test, expect}            from '@playwright/test';
import fs                        from 'node:fs';
import os                        from 'node:os';
import path                      from 'node:path';
import {createRequire}           from 'node:module';
import mainAddonContextPlugin    from '../../../../buildScripts/webpack/mainAddonContextPlugin.mjs';
import {mainAddonPackageRoots}   from '../../../../buildScripts/util/declaredPackageRoots.mjs';
import workerContextRebasePlugin from '../../../../buildScripts/webpack/workerContextRebasePlugin.mjs';

const require           = createRequire(import.meta.url),
      {ResolverFactory} = require('enhanced-resolve');

/**
 * The consumer runtime-build guard fails when installed Data/Main contexts resolve framework
 * modules instead of consumer-owned modules, or fail outright on an optional consumer root, when the
 * Canvas worker loses the package's own renderers, and when the App worker's compile of the shipped
 * apps errors or reaches none of them.
 *
 * Only the rule logic is exercised here. The guard's expensive half — `npm pack`, install into a
 * fixture nested under an `apps/` ancestor, and seven real webpack compiles — is what the CI workflow
 * runs, and it cannot be meaningfully faked: a simulated layout is exactly the instrument that
 * reported every root correct while the physical build failed on two of them. So this spec asserts
 * the failure DIRECTIONS, and the workflow asserts the behaviour.
 */
test.describe('check-consumer-runtime-build — rule logic', () => {
    test('Main addon roots in a linked package cannot traverse or symlink outside that package (#20821)', () => {
        const fixture   = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-main-addon-roots-')),
              workspace = path.join(fixture, 'workspace'),
              installed = path.join(workspace, 'node_modules/@fixture/native-tools'),
              physical  = path.join(fixture, 'linked-package'),
              outside   = path.join(fixture, 'outside'),
              manifest  = roots => fs.writeFileSync(path.join(physical, 'package.json'), JSON.stringify({neo: {mainAddons: roots}}));

        try {
            fs.mkdirSync(path.dirname(installed), {recursive: true});
            fs.mkdirSync(path.join(physical, 'src/main/addon'), {recursive: true});
            fs.mkdirSync(outside);
            fs.symlinkSync(physical, installed, 'junction');
            fs.symlinkSync(outside, path.join(physical, 'escaped-addon'), 'junction');
            fs.writeFileSync(path.join(workspace, 'package.json'), JSON.stringify({dependencies: {'@fixture/native-tools': '1.0.0'}}));

            manifest(['src/main/addon']);
            expect(mainAddonPackageRoots(workspace)[0].sourceRoot).toBe(path.join(installed, 'src/main/addon'));

            manifest(['../outside']);
            expect(() => mainAddonPackageRoots(workspace)).toThrow(/invalid neo\.mainAddons root/);
            manifest(['escaped-addon']);
            expect(() => mainAddonPackageRoots(workspace)).toThrow(/leaves its package/)
        } finally {
            fs.rmSync(fixture, {recursive: true, force: true})
        }
    });

    test('package traversal prunes unrelated directories even when a workspace ancestor matches a declared root', () => {
        const fixture   = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'neo-context-identity-'))),
              workspace = path.join(fixture, '@fixture/hooks/src/addon/workspace'),
              modules   = path.join(workspace, 'node_modules'),
              engine    = path.join(modules, 'neo.mjs/src'),
              addon     = path.join(modules, '@fixture/hooks/src/addon');

        try {
            fs.mkdirSync(engine, {recursive: true});
            fs.mkdirSync(addon, {recursive: true});
            fs.writeFileSync(path.join(workspace, 'package.json'), JSON.stringify({dependencies: {'@fixture/hooks': '1.0.0'}}));
            fs.writeFileSync(path.join(modules, '@fixture/hooks/package.json'), JSON.stringify({neo: {mainAddons: ['src/addon']}}));

            const callback   = mainAddonContextPlugin(false, workspace).newContentCallback,
                  unresolved = {context: engine, request: '../..'};
            callback(unresolved);

            let traversed;
            const resolved = {...unresolved, resource: modules,
                resolveDependencies: (fs, options, done) => {traversed = options; done(null, [])}};
            callback(resolved);

            expect(resolved.exclude, 'absolute pruning expressions must not become emitted context identities').toBeUndefined();
            resolved.resolveDependencies(null, resolved, () => {});
            expect(traversed.exclude.test(addon)).toBe(false);
            expect(traversed.exclude.test(path.join(addon, 'Native.mjs'))).toBe(false);
            expect(traversed.exclude.test(path.join(modules, 'unrelated'))).toBe(true);
            expect(traversed.exclude.test(path.join(modules, '@fixture/hooks/src/outside'))).toBe(true);
            expect(resolved.regExp.test('./@fixture/hooks/src/addon/Native.mjs')).toBe(true);
            expect(resolved.regExp.test('./unrelated/Native.mjs')).toBe(false)
        } finally {
            fs.rmSync(fixture, {recursive: true, force: true})
        }
    });

    let APP_EXPECTATIONS,
        CANVAS_EXPECTATIONS,
        EXPECTED_APP_WORKER_REMOTE,
        TEST_HARNESS_ABSENCE_EXPECTATIONS,
        collectAppWorkerDispatchSurfaceFailures,
        collectConsumerBuildFailures,
        collectMainAssetPathFailures,
        collectMainContextFailures,
        findMissingBrowserArtifacts,
        probeAppWorkerDispatchSurface,
        resolveFixtureDevDependencies;

    const runtimeFiles = [
        'dist/marked.mjs', 'dist/mermaid.mjs', 'dist/parse5.mjs',
        'dist/highlight/highlight.custom.js', 'dist/highlight/highlight.custom.min.js',
        'dist/monaco/codicon.ttf', 'dist/monaco/css.worker.mjs', 'dist/monaco/editor.css',
        'dist/monaco/editor.mjs', 'dist/monaco/editor.worker.mjs', 'dist/monaco/html.worker.mjs',
        'dist/monaco/json.worker.mjs', 'dist/monaco/ts.worker.mjs'
    ];

    const workspaceFiles = runtimeFiles.filter(file => /^dist\/(highlight|monaco)\//.test(file)),
          installedFiles = runtimeFiles.filter(file => !workspaceFiles.includes(file));

    const APP_VIEW         = './node_modules/neo.mjs/apps/portal/view/news/tickets/Component.mjs',
          APP_MARKED       = './node_modules/neo.mjs/dist/marked.mjs',
          ENGINE_RENDERER  = './node_modules/neo.mjs/src/canvas/Header.mjs',
          GRAPH_SCENE      = './node_modules/neo.mjs/src/canvas/GraphScene.mjs',
          ROUND_TABLE      = './node_modules/neo.mjs/src/canvas/RoundTable.mjs',
          PROBE_RENDERER   = './apps/probe/canvas/ProbeRenderer.mjs',
          PACKAGE_RENDERER = './node_modules/neo-fixture-renderer/src/canvas/FixtureRenderer.mjs',
          PLAIN_RENDERER   = './node_modules/neo-fixture-plain/src/canvas/PlainRenderer.mjs',
          CONSUMER         = './apps/probe/data/ConsumerOnly.mjs',
          ROOT_ONLY        = './RootOnly.mjs',
          UNRELATED        = './client/src/Unrelated.mjs',
          healthy          = {mode: 'development', moduleNames: [CONSUMER, './src/worker/Data.mjs'], errors: []},
          workspace        = path.join(path.sep, 'fixture'),
          packageContext   = {context: path.join(workspace, 'node_modules/neo.mjs/src/main/addon'), regExpSource: '^\\.\\/.*\\.mjs$'},
          emptyContext     = {...packageContext, regExpSource: '(?!)'},
          workspaceContext = {context: path.join(workspace, 'src/main/addon'), regExpSource: '^\\.\\/.*\\.mjs$'};

    test.beforeAll(async () => {
        ({
            APP_EXPECTATIONS,
            CANVAS_EXPECTATIONS,
            EXPECTED_APP_WORKER_REMOTE,
            TEST_HARNESS_ABSENCE_EXPECTATIONS,
            collectAppWorkerDispatchSurfaceFailures,
            collectConsumerBuildFailures,
            collectMainAssetPathFailures,
            collectMainContextFailures,
            findMissingBrowserArtifacts,
            probeAppWorkerDispatchSurface,
            resolveFixtureDevDependencies
        } = await import('../../../../buildScripts/util/check-consumer-runtime-build.mjs'))
    });

    test('fixture toolchain uses only root-lock direct versions without changing its inputs', () => {
        const declared = {'@playwright/test': '^1.63.0', webpack: '^5.0.0'},
              lock     = {packages: {
                  ''                                                : {devDependencies: {...declared}},
                  'node_modules/@playwright/test'                   : {version: '1.64.1'},
                  'node_modules/webpack'                            : {version: '5.111.0'},
                  'node_modules/other/node_modules/@playwright/test': {version: '1.65.0'},
                  'node_modules/unrelated-runtime'                  : {version: '2.0.0'}
              }},
              original = JSON.stringify({declared, lock});

        expect(resolveFixtureDevDependencies(declared, lock)).toEqual({'@playwright/test': '1.64.1', webpack: '5.111.0'});
        expect(JSON.stringify({declared, lock})).toBe(original);
    });

    test('fixture toolchain refuses missing root-lock entries despite installed and nested copies', () => {
        const declared = {'@playwright/test': '^1.63.0'};

        for (const packages of [undefined, {}, {
            ''                                                : {devDependencies: declared},
            'node_modules/other/node_modules/@playwright/test': {version: '1.64.1'}
        }]) {
            expect(() => resolveFixtureDevDependencies(declared, {packages})).toThrow('node_modules/@playwright/test');
        }
    });

    test('fixture toolchain refuses unusable locked versions', () => {
        const declared = {'@playwright/test': '^1.63.0'};

        for (const version of [undefined, null, '', 1641, '^1.64.1', 'latest']) {
            expect(() => resolveFixtureDevDependencies(declared, {packages: {
                ''                             : {devDependencies: declared},
                'node_modules/@playwright/test': {version}
            }})).toThrow('node_modules/@playwright/test');
        }
    });

    test('fixture toolchain refuses stale root declarations', () => {
        expect(() => resolveFixtureDevDependencies({'@playwright/test': '^1.63.0'}, {packages: {
            ''                             : {devDependencies: {'@playwright/test': '^1.62.0'}},
            'node_modules/@playwright/test': {version: '1.64.1'}
        }})).toThrow('@playwright/test');
    });

    test('fixture toolchain preserves an aliased package identity at its locked version', () => {
        const declared = {compiler: 'npm:webpack@^5.0.0'};

        expect(resolveFixtureDevDependencies(declared, {packages: {
            ''                     : {devDependencies: declared},
            'node_modules/compiler': {name: 'webpack', version: '5.111.0'}
        }})).toEqual({compiler: 'npm:webpack@5.111.0'});
    });

    test('a consumer build satisfies each package-owned and workspace-owned runtime address', () => {
        expect(findMissingBrowserArtifacts([...installedFiles, 'dist/unrelated.mjs'], workspaceFiles)).toEqual([])
    });

    test('Highlight.js and Monaco files generated only inside the package cannot satisfy workspace URLs', () => {
        expect(findMissingBrowserArtifacts(runtimeFiles)).toEqual(workspaceFiles);
        expect(findMissingBrowserArtifacts([], runtimeFiles)).toEqual(installedFiles)
    });

    test('each missing runtime artifact fails independently, including CSS, font and worker files', () => {
        for (const missing of runtimeFiles) {
            expect(findMissingBrowserArtifacts(
                installedFiles.filter(file => file !== missing), workspaceFiles.filter(file => file !== missing)), missing)
                .toEqual([missing])
        }
    });

    test('source files, directories and another install cannot satisfy generated runtime addresses', () => {
        expect(findMissingBrowserArtifacts([
            'src/Neo.mjs', 'dist', 'dist/highlight', 'dist/monaco',
            ...runtimeFiles.map(file => `other-install/${file}`)
        ])).toEqual(runtimeFiles)
    });

    test('a build resolving only the consumer\'s modules passes', () => {
        expect(collectConsumerBuildFailures(healthy)).toEqual([])
    });

    test('a missing consumer module fails — the context resolved somewhere else', () => {
        const failures = collectConsumerBuildFailures({...healthy, moduleNames: ['./src/worker/Data.mjs']});

        expect(failures).toHaveLength(1);
        expect(failures[0]).toContain('ConsumerOnly.mjs is absent, expected present')
    });

    test('a root-level Node script reaching a worker bundle fails', () => {
        const failures = collectConsumerBuildFailures({...healthy, moduleNames: [CONSUMER, ROOT_ONLY]});

        expect(failures).toHaveLength(1);
        expect(failures[0]).toContain('RootOnly.mjs is present, expected absent')
    });

    test('an unrelated application tree reaching a worker bundle fails', () => {
        const failures = collectConsumerBuildFailures({...healthy, moduleNames: [CONSUMER, UNRELATED]});

        expect(failures).toHaveLength(1);
        expect(failures[0]).toContain('Unrelated.mjs is present, expected absent')
    });

    test('a resolution error fails even when every module expectation holds', () => {
        // The optional-root regression: the graph can be correct while an absent root fails the build.
        const failures = collectConsumerBuildFailures({...healthy, errors: ["Module not found: Error: Can't resolve '../../../../examples'"]});

        expect(failures).toHaveLength(1);
        expect(failures[0]).toContain("Can't resolve '../../../../examples'")
    });

    test('every violation is reported, not just the first', () => {
        const failures = collectConsumerBuildFailures({mode: 'production', moduleNames: [ROOT_ONLY, UNRELATED], errors: ['boom']});

        // one error + missing consumer module + two forbidden modules
        expect(failures).toHaveLength(4);
        failures.forEach(failure => expect(failure).toContain('[production]'))
    });

    test('an absent workspace root keeps one live package context plus one empty WS fallback', () => {
        expect(collectMainContextFailures(
            {mode: 'development/main-absent', contextModules: [packageContext, emptyContext]},
            workspace,
            'absent'
        )).toEqual([])
    });

    test('an absent workspace root fails if the WS fallback can expose package addons', () => {
        const failures = collectMainContextFailures(
            {mode: 'development/main-absent', contextModules: [packageContext]},
            workspace,
            'absent'
        );

        expect(failures).toHaveLength(1);
        expect(failures[0]).toContain('matches-nothing package fallbacks')
    });

    test('a present workspace root must stay live instead of falling back to an empty package context', () => {
        expect(collectMainContextFailures(
            {mode: 'production/main-present', contextModules: [packageContext, workspaceContext]},
            workspace,
            'present'
        )).toEqual([]);

        const failures = collectMainContextFailures(
            {mode: 'production/main-present', contextModules: [packageContext, emptyContext]},
            workspace,
            'present'
        );

        expect(failures).toHaveLength(2);
        expect(failures[0]).toContain('live workspace roots');
        expect(failures[1]).toContain('empty package fallbacks')
    });

    test('Main assets containing runtime-relative package names and import.meta.url pass', () => {
        expect(collectMainAssetPathFailures({
            mode  : 'development/main-present',
            assets: [{
                name  : 'main.mjs',
                source: 'const here = import.meta.url; import("./chunks/main/addon.js");'
            }, {
                name  : 'chunks/main/addon.js',
                source: 'const addon = "node_modules/@fixture/native-hooks/src/main/addon/DeclaredMainAddon";'
            }]
        }, ['/var/fixture/workspace', '/private/var/fixture/workspace'])).toEqual([])
    });

    test('Main assets embedding logical, physical, URL-encoded or escaped Windows fixture paths fail', () => {
        const windowsRoot = String.raw`C:\fixtures\consumer workspace`,
              fixtures    = [
                  {roots: ['/var/fixture/workspace', '/private/var/fixture/workspace'], source: 'file:///var/fixture/workspace/src/Main.mjs'},
                  {roots: ['/var/fixture/workspace', '/private/var/fixture/workspace'], source: 'file:///private/var/fixture/workspace/src/Main.mjs'},
                  {roots: ['/tmp/consumer workspace'], source: 'file:///tmp/consumer%20workspace/src/Main.mjs'},
                  {roots: [windowsRoot], source: JSON.stringify(`${windowsRoot}\\src\\Main.mjs`)},
                  {roots: [windowsRoot], source: 'file:///C:/fixtures/consumer%20workspace/src/Main.mjs'}
              ];

        for (const {roots, source} of fixtures) {
            expect(collectMainAssetPathFailures({
                mode  : 'production/main-linked',
                assets: [{name: 'main.mjs', source}, {name: 'chunks/main/safe.js', source: 'import.meta.url'}]
            }, roots)).toEqual(['[production/main-linked] Main asset main.mjs embeds an absolute consumer fixture path'])
        }
    });

    test('Main context identifiers retain the unique fixture marker through regex and URL escaping', () => {
        const marker     = 'neo-consumer-AbC123',
              root       = `/private/tmp/${marker}/apps/workspace`,
              expression = new RegExp(`^(?!${root}/node_modules/@fixture/hooks)`).source;

        for (const source of [expression, encodeURI(expression), JSON.stringify(encodeURI(expression))]) {
            expect(collectMainAssetPathFailures({
                mode: 'development/main-installed', assets: [{name: 'main.mjs', source}]
            }, [root], marker)).toEqual([
                '[development/main-installed] Main asset main.mjs embeds an absolute consumer fixture path'
            ])
        }
    });

    test('an App compile that reached the shipped apps and the bundled marked passes', () => {
        expect(collectConsumerBuildFailures(
            {mode: 'development/app', moduleNames: [APP_VIEW, APP_MARKED], errors: []},
            APP_EXPECTATIONS
        )).toEqual([])
    });

    test('an App compile that reached no shipped app fails, however clean its error list', () => {
        const failures = collectConsumerBuildFailures(
            {mode: 'development/app', moduleNames: ['./node_modules/neo.mjs/src/worker/App.mjs'], errors: []},
            APP_EXPECTATIONS
        );

        expect(failures).toHaveLength(2);
        expect(failures[0]).toContain('tickets/Component.mjs is absent, expected present');
        expect(failures[1]).toContain('dist/marked.mjs is absent, expected present')
    });

    test('a Canvas compile reaching the engine renderers, the consumer renderer and the declared package renderer passes, concatenated or not', () => {
        expect(collectConsumerBuildFailures(
            {mode: 'production/canvas', moduleNames: [`${ENGINE_RENDERER} + 1 modules`, GRAPH_SCENE, ROUND_TABLE, PROBE_RENDERER, PACKAGE_RENDERER], errors: []},
            CANVAS_EXPECTATIONS
        )).toEqual([])
    });

    test('a Canvas compile whose renderer root left the package fails on the engine renderers (#19163)', () => {
        const failures = collectConsumerBuildFailures(
            {mode: 'production/canvas', moduleNames: [PROBE_RENDERER, PACKAGE_RENDERER], errors: []},
            CANVAS_EXPECTATIONS
        );

        expect(failures).toHaveLength(3);
        expect(failures[0]).toContain('src/canvas/Header.mjs is absent, expected present');
        expect(failures[1]).toContain('src/canvas/GraphScene.mjs is absent, expected present');
        expect(failures[2]).toContain('src/canvas/RoundTable.mjs is absent, expected present')
    });

    test('a Canvas compile without the graph-scene renderer fails on it alone', () => {
        const failures = collectConsumerBuildFailures(
            {mode: 'production/canvas', moduleNames: [ENGINE_RENDERER, ROUND_TABLE, PROBE_RENDERER, PACKAGE_RENDERER], errors: []},
            CANVAS_EXPECTATIONS
        );

        expect(failures).toHaveLength(1);
        expect(failures[0]).toContain('src/canvas/GraphScene.mjs is absent, expected present')
    });

    test('a Canvas compile fails without the declared package renderer, and with an undeclared one', () => {
        const engine = [ENGINE_RENDERER, GRAPH_SCENE, ROUND_TABLE, PROBE_RENDERER],
              absent = collectConsumerBuildFailures({mode: 'development/canvas', moduleNames: engine, errors: []}, CANVAS_EXPECTATIONS),
              leaked = collectConsumerBuildFailures(
                  {mode: 'development/canvas', moduleNames: [...engine, PACKAGE_RENDERER, PLAIN_RENDERER], errors: []},
                  CANVAS_EXPECTATIONS
              );

        expect(absent).toHaveLength(1);
        expect(absent[0]).toContain('neo-fixture-renderer/src/canvas/FixtureRenderer.mjs is absent, expected present');
        expect(leaked).toHaveLength(1);
        expect(leaked[0]).toContain('neo-fixture-plain/src/canvas/PlainRenderer.mjs is present, expected absent')
    });

    test('workerContextRebasePlugin and mainAddonContextPlugin emit POSIX relative specifiers that enhanced-resolve parses with module: false (#6619)', () => {
        const resolver   = ResolverFactory.createResolver({fileSystem: fs}),
              fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-6619-')),
              workerDir  = path.join(fixtureDir, 'node_modules', 'neo.mjs', 'src', 'worker'),
              srcDir     = path.join(fixtureDir, 'node_modules', 'neo.mjs', 'src');

        try {
            fs.mkdirSync(workerDir, {recursive: true});
            fs.mkdirSync(path.join(fixtureDir, 'apps'), {recursive: true});

            // Negative control: path.win32.join produces backslashes that enhanced-resolve misclassifies as a module lookup.
            expect(resolver.parse(path.win32.join('../../', '../..')).module).toBe(true);
            expect(resolver.parse(path.win32.join('../../', '../../apps')).module).toBe(true);
            expect(resolver.parse(path.win32.join('..', 'src', 'main', 'addon')).module).toBe(true);

            const rebaseCallback = workerContextRebasePlugin(false).newContentCallback,
                  appContext     = {context: workerDir, request: '..\\..'},
                  dataContext    = {context: workerDir, request: '..\\..\\apps'};

            rebaseCallback(appContext);
            rebaseCallback(dataContext);

            expect(appContext.request).toBe('../../../..');
            expect(dataContext.request).toBe('../../../../apps');
            expect(resolver.parse(appContext.request).module).toBe(false);
            expect(resolver.parse(dataContext.request).module).toBe(false);

            const mainCallback = mainAddonContextPlugin(false).newContentCallback,
                  mainContext  = {context: srcDir, request: '..\\..\\..\\src\\main\\addon'};

            mainCallback(mainContext);

            expect(mainContext.request).toBe('../src/main/addon');
            expect(String(mainContext.regExp)).toBe('/(?!)/');
            expect(resolver.parse(mainContext.request).module).toBe(false)
        } finally {
            fs.rmSync(fixtureDir, {recursive: true, force: true})
        }
    });

    test('both plugins rebase onto the workspace they were given, even when the package resolves outside it (#20697)', () => {
        const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-20697-')),
              workspace  = path.join(fixtureDir, 'ws'),
              workerDir  = path.join(fixtureDir, 'pkg', 'node_modules', 'neo.mjs', 'src', 'worker'),
              srcDir     = path.join(fixtureDir, 'pkg', 'node_modules', 'neo.mjs', 'src'),
              toWorker   = target => path.relative(workerDir, target).split(path.sep).join('/'),
              toSrc      = target => path.relative(srcDir, target).split(path.sep).join('/');

        try {
            fs.mkdirSync(workerDir, {recursive: true});
            fs.mkdirSync(path.join(workspace, 'apps'), {recursive: true});
            fs.mkdirSync(path.join(workspace, 'src', 'main', 'addon'), {recursive: true});

            // The workspace is not an ancestor of the package, so only the passed root can name its
            // app space; anything inferred from where the package resolves names the fixture's own.
            const rebaseCallback = workerContextRebasePlugin(false, workspace).newContentCallback,
                  appContext     = {context: workerDir, request: '../../apps'},
                  missingContext = {context: workerDir, request: '../../examples'};

            rebaseCallback(appContext);
            rebaseCallback(missingContext);

            expect(appContext.request).toBe(toWorker(path.join(workspace, 'apps')));
            expect(fs.existsSync(path.resolve(workerDir, appContext.request))).toBe(true);
            expect(missingContext.request).toBe('../../examples');
            expect(String(missingContext.regExp)).toBe('/(?!)/');

            const mainCallback   = mainAddonContextPlugin(false, workspace).newContentCallback,
                  presentContext = {context: srcDir, request: '../../../src/main/addon'},
                  absentContext  = {context: srcDir, request: '../../../src/main/addon'};

            mainCallback(presentContext);

            expect(presentContext.request).toBe(toSrc(path.join(workspace, 'src', 'main', 'addon')));
            expect(fs.existsSync(path.resolve(srcDir, presentContext.request))).toBe(true);
            expect(presentContext.regExp).toBeUndefined();

            fs.rmSync(path.join(workspace, 'src', 'main', 'addon'), {recursive: true, force: true});
            mainCallback(absentContext);

            expect(absentContext.request).toBe('../src/main/addon');
            expect(String(absentContext.regExp)).toBe('/(?!)/')
        } finally {
            fs.rmSync(fixtureDir, {recursive: true, force: true})
        }
    });

    test('mainAddonContextPlugin keeps a one-argument caller on the installed layout instead of doubling the addon segment (#20697)', () => {
        const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-20697-legacy-')),
              srcDir     = path.join(fixtureDir, 'node_modules', 'neo.mjs', 'src'),
              context    = {context: srcDir, request: '../../../src/main/addon'};

        try {
            fs.mkdirSync(path.join(fixtureDir, 'src', 'main', 'addon'), {recursive: true});

            mainAddonContextPlugin(false).newContentCallback(context);

            expect(context.request).toBe('../../../src/main/addon');
            expect(fs.existsSync(path.resolve(srcDir, context.request))).toBe(true);
            expect(context.regExp).toBeUndefined()
        } finally {
            fs.rmSync(fixtureDir, {recursive: true, force: true})
        }
    });

    test('negative control: a test-harness adapter or fixture module leaking into any compiled worker or Main bundle fails', () => {
        const adapterLeak = './node_modules/neo.mjs/test/playwright/dedicatedWorkerNeuralLink.mjs',
              fixtureLeak = './node_modules/neo.mjs/test/playwright/fixtures.mjs',
              addonLeak   = './node_modules/neo.mjs/src/main/addon/NeuralLinkBridge.mjs';

        const dataFailures = collectConsumerBuildFailures({
            mode       : 'production/data',
            moduleNames: [CONSUMER, adapterLeak],
            errors     : []
        });
        expect(dataFailures).toHaveLength(2);
        expect(dataFailures[0]).toContain('test/playwright/dedicatedWorkerNeuralLink.mjs is present, expected absent');
        expect(dataFailures[1]).toContain('test/playwright/* is present, expected absent');

        const appFailures = collectConsumerBuildFailures({
            mode       : 'development/app',
            moduleNames: [APP_VIEW, APP_MARKED, fixtureLeak],
            errors     : []
        }, APP_EXPECTATIONS);
        expect(appFailures).toHaveLength(2);
        expect(appFailures[0]).toContain('test/playwright/fixtures.mjs is present, expected absent');
        expect(appFailures[1]).toContain('test/playwright/* is present, expected absent');

        const canvasFailures = collectConsumerBuildFailures({
            mode       : 'production/canvas',
            moduleNames: [ENGINE_RENDERER, GRAPH_SCENE, ROUND_TABLE, PROBE_RENDERER, PACKAGE_RENDERER, `${adapterLeak} + 1 modules`],
            errors     : []
        }, CANVAS_EXPECTATIONS);
        expect(canvasFailures).toHaveLength(2);
        expect(canvasFailures[0]).toContain('test/playwright/dedicatedWorkerNeuralLink.mjs is present, expected absent');

        const mainFailures = collectConsumerBuildFailures({
            mode       : 'production/main-absent',
            moduleNames: [addonLeak],
            errors     : []
        }, TEST_HARNESS_ABSENCE_EXPECTATIONS);
        expect(mainFailures).toHaveLength(1);
        expect(mainFailures[0]).toContain('src/main/addon/*NeuralLink*.mjs is present, expected absent')
    });

    test('flag-off App worker dispatch surface matches the pre-change remote methods and loads no AI client', () => {
        const liveSurface = probeAppWorkerDispatchSurface();

        expect(liveSurface).toEqual({
            defaultAllowAiClientInTests: false,
            defaultUseAiClient         : false,
            remote                     : {main: [...EXPECTED_APP_WORKER_REMOTE.main]},
            flagOffDevelopmentBoot     : null,
            flagOffProductionBoot      : null
        });
        expect(collectAppWorkerDispatchSurfaceFailures(liveSurface)).toEqual([])
    });

    test('negative control: any extra App worker remote route or flag-off AI boot fails the dispatch surface guard', () => {
        const baseSurface = {
            defaultAllowAiClientInTests: false,
            defaultUseAiClient         : false,
            remote                     : {main: [...EXPECTED_APP_WORKER_REMOTE.main]},
            flagOffDevelopmentBoot     : null,
            flagOffProductionBoot      : null
        };

        const extraMethodFailures = collectAppWorkerDispatchSurfaceFailures({
            ...baseSurface,
            remote: {main: [...EXPECTED_APP_WORKER_REMOTE.main, 'handleTestRequest']}
        });
        expect(extraMethodFailures).toEqual([
            '[app-worker-dispatch] App.config.remote.main exposes unexpected method(s): handleTestRequest'
        ]);

        const extraTargetFailures = collectAppWorkerDispatchSurfaceFailures({
            ...baseSurface,
            remote: {...baseSurface.remote, test: ['handleTestRequest']}
        });
        expect(extraTargetFailures).toEqual([
            "[app-worker-dispatch] unexpected App.config.remote target 'test'"
        ]);

        const missingMethodFailures = collectAppWorkerDispatchSurfaceFailures({
            ...baseSurface,
            remote: {main: EXPECTED_APP_WORKER_REMOTE.main.filter(name => name !== 'setGlobalConfig')}
        });
        expect(missingMethodFailures).toEqual([
            '[app-worker-dispatch] App.config.remote.main is missing expected method(s): setGlobalConfig'
        ]);

        const flagLeakFailures = collectAppWorkerDispatchSurfaceFailures({
            ...baseSurface,
            defaultAllowAiClientInTests: true,
            flagOffDevelopmentBoot     : 'registry',
            flagOffProductionBoot      : 'transport'
        });
        expect(flagLeakFailures).toEqual([
            '[app-worker-dispatch] DefaultConfig.allowAiClientInTests is true, expected false',
            '[app-worker-dispatch] flag-off development resolveAiClientBoot returned "registry", expected null',
            '[app-worker-dispatch] flag-off dist/production resolveAiClientBoot returned "transport", expected null'
        ])
    })
});
