import {spawnSync}     from 'node:child_process';
import fs              from 'node:fs';
import os              from 'node:os';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';
import {test, expect}  from '@playwright/test';
import {buildReferencePreview,
        extractWorkspaceClasses,
        generateClassHierarchy,
        MAX_OUTPUT_BYTES,
        SCHEMA_VERSION}          from '../../../../buildScripts/docs/referencePreview/build.mjs';
import {resolveClassCatalog}     from '../../../../buildScripts/docs/referencePreview/catalogResolver.mjs';
import {collectCanonicalExampleIndex,
        resolveExampleLinks}     from '../../../../buildScripts/docs/referencePreview/exampleLinks.mjs';
import {parseJsdocComment,
        parseMemberDeclaration}  from '../../../../buildScripts/docs/referencePreview/jsdocParser.mjs';
import {computeEnginePackageDigest,
        resolveSourceRevision,
        writeSourceRevisionFile} from '../../../../buildScripts/docs/referencePreview/sourceRevision.mjs';
import {findForbiddenEntries} from '../../../../buildScripts/util/check-package-contents.mjs';
import {foldClassMembers}     from '../../../../src/util/MemberFold.mjs';

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));

/**
 * @summary Verifies that every path segment of a POSIX relative path matches on-disk casing via `readdirSync`.
 * @param {String} rootDir
 * @param {String} relPath
 * @returns {Boolean}
 */
function hasExactDiskCase(rootDir, relPath) {
    let cur = rootDir;
    for (const segment of relPath.split('/')) {
        if (!fs.existsSync(cur) || !fs.readdirSync(cur).includes(segment)) {
            return false
        }
        cur = path.join(cur, segment)
    }
    return true
}

/**
 * @summary The resolved class catalog of Engine source files, as the generator builds it.
 * @param {String}   cwd
 * @param {String[]} files Paths or globs.
 * @returns {Promise<Map<String, Object>>}
 */
async function catalogOf(cwd, files) {
    const {rawClasses} = await extractWorkspaceClasses({cwd, excludePattern: /(^|\/|\\)_/, files, isEngine: true});

    return resolveClassCatalog(rawClasses)
}

/**
 * @summary Unit & contract tests for the Option E API Reference preview generator, verified
 * `sourceRevision` binding, atomic stale-output replacement, `all.mjs` `parsedocs=no` controls,
 * `.npmignore` parity-fixture guard, and `docs/app/` depth cap.
 */
