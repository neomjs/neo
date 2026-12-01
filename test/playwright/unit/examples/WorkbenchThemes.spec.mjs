import {expect, test}         from '@playwright/test';
import fs                     from 'fs';
import path                   from 'path';
import {fileURLToPath}        from 'url';
import {resolveThemeClassMap} from '../../../../buildScripts/util/themeCss.mjs';

/**
 * Every workbench example offers the whole theme catalog. The Inspector's ThemeSwitcher lists the themes its window
 * loads, and each example app declares those in its own `neo-config.json`, so a theme added to `resources/css`
 * fails here until every workbench declares it. The catalog is the one the theme build writes to the generated
 * `resources/theme-map.json`, derived from the committed sources so the check needs no build.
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
function themesOf(app) {
    return JSON.parse(fs.readFileSync(path.join(repoRoot, app, 'neo-config.json'), 'utf8')).themes ?? []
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

test('every workbench example offers every theme in the catalog', () => {
    const missing = apps.flatMap(app => catalog.filter(theme => !themesOf(app).includes(theme)).map(theme => `${app}: ${theme}`));

    expect(missing).toEqual([])
});

test('every workbench example lists each light and dark pair side by side', () => {
    const family = theme => theme.replace(/-(light|dark)$/, ''),
          split  = apps.filter(app => themesOf(app).some((theme, index, themes) => {
              const mates = themes.filter(other => other !== theme && family(other) === family(theme));
              return mates.length > 0 && mates.every(mate => Math.abs(themes.indexOf(mate) - index) !== 1)
          }));

    expect(split).toEqual([])
});
