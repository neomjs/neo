#!/usr/bin/env node
/**
 * @module buildScripts/util/check-theme-surfaces
 * @summary Guards that Workstation wears its theme: nothing names the palette the theme replaced, and Workstation's
 * own sheets paint no literal colour.
 *
 * Workstation's light and dark looks ship as theme Blue Slate, so its sheets read the theme's roles and its widgets
 * take the theme's per-widget values. Two checks hold that:
 *
 * 1. `[palette]` No sheet under `resources/css` and no module under `apps/workstation` names a `--workstation-*`
 *    variable, the palette the theme replaced.
 * 2. `[token-only]` No declaration in `resources/css/src/apps/workstation` gives a literal colour, custom properties
 *    included, except in a rule that {@link LITERAL_COLOURS_ALLOWED} lists with its reason. A literal inside a
 *    `var()` fallback is the defensive idiom and passes.
 */
import fs                          from 'node:fs';
import path                        from 'node:path';
import {fileURLToPath}             from 'node:url';
import postcss                     from 'postcss';
import isEntryModule               from './isEntryModule.mjs';
import {rawColours, stripVarCalls} from './themeCss.mjs';

const
    repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
    PALETTE  = /--workstation-[a-z0-9-]+/;

/**
 * The Workstation rules that keep a literal colour by design, keyed `<sheet below resources/css>|<selector>`, each
 * with its reason. An entry that matches no literal any more fails the run.
 * @type {Object<String,String>}
 */
export const LITERAL_COLOURS_ALLOWED = Object.freeze({
    'src/apps/workstation/Workspace.css|.workstation-film-cursor':
        'The recording pointer is one orange in every theme and scheme, so a film reads the same cursor'
});

/**
 * @summary Yields every file below a directory with the given extension. A missing directory yields nothing.
 * @param {String} dir
 * @param {String} extension
 * @returns {Generator<String>}
 */
function* walk(dir, extension) {
    if (!fs.existsSync(dir)) return;

    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const file = path.join(dir, entry.name);

        if (entry.isDirectory()) {
            yield* walk(file, extension)
        } else if (entry.name.endsWith(extension)) {
            yield file
        }
    }
}

/**
 * @summary Collects Workstation theme surface violations without exiting or logging.
 * @param {Object}                [options]
 * @param {Object<String,String>} [options.allowed=LITERAL_COLOURS_ALLOWED] Rules that keep a literal colour
 * @param {String}                [options.root=repoRoot]                   The repository root to read
 * @returns {String[]}
 */
export function collectThemeSurfaceFailures({allowed = LITERAL_COLOURS_ALLOWED, root = repoRoot} = {}) {
    const
        cssRoot  = path.join(root, 'resources/css'),
        failures = [],
        matched  = new Set(),
        relative = file => path.relative(root, file).replaceAll('\\', '/');

    for (const file of [...walk(cssRoot, '.css'), ...walk(path.join(root, 'apps/workstation'), '.mjs')]) {
        const name = fs.readFileSync(file, 'utf8').match(PALETTE)?.[0];

        name && failures.push(`[palette] ${relative(file)} names ${name}; Workstation's colours are theme Blue Slate's roles`)
    }

    for (const file of walk(path.join(cssRoot, 'src/apps/workstation'), '.css')) {
        postcss.parse(fs.readFileSync(file, 'utf8')).walkDecls(decl => {
            if (!rawColours(stripVarCalls(decl.value)).length) return;

            const key = `${path.relative(cssRoot, file).replaceAll('\\', '/')}|${decl.parent.selector}`;

            if (Object.hasOwn(allowed, key)) {
                matched.add(key)
            } else {
                failures.push(
                    `[token-only] ${relative(file)}:${decl.source.start.line} gives ${decl.prop} a literal colour ` +
                    `(${decl.value}); read a role`
                )
            }
        })
    }

    for (const key of Object.keys(allowed)) {
        matched.has(key) || failures.push(`[allowed] ${key} matches no literal colour any more; delete the entry`)
    }

    return failures
}

if (isEntryModule(import.meta.url)) {
    const failures = collectThemeSurfaceFailures();

    if (failures.length) {
        console.error('✗ Workstation theme guard FAILED:\n');
        failures.forEach(failure => console.error('    ' + failure));
        process.exit(1)
    }

    console.log('✓ Workstation theme guard: no palette name, and no literal colour outside the listed rule.')
}
