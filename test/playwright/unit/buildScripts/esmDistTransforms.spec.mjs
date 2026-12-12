import fs             from 'fs';
import path           from 'path';
import {test, expect} from '@playwright/test';
import {parse}        from 'parse5';

/**
 * `dist/esm` is a copy-and-minify transform with no module resolver, so every path assumption it
 * makes is load-bearing at runtime rather than at build time. That is why all three defects behind
 * this file shipped: each produced a *successful* build whose output could not boot.
 *
 * Each arm below is written to fail against the code as it shipped, not merely to describe the fix:
 *
 * - the quote class was `["`]`, so the single-quote arm reds on the pattern as it shipped;
 * - `basePath` was prefixed unconditionally, so the fixed-base-path arms red on the old rewrite;
 * - the source-root list and the unresolvable-import guard had no implementation at all.
 *
 * The relative-`basePath` arm is the opposite kind: it passes both before and after by design. It is
 * the non-regression control for the fix, and it is the only arm here that is allowed to be green
 * against the old code.
 *
 * @see https://github.com/neomjs/neo/issues/17921
 */
test.describe('pathname dist mounts', () => {
    let transforms;
    test.beforeAll(async () => {transforms = await import('../../../../buildScripts/util/esmDistTransforms.mjs')});

    for (const tier of ['esm', 'development', 'production']) {
        test(`${tier} keeps HTML and config on the same emitted mount`, () => {
            const mount = `dist/${tier}/apps/camelCase`, config = {routerMode: 'pathname', routerBasePath: '/source'},
                  html  = '<!doctype html><html><head><base target="_self" href="/source/"><title>app</title></head><body></body></html>';
            expect(transforms.rewritePathnameConfig(config, mount)).toBe(config);
            expect(config.routerBasePath).toBe('/' + mount);
            const result = transforms.rewritePathnameHtml(html, config, mount);
            expect(result).toContain(`target="_self" href="/${mount}/"`);
            expect(transforms.rewritePathnameHtml(result, config, mount)).toBe(result)
        })
    }

    test('ESM rewrite uses the emitted app folder, which need not own the entry module', () => {
        const config = transforms.rewriteNeoConfig({routerMode: 'pathname', routerBasePath: '/source',
            basePath: '../../', appPath: 'apps/shared/app.mjs'}, {insideNeo: true, appSubPath: 'apps/entry'});
        expect(config.routerBasePath).toBe('/dist/esm/apps/entry')
    });

    test('pathname configs without a non-empty routerBasePath stay omitted or empty for spaRoot mounts while HTML base still rewrites (#22229)', () => {
        for (const tier of ['esm', 'development', 'production']) {
            const mount   = `dist/${tier}/apps/portal`,
                  omitted = {routerMode: 'pathname'},
                  rootPin = {routerMode: 'pathname', routerBasePath: ''},
                  html    = '<!doctype html><html><head><base href="/apps/portal/"><title>portal</title></head><body></body></html>';

            transforms.rewritePathnameConfig(omitted, mount);
            transforms.rewritePathnameConfig(rootPin, mount);

            expect(Object.hasOwn(omitted, 'routerBasePath')).toBe(false);
            expect(rootPin.routerBasePath).toBe('');
            expect(transforms.rewritePathnameHtml(html, omitted, mount)).toContain(`href="/${mount}/"`)
        }

        const esmOmitted = transforms.rewriteNeoConfig(
            {routerMode: 'pathname', basePath: '../../', appPath: 'apps/portal/app.mjs'},
            {insideNeo: true}
        );
        expect(Object.hasOwn(esmOmitted, 'routerBasePath')).toBe(false)
    });

    test('retains the generated Docs example mode when the emitted path is normalized', () => {
        const workspace = {basePath: '../', appPath: '../../docs/app.mjs'},
              local     = {...workspace, docsUseLiveExamples: false},
              engine    = {basePath: '../', appPath: 'docs/app.mjs'};

        transforms.rewriteNeoConfig(workspace, {insideNeo: false});
        transforms.rewriteNeoConfig(local, {insideNeo: false});
        transforms.rewriteNeoConfig(engine, {insideNeo: true});

        expect(workspace.appPath).toBe('docs/app.mjs');
        expect(workspace.docsUseLiveExamples).toBe(true);
        expect(local.docsUseLiveExamples).toBe(false);
        expect(engine.docsUseLiveExamples).toBeUndefined()
    });

    test('hash HTML and routing config remain byte-identical', () => {
        const html   = '<HTML>\n<HEAD><base href=\'/old/\'></HEAD><BODY>hash</BODY></HTML>',
              config = {routerMode: 'hash', routerBasePath: '/old', custom: true}, original = JSON.stringify(config);
        expect(transforms.rewritePathnameHtml(html, config, 'dist/production/apps/hash')).toBe(html);
        transforms.rewritePathnameConfig(config, 'dist/production/apps/hash');
        expect(JSON.stringify(config)).toBe(original)
    });

    test('insertion and attribute edits ignore base-like text in comments and scripts', () => {
        const config = {routerMode: 'pathname'}, mount = 'dist/esm/apps/route',
              fake   = '<!-- <base href="/fake/"> --><script>const text = \'<base href="/fake/">\';</script>';
        for (const base of ['', '<base target="_blank">', '<BASE HREF=\'/old/\'>', '<base href=/old/>']) {
            const html   = `<!doctype html><html><head>${fake}${base}</head><body></body></html>`,
                  result = transforms.rewritePathnameHtml(html, config, mount), document = parse(result),
                  head   = document.childNodes.find(node => node.tagName === 'html').childNodes.find(node => node.tagName === 'head'),
                  bases  = head.childNodes.filter(node => node.tagName === 'base');
            expect(result).toContain(fake);
            expect(bases).toHaveLength(1);
            expect(bases[0].attrs.find(attr => attr.name === 'href').value).toBe('/dist/esm/apps/route/');
            if (base.includes('target')) expect(bases[0].attrs.find(attr => attr.name === 'target').value).toBe('_blank')
        }
    });
});

