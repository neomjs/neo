import {test, expect}            from '@playwright/test';
import {execFileSync, spawnSync} from 'child_process';
import fs                        from 'fs';
import os                        from 'os';
import path                      from 'path';
import {fileURLToPath}           from 'url';

/**
 * The theme census. One fixture tree is planted in a tmp dir and the collector is pure over an
 * injectable root, so every section is asserted against counts derived by hand from the fixture. The
 * live-tree control proves the census reads the real tree, and the CLI arm proves `--json` and `--root`.
 */
const
    repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..'),
    cli      = path.join(repoRoot, 'buildScripts/util/theme-census.mjs'),
    runtime  = {'--neo-tree-list-level': 'set from JavaScript'},

    FIXTURE = {
        'src/button/Base.css': [
            '.neo-button {',
            '    background-color: var(--neo-button-background-color);',
            '    color           : var(--widget-text-color);',
            '    border          : 1px solid #ff0000;',
            '    box-shadow      : 0 0 2px rgba(0, 0, 0, 0.5);',
            '    padding-left    : calc(var(--neo-tree-list-level) * 1em);',
            '    margin          : var(--ghost-margin);',
            '    outline         : var(--fallback-only, 0);',
            '    top             : var(--mixed-read, 0);',
            '    left            : var(--mixed-read);',
            '    --src-gap       : 2px;',
            '    --src-color     : #abcdef;',
            '    gap             : var(--src-gap);',
            '    caret-color     : var(--caret, #00ff00);',
            '    border-radius   : 6px;',
            '    /* width        : var(--commented-read); */',
            '}'
        ].join('\n'),
        // a block's last declaration without its `;`
        'src/component/Timer.css': '@keyframes t {\n    to {\n        --neo-timer-current: 0\n    }\n}\n.neo-timer {width: var(--neo-timer-current);}',
        'src/apps/demo/Main.css' : '.demo-main {color: var(--app-ghost); border-radius: 8px}',
        // one palette name and three roles: a role a component value reads, one a role reads, one nothing reads
        'theme-x-dark/Global.css'        : ':where(.neo-theme-x-dark) {--neo-gray-100: #111111; --sem-surface: #222222; --sem-unused: #333333; --cmp-radius: 4px; --neo-palette-white: #fff; --neo-color-text-default: #dddddd; --neo-space-2: 8px; --neo-control-gap: var(--neo-space-2);}',
        'theme-x-dark/apps/demo/Main.css': ':where(.neo-theme-x-dark) {--demo-panel-bg: #101010;}',
        'theme-x-dark/button/Base.css'   : [
            ':where(.neo-theme-x-dark) {',
            '    --neo-button-background-color   : var(--sem-surface);',
            '    --widget-text-color         : #eeeeee;',
            '    --neo-button-border-radius      : var(--cmp-radius);',
            '    --button-gap                : var(--neo-gray-100);',
            '    --button-color-hover        : var(--widget-text-color);',
            '    --button-focus-outline-width: 2px;',
            '    --neo-button-glyph-color    : var(--neo-color-text-default);',
            '    /* --button-ghost: 1px; */',
            '}'
        ].join('\n'),
        'theme-x-dark/button/Split.css': ':where(.neo-theme-x-dark) .neo-split-button {--widget-text-color: #000000;}',
        'theme-x-light/Global.css'     : ':where(.neo-theme-x-light) {--neo-gray-100: #eeeeee; --sem-surface: #fafafa; --sem-unused: #333333; --cmp-radius: 4px; --neo-palette-white: #fff; --neo-color-text-default: #222222; --neo-space-2: 8px; --neo-control-gap: var(--neo-space-2);}',
        'theme-x-light/button/Base.css': [
            ':where(.neo-theme-x-light) {',
            '    --neo-button-background-color: var(--sem-surface);',
            '    --widget-text-color      : #111111;',
            '    --neo-button-border-radius   : var(--cmp-radius);',
            '    --button-gap             : var(--neo-gray-100);',
            '    --button-color-hover     : var(--widget-text-color);',
            '    --neo-button-glyph-color : var(--neo-color-text-default);',
            '    --button-light-only      : 1px;',
            '}'
        ].join('\n'),
        'theme-solo/Global.css'     : ':where(.neo-theme-solo) {}',
        'theme-solo/button/Base.css': ':where(.neo-theme-solo) {--neo-button-background-color: #123456}',
        // the shared layer: names nothing reads, reading only names something else reads too
        'theme-base/button/Base.css': [
            '[class*="neo-theme-"] {',
            '    --neo-button-hairline-color         : var(--neo-color-text-default);',
            '    --neo-button-ripple-background-color: color-mix(in srgb, var(--neo-color-text-default) 30%, transparent);',
            '    --neo-button-mixed-border-color     : color-mix(in srgb, var(--neo-color-text-default) 38%, var(--sem-surface));',
            '    --neo-button-raw-glyph-color        : #123456;',
            '    --neo-button-fallback-color         : var(--neo-color-text-default, #123456);',
            '    --neo-button-badge-width            : 4px;',
            '}'
        ].join('\n')
    };

