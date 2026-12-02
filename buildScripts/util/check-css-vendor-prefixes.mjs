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
 * 2. Any hand-written vendor prefix owned by `autoprefixer` or Baseline standard CSS (all `-o-*`,
 *    `-webkit-mask*`, and `-moz-column-*` families, plus `-webkit-backdrop-filter`, `-webkit-backface-visibility`,
 *    `-webkit-user-select`, `-moz-user-select`, `-ms-user-select`, `-moz-columns`, `-moz`/`-webkit-transition`,
 *    `transform`, `animation`, and `-webkit-appearance` unless every selector in the rule targets a `::-webkit-*`
 *    pseudo-element).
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
 * Whole vendor-prefix property families owned by `autoprefixer` or obsolete engines that must never be
 * hand-written in `resources/css/` source files.
 * @type {String[]}
 */
export const PROHIBITED_PREFIX_FAMILIES = Object.freeze([
    '-moz-column-',
    '-o-',
    '-webkit-mask'
]);

/**
 * Individual vendor-prefixed properties owned by `autoprefixer` or Baseline standard CSS that must not be
 * hand-written in `resources/css/` source files.
 * @type {Set<String>}
 */
export const AUTOPREFIXED_PROPERTIES = Object.freeze(new Set([
    '-moz-animation',
    '-moz-columns',
    '-moz-transform',
    '-moz-transition',
    '-moz-user-select',
    '-ms-user-select',
    '-webkit-animation',
    '-webkit-backdrop-filter',
    '-webkit-backface-visibility',
    '-webkit-transform',
    '-webkit-transition',
    '-webkit-user-select'
]));

const
    NESTED_SELF_STATE_RE  = /^&(?::[a-z][a-z0-9-]*(?:\([^()]*\))?)*$/i,
    VENDOR_PREFIX_RE      = /^-(?:webkit|moz|ms|o)-(.+)$/,
    WEBKIT_PSEUDO_TAIL_RE = /^::-webkit-[a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*(?:\([^()]*\))?)*$/i;

/**
 * @summary Returns true if a lowercased vendor-prefixed property belongs to a prohibited family or set.
 * @param {String} prop Lowercased CSS property name
 * @returns {Boolean}
 */
export function isProhibitedVendorProperty(prop) {
    return AUTOPREFIXED_PROPERTIES.has(prop) ||
        PROHIBITED_PREFIX_FAMILIES.some(prefix => prop.startsWith(prefix))
}

/**
 * @summary Returns true if a single CSS selector targets a `::-webkit-*` pseudo-element at top level
 * (not inside an attribute string, functional pseudo-class, or ancestor compound before a combinator).
 * @param {String} selector Single trimmed selector from `rule.selectors`
 * @returns {Boolean}
 */
export function selectorTargetsWebkitPseudo(selector) {
    let bracketDepth = 0,
        comment      = false,
        parenDepth   = 0,
        quote        = '',
        subjectStart = 0;

    // Strip comments and find the start of the trailing subject compound (after any top-level combinator).
    let cleaned = '';

    for (let i = 0; i < selector.length; i++) {
        const ch   = selector[i],
              next = selector[i + 1];

        if (comment) {
            if (ch === '*' && next === '/') {
                comment = false;
                i++
            }
            continue
        }

        if (quote) {
            cleaned += ch;
            if (ch === '\\' && i + 1 < selector.length) {
                cleaned += selector[++i]
            } else if (ch === quote) {
                quote = ''
            }
            continue
        }

        if (ch === '/' && next === '*') {
            comment = true;
            i++;
            continue
        }

        if (ch === '"' || ch === "'") {
            quote = ch;
            cleaned += ch;
            continue
        }

        if (ch === '[') {
            bracketDepth++;
            cleaned += ch;
            continue
        }

        if (ch === ']') {
            bracketDepth = Math.max(0, bracketDepth - 1);
            cleaned += ch;
            continue
        }

        if (ch === '(') {
            parenDepth++;
            cleaned += ch;
            continue
        }

        if (ch === ')') {
            parenDepth = Math.max(0, parenDepth - 1);
            cleaned += ch;
            continue
        }

        cleaned += ch;

        if (bracketDepth === 0 && parenDepth === 0 && (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '>' || ch === '+' || ch === '~')) {
            subjectStart = cleaned.length
        }
    }

    const subject = cleaned.slice(subjectStart).trim();

    if (!subject) return false;

    // Locate a top-level `::-webkit-` inside the subject compound (ignoring `[...]` and `(...)`).
    bracketDepth = 0;
    parenDepth   = 0;
    quote        = '';

    for (let i = 0; i < subject.length; i++) {
        const ch = subject[i];

        if (quote) {
            if (ch === '\\') i++;
            else if (ch === quote) quote = '';
            continue
        }

        if (ch === '"' || ch === "'") {
            quote = ch;
            continue
        }

        if (ch === '[') {
            bracketDepth++;
            continue
        }

        if (ch === ']') {
            bracketDepth = Math.max(0, bracketDepth - 1);
            continue
        }

        if (ch === '(') {
            parenDepth++;
            continue
        }

        if (ch === ')') {
            parenDepth = Math.max(0, parenDepth - 1);
            continue
        }

        if (bracketDepth === 0 && parenDepth === 0 && subject.startsWith('::-webkit-', i)) {
            return WEBKIT_PSEUDO_TAIL_RE.test(subject.slice(i))
        }
    }

    return false
}

/**
 * @summary Returns true only when every selector in `rule` targets a `::-webkit-*` pseudo-element
 * (including nested `&:state` rules whose parent rule exclusively targets `::-webkit-*` pseudo-elements).
 * @param {import('postcss').Rule} rule
 * @returns {Boolean}
 */
function targetsOnlyWebkitPseudoElements(rule) {
    const selectors = rule.selectors || [];

    if (selectors.length === 0) return false;

    const parentIsWebkitPseudo = rule.parent?.type === 'rule' && targetsOnlyWebkitPseudoElements(rule.parent);

    return selectors.every(selector => {
        const trimmed = selector.trim();

        return selectorTargetsWebkitPseudo(trimmed) ||
            (parentIsWebkitPseudo && NESTED_SELF_STATE_RE.test(trimmed))
    })
}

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
            onlyWebkitPseudo = targetsOnlyWebkitPseudoElements(rule),
            seenStandard     = new Map();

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
                    isProhibitedVendorProperty(prop) ||
                    (prop === '-webkit-appearance' && !onlyWebkitPseudo)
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
