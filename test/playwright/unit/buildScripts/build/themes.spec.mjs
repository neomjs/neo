import {test, expect}             from '@playwright/test';
import {execFileSync, spawnSync}  from 'node:child_process';
import fs                         from 'node:fs';
import os                         from 'node:os';
import path                       from 'node:path';
import {fileURLToPath}            from 'node:url';
import {
    inspectThemeWatcherAssets,
    reconcileThemeStructure
}                                 from '../../../../../buildScripts/helpers/watchThemes.mjs';
import {compileThemeHookManifest} from '../../../../../buildScripts/util/themeHookManifest.mjs';

const
    __filename = fileURLToPath(import.meta.url),
    __dirname  = path.dirname(__filename),
    scriptPath = path.resolve(__dirname, '../../../../../buildScripts/build/themes.mjs');

/**
 * build-themes theme-map regeneration: a full build reseeds the map from the effective source
 * tree — deletions and renames land on the next build — instead of merging the previous artifact
 * (create-only insertion made deleted skins permanent fossils, re-inherited on every rebuild). The
 * one preserved merge is the workspace overlay: the ENGINE's map still seeds a workspace build, so
 * engine components stay resolvable. Fixtures run the real CLI against a minimal tmp tree, so the
 * pin covers the shipped path rather than a re-implementation of it.
 */
