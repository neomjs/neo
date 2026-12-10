#!/usr/bin/env node

import fs                from 'node:fs';
import path              from 'node:path';
import {createInterface} from 'node:readline/promises';
import postcss           from 'postcss';
import selectorParser    from 'postcss-selector-parser';
import {fileURLToPath}   from 'node:url';
import {parseArgs}       from 'node:util';
import {
    extractThemeClasses,
    resolveThemeClassMap,
    resolveThemeFolders
}                           from '../util/themeCss.mjs';
import {themeCssRoots}      from '../util/themeCssRoots.mjs';
import {
    applyOklchPaletteToGlobalCss,
    inspectGeneratedThemePalette,
    parseCliPaletteArgs
}                           from '../util/themeOklchPalette.mjs';

const baseFolderPattern  = /^[a-z0-9]+(?:[_-][a-z0-9]+)*$/i,
      destinationPattern = /^theme-[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * @summary The theme source roots the generator reads ({@link themeCssRoots}). It recognises the Engine
 * checkout by the exact package name `neo.mjs`, so a workspace named like `neo.mjs-demo` stays a consumer.
 * @param {String} cwd Workspace or Engine repository root.
 * @returns {String[]}
 */
function themeRoots(cwd) {
    const {name} = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));

    return themeCssRoots(cwd, {insideNeo: name === 'neo.mjs'})
}

/**
 * @summary Resolves the selectable base theme folders and their `.neo-theme-*` selector classes across
 * `themeRoots(cwd)`, sharing one validation policy between `listThemes` and `generateTheme`.
 * @param {String} cwd Workspace or Engine repository root.
 * @returns {{roots: String[], selectable: Map<String, String[]>}}
 */
function collectSelectableThemes(cwd) {
    const roots      = themeRoots(cwd),
          classMap   = resolveThemeClassMap({cssRoots: roots, includeWorkspaceMap: false}),
          candidates = resolveThemeFolders({cssRoots: roots, includeWorkspaceMap: false}),
          selectable = new Map();

    for (const folder of candidates) {
        if (!baseFolderPattern.test(folder) || folder === 'src' || folder === 'theme-base') {
            continue
        }

        let effectiveGlobal = null,
            hasDirectory    = false,
            hasSymlink      = false;

        for (const root of roots) {
            const dirPath = path.join(root, folder);

            if (!fs.existsSync(dirPath)) continue;

            const stat = fs.lstatSync(dirPath);

            if (stat.isSymbolicLink()) {
                hasSymlink = true;
                break
            }

            if (!stat.isDirectory()) continue;

            hasDirectory = true;

            const globalPath = path.join(dirPath, 'Global.css');

            if (fs.existsSync(globalPath)) {
                const globalStat = fs.lstatSync(globalPath);

                if (globalStat.isSymbolicLink()) {
                    hasSymlink = true;
                    break
                }

                if (globalStat.isFile()) {
                    effectiveGlobal = globalPath
                }
            }
        }

        if (hasSymlink || !hasDirectory || !effectiveGlobal) {
            continue
        }

        const declaredInGlobal = extractThemeClasses(fs.readFileSync(effectiveGlobal, 'utf8')),
              mappedClasses    = Object.entries(classMap)
                  .filter(([, folders]) => folders.includes(folder))
                  .map(([themeClass]) => themeClass)
                  .sort(),
              baseClasses      = declaredInGlobal.length > 0 ? declaredInGlobal : mappedClasses;

        if (baseClasses.length > 0) {
            selectable.set(folder, baseClasses)
        }
    }

    return {roots, selectable}
}

/**
 * @summary Lists selectable base themes across Engine, component packages and workspace via `theme-map.json`
 * and `Global.css` `.neo-theme-*` class declarations, excluding `src`, `theme-base`, and non-generatable folders.
 * @param {String} cwd Workspace or Engine repository root.
 * @returns {String[]}
 */
