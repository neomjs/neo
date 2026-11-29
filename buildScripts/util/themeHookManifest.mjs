import fs                                from 'node:fs';
import path                              from 'node:path';
import postcss                           from 'postcss';
import {cssFiles, effectiveThemeGlobals} from './themeCss.mjs';
import {kindOf}                          from './themeNameShapes.mjs';
import {randomUUID}                      from 'node:crypto';

/**
 * Build-relative destination for the CSS hook manifest.
 * @type {String}
 */
export const THEME_HOOK_MANIFEST_PATH = 'resources/theme-hooks.json';

const variable = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\bvar\(\s*(--[\w-]+)/gi;

/**
 * @summary Reads variable references from a CSS value, including fallbacks and excluding quoted text.
 * @param {String} value Declaration value.
 * @returns {String[]} Referenced custom properties in source order.
 */
function variableNames(value) {
    return [...value.matchAll(variable)].map(match => match[1]).filter(Boolean)
}

/**
 * @summary Builds a read-only index of public CSS hooks from the effective theme source roots.
 * @description Shared declarations and structural readers identify each hook. The manifest describes
 * source bindings; the browser still determines the computed value for each instance and theme.
 * @param {String[]} cssRoots Engine, package and workspace CSS roots in override order.
 * @returns {Object} Versioned role names and component hook records keyed by CSS-relative path.
 */
export function createThemeHookManifest(cssRoots) {
    const sheets     = new Map(),
          roles      = new Set(),
          components = new Map();

    for (const root of cssRoots) {
        for (const layer of ['src', 'theme-base']) {
            const folder = path.join(root, layer);

            if (!fs.existsSync(folder)) continue;

            for (const source of cssFiles(folder)) {
                const component = path.relative(folder, source).split(path.sep).join('/'),
                      filename  = layer + '/' + component;

                sheets.set(filename, {component, layer, source})
            }
        }
    }

    for (const source of effectiveThemeGlobals(cssRoots).values()) {
        postcss.parse(fs.readFileSync(source, 'utf8'), {from: source}).walkDecls(decl => {
            if (kindOf(decl.prop) === 'role') roles.add(decl.prop)
        })
    }

    for (const filename of [...sheets.keys()].sort()) {
        const {component, layer, source} = sheets.get(filename),
              hooks                      = components.get(component) ?? new Map();

        const getHook = name => {
            if (!hooks.has(name)) hooks.set(name, {name, declaredIn: new Set(), roles: new Set(), readers: []});
            return hooks.get(name)
        };

        postcss.parse(fs.readFileSync(source, 'utf8'), {from: source}).walkDecls(decl => {
            const names = new Set(variableNames(decl.value));

            if (kindOf(decl.prop) === 'component') {
                const hook = getHook(decl.prop);

                hook.declaredIn.add(filename);
                names.forEach(name => {
                    if (kindOf(name) === 'role') hook.roles.add(name)
                })
            }

            if (layer === 'src') {
                names.forEach(name => {
                    if (kindOf(name) === 'component') {
                        getHook(name).readers.push({
                            property: decl.prop,
                            selector: decl.parent.selector ?? '',
                            line    : decl.source.start.line
                        })
                    }
                })
            }
        });

        if (hooks.size) components.set(component, hooks)
    }

    return {
        schemaVersion: 1,
        roles        : [...roles].sort(),
        components   : Object.fromEntries([...components.keys()].sort().map(component => {
            const hooks = components.get(component);

            return [component, [...hooks.keys()].sort().map(name => {
                const hook = hooks.get(name);

                return {
                    name,
                    declaredIn: [...hook.declaredIn],
                    roles     : [...hook.roles].sort(),
                    readers   : hook.readers
                }
            })]
        }))
    }
}

/**
 * @summary Replaces a published manifest in one rename so readers get a complete snapshot.
 * @param {String} destination Manifest path.
 * @param {String} serialized Serialized manifest.
 */
export function publishThemeHookManifest(destination, serialized) {
    const temporary = destination + '.' + randomUUID() + '.tmp';

    fs.mkdirSync(path.dirname(destination), {recursive: true});
    try {
        fs.writeFileSync(temporary, serialized, {flag: 'wx'});
        fs.renameSync(temporary, destination)
    } finally {
        fs.rmSync(temporary, {force: true})
    }
}
