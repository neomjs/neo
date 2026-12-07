import {test, expect}  from '@playwright/test';
import fs              from 'node:fs';
import os              from 'node:os';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';

import {
    resolveThemeClassMap,
    resolveThemeFaces,
    resolveThemeSchemes,
    skippedCssFolders
} from '../../../../../buildScripts/util/themeCss.mjs';

const cssRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../resources/css');

/**
 * @summary Unit suite for `buildScripts/util/themeCss.mjs`: each theme's declared light or dark scheme.
 */
test.describe('themeCss — resolveThemeSchemes', () => {
    test('reads the scheme each shipped theme declares for its own class', () => {
        const themes  = resolveThemeClassMap({cssRoots: [cssRoot], includeWorkspaceMap: false}),
              schemes = resolveThemeSchemes({cssRoots: [cssRoot], themes});

        expect(schemes).toMatchObject({
            'neo-theme-cyberpunk': 'dark',
            'neo-theme-dark'     : 'dark',
            'neo-theme-light'    : 'light',
            'neo-theme-neo-dark' : 'dark',
            'neo-theme-neo-light': 'light'
        })
    });

    test('resolves a theme no component names, per class in a shared folder, and leaves out a theme that declares none', () => {
        const root  = fs.mkdtempSync(path.join(os.tmpdir(), 'theme-schemes-')),
              write = (folder, css) => {
                  fs.mkdirSync(path.join(root, folder), {recursive: true});
                  fs.writeFileSync(path.join(root, folder, 'Global.css'), css)
              };

        write('theme-ocean', [
            '/* .neo-theme-ocean-light {--neo-color-scheme: dark} is a comment, not a declaration */',
            '.neo-theme-ocean-light {--neo-color-scheme: light}',
            '.neo-theme-ocean-dark  {--neo-color-scheme: dark}',
            '.neo-theme-ocean-dark-contrast {--neo-color-scheme: light}'
        ].join('\n'));
        write('theme-plain', ':root .neo-theme-plain {--neo-plain-ground: #fff}');

        expect(resolveThemeSchemes({
            cssRoots: [root],
            themes  : {
                'neo-theme-ocean-dark' : ['theme-ocean'],
                'neo-theme-ocean-light': ['theme-ocean'],
                'neo-theme-plain'      : ['theme-plain']
            }
        })).toEqual({
            'neo-theme-ocean-dark' : 'dark',
            'neo-theme-ocean-light': 'light'
        });

        fs.rmSync(root, {recursive: true, force: true})
    });

    test('reads declarations of the Global.css the build emits, never text in a value, a condition or a descendant rule', () => {
        const [pkg, workspace] = ['pkg', 'workspace'].map(name => fs.mkdtempSync(path.join(os.tmpdir(), `theme-schemes-${name}-`))),
              write            = (root, css) => {
                  fs.mkdirSync(path.join(root, 'theme-fog'), {recursive: true});
                  fs.writeFileSync(path.join(root, 'theme-fog', 'Global.css'), css)
              },
              themes           = {'neo-theme-fog-ink': ['theme-fog'], 'neo-theme-fog-paper': ['theme-fog']};

        write(pkg, [
            '.neo-theme-fog-ink {--neo-color-scheme: dark}',
            '.neo-theme-fog-ink {--neo-font-family-mono: "--neo-color-scheme: light"}',
            '@media (prefers-contrast: more) {.neo-theme-fog-ink {--neo-color-scheme: light}}',
            '.neo-theme-fog-ink .neo-panel {--neo-color-scheme: light}',
            '@layer neo.theme {.neo-theme-fog-paper {--neo-color-scheme: light}}'
        ].join('\n'));

        expect(resolveThemeSchemes({cssRoots: [pkg], themes})).toEqual({'neo-theme-fog-ink': 'dark', 'neo-theme-fog-paper': 'light'});

        // A workspace sheet in the same folder replaces the package's, and declares no scheme
        write(workspace, '.neo-theme-fog-ink, .neo-theme-fog-paper {--neo-fog-ground: #000}');

        expect(resolveThemeSchemes({cssRoots: [pkg, workspace], themes})).toEqual({});

        [pkg, workspace].forEach(root => fs.rmSync(root, {recursive: true, force: true}))
    })
});