export function listThemes(cwd) {
    return [...collectSelectableThemes(fs.realpathSync(cwd)).selectable.keys()].sort();
}

/**
 * @summary Builds the selector-class replacement map for `baseClasses` → `themeName`, preserving
 * `-light` / `-dark` scheme suffixes when a single base folder declares multiple theme classes.
 * @param {String[]} baseClasses Sorted `.neo-theme-*` classes declared by the base theme.
 * @param {String} themeName Destination theme folder name (`theme-<slug>`).
 * @returns {Map<String, String>}
 */
function buildClassReplacementMap(baseClasses, themeName) {
    const slug         = themeName.replace(/^theme-/, ''),
          targetPrefix = `neo-theme-${slug}`,
          replacements = new Map();

    if (baseClasses.length === 1) {
        replacements.set(baseClasses[0], targetPrefix);
        return replacements
    }

    for (const baseClass of baseClasses) {
        const schemeMatch = baseClass.match(/-(light|dark)$/);

        replacements.set(
            baseClass,
            schemeMatch ? `${targetPrefix}-${schemeMatch[1]}` : `${targetPrefix}-${baseClass.replace(/^neo-theme-/, '')}`
        )
    }

    return replacements
}

/**
 * @summary Retargets a theme's selectors to the new theme class(es). Relative `@import` URLs need no
 * rewrite: the browser resolves them against the built sheet, and the build mirrors the source tree.
 * @param {String} content CSS source.
 * @param {String} source Original file.
 * @param {Map<String, String>} replacements Base class → target class map.
 * @returns {String}
 */
function retargetCss(content, source, replacements) {
    const root = postcss.parse(content, {from: source});

    root.walkRules(rule => {
        if ([...replacements.keys()].some(baseClass => rule.selector.includes(baseClass))) {
            rule.selector = selectorParser(selectors => selectors.walkClasses(node => {
                if (replacements.has(node.value)) {
                    node.value = replacements.get(node.value)
                }
            })).processSync(rule.selector);
        }
    });

    return root.toString();
}

/**
 * @summary Orders theme class names for CLI display, placing `-light` before `-dark` within each shared family stem.
 * @param {String[]} classes Declared theme class names.
 * @returns {String[]}
 */
export function orderThemeClasses(classes) {
    const schemeRank = cls => cls.endsWith('-light') ? 0 : cls.endsWith('-dark') ? 1 : 2,
          stemOf     = cls => cls.replace(/-(light|dark)$/, '');

    return [...classes].sort((a, b) => {
        const stemCmp = stemOf(a).localeCompare(stemOf(b));
        return stemCmp !== 0 ? stemCmp : schemeRank(a) - schemeRank(b) || a.localeCompare(b)
    })
}

/**
 * @summary Creates an editable theme without changing existing themes or application config.
 * Copy-only mode snapshots the full base theme directory; when opt-in `palette` `{hue, chroma}` slot
 * inputs are supplied, emits `Global.css` only (inheriting shared widget bindings from `theme-base`),
 * rewrites the 7x11 `--neo-palette-<slot>-<grade>` ramp once (fitting chroma into unclamped linear-sRGB
 * at fixed lightness and hue), and reports any remaining role-contrast failures through `onDiagnostics`.
 * @param {Object} options
 * @param {String} options.cwd Workspace or Engine repository root.
 * @param {String} [options.baseTheme] Existing theme folder resolved from the theme map (defaults to `'theme-neo'` when `palette` is supplied).
 * @param {String} options.themeName New theme folder, e.g. `theme-acme`.
 * @param {Object<String, {chroma: Number, hue: Number}|Number[]>} [options.palette] Opt-in 7-slot `{hue, chroma}` authoring input.
 * @param {Number[]|String} [options.lightness] Optional 11-grade descending OKLCH lightness ladder for `palette`.
 * @param {Function} [options.onDiagnostics] Optional callback invoked with `{allFailures, failures, names, palettes}` when `palette` is supplied.
 * @returns {String} Absolute generated theme directory.
 */
