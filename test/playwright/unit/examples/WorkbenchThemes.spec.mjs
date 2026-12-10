import {expect, test}                 from '@playwright/test';
import fs                             from 'fs';
import os                             from 'os';
import path                           from 'path';
import {fileURLToPath, pathToFileURL} from 'url';
import {resolveThemeClassMap}         from '../../../../buildScripts/util/themeCss.mjs';

/**
 * Every workbench keeps a start theme and opts into the generated catalog before its Inspector mounts.
 */
const
    repoRoot  = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..'),
    catalog   = Object.keys(resolveThemeClassMap({cssRoots: [path.join(repoRoot, 'resources/css')], includeWorkspaceMap: false})),
    workbench = /^import .*(ConfigurationViewport|StatesViewport)(\.mjs)?['"]/m;

/**
 * @summary Collects the app folders whose views extend the workbench, directly or through the field workbench.
 * @param {String} dir
 * @param {Set<String>} found
 * @returns {Set<String>} Repository-relative app folders.
 */
function workbenchApps(dir=path.join(repoRoot, 'examples'), found=new Set()) {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const file = path.join(dir, entry.name);

        if (entry.isDirectory()) {
            workbenchApps(file, found)
        } else if (entry.name.endsWith('.mjs') && fs.existsSync(path.join(dir, 'neo-config.json')) &&
            workbench.test(fs.readFileSync(file, 'utf8'))) {
            found.add(path.relative(repoRoot, dir))
        }
    }

    return found
}

/**
 * @param {String} app
 * @returns {String[]}
 */
function configOf(app) {
    return JSON.parse(fs.readFileSync(path.join(repoRoot, app, 'neo-config.json'), 'utf8'))
}

const apps = [...workbenchApps()].sort();

test('the scan finds the workbench examples', () => {
    expect(apps).toContain('examples/form/field/text');
    expect(apps).toContain('examples/button/base')
});

test('the catalog holds the shipped themes', () => {
    expect(catalog).toContain('neo-theme-neo-dark');
    expect(catalog).toContain('neo-theme-teal-alloy-light')
});

test('every workbench opts into the catalog and configures one registered start theme', () => {
    const invalid = apps.filter(app => {
        const {themeCatalog, themes} = configOf(app);

        return themeCatalog !== true || themes?.length !== 1 || !catalog.includes(themes[0])
    });

    expect(invalid).toEqual([])
});

test('MicroLoader resolves a new pair before Main and preserves the configured first theme', async () => {
    const dir      = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'neo-workbench-themes-'))),
          previous = {document: globalThis.document, fetch: globalThis.fetch, Neo: globalThis.Neo},
          start    = ['neo-theme-fixture-dark'],
          requests = [];

    try {
        const loader = path.join(dir, 'src', 'MicroLoader.mjs');

        fs.mkdirSync(path.dirname(loader));
        fs.copyFileSync(path.join(repoRoot, 'src/MicroLoader.mjs'), loader);
        fs.writeFileSync(path.join(dir, 'neo-config.json'), JSON.stringify({mainPath: './Main.mjs', themeCatalog: true, themes: start}));
        fs.writeFileSync(path.join(dir, 'src', 'Main.mjs'), 'globalThis.resolveWorkbenchBoot(globalThis.Neo.config.themes)');

        globalThis.document = {baseURI: pathToFileURL(path.join(dir, 'index.html')).href, location: {search: ''}};
        globalThis.fetch = async url => {
            requests.push(url.href);

            return {ok: true, json: async () => ({themes: {
                'neo-theme-new-dark'     : ['theme-new'],
                'neo-theme-fixture-light': ['theme-fixture'],
                'neo-theme-new-light'    : ['theme-new'],
                'neo-theme-fixture-dark' : ['theme-fixture'],
                'neo-theme-single'       : ['theme-single']
            }})}
        };

        const boot = new Promise(resolve => {globalThis.resolveWorkbenchBoot = resolve});

        await import(pathToFileURL(loader).href);
        expect(await boot).toEqual([
            'neo-theme-fixture-dark', 'neo-theme-fixture-light', 'neo-theme-new-dark', 'neo-theme-new-light', 'neo-theme-single'
        ]);
        expect(requests).toEqual([pathToFileURL(path.join(dir, 'resources/theme-map.json')).href])
    } finally {
        Object.assign(globalThis, previous);
        delete globalThis.resolveWorkbenchBoot;
        fs.rmSync(dir, {recursive: true, force: true})
    }
});
