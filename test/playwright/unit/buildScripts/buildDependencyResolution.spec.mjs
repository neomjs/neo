import {spawnSync}       from 'node:child_process';
import fs                from 'fs-extra';
import os                from 'node:os';
import path              from 'node:path';
import {pathToFileURL}   from 'node:url';
import {test, expect}    from '@playwright/test';
import {BROWSER_BUNDLES} from '../../../../buildScripts/util/browserBundles.mjs';

const engineRoot = path.resolve(import.meta.dirname, '../../../..');

test.describe('build programs resolve dependencies from their own module', () => {
    let root, workspace, installedEngine;

    test.beforeEach(() => {
        root            = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'neo dependencies ')));
        workspace       = path.join(root, 'consumer app');
        installedEngine = path.join(workspace, 'node_modules/neo.mjs');
        // Based on createPackageJson.init('WorkspaceProbe', ...), trimmed as build dependencies retire.
        // https://github.com/neomjs/create-app/blob/d8ae9ffa41acd7efe0727e11789ca769d2c4f33a/tasks/createPackageJson.mjs
        fs.copySync(path.join(import.meta.dirname, 'fixtures/neoAppPackage.json'), path.join(workspace, 'package.json'));
        fs.outputJsonSync(path.join(installedEngine, 'package.json'), {name: 'neo.mjs', type: 'module'});

        // The bundles' own packages come from BROWSER_BUNDLES: a producer resolves its entry point
        // from the consumer's cwd, so the package has to be reachable there or the build cannot run.
        for (const name of ['acorn', 'chalk', 'commander', 'envinfo', 'fs-extra', 'inquirer', 'esbuild', ...BROWSER_BUNDLES]) {
            fs.ensureDirSync(path.join(root, 'node_modules'));
            fs.symlinkSync(path.join(engineRoot, 'node_modules', name), path.join(root, 'node_modules', name), 'junction')
        }

        for (const file of ['webpack/buildThreads.mjs', 'util/assertInteractivePrompt.mjs', 'util/buildId.mjs', 'util/isEntryModule.mjs', 'util/runSteps.mjs', 'util/sanitizer.mjs',
                ...BROWSER_BUNDLES.map(name => `build/${name}.mjs`)]) {
            fs.copySync(path.join(engineRoot, 'buildScripts', file), path.join(installedEngine, 'buildScripts', file))
        }
    });

    test.afterEach(() => fs.removeSync(root));

    /**
     * @summary Installs an observable bin with no .bin shim, to measure executable and argv selection.
     * @param {String} nodeModules Package installation directory.
     */
    function installWebpack(nodeModules) {
        const packageRoot = path.join(nodeModules, 'webpack');

        fs.outputJsonSync(path.join(packageRoot, 'package.json'), {
            name: 'webpack', bin: {webpack: './cli/entry.cjs'}
        });
        fs.outputFileSync(path.join(packageRoot, 'cli/entry.cjs'),
            "require('node:fs').appendFileSync(process.env.NEO_TEST_ARGV_LOG, JSON.stringify(process.argv.slice(2)) + '\\n');\n" +
            'process.exit(Number(process.env.NEO_TEST_BUILD_EXIT || 0));\n');
    }

    /**
     * @summary Runs the actual CLI from the consumer directory without shell argument processing.
     * @param {String[]} args CLI selection.
     * @param {Object} env Optional child overrides.
     * @returns {Object} Child result and observed webpack calls.
     */
    function runThreads(args, env={}) {
        const script = fs.readJsonSync(path.join(workspace, 'package.json')).scripts['build-threads'],
              log    = path.join(root, 'calls.jsonl'),
              result = spawnSync(process.execPath,
                  [path.resolve(workspace, script.slice('node '.length)), '-n', ...args], {
                      cwd: workspace, encoding: 'utf8',
                      env: {...process.env, NEO_TEST_ARGV_LOG: log, ...env}
                  });

        return {...result, calls: fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : []}
    }

    for (const layout of ['hoisted', 'workspace']) {
        test(`thread selections and env arguments survive a ${layout} install with spaces`, () => {
            installWebpack(path.join(layout === 'hoisted' ? root : workspace, 'node_modules'));

            const result   = runThreads(['-e', 'all', '-t', 'all']),
                  expected = [];

            for (const mode of ['development', 'production']) {
                for (const [suffix, extra] of [
                    ['main', []], ['appworker', ['--env', 'insideNeo=false']],
                    ...['canvas', 'data', 'service', 'task', 'vdom'].map(worker =>
                        ['worker', ['--env', 'insideNeo=false', `worker=${worker}`]])
                ]) {
                    expected.push(['--config', path.join(installedEngine, `buildScripts/webpack/${mode}/webpack.config.${suffix}.mjs`), ...extra])
                }
            }

            // The threads run together, so their calls arrive in any order
            expect(result.status, result.stderr).toBe(0);
            expect(result.calls).toHaveLength(expected.length);
            expect(result.calls).toEqual(expect.arrayContaining(expected))
        })
    }

    test('the workspace compiler wins over the engine postinstall compiler', () => {
        installWebpack(path.join(workspace, 'node_modules'));
        installWebpack(path.join(installedEngine, 'node_modules'));
        fs.writeFileSync(path.join(installedEngine, 'node_modules/webpack/cli/entry.cjs'), 'process.exit(91);\n');

        const result = runThreads(['-e', 'dev', '-t', 'app']);

        expect(result.status, result.stderr).toBe(0);
        expect(result.calls).toHaveLength(1);
        expect(result.calls[0]).toEqual([
            '--config', path.join(installedEngine, 'buildScripts/webpack/development/webpack.config.appworker.mjs'),
            '--env', 'insideNeo=false'
        ])
    });

    test('an engine checkout keeps its own config paths and framework mode', () => {
        installWebpack(path.join(workspace, 'node_modules'));
        fs.writeJsonSync(path.join(workspace, 'package.json'), {
            name   : 'neo.mjs', version: '1.0.0',
            scripts: {'build-threads': 'node ./buildScripts/webpack/buildThreads.mjs'}
        });
        fs.copySync(path.join(installedEngine, 'buildScripts'), path.join(workspace, 'buildScripts'));

        const result = runThreads(['-f', '-e', 'dev', '-t', 'app']);

        expect(result.status, result.stderr).toBe(0);
        expect(result.calls[0]).toEqual([
            '--config', path.join(workspace, 'buildScripts/webpack/development/webpack.config.appworker.mjs'),
            '--env', 'insideNeo=true'
        ])
    });

    test('a failed selected build exits nonzero without starting the next thread', () => {
        installWebpack(path.join(root, 'node_modules'));

        const result = runThreads(['-f', '-e', 'dev', '-t', 'app'], {NEO_TEST_BUILD_EXIT: '7'});

        expect(result.status).toBe(7);
        expect(result.calls).toHaveLength(1);
        expect(result.calls[0].slice(-2)).toEqual(['--env', 'insideNeo=true'])
    });

    // The launcher tests above stop at a fake webpack bin. Exercise both real configs too: they
    // used to turn the same paths back into space-delimited commands after emitting main.js.
    for (const mode of ['development', 'production']) {
        test(`Main finishes its ${mode} assets in a spaced consumer before reporting success`, () => {
            const fonts  = path.join(root, 'node_modules/@fortawesome/fontawesome-free'),
                  config = path.join(installedEngine, 'src/DefaultConfig.mjs'),
                  source = '/* external config */\nexport default { enabled: true };\n';

            for (const name of ['webpack', 'terser']) {
                fs.symlinkSync(path.join(engineRoot, 'node_modules', name), path.join(root, 'node_modules', name), 'junction')
            }
            for (const file of ['webpack', 'util/declaredPackageRoots.mjs']) {
                fs.copySync(path.join(engineRoot, 'buildScripts', file), path.join(installedEngine, 'buildScripts', file))
            }
            fs.ensureDirSync(path.join(workspace, 'resources'));
            fs.outputFileSync(path.join(installedEngine, 'src/Main.mjs'), "export {default} from './DefaultConfig.mjs';");
            fs.outputFileSync(config, source);
            fs.outputJsonSync(path.join(fonts, 'package.json'), {name: '@fortawesome/fontawesome-free'});
            for (const file of ['css/all.min.css', 'LICENSE.txt', 'webfonts/test.woff2', 'css/unused.css']) {
                fs.outputFileSync(path.join(fonts, file), file)
            }

            const compile = () => spawnSync(process.execPath, ['--input-type=module', '-e', `
                import fs from 'node:fs';
                import path from 'node:path';
                import webpack from 'webpack';
                import config from './node_modules/neo.mjs/buildScripts/webpack/${mode}/webpack.config.main.mjs';

                config.output.path = path.resolve('custom output/[fullhash]');
                webpack(config, (error, stats) => {
                    if (error) throw error;
                    if (stats.hasErrors()) throw new Error(stats.toString('errors-only'));
                    const dir = path.join('custom output', stats.hash);
                    for (const file of ['main.js', 'DefaultConfig.mjs', 'resources/fontawesome-free/webfonts/test.woff2']) {
                        fs.accessSync(path.join(dir, file))
                    }
                    console.log(dir)
                })
            `], {cwd: workspace, encoding: 'utf8'});

            const result = compile();
            expect(result.status, result.stderr).toBe(0);

            const dir    = path.join(workspace, result.stdout.trim()),
                  output = path.join(dir, 'resources/fontawesome-free'),
                  text   = fs.readFileSync(path.join(dir, 'DefaultConfig.mjs'), 'utf8');

            expect(fs.readFileSync(path.join(output, 'webfonts/test.woff2'), 'utf8')).toBe('webfonts/test.woff2');
            expect(text).toBe(mode === 'production' ? 'export default{enabled:!0};' : source);
            expect(fs.readFileSync(path.join(output, 'css/all.min.css'), 'utf8')).toBe('css/all.min.css');
            expect(fs.readFileSync(path.join(output, 'LICENSE.txt'), 'utf8')).toBe('LICENSE.txt');
            expect(fs.existsSync(path.join(output, 'css/unused.css'))).toBe(false);

            // A previous successful output must never hide a missing input or a minifier failure.
            if (mode === 'production') {
                fs.writeFileSync(config, 'export default {')
            } else {
                fs.unlinkSync(path.join(fonts, 'LICENSE.txt'))
            }
            const failed = compile();
            expect(failed.status).toBe(1);
            expect(failed.stderr).toContain(mode === 'production' ? 'SyntaxError' : 'LICENSE.txt')
        })
    }

    test('every browser bundle is generated from an unrelated cwd and executes without node_modules', async () => {
        for (const name of BROWSER_BUNDLES) {
            const result = spawnSync(process.execPath, [path.join(installedEngine, `buildScripts/build/${name}.mjs`)], {
                cwd: workspace, encoding: 'utf8'
            });

            expect(result.status, result.stderr).toBe(0)
        }

        const output = path.join(root, 'standalone');
        fs.copySync(path.join(installedEngine, 'dist'), output);
        fs.removeSync(path.join(root, 'node_modules'));

        const marked = await import(pathToFileURL(path.join(output, 'marked.mjs')).href),
              parse5 = await import(pathToFileURL(path.join(output, 'parse5.mjs')).href);

        expect(marked.marked.parse('**portable**')).toBe('<p><strong>portable</strong></p>\n');
        expect(parse5.parseFragment('<b>portable</b>').childNodes[0].tagName).toBe('b');
        expect(fs.readFileSync(path.join(output, 'marked.mjs'), 'utf8')).toContain('Permission is hereby granted')
    })
});

