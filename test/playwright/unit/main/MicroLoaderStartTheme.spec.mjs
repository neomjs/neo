import {expect, test}                 from '@playwright/test';
import fs                             from 'fs';
import os                             from 'os';
import path                           from 'path';
import {fileURLToPath, pathToFileURL} from 'url';
import {resolveStartTheme}            from '../../../../src/util/Theme.mjs';

/**
 * `MicroLoader` ships alone, so it keeps its own copy of `Neo.util.Theme#resolveStartTheme`. One table drives both:
 * the util's function directly, and a copied MicroLoader through a boot whose settled `Neo.config.startTheme` Main reads.
 */
const
    repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..'),
    themes   = ['neo-theme-neo-light', 'neo-theme-neo-dark', 'neo-theme-grace-light', 'neo-theme-grace-dark'],
    table    = [
        {name: 'nothing requested, stored or preferred', themes},
        {name: 'a configured ?theme= beats storage and the OS', themes, search: '?theme=neo-theme-grace-dark', stored: 'neo-theme-neo-dark', prefersDarkTheme: true},
        {name: 'an unconfigured ?theme= maps to its scheme', themes, search: '?theme=neo-theme-emmy-dark'},
        {name: 'an unrelated ?theme= is ignored', themes, search: '?theme=sepia', stored: 'neo-theme-grace-light'},
        {name: 'a stored choice beats the OS', themes, stored: 'neo-theme-grace-light', prefersDarkTheme: true},
        {name: 'an unconfigured stored choice falls through', themes, stored: 'neo-theme-retired', prefersDarkTheme: true},
        {name: 'a dark OS picks Neo Dark', themes, prefersDarkTheme: true},
        {name: 'a dark OS without Neo Dark keeps the first theme', themes: ['neo-theme-grace-light', 'neo-theme-grace-dark'], prefersDarkTheme: true}
    ];

/**
 * @summary Boots a copy of MicroLoader for one table row and resolves the start theme its config hands to Main.
 * @param {Object}      row
 * @param {Boolean}     [row.prefersDarkTheme=false]
 * @param {String}      [row.search='']
 * @param {String|null} [row.stored=null]
 * @param {String[]}    row.themes
 * @returns {Promise<String>}
 */
async function bootMicroLoader({prefersDarkTheme=false, search='', stored=null, themes}) {
    const dir      = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'neo-start-theme-'))),
          storage  = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
          previous = {document: globalThis.document, matchMedia: globalThis.matchMedia, Neo: globalThis.Neo};

    try {
        fs.mkdirSync(path.join(dir, 'src'));
        fs.copyFileSync(path.join(repoRoot, 'src/MicroLoader.mjs'), path.join(dir, 'src/MicroLoader.mjs'));
        fs.writeFileSync(path.join(dir, 'neo-config.json'), JSON.stringify({mainPath: './Main.mjs', themeStorageKey: 'theme', themes}));
        fs.writeFileSync(path.join(dir, 'src/Main.mjs'), 'globalThis.resolveStartThemeBoot(globalThis.Neo.config.startTheme)');

        globalThis.document   = {baseURI: pathToFileURL(path.join(dir, 'index.html')).href, location: {search}};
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
    const settled = [];

    for (const row of table) {
        const {name, prefersDarkTheme=false, search='', stored=null, themes} = row,
              expected = resolveStartTheme({prefersDarkTheme, stored, themes, url: {search}});

        settled.push(expected);
        expect(await bootMicroLoader(row), name).toBe(expected)
    }

    // The table reaches every rule: each of the four themes settles for some row
    expect(new Set(settled)).toEqual(new Set(themes))
});