test.describe('buildScripts/docs/referencePreview', () => {
    test('extracts AST-canonical configs, descriptors, mixins, events, diagnostics, and zero machine paths from live Neo src', async () => {
        const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-ref-preview-unit-'));

        try {
            const files = [
                'src/core/Base.mjs',
                'src/core/Observable.mjs',
                'src/mixin/DomEvents.mjs',
                'src/mixin/VdomLifecycle.mjs',
                'src/component/Abstract.mjs',
                'src/component/Base.mjs',
                'src/container/Base.mjs',
                'src/app/content/Container.mjs',
                'src/button/Base.mjs',
                'src/button/Split.mjs',
                'src/list/Base.mjs',
                'src/grid/View.mjs',
                'src/calendar/view/MainContainer.mjs'
            ];

            const result = await buildReferencePreview({
                cwd      : repoRoot,
                files,
                insideNeo: true,
                outputDir: tmpOut
            });

            expect(result.index.schemaVersion).toBe(SCHEMA_VERSION);
            expect(result.index.sourceRevision.status).toBe('verified');
            expect(result.index.sourceRevision.commit).toMatch(/^[0-9a-f]{40}$/);
            expect(result.index.sourceRevision.packageDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
            expect(fs.existsSync(path.join(tmpOut, 'search.json'))).toBe(true);

            // Zero local machine paths leaked
            const rawIndex = fs.readFileSync(path.join(tmpOut, 'index.json'), 'utf8');
            expect(rawIndex).not.toContain(os.homedir());
            expect(rawIndex).not.toContain('/Users/');

            const readCls  = id => JSON.parse(fs.readFileSync(path.join(tmpOut, 'classes', `${id}.json`), 'utf8')),
                  indexMap = new Map(result.index.classes.map(entry => [entry.id, entry])),
                  foldCls  = id => {
                      const chainIds = [],
                            seen     = new Set();

                      for (let cur = id; cur && !seen.has(cur); cur = indexMap.get(cur)?.parent) {
                          seen.add(cur);
                          if (cur === id || indexMap.has(cur)) chainIds.push(cur)
                      }
                      chainIds.reverse();

                      const folded = foldClassMembers({
                          chain       : chainIds.map(readCls),
                          getMixins   : shard => shard.directMixins || indexMap.get(shard.id)?.mixins || [],
                          resolveClass: clsId => indexMap.has(clsId) ? readCls(clsId) : null
                      });

                      return {...readCls(id), members: folded.members}
                  };

            // Neo.button.Base: compact own-members-only schema v2 shard (no duplicate categorized arrays, no inherited copies)
            const btn = readCls('Neo.button.Base');
            expect(btn.schemaVersion).toBe(SCHEMA_VERSION);
            expect(SCHEMA_VERSION).toBe(2);
            expect(btn.configs).toBeUndefined();
            expect(btn.methods).toBeUndefined();
            expect(btn.themeHooks).toBeUndefined();
            expect(btn.descriptionHtml).toBeUndefined();
            expect(btn.members.every(m => m.provenance?.via === 'own')).toBe(true);
            expect(result.totalBytes).toBeGreaterThan(0);
            expect(result.totalBytes).toBeLessThan(MAX_OUTPUT_BYTES);

            const byKind     = (record, kind) => record.members.filter(m => m.kind === kind),
                  foldedBtn  = foldCls('Neo.button.Base'),
                  rawIconPos = byKind(btn, 'config').find(c => c.name === 'iconPosition'),
                  iconPos    = byKind(foldedBtn, 'config').find(c => c.name === 'iconPosition');
            expect(rawIconPos).toMatchObject({
                declaresReactivity: true,
                default           : {state: 'literal', value: 'start'},
                kind              : 'config',
                reactive          : true,
                sourceKey         : 'iconPosition_'
            });
            expect(rawIconPos.descriptionHtml).toBeUndefined();
            expect(iconPos).toMatchObject({
                declaresReactivity: true,
                default           : {state: 'literal', value: 'start'},
                hooks             : ['beforeSetIconPosition', 'afterSetIconPosition'],
                kind              : 'config',
                reactive          : true,
                sourceKey         : 'iconPosition_'
            });
            const handler = byKind(btn, 'config').find(c => c.name === 'handler');
            expect(handler.descriptor?.options?.isEqual).toEqual({state: 'callable'});
            expect(handler.default).toMatchObject({state: 'literal', value: null});
            expect(byKind(btn, 'static-field').find(f => f.name === 'iconPositions')).toMatchObject({
                access: 'protected',
                kind  : 'static-field',
                static: true
            });
            expect(btn.members.some(m => m.name.startsWith('#'))).toBe(false);
            expect(btn.diagnostics.filter(d => d.code === 'nameMismatch').map(d => d.member)).toEqual(
                expect.arrayContaining(['badgeNode', 'iconNode'])
            );

            // Neo.button.Split: own members only on disk; parent + mixins metadata preserved for reader merge
            const split = readCls('Neo.button.Split');
            expect(split.parent).toBe('Neo.button.Base');
            expect(split.members.every(m => m.provenance?.via === 'own')).toBe(true);
            expect(split.members.some(m => m.name === 'iconPosition')).toBe(false);
            expect(split.members.some(m => m.name === 'addDomListeners')).toBe(false);
            expect(split.examples).toMatchObject([{path: 'examples/button/split/index.html', title: 'Split'}]);

            // Neo.grid.View: readonly getter + file-tail @event scrollEdge
            const gridView = readCls('Neo.grid.View');
            expect(gridView.members.find(m => (m.kind === 'getter' || m.kind === 'accessor') && m.name === 'rowHeight')?.readOnly).toBe(true);
            expect(byKind(gridView, 'event').find(e => e.name === 'scrollEdge')).toMatchObject({
                eventProvenance: {placement: 'file-tail'},
                payloadSource  : 'authored'
            });

            // Neo.component.Base: paired get/set vdom mutable + authored events
            const cmp = readCls('Neo.component.Base');
            expect(cmp.members.find(m => (m.kind === 'getter' || m.kind === 'accessor') && m.name === 'vdom')?.readOnly).toBe(false);
            expect(byKind(cmp, 'event').map(e => e.name)).toEqual(expect.arrayContaining(['drop', 'hide', 'mounted', 'show']));

            // Neo.component.Abstract: preserves raw own mounted_ even when same-class mixin VdomLifecycle collides
            const abs = readCls('Neo.component.Abstract');
            expect(byKind(abs, 'event').map(e => e.name)).toEqual(['focusChange', 'focusEnter', 'focusLeave', 'focusMove']);
            expect(abs.directMixins).toEqual(
                expect.arrayContaining(['Neo.core.Observable', 'Neo.mixin.DomEvents', 'Neo.mixin.VdomLifecycle'])
            );
            expect(abs.mixins.map(m => m.classId)).toEqual(
                expect.arrayContaining(['Neo.core.Observable', 'Neo.mixin.DomEvents', 'Neo.mixin.VdomLifecycle'])
            );
            expect(byKind(abs, 'config').find(c => c.name === 'mounted')).toMatchObject({
                declaringClass    : 'Neo.component.Abstract',
                declaresReactivity: true,
                sourceKey         : 'mounted_'
            });
            expect(abs.diagnostics.some(d => d.code === 'staleMixinAlias' && d.declared === 'Neo.component.mixin.DomEvents')).toBe(true);

            // Neo.core.Observable: raw mixin shard carries no standalone Base overrides
            const obs = readCls('Neo.core.Observable');
            expect(byKind(obs, 'config').find(c => c.name === 'ntype')?.overrides).toBeNull();
            expect(byKind(obs, 'method').find(m => m.name === 'toJSON')?.overrides).toBeUndefined();

            // Neo.app.content.Container: [isDescriptor] + [mergeFrom] + inherited reactivity preserved when folded from shards
            const content = foldCls('Neo.app.content.Container');
            expect(byKind(content, 'config').find(c => c.name === 'items')?.descriptor).toEqual({
                mergeFrom: [
                    {path: ['sidenav-container', 'items', 'tree'], source: {state: 'literal', value: 'treeConfig'}},
                    {path: ['pageContainer'], source: {state: 'literal', value: 'pageContainerConfig'}}
                ],
                options  : {
                    clone     : {state: 'literal', value: 'deep'},
                    cloneOnGet: {state: 'literal', value: 'none'},
                    isEqual   : {state: 'callable'},
                    merge     : {state: 'literal', value: 'deep'}
                }
            });
            expect(byKind(content, 'config').find(c => c.name === 'layout')).toMatchObject({
                declaresReactivity: false,
                overrides         : 'Neo.container.Base',
                reactive          : true
            });

            // Neo.list.Base: inline @event containerClick inside onContainerClick
            const list = readCls('Neo.list.Base');
            expect(byKind(list, 'event').find(e => e.name === 'containerClick')).toMatchObject({
                eventProvenance: {method: 'onContainerClick', placement: 'inline'},
                payloadSource  : 'authored'
            });

            // Neo.core.Base: parentState === 'root'
            const base = readCls('Neo.core.Base');
            expect(base.parent).toBeNull();
            expect(base.parentState).toBe('root');

            // Neo.calendar.view.MainContainer: AST 310 vs JSDoc 300 mismatch diagnostic
            const calMain = readCls('Neo.calendar.view.MainContainer');
            expect(calMain.diagnostics.some(d => d.code === 'defaultMismatch' && d.member === 'settingsContainerWidth')).toBe(true)
        } finally {
            fs.rmSync(tmpOut, {force: true, recursive: true})
        }
    });

    test('atomically replaces seeded stale preview output and removes stale class JSONs (A3)', async () => {
        const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-ref-preview-stale-'));

        try {
            fs.mkdirSync(path.join(tmpOut, 'classes'), {recursive: true});
            fs.writeFileSync(path.join(tmpOut, 'index.json'), JSON.stringify({schemaVersion: 1, staleSeed: true}));
            fs.writeFileSync(path.join(tmpOut, 'classes', 'Neo.stale.Ghost.json'), JSON.stringify({schemaVersion: 1, id: 'Neo.stale.Ghost'}));

            await buildReferencePreview({
                cwd      : repoRoot,
                files    : ['src/core/Base.mjs'],
                insideNeo: true,
                outputDir: tmpOut
            });

            expect(fs.existsSync(path.join(tmpOut, 'classes', 'Neo.stale.Ghost.json'))).toBe(false);
            const freshIndex = JSON.parse(fs.readFileSync(path.join(tmpOut, 'index.json'), 'utf8'));
            expect(freshIndex.staleSeed).toBeUndefined();
            expect(freshIndex.classes.map(c => c.id)).toEqual(['Neo.core.Base'])
        } finally {
            fs.rmSync(tmpOut, {force: true, recursive: true})
        }
    });

    test('resolveSourceRevision binds commit + packageDigest strictly and fails closed on enclosing repos or tampered digests (OQ-9)', async () => {
        const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-source-rev-'));

        try {
            const engineDir = path.join(tmpWs, 'node_modules/neo.mjs');
            fs.mkdirSync(path.join(engineDir, 'src/core'), {recursive: true});
            fs.writeFileSync(path.join(tmpWs, 'package.json'), JSON.stringify({name: 'pages-host', version: '1.0.0'}));
            fs.writeFileSync(path.join(engineDir, 'package.json'), JSON.stringify({name: 'neo.mjs', version: '14.2.0'}));
            fs.writeFileSync(path.join(engineDir, 'src/core/Base.mjs'), 'class Base {}\nexport default Base;\n');

            const realDigest = computeEnginePackageDigest(engineDir),
                  validSha   = '9d4c7bdf3bc20000000000000000000000000001';

            // 1. Enclosing repo git HEAD (e.g. neomjs/pages) must NEVER be inherited by consumer Engine
            const consumerNoMeta = resolveSourceRevision({
                cwd      : tmpWs,
                env      : {},
                execGit  : () => validSha,
                insideNeo: false
            });
            expect(consumerNoMeta.status).toBe('unverified');
            expect(consumerNoMeta.commit).toBeNull();

            // 2. Staged provenance verifies only when packageDigest matches installed files
            const stagedOk = resolveSourceRevision({
                cwd      : tmpWs,
                env      : {NEO_DOCS_PACKAGE_DIGEST: realDigest, NEO_DOCS_SOURCE_COMMIT: validSha},
                insideNeo: false
            });
            expect(stagedOk).toMatchObject({commit: validSha, packageDigest: realDigest, source: 'staged-provenance', status: 'verified'});

            const stagedTampered = resolveSourceRevision({
                cwd      : tmpWs,
                env      : {NEO_DOCS_PACKAGE_DIGEST: 'sha256:' + '0'.repeat(64), NEO_DOCS_SOURCE_COMMIT: validSha},
                insideNeo: false
            });
            expect(stagedTampered.status).toBe('unverified');
            expect(stagedTampered.commit).toBeNull();

            // 3. Registry lockfile integrity alone without an installed-file digest fails closed,
            //    verifies when paired with a matching packageDigest, and fails closed if installed source is edited
            fs.writeFileSync(path.join(tmpWs, 'package-lock.json'), JSON.stringify({
                packages: {
                    'node_modules/neo.mjs': {
                        gitHead  : validSha,
                        integrity: 'sha512-verifiedIntegrityToken==',
                        version  : '14.2.0'
                    }
                }
            }));
            const registryNoDigest = resolveSourceRevision({cwd: tmpWs, env: {}, insideNeo: false});
            expect(registryNoDigest.status).toBe('unverified');
            expect(registryNoDigest.commit).toBeNull();

            fs.writeFileSync(path.join(tmpWs, 'package-lock.json'), JSON.stringify({
                packages: {
                    'node_modules/neo.mjs': {
                        gitHead      : validSha,
                        integrity    : 'sha512-verifiedIntegrityToken==',
                        packageDigest: realDigest,
                        version      : '14.2.0'
                    }
                }
            }));
            const registryOk = resolveSourceRevision({cwd: tmpWs, env: {}, insideNeo: false});
            expect(registryOk).toMatchObject({commit: validSha, packageDigest: realDigest, source: 'npm-registry-githead', status: 'verified'});

            // Modifying an installed Engine file under src/ OR docs/app/ while keeping staged/lockfile provenance fixed MUST fail closed
            const docsViewportPath = path.join(engineDir, 'docs/app/view/Viewport.mjs');
            fs.mkdirSync(path.dirname(docsViewportPath), {recursive: true});
            fs.writeFileSync(docsViewportPath, 'import Base from \'../../../src/core/Base.mjs\';\nclass Viewport extends Base { static config = { className: \'Docs.view.Viewport\' } }\nexport default Viewport;\n');
            const withDocsDigest = computeEnginePackageDigest(engineDir);
            const docsUnedited   = await buildReferencePreview({
                cwd      : tmpWs,
                env      : {NEO_DOCS_PACKAGE_DIGEST: withDocsDigest, NEO_DOCS_SOURCE_COMMIT: validSha},
                insideNeo: false,
                outputDir: path.join(tmpWs, 'out-unedited')
            });
            expect(docsUnedited.sourceRevision).toMatchObject({commit: validSha, packageDigest: withDocsDigest, status: 'verified'});
            const uneditedCtrl = JSON.parse(fs.readFileSync(path.join(tmpWs, 'out-unedited/classes/Docs.view.Viewport.json'), 'utf8'));
            expect(uneditedCtrl.sourceRevision.status).toBe('verified');
            expect(uneditedCtrl.line).toBe(2);

            // Prepending a comment to the installed Docs file shifts line numbers and MUST invalidate the staged binding
            fs.writeFileSync(docsViewportPath, '// prepended comment\n' + fs.readFileSync(docsViewportPath, 'utf8'));
            const docsEdited = await buildReferencePreview({
                cwd      : tmpWs,
                env      : {NEO_DOCS_PACKAGE_DIGEST: withDocsDigest, NEO_DOCS_SOURCE_COMMIT: validSha},
                insideNeo: false,
                outputDir: path.join(tmpWs, 'out-docs-edited')
            });
            expect(docsEdited.sourceRevision.status).toBe('unverified');
            expect(docsEdited.sourceRevision.commit).toBeNull();
            const editedCtrl = JSON.parse(fs.readFileSync(path.join(tmpWs, 'out-docs-edited/classes/Docs.view.Viewport.json'), 'utf8'));
            expect(editedCtrl.sourceRevision.status).toBe('unverified');
            expect(editedCtrl.revision).toBeNull();

            // Restoring docs file and editing an installed src/ control MUST also fail closed
            fs.writeFileSync(docsViewportPath, 'import Base from \'../../../src/core/Base.mjs\';\nclass Viewport extends Base { static config = { className: \'Docs.view.Viewport\' } }\nexport default Viewport;\n');
            fs.writeFileSync(path.join(engineDir, 'src/core/Base.mjs'), 'class Base { /* modified */ }\nexport default Base;\n');
            const registryModified = resolveSourceRevision({cwd: tmpWs, env: {}, insideNeo: false});
            expect(registryModified.status).toBe('unverified');
            expect(registryModified.commit).toBeNull();
            expect(registryModified.packageDigest).not.toBe(realDigest)
        } finally {
            fs.rmSync(tmpWs, {force: true, recursive: true})
        }
    });

    test('retains inherited config descriptor options and excludes class-setup mixins from effective configs on real WeekContainer', async () => {
        const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-week-container-'));
        try {
            const result = await buildReferencePreview({
                cwd  : repoRoot,
                files: [
                    'src/core/Base.mjs',
                    'src/component/Abstract.mjs',
                    'src/component/Base.mjs',
                    'src/container/Base.mjs',
                    'src/calendar/view/settings/WeekContainer.mjs',
                    'src/mixin/DomEvents.mjs',
                    'src/mixin/VdomLifecycle.mjs',
                    'src/core/Observable.mjs'
                ],
                insideNeo: true,
                outputDir: tmpOut
            });

            const indexMap   = new Map(result.index.classes.map(entry => [entry.id, entry])),
                  readShard  = id => JSON.parse(fs.readFileSync(path.join(tmpOut, `classes/${id}.json`), 'utf8')),
                  weekRecord = readShard('Neo.calendar.view.settings.WeekContainer'),
                  chainIds   = [];

            for (let cur = weekRecord.id; cur; cur = indexMap.get(cur)?.parent) {
                chainIds.push(cur)
            }
            chainIds.reverse();

            const folded = foldClassMembers({
                      chain       : chainIds.map(readShard),
                      getMixins   : shard => shard.directMixins || indexMap.get(shard.id)?.mixins || [],
                      resolveClass: id => indexMap.has(id) ? readShard(id) : null
                  }),
                  itemDefaultsCfg  = folded.members.find(m => m.kind === 'config' && m.name === 'itemDefaults'),
                  mixinsConfigItem = folded.members.find(m => m.kind === 'config' && m.name === 'mixins');

            expect(itemDefaultsCfg).toBeTruthy();
            expect(itemDefaultsCfg.descriptor?.options?.merge).toEqual({state: 'literal', value: 'deep'});
            expect(mixinsConfigItem).toBeUndefined();
            expect(weekRecord.mixins.map(m => m.classId)).toContain('Neo.mixin.VdomLifecycle')
        } finally {
            fs.rmSync(tmpOut, {force: true, recursive: true})
        }
    });

    test('all.mjs parsedocs=no controls distinguish fresh (omitted) vs reused (dist/esm only) workspaces (C2)', () => {
        const preload = fileURLToPath(new URL('./fixtures/registerChildProcessStub.mjs', import.meta.url)),
              makeWs  = () => {
                  const ws    = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-all-parsedocs-'));
                  const write = (rel, content) => {
                      fs.mkdirSync(path.dirname(path.join(ws, rel)), {recursive: true});
                      fs.writeFileSync(path.join(ws, rel), content)
                  };
                  write('package.json', JSON.stringify({name: 'neo.mjs', version: '0.0.0'}));
                  write('docs/app/view/Viewport.mjs', 'export default {};\n');
                  write('node_modules/webpack/package.json', JSON.stringify({name: 'webpack', version: '0.0.0', bin: {webpack: 'bin/webpack.js'}}));
                  return ws
              };

        const args = ['-e', 'all', '-n', '-l', 'no', '-t', 'no', '-p', 'no', '-w', 'yes'];

        // Fresh workspace with parsedocs=no -> zero docs manifest copied into any dist target
        const freshWs = makeWs();
        try {
            const res = spawnSync(process.execPath, ['--import', preload, path.join(repoRoot, 'buildScripts/build/all.mjs'), ...args], {
                cwd: freshWs,
                env: {...process.env, NEO_BUILD_ID: 'fresh1', NEO_STUB_LOG: path.join(freshWs, 'steps.log')}
            });
            expect(res.status).toBe(0);
            expect(fs.existsSync(path.join(freshWs, 'dist/esm/docs/output/index.json'))).toBe(false);
            expect(fs.existsSync(path.join(freshWs, 'dist/development/docs/output/index.json'))).toBe(false);
            expect(fs.existsSync(path.join(freshWs, 'dist/production/docs/output/index.json'))).toBe(false)
        } finally {
            fs.rmSync(freshWs, {force: true, recursive: true})
        }

        // Reused workspace with pre-existing docs/output + parsedocs=no -> documented dist/esm copy vs dev/prod guard
        const reusedWs = makeWs();
        try {
            fs.mkdirSync(path.join(reusedWs, 'docs/output'), {recursive: true});
            fs.writeFileSync(path.join(reusedWs, 'docs/output/index.json'), '{"schemaVersion":2,"seeded":true}');

            const res = spawnSync(process.execPath, ['--import', preload, path.join(repoRoot, 'buildScripts/build/all.mjs'), ...args], {
                cwd: reusedWs,
                env: {...process.env, NEO_BUILD_ID: 'reused1', NEO_STUB_LOG: path.join(reusedWs, 'steps.log')}
            });
            expect(res.status).toBe(0);
            expect(fs.readFileSync(path.join(reusedWs, 'dist/esm/docs/output/index.json'), 'utf8')).toContain('"seeded":true');
            expect(fs.existsSync(path.join(reusedWs, 'dist/development/docs/output/index.json'))).toBe(false);
            expect(fs.existsSync(path.join(reusedWs, 'dist/production/docs/output/index.json'))).toBe(false)
        } finally {
            fs.rmSync(reusedWs, {force: true, recursive: true})
        }
    });

    test('forbids test/fixtures/reference-preview/ in npm pack and enforces docs/app/ module depth <= 2', () => {
        const forbidden = findForbiddenEntries(['test/fixtures/reference-preview/index.json', 'resources/css/src/apps/docs/MainContainer.css']);
        expect(forbidden.map(f => f.path)).toEqual(['test/fixtures/reference-preview/index.json']);

        const docsAppRoot = path.join(repoRoot, 'docs/app'),
              tooDeep     = [];

        const walk = (dir, depth) => {
            for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    walk(full, depth + 1)
                } else if (entry.name.endsWith('.mjs') && depth > 2) {
                    tooDeep.push({depth, file: path.relative(docsAppRoot, full)})
                }
            }
        };

        walk(docsAppRoot, 0);
        expect(tooDeep).toEqual([])
    });

    test('counts default bindings by file across the catalog and examples, with a fallback for unused classes', async () => {
        const cwd  = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-ref-import-')),
              read = id => JSON.parse(fs.readFileSync(path.join(cwd, 'docs/output/classes', id + '.json'), 'utf8'));

        try {
            for (const [file, code] of Object.entries({
                'src/card/Base.mjs' : 'export default class Base {}',
                'src/list/Base.mjs' : 'export default class Base {}',
                'src/Example.mjs'   : "import Base from './card/Base.mjs';",
                'src/_export.mjs'   : "import Card from './card/Base.mjs';",
                'examples/first.mjs': "import Card from '../src/card/Base.mjs';"
            })) {
                fs.mkdirSync(path.dirname(path.join(cwd, file)), {recursive: true});
                fs.writeFileSync(path.join(cwd, file), code)
            }

            await buildReferencePreview({cwd, insideNeo: true});
            expect(read('Neo.card.Base').importName).toBe('Card');
            expect(read('Neo.list.Base').importName).toBe('ListBase')
        } finally {
            fs.rmSync(cwd, {force: true, recursive: true})
        }
    });

    test('resolves mixed-case example directories with canonical disk case and handles missing examples/', async () => {
        const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-ref-preview-case-'));
        try {
            const write = (rel, content) => {
                fs.mkdirSync(path.dirname(path.join(tmpWs, rel)), {recursive: true});
                fs.writeFileSync(path.join(tmpWs, rel), content)
            };

            write('package.json', JSON.stringify({name: 'neo.mjs', version: '14.2.0'}));
            write('src/board/CardEditor.mjs', "class CardEditor { static config = { className: 'Neo.board.CardEditor' } }\nexport default CardEditor;\n");
            write('src/component/wrapper/CesiumJS.mjs', "class CesiumJS { static config = { className: 'Neo.component.wrapper.CesiumJS' } }\nexport default CesiumJS;\n");
            write('src/button/Base.mjs', "class Base { static config = { className: 'Neo.button.Base' } }\nexport default Base;\n");
            write('examples/board/cardEditor/index.html', '<!doctype html>\n');
            write('examples/component/wrapper/cesiumJS/index.html', '<!doctype html>\n');
            write('examples/button/base/index.html', '<!doctype html>\n');

            const withExamplesDir = path.join(tmpWs, 'out-with-examples');
            await buildReferencePreview({
                cwd      : tmpWs,
                files    : ['src/board/CardEditor.mjs', 'src/component/wrapper/CesiumJS.mjs', 'src/button/Base.mjs'],
                insideNeo: true,
                outputDir: withExamplesDir
            });

            const readCls = (dir, id) => JSON.parse(fs.readFileSync(path.join(dir, 'classes', `${id}.json`), 'utf8'));

            const expected = [
                ['Neo.board.CardEditor', 'CardEditor', 'examples/board/cardEditor/index.html'],
                ['Neo.component.wrapper.CesiumJS', 'CesiumJS', 'examples/component/wrapper/cesiumJS/index.html'],
                ['Neo.button.Base', 'Base', 'examples/button/base/index.html']
            ];

            for (const [id, title, canonicalPath] of expected) {
                const record = readCls(withExamplesDir, id);
                expect(record.examples).toMatchObject([{path: canonicalPath, title}]);
                expect(hasExactDiskCase(tmpWs, record.examples[0].path)).toBe(true)
            }

            // Consumer workspace lacking examples/ must generate cleanly with examples: []
            const consumerWs = path.join(tmpWs, 'consumer');
            fs.mkdirSync(path.join(consumerWs, 'node_modules/neo.mjs/src/button'), {recursive: true});
            fs.writeFileSync(path.join(consumerWs, 'package.json'), JSON.stringify({name: 'consumer-app', version: '1.0.0'}));
            fs.writeFileSync(path.join(consumerWs, 'node_modules/neo.mjs/package.json'), JSON.stringify({name: 'neo.mjs', version: '14.2.0'}));
            fs.writeFileSync(
                path.join(consumerWs, 'node_modules/neo.mjs/src/button/Base.mjs'),
                "class Base { static config = { className: 'Neo.button.Base' } }\nexport default Base;\n"
            );

            const noExamplesDir = path.join(tmpWs, 'out-no-examples');
            expect(collectCanonicalExampleIndex(path.join(consumerWs, 'node_modules/neo.mjs')).size).toBe(0);
            await buildReferencePreview({
                cwd      : consumerWs,
                files    : ['node_modules/neo.mjs/src/button/Base.mjs'],
                insideNeo: false,
                outputDir: noExamplesDir
            });
            expect(readCls(noExamplesDir, 'Neo.button.Base').examples).toEqual([])
        } finally {
            fs.rmSync(tmpWs, {force: true, recursive: true})
        }
    });

    test('counts the Engine, its apps and a workspace apart and keeps every class at its position', async () => {
        const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-ref-preview-origin-')),
              write = (rel, content) => {
                  fs.mkdirSync(path.dirname(path.join(tmpWs, rel)), {recursive: true});
                  fs.writeFileSync(path.join(tmpWs, rel), content)
              };

        try {
            write('package.json', JSON.stringify({name: 'consumer-app', version: '1.0.0'}));
            write('node_modules/neo.mjs/package.json', JSON.stringify({name: 'neo.mjs', version: '14.2.0'}));
            write('node_modules/neo.mjs/src/button/Base.mjs', "class Base { static config = { className: 'Neo.button.Base', text: null }\nfocus() {} }\nexport default Base;\n");
            write('node_modules/neo.mjs/apps/portal/view/Hero.mjs', "class Hero { static config = { className: 'Portal.view.Hero' }\nfly() {} }\nexport default Hero;\n");
            write('apps/shop/view/Cart.mjs', "class Cart { static config = { className: 'Shop.view.Cart' }\nadd() {}\nclear() {} }\nexport default Cart;\n");

            const {index} = await buildReferencePreview({
                appNames : ['Portal', 'Shop'],
                cwd      : tmpWs,
                files    : ['node_modules/neo.mjs/src/**/*.mjs', 'node_modules/neo.mjs/apps/**/*.mjs', 'apps/**/*.mjs'],
                insideNeo: false,
                outputDir: path.join(tmpWs, 'out')
            });

            expect(Object.fromEntries(Object.entries(index.counts).map(([origin, {classes, methods}]) => [origin, [classes, methods]])))
                .toEqual({apps: [1, 1], src: [1, 1], workspace: [1, 2]});

            const {entries} = JSON.parse(fs.readFileSync(path.join(tmpWs, 'out/search.json'), 'utf8'));

            expect(entries.filter(entry => entry[1] === 'm').map(entry => `${index.classes[entry[0]].id}#${entry[2]}`))
                .toEqual(['Neo.button.Base#focus', 'Portal.view.Hero#fly', 'Shop.view.Cart#add', 'Shop.view.Cart#clear'])
        } finally {
            fs.rmSync(tmpWs, {force: true, recursive: true})
        }
    });

    test('resolves all 13 live Engine mixed-case example classes and matches exact disk case across examples/', async () => {
        const index = collectCanonicalExampleIndex(repoRoot);
        expect(index.size).toBeGreaterThan(0);

        const nonCanonicalIndexEntries = [...index.values()].filter(rel => !hasExactDiskCase(repoRoot, rel));
        expect(nonCanonicalIndexEntries).toEqual([]);

        const mixedCaseCases = [
            ['Neo.board.CardEditor', 'src/board/CardEditor.mjs', 'examples/board/cardEditor/index.html'],
            ['Neo.button.FloatingAction', 'src/button/FloatingAction.mjs', 'examples/button/floatingAction/index.html'],
            ['Neo.code.LivePreview', 'src/code/LivePreview.mjs', 'examples/code/livePreview/index.html'],
            ['Neo.component.DateSelector', 'src/component/DateSelector.mjs', 'examples/component/dateSelector/index.html'],
            ['Neo.component.GalleryBook', 'src/component/GalleryBook.mjs', 'examples/component/galleryBook/index.html'],
            ['Neo.component.mwc.TextField', 'src/component/mwc/TextField.mjs', 'examples/component/mwc/textField/index.html'],
            ['Neo.component.wrapper.CesiumJS', 'src/component/wrapper/CesiumJS.mjs', 'examples/component/wrapper/cesiumJS/index.html'],
            ['Neo.component.wrapper.GoogleMaps', 'src/component/wrapper/GoogleMaps.mjs', 'examples/component/wrapper/googleMaps/index.html'],
            ['Neo.component.wrapper.MonacoEditor', 'src/component/wrapper/MonacoEditor.mjs', 'examples/component/wrapper/monacoEditor/index.html'],
            ['Neo.component.wrapper.OpenStreetMaps', 'src/component/wrapper/OpenStreetMaps.mjs', 'examples/component/wrapper/openStreetMaps/index.html'],
            ['Neo.date.RangeSelector', 'src/date/RangeSelector.mjs', 'examples/date/rangeSelector/index.html'],
            ['Neo.date.SelectorContainer', 'src/date/SelectorContainer.mjs', 'examples/date/selectorContainer/index.html'],
            ['Neo.form.field.trigger.CopyToClipboard', 'src/form/field/trigger/CopyToClipboard.mjs', 'examples/form/field/trigger/copyToClipboard/index.html']
        ];

        const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-ref-preview-live-case-'));
        try {
            const files = mixedCaseCases.map(([, srcFile]) => srcFile),
                  links = resolveExampleLinks(await catalogOf(repoRoot, files), index, repoRoot);

            await buildReferencePreview({
                cwd      : repoRoot,
                files,
                insideNeo: true,
                outputDir: tmpOut
            });

            for (const [id, , expectedPath] of mixedCaseCases) {
                const name   = id.split('.').at(-1),
                      record = JSON.parse(fs.readFileSync(path.join(tmpOut, 'classes', `${id}.json`), 'utf8'));

                expect(links.get(id)).toMatchObject([{path: expectedPath, title: name}]);
                expect(record.examples).toMatchObject([{path: expectedPath, title: name}]);
                expect(hasExactDiskCase(repoRoot, record.examples[0].path)).toBe(true)
            }
        } finally {
            fs.rmSync(tmpOut, {force: true, recursive: true})
        }
    });

    test('bounds example walk against unreadable subtrees, ancestor symlink cycles, and dangling links while keeping valid aliases', async () => {
        const tmpWs         = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-ref-preview-bounded-')),
              unreadableDir = path.join(tmpWs, 'examples/local-drafts');

        try {
            const write = (rel, content) => {
                fs.mkdirSync(path.dirname(path.join(tmpWs, rel)), {recursive: true});
                fs.writeFileSync(path.join(tmpWs, rel), content)
            };

            write('package.json', JSON.stringify({name: 'neo.mjs', version: '14.2.0'}));
            write('src/button/Split.mjs', "class Split { static config = { className: 'Neo.button.Split' } }\nexport default Split;\n");
            write('examples/button/split/index.html', '<!doctype html>\n');

            // Backlink to parent dir (cycle), upward link enclosing examplesRoot, dangling link, and non-cyclic sibling alias
            fs.symlinkSync('.', path.join(tmpWs, 'examples/button/back'));
            fs.symlinkSync('../..', path.join(tmpWs, 'examples/button/up'));
            fs.symlinkSync('./missing-target', path.join(tmpWs, 'examples/button/dangling'));
            fs.mkdirSync(path.join(tmpWs, 'examples/alias'), {recursive: true});
            fs.symlinkSync('../button/split', path.join(tmpWs, 'examples/alias/splitAlias'));

            // Unreadable optional sibling subtree (POSIX non-root enforces mode 000 -> EACCES)
            fs.mkdirSync(unreadableDir, {recursive: true});
            if (process.platform !== 'win32' && process.getuid?.() !== 0) {
                fs.chmodSync(unreadableDir, 0o000);
                expect(() => fs.readdirSync(unreadableDir)).toThrow(/EACCES|EPERM/)
            }

            const index = collectCanonicalExampleIndex(tmpWs);
            expect([...index.values()]).toEqual([
                'examples/alias/splitAlias/index.html',
                'examples/button/split/index.html'
            ]);

            const outDir = path.join(tmpWs, 'out');
            await buildReferencePreview({
                cwd      : tmpWs,
                files    : ['src/button/Split.mjs'],
                insideNeo: true,
                outputDir: outDir
            });

            const splitRecord = JSON.parse(fs.readFileSync(path.join(outDir, 'classes/Neo.button.Split.json'), 'utf8'));
            expect(splitRecord.examples).toMatchObject([{path: 'examples/button/split/index.html', title: 'Split'}])
        } finally {
            if (fs.existsSync(unreadableDir)) {
                fs.chmodSync(unreadableDir, 0o700)
            }
            fs.rmSync(tmpWs, {force: true, recursive: true})
        }
    });

    test.describe('example links', () => {
        let catalog, exampleIndex, links;

        test.beforeAll(async () => {
            catalog      = await catalogOf(repoRoot, ['src/**/*.mjs', 'docs/app/**/*.mjs']);
            exampleIndex = collectCanonicalExampleIndex(repoRoot);
            links        = resolveExampleLinks(catalog, exampleIndex, repoRoot)
        });

        /**
         * @summary The example links of a temporary Engine folder which holds the given files.
         * @param {Object<String, String>} files Path to content.
         * @returns {Promise<Map<String, Object[]>>}
         */
        async function linksOfFolder(files) {
            const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-ref-preview-links-'));

            try {
                for (const [rel, content] of Object.entries(files)) {
                    fs.mkdirSync(path.dirname(path.join(root, rel)), {recursive: true});
                    fs.writeFileSync(path.join(root, rel), content)
                }

                return resolveExampleLinks(await catalogOf(root, ['src/**/*.mjs']), collectCanonicalExampleIndex(root), root)
            } finally {
                fs.rmSync(root, {force: true, recursive: true})
            }
        }

        test('links the example of a class whose folder has another name', () => {
            const examples = {
                'Neo.board.Container'            : 'examples/board/basic/index.html',
                'Neo.calendar.view.MainContainer': 'examples/calendar/basic/index.html',
                'Neo.container.Panel'            : 'examples/panel/index.html',
                'Neo.container.Viewport'         : 'examples/viewport/index.html',
                'Neo.dashboard.Container'        : 'examples/dashboard/base/index.html',
                'Neo.dialog.Base'                : 'examples/dialog/index.html',
                'Neo.gantt.Container'            : 'examples/gantt/basic/index.html',
                'Neo.plugin.Popover'             : 'examples/popover/index.html',
                'Neo.scheduler.Container'        : 'examples/scheduler/basic/index.html',
                'Neo.state.Provider'             : 'examples/stateProvider/inline/index.html',
                'Neo.toolbar.Base'               : 'examples/toolbar/application/index.html',
                'Neo.tooltip.Base'               : 'examples/tooltip/index.html',
                'Neo.tree.List'                  : 'examples/tree/index.html'
            };

            for (const [id, path] of Object.entries(examples)) {
                const entry = links.get(id)?.find(link => link.path === path);

                expect(entry, id).toBeDefined();
                expect(entry, id).not.toHaveProperty('of')
            }
        });

        test('keeps the example of the class\'s own name as its first link', () => {
            const named = [...catalog.values()].flatMap(cls => {
                const example = cls.id.startsWith('Neo.') && exampleIndex.get(`examples/${cls.id.slice(4).replaceAll('.', '/').toLowerCase()}/index.html`);

                return example ? [{example, id: cls.id}] : []
            });

            expect(named.length).toBeGreaterThan(50);

            for (const {example, id} of named) {
                expect(links.get(id)?.[0].path, id).toBe(example)
            }
        });

        test('lists the example of the class\'s own name first, or else its basic one, and the others by path', () => {
            const firsts = {
                'Neo.grid.Container'     : 'examples/grid/container/index.html',
                'Neo.scheduler.Container': 'examples/scheduler/basic/index.html'
            };

            for (const [id, path] of Object.entries(firsts)) {
                const [first, ...others] = links.get(id).map(entry => entry.path);

                expect(first).toBe(path);
                expect(others.length).toBeGreaterThan(1);
                expect(others).toEqual([...others].sort())
            }
        });

        test('shows a part the example of the class which builds it and says whose it is', () => {
            expect(links.get('Neo.grid.Row')).toMatchObject([{path: 'examples/grid/container/index.html', title: 'Container', of: 'Neo.grid.Container'}]);
            expect(links.get('Neo.tab.header.Button')).toMatchObject([{path: 'examples/tab/container/index.html', title: 'Container', of: 'Neo.tab.Container'}])
        });

        test('shows a component without an example the one which uses it', () => {
            expect(links.get('Neo.dashboard.Panel')).toMatchObject([{path: 'examples/dashboard/sortable/index.html', title: 'Sortable', of: 'Neo.dashboard.Container'}])
        });

        test('takes no example for the container which holds its subject', () => {
            expect(links.get('Neo.container.Base').map(entry => entry.path)).toEqual(['examples/container/base/index.html'])
        });

        test('links only the component which has an example', async () => {
            const button      = name => `class ${name} { static config = { className: 'Neo.button.${name}' } }\nexport default ${name};\n`,
                  folderLinks = await linksOfFolder({
                      'src/button/WithExample.mjs'            : button('WithExample'),
                      'src/button/WithoutExample.mjs'         : button('WithoutExample'),
                      'examples/button/withExample/index.html': '<!doctype html>\n'
                  });

            expect(folderLinks.get('Neo.button.WithExample')).toMatchObject([{path: 'examples/button/withExample/index.html'}]);
            expect(folderLinks.has('Neo.button.WithoutExample')).toBe(false)
        });

        test('links each selection control to its own runnable workbench', () => {
            expect(links.get('Neo.button.Segmented')).toMatchObject([{path: 'examples/button/segmented/index.html', module: 'Neo.button.Segmented'}]);
            expect(links.get('Neo.list.ValuePicker')).toMatchObject([{path: 'examples/list/valuePicker/index.html', module: 'Neo.list.ValuePicker'}])
        });

        test('gives the two base classes which every example uses no link', () => {
            expect(links.has('Neo.component.Base')).toBe(false);
            expect(links.has('Neo.controller.Component')).toBe(false)
        });

        test('names the view, the mounted class and the controls of the button workbench in its order', () => {
            const [{configs, ...example}, ...others] = links.get('Neo.button.Base'),
                  control                            = name => configs.find(config => config.name === name);

            expect(others).toEqual([]);
            expect(example).toEqual({
                path  : 'examples/button/base/index.html',
                title : 'Base',
                view  : 'Neo.examples.button.base.MainContainer',
                module: 'Neo.button.Base'
            });

            expect(configs.map(config => config.name)).toEqual(['badgePosition', 'badgeText', 'disabled', 'height', 'iconCls',
                'iconColor', 'iconPosition', 'rippleEffectDuration', 'text', 'tone', 'tooltip', 'ui', 'useRippleEffect', 'width']);

            expect(control('iconPosition')).toEqual({name: 'iconPosition', control: 'Radio', options: ['start', 'end', 'top', 'bottom']});
            expect(control('height')).toEqual({name: 'height', control: 'NumberField', min: 30, max: 300, step: 5});
            expect(control('ui')).toEqual({name: 'ui', control: 'ComboBox', options: ['primary', 'secondary', 'tertiary']})
        });

        test('says what an example needs from the window of a class page', () => {
            const stageOf = id => (({needs, view}) => ({needs, view}))(links.get(id)[0]);

            expect(stageOf('Neo.dialog.Base')).toEqual({needs: undefined, view: 'Neo.examples.dialog.MainContainer'});
            expect(stageOf('Neo.component.Toast')).toEqual({needs: ['HighlightJS'], view: 'Neo.examples.component.toast.MainContainer'});
            expect(stageOf('Neo.component.Canvas').needs).toEqual(['useCanvasWorker']);
            expect(stageOf('Neo.worker.Task').needs).toEqual(['useTaskWorker']);
            // A part shows the same example
            expect(stageOf('Neo.gantt.Body')).toEqual(stageOf('Neo.gantt.Container'))
        });

        test('names no view for an example which needs a page of its own', () => {
            const needOwnPage = {
                'Neo.component.GalleryBook': 'writes its page into the address',
                'Neo.data.Pipeline'        : 'has the data worker load a module from its own project',
                'Neo.remotes.Api'          : 'reads an API file of its own',
                'Neo.toolbar.Breadcrumb'   : 'follows the address',
                'Neo.toolbar.Navigation'   : 'writes its route into the address',
                'Neo.toolbar.Paging'       : 'reads an API file of its own'
            };

            for (const [id, reason] of Object.entries(needOwnPage)) {
                expect(links.get(id)[0].path, id).toBeDefined();
                expect(links.get(id)[0].view, `${id} ${reason}`).toBeUndefined()
            }
        });

        test('finds a class by the last folder and takes the title from its words', () => {
            expect(links.get('Neo.list.plugin.PullToRefresh')).toMatchObject([{path: 'examples/list/pullToRefresh/index.html', title: 'Pull to refresh'}])
        });

        test('finds a class by the package and name which one folder spells', () => {
            const paths = links.get('Neo.state.Provider').map(entry => entry.path);

            expect(paths.length).toBeGreaterThan(1);
            expect(paths.filter(path => !path.startsWith('examples/stateProvider/'))).toEqual([])
        });

        test('does not take the container a workbench puts its subject into for the subject', () => {
            const wrapped = [...links].flatMap(([id, entries]) => entries
                .filter(({module, path}) => module === 'Neo.container.Base' && !path.startsWith('examples/container/'))
                .map(({path}) => `${id}: ${path}`));

            expect(wrapped).toEqual([]);
            expect(links.get('Neo.component.Timer')).toEqual([{
                path : 'examples/component/timer/index.html',
                title: 'Timer',
                view : 'Neo.examples.component.timer.MainContainer'
            }])
        });

        test('gives the same links whatever order the classes arrive in', () => {
            const reversed = resolveExampleLinks(new Map([...catalog].reverse()), exampleIndex, repoRoot);

            expect(Object.fromEntries(reversed)).toEqual(Object.fromEntries(links))
        });

        test('follows a workbench through its own subclass to the Engine class it mounts, and reads only literals', async () => {
            const folderLinks = await linksOfFolder({
                'src/list/Base.mjs'                    : "class Base { static config = { className: 'Neo.list.Base' } }\nexport default Base;\n",
                'examples/list/tiles/index.html'       : '<!doctype html>\n',
                'examples/list/tiles/app.mjs'          : "import MainContainer from './MainContainer.mjs';\nNeo.app({mainView: MainContainer});\n",
                'examples/list/tiles/List.mjs'         : "import Base from '../../../src/list/Base.mjs';\nclass List extends Base {}\nexport default List;\n",
                'examples/list/tiles/MainContainer.mjs': [
                    "import ConfigurationViewport from '../../ConfigurationViewport.mjs';",
                    "import List from './List.mjs';",
                    'class MainContainer extends ConfigurationViewport {',
                    "    static config = {className: 'Neo.examples.list.tiles.MainContainer'}",
                    '    createConfigurationComponents() { return [',
                    "        {module: NumberField, listeners: {change: this.onConfigChange.bind(this, 'left')}, maxValue: 0, minValue: -50, stepSize: -step},",
                    "        {module: Radio, listeners: {change: this.onRadioChange.bind(this, 'itemWidth', null)}},",
                    "        {module: Radio, listeners: {change: this.onRadioChange.bind(this, 'itemWidth', 100)}},",
                    "        ...tones.map(tone => ({module: Radio, listeners: {change: this.onRadioChange.bind(this, 'tone', tone)}}))",
                    '    ] }',
                    '    createExampleComponent() { return Neo.create(List, {}) }',
                    '}',
                    'export default MainContainer;'
                ].join('\n')
            });

            expect(folderLinks.get('Neo.list.Base')).toEqual([{
                path   : 'examples/list/tiles/index.html',
                title  : 'Tiles',
                view   : 'Neo.examples.list.tiles.MainContainer',
                module : 'Neo.list.Base',
                configs: [
                    {name: 'left', control: 'NumberField', min: -50, max: 0},
                    {name: 'itemWidth', control: 'Radio', options: [null, 100]},
                    {name: 'tone', control: 'Radio'}
                ]
            }])
        });

        test('takes the component and the controls which a workbench inherits, without the ones it leaves out', async () => {
            const field     = name => `class ${name} { static config = { className: 'Neo.form.field.${name}' } }\nexport default ${name};\n`,
                  app       = "import MainContainer from './MainContainer.mjs';\nNeo.app({mainView: MainContainer});\n",
                  workbench = (name, controls = '') => [
                      "import Workbench from '../Workbench.mjs';",
                      `import ${name} from '../../../../src/form/field/${name}.mjs';`,
                      `class MainContainer extends Workbench { static config = {field: {module: ${name}}}`,
                      controls,
                      '}\nexport default MainContainer;'
                  ].join('\n'),
                  folderLinks = await linksOfFolder({
                      'src/form/field/Range.mjs'                   : field('Range'),
                      'src/form/field/Text.mjs'                    : field('Text'),
                      'examples/form/field/range/index.html'       : '<!doctype html>\n',
                      'examples/form/field/range/app.mjs'          : app,
                      'examples/form/field/range/MainContainer.mjs': workbench('Range', [
                          "createConfigurationComponents() { return [...super.createConfigurationComponents()",
                          "    .filter(control => !['clearable'].includes(control.labelText)),",
                          "    {module: NumberField, listeners: {change: this.onConfigChange.bind(this, 'minValue')}}] }"
                      ].join('\n')),
                      'examples/form/field/text/index.html'       : '<!doctype html>\n',
                      'examples/form/field/text/app.mjs'          : app,
                      'examples/form/field/text/MainContainer.mjs': workbench('Text'),
                      'examples/form/field/Workbench.mjs'         : [
                          "import ConfigurationViewport from '../../ConfigurationViewport.mjs';",
                          'class Workbench extends ConfigurationViewport {',
                          '    createConfigurationComponents() { return [',
                          "        ...['left', 'top'].map((side, index) => ({module: Radio, listeners: {change: this.onRadioChange.bind(this, 'labelPosition', side)}})),",
                          "        ...[['a', 1]].map(([name, minValue]) => ({module: NumberField, listeners: {change: this.onConfigChange.bind(this, name)}, minValue})),",
                          "        {module: NumberField, listeners: {change: this.onConfigChange.bind(this, 'width')}, maxValue: 500, minValue: 150},",
                          "        ...['clearable', 'required'].map(config => ({module: CheckBox, listeners: {change: this.onConfigChange.bind(this, config)}}))",
                          '    ] }',
                          '    createExampleComponent() { return Neo.clone(this.field) }',
                          '}\nexport default Workbench;'
                      ].join('\n')
                  }),
                  configs     = [
                      {name: 'labelPosition', control: 'Radio', options: ['left', 'top']},
                      {name: 'width', control: 'NumberField', min: 150, max: 500},
                      {name: 'clearable', control: 'CheckBox'},
                      {name: 'required', control: 'CheckBox'}
                  ];

            expect(folderLinks.get('Neo.form.field.Text')).toMatchObject([{module: 'Neo.form.field.Text', configs}]);
            expect(folderLinks.get('Neo.form.field.Range')).toMatchObject([{
                module : 'Neo.form.field.Range',
                configs: [...configs.filter(({name}) => name !== 'clearable'), {name: 'minValue', control: 'NumberField'}]
            }]);

            // A workbench with controls of its own shows none of the inherited ones, so no config comes twice
            for (const {configs = [], path} of [...links.values()].flat()) {
                expect(new Set(configs.map(({name}) => name)).size, path).toBe(configs.length)
            }
        });

        test('finds the class which builds a part through an _export module, but not through a parent or a comment', async () => {
            const component = name => `import Abstract from '../component/Abstract.mjs';\n` +
                      `class ${name} extends Abstract { static config = { className: 'Neo.panel.${name}' } }\nexport default ${name};\n`,
                  folderLinks = await linksOfFolder({
                      'src/component/Abstract.mjs': "class Abstract { static config = { className: 'Neo.component.Abstract' } }\nexport default Abstract;\n",
                      'src/panel/Header.mjs'      : component('Header'),
                      'src/panel/Title.mjs'       : component('Title'),
                      'src/panel/Tool.mjs'        : component('Tool'),
                      'src/panel/_export.mjs'     : "import Header from './Header.mjs';\nexport {Header};\n",
                      'src/panel/Container.mjs'   : [
                          "import Tool from './Tool.mjs';",
                          "import {Header} from './_export.mjs';",
                          '/**',
                          " * import Title from './Title.mjs';",
                          ' */',
                          "class Container extends Tool { static config = { className: 'Neo.panel.Container' } }",
                          'export default Container;'
                      ].join('\n'),
                      'examples/panel/container/index.html': '<!doctype html>\n'
                  });

            expect(folderLinks.get('Neo.panel.Header')).toEqual([{path: 'examples/panel/container/index.html', title: 'Container', of: 'Neo.panel.Container'}]);
            expect(folderLinks.has('Neo.panel.Tool')).toBe(false);
            expect(folderLinks.has('Neo.panel.Title')).toBe(false)
        });

        test('keeps linking when an example module does not parse', async () => {
            const folderLinks = await linksOfFolder({
                'src/list/Base.mjs'            : "class Base { static config = { className: 'Neo.list.Base' } }\nexport default Base;\n",
                'examples/list/base/index.html': '<!doctype html>\n',
                'examples/list/base/app.mjs'   : 'class {\n'
            });

            expect(folderLinks.get('Neo.list.Base')).toEqual([{path: 'examples/list/base/index.html', title: 'Base'}])
        });
    });

    test('fails closed when reference output exceeds maxOutputBytes budget and leaves no partial directory behind', async () => {
        const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-ref-budget-')),
              tmpOut     = path.join(scratchDir, 'out');

        try {
            await expect(buildReferencePreview({
                cwd           : repoRoot,
                files         : ['src/core/Base.mjs', 'src/button/Base.mjs'],
                insideNeo     : true,
                maxOutputBytes: 100,
                outputDir     : tmpOut
            })).rejects.toThrow(/exceeds the .* MB budget/);

            expect(fs.existsSync(tmpOut)).toBe(false);
            expect(fs.readdirSync(scratchDir).filter(n => n.includes('.docs-output-tmp-'))).toEqual([])
        } finally {
            fs.rmSync(scratchDir, {force: true, recursive: true})
        }
    });

    test('keeps the budget rejection the only fault when a failing extra write is staged with it, and the last good output survives', async () => {
        const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-ref-budget-race-')),
              tmpOut     = path.join(scratchDir, 'out'),
              unhandled  = [];

        const onUnhandled = error => unhandled.push(error);
        process.on('unhandledRejection', onUnhandled);

        try {
            await buildReferencePreview({
                cwd       : repoRoot,
                files     : ['src/core/Base.mjs'],
                extraFiles: {'keep.json': '{}'},
                insideNeo : true,
                outputDir : tmpOut
            });
            expect(JSON.parse(fs.readFileSync(path.join(tmpOut, 'keep.json'), 'utf8'))).toEqual({});

            // Combined fault: oversized output AND a write whose target directory does not exist.
            // The budget must reject before any write starts, so the failing write is never observed
            // racing the staging cleanup as an unhandled rejection.
            await expect(buildReferencePreview({
                cwd           : repoRoot,
                files         : ['src/core/Base.mjs'],
                extraFiles    : {'missing/extra.json': '{}'},
                insideNeo     : true,
                maxOutputBytes: 100,
                outputDir     : tmpOut
            })).rejects.toThrow(/exceeds the .* MB budget/);

            for (let i = 0; i < 5; i++) {
                await new Promise(resolve => setImmediate(resolve))
            }

            expect(unhandled).toEqual([]);
            expect(fs.existsSync(path.join(tmpOut, 'keep.json'))).toBe(true);
            expect(fs.readdirSync(scratchDir).filter(n => n.includes('.docs-output-tmp-'))).toEqual([])
        } finally {
            process.off('unhandledRejection', onUnhandled);
            fs.rmSync(scratchDir, {force: true, recursive: true})
        }
    });

    test('surfaces an in-budget extra-file write failure after sibling writes settle and leaves no partial output', async () => {
        const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-ref-write-fail-')),
              tmpOut     = path.join(scratchDir, 'out'),
              unhandled  = [];

        const onUnhandled = error => unhandled.push(error);
        process.on('unhandledRejection', onUnhandled);

        try {
            await expect(buildReferencePreview({
                cwd       : repoRoot,
                files     : ['src/core/Base.mjs'],
                extraFiles: {'missing/extra.json': '{}'},
                insideNeo : true,
                outputDir : tmpOut
            })).rejects.toMatchObject({code: 'ENOENT'});

            for (let i = 0; i < 5; i++) {
                await new Promise(resolve => setImmediate(resolve))
            }

            expect(unhandled).toEqual([]);
            expect(fs.existsSync(tmpOut)).toBe(false);
            expect(fs.readdirSync(scratchDir).filter(n => n.includes('.docs-output-tmp-'))).toEqual([])
        } finally {
            process.off('unhandledRejection', onUnhandled);
            fs.rmSync(scratchDir, {force: true, recursive: true})
        }
    });

    test('stages an asynchronous extraFiles factory result alongside the manifest', async () => {
        const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-ref-extra-factory-')),
              tmpOut     = path.join(scratchDir, 'out');

        try {
            const result = await buildReferencePreview({
                cwd       : repoRoot,
                files     : ['src/core/Base.mjs'],
                extraFiles: async ({catalog, resolvedFiles}) => ({
                    'files-count.json'    : {count: resolvedFiles.size},
                    'hierarchy-roots.json': {roots: catalog.size}
                }),
                insideNeo: true,
                outputDir: tmpOut
            });

            expect(JSON.parse(fs.readFileSync(path.join(tmpOut, 'hierarchy-roots.json'), 'utf8'))).toEqual({roots: 1});
            expect(JSON.parse(fs.readFileSync(path.join(tmpOut, 'files-count.json'), 'utf8'))).toEqual({count: 1});
            expect(result.totalBytes).toBeGreaterThan(0);
            expect(fs.readdirSync(scratchDir).filter(n => n.includes('.docs-output-tmp-'))).toEqual([])
        } finally {
            fs.rmSync(scratchDir, {force: true, recursive: true})
        }
    });

    test('writeSourceRevisionFile writes verifiable .neo-source-revision.json resilient to neomjs/pages isGitHubPages toggle', () => {
        const tmpWs     = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-write-source-rev-')),
              engineDir = path.join(tmpWs, 'node_modules/neo.mjs'),
              validSha  = 'abcdef0123456789abcdef0123456789abcdef01';

        try {
            fs.mkdirSync(path.join(engineDir, 'src/core'), {recursive: true});
            fs.writeFileSync(path.join(tmpWs, 'package.json'), JSON.stringify({name: 'pages-consumer', version: '1.0.0'}));
            fs.writeFileSync(path.join(engineDir, 'package.json'), JSON.stringify({name: 'neo.mjs', version: '14.3.0'}));
            fs.writeFileSync(path.join(engineDir, 'src/DefaultConfig.mjs'), 'export default {isGitHubPages: false, environment: "production"};\n');
            fs.writeFileSync(path.join(engineDir, 'src/core/Base.mjs'), 'class Base {}\nexport default Base;\n');

            const written = writeSourceRevisionFile({commit: validSha, engineRoot: engineDir});
            expect(fs.existsSync(path.join(engineDir, '.neo-source-revision.json'))).toBe(true);
            expect(written.commit).toBe(validSha);
            expect(written.packageDigest).toMatch(/^sha256:[0-9a-f]{64}$/);

            // Direct consumer verification succeeds
            expect(resolveSourceRevision({cwd: tmpWs, env: {}, insideNeo: false})).toMatchObject({
                commit       : validSha,
                packageDigest: written.packageDigest,
                source       : 'staged-provenance',
                status       : 'verified'
            });

            // neomjs/pages Step 5 flips only `isGitHubPages: false -> true`; provenance MUST stay verified
            fs.writeFileSync(path.join(engineDir, 'src/DefaultConfig.mjs'), 'export default {isGitHubPages: true, environment: "production"};\n');
            expect(resolveSourceRevision({cwd: tmpWs, env: {}, insideNeo: false})).toMatchObject({
                commit: validSha,
                source: 'staged-provenance',
                status: 'verified'
            });

            // Any other edit in DefaultConfig.mjs MUST fail closed
            fs.writeFileSync(path.join(engineDir, 'src/DefaultConfig.mjs'), 'export default {isGitHubPages: true, environment: "tampered"};\n');
            expect(resolveSourceRevision({cwd: tmpWs, env: {}, insideNeo: false}).status).toBe('unverified');

            // Verify .npmignore keeps /.neo-source-revision.json packable and npm-publish.yml writes it
            const npmIgnore = fs.readFileSync(path.join(repoRoot, '.npmignore'), 'utf8'),
                  publishWf = fs.readFileSync(path.join(repoRoot, '.github/workflows/npm-publish.yml'), 'utf8');
            expect(npmIgnore).toContain('!/.neo-source-revision.json');
            expect(publishWf).toContain('node buildScripts/docs/referencePreview/sourceRevision.mjs --write')
        } finally {
            fs.rmSync(tmpWs, {force: true, recursive: true})
        }
    });

    test('preserves inline defaults containing spaces, nested braces/brackets, and constructors without leaking into descriptions', () => {
        const cases = [
            {raw: '_vdom={cn: []}',                  name: '_vdom',         defaultValue: '{cn: []}',             description: ''},
            {raw: "_vdom={tag: 'canvas'}",           name: '_vdom',         defaultValue: "{tag: 'canvas'}",      description: ''},
            {raw: 'minimap={enabled: false}',        name: 'minimap',       defaultValue: '{enabled: false}',     description: ''},
            {raw: "cls=['a', 'b'] CSS classes",      name: 'cls',           defaultValue: "['a', 'b']",           description: 'CSS classes'},
            {raw: "greeting='hello world' Greeting", name: 'greeting',      defaultValue: "'hello world'",        description: 'Greeting'},
            {raw: 'queuedEffects=new Set()',         name: 'queuedEffects', defaultValue: 'new Set()',            description: ''},
            {raw: '[pair=[1, 2]] Coordinate pair',   name: 'pair',          defaultValue: '[1, 2]',               description: 'Coordinate pair'}
        ];

        for (const item of cases) {
            expect(parseMemberDeclaration(item.raw), item.raw).toMatchObject({
                defaultValue: item.defaultValue,
                description : item.description,
                name        : item.name
            })
        }

        const parsed = parseJsdocComment({
            end  : 80,
            loc  : {start: {line: 143}},
            start: 0,
            type : 'Block',
            value: '*\n * @member {Object} _vdom={cn: []}\n '
        });
        expect(parsed.memberName).toBe('_vdom');
        expect(parsed.memberDefault).toBe('{cn: []}');
        expect(parsed.description).toBe('')
    });

    test('closes defineComponent, non-class @class/module:Neo.config, multi-class helper, and duplicate childapp className gaps', async () => {
        const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-ref-gaps-'));

        try {
            const files = [
                'src/core/Base.mjs',
                'src/container/Viewport.mjs',
                'src/functional/component/Base.mjs',
                'src/core/EffectManager.mjs',
                'src/vdom/util/StringFromVnode.mjs',
                'src/DefaultConfig.mjs',
                'src/Neo.mjs',
                'src/main/addon/EventSimulator.mjs',
                'apps/email/view/ComposeView.mjs',
                'apps/email/view/DetailView.mjs',
                'apps/email/view/MainView.mjs',
                'apps/legit/childapps/preview/MainContainer.mjs',
                'apps/portal/childapps/preview/MainContainer.mjs'
            ];

            const result = await buildReferencePreview({
                appNames : ['Email', 'Legit', 'Portal'],
                cwd      : repoRoot,
                files,
                insideNeo: true,
                outputDir: tmpOut
            });

            const readCls = id => JSON.parse(fs.readFileSync(path.join(tmpOut, 'classes', `${id}.json`), 'utf8'));

            // Gap 1: defineComponent(...) functional components
            for (const id of ['Email.view.ComposeView', 'Email.view.DetailView', 'Email.view.MainView']) {
                const cls = readCls(id);
                expect(cls.parent).toBe('Neo.functional.component.Base');
                expect(cls.members.some(m => m.kind === 'method' && m.name === 'createVdom')).toBe(true)
            }

            // Gap 2: core non-class @class singletons + module:Neo.config + @module Neo
            const effectMgr = readCls('Neo.core.EffectManager');
            expect(effectMgr.singleton).toBe(true);
            expect(effectMgr.members.some(m => m.kind === 'method' && m.name === 'addDependency')).toBe(true);
            expect(effectMgr.members.some(m => m.kind === 'getter' && m.name === 'isTrackingPaused')).toBe(true);

            const stringFromVnode = readCls('Neo.vdom.util.StringFromVnode');
            expect(stringFromVnode.singleton).toBe(true);
            expect(stringFromVnode.members.some(m => m.kind === 'method' && m.name === 'create')).toBe(true);

            const neoConfig = readCls('Neo.config');
            expect(neoConfig.isModule).toBe(true);
            expect(neoConfig.members.some(m => m.name === 'applyBodyCls' && m.type === 'Boolean')).toBe(true);
            expect(neoConfig.members.some(m => m.name === 'resourcesPath')).toBe(true);
            expect(neoConfig.members.some(m => m.name === 'cesiumJsToken')).toBe(true);

            const neoModule = readCls('Neo');
            expect(neoModule.isModule).toBe(true);
            expect(neoModule.members.some(m => m.kind === 'method' && m.name === 'setupClass')).toBe(true);

            // Multi-class file: unexported DriveAbort must not overwrite Neo.main.addon.EventSimulator
            const eventSim = readCls('Neo.main.addon.EventSimulator');
            expect(eventSim.diagnostics.some(d => d.code === 'duplicateClassName')).toBe(false);
            expect(eventSim.parent).toBe('Neo.main.addon.Base');

            // Gap 3: duplicate childapp LivePreview.MainContainer disambiguated with diagnostic
            const legitPreview  = readCls('Legit.childapps.preview.MainContainer'),
                  portalPreview = readCls('Portal.childapps.preview.MainContainer');
            expect(legitPreview.declaredClassName).toBe('LivePreview.MainContainer');
            expect(portalPreview.declaredClassName).toBe('LivePreview.MainContainer');
            expect(legitPreview.diagnostics.some(d => d.code === 'duplicateClassName')).toBe(true);
            expect(portalPreview.diagnostics.some(d => d.code === 'duplicateClassName')).toBe(true);

            // Native class-hierarchy.json omits @module entries, includes classes + singletons + defineComponent + alias
            const hierarchy = await generateClassHierarchy({
                appNames       : ['Email', 'Legit', 'Portal'],
                cwd            : repoRoot,
                existingClasses: result.rawClasses,
                existingFiles  : result.resolvedFiles,
                files,
                insideNeo      : true
            });
            expect(hierarchy['Neo']).toBeUndefined();
            expect(hierarchy['Neo.config']).toBeUndefined();
            expect(hierarchy['Neo.core.EffectManager']).toBeNull();
            expect(hierarchy['Neo.vdom.util.StringFromVnode']).toBeNull();
            expect(hierarchy['Email.view.MainView']).toBe('Neo.functional.component.Base');
            expect(hierarchy['LivePreview.MainContainer']).toBe('Neo.container.Viewport');
            expect(hierarchy['Legit.childapps.preview.MainContainer']).toBe('Neo.container.Viewport');
            expect(hierarchy['Portal.childapps.preview.MainContainer']).toBe('Neo.container.Viewport')
        } finally {
            fs.rmSync(tmpOut, {force: true, recursive: true})
        }
    });

    test('resolveClassCatalog and generateClassHierarchy canonicalize imported parents independent of configured appNames', async () => {
        const files = [
            'apps/webdesktop/view/apps/Reports.mjs',
            'apps/webdesktop/view/apps/GlassGrid.mjs',
            'src/grid/Container.mjs'
        ];

        for (const appNames of [['Docs', 'Portal'], ['WebDesktop']]) {
            const {rawClasses} = await extractWorkspaceClasses({
                appNames,
                cwd     : repoRoot,
                files,
                isEngine: true
            });
            const catalog   = resolveClassCatalog(rawClasses),
                  reports   = catalog.get('WebDesktop.view.apps.Reports'),
                  hierarchy = await generateClassHierarchy({
                      appNames,
                      cwd      : repoRoot,
                      files,
                      insideNeo: true
                  });

            expect(reports?.parent, `parent with appNames=${JSON.stringify(appNames)}`).toBe('WebDesktop.view.apps.GlassGrid');
            expect(reports?.parentState, `parentState with appNames=${JSON.stringify(appNames)}`).toBe('resolved');
            expect(reports?.ancestors, `ancestors with appNames=${JSON.stringify(appNames)}`).toEqual([
                'WebDesktop.view.apps.GlassGrid',
                'Neo.grid.Container'
            ]);
            expect(hierarchy['WebDesktop.view.apps.Reports'], `hierarchy with appNames=${JSON.stringify(appNames)}`).toBe('WebDesktop.view.apps.GlassGrid')
        }
    })

    test('the catalog has an entry for every event of the classes an application uses', async () => {
        const {rawClasses} = await extractWorkspaceClasses({cwd: repoRoot, files: ['src/**/*.mjs'], isEngine: true}),
              catalog      = resolveClassCatalog(rawClasses),
              examples     = collectCanonicalExampleIndex(repoRoot),
              hasExample   = id => examples.has(`examples/${id.slice(4).toLowerCase().replaceAll('.', '/')}/index.html`),
              // Besides the classes with an example of their own, ids without "Neo."
              more         = new Set(('app.SharedCanvas code.LivePreview component.Canvas component.DateSelector ' +
                  'component.GalleryBook component.Slider component.mwc.TextField component.wrapper.GoogleMaps ' +
                  'component.wrapper.MonacoEditor component.wrapper.OpenStreetMaps dashboard.Container ' +
                  'dashboard.dock.Workspace data.Pipeline date.RangeSelector date.SelectorContainer form.field.Base ' +
                  'form.field.ComboBox grid.Container layout.Card list.plugin.PullToRefresh sheet.Base tooltip.Base ' +
                  'worker.Base').split(' ').map(id => `Neo.${id}`)),
              // Fired on the instance itself, the last two through a helper of Slider and Pipeline. An event which a
              // class fires on another component belongs to that component
              fireCall     = /\b(?:this|me)\.(?:fire(?:\?\.)?\(\s*|fireDragEvent\(\{eventName: |publishPipelineEvent\()'(\w+)'/g,
              firedIn      = srcPath => [...fs.readFileSync(path.join(repoRoot, srcPath), 'utf8')
                  .replace(/^\s*(?:\/\*|\*|\/\/).*$/gm, '').matchAll(fireCall)].map(match => match[1]),
              missing      = new Set();

        for (const cls of catalog.values()) {
            if (!hasExample(cls.id) && !more.has(cls.id)) continue;

            const known = new Set(cls.events.map(event => event.name));

            for (const id of [cls.id, ...cls.ancestors, ...cls.mixins.map(mixin => mixin.classId)]) {
                const record = catalog.get(id);
                record && firedIn(record.srcPath).forEach(name => known.has(name) || missing.add(`${cls.id}: ${name}`))
            }
        }

        expect([...missing]).toEqual([])
    })
});