/**
 * Pairs written on the roles alone. Until the last shared package binds its variables in theme-base, each
 * inherits the same recorded reads; a pair with a Neo or classic folder of its own gets no allowance.
 */
const DEVELOPMENT_PAIRS = ['neo-theme-blue-slate', 'neo-theme-material', 'neo-theme-mnemosyne'];

/**
 * @summary The shared-package reads allowed to a development pair on 14.0.0.
 * A repaired shared binding, an unknown name or a failure of the pair's own cannot use the recorded debt.
 * @param {String} version Engine package version.
 * @param {Set<String>} known Names outstanding when the implementation was separated from the release.
 * @param {String[]} reference Unresolved reads of the corresponding newly generated scheme.
 * @returns {Set<String>}
 */
function materialPreviewAllowance(version, known, reference) {
    return new Set(version === '14.0.0' ? reference.filter(name => known.has(name)) : [])
}

test.describe('theme-census — the shape of the theme tree, as counts anyone can re-run', () => {
    let collect, render, root, tmpRoot;

    test.beforeAll(async () => {
        ({collectThemeCensus: collect, renderCensus: render} = await import('../../../../buildScripts/util/theme-census.mjs'));
        tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-theme-census-'));
        root    = path.join(tmpRoot, 'css');

        for (const [file, css] of Object.entries(FIXTURE)) {
            fs.mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
            fs.writeFileSync(path.join(root, file), css)
        }
    });

    test.afterAll(() => {
        fs.rmSync(tmpRoot, {recursive: true, force: true});
    });

    test('shipped pairs are complete; a development pair can inherit only outstanding, recorded shared-package reads', async () => {
        const
            {RUNTIME_PROPERTIES} = await import('../../../../buildScripts/util/themeCss.mjs'),
            {generateTheme}      = await import('../../../../buildScripts/create/theme.mjs'),
            census               = collect(),
            project              = path.join(tmpRoot, 'reference-project'),
            cssRoot              = path.join(project, 'resources/css'),
            {version}            = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')),
            inventory            = JSON.parse(fs.readFileSync(new URL('./fixtures/material-14.0-development-gaps.json', import.meta.url), 'utf8')),
            known                = new Set(Object.entries(inventory).flatMap(([prefix, endings]) => endings.map(end => `--neo-${prefix}-${end}`)));

        expect(census.pairs.map(({dark, light}) => [dark, light])).toEqual([
            ['neo-theme-blue-slate-dark',  'neo-theme-blue-slate-light'],
            ['neo-theme-dark',             'neo-theme-light'],
            ['neo-theme-euclid-dark',      'neo-theme-euclid-light'],
            ['neo-theme-julia-dark',       'neo-theme-julia-light'],
            ['neo-theme-maryam-dark',      'neo-theme-maryam-light'],
            ['neo-theme-material-dark',    'neo-theme-material-light'],
            ['neo-theme-mnemosyne-dark',   'neo-theme-mnemosyne-light'],
            ['neo-theme-neo-dark',         'neo-theme-neo-light'],
            ['neo-theme-teal-alloy-dark',  'neo-theme-teal-alloy-light']
        ]);
        expect(Object.values(census.themes).flatMap(theme => Object.values(theme.unresolved).flat()).filter(name => name in RUNTIME_PROPERTIES)).toEqual([]);

        // Use the real generator to measure what a role-only theme receives at this revision.
        fs.cpSync(path.join(repoRoot, 'resources/css'), cssRoot, {recursive: true});
        fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({name: 'neo.mjs'}));
        generateTheme({cwd: project, baseTheme: 'theme-neo', themeName: 'theme-reference'});
        const reference = collect({root: cssRoot}).themes;

        for (const pair of census.pairs) {
            for (const scheme of ['dark', 'light']) {
                const name = pair[scheme],
                      gaps = census.themes[name].unresolved.engine;

                if (DEVELOPMENT_PAIRS.includes(name.slice(0, -scheme.length - 1))) {
                    const allowed = materialPreviewAllowance(version, known, reference[`neo-theme-reference-${scheme}`].unresolved.engine);
                    expect(gaps.filter(property => !allowed.has(property)), name).toEqual([])
                } else {
                    expect(gaps, name).toEqual([])
                }
            }
        }

        for (const [themeName, theme] of Object.entries(census.themes)) {
            expect(theme.properties.engine.cmp, `${themeName} engine component aliases`).toBe(0);
            expect(theme.properties.apps.cmp, `${themeName} apps component aliases`).toBe(0);
            expect(theme.properties.examples.cmp, `${themeName} examples component aliases`).toBe(0);
            expect(theme.composition.cmp, `${themeName} component values via aliases`).toBe(0);
        }
    });

    test('1: files and unique properties per area and layer; a commented-out declaration is not one, a declaration again with another value is named', () => {
        const theme = collect({root, runtimeProperties: runtime}).themes['theme-x-dark'];

        expect(theme.files).toEqual({engine: 3, apps: 1, examples: 0});
        expect(theme.properties.engine).toEqual({palette: 2, role: 3, sem: 2, cmp: 1, component: 7, total: 15});
        expect(theme.properties.apps).toEqual({palette: 0, role: 0, sem: 0, cmp: 0, component: 1, total: 1});
        expect(theme.redeclared.engine).toEqual({count: 1, conflicting: ['--widget-text-color']});
    });

    test('2: an engine component value is made of a role, a component token, the palette, another variable or a literal; the first declaration in file order counts', () => {
        expect(collect({root, runtimeProperties: runtime}).themes['theme-x-dark'].composition).toEqual({
            role: 1, sem: 1, cmp: 1, palette: 1, variable: 1, mix: 0, colourLiteral: 1, literal: 1, total: 7
        });
    });

    test('2: theme-base\'s values are counted as the palette check reads them: one role mixed with transparent is a role, a mix of two colours a mix, a raw fallback raw', () => {
        const census = collect({root, runtimeProperties: runtime});

        expect(census.base.composition).toEqual({
            role: 2, sem: 0, cmp: 0, palette: 0, variable: 0, mix: 1, colourLiteral: 2, literal: 1, total: 6
        });
        expect(render(census, 'fixture')).toContain('| `theme-base` | 6 | 2 | 0 | 0 | 0 | 0 | 1 | 2 | 1 |');
    });

    test('3: a light and dark pair, per layer: shared names, identical and differing values, names on one side only', () => {
        expect(collect({root, runtimeProperties: runtime}).pairs).toEqual([{
            dark  : 'theme-x-dark',
            light : 'theme-x-light',
            layers: {
                palette  : {shared: 2, identical: 1, differ: 1, onlyDark: 0, onlyLight: 0},
                role     : {shared: 3, identical: 2, differ: 1, onlyDark: 0, onlyLight: 0},
                sem      : {shared: 2, identical: 1, differ: 1, onlyDark: 0, onlyLight: 0},
                cmp      : {shared: 1, identical: 1, differ: 0, onlyDark: 0, onlyLight: 0},
                component: {shared: 6, identical: 5, differ: 1, onlyDark: 1, onlyLight: 1}
            }
        }]);
    });

    test('4: the component names every full theme declares; a theme without a sibling is not full', () => {
        expect(collect({root, runtimeProperties: runtime}).shared).toEqual({themes: ['theme-x-dark', 'theme-x-light'], component: 6});
    });

    test('5: declarations no CSS under the root reads, per area and layer; a role without a reader is one', () => {
        const {unread} = collect({root, runtimeProperties: runtime}).themes['theme-x-dark'];

        expect(unread.engine).toEqual({
            palette  : ['--neo-palette-white'],
            role     : ['--neo-control-gap'],
            sem      : ['--sem-unused'],
            cmp      : [],
            component: ['--button-color-hover', '--button-focus-outline-width', '--button-gap', '--neo-button-border-radius', '--neo-button-glyph-color']
        });
        expect(unread.apps.component).toEqual(['--demo-panel-bg']);
    });

    test('6: a structural read without a fallback that nothing declares, once per name; a fallback, a structural or theme declaration (with or without its `;`) and a runtime row each excuse it', () => {
        const census = collect({root, runtimeProperties: runtime}), {themes} = census;

        expect(census.runtime).toEqual(['--neo-tree-list-level']);
        expect(themes['theme-x-dark'].unresolved).toEqual({engine: ['--ghost-margin', '--mixed-read'], apps: ['--app-ghost'], examples: []});
        expect(themes['theme-solo'].unresolved.engine).toEqual(['--ghost-margin', '--mixed-read', '--widget-text-color']);
        expect(collect({root, runtimeProperties: {}}).themes['theme-x-dark'].unresolved.engine).toContain('--neo-tree-list-level');
    });

    test('7: colour literals in structural rules, per engine file, outside custom-property declarations: bare, or inside a var() fallback', () => {
        expect(collect({root, runtimeProperties: runtime}).structural).toEqual({
            files         : {engine: 2, apps: 1, examples: 0},
            colourLiterals: {'button/Base.css': {bare: 2, inFallback: 1}},
            radiusLiterals: [{file: 'button/Base.css', line: 15, property: 'border-radius', value: '6px'}]
        });
    });

    test('8: corner radius literals in structural rules, engine files only, each with its line', () => {
        expect(collect({root, runtimeProperties: runtime}).structural.radiusLiterals).toEqual([
            {file: 'button/Base.css', line: 15, property: 'border-radius', value: '6px'}
        ]);
    });

    test('9: the words for a background, a text colour and an icon colour, and where a state word sits', () => {
        expect(collect({root, runtimeProperties: runtime}).themes['theme-x-dark'].naming).toEqual({
            background: {'background-color': 1},
            text      : {'text-color': 1, color: 1},
            icon      : {'glyph-color': 1},
            state     : {last: 1, elsewhere: 1}
        });
    });

    test('RENDERS: one Markdown section per count, headed by the label it was given', () => {
        const markdown = render(collect({root, runtimeProperties: runtime}), 'fixture/css');

        expect(markdown.startsWith('# Theme census: `fixture/css`')).toBe(true);
        expect(markdown.match(/^## \d\. /gm)).toHaveLength(9);
        expect(markdown).toContain('| `button/Base.css` | 15 | `border-radius` | `6px` |');
        expect(markdown).toContain('Set at runtime, so not counted: `--neo-tree-list-level`.');
        expect(markdown).toContain('3 in 1 files: 2 bare, 1 inside a `var()` fallback');
        expect(markdown).toContain('| `button/Base.css` | 2 | 1 |');
    });

    test('development refuses new gaps and gaps already fixed in the shared base; the next version admits none', () => {
        const known     = new Set(['--old-gap', '--fixed-in-base']),
              reference = ['--old-gap', '--new-gap'];

        expect([...materialPreviewAllowance('14.0.0', known, reference)]).toEqual(['--old-gap']);
        expect([...materialPreviewAllowance('14.1.0', known, reference)]).toEqual([])
    });

    test('the release check refuses unresolved reads and empty pairs and admits a complete pair', () => {
        const css   = path.join(tmpRoot, 'release-css'),
              check = () => spawnSync(process.execPath, [cli, '--require-complete', '--root', css], {encoding: 'utf8'});

        for (const folder of ['src', 'theme-x-light', 'theme-x-dark']) fs.mkdirSync(path.join(css, folder), {recursive: true});
        fs.writeFileSync(path.join(css, 'src/Global.css'), '.widget {color: var(--widget-color)}');
        fs.writeFileSync(path.join(css, 'theme-x-light/Global.css'), '.neo-theme-x-light {--widget-color: black}');
        const darkFile = path.join(css, 'theme-x-dark/Global.css');
        fs.writeFileSync(darkFile, '.neo-theme-x-dark {}');

        const incomplete = check();
        expect(incomplete.status).toBe(1);
        expect(incomplete.stderr).toContain('unresolved Engine reads for theme-x-dark (1): --widget-color');
        fs.writeFileSync(darkFile, '.neo-theme-x-dark {--widget-color: white}');
        expect(check().status).toBe(0);
        // A healthy pair must not hide the loss of one scheme of another pair.
        fs.mkdirSync(path.join(css, 'theme-other-dark'));
        fs.writeFileSync(path.join(css, 'theme-other-dark/Global.css'), '.neo-theme-other-dark {}');
        const orphan = check();
        expect(orphan.status).toBe(1);
        expect(orphan.stderr).toContain('neo-theme-other-dark is missing its companion scheme');
        fs.rmSync(path.dirname(darkFile), {recursive: true});
        const unpaired = check();
        expect(unpaired.status).toBe(1);
        expect(unpaired.stderr).toContain('no light/dark pair')
    });

    test('CLI: --json prints the object for the tree --root names', () => {
        const census = JSON.parse(execFileSync(process.execPath, [cli, '--json', '--root', root], {encoding: 'utf8'}));

        expect(census.shared).toEqual({themes: ['theme-x-dark', 'theme-x-light'], component: 6});
    });

    test('FAILS CLOSED: a root without src/ or theme directories throws, never an empty census', () => {
        expect(() => collect({root: path.join(tmpRoot, 'does-not-exist')})).toThrow(/needs src\/ and at least one mapped theme directory/);
    });

    test('MAP READERS: resolves non-theme-* folders from theme-map.json, excludes theme-base as a standalone theme, and credits theme-base shared declarations', () => {
        const mapFixtureRoot = path.join(tmpRoot, 'mapped/resources/css'),
              mapPath        = path.join(tmpRoot, 'mapped/resources/theme-map.json'),
              writeCss       = (rel, css) => {
                  const full = path.join(mapFixtureRoot, rel);
                  fs.mkdirSync(path.dirname(full), {recursive: true});
                  fs.writeFileSync(full, css, 'utf8')
              };

        writeCss('src/button/Base.css', '.neo-button { color: var(--button-color); gap: var(--button-gap); }');
        writeCss('theme-base/button/Base.css', '[class*="neo-theme-"] { --button-color: var(--sem-text); }');
        writeCss('brand-skin/Global.css', ':where(.neo-theme-brand) { --sem-text: #111111; }');
        writeCss('brand-skin/button/Base.css', ':where(.neo-theme-brand) { --button-gap: 4px; }');
        writeCss('theme-decoy/button/Base.css', '.decoy { --unused: 1px; }');
        fs.writeFileSync(mapPath, JSON.stringify({themes: {'neo-theme-brand': ['brand-skin']}}), 'utf8');

        const census = collect({root: mapFixtureRoot});

        expect(Object.keys(census.themes)).toEqual(['brand-skin']);
        expect(census.themes['brand-skin'].unresolved.engine).toEqual([]);
        expect(census.themes['brand-skin'].unread.engine.sem).toEqual([])
    });

    test('SPLIT & SUFFIX-FREE PAIRS: merges multi-folder classes into one theme entry and pairs dark/light schemes via mapped class names', () => {
        const pairRoot = path.join(tmpRoot, 'split-pairs/resources/css'),
              mapPath  = path.join(tmpRoot, 'split-pairs/resources/theme-map.json'),
              writeCss = (rel, css) => {
                  const full = path.join(pairRoot, rel);
                  fs.mkdirSync(path.dirname(full), {recursive: true});
                  fs.writeFileSync(full, css, 'utf8')
              };

        writeCss('src/button/Base.css', '.neo-button { background-color: var(--neo-button-background-color); color: var(--button-color); }');
        writeCss('obsidian/Global.css', ':where(.neo-theme-brand-dark) { --sem-surface: #111111; }');
        writeCss('obsidian/button/Base.css', ':where(.neo-theme-brand-dark) { --neo-button-background-color: var(--sem-surface); --button-color: #eeeeee; }');
        writeCss('alabaster/Global.css', ':where(.neo-theme-brand-light) { --sem-surface: #ffffff; }');
        writeCss('alabaster/button/Base.css', ':where(.neo-theme-brand-light) { --neo-button-background-color: var(--sem-surface); --button-color: #111111; }');
        writeCss('split-roles/Global.css', ':where(.neo-theme-split) { --sem-surface: #333333; }');
        writeCss('split-widgets/button/Base.css', ':where(.neo-theme-split) { --neo-button-background-color: var(--sem-surface); --button-color: #dddddd; }');
        fs.writeFileSync(mapPath, JSON.stringify({
            themes: {
                'neo-theme-brand-dark' : ['obsidian'],
                'neo-theme-brand-light': ['alabaster'],
                'neo-theme-split'      : ['split-roles', 'split-widgets']
            }
        }), 'utf8');

        const census = collect({root: pairRoot, runtimeProperties: {}});

        expect(Object.keys(census.themes)).toEqual(['alabaster', 'neo-theme-split', 'obsidian']);
        expect(census.themes['neo-theme-split'].unresolved.engine).toEqual([]);
        expect(census.themes['neo-theme-split'].unread.engine.sem).toEqual([]);
        expect(census.pairs).toEqual([
            expect.objectContaining({
                dark  : 'obsidian',
                light : 'alabaster',
                layers: expect.objectContaining({
                    sem      : {shared: 1, identical: 0, differ: 1, onlyDark: 0, onlyLight: 0},
                    component: {shared: 2, identical: 1, differ: 1, onlyDark: 0, onlyLight: 0}
                })
            })
        ]);
        expect(census.shared).toEqual({themes: ['alabaster', 'obsidian'], component: 2})
    });
});
