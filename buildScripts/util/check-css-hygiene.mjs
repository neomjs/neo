#!/usr/bin/env node
/**
 * @module buildScripts/util/check-css-hygiene
 * @summary Guards `resources/css/` against obsolete and typo-prone CSS that every other guard lets through.
 *
 * `check-css-vendor-prefixes` owns `autoprefixer`-owned prefixes and prefix-after-standard cascade bugs, and the
 * theme guards own the architecture of the theme tree. None of them reads these legacy patterns, which this guard
 * parses with PostCSS (never with a regular expression over raw text, so comments, strings and `url(...)` data
 * never produce a hit) and rejects:
 *
 * 1. `obsolete-webkit-syntax`: a `-webkit-gradient(...)` or `-webkit-fill-available` value, or the
 *    `-webkit-overflow-scrolling` property. `-webkit-box-reflect` itself stays allowed; only the obsolete gradient
 *    syntax inside it is rejected (`linear-gradient(...)` stays valid).
 * 2. `deprecated-clip`: a `clip: rect(...)` declaration (use `clip-path: inset(50%)`).
 * 3. `double-semicolon`: a stray `;` after a declaration, rule or at-rule, or at the start of a block.
 * 4. `important-custom-property`: `!important` on a `--neo-*` custom property below the `resources/css/theme-<name>` folders.
 *    A theme value that must win belongs in the selector's specificity, not in a flag the consumer cannot override.
 * 5. `sass-percentage-rgb`: a Sass-emitted `rgb()`/`rgba()` channel written as a percentage with three or more
 *    decimal places, e.g. `rgb(91.2429971989%, ...)`.
 *
 * Debt that predates this guard is recorded in `HYGIENE_BASELINE`, keyed `<repo-relative-file>|<kind>`. A baseline
 * entry covers every offence of that kind in that file, and a **stale** entry (the file no longer offends) fails the
 * guard, so each cleanup PR must delete the entries it clears and the baseline can only shrink.
 *
 *     node buildScripts/util/check-css-hygiene.mjs [--root <resources/css>]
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
 * The offence kinds this guard reports.
 * @type {String[]}
 */
export const OFFENCE_KINDS = Object.freeze([
    'obsolete-webkit-syntax',
    'deprecated-clip',
    'double-semicolon',
    'important-custom-property',
    'sass-percentage-rgb'
]);

/**
 * Pre-existing offences, keyed `<repo-relative-file>|<kind>`, each with the reason it is still open.
 * A cleanup PR deletes the entries it clears; an entry whose file no longer offends fails the guard.
 * @type {Object<String,String>}
 */
