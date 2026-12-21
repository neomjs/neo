import {expect, test}                 from '@playwright/test';
import {execFile}                     from 'node:child_process';
import fs                             from 'fs';
import os                             from 'os';
import path                           from 'path';
import {promisify}                    from 'node:util';
import {fileURLToPath, pathToFileURL} from 'url';
import {resolveStartTheme}            from '../../../../src/util/Theme.mjs';

/**
 * `MicroLoader` stays a minimal 4-line config + `Main.mjs` bootstrap with zero theme logic, while the App worker
 * (`Neo.worker.App#resolveWindowThemes`) expands `themeCatalog` from its single `theme-map.json` fetch and settles
 * `startTheme` through `Neo.util.Theme#resolveStartTheme`. One table drives both the worker and the util.
 */
const
    repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..'),
    execute  = promisify(execFile),
    themes   = ['neo-theme-neo-light', 'neo-theme-neo-dark', 'neo-theme-grace-light', 'neo-theme-grace-dark'],
    catalog  = ['neo-theme-ada-dark', 'neo-theme-ada-light', 'neo-theme-mnemosyne-dark', 'neo-theme-mnemosyne-light', 'neo-theme-neo-dark', 'neo-theme-neo-light'],
    table    = [
        {name: 'nothing requested, stored or preferred', themes, expected: 'neo-theme-neo-light'},
        {name: 'a configured ?theme= beats storage and the OS', themes, search: '?theme=neo-theme-grace-dark', stored: 'neo-theme-neo-dark', prefersDarkTheme: true, expected: 'neo-theme-grace-dark'},
        {name: 'an unconfigured ?theme= maps to its scheme', themes, search: '?theme=neo-theme-emmy-dark', expected: 'neo-theme-neo-dark'},
        {name: 'an unrelated ?theme= is ignored', themes, search: '?theme=sepia', stored: 'neo-theme-grace-light', expected: 'neo-theme-grace-light'},
        {name: 'a stored choice beats the OS', themes, stored: 'neo-theme-grace-light', prefersDarkTheme: true, expected: 'neo-theme-grace-light'},
        {name: 'an unconfigured stored choice falls through', themes, stored: 'neo-theme-retired', prefersDarkTheme: true, expected: 'neo-theme-neo-dark'},
        {name: 'a dark OS picks a configured Neo Dark', themes, prefersDarkTheme: true, expected: 'neo-theme-neo-dark'},
        {name: 'a dark OS without Neo Dark picks the first theme\'s own dark scheme', themes: ['neo-theme-grace-light', 'neo-theme-grace-dark'], prefersDarkTheme: true, expected: 'neo-theme-grace-dark'},
        {name: 'a dark-first app keeps its theme on a light OS', themes: ['neo-theme-mnemosyne-dark', 'neo-theme-mnemosyne-light'], expected: 'neo-theme-mnemosyne-dark'},
        {name: 'a catalog app keeps its dark default on a dark OS', themes: ['neo-theme-mnemosyne-dark', 'neo-theme-mnemosyne-light'], catalog, prefersDarkTheme: true, expected: 'neo-theme-mnemosyne-dark'},
        {name: 'a catalog pair follows the OS within itself', themes: ['neo-theme-ada-light', 'neo-theme-ada-dark'], catalog, prefersDarkTheme: true, expected: 'neo-theme-ada-dark'},
        {name: 'a catalog app honours a request for any registered theme', themes: ['neo-theme-ada-light', 'neo-theme-ada-dark'], catalog, search: '?theme=neo-theme-neo-dark', expected: 'neo-theme-neo-dark'},
        {name: 'an app-configured startTheme wins over the light OS and first theme', themes, startTheme: 'neo-theme-neo-dark', expected: 'neo-theme-neo-dark'},
        {name: 'an app-configured startTheme wins even when omitted from default themes', themes: ['neo-theme-light', 'neo-theme-dark', 'neo-theme-neo-light'], startTheme: 'neo-theme-neo-dark', expected: 'neo-theme-neo-dark'},
        {name: 'a stored choice beats an app-configured startTheme', themes, startTheme: 'neo-theme-neo-dark', stored: 'neo-theme-grace-light', expected: 'neo-theme-grace-light'},
        {name: 'a ?theme= request beats an app-configured startTheme', themes, startTheme: 'neo-theme-neo-dark', search: '?theme=neo-theme-grace-light', expected: 'neo-theme-grace-light'}
    ];

test('MicroLoader stays minimal and hands neo-config.json to Main without fetching or resolving themes', async () => {
    const dir      = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'neo-microloader-minimal-'))),
          previous = {document: globalThis.document, fetch: globalThis.fetch, Neo: globalThis.Neo},
          fetches  = [];

    try {
        fs.mkdirSync(path.join(dir, 'src'));
        fs.copyFileSync(path.join(repoRoot, 'src/MicroLoader.mjs'), path.join(dir, 'src/MicroLoader.mjs'));
        fs.writeFileSync(path.join(dir, 'neo-config.json'), JSON.stringify({
            mainPath       : './Main.mjs',
            themeCatalog   : true,
            themeStorageKey: 'theme',
            themes         : ['neo-theme-ada-light', 'neo-theme-ada-dark']
        }));
        fs.writeFileSync(path.join(dir, 'src/Main.mjs'), 'globalThis.resolveMinimalBoot(globalThis.Neo.config)');

        globalThis.document = {baseURI: pathToFileURL(path.join(dir, 'index.html')).href};
        globalThis.fetch    = async url => { fetches.push(String(url)); throw new Error('MicroLoader must not fetch') };

        const boot = new Promise(resolve => {globalThis.resolveMinimalBoot = resolve});

        await import(pathToFileURL(path.join(dir, 'src/MicroLoader.mjs')).href);

        const config = await boot;

        expect(fetches).toEqual([]);
        expect(config.themeCatalog).toBe(true);
        expect(config.themes).toEqual(['neo-theme-ada-light', 'neo-theme-ada-dark']);
        expect(config.startTheme).toBeUndefined()
    } finally {
        Object.assign(globalThis, previous);
        delete globalThis.resolveMinimalBoot;
        fs.rmSync(dir, {recursive: true, force: true})
    }
});

