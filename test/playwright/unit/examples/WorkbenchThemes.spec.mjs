import {expect, test}         from '@playwright/test';
import fs                     from 'fs';
import path                   from 'path';
import {fileURLToPath}        from 'url';
import {resolveThemeClassMap} from '../../../../buildScripts/util/themeCss.mjs';
import {expandThemeCatalog}   from '../../../../src/util/Theme.mjs';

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

test('expandThemeCatalog resolves a new pair in App worker order and preserves the configured first theme', () => {
    const catalogMap = {
        'neo-theme-new-dark'     : ['theme-new'],
        'neo-theme-fixture-light': ['theme-fixture'],
        'neo-theme-new-light'    : ['theme-new'],
        'neo-theme-fixture-dark' : ['theme-fixture'],
        'neo-theme-single'       : ['theme-single']
    };

    expect(expandThemeCatalog({
        catalog  : Object.keys(catalogMap),
        preferred: ['neo-theme-fixture-dark']
    })).toEqual([
        'neo-theme-fixture-dark', 'neo-theme-fixture-light', 'neo-theme-new-dark', 'neo-theme-new-light', 'neo-theme-single'
    ]);

    expect(expandThemeCatalog({
        catalog  : Object.keys(catalogMap),
        preferred: ['neo-theme-fixture-dark'],
        requested: 'neo-theme-new-light'
    })).toEqual([
        'neo-theme-new-light', 'neo-theme-new-dark', 'neo-theme-fixture-dark', 'neo-theme-fixture-light', 'neo-theme-single'
    ])
});