export const HYGIENE_BASELINE = Object.freeze({
    'resources/css/src/apps/colors/GridContainer.css|sass-percentage-rgb'                          : 'pending sibling cleanup under #23186',
    'resources/css/src/apps/covid/country/Gallery.css|obsolete-webkit-syntax'                      : 'pending sibling cleanup under #23186',
    'resources/css/src/apps/realworld2/article/Gallery.css|obsolete-webkit-syntax'                 : 'pending sibling cleanup under #23186',
    'resources/css/src/apps/webdesktop/AccountChip.css|deprecated-clip'                            : 'pending sibling cleanup under #23186',
    'resources/css/src/board/Container.css|deprecated-clip'                                        : 'pending sibling cleanup under #23186',
    'resources/css/src/calendar/view/week/Component.css|double-semicolon'                          : 'pending sibling cleanup under #23186',
    'resources/css/src/component/Gallery.css|obsolete-webkit-syntax'                               : 'pending sibling cleanup under #23186',
    'resources/css/src/component/MagicMoveText.css|deprecated-clip'                                : 'pending sibling cleanup under #23186',
    'resources/css/src/component/Markdown.css|obsolete-webkit-syntax'                              : 'pending sibling cleanup under #23186',
    'resources/css/src/desktop/Taskbar.css|deprecated-clip'                                        : 'pending sibling cleanup under #23186',
    'resources/css/src/dialog/Base.css|deprecated-clip'                                            : 'pending sibling cleanup under #23186',
    'resources/css/src/examples/ConfigurationViewport.css|obsolete-webkit-syntax'                  : 'pending sibling cleanup under #23186',
    'resources/css/src/examples/component/coronaGallery/CountryGallery.css|obsolete-webkit-syntax' : 'pending sibling cleanup under #23186',
    'resources/css/src/examples/grid/filtering/MainContainer.css|deprecated-clip'                  : 'pending sibling cleanup under #23186',
    'resources/css/src/examples/list/reorder/MainContainer.css|deprecated-clip'                    : 'pending sibling cleanup under #23186',
    'resources/css/src/form/field/FileUpload.css|deprecated-clip'                                  : 'pending sibling cleanup under #23186',
    'resources/css/src/grid/header/Button.css|double-semicolon'                                    : 'pending sibling cleanup under #23186',
    'resources/css/theme-classic/apps/covid/HeaderContainer.css|sass-percentage-rgb'               : 'pending sibling cleanup under #23186',
    'resources/css/theme-classic/apps/docs/classdetails/MembersList.css|sass-percentage-rgb'       : 'pending sibling cleanup under #23186',
    'resources/css/theme-classic/button/Base.css|sass-percentage-rgb'                              : 'pending sibling cleanup under #23186',
    'resources/css/theme-classic/grid/Body.css|sass-percentage-rgb'                                : 'pending sibling cleanup under #23186',
    'resources/css/theme-classic/list/Base.css|sass-percentage-rgb'                                : 'pending sibling cleanup under #23186',
    'resources/css/theme-classic/table/Body.css|sass-percentage-rgb'                               : 'pending sibling cleanup under #23186',
    'resources/css/theme-classic/table/header/Button.css|sass-percentage-rgb'                      : 'pending sibling cleanup under #23186',
    'resources/css/theme-classic/tree/List.css|sass-percentage-rgb'                                : 'pending sibling cleanup under #23186',
    'resources/css/theme-classic/util/HighlightJsLineNumbers.css|important-custom-property'        : 'pending sibling cleanup under #23186',
    'resources/css/theme-neo/apps/covid/HeaderContainer.css|sass-percentage-rgb'                   : 'pending sibling cleanup under #23186',
    'resources/css/theme-neo/apps/portal/Viewport.css|sass-percentage-rgb'                         : 'pending sibling cleanup under #23186',
    'resources/css/theme-neo/apps/portal/examples/List.css|sass-percentage-rgb'                    : 'pending sibling cleanup under #23186'
});

