#!/usr/bin/env node
/**
 * @module buildScripts/util/check-css-vendor-prefixes
 * @summary Guards `resources/css/` against vendor-prefix cascade hazards and redundant `autoprefixer`-owned prefixes.
 *
 * `buildScripts/build/themes.mjs` runs `autoprefixer` (and `cssnano` in production/esm) on every stylesheet under
 * `resources/css/`. Hand-writing a vendor-prefixed property after its unprefixed sibling survives `cssnano`
 * deduplication in trailing position and can reset standard shorthands in Gecko (e.g., `-webkit-mask` after `mask`
 * resets `mask-composite` back to `add, add` in Firefox because Gecko ignores `-webkit-mask-composite: xor`).
 *
 * This guard parses every stylesheet with PostCSS and rejects:
 * 1. Any vendor-prefixed declaration appearing after its unprefixed sibling in the same rule block.
 * 2. Any hand-written vendor prefix owned by `autoprefixer` or Baseline standard CSS (`-webkit-mask*`,
 *    `-webkit-backdrop-filter`, `-webkit-backface-visibility`, `-webkit-user-select`, `-moz-user-select`,
 *    `-ms-user-select`, `-o-object-fit`, `-o-object-position`, `-moz-column-*`, `-webkit-transition`/`transform`/
 *    `animation`, and `-webkit-appearance` on non-`::-webkit-*` selectors).
 *
 * Genuinely non-standard vendor properties (`-webkit-line-clamp`, `-webkit-box-reflect`, `-webkit-tap-highlight-color`,
 * `-webkit-user-drag`, `-webkit-touch-callout`, `-webkit-font-smoothing`, `-webkit-overflow-scrolling`,
 * `-ms-overflow-style`, `-moz-appearance: textfield`, and `::-webkit-*` shadow pseudo-elements) stay allowed.
 *
 *     node buildScripts/util/check-css-vendor-prefixes.mjs [--root <resources/css>]
 */
import fs              from 'node:fs';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';
import postcss         from 'postcss';
import isEntryModule   from './isEntryModule.mjs';
import {cssFiles}      from './themeCss.mjs';

const
    dirname  = path.dirname(fileURLToPath(import.meta.url)),
    repoRoot = path.resolve(dirname, '../..');

/**
 * Every tracked surface whose contents can change this guard's verdict, as repo-relative globs.
 * @type {String[]}
 */
export const SCAN_SURFACE = Object.freeze(['resources/css/**/*.css']);

/**
 * Vendor-prefixed properties owned by `autoprefixer` or Baseline standard CSS that must not be hand-written
 * in `resources/css/` source files.
 * @type {Set<String>}
 */
export const AUTOPREFIXED_PROPERTIES = Object.freeze(new Set([
    '-moz-animation',
    '-moz-column-break-inside',
    '-moz-column-count',
    '-moz-column-gap',
    '-moz-columns',
    '-moz-transform',
    '-moz-transition',
    '-moz-user-select',
    '-ms-user-select',
    '-o-object-fit',
    '-o-object-position',
    '-webkit-animation',
    '-webkit-backdrop-filter',
    '-webkit-backface-visibility',
    '-webkit-mask',
    '-webkit-mask-border',
    '-webkit-mask-border-outset',
    '-webkit-mask-border-repeat',
    '-webkit-mask-border-slice',
    '-webkit-mask-border-source',
    '-webkit-mask-border-width',
    '-webkit-mask-clip',
    '-webkit-mask-composite',
    '-webkit-mask-image',
    '-webkit-mask-origin',
    '-webkit-mask-position',
    '-webkit-mask-repeat',
    '-webkit-mask-size',
    '-webkit-transform',
    '-webkit-transition',
    '-webkit-user-select'
]));

const VENDOR_PREFIX_RE = /^-(?:webkit|moz|ms|o)-(.+)$/;

/**
 * @summary Checks a single CSS stylesheet for prefix-after-standard ordering bugs and redundant vendor prefixes.
 * @param {String} css Raw CSS source text
 * @param {String} [file='<inline>'] Relative or display file path for diagnostics
 * @returns {Object[]} Offences as `{file, kind, line, property, standard, standardLine?}`
 */
export function checkCssVendorPrefixes(css, file='<inline>') {
    const
        offences = [],
        root     = postcss.parse(css, {from: file});

    root.walkRules(rule => {
        const
            hasWebkitPseudo = /::-webkit-/.test(rule.selector || ''),
            seenStandard    = new Map();

        rule.each(node => {
            if (node.type !== 'decl') return;

            const prop = node.prop.toLowerCase();

            if (prop.startsWith('--')) return;

            const
                line  = node.source?.start?.line ?? 0,
                match = prop.match(VENDOR_PREFIX_RE);

            if (match) {
                const standard = match[1];

                if (seenStandard.has(standard)) {
                    offences.push({
                        file,
                        kind        : 'prefix-after-standard',
                        line,
                        property    : prop,
                        standard,
                        standardLine: seenStandard.get(standard)
                    })
                }

                if (
                    AUTOPREFIXED_PROPERTIES.has(prop) ||
                    (prop === '-webkit-appearance' && !hasWebkitPseudo)
                ) {
                    offences.push({
                        file,
                        kind    : 'redundant-prefix',
                        line,
                        property: prop,
                        standard
                    })
                }
            } else if (!seenStandard.has(prop)) {
                seenStandard.set(prop, line)
            }
        })
    });

    return offences
}

/**
 * @summary Scans all CSS files under `cssRoot` for vendor-prefix cascade hazards and redundant hand-written prefixes.
 * @param {String} [cssRoot] Directory containing CSS files (defaults to `<repoRoot>/resources/css`)
 * @returns {Object[]} Offences across all scanned CSS files
 */
export function findVendorPrefixOffences(cssRoot=path.join(repoRoot, 'resources/css')) {
    const offences = [];

    for (const file of cssFiles(cssRoot)) {
        const rel = path.relative(repoRoot, file).replaceAll('\\', '/');

        offences.push(...checkCssVendorPrefixes(fs.readFileSync(file, 'utf8'), rel))
    }

    return offences
}

if (isEntryModule(import.meta.url)) {
    const
        args     = process.argv.slice(2),
        rootIdx  = args.indexOf('--root'),
        cssRoot  = rootIdx === -1 ? path.join(repoRoot, 'resources/css') : path.resolve(args[rootIdx + 1] || ''),
        offences = findVendorPrefixOffences(cssRoot);

    for (const item of offences) {
        if (item.kind === 'prefix-after-standard') {
            console.error(
                `[prefix-after-standard] ${item.file}:${item.line}  ${item.property} appears after ` +
                `${item.standard} (line ${item.standardLine}) — move the vendor prefix before the standard property or drop it`
            )
        } else {
            console.error(
                `[redundant-prefix] ${item.file}:${item.line}  ${item.property} — use standard ` +
                `'${item.standard}' and let autoprefixer emit prefixes per package.json browserslist`
            )
        }
    }

    if (offences.length) {
        console.error(`check-css-vendor-prefixes: ${offences.length} violation(s) found`);
        process.exit(1)
    }

    console.log('✓ CSS vendor prefixes — zero prefix-after-standard hazards or redundant autoprefixer-owned prefixes.')
}