test.describe('the shipped browser bundles stay reachable from the entry points CI runs', () => {
    // These two arms exist because `package.json` and a workflow YAML cannot import
    // `buildScripts/util/browserBundles.mjs`, and both are load-bearing in a way that fails LATE.
    // `bundle-browser-deps` is what four workflows run before packing or serving, so a bundle
    // missing from it is absent in CI only — the pack gate reds on a file the build never made, and
    // the portal serves diagrams that cannot render, on a tier whose mermaid arm is excluded.
    const packageJson = fs.readJsonSync(new URL('../../../../package.json', import.meta.url));

    test('each one has a bundle-<name> script, and the aggregate delegates to every one of them', () => {
        const aggregate = packageJson.scripts['bundle-browser-deps'];

        expect(BROWSER_BUNDLES.filter(name => !packageJson.scripts[`bundle-${name}`])).toEqual([]);
        expect(BROWSER_BUNDLES.filter(name => !aggregate.includes(`bundle-${name}`))).toEqual([])
    });

    test('the scope classifier names every delegated child, or an edit to one stops admitting the tier', () => {
        // The classifier keys on script NAMES: `bundle-browser-deps` can keep its own text while
        // what it delegates to changes, which is the case its comment calls out and this closes.
        const workflow = fs.readFileSync(new URL('../../../../.github/workflows/classify-test-scope.yml', import.meta.url), 'utf8'),
              keys     = workflow.match(/e2eScriptKeys\s*=\s*\[([^\]]*)\]/)?.[1] ?? '';

        expect(keys, 'e2eScriptKeys must be findable — the arm is void if the shape moved').toBeTruthy();
        expect(BROWSER_BUNDLES.filter(name => !keys.includes(`'bundle-${name}'`))).toEqual([])
    });

    test('the directory bundles outside the registry are still built by the aggregate and admit the tier', () => {
        // `src/util/HighlightJs.mjs` imports its bundle from `dist/highlight/` and `main.addon.MonacoEditor`
        // loads `dist/monaco/` at runtime, so a runner that skips either renders no guide with a code
        // fence, or no editor — while every other arm stays green.
        const workflow = fs.readFileSync(new URL('../../../../.github/workflows/classify-test-scope.yml', import.meta.url), 'utf8'),
              keys     = workflow.match(/e2eScriptKeys\s*=\s*\[([^\]]*)\]/)?.[1] ?? '';

        for (const script of ['build-highlightjs', 'bundle-monaco']) {
            expect(packageJson.scripts['bundle-browser-deps']).toContain(`npm run ${script}`);
            expect(keys).toContain(`'${script}'`)
        }
    })
});