test('App worker settles the start theme Neo.util.Theme#resolveStartTheme resolves across all table rows', async () => {
    const script = `
        import Neo       from './src/Neo.mjs';
        import * as core from './src/core/_export.mjs';
        import {setup}   from './test/playwright/setup.mjs';

        setup({appConfig: {name: 'AppStartThemeTest'}, mockMain: false, neoConfig: {unitTestMode: true}});
        globalThis.postMessage = () => {};
        delete Neo.worker.App;

        const {default: app} = await import('./src/worker/App.mjs'),
              rows           = ${JSON.stringify(table)},
              results        = [];

        app.onRegisterRemote({className: 'Neo.main.addon.Stylesheet', destination: 'app', methods: ['addThemeFiles', 'setThemeMap'], origin: 'main'});

        for (const [index, row] of rows.entries()) {
            const windowId = 'win-' + index,
                  sent     = [];

            Object.assign(Neo.main.addon.Stylesheet, {
                addThemeFiles: async () => {},
                setThemeMap  : payload => sent.push(payload)
            });

            delete Neo.cssMap;
            app.initializedThemeWindows.clear();
            app.themedWindows.clear();
            app.themeMapRequest = Promise.resolve();
            Neo.windowConfigs = {};
            Neo.config.windowId = windowId;

            app.onRegisterNeoConfig({
                data: {
                    prefersDarkTheme: Boolean(row.prefersDarkTheme),
                    ...(row.startTheme !== undefined ? {startTheme: row.startTheme} : {}),
                    storedTheme     : row.stored ?? null,
                    themeCatalog    : Boolean(row.catalog),
                    themes          : [...row.themes],
                    url             : {search: row.search || ''},
                    windowId
                }
            });

            app.themedWindows.add(windowId);
            app.createThemeMap({
                themes: Object.fromEntries((row.catalog || row.themes).map(theme => [theme, []]))
            });

            const cfg = Neo.windowConfigs[windowId];

            results.push({
                configStartTheme: Neo.config.startTheme,
                dispatched      : sent[0]?.startTheme,
                startTheme      : cfg.startTheme,
                themes          : cfg.themes
            })
        }

        console.log(JSON.stringify(results));
        process.exit(0)
    `;

    const {stdout} = await execute(process.execPath, ['--input-type=module', '-e', script], {
        cwd: repoRoot, encoding: 'utf8', timeout: 15000
    });

    const results = JSON.parse(stdout.trim().split('\n').at(-1));

    for (const [index, row] of table.entries()) {
        const {expected, name, prefersDarkTheme=false, search='', startTheme=null, stored=null, themes} = row,
              worker = results[index],
              util   = resolveStartTheme({offered: worker.themes, prefersDarkTheme, startTheme, stored, themes, url: {search}});

        expect(util, `${name}: the util`).toBe(expected);
        expect(worker.startTheme, `${name}: App worker windowConfig.startTheme`).toBe(util);
        expect(worker.configStartTheme, `${name}: App worker Neo.config.startTheme`).toBe(util);
        expect(worker.dispatched, `${name}: Stylesheet.setThemeMap startTheme`).toBe(util)
    }
});

test('App worker logs a warning naming the theme-map URL and falls back to configured themes on catalog load failure', async () => {
    const script = `
        import Neo       from './src/Neo.mjs';
        import * as core from './src/core/_export.mjs';
        import {setup}   from './test/playwright/setup.mjs';

        setup({appConfig: {name: 'ThemeMapWarnTest'}, mockMain: false, neoConfig: {unitTestMode: true}});
        globalThis.postMessage = () => {};
        globalThis.location    = {href: 'https://neo.test/src/worker/App.mjs'};
        globalThis.fetch       = async () => ({ok: false, status: 404});
        delete Neo.worker.App;

        const warnings         = [],
              origWarn         = console.warn,
              {default: app}   = await import('./src/worker/App.mjs');

        console.warn = msg => warnings.push(String(msg));

        app.themeMapRequest   = null;
        app.vdomHelperPromise = Promise.resolve();
        app.importApp         = async () => ({onStart: () => {}});

        Neo.windowConfigs = {};
        Neo.config.windowId = 'win-404';
        app.onRegisterNeoConfig({
            data: {
                appPath     : 'apps/demo/app.mjs',
                environment : 'development',
                themeCatalog: true,
                themes      : ['neo-theme-ada-light', 'neo-theme-ada-dark'],
                url         : {search: ''},
                windowId    : 'win-404'
            }
        });

        await app.onLoadApplication({windowId: 'win-404'});

        console.warn = origWarn;
        console.log(JSON.stringify({
            startTheme: Neo.windowConfigs['win-404'].startTheme,
            themes    : Neo.windowConfigs['win-404'].themes,
            warnings
        }));
        process.exit(0)
    `;

    const {stdout} = await execute(process.execPath, ['--input-type=module', '-e', script], {
        cwd: repoRoot, encoding: 'utf8', timeout: 15000
    });

    const result = JSON.parse(stdout.trim().split('\n').at(-1));

    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('Could not load the theme catalog from https://neo.test/resources/theme-map.json: HTTP 404');
    expect(result.themes).toEqual(['neo-theme-ada-light', 'neo-theme-ada-dark']);
    expect(result.startTheme).toBe('neo-theme-ada-light')
});