export function generateTheme({cwd, baseTheme, themeName, palette, lightness, onDiagnostics}) {
    cwd = fs.realpathSync(cwd);

    const hasPalette = palette !== undefined;

    if (lightness !== undefined && !hasPalette) {
        throw new Error('Lightness ladder requires opt-in palette slot inputs.');
    }

    if (hasPalette && baseTheme === undefined) {
        baseTheme = 'theme-neo';
    }

    if (typeof themeName !== 'string' || !destinationPattern.test(themeName) || themeName === 'theme-base') {
        throw new Error('Theme names must use theme- followed by lowercase letters, numbers and single hyphens.');
    }

    if (typeof baseTheme !== 'string' || !baseFolderPattern.test(baseTheme) || baseTheme === 'src' || baseTheme === 'theme-base') {
        throw new Error(`Invalid base theme folder: ${baseTheme}`);
    }

    const {roots, selectable} = collectSelectableThemes(cwd),
          baseClasses         = selectable.get(baseTheme),
          destination         = path.join(cwd, 'resources/css', themeName),
          files               = new Map();

    if (!baseClasses?.length) {
        throw new Error(`Unknown base theme: ${baseTheme}`);
    }

    const replacements = buildClassReplacementMap(baseClasses, themeName);

    for (const root of roots) {
        if (fs.existsSync(path.join(root, themeName))) {
            throw new Error(`Theme already exists: ${themeName}`);
        }
    }

    for (const directory of ['resources', 'resources/css', `resources/css/${themeName}`]) {
        const target = path.join(cwd, directory);
        if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) {
            throw new Error(`Refusing symbolic link destination: ${target}`);
        }
    }

    /**
     * @summary Reads and validates the complete source tree before creating a destination.
     * @param {String} directory Source directory.
     * @param {String} baseRoot Source theme root.
     * @returns {void}
     */
    function visit(directory, baseRoot) {
        if (fs.lstatSync(directory).isSymbolicLink()) throw new Error(`Refusing symbolic link source: ${directory}`);

        for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
            const source   = path.join(directory, entry.name),
                  relative = path.relative(baseRoot, source);

            if (hasPalette && relative !== 'Global.css') {
                continue;
            }

            if (entry.isDirectory()) {
                visit(source, baseRoot);
            } else if (entry.isFile()) {
                const content = fs.readFileSync(source);
                files.set(relative, source.endsWith('.css')
                    ? retargetCss(content.toString('utf8'), source, replacements)
                    : content);
            } else {
                throw new Error(`Unsupported theme source: ${source}`);
            }
        }
    }

    for (const root of roots) {
        const baseRoot = path.join(root, baseTheme);
        if (fs.existsSync(baseRoot)) visit(baseRoot, baseRoot);
    }

    if (!files.has('Global.css')) throw new Error(`Base theme must contain Global.css: ${baseTheme}`);

    if (hasPalette) {
        const {css} = applyOklchPaletteToGlobalCss({
            baseTheme,
            globalCss: String(files.get('Global.css')),
            lightness,
            palette
        });

        files.set('Global.css', css);
    }

    fs.mkdirSync(path.dirname(destination), {recursive: true});
    fs.mkdirSync(destination);

    try {
        for (const [relative, content] of files) {
            const target = path.join(destination, relative);
            fs.mkdirSync(path.dirname(target), {recursive: true});
            fs.writeFileSync(target, content, {flag: 'wx'});
        }
    } catch (error) {
        fs.rmSync(destination, {recursive: true, force: true});
        throw error;
    }

    if (hasPalette) {
        const diagnostics = inspectGeneratedThemePalette({
            cwd,
            roots,
            themeClasses: [...replacements.values()],
            themeName
        });
        onDiagnostics?.(diagnostics);
    }

    return destination;
}

