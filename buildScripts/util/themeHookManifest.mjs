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

const appOrExampleSheet = /^(?:(?:src|theme-base)\/)?(?:apps|examples)\//u,
      variable          = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\bvar\(\s*(--[\w-]+)/gi;

/**
 * @summary Reads variable references from a CSS value, including fallbacks and excluding quoted text.
 * @param {String} value Declaration value.
 * @returns {String[]} Referenced custom properties in source order.
 */
function variableNames(value) {
    return [...value.matchAll(variable)].map(match => match[1]).filter(Boolean)
}

/**
 * @summary Describes the source rule and its enclosing selectors without expanding CSS nesting.
 * @param {Object} declaration PostCSS declaration.
 * @returns {String} Outer-to-inner selector chain.
 */
function selectorChain(declaration) {
    const selectors = [];

    for (let node = declaration.parent; node; node = node.parent) {
        if (node.type === 'rule') selectors.push(node.selector)
    }

    return selectors.reverse().join(' › ')
}

/**
 * @summary Reads the effective sheets in filesystem override order and compiles their hook index.
 * @param {String[]} cssRoots Engine, package and workspace CSS roots in override order.
 * @returns {Object} Versioned role names and component hook records keyed by CSS-relative path.
 */
export function createThemeHookManifest(cssRoots) {
    const sources = new Map();

    for (const root of cssRoots) {
        for (const layer of ['src', 'theme-base']) {
            const folder = path.join(root, layer);

            if (!fs.existsSync(folder)) continue;

            for (const source of cssFiles(folder)) {
                const component = path.relative(folder, source).split(path.sep).join('/'),
                      filename  = layer + '/' + component;

                sources.set(filename, source)
            }
        }
    }

    for (const [layer, source] of effectiveThemeGlobals(cssRoots)) {
        sources.set(layer + '/Global.css', source)
    }

    const entries = [...sources]
        .filter(([filename]) => !appOrExampleSheet.test(filename))
        .map(([filename, source]) => [filename, fs.readFileSync(source, 'utf8')]);

    return compileThemeHookManifest(entries)
}

/**
 * @summary Compiles the public hook manifest from effective CSS sheet text.
 * @description Paths use forward slashes relative to `resources/css`, such as `src/button/Base.css`.
 * For duplicate paths, the last entry wins. `src/` and `theme-base/` supply component sheets,
 * and `<theme>/Global.css` supplies palette role names. App and example sheets in any of those
 * locations and other paths are ignored. The version 1 output keeps cross-file declarations and
 * readers grouped by sheet. Callers importing this from an installed package need PostCSS resolvable.
 * @param {Iterable<Array<String>>} entries CSS-relative filename and stylesheet text pairs.
 * @returns {Object} Versioned role names and component hook records keyed by CSS-relative path.
 */
export function compileThemeHookManifest(entries) {
    const sheets       = new Map(entries),
          roles        = new Set(),
          components   = new Map(),
          declarations = new Map();

    for (const filename of [...sheets.keys()].sort()) {
        const separator = filename.indexOf('/'),
              layer     = filename.slice(0, separator),
              component = filename.slice(separator + 1);

        if (separator < 0 || !filename.endsWith('.css') || appOrExampleSheet.test(filename)) continue;

        if (layer !== 'src' && layer !== 'theme-base') {
            if (component === 'Global.css') {
                postcss.parse(sheets.get(filename), {from: filename}).walkDecls(decl => {
                    if (kindOf(decl.prop) === 'role') roles.add(decl.prop)
                })
            }
            continue
        }

        const hooks = components.get(component) ?? new Map();

        const getReaders = name => {
            if (!hooks.has(name)) hooks.set(name, []);
            return hooks.get(name)
        };

        postcss.parse(sheets.get(filename), {from: filename}).walkDecls(decl => {
            const names = new Set(variableNames(decl.value));

            if (kindOf(decl.prop) === 'component') {
                const binding = declarations.get(decl.prop) ?? {paths: new Set(), roles: new Set()};

                binding.paths.add(filename);
                names.forEach(name => {
                    if (kindOf(name) === 'role') binding.roles.add(name)
                });
                declarations.set(decl.prop, binding);
                if (!hooks.has(decl.prop)) hooks.set(decl.prop, [])
            }

            if (layer === 'src') {
                names.forEach(name => {
                    if (kindOf(name) === 'component') {
                        getReaders(name).push({
                            property: decl.prop,
                            selector: selectorChain(decl),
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
                const binding = declarations.get(name);

                return {
                    name,
                    declaredIn: [...(binding?.paths ?? [])].sort(),
                    roles     : [...(binding?.roles ?? [])].sort(),
                    readers   : hooks.get(name)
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
