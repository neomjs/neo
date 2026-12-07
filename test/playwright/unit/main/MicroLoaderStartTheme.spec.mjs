import {expect, test}                 from '@playwright/test';
import fs                             from 'fs';
import os                             from 'os';
import path                           from 'path';
import {fileURLToPath, pathToFileURL} from 'url';
import {resolveStartTheme}            from '../../../../src/util/Theme.mjs';

/**
 * `MicroLoader` ships alone, so it keeps its own copy of `Neo.util.Theme#resolveStartTheme`. One table drives both:
 * a copied MicroLoader boots each row and hands Main its config, and the util resolves the same row from that config's
 * offered themes. A row with `catalog` boots a theme-catalog app, which offers every registered theme while the system
 * preference and the default keep reading the app's own configured order.
 */
const
    repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..'),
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
        {name: 'a catalog app honours a request for any registered theme', themes: ['neo-theme-ada-light', 'neo-theme-ada-dark'], catalog, search: '?theme=neo-theme-neo-dark', expected: 'neo-theme-neo-dark'}
    ];

/**
 * @summary Boots a copy of MicroLoader for one table row and resolves the config it hands to Main.
 * @param {Object}      row
 * @param {String[]}    [row.catalog]                The registered themes of a theme-catalog app
 * @param {Boolean}     [row.prefersDarkTheme=false]
 * @param {String}      [row.search='']
 * @param {String|null} [row.stored=null]
 * @param {String[]}    row.themes
 * @returns {Promise<{startTheme: String, themes: String[]}>}
 */
async function bootMicroLoader({catalog, prefersDarkTheme=false, search='', stored=null, themes}) {
    const dir      = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'neo-start-theme-'))),
          storage  = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
          previous = {document: globalThis.document, fetch: globalThis.fetch, matchMedia: globalThis.matchMedia, Neo: globalThis.Neo};

    try {
        fs.mkdirSync(path.join(dir, 'src'));
        fs.copyFileSync(path.join(repoRoot, 'src/MicroLoader.mjs'), path.join(dir, 'src/MicroLoader.mjs'));
        fs.writeFileSync(path.join(dir, 'neo-config.json'), JSON.stringify({mainPath: './Main.mjs', themeCatalog: !!catalog, themeStorageKey: 'theme', themes}));
        fs.writeFileSync(path.join(dir, 'src/Main.mjs'), 'globalThis.resolveStartThemeBoot(globalThis.Neo.config)');

        globalThis.document   = {baseURI: pathToFileURL(path.join(dir, 'index.html')).href, location: {search}};
        globalThis.fetch      = async () => ({ok: true, json: async () => ({themes: Object.fromEntries((catalog || []).map(theme => [theme, []]))})});
        globalThis.matchMedia = () => ({matches: prefersDarkTheme});
        Object.defineProperty(globalThis, 'localStorage', {
            configurable: true,
            value       : {getItem: key => key === 'theme' ? stored : null},
            writable    : true
        });

        const boot = new Promise(resolve => {globalThis.resolveStartThemeBoot = resolve});

        await import(pathToFileURL(path.join(dir, 'src/MicroLoader.mjs')).href);

        return await boot
    } finally {
        Object.assign(globalThis, previous);
        storage ? Object.defineProperty(globalThis, 'localStorage', storage) : delete globalThis.localStorage;
        delete globalThis.resolveStartThemeBoot;
        fs.rmSync(dir, {recursive: true, force: true})
    }
}

test('MicroLoader settles the start theme Neo.util.Theme#resolveStartTheme resolves', async () => {
    for (const row of table) {
        const {expected, name, prefersDarkTheme=false, search='', stored=null, themes} = row,
              booted = await bootMicroLoader(row),
              util   = resolveStartTheme({offered: booted.themes, prefersDarkTheme, stored, themes, url: {search}});

        expect(util, `${name}: the util`).toBe(expected);
        expect(booted.startTheme, `${name}: MicroLoader`).toBe(util)
    }
});