/**
 * @summary Unit suite for `resolveThemeFaces`: the shipped face files each theme's text roles name, which a
 * window's boot preloads for the theme it paints first.
 */
test.describe('themeCss — resolveThemeFaces', () => {
    test('reads the shipped faces of each Engine theme\'s roles, and none for a face the Engine does not ship', () => {
        const themes = resolveThemeClassMap({cssRoots: [cssRoot], includeWorkspaceMap: false}),
              fonts  = resolveThemeFaces({cssRoots: [cssRoot], themes}),
              sans   = 'resources/fonts/source-sans-3/source-sans-3-latin.woff2';

        expect(fonts['neo-theme-neo-dark']).toEqual({
            display: [sans],
            mono   : ['resources/fonts/source-code-pro/source-code-pro-latin.woff2'],
            sans   : [sans]
        });
        // A role's first family is the one the browser tries: Plex, not its Source Sans 3 fallback
        expect(fonts['neo-theme-grace-light']).toEqual({
            display: ['resources/fonts/ibm-plex-sans/ibm-plex-sans-latin.woff2'],
            mono   : ['resources/fonts/ibm-plex-mono/ibm-plex-mono-latin-400.woff2'],
            sans   : ['resources/fonts/ibm-plex-sans/ibm-plex-sans-latin.woff2']
        });
        // Classic and Material name faces the Engine does not ship
        expect(fonts['neo-theme-light']).toBeUndefined();
        expect(fonts['neo-theme-material-dark']).toBeUndefined();
        expect(fonts['neo-theme-mnemosyne-light']).toEqual({
            display: ['resources/fonts/source-serif-4/source-serif-4-latin.woff2'],
            mono   : ['resources/fonts/source-code-pro/source-code-pro-latin.woff2'],
            sans   : [sans]
        })
    });

    test('takes the upright Latin file at weight 400 from the faces of the roots in override order', () => {
        const [pkg, workspace] = ['pkg', 'workspace'].map(name => fs.mkdtempSync(path.join(os.tmpdir(), `theme-faces-${name}-`))),
              write            = (root, file, css) => {
                  fs.mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
                  fs.writeFileSync(path.join(root, file), css)
              },
              face             = (family, file, {range='U+0000-00FF, U+2000-206F', style='normal', weight='100 900'} = {}) =>
                  `@font-face {font-family: '${family}'; font-style: ${style}; font-weight: ${weight}; ` +
                  `src: url('../../resources/fonts/${file}') format('woff2'); unicode-range: ${range};}`,
              themes           = {'neo-theme-sea-dark': ['theme-sea'], 'neo-theme-sea-light': ['theme-sea']};

        write(pkg, 'src/Global.css', [
            face('Brand Sans', 'brand-sans/brand-sans-latin-ext.woff2', {range: 'U+0100-02BA'}),
            face('Brand Sans', 'brand-sans/brand-sans-latin-italic.woff2', {style: 'italic'}),
            face('Brand Sans', 'brand-sans/brand-sans-latin.woff2'),
            face('Brand Mono', 'brand-mono/brand-mono-latin-600.woff2', {weight: '600'}),
            face('Brand Mono', 'brand-mono/brand-mono-latin-400.woff2', {weight: '400'})
        ].join('\n'));
        write(pkg, 'theme-sea/Global.css', [
            '.neo-theme-sea-light, .neo-theme-sea-dark {',
            '    --neo-font-family-sans   : "Brand Sans", system-ui, sans-serif;',
            '    --neo-font-family-display: var(--neo-font-family-sans);',
            '    --neo-font-family-mono   : Brand Mono, monospace;',
            '}'
        ].join('\n'));

        const shipped = {
            display: ['resources/fonts/brand-sans/brand-sans-latin.woff2'],
            mono   : ['resources/fonts/brand-mono/brand-mono-latin-400.woff2'],
            sans   : ['resources/fonts/brand-sans/brand-sans-latin.woff2']
        };

        expect(resolveThemeFaces({cssRoots: [pkg], themes})).toEqual({'neo-theme-sea-dark': shipped, 'neo-theme-sea-light': shipped});

        // A workspace src/Global.css replaces the package's, so only the faces it declares ship
        write(workspace, 'src/Global.css', face('Brand Mono', 'brand-mono/brand-mono-latin.woff2', {weight: '300 700'}));

        const mono = {mono: ['resources/fonts/brand-mono/brand-mono-latin.woff2']};

        expect(resolveThemeFaces({cssRoots: [pkg, workspace], themes})).toEqual({'neo-theme-sea-dark': mono, 'neo-theme-sea-light': mono});

        [pkg, workspace].forEach(root => fs.rmSync(root, {recursive: true, force: true}))
    });

    test('reads the same faces whatever order the filesystem lists folders in', () => {
        const root          = fs.mkdtempSync(path.join(os.tmpdir(), 'theme-faces-order-')),
              {readdirSync} = fs,
              themes        = {'neo-theme-sea-light': ['theme-sea'], 'neo-theme-tide-light': ['theme-tide']};

        // Two folders declare one family, each with its own file
        for (const name of ['sea', 'tide']) {
            fs.mkdirSync(path.join(root, `theme-${name}`));
            fs.writeFileSync(path.join(root, `theme-${name}/Global.css`),
                `.neo-theme-${name}-light {--neo-font-family-sans: 'Brand Sans', sans-serif}\n` +
                `@font-face {font-family: 'Brand Sans'; src: url('../../resources/fonts/brand-sans/${name}.woff2') format('woff2');}`)
        }

        const listed = resolveThemeFaces({cssRoots: [root], themes});

        expect(listed['neo-theme-sea-light'].sans, 'both folders count').toHaveLength(2);

        fs.readdirSync = (...args) => readdirSync(...args).reverse();

        try {
            expect(resolveThemeFaces({cssRoots: [root], themes})).toEqual(listed)
        } finally {
            fs.readdirSync = readdirSync;
            fs.rmSync(root, {recursive: true, force: true})
        }
    })
});