test.describe('build-themes theme-map regeneration (#17222)', () => {
    let root;

    test.afterEach(() => {
        fs.rmSync(root, {recursive: true, force: true});
    });

    const writeSource = (base, rel) => {
        const filePath = path.join(base, 'resources/css/src', rel);
        fs.mkdirSync(path.dirname(filePath), {recursive: true});
        fs.writeFileSync(filePath, '.x { color: red; }\n', 'utf8');
    };

    // execFileSync (not execSync): node is spawned directly with an argv array — no shell, so the
    // absolute scriptPath can never be interpolated into a shell command (CodeQL-clean).
    const runBuild = (cwd, mode='dev', target='all') => execFileSync('node', [scriptPath, '-n', '-e', mode, '-t', target], {cwd, encoding: 'utf8', stdio: 'pipe'});

    const readMap = (cwd) => JSON.parse(fs.readFileSync(path.join(cwd, 'resources/theme-map.json'), 'utf8'));

    const mapKeys = (map) => {
        const keys = [];
        const walk = (node, prefix) => {
            for (const [key, value] of Object.entries(node)) {
                if (Array.isArray(value)) {
                    keys.push(prefix + key);
                } else {
                    walk(value, prefix + key + '.');
                }
            }
        };
        walk(map, '');
        return keys;
    };

    test('a full build reseeds from the effective source tree — a fossil key from the previous map is gone (AC1)', () => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-themes-seed-'));
        fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
            bugs   : {url: 'https://example.invalid'},
            name   : 'neo.mjs-fixture',
            version: '1.0.0'
        }));
        writeSource(root, 'apps/demo/Widget.css');

        // The previous artifact carries a fossil: a key whose source file no longer exists.
        fs.writeFileSync(path.join(root, 'resources/theme-map.json'), JSON.stringify({apps: {demo: {Fossil: ['src']}}}));

        runBuild(root);

        const keys = mapKeys(readMap(root));
        expect(keys).toContain('apps.demo.Widget');      // the real tree lands
        expect(keys).not.toContain('apps.demo.Fossil');  // the fossil does not survive a fresh build
    });

    test('a workspace build still seeds from the ENGINE map, but never from its own previous output (AC2)', () => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-themes-workspace-'));
        fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
            bugs   : {url: 'https://example.invalid'},
            name   : 'demo-workspace',
            version: '1.0.0'
        }));
        writeSource(root, 'apps/demo/Widget.css');

        // The engine ships a built map; the workspace's own previous output carries a fossil.
        const engineResources = path.join(root, 'node_modules/neo.mjs/resources');
        fs.mkdirSync(engineResources, {recursive: true});
        fs.writeFileSync(path.join(engineResources, 'theme-map.json'), JSON.stringify({Neo: {button: {Base: ['src']}}}));
        fs.writeFileSync(path.join(root, 'resources/theme-map.json'), JSON.stringify({apps: {demo: {Fossil: ['src']}}}));

        runBuild(root);

        const keys = mapKeys(readMap(root));
        expect(keys).toContain('Neo.button.Base');       // the engine overlay is preserved
        expect(keys).toContain('apps.demo.Widget');      // the workspace's own tree lands
        expect(keys).not.toContain('apps.demo.Fossil');  // the workspace's own fossil is not inherited
    });

    test('a workspace build names a CSS folder no theme class maps to, and builds the rest', () => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-themes-skipped-'));
        fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
            bugs   : {url: 'https://example.invalid'},
            name   : 'demo-workspace',
            version: '1.0.0'
        }));
        writeSource(root, 'apps/demo/Widget.css');

        const engineResources = path.join(root, 'node_modules/neo.mjs/resources'),
              leftBehind      = path.join(root, 'resources/css/theme-dark/apps/demo/Widget.css');

        fs.mkdirSync(engineResources, {recursive: true});
        fs.writeFileSync(path.join(engineResources, 'theme-map.json'), JSON.stringify({Neo: {button: {Base: ['src']}}}));
        fs.mkdirSync(path.dirname(leftBehind), {recursive: true});
        fs.writeFileSync(leftBehind, '.x { color: blue; }\n', 'utf8');

        // console.warn writes to stderr, which execFileSync does not return
        const {status, stderr} = spawnSync('node', [scriptPath, '-n', '-e', 'dev', '-t', 'all'], {cwd: root, encoding: 'utf8'});

        expect(status).toBe(0);
        expect(stderr).toContain('Skipped resources/css/theme-dark: no theme class maps to this folder');
        expect(mapKeys(readMap(root))).toContain('apps.demo.Widget')
    });

    test('a workspace build copies each engine font family folder into every mode it builds, never a loose file', () => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-themes-fonts-'));
        fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
            bugs   : {url: 'https://example.invalid'},
            name   : 'demo-workspace',
            version: '1.0.0'
        }));
        writeSource(root, 'apps/demo/Widget.css');

        // `src/Global.css` reads the faces from `dist/<mode>/resources/fonts`; the engine ships them in its package
        const engineFonts = path.join(root, 'node_modules/neo.mjs/resources/fonts');

        fs.mkdirSync(path.join(engineFonts, 'source-sans-3'), {recursive: true});
        fs.writeFileSync(path.join(engineFonts, 'source-sans-3/Face.woff2'), 'face', 'utf8');
        fs.writeFileSync(path.join(engineFonts, 'source-sans-3/LICENSE.md'), 'license', 'utf8');
        fs.writeFileSync(path.join(engineFonts, 'AppOnly.otf'), 'app', 'utf8');

        runBuild(root, 'all');

        for (const mode of ['development', 'esm', 'production']) {
            const fonts = path.join(root, 'dist', mode, 'resources/fonts');

            expect(fs.readFileSync(path.join(fonts, 'source-sans-3/Face.woff2'), 'utf8')).toBe('face');
            expect(fs.readFileSync(path.join(fonts, 'source-sans-3/LICENSE.md'), 'utf8')).toBe('license');
            expect(fs.existsSync(path.join(fonts, 'AppOnly.otf'))).toBe(false)
        }
    });

    test('every mode\'s theme map lists the shipped faces each theme\'s roles name (#23318)', () => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-themes-faces-'));
        fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
            bugs   : {url: 'https://example.invalid'},
            name   : 'neo.mjs-fixture',
            version: '1.0.0'
        }));

        const css = path.join(root, 'resources/css');

        fs.mkdirSync(path.join(css, 'src'),       {recursive: true});
        fs.mkdirSync(path.join(css, 'theme-fog'), {recursive: true});
        fs.writeFileSync(path.join(css, 'src/Global.css'),
            "@font-face {font-family: 'Fog Sans'; src: url('../../resources/fonts/fog-sans/fog-sans-latin.woff2') format('woff2');}\n");
        fs.writeFileSync(path.join(css, 'theme-fog/Global.css'),
            ".neo-theme-fog {--neo-color-scheme: dark; --neo-font-family-sans: 'Fog Sans', sans-serif; --neo-font-family-mono: monospace}\n");

        runBuild(root, 'all');

        for (const mode of ['development', 'esm', 'production']) {
            const map = JSON.parse(fs.readFileSync(path.join(root, 'dist', mode, 'resources/theme-map.json'), 'utf8'));

            expect(map.fonts, mode).toEqual({'neo-theme-fog': {sans: ['resources/fonts/fog-sans/fog-sans-latin.woff2']}})
        }
    });

    test('a workspace build copies the font family folders of its declaring packages and its own into every mode, a later root\'s file replacing an earlier one\'s', () => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-themes-workspace-fonts-'));
        fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
            bugs        : {url: 'https://example.invalid'},
            dependencies: {'@acme/grid-ext': '1.0.0'},
            name        : 'demo-workspace',
            version     : '1.0.0'
        }));
        writeSource(root, 'apps/demo/Widget.css');

        const engineFonts    = path.join(root, 'node_modules/neo.mjs/resources/fonts'),
              packageRoot    = path.join(root, 'node_modules/@acme/grid-ext'),
              packageFonts   = path.join(packageRoot, 'resources/fonts'),
              workspaceFonts = path.join(root, 'resources/fonts');

        fs.mkdirSync(path.join(engineFonts, 'source-sans-3'), {recursive: true});
        fs.writeFileSync(path.join(engineFonts, 'source-sans-3/Face.woff2'), 'engine face', 'utf8');
        fs.writeFileSync(path.join(engineFonts, 'source-sans-3/LICENSE.md'), 'engine license', 'utf8');

        // A declaring package ships a family of its own and a cut of an engine family the workspace replaces again
        writeSource(packageRoot, 'grid/Ext.css');
        fs.writeFileSync(path.join(packageRoot, 'package.json'),
            JSON.stringify({name: '@acme/grid-ext', neo: {css: 'resources/css'}, version: '1.0.0'}));
        fs.mkdirSync(path.join(packageFonts, 'grid-icons'), {recursive: true});
        fs.mkdirSync(path.join(packageFonts, 'source-sans-3'), {recursive: true});
        fs.writeFileSync(path.join(packageFonts, 'grid-icons/Face.woff2'), 'package face', 'utf8');
        fs.writeFileSync(path.join(packageFonts, 'source-sans-3/Face.woff2'), 'package cut', 'utf8');
        fs.writeFileSync(path.join(packageFonts, 'source-sans-3/LICENSE.md'), 'package license', 'utf8');

        // A theme created in the workspace names its own face, and may ship a newer cut of an engine family
        fs.mkdirSync(path.join(workspaceFonts, 'brand-sans'), {recursive: true});
        fs.mkdirSync(path.join(workspaceFonts, 'source-sans-3'), {recursive: true});
        fs.writeFileSync(path.join(workspaceFonts, 'brand-sans/Face.woff2'), 'brand face', 'utf8');
        fs.writeFileSync(path.join(workspaceFonts, 'source-sans-3/Face.woff2'), 'workspace face', 'utf8');
        fs.writeFileSync(path.join(workspaceFonts, 'Hero.otf'), 'app', 'utf8');

        runBuild(root, 'all');

        for (const mode of ['development', 'esm', 'production']) {
            const fonts = path.join(root, 'dist', mode, 'resources/fonts');

            expect(fs.readFileSync(path.join(fonts, 'brand-sans/Face.woff2'), 'utf8'), mode).toBe('brand face');
            expect(fs.readFileSync(path.join(fonts, 'grid-icons/Face.woff2'), 'utf8'), mode).toBe('package face');
            expect(fs.readFileSync(path.join(fonts, 'source-sans-3/Face.woff2'), 'utf8'), mode).toBe('workspace face');
            expect(fs.readFileSync(path.join(fonts, 'source-sans-3/LICENSE.md'), 'utf8'), mode).toBe('package license');
            expect(fs.existsSync(path.join(fonts, 'Hero.otf')), mode).toBe(false)
        }
    });

    test('publishes the same effective hook manifest in source and all build modes', () => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-themes-hooks-'));
        fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'demo-workspace', version: '1.0.0'}));

        const engine = path.join(root, 'node_modules/neo.mjs'),
              sheets = new Map(),
              write  = (base, file, css) => {
                  const target = path.join(base, 'resources/css', file);
                  fs.mkdirSync(path.dirname(target), {recursive: true});
                  fs.writeFileSync(target, css);
                  sheets.set(file, css)
              };

        write(engine, 'theme-neo/Global.css', '.neo-theme-neo-dark {--neo-color-focus-ring: blue; --neo-palette-accent-200: blue}');
        write(engine, 'src/button/Base.css', '.old {color: var(--neo-button-retired-color)}');
        write(root, 'src/button/Base.css', '.button:hover {background-color: var(--neo-button-primary-background-color-hover); content: "var(--neo-button-fiction-color)"}');
        write(root, 'theme-base/button/Base.css', '.neo-theme-neo-dark {--neo-button-primary-background-color-hover: var(--neo-color-focus-ring)}');
        write(engine, 'theme-base/list/Base.css', '.neo-theme-neo-dark {--neo-list-border-color: var(--neo-color-focus-ring)}');
        write(root, 'src/app/content/SectionsList.css', '.sections-list { &:hover { border-color: var(--neo-list-border-color); outline-color: var(--neo-list-border-color-focus); } }');
        write(root, 'src/apps/workstation/Viewport.css', '.workstation {--neo-list-border-color: var(--neo-color-text-default)}');
        write(root, 'theme-base/examples/list/Viewport.css', '.neo-theme-neo-dark {--neo-list-example-color: red}');

        runBuild(root, 'all');

        const resource = 'resources/theme-hooks.json',
              bytes    = fs.readFileSync(path.join(root, resource), 'utf8');

        for (const mode of ['development', 'esm', 'production']) {
            expect(fs.readFileSync(path.join(root, 'dist', mode, resource), 'utf8')).toBe(bytes)
        }

        // A revision-bound reader supplies effective paths and text, without an output directory.
        sheets.set('apps/Global.css', '.app {--neo-color-text-danger: red}');
        sheets.set('examples/Global.css', '.example {--neo-color-text-success: green}');
        expect(JSON.stringify(compileThemeHookManifest([...sheets].reverse()))).toBe(bytes);

        expect(JSON.parse(bytes)).toEqual({
            schemaVersion: 1,
            roles        : ['--neo-color-focus-ring'],
            components   : {
                'app/content/SectionsList.css': [{
                    name      : '--neo-list-border-color',
                    declaredIn: ['theme-base/list/Base.css'],
                    roles     : ['--neo-color-focus-ring'],
                    readers   : [{property: 'border-color', selector: '.sections-list › &:hover', line: 1}]
                }, {
                    name      : '--neo-list-border-color-focus',
                    declaredIn: [],
                    roles     : [],
                    readers   : [{property: 'outline-color', selector: '.sections-list › &:hover', line: 1}]
                }],
                'button/Base.css': [{
                    name      : '--neo-button-primary-background-color-hover',
                    declaredIn: ['theme-base/button/Base.css'],
                    roles     : ['--neo-color-focus-ring'],
                    readers   : [{property: 'background-color', selector: '.button:hover', line: 1}]
                }],
                'list/Base.css': [{
                    name      : '--neo-list-border-color',
                    declaredIn: ['theme-base/list/Base.css'],
                    roles     : ['--neo-color-focus-ring'],
                    readers   : []
                }]
            }
        });
        expect(readMap(root)).not.toHaveProperty('components')
    });

    test('a workspace merges and deduplicates framework and workspace theme-* folders for selection and build (#3638)', () => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-themes-merge-'));
        fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
            bugs   : {url: 'https://example.invalid'},
            name   : 'demo-workspace',
            version: '1.0.0'
        }));

        const engineRoot = path.join(root, 'node_modules/neo.mjs');
        fs.mkdirSync(engineRoot, {recursive: true});
        fs.writeFileSync(path.join(engineRoot, 'package.json'), JSON.stringify({
            bugs   : {url: 'https://github.com/neomjs/neo/issues'},
            name   : 'neo.mjs',
            version: '1.0.0'
        }));

        // Framework has theme-neo-dark and theme-neo-light; workspace has theme-neo-dark (overlap) and theme-workspace
        const writeThemeSource = (base, theme, rel) => {
            const filePath = path.join(base, 'resources/css', theme, rel);
            fs.mkdirSync(path.dirname(filePath), {recursive: true});
            fs.writeFileSync(filePath, '.x { color: blue; }\n', 'utf8');
        };

        writeSource(root, 'apps/demo/Widget.css');
        writeThemeSource(engineRoot, 'theme-neo-dark',      'Global.css');
        writeThemeSource(engineRoot, 'theme-neo-light',     'Global.css');
        fs.writeFileSync(path.join(engineRoot, 'resources/css/theme-neo-dark/Global.css'),  ':where(.neo-theme-neo-dark) { --x: 1; }\n',  'utf8');
        fs.writeFileSync(path.join(engineRoot, 'resources/css/theme-neo-light/Global.css'), ':where(.neo-theme-neo-light) { --x: 1; }\n', 'utf8');
        writeThemeSource(engineRoot, 'theme-neo-dark',      'button/Base.css');
        writeThemeSource(engineRoot, 'theme-neo-light',     'button/Base.css');
        writeThemeSource(root,       'theme-neo-dark',      'apps/demo/Widget.css');
        fs.mkdirSync(path.join(root, 'resources/css/theme-workspace'), {recursive: true});
        fs.writeFileSync(path.join(root, 'resources/css/theme-workspace/Global.css'), ':where(.neo-theme-workspace) { --x: 1; }\n', 'utf8');
        writeThemeSource(root,       'theme-workspace',     'apps/demo/Widget.css');
        writeThemeSource(root,       'not-a-theme-helper',  'apps/demo/Ignored.css');

        const helpOutput = execFileSync('node', [scriptPath, '--help'], {cwd: root, encoding: 'utf8', stdio: 'pipe'});
        expect(helpOutput).toContain('all, theme-neo-dark, theme-neo-light, theme-workspace');
        expect(helpOutput).not.toContain('not-a-theme-helper');

        runBuild(root);

        const map = readMap(root);
        expect(map.Neo.button.Base).toEqual(expect.arrayContaining(['theme-neo-dark', 'theme-neo-light']));
        expect(map.apps.demo.Widget).toEqual(expect.arrayContaining(['src', 'theme-neo-dark', 'theme-workspace']));
        expect(map.apps.demo.Ignored).toBeUndefined();
    });

    test('a workspace builds the sheets of a declaring dependency, ignores non-declaring and unlisted packages, and lets the workspace overlay same-path files (#20260)', () => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-themes-pkg-'));
        fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
            bugs           : {url: 'https://example.invalid'},
            name           : 'demo-workspace',
            version        : '1.0.0',
            dependencies   : {'@acme/grid-ext': '1.0.0'},
            devDependencies: {'plain-pkg': '1.0.0'}
        }));

        const engineRoot = path.join(root, 'node_modules/neo.mjs');
        fs.mkdirSync(engineRoot, {recursive: true});
        fs.writeFileSync(path.join(engineRoot, 'package.json'), JSON.stringify({
            bugs   : {url: 'https://github.com/neomjs/neo/issues'},
            name   : 'neo.mjs',
            version: '1.0.0'
        }));

        // Declaring package: declares "neo": {"css": "resources/css"}
        const declaringRoot = path.join(root, 'node_modules/@acme/grid-ext');
        fs.mkdirSync(declaringRoot, {recursive: true});
        fs.writeFileSync(path.join(declaringRoot, 'package.json'), JSON.stringify({
            name   : '@acme/grid-ext',
            version: '1.0.0',
            neo    : {css:'resources/css'}
        }));

        // Non-declaring dependency: has resources/css on disk, but no neo.css field in package.json
        const plainRoot = path.join(root, 'node_modules/plain-pkg');
        fs.mkdirSync(plainRoot, {recursive: true});
        fs.writeFileSync(path.join(plainRoot, 'package.json'), JSON.stringify({
            name   : 'plain-pkg',
            version: '1.0.0'
        }));

        // Unlisted package in node_modules: even with neo.css, not a direct dependency of the workspace
        const unlistedRoot = path.join(root, 'node_modules/unlisted-pkg');
        fs.mkdirSync(unlistedRoot, {recursive: true});
        fs.writeFileSync(path.join(unlistedRoot, 'package.json'), JSON.stringify({
            name   : 'unlisted-pkg',
            version: '1.0.0',
            neo    : {css:'resources/css'}
        }));

        const writeFile = (base, relPath, css) => {
            const filePath = path.join(base, relPath);
            fs.mkdirSync(path.dirname(filePath), {recursive: true});
            fs.writeFileSync(filePath, css, 'utf8');
        };

        // Engine supplies theme-neo-light; declaring package adds src + theme-neo-dark; workspace overlays Shared.css
        writeFile(engineRoot,    'resources/css/theme-neo-light/Global.css',            ':where(.neo-theme-neo-light) { --x: 1; }\n');
        writeFile(engineRoot,    'resources/css/theme-neo-light/button/Base.css',       '.neo-btn { color: white; }\n');
        writeFile(declaringRoot, 'resources/css/src/apps/ext/Row.css',                  '.ext-row { color: green; }\n');
        writeFile(declaringRoot, 'resources/css/src/apps/ext/Shared.css',               '.ext-shared { color: green; }\n');
        writeFile(declaringRoot, 'resources/css/theme-neo-dark/Global.css',             ':where(.neo-theme-neo-dark) { --x: 1; }\n');
        writeFile(declaringRoot, 'resources/css/theme-neo-dark/apps/ext/Row.css',       '.ext-row { color: cyan; }\n');
        writeFile(plainRoot,     'resources/css/src/apps/plain/Ignored.css',            '.plain { color: red; }\n');
        writeFile(unlistedRoot,  'resources/css/src/apps/unlisted/Ignored.css',         '.unlisted { color: red; }\n');
        writeFile(root,          'resources/css/src/apps/ext/Shared.css',               '.ext-shared { color: purple; }\n');

        const helpOutput = execFileSync('node', [scriptPath, '--help'], {cwd: root, encoding: 'utf8', stdio: 'pipe'});
        expect(helpOutput).toContain('all, theme-neo-light, theme-neo-dark');

        runBuild(root);

        const map  = readMap(root),
              keys = mapKeys(map);

        // Declaring package's src and theme-neo-dark join the map and build to dist/development/css
        expect(keys).toContain('apps.ext.Row');
        expect(keys).toContain('apps.ext.Shared');
        expect(map.apps.ext.Row).toEqual(expect.arrayContaining(['src', 'theme-neo-dark']));

        const rowCss = fs.readFileSync(path.join(root, 'dist/development/css/src/apps/ext/Row.css'), 'utf8');
        expect(rowCss).toContain('color: green');

        // Same-path file in the workspace overlays the declaring package's file
        const sharedCss = fs.readFileSync(path.join(root, 'dist/development/css/src/apps/ext/Shared.css'), 'utf8');
        expect(sharedCss).toContain('color: purple');
        expect(sharedCss).not.toContain('color: green');

        // Non-declaring and unlisted packages contribute nothing
        expect(keys).not.toContain('apps.plain.Ignored');
        expect(keys).not.toContain('apps.unlisted.Ignored');
        expect(fs.existsSync(path.join(root, 'dist/development/css/src/apps/plain/Ignored.css'))).toBe(false);
        expect(fs.existsSync(path.join(root, 'dist/development/css/src/apps/unlisted/Ignored.css'))).toBe(false);
    });

    test('derives class-to-folders from Global.css selectors, admitting theme-base and multi-class folders without name derivation', () => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-themes-class-map-'));
        fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
            bugs   : {url: 'https://example.invalid'},
            name   : 'neo.mjs-fixture',
            version: '1.0.0'
        }));

        const writeCss = (relPath, css) => {
            const filePath = path.join(root, 'resources/css', relPath);
            fs.mkdirSync(path.dirname(filePath), {recursive: true});
            fs.writeFileSync(filePath, css, 'utf8');
        };

        writeCss('src/Global.css', ':where([class^="neo-theme-"]) { --neo-duration-fast: 120ms; } .neo-theme-scope { color-scheme: var(--neo-color-scheme); }\n');
        writeCss('src/button/Base.css', '.neo-button { color: var(--neo-button-color); }\n');
        writeCss('theme-base/button/Base.css', '[class*="neo-theme-"] { --neo-button-color: var(--neo-color-text-default); }\n');
        // Folder name intentionally differs from both declared classes, while theme-neo-dark coexists during migration
        writeCss('shared-neo/Global.css', [
            '/* .neo-theme-commented-out { --ignored: 1; } */',
            '.neo-theme-neo-light { --neo-color-scheme: light; }',
            '.neo-theme-neo-dark  { --neo-color-scheme: dark; }',
            ':where(.neo-theme-neo-light, .neo-theme-neo-dark) { --neo-color-text-default: #111; }'
        ].join('\n'));
        writeCss('shared-neo/button/Base.css', ':where(.neo-theme-neo-light, .neo-theme-neo-dark) { --button-gap: 4px; }\n');
        writeCss('theme-neo-dark/Global.css', ':where(.neo-theme-neo-dark) { --legacy-dark: 1; }\n');
        writeCss('theme-dark/Global.css', ':root .neo-theme-dark { --neo-color-scheme: dark; }\n');

        runBuild(root);

        const map = readMap(root);

        expect(map.themes).toEqual({
            'neo-theme-dark'     : ['theme-dark'],
            'neo-theme-neo-dark' : ['shared-neo', 'theme-neo-dark'],
            'neo-theme-neo-light': ['shared-neo']
        });
        expect(map.Neo.button.Base).toEqual(['src', 'shared-neo', 'theme-base']);
        expect(fs.existsSync(path.join(root, 'dist/development/css/theme-base/button/Base.css'))).toBe(true);
        expect(fs.existsSync(path.join(root, 'dist/development/css/shared-neo/Global.css'))).toBe(true);
    });


    const writeTargetCss = (base, relativePath, css) => {
        const filePath = path.join(base, 'resources/css', relativePath);
        fs.mkdirSync(path.dirname(filePath), {recursive: true});
        fs.writeFileSync(filePath, css);
        return filePath
    };

    const seedTargetWorkspace = () => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-targeted-themes-'));

        const engine = path.join(root, 'node_modules/neo.mjs');

        fs.mkdirSync(engine, {recursive: true});
        fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({name: 'demo-workspace', version: '1.0.0'}));
        fs.writeFileSync(path.join(engine, 'package.json'), JSON.stringify({name: 'neo.mjs', version: '1.0.0'}));

        writeTargetCss(engine, 'src/desktop/AppWindow.css', '.neo-window { color: var(--window-color); }');
        writeTargetCss(engine, 'theme-base/desktop/AppWindow.css', '[class^="neo-theme-"] { --window-color: navy; }');
        writeTargetCss(root, 'theme-base/desktop/AppWindow.css', '[class^="neo-theme-"] { --window-color: teal; }');
        writeTargetCss(engine, 'theme-neo/Global.css', '.neo-theme-neo-light { --neo-color-scheme: light; }');
        writeTargetCss(engine, 'theme-neo/desktop/AppWindow.css', '.neo-theme-neo-light { --window-color: rebeccapurple; }');
        writeTargetCss(engine, 'theme-neo/desktop/Retired.css', '.neo-theme-neo-light { --old-window-color: navy; }');
        writeTargetCss(root, 'theme-studio/Global.css', '.neo-theme-studio-light { --neo-color-scheme: light; }');
        writeTargetCss(root, 'theme-studio/desktop/AppWindow.css', '.neo-theme-studio-light { --window-color: blue; }');

        return engine
    };

    test('a clean targeted build includes shared component CSS without building another theme', () => {
        seedTargetWorkspace();
        runBuild(root, 'dev', 'theme-studio');

        const map = readMap(root),
              css = path.join(root, 'dist/development/css');

        expect(map.Neo.desktop.AppWindow).toEqual(['src', 'theme-base', 'theme-studio']);
        expect(fs.readFileSync(path.join(css, 'theme-base/desktop/AppWindow.css'), 'utf8')).toContain('--window-color: teal');
        expect(fs.existsSync(path.join(css, 'theme-studio/desktop/AppWindow.css'))).toBe(true);
        expect(fs.existsSync(path.join(css, 'theme-neo'))).toBe(false);
    });

    test('a targeted rebuild registers untouched compiled sheets only where their current source exists', () => {
        const engine    = seedTargetWorkspace();
        const globalCss = accent => `.neo-theme-neo-light {
            --neo-color-scheme: light; --neo-color-background-canvas: #ffffff;
            --neo-color-background-surface-raised: #eeeeee; --neo-color-text-default: #141414;
            --neo-color-background-accent: ${accent};
        }`;
        writeTargetCss(engine, 'theme-neo/Global.css', globalCss('#123456'));
        runBuild(root);

        const css          = path.join(root, 'dist/development/css/theme-neo/desktop'),
              compiled     = path.join(css, 'AppWindow.css'),
              original     = fs.readFileSync(compiled, 'utf8'),
              retiredSheet = path.join(css, 'Retired.css');

        expect(readMap(root).Neo.desktop.AppWindow).toContain('theme-neo');
        expect(readMap(root).previews['neo-theme-neo-light'].accent).toBe('#123456');
        writeTargetCss(engine, 'theme-neo/Global.css', globalCss('#f0a012'));
        expect(fs.existsSync(retiredSheet)).toBe(true);
        fs.unlinkSync(path.join(engine, 'resources/css/theme-neo/desktop/Retired.css'));
        writeTargetCss(engine, 'theme-neo/desktop/AppWindow.css', '.neo-theme-neo-light { --window-color: red; }');

        runBuild(root, 'all', 'theme-studio');

        const readEnvironment = mode => JSON.parse(fs.readFileSync(path.join(root, 'dist', mode, 'resources/theme-map.json'), 'utf8')),
              development     = readEnvironment('development'),
              esm             = readEnvironment('esm'),
              production      = readEnvironment('production');

        expect(development.Neo.desktop.AppWindow).toEqual(['src', 'theme-base', 'theme-neo', 'theme-studio']);
        expect(development.Neo.desktop.Retired).toBeUndefined();
        expect(fs.existsSync(retiredSheet)).toBe(true);
        expect(fs.readFileSync(compiled, 'utf8')).toBe(original);
        expect(esm.Neo.desktop.AppWindow).toEqual(['src', 'theme-base', 'theme-studio']);
        expect(development.previews['neo-theme-neo-light'].accent).toBe('#123456');
        expect(esm.previews['neo-theme-neo-light']).toBeUndefined();
        expect(production.Neo.desktop.AppWindow).toEqual(esm.Neo.desktop.AppWindow);
        expect(fs.existsSync(path.join(root, 'dist/esm/css/theme-neo'))).toBe(false);
        expect(readMap(root)).toEqual(development);

        for (const mode of ['esm', 'prod']) {
            runBuild(root, mode, 'theme-studio');
            expect(readMap(root)).toEqual(development);
        }

        fs.unlinkSync(path.join(root, 'resources/theme-map.json'));
        runBuild(root, 'prod', 'theme-studio');
        expect(readMap(root)).toEqual(development);
    });

    for (const [option, environment] of [['esm', 'esm'], ['prod', 'production']]) {
        test(`a clean ${option}-only build can seed the missing root theme map`, () => {
            seedTargetWorkspace();
            runBuild(root, option, 'theme-studio');

            const builtMap = JSON.parse(fs.readFileSync(path.join(root, 'dist', environment, 'resources/theme-map.json'), 'utf8'));

            expect(readMap(root)).toEqual(builtMap);
            expect(builtMap.Neo.desktop.AppWindow).toEqual(['src', 'theme-base', 'theme-studio']);
            expect(fs.existsSync(path.join(root, 'dist/development'))).toBe(false);
        });
    }

    function seedConsumerWorkspace(prefix) {
        root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));

        const engine = path.join(root, 'node_modules/neo.mjs');

        fs.mkdirSync(engine, {recursive: true});
        fs.writeFileSync(path.join(root, 'package.json'),   JSON.stringify({name: 'demo-workspace', version: '1.0.0'}));
        fs.writeFileSync(path.join(engine, 'package.json'), JSON.stringify({name: 'neo.mjs', version: '1.0.0'}));

        writeTargetCss(engine, 'src/button/Base.css',                   '.neo-btn { color: black; }\n');
        writeTargetCss(engine, 'src/apps/docs/MainContainer.css',       '.docs-main { color: navy; }\n');
        writeTargetCss(engine, 'src/apps/portal/Hero.css',              '.portal-hero { color: red; }\n');
        writeTargetCss(engine, 'src/examples/grid/Demo.css',            '.example-grid { color: red; }\n');
        writeTargetCss(engine, 'theme-base/apps/docs/MainContainer.css', '.docs-main { --docs-base: 1; }\n');
        writeTargetCss(engine, 'theme-neo/Global.css',                  '.neo-theme-neo-light { --neo-color-scheme: light; }\n');
        writeTargetCss(engine, 'theme-neo/button/Base.css',             '.neo-theme-neo-light { --btn: 1; }\n');
        writeTargetCss(engine, 'theme-neo/apps/portal/Hero.css',        '.neo-theme-neo-light { --portal: 1; }\n');
        writeTargetCss(engine, 'theme-neo/examples/grid/Demo.css',      '.neo-theme-neo-light { --ex: 1; }\n');

        fs.writeFileSync(path.join(engine, 'resources/theme-map.json'), JSON.stringify({
            Neo : {button: {Base: ['src', 'theme-neo']}, examples: {grid: {Demo: ['src', 'theme-neo']}}},
            apps: {
                docs  : {MainContainer: ['src', 'theme-base']},
                portal: {Hero: ['src', 'theme-neo']}
            }
        }));

        // Workspace's own app stylesheet (always compiled).
        writeTargetCss(root, 'src/apps/demo/Widget.css', '.demo-widget { color: green; }\n');

        return root
    }

    test('a fresh consumer workspace skips engine apps/ and examples/ CSS and seed keys while keeping engine components and workspace sheets', async () => {
        seedConsumerWorkspace('neo-themes-consumer-fresh-');

        const defaultStdout = runBuild(root, 'all');

        expect(defaultStdout).not.toContain('Writing file:');
        expect(defaultStdout).toContain('dist/development:');
        expect(defaultStdout).toContain('files compiled');

        for (const mode of ['development', 'esm', 'production']) {
            const cssDir = path.join(root, 'dist', mode, 'css');

            expect(fs.existsSync(path.join(cssDir, 'src/button/Base.css')), mode).toBe(true);
            expect(fs.existsSync(path.join(cssDir, 'theme-neo/button/Base.css')), mode).toBe(true);
            expect(fs.existsSync(path.join(cssDir, 'src/apps/demo/Widget.css')), mode).toBe(true);
            expect(fs.existsSync(path.join(cssDir, 'src/apps/docs/MainContainer.css')), mode).toBe(false);
            expect(fs.existsSync(path.join(cssDir, 'theme-base/apps/docs/MainContainer.css')), mode).toBe(false);
            expect(fs.existsSync(path.join(cssDir, 'src/apps/portal/Hero.css')), mode).toBe(false);
            expect(fs.existsSync(path.join(cssDir, 'src/examples/grid/Demo.css')), mode).toBe(false);
            expect(fs.existsSync(path.join(cssDir, 'theme-neo/apps/portal/Hero.css')), mode).toBe(false);
            expect(fs.existsSync(path.join(cssDir, 'theme-neo/examples/grid/Demo.css')), mode).toBe(false);
        }

        const map = readMap(root);

        expect(map.Neo.button.Base).toEqual(expect.arrayContaining(['src', 'theme-neo']));
        expect(map.apps.demo.Widget).toEqual(['src']);
        expect(map.apps.docs).toBeUndefined();
        expect(map.apps.portal).toBeUndefined();
        expect(map.Neo.examples).toBeUndefined();

        expect(inspectThemeWatcherAssets({repoRoot: root})).toMatchObject({
            mapMissing: [],
            missing   : [],
            ready     : true
        });

        const workspaceSheet = 'src/apps/demo/Widget.css',
              compiledSheet  = path.join(root, 'dist/development/css', workspaceSheet);

        fs.rmSync(compiledSheet);
        expect(inspectThemeWatcherAssets({repoRoot: root})).toMatchObject({
            missing: [path.join('dist/development/css', workspaceSheet)],
            ready  : false
        });

        const rebuilt = await reconcileThemeStructure({repoRoot: root, logger: {log() {}}});

        expect(rebuilt.built).toEqual([path.normalize(workspaceSheet)]);
        expect(rebuilt.themeMap.apps).toEqual({demo: {Widget: ['src']}});
        expect(rebuilt.themeMap.Neo.examples).toBeUndefined();
        expect(inspectThemeWatcherAssets({repoRoot: root}).ready).toBe(true);

        // Verbose mode restores per-file logging; --framework retains all engine apps/examples.
        const verboseRes = spawnSync('node', [scriptPath, '-n', '-e', 'dev', '-t', 'all', '-v', '-f'], {cwd: root, encoding: 'utf8'});

        expect(verboseRes.status).toBe(0);
        expect(verboseRes.stdout).toContain('Writing file:');
        expect(fs.existsSync(path.join(root, 'dist/development/css/src/apps/portal/Hero.css'))).toBe(true);
        expect(fs.existsSync(path.join(root, 'dist/development/css/src/apps/docs/MainContainer.css'))).toBe(true);
        expect(fs.existsSync(path.join(root, 'dist/development/css/src/examples/grid/Demo.css'))).toBe(true);
    });

    test('a consumer workspace with copied example modules keeps engine examples/** CSS and Neo.examples keys without workspace CSS copies', () => {
        seedConsumerWorkspace('neo-themes-consumer-examples-');

        // Matches `npm run copy-examples`: copies `.mjs` modules into `examples/` and zero stylesheets into `resources/css/`.
        fs.mkdirSync(path.join(root, 'examples/grid'), {recursive: true});
        fs.writeFileSync(path.join(root, 'examples/grid/Demo.mjs'), 'export default {};\n');

        runBuild(root, 'all');

        for (const mode of ['development', 'esm', 'production']) {
            const cssDir = path.join(root, 'dist', mode, 'css');

            expect(fs.existsSync(path.join(cssDir, 'src/examples/grid/Demo.css')), mode).toBe(true);
            expect(fs.existsSync(path.join(cssDir, 'theme-neo/examples/grid/Demo.css')), mode).toBe(true);
            expect(fs.existsSync(path.join(cssDir, 'src/apps/portal/Hero.css')), mode).toBe(false);
            expect(fs.existsSync(path.join(cssDir, 'src/apps/docs/MainContainer.css')), mode).toBe(false);
        }

        const map = readMap(root);

        expect(map.Neo.examples.grid.Demo).toEqual(expect.arrayContaining(['src', 'theme-neo']));
        expect(map.apps.portal).toBeUndefined();
        expect(map.apps.docs).toBeUndefined();
        expect(inspectThemeWatcherAssets({repoRoot: root}).ready).toBe(true);
    });

    test('a consumer workspace with a copied docs app keeps engine apps/docs/** and examples/** CSS and seed keys while skipping other engine apps', () => {
        seedConsumerWorkspace('neo-themes-consumer-docs-');

        // Matches `npx neo-app@14.2 --docs`: copies the config and the `docs/app` modules (whose Examples tab mounts
        // `node_modules/neo.mjs/examples/`) and zero stylesheets into `resources/css/`.
        fs.mkdirSync(path.join(root, 'docs/app/view'), {recursive: true});
        fs.writeFileSync(path.join(root, 'docs/neo-config.json'), '{}');
        fs.writeFileSync(path.join(root, 'docs/app/view/MainContainer.mjs'), 'export default {};\n');

        runBuild(root, 'all');

        for (const mode of ['development', 'esm', 'production']) {
            const cssDir = path.join(root, 'dist', mode, 'css');

            expect(fs.existsSync(path.join(cssDir, 'src/apps/docs/MainContainer.css')), mode).toBe(true);
            expect(fs.existsSync(path.join(cssDir, 'theme-base/apps/docs/MainContainer.css')), mode).toBe(true);
            expect(fs.existsSync(path.join(cssDir, 'src/examples/grid/Demo.css')), mode).toBe(true);
            expect(fs.existsSync(path.join(cssDir, 'theme-neo/examples/grid/Demo.css')), mode).toBe(true);
            expect(fs.existsSync(path.join(cssDir, 'src/apps/portal/Hero.css')), mode).toBe(false);
            expect(fs.existsSync(path.join(cssDir, 'theme-neo/apps/portal/Hero.css')), mode).toBe(false);
        }

        const map = readMap(root);

        expect(map.apps.docs.MainContainer).toEqual(expect.arrayContaining(['src', 'theme-base']));
        expect(map.Neo.examples.grid.Demo).toEqual(expect.arrayContaining(['src', 'theme-neo']));
        expect(map.apps.demo.Widget).toEqual(['src']);
        expect(map.apps.portal).toBeUndefined();
        expect(inspectThemeWatcherAssets({repoRoot: root}).ready).toBe(true);
    });

    test('a consumer workspace whose docs entry opens the engine app keeps engine apps/docs/** and examples/** CSS', () => {
        seedConsumerWorkspace('neo-themes-consumer-docs-entry-');

        // The entry imports its view from `node_modules/neo.mjs/docs/app/`, so no `docs/app/` stands beside it. Its
        // class pages run `node_modules/neo.mjs/examples/`
        fs.mkdirSync(path.join(root, 'docs'));
        fs.writeFileSync(path.join(root, 'docs/app.mjs'), 'export default {};\n');
        fs.writeFileSync(path.join(root, 'docs/neo-config.json'), '{}');

        runBuild(root, 'all');

        for (const mode of ['development', 'esm', 'production']) {
            const cssDir = path.join(root, 'dist', mode, 'css');

            expect(fs.existsSync(path.join(cssDir, 'src/apps/docs/MainContainer.css')), mode).toBe(true);
            expect(fs.existsSync(path.join(cssDir, 'theme-base/apps/docs/MainContainer.css')), mode).toBe(true);
            expect(fs.existsSync(path.join(cssDir, 'src/examples/grid/Demo.css')), mode).toBe(true);
            expect(fs.existsSync(path.join(cssDir, 'theme-neo/examples/grid/Demo.css')), mode).toBe(true);
        }

        const map = readMap(root);

        expect(map.apps).toEqual({demo: {Widget: ['src']}, docs: {MainContainer: ['src', 'theme-base']}});
        expect(map.Neo.examples.grid.Demo).toEqual(expect.arrayContaining(['src', 'theme-neo']));
        expect(inspectThemeWatcherAssets({repoRoot: root}).ready).toBe(true);
    });
});