/**
 * @summary Runs the interactive or flag-driven theme generator.
 * @returns {Promise<void>}
 */
async function main() {
    const {values: options} = parseArgs({options: {
        base       : {type: 'string', short: 'b'},
        help       : {type: 'boolean', short: 'h'},
        lightness  : {type: 'string', short: 'l'},
        name       : {type: 'string', short: 'n'},
        noquestions: {type: 'boolean'},
        palette    : {type: 'string', short: 'p'},
        slot       : {type: 'string', short: 's', multiple: true}
    }}), cwd = process.cwd();

    if (options.help) {
        console.log('Create an editable workspace theme from an existing theme.\n\n' +
            'Usage: create-theme [options]\n' +
            '  -b, --base <theme>              Base folder, e.g. theme-neo or theme-classic\n' +
            '  -n, --name <theme>              New folder, e.g. theme-acme\n' +
            '  -s, --slot <slot=hue,chroma>    Repeatable 7-slot OKLCH ramp input (neutral, accent, brand, danger, warning, success, info)\n' +
            '  -p, --palette <json-or-file>    JSON object or file path mapping 7 slots to {hue, chroma} or [hue, chroma] (or {slots, lightness})\n' +
            '  -l, --lightness <l50,...,l950>  Optional 11 descending OKLCH lightness values in (0, 1)\n' +
            '  --noquestions                   Require explicit --name and --base (defaults --base to theme-neo with --slot/--palette)\n' +
            '  -h, --help                      Display help');
        return;
    }

    const rampOptions = parseCliPaletteArgs({
        lightness: options.lightness,
        palette  : options.palette,
        slot     : options.slot
    }, cwd);

    if (rampOptions && !options.base) {
        options.base = 'theme-neo';
    }

    if (!options.noquestions && (!options.name || !options.base)) {
        if (!process.stdin.isTTY) throw new Error('Pass --name and --base with --noquestions for unattended use.');

        const input = createInterface({input: process.stdin, output: process.stdout});

        try {
            if (!options.name) options.name = (await input.question('New theme folder (theme-acme): ')).trim();
            if (!options.base) {
                console.log(`Available base themes: ${listThemes(cwd).join(', ')}`);
                options.base = (await input.question('Base theme: ')).trim();
            }
        } finally {
            input.close();
        }
    }

    let paletteDiagnostics = null;

    const destination = generateTheme({
              cwd,
              baseTheme: options.base,
              themeName: options.name,
              ...(rampOptions ?? {}),
              onDiagnostics: diagnostics => { paletteDiagnostics = diagnostics; }
          }),
          declaredClasses = orderThemeClasses(extractThemeClasses(fs.readFileSync(path.join(destination, 'Global.css'), 'utf8'))),
          targetClasses   = (declaredClasses.length ? declaredClasses : [`neo-${options.name}`])
              .map(cls => `"${cls}"`)
              .join(', ');

    console.log(`Created ${destination}`);

    if (paletteDiagnostics) {
        if (paletteDiagnostics.failures.length === 0) {
            console.log(`Palette check: PASS (${paletteDiagnostics.palettes.join(', ')}) — all role-contrast floors met.`);
        } else {
            console.log(
                `Palette contrast warnings (${paletteDiagnostics.failures.length}) — adjust role bindings or slot chroma/lightness in resources/css/${options.name}/Global.css:`
            );
            for (const failure of paletteDiagnostics.failures) {
                console.log(`  ${failure}`);
            }
        }
    }

    console.log(
        declaredClasses.length > 1
            ? `Add ${targetClasses} to your application's neo-config.json themes array to select them.`
            : `Add ${targetClasses} to your application's neo-config.json themes array to select it.`
    );
    console.log(`Build with: node ${path.relative(cwd, fileURLToPath(new URL('../build/themes.mjs', import.meta.url)))} -n -e dev -t ${options.name}`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch(error => {
        console.error(error.message);
        process.exitCode = 1;
    });
}