/**
 * @summary Unit suite for `skippedCssFolders`: the folders the theme build never reads, which it names.
 */
test.describe('themeCss — skippedCssFolders', () => {
    test('names a workspace folder left behind by a moved theme, and no src, theme-base or theme folder', () => {
        const [engine, workspace] = ['engine', 'workspace'].map(name => fs.mkdtempSync(path.join(os.tmpdir(), `theme-skipped-${name}-`))),
              write               = (root, file, css = '') => {
                  fs.mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
                  fs.writeFileSync(path.join(root, file), css)
              };

        write(engine,    'src/button/Base.css');
        write(engine,    'theme-base/button/Base.css');
        write(engine,    'theme-classic/Global.css', '.neo-theme-light {--neo-color-scheme: light}\n.neo-theme-dark {--neo-color-scheme: dark}');
        write(workspace, 'src/apps/myapp/Viewport.css');
        write(workspace, 'theme-classic/apps/myapp/Viewport.css');
        write(workspace, 'theme-dark/apps/myapp/Viewport.css');
        write(workspace, 'theme-light/apps/myapp/Viewport.css');

        expect(skippedCssFolders([engine, workspace])).toEqual([
            {folder: 'theme-dark',  root: workspace},
            {folder: 'theme-light', root: workspace}
        ]);

        // A Global.css that declares a theme class makes the folder a theme of its own
        write(workspace, 'theme-dark/Global.css', '.neo-theme-dark-custom {--neo-color-scheme: dark}');

        expect(skippedCssFolders([engine, workspace])).toEqual([{folder: 'theme-light', root: workspace}]);

        [engine, workspace].forEach(root => fs.rmSync(root, {recursive: true, force: true}))
    });

    test('the shipped CSS root has no skipped folder', () => {
        expect(skippedCssFolders([cssRoot])).toEqual([])
    })
});