test.describe('esmDistTransforms — a dist/esm build that finishes must also be able to boot', () => {
    let transforms;

    /**
     * `findUnresolvableImports` consumes `relativeSpecifiers` records, and whether an entry is
     * computed is a property the PARSER established, never one re-read from the text. These two
     * state it per fixture for the same reason: a spec that derived the flag from the string would
     * be asserting the defect it exists to pin.
     */
    const
        literal  = specifier => ({specifier, computed: false}),
        computed = specifier => ({specifier, computed: true});

    test.beforeAll(async () => {
        transforms = await import('../../../../buildScripts/util/esmDistTransforms.mjs')
    });

    test.describe('rewriteEsmImports — the planned workspace rewrite must see house-style code', () => {
        /** @summary Exercises the production AST rewrite with the nonempty file plan the build supplies. */
        const rewrite = (source, depth = 3) => {
            const workspaceRoot = path.resolve('/rewrite-workspace'),
                  engineRoot    = path.join(workspaceRoot, 'node_modules/neo.mjs'),
                  outputRoot    = path.join(workspaceRoot, 'dist/esm'),
                  relativePath  = path.join(...Array.from({length: depth}, (_, index) => 'level' + index), 'Module.mjs'),
                  sourcePath    = path.join(workspaceRoot, relativePath), outputPath = path.join(outputRoot, relativePath),
                  files         = new Map([[sourcePath, {outputPath, type: 'module'}]]);
            for (const file of ['src/core/Base.mjs', 'src/Neo.mjs', 'src/util/Function.mjs', 'src/A.mjs']) {
                files.set(path.join(engineRoot, file), {outputPath: path.join(outputRoot, file), type: 'module'})
            }
            return transforms.rewriteEsmImports(source, {sourcePath, outputPath, workspaceRoot, engineRoot, packageRoots: [], files})
        };
        /**
         * The engine's convention, and every generated workspace's, is the single quote. The shipped
         * pattern matched double quotes and backticks only, so the rewrite that exists for exactly
         * this case never fired — and Terser then normalized the untouched specifiers to double
         * quotes, which made the output look rewritten.
         */
        ['\'', '"', '`'].forEach(quote => {
            test(`static import, quoted with ${quote}`, () => {
                const source = `import Base from ${quote}../../../node_modules/neo.mjs/src/core/Base.mjs${quote};`;

                if (quote === '`') {
                    expect(() => rewrite(source), 'static imports cannot use template literals').toThrow()
                } else {
                    expect(transforms.relativeSpecifiers(rewrite(source)))
                        .toEqual([literal('../../../src/core/Base.mjs')])
                }
            });

            test(`dynamic import, quoted with ${quote}`, () => {
                const source = `const m = await import(${quote}../../node_modules/neo.mjs/src/Neo.mjs${quote});`;

                expect(transforms.relativeSpecifiers(rewrite(source, 2)))
                    .toEqual([literal('../../src/Neo.mjs')])
            })
        });

        /**
         * The depth must survive the rewrite. `node_modules/neo.mjs/src` becomes `dist/esm/src` while
         * `apps` becomes `dist/esm/apps`, so both sides move by the same amount and the number of
         * `../` segments is unchanged. A rewrite that "worked" but shifted depth would resolve to
         * nothing, which is the failure this whole file is about.
         */
        test('the relative depth is preserved exactly', () => {
            const rewritten = rewrite(
                "import x from '../../../../node_modules/neo.mjs/src/util/Function.mjs';", 4);

            expect(transforms.relativeSpecifiers(rewritten)).toEqual([literal('../../../../src/util/Function.mjs')])
        });

        /**
         * A re-export is a request the browser makes, so it needs the same rewrite. The pattern
         * matched `import` only, which left `export … from` addressing the workspace's own engine
         * from inside `dist/esm` — a path that resolves, so nothing failed; it simply booted a second
         * engine graph. Reds against the shipped pattern.
         */
        [
            ["export {default} from '../../node_modules/neo.mjs/src/core/Base.mjs';",
             "export {default} from '../../src/core/Base.mjs';"],
            ['export*from"../node_modules/neo.mjs/src/Neo.mjs";',
             'export*from"../src/Neo.mjs";'],
            ["export * as Neo from '../node_modules/neo.mjs/src/Neo.mjs';",
             "export * as Neo from '../src/Neo.mjs';"]
        ].forEach(([source, expected], index) => {
            test(`a re-export of the engine is rewritten too (form ${index})`, () => {
                expect(transforms.relativeSpecifiers(rewrite(source, index === 0 ? 2 : 1)))
                    .toEqual(transforms.relativeSpecifiers(expected))
            })
        });

        /** The rewrite must stay a specifier rewrite: an ordinary export naming the string is not one. */
        test('an exported string that merely contains node_modules is untouched', () => {
            const source = "export const dir = 'x/node_modules/neo.mjs/y';";

            expect(rewrite(source)).toBe(source)
        });

        test('source-like imports inside prose strings are untouched', () => {
            const source = `const example = "import Base from '../../node_modules/neo.mjs/src/core/Base.mjs';";`;
            expect(rewrite(source)).toBe(source)
        });

        /** A third-party package is not flattened; it moves two levels deeper with the output tree. */
        test('a non-neo package keeps node_modules and gains the output-tree offset', () => {
            expect(transforms.relativeSpecifiers(rewrite("import x from '../../node_modules/some-lib/index.mjs';", 2)))
                .toEqual([literal('../../../../node_modules/some-lib/index.mjs')])
        });

        /** Nothing without `node_modules` is touched; the rewrite must not be a general path mangler. */
        test('a plain relative import is left alone', () => {
            const source = "import x from '../view/Viewport.mjs';";

            expect(rewrite(source)).toBe(source)
        });

        /** Each call owns its AST edits; earlier input must not affect a later rewrite. */
        test('repeated calls are independent', () => {
            const source = "import a from '../node_modules/neo.mjs/src/A.mjs';";

            expect(rewrite(source, 1)).toBe(rewrite(source, 1))
        })
    });

    test.describe('rewriteEsmImports — package addons share the emitted Engine (#20821)', () => {
        const workspaceRoot = path.resolve('/main-addon-workspace'),
              engineRoot    = path.join(workspaceRoot, 'node_modules/neo.mjs'),
              relativeRoot  = 'node_modules/@fixture/native-tools/src/main/addon',
              sourceRoot    = path.join(workspaceRoot, relativeRoot),
              outputRoot    = path.join(workspaceRoot, 'dist/esm'),
              sourcePath    = path.join(sourceRoot, 'Probe.mjs'),
              outputPath    = path.join(outputRoot, relativeRoot, 'Probe.mjs'),
              packageRoots  = [{packageName: '@fixture/native-tools', sourceRoot, relativeRoot}],
              options       = {sourcePath, outputPath, workspaceRoot, engineRoot, packageRoots},
              resolveOutput = specifier => path.resolve(path.dirname(outputPath), specifier);

        test('a scoped addon resolves Neo, Base and DeltaUpdates in the one flattened Engine tree', () => {
            const source = [
                "import Neo from '../../../../../neo.mjs/src/Neo.mjs';",
                "import Base from '../../../../../neo.mjs/src/main/addon/Base.mjs';",
                "import DeltaUpdates from '../../../../../neo.mjs/src/main/DeltaUpdates.mjs';"
            ].join('\n');
            const emitted    = transforms.rewriteEsmImports(source, options),
                  specifiers = transforms.relativeSpecifiers(emitted),
                  targets    = specifiers.map(entry => resolveOutput(entry.specifier));

            expect(targets).toEqual([
                path.join(outputRoot, 'src/Neo.mjs'),
                path.join(outputRoot, 'src/main/addon/Base.mjs'),
                path.join(outputRoot, 'src/main/DeltaUpdates.mjs')
            ]);
            expect(specifiers.every(entry => !entry.computed)).toBe(true);
            expect(transforms.findUnresolvableImports(
                [{outputPath, specifiers}], candidate => targets.includes(candidate),
                (file, specifier) => path.resolve(path.dirname(file), specifier), workspaceRoot
            )).toEqual([])
        });

        test('re-exports and computed Engine imports follow the copied Engine without altering expressions', () => {
            const source = [
                "export {default as Base} from '../../../../../neo.mjs/src/main/addon/Base.mjs';",
                "export * from '../../../../../neo.mjs/src/Neo.mjs';",
                'export const load = name => import(`../../../../../neo.mjs/src/main/${name}.mjs`);'
            ].join('\n');
            const emitted = transforms.rewriteEsmImports(source, options),
                  entries = transforms.relativeSpecifiers(emitted);

            expect(entries).toHaveLength(3);
            expect(resolveOutput(entries[0].specifier)).toBe(path.join(outputRoot, 'src/main/addon/Base.mjs'));
            expect(resolveOutput(entries[1].specifier)).toBe(path.join(outputRoot, 'src/Neo.mjs'));
            expect(entries[2].computed).toBe(true);
            expect(entries[2].specifier.endsWith('/${name}.mjs')).toBe(true);
            expect(resolveOutput(transforms.computedSpecifierRoot(entries[2].specifier)))
                .toBe(path.join(outputRoot, 'src/main'))
        });

        test('local and peer declared imports stay emitted while an undeclared dependency stays at its host path', () => {
            const peerRelative = 'node_modules/@fixture/peer/src/native',
                  peer         = {packageName: '@fixture/peer', sourceRoot: path.join(workspaceRoot, peerRelative), relativeRoot: peerRelative},
                  source       = [
                      "import Local from './support/Local.mjs';",
                      "export {default as Peer} from '../../../../peer/src/native/Peer.mjs';",
                      "import External from '../../../../plain/External.mjs';"
                  ].join('\n'),
                  emitted = transforms.rewriteEsmImports(source, {...options, packageRoots: [...packageRoots, peer]});

            expect(transforms.relativeSpecifiers(emitted).map(entry => resolveOutput(entry.specifier))).toEqual([
                path.join(outputRoot, relativeRoot, 'support/Local.mjs'),
                path.join(outputRoot, peerRelative, 'Peer.mjs'),
                path.join(workspaceRoot, 'node_modules/@fixture/plain/External.mjs')
            ])
        });

        test('source-like strings and comments are untouched, and quoted interpolation markers remain literal', () => {
            const sample     = "export {default} from '../../../../../neo.mjs/src/core/Base.mjs';",
                  text       = `export const example = ${JSON.stringify(sample)};`,
                  comment    = '// import Fake from "../../../../../neo.mjs/src/Neo.mjs";',
                  expression = 'export const arbitrary = (base, name) => import(base + name);',
                  source     = [text, comment, expression,
                      "export const literal = () => import('../../../../../neo.mjs/src/main/${name}.mjs');"
                  ].join('\n'),
                  emitted = transforms.rewriteEsmImports(source, options),
                  entries = transforms.relativeSpecifiers(emitted);

            expect(emitted).toContain(text);
            expect(emitted).toContain(comment);
            expect(emitted).toContain(expression);
            expect(entries).toHaveLength(1);
            expect(entries[0].computed).toBe(false);
            expect(resolveOutput(entries[0].specifier)).toBe(path.join(outputRoot, 'src/main/${name}.mjs'))
        });

        test('both Main package contexts target emitted node_modules while Engine and WS contexts keep their roots', () => {
            const mainOutput = path.join(outputRoot, 'src/Main.mjs'),
                  source     = [
                      'const installed = name => import(`../../${name}.mjs`);',
                      'const sourceTree = name => import(`../node_modules/${name}.mjs`);',
                      'const workspace = name => import(`../../../src/main/addon/${name}.mjs`);',
                      'const engine = name => import(`./main/addon/${name}.mjs`);'
                  ].join('\n'),
                  emitted = transforms.rewriteEsmImports(source, {
                      ...options, sourcePath: path.join(engineRoot, 'src/Main.mjs'), outputPath: mainOutput
                  }),
                  entries = transforms.relativeSpecifiers(emitted);

            expect(entries).toEqual([
                computed('../node_modules/${name}.mjs'),
                computed('../node_modules/${name}.mjs'),
                computed('../../../src/main/addon/${name}.mjs'),
                computed('./main/addon/${name}.mjs')
            ]);
            for (const entry of entries.slice(0, 2)) {
                expect(path.resolve(path.dirname(mainOutput), entry.specifier.replace('${name}', '@fixture/native-tools/src/main/addon/Probe')))
                    .toBe(outputPath)
            }
        });

        test("the real Canvas worker's package context targets emitted node_modules while its other contexts keep their roots", () => {
            const canvasOutput = path.join(outputRoot, 'src/worker/Canvas.mjs'),
                  source       = fs.readFileSync(path.resolve(import.meta.dirname, '../../../../src/worker/Canvas.mjs'), 'utf8'),
                  emitted      = transforms.rewriteEsmImports(source, {
                      ...options, sourcePath: path.join(engineRoot, 'src/worker/Canvas.mjs'), outputPath: canvasOutput
                  });

            expect(transforms.relativeSpecifiers(emitted).filter(entry => entry.computed)).toEqual([
                computed('../canvas/${path.slice(11)}.mjs'),
                computed('../../node_modules/${path.slice(13)}.mjs'),
                computed('../../${path}.mjs'),
                computed('../../${path}/canvas.mjs')
            ]);
            expect(path.resolve(path.dirname(canvasOutput), '../../node_modules')).toBe(path.join(outputRoot, 'node_modules'))
        });

        test('ordinary workspace modules retain the established Engine and external-package rewrite', () => {
            const source = [
                "import Base from '../../node_modules/neo.mjs/src/core/Base.mjs';",
                "export {default as Other} from '../../node_modules/other/index.mjs';",
                "import Local from './Local.mjs';"
            ].join('\n');

            const sourcePath = path.join(workspaceRoot, 'apps/probe/Viewport.mjs'),
                  outputPath = path.join(outputRoot, 'apps/probe/Viewport.mjs'),
                  emitted    = transforms.rewriteEsmImports(source, {
                ...options,
                sourcePath, outputPath, files: new Map([[sourcePath, {outputPath, type: 'module'}]])
            });
            expect(transforms.relativeSpecifiers(emitted)).toEqual([
                literal('../../src/core/Base.mjs'),
                literal('../../../../node_modules/other/index.mjs'),
                literal('./Local.mjs')
            ])
        })
    });

    test.describe('rewriteNeoConfig — only a position-relative basePath may be compensated', () => {
        /**
         * The control arm: the relative shape must stay byte-identical. `../../` compensates for the
         * config sitting two directories deeper in the output tree.
         */
        test('a relative basePath still gains the output-tree offset', () => {
            const config = transforms.rewriteNeoConfig(
                {appPath: 'apps/x/app.mjs', basePath: '../../'}, {insideNeo: true});

            expect(config.basePath).toBe('../../../../');
            expect(config.environment).toBe('dist/esm');
            expect(config.mainPath).toBe('./Main.mjs')
        });

        /**
         * The shipped defect: an absolute mount is not position-relative, so prefixing it emitted
         * `../..//mount/` — a value no environment resolves.
         */
        ['/mount/', '//cdn.example.com/neo/', 'https://cdn.example.com/neo/'].forEach(basePath => {
            test(`a fixed basePath passes through unchanged: ${basePath}`, () => {
                const config = transforms.rewriteNeoConfig(
                    {appPath: 'apps/x/app.mjs', basePath}, {insideNeo: true});

                expect(config.basePath).toBe(basePath)
            })
        });

        /**
         * `workerBasePath` composes from the ORIGINAL basePath, never the compensated one. The
         * asymmetry is pre-existing and deliberate, and a fix to `basePath` must not quietly change
         * it — so it is pinned on both shapes.
         */
        test('workerBasePath composes from the original basePath in both shapes', () => {
            expect(transforms.rewriteNeoConfig(
                {appPath: 'apps/x/app.mjs', basePath: '../../'}, {insideNeo: true}).workerBasePath)
                .toBe('../../src/worker/');

            expect(transforms.rewriteNeoConfig(
                {appPath: 'apps/x/app.mjs', basePath: '/mount/'}, {insideNeo: true}).workerBasePath)
                .toBe('/mount/src/worker/')
        });

        test('a workspace build trims the appPath prefix, an in-engine build does not', () => {
            expect(transforms.rewriteNeoConfig(
                {appPath: '../../apps/x/app.mjs', basePath: '../../'}, {insideNeo: false}).appPath)
                .toBe('apps/x/app.mjs');

            expect(transforms.rewriteNeoConfig(
                {appPath: 'apps/x/app.mjs', basePath: '../../'}, {insideNeo: true}).appPath)
                .toBe('apps/x/app.mjs')
        })
    });

    test.describe('resolveSourceRoots — a workspace may keep source outside the four known trees', () => {
        const workspace = {name: 'my-workspace'};

        test('the defaults are unchanged when nothing is declared', () => {
            expect(transforms.resolveSourceRoots({insideNeo: false, packageJson: workspace}))
                .toEqual(['apps', 'docs', 'node_modules/neo.mjs/src', 'src']);

            expect(transforms.resolveSourceRoots({insideNeo: true, packageJson: workspace}))
                .toEqual(['apps', 'docs', 'examples', 'src'])
        });

        /** The shipped defect: a component library beside `apps/` was never copied, and nothing said so. */
        test('declared roots are added to the defaults', () => {
            expect(transforms.resolveSourceRoots({
                insideNeo  : false,
                packageJson: {...workspace, neo: {esmSourceRoots: ['components', 'shared']}}
            })).toEqual(['apps', 'docs', 'node_modules/neo.mjs/src', 'src', 'components', 'shared'])
        });

        /** Additive, never subtractive: a workspace cannot drop a default by re-declaring the list. */
        test('a declared root that duplicates a default does not appear twice', () => {
            expect(transforms.resolveSourceRoots({
                insideNeo  : false,
                packageJson: {...workspace, neo: {esmSourceRoots: ['src', 'components']}}
            })).toEqual(['apps', 'docs', 'node_modules/neo.mjs/src', 'src', 'components'])
        });

        /**
         * A malformed declaration must be loud. Silently ignoring it would reproduce the exact defect
         * this option exists to fix, while looking configured.
         */
        [{esmSourceRoots: 'components'}, {esmSourceRoots: ['ok', '']}, {esmSourceRoots: [1]}].forEach((neo, index) => {
            test(`a malformed esmSourceRoots declaration throws (case ${index})`, () => {
                expect(() => transforms.resolveSourceRoots({insideNeo: false, packageJson: {...workspace, neo}}))
                    .toThrow(/esmSourceRoots/)
            })
        });

        /**
         * The declared root is not only an input path: the build resolves it a second time against
         * `dist/esm` to decide where to WRITE. An unconstrained entry is therefore an output
         * authority, and type-checking it while leaving containment open is what turns a convenience
         * into an overwrite primitive.
         *
         * Each entry below is a shape the shipped `resolveSourceRoots` returned verbatim:
         *
         * - `/tmp/external` — `path.resolve` discards everything before an absolute segment, so the
         *   build's input and output become the SAME external directory and it minifies a foreign
         *   tree in place;
         * - `C:\external` / `..\..\outside` — the Windows spellings of the same two requests, which
         *   a POSIX-only check reads as harmless relative directory names;
         * - `../../outside` — writes into the workspace beside `dist/esm` rather than inside it;
         * - `dist/esm`, `dist`, `.` — feed the build its own output tree.
         *
         * All red against the shipped implementation, which validated only "non-empty string".
         */
        ['/tmp/external', 'C:\\external', '../../outside', '..\\..\\outside', 'dist/esm', 'dist/esm/nested', 'dist', '.', './']
            .forEach(entry => {
                test(`an unsafe declared root is refused: ${JSON.stringify(entry)}`, () => {
                    expect(() => transforms.resolveSourceRoots({
                        insideNeo  : false,
                        packageJson: {...workspace, neo: {esmSourceRoots: [entry]}}
                    })).toThrow(/esmSourceRoots/)
                })
            });

        /** The guard must not be a blanket refusal: ordinary roots, in either spelling, still pass. */
        test('safe roots are normalized to the workspace-relative form and kept', () => {
            expect(transforms.resolveSourceRoots({
                insideNeo  : false,
                packageJson: {...workspace, neo: {esmSourceRoots: ['./components/', 'shared\\ui', 'distribution']}}
            })).toEqual(['apps', 'docs', 'node_modules/neo.mjs/src', 'src', 'components', 'shared/ui', 'distribution'])
        });

        /** Normalization happens before the check, so the same request cannot be spelled past it. */
        test('a traversing root is refused however it is spelled', () => {
            ['.././../outside', './../outside', 'a/../../outside'].forEach(entry => {
                expect(() => transforms.resolveSourceRoots({
                    insideNeo  : false,
                    packageJson: {...workspace, neo: {esmSourceRoots: [entry]}}
                }), entry).toThrow(/esmSourceRoots/)
            })
        })
    });

    test.describe('relativeSpecifiers — read from emitted code, which Terser has already normalized', () => {
        test('all quote styles and both import forms are seen', () => {
            const emitted = [
                'import a from"./a.mjs";',
                "import b from '../b.mjs';",
                'import(`./c.mjs`);',
                'export*from"../d.mjs";',
                'import"./side-effect.mjs";'
            ].join('');

            expect(transforms.relativeSpecifiers(emitted).map(entry => entry.specifier).sort())
                .toEqual(['../b.mjs', '../d.mjs', './a.mjs', './c.mjs', './side-effect.mjs']);

            // `./c.mjs` is written in backticks and still names exactly one file.
            expect(transforms.relativeSpecifiers(emitted).every(entry => entry.computed === false)).toBe(true)
        });

        /** Bare specifiers are the resolver's business, not the output tree's. */
        test('bare package specifiers are ignored', () => {
            expect(transforms.relativeSpecifiers('import x from"neo.mjs";')).toEqual([])
        });

        /**
         * The arm that reds against text matching. Both strings below are real emitted shapes: the
         * portal's home page renders an import statement as sample code, and the Toast example does
         * the same with a `node_modules/neo.mjs` specifier. A regex reported them as broken imports
         * and an identity failure respectively, on every full build, and no source change could ever
         * have satisfied it — the code is correct and the reader was wrong.
         */
        test('an import statement inside a string literal is not an import', () => {
            const emitted = [
                'const sample={html:"import Viewport from \'../../apps/colors/view/Viewport.mjs\';"};',
                'const other=`import Toast from \'../../../../node_modules/neo.mjs/src/component/Toast.mjs\';`;',
                'import real from"./real.mjs";'
            ].join('');

            expect(transforms.relativeSpecifiers(emitted)).toEqual([{specifier: './real.mjs', computed: false}])
        });

        /** A dynamic import is an expression, so it can sit at any depth rather than in the body. */
        test('a dynamic import nested inside a function is seen', () => {
            expect(transforms.relativeSpecifiers('async function f(){return(await import("../deep/x.mjs")).default}'))
                .toEqual([{specifier: '../deep/x.mjs', computed: false}])
        });

        /** `export {x}` re-exports nothing; only the sourced form names a module. */
        test('a local export without a source contributes nothing', () => {
            expect(transforms.relativeSpecifiers('const x=1;export{x};')).toEqual([])
        });

        /** The interpolation survives extraction, because the prefix rule downstream needs it. */
        test('a template-literal specifier keeps its interpolation verbatim', () => {
            expect(transforms.relativeSpecifiers('import(`../data/parser/${t}.mjs`);'))
                .toEqual([{specifier: '../data/parser/${t}.mjs', computed: true}])
        });

        /**
         * The three arms that red against the first AST version of this guard, which recovered the
         * node and then threw its type away by slicing `start + 1` … `end - 1` off the raw text.
         * Each is a distinct falsifier of that slice, and the first two are wrong in OPPOSITE
         * directions — one invents a failure, one hides a real file.
         *
         * @see https://github.com/neomjs/neo/pull/17946#pullrequestreview
         */
        test.describe('the node type decides, because the text cannot', () => {
            /**
             * `ImportExpression.source` is an arbitrary expression. The old slice produced
             * `../" + p + "/x.mjs` and the guard reported a missing file on a perfectly valid
             * concatenated import. Nothing here is statically knowable, so nothing is said.
             */
            test('a concatenated dynamic import contributes nothing', () => {
                expect(transforms.relativeSpecifiers('import("../"+p+"/x.mjs");')).toEqual([])
            });

            /**
             * The inverse failure: a QUOTED string containing `${…}` is a filename spelled exactly
             * that way, not a template. Classifying it as computed checked `../data/` alone and let
             * an absent file board.
             */
            test('a quoted specifier containing an interpolation marker is a literal filename', () => {
                expect(transforms.relativeSpecifiers('import("../data/${x}.mjs");'))
                    .toEqual([{specifier: '../data/${x}.mjs', computed: false}])
            });

            /** What the runtime requests is the cooked value; the raw spelling reaches no disk. */
            test('an escaped literal resolves to the path the runtime requests', () => {
                expect(transforms.relativeSpecifiers('import("./\\u0066oo.mjs");'))
                    .toEqual([{specifier: './foo.mjs', computed: false}])
            });

            /** Escapes cook inside a template's static parts too, and the expression stays readable. */
            test('a template cooks its quasis and keeps the expression as written', () => {
                expect(transforms.relativeSpecifiers('import(`../\\u0064ata/${a.b}.mjs`);'))
                    .toEqual([{specifier: '../data/${a.b}.mjs', computed: true}])
            })
        })
    });

    test.describe('findUnresolvableImports — existence for a foreign package, identity for the engine', () => {
        const resolve = (outputPath, specifier) =>
            specifier.startsWith('./')
                ? outputPath.replace(/[^/]+$/, '') + specifier.slice(2)
                : outputPath.replace(/[^/]+\/[^/]+$/, '') + specifier.slice(3);

        test('a resolvable tree reports nothing', () => {
            const failures = transforms.findUnresolvableImports(
                [{outputPath: 'dist/esm/apps/x/app.mjs', specifiers: [literal('./view.mjs')]}],
                candidate => candidate === 'dist/esm/apps/x/view.mjs',
                resolve, '.');

            expect(failures).toEqual([])
        });

        /**
         * The decisive arm. An unrewritten `node_modules` specifier lands at a path that is INSIDE
         * `dist/esm` and was simply never populated — so a containment check calls it fine and the
         * build greens on output that cannot boot. Only existence separates the two.
         */
        test('an import inside the output tree but never emitted is a failure', () => {
            const failures = transforms.findUnresolvableImports(
                [{outputPath: 'dist/esm/apps/x/app.mjs', specifiers: [literal('./node_modules/neo.mjs/src/Neo.mjs')]}],
                () => false,
                resolve, '.');

            expect(failures).toHaveLength(1);
            expect(failures[0].outputPath).toBe('dist/esm/apps/x/app.mjs');
            expect(failures[0].specifier).toBe('./node_modules/neo.mjs/src/Neo.mjs')
        });

        /** The uncopied-source-root shape: a sibling import that no root ever emitted. */
        test('an import into an uncopied source root is a failure and names the specifier', () => {
            const failures = transforms.findUnresolvableImports(
                [{outputPath: 'dist/esm/apps/x/app.mjs', specifiers: [literal('../../components/Button.mjs')]}],
                () => false,
                resolve, '.');

            expect(failures).toHaveLength(1);
            expect(failures[0].specifier).toBe('../../components/Button.mjs')
        });

        test('every offending specifier is reported, not just the first', () => {
            const failures = transforms.findUnresolvableImports(
                [{outputPath: 'dist/esm/a.mjs', specifiers: [literal('./x.mjs'), literal('./y.mjs')]}],
                () => false,
                resolve, '.');

            expect(failures.map(entry => entry.specifier)).toEqual(['./x.mjs', './y.mjs'])
        });

        /**
         * These arms use the production resolver rather than the toy one above, because the shape they
         * describe only exists at real depth: an unrewritten engine specifier climbs out of `dist/esm`
         * and lands back in the workspace it was copied FROM.
         */
        const resolveReal = (outputPath, specifier) => path.resolve(path.dirname(outputPath), specifier);

        /**
         * The arm that reds against the existence-only guard. The target is the workspace's real
         * `node_modules/neo.mjs` source, so `exists` says yes and the build greened — while the app
         * loaded a second engine graph beside the copy in `dist/esm/src`, each with its own class
         * registry and its own singletons. Nothing about that is observable as a missing file, which
         * is exactly why existence is the wrong property for the one package the output owns.
         */
        test('an engine import that resolves to the real workspace source is still a failure', () => {
            const failures = transforms.findUnresolvableImports(
                [{
                    outputPath: '/workspace/dist/esm/apps/x/app.mjs',
                    specifiers: [literal('../../../../node_modules/neo.mjs/src/Neo.mjs')]
                }],
                () => true,
                resolveReal, '/workspace');

            expect(failures).toHaveLength(1);
            expect(failures[0].reason).toBe('engine-identity');
            expect(failures[0].resolved).toBe('/workspace/node_modules/neo.mjs/src/Neo.mjs')
        });

        /**
         * The non-vacuity control for the arm above: the rewrite deliberately points third-party
         * packages back OUT of the output tree, so an existing target outside `dist/esm` must still
         * pass. A guard that failed this one would be a containment check wearing an identity label,
         * and it would break every workspace that imports a package.
         */
        test('a third-party package outside the output tree passes when it exists', () => {
            expect(transforms.findUnresolvableImports(
                [{
                    outputPath: '/workspace/dist/esm/apps/x/app.mjs',
                    specifiers: [literal('../../../../node_modules/some-lib/index.mjs')]
                }],
                () => true,
                resolveReal, '/workspace')).toEqual([])
        });

        /** A package whose name merely starts with the engine's is somebody else's package. */
        test('a look-alike package name is not mistaken for the engine', () => {
            expect(transforms.findUnresolvableImports(
                [{
                    outputPath: '/workspace/dist/esm/apps/x/app.mjs',
                    specifiers: [literal('../../../../node_modules/neo.mjs-examples/index.mjs')]
                }],
                () => true,
                resolveReal, '/workspace')).toEqual([])
        });

        /**
         * `neomjs/pages` builds the engine in place, with `node_modules/neo.mjs` as the build root, so
         * every absolute path in its tree carries the segment the identity arm looks for. Judged below
         * the root, a sibling import is what it is: the flattened copy.
         */
        test('an engine built inside node_modules/neo.mjs does not flag its own tree', () => {
            expect(transforms.findUnresolvableImports(
                [{outputPath: '/pages/node_modules/neo.mjs/dist/esm/apps/x/app.mjs', specifiers: [literal('../../src/Neo.mjs')]}],
                () => true,
                resolveReal, '/pages/node_modules/neo.mjs')).toEqual([])
        });

        /** The control for the arm above: building in place does not switch identity off. */
        test('an in-place build still fails an import that names node_modules/neo.mjs', () => {
            const failures = transforms.findUnresolvableImports(
                [{
                    outputPath: '/pages/node_modules/neo.mjs/dist/esm/apps/x/app.mjs',
                    specifiers: [literal('../../../../node_modules/neo.mjs/src/Neo.mjs')]
                }],
                () => true,
                resolveReal, '/pages/node_modules/neo.mjs');

            expect(failures.map(entry => entry.reason)).toEqual(['engine-identity'])
        });

        /**
         * Why the resolved path is judged at all: a specifier can name the engine only once normalized,
         * which the text arm cannot see and the rewrite treats as a foreign package. Relative to the
         * root, one below it and one beside it both still read as the engine.
         */
        test('an engine named only after normalization is caught below and beside the root', () => {
            const failures = transforms.findUnresolvableImports(
                [{
                    outputPath: '/mono/app/dist/esm/apps/x/app.mjs',
                    specifiers: [
                        literal('../../../../node_modules/./neo.mjs/src/Neo.mjs'),
                        literal('../../../../../node_modules/./neo.mjs/src/Neo.mjs')
                    ]
                }],
                () => true,
                resolveReal, '/mono/app');

            expect(failures.map(({reason, resolved}) => [reason, resolved])).toEqual([
                ['engine-identity', '/mono/app/node_modules/neo.mjs/src/Neo.mjs'],
                ['engine-identity', '/mono/node_modules/neo.mjs/src/Neo.mjs']
            ])
        });

        /** The two classes are distinguishable downstream, because the build reports them apart. */
        test('a missing import is reported as missing, not as an identity failure', () => {
            const failures = transforms.findUnresolvableImports(
                [{outputPath: '/workspace/dist/esm/apps/x/app.mjs', specifiers: [literal('../../components/Button.mjs')]}],
                () => false,
                resolveReal, '/workspace');

            expect(failures).toHaveLength(1);
            expect(failures[0].reason).toBe('missing')
        })
    });

    /**
     * The guard as first shipped could not exit 0 against the engine's own tree: Terser strips the
     * webpack magic comments that hid the lazy-loader families from `relativeSpecifiers`, so the
     * emitted specifier reaching the guard is literal text carrying an interpolation — a path no
     * filesystem can hold, reported as `missing`, on every real-engine build.
     *
     * Each arm here reds against that shipped code. The first two red because the old guard resolved
     * the interpolated text itself and reported `missing`; the third reds because the old guard
     * reported at all. The exemption these replace would have passed all three and checked nothing.
     *
     * @see https://github.com/neomjs/neo/issues/17942
     */
    test.describe('findUnresolvableImports — a computed specifier is judged by its prefix directory', () => {
        const resolveReal = (outputPath, specifier) => path.resolve(path.dirname(outputPath), specifier);

        test('the prefix directory is what gets resolved, and its presence passes', () => {
            expect(transforms.findUnresolvableImports(
                [{outputPath: '/w/dist/esm/src/worker/Data.mjs', specifiers: [computed('../data/parser/${t}.mjs')]}],
                candidate => candidate === '/w/dist/esm/src/data/parser',
                resolveReal, '/w')).toEqual([])
        });

        /** The signal the exemption would have thrown away: a source root nothing copied. */
        test('an absent prefix directory fails as computed-root and resolves to the directory', () => {
            const failures = transforms.findUnresolvableImports(
                [{outputPath: '/w/dist/esm/src/worker/Data.mjs', specifiers: [computed('../data/parser/${t}.mjs')]}],
                () => false,
                resolveReal, '/w');

            expect(failures).toHaveLength(1);
            expect(failures[0].reason).toBe('computed-root');
            expect(failures[0].specifier).toBe('../data/parser/${t}.mjs');
            expect(failures[0].resolved).toBe('/w/dist/esm/src/data/parser')
        });

        /**
         * `../../${path}/task.mjs` knows nothing beyond `../../`, so the guard must say nothing about
         * it. Pinned, because a later tightening that started resolving the interpolation would red
         * every workspace on a value only the runtime holds.
         */
        test('a specifier interpolated from its first segment is never reported', () => {
            expect(transforms.findUnresolvableImports(
                [{outputPath: '/w/dist/esm/src/worker/Task.mjs', specifiers: [computed('../../${path}/task.mjs')]}],
                candidate => candidate === '/w/dist/esm',
                resolveReal, '/w')).toEqual([])
        });

        /**
         * Truncating to the prefix must not launder the two-graph defect: identity is checked on the
         * specifier as written, so a computed family reaching the workspace engine still fails as
         * `engine-identity` rather than passing on a directory that happens to exist.
         */
        test('a computed specifier addressing the workspace engine is still an identity failure', () => {
            const failures = transforms.findUnresolvableImports(
                [{
                    outputPath: '/w/dist/esm/apps/x/app.mjs',
                    specifiers: [computed('../../../node_modules/neo.mjs/src/main/addon/${name}.mjs')]
                }],
                () => true,
                resolveReal, '/w');

            expect(failures).toHaveLength(1);
            expect(failures[0].reason).toBe('engine-identity')
        });

        test('a literal specifier keeps reporting as missing, so no path becomes exempt', () => {
            const failures = transforms.findUnresolvableImports(
                [{outputPath: '/w/dist/esm/src/f/u/HtmlTemplateProcessor.mjs', specifiers: [literal('../../../dist/parse5.mjs')]}],
                () => false,
                resolveReal, '/w');

            expect(failures).toHaveLength(1);
            expect(failures[0].reason).toBe('missing')
        });

        /**
         * The end of the false-negative path: a literal filename that merely CONTAINS `${…}` must be
         * resolved whole. The text-derived classification passed it on `../data/` existing, so an
         * absent file boarded the build — the guard's own failure mode, inverted.
         */
        test('a literal specifier containing an interpolation marker is resolved whole', () => {
            const failures = transforms.findUnresolvableImports(
                [{outputPath: '/w/dist/esm/src/worker/Data.mjs', specifiers: [literal('../data/${x}.mjs')]}],
                candidate => candidate === '/w/dist/esm/src/data',
                resolveReal, '/w');

            expect(failures).toHaveLength(1);
            expect(failures[0].reason).toBe('missing');
            expect(failures[0].resolved).toBe('/w/dist/esm/src/data/${x}.mjs')
        });

        test.describe('computedSpecifierRoot', () => {
            test('a literal specifier has no computed root', () => {
                expect(transforms.computedSpecifierRoot('../data/parser/json.mjs')).toBeNull()
            });

            test('the root ends at the last separator before the interpolation', () => {
                expect(transforms.computedSpecifierRoot('../data/parser/${t}.mjs')).toBe('../data/parser/')
            });

            /** A later segment must not widen the root a second interpolation already bounded. */
            test('only the first interpolation bounds the root', () => {
                expect(transforms.computedSpecifierRoot('../${a}/b/${c}.mjs')).toBe('../')
            })
        })
    })
});