const
    FILL_AVAILABLE_RE   = /(?:^|[^\w-])-webkit-fill-available(?![\w-])/i,
    PERCENT_RGB_RE      = /(?:^|[^\w-])rgba?\(([^()]*)\)/gi,
    PRECISE_PERCENT_RE  = /(?:^|[\s,(/])[+-]?\d*\.\d{3,}%/,
    THEME_FILE_RE       = /(?:^|\/)resources\/css\/theme-[^/]+\//,
    WEBKIT_GRADIENT_RE  = /(?:^|[^\w-])-webkit-gradient\(/i;

/**
 * @summary A declaration value without quoted strings, so that text inside a string never matches.
 * `url(...)` data is dropped too. PostCSS already removes comments from `decl.value`.
 * @param {String} value
 * @returns {String}
 */
function stripStrings(value) {
    return value
        .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""')
        .replace(/url\([^)]*\)/gi, 'url()')
}

/**
 * @summary The number of line breaks in a raw whitespace run.
 * @param {String} text
 * @returns {Number}
 */
function countLines(text) {
    return text.split('\n').length - 1
}

/**
 * @summary Checks a single CSS stylesheet for the hygiene offences listed in the module header.
 * @param {String} css Raw CSS source text
 * @param {String} [file='<inline>'] Relative or display file path for diagnostics
 * @returns {Object[]} Offences as `{file, kind, line, message}`
 */
export function checkCssHygiene(css, file='<inline>') {
    const
        offences = [],
        isTheme  = THEME_FILE_RE.test(file.replaceAll('\\', '/')),
        root     = postcss.parse(css, {from: file}),
        report   = (node, kind, message) => offences.push({file, kind, line: node.source?.start?.line ?? 0, message}),
        reportAt = line => offences.push({file, kind: 'double-semicolon', line, message: 'remove the extra `;`'});

    root.walk(node => {
        // PostCSS keeps a stray `;` in `raws.before` (ahead of the next node), `raws.ownSemicolon` (after the node)
        // or, when it ends a block, in the block's `raws.after`. The reported line is the one holding the `;`.
        const
            {after, before, ownSemicolon} = node.raws,
            start = node.source?.start?.line ?? 0;

        if (before?.includes(';')) {
            reportAt(start - countLines(before.slice(before.lastIndexOf(';'))))
        }

        if (ownSemicolon?.includes(';')) {
            reportAt((node.source?.end?.line ?? start) + countLines(ownSemicolon.slice(0, ownSemicolon.indexOf(';'))))
        }

        if (after?.includes(';') && node.last) {
            reportAt((node.last.source?.end?.line ?? start) + countLines(after.slice(0, after.indexOf(';'))))
        }

        if (node.type !== 'decl') return;

        const
            prop  = node.prop.toLowerCase(),
            value = stripStrings(node.value);

        if (prop === '-webkit-overflow-scrolling') {
            report(node, 'obsolete-webkit-syntax', '`-webkit-overflow-scrolling` is obsolete, drop it (momentum scrolling is the default)')
        } else if (!prop.startsWith('--') && WEBKIT_GRADIENT_RE.test(value)) {
            report(node, 'obsolete-webkit-syntax', '`-webkit-gradient(...)` is obsolete, use `linear-gradient(...)` or `radial-gradient(...)`')
        } else if (!prop.startsWith('--') && FILL_AVAILABLE_RE.test(value)) {
            report(node, 'obsolete-webkit-syntax', '`-webkit-fill-available` is obsolete, use `stretch` or `100%`')
        }

        if (prop === 'clip' && /(?:^|[^\w-])rect\(/i.test(value)) {
            report(node, 'deprecated-clip', '`clip: rect(...)` is deprecated, use `clip-path: inset(50%)`')
        }

        if (isTheme && node.important && prop.startsWith('--neo-')) {
            report(node, 'important-custom-property', `drop \`!important\` from \`${node.prop}\`, win through selector specificity`)
        }

        for (const match of value.matchAll(PERCENT_RGB_RE)) {
            if (PRECISE_PERCENT_RE.test(match[1])) {
                report(node, 'sass-percentage-rgb', 'replace the Sass-emitted percentage `rgb()` with a hex or a theme variable')
                break
            }
        }
    });

    return offences
}

/**
 * @summary Scans all CSS files under `cssRoot` and returns every offence, baseline not applied.
 * @param {String} [cssRoot] Directory containing CSS files (defaults to `<repoRoot>/resources/css`)
 * @returns {Object[]} Offences across all scanned CSS files
 */
export function findHygieneOffences(cssRoot=path.join(repoRoot, 'resources/css')) {
    const offences = [];

    for (const file of cssFiles(cssRoot)) {
        const rel = path.relative(repoRoot, file).replaceAll('\\', '/');

        offences.push(...checkCssHygiene(fs.readFileSync(file, 'utf8'), rel))
    }

    return offences
}

/**
 * @summary Splits offences into those the baseline does not cover and the baseline keys that matched nothing.
 * @param {Object[]} offences Output of `checkCssHygiene` / `findHygieneOffences`
 * @param {Object<String,String>} [baseline=HYGIENE_BASELINE]
 * @returns {{offences: Object[], stale: String[]}} New offences, and stale baseline keys
 */
export function applyHygieneBaseline(offences, baseline=HYGIENE_BASELINE) {
    const matched = new Set();

    return {
        offences: offences.filter(item => {
            const key = `${item.file}|${item.kind}`;

            if (!Object.hasOwn(baseline, key)) return true;

            matched.add(key);
            return false
        }),
        stale: Object.keys(baseline).filter(key => !matched.has(key))
    }
}

if (isEntryModule(import.meta.url)) {
    const
        args    = process.argv.slice(2),
        rootIdx = args.indexOf('--root'),
        cssRoot = rootIdx === -1 ? path.join(repoRoot, 'resources/css') : path.resolve(args[rootIdx + 1] || ''),
        {offences, stale} = applyHygieneBaseline(findHygieneOffences(cssRoot));

    for (const item of offences) {
        console.error(`[${item.kind}] ${item.file}:${item.line}  ${item.message}`)
    }

    for (const key of stale) {
        console.error(`[stale-baseline] ${key}  no longer offends, delete it from HYGIENE_BASELINE`)
    }

    if (offences.length || stale.length) {
        console.error(`check-css-hygiene: ${offences.length} violation(s), ${stale.length} stale baseline entr${stale.length === 1 ? 'y' : 'ies'}`);
        process.exit(1)
    }

    console.log('✓ CSS hygiene — no obsolete WebKit syntax, deprecated clip, double semicolons, !important theme properties or Sass percentage rgb() beyond the baseline.')
}
