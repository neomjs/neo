#!/usr/bin/env node
/**
 * @module buildScripts/util/check-theme-palette
 * @summary Holds every theme palette to its measurable rules: a grade has one lightness in every slot, a
 * slot's grades descend in lightness, the text, border and focus-ring pairs meet their contrast floors in each
 * scheme the theme declares, and every palette declares the same palette and role names as every other.
 *
 * Every palette and role name (`kindOf` `'palette'` or `'role'`) is declared in a `Global.css` only: a theme's
 * `Global.css`, a product palette's, or `src/Global.css` for a scale role re-valued under a narrower scope or a
 * condition. Any declaration or `@property` registration in another sheet fails as `[scope]`.
 * A component variable in `theme-base` reads roles, and derives a colour only by mixing one role with
 * `transparent`: a `color-mix()` of two colours fails as `[mix]` and a raw colour as `[raw]` (`colourSources`
 * in `themeCss.mjs`), unless `BASE_COLOURS_ALLOWED` lists it with its reason.
 * A palette is a theme class for which a theme `Global.css` declares a `--neo-palette-*` name. A theme without
 * one is skipped for pair and grade checks and declares no colour role but the scheme; a palette or colour-role
 * name declared under a condition fails as `[conditional]` for every theme class, with or without a palette. Inside
 * a `Global.css`, a palette or colour-role name sits on the theme class itself under no condition, while a narrower
 * scope or a condition may re-value a scale role (`src/Global.css` classifies every effective selector arm and
 * refuses an unconditional role when any arm reaches the document or a bare theme). Pass `--contrast <foreground>
 * <background> [--theme <class-or-stem>]` (or `npm run theme-contrast -- <fg> <bg>`) to print a pair's contrast
 * ratio in each scheme with the same compositing.
 *
 * A product palette is `theme-<name>/apps/<app>/Global.css`. It re-values palette and role names, and adds none,
 * under no condition on the theme classes whose palette its folder's own `Global.css` declares, so one app has one
 * overlay per theme class. Any other declaration or a registration fails, and so does a sheet that re-values
 * nothing. It is measured as a palette of its own, the theme's values with the product's on top, by every rule
 * above, and named in the passing line beside its theme. Run from a workspace, the check reads the build's theme roots in their
 * override order (`themeCssRoots`), so a workspace's product palette is measured on the Engine's theme.
 *
 * Three things are outside this check: a value set from JavaScript, a sheet reached through `@import`, and a
 * `color-scheme` that a rule sets against the one `src` wires from `--neo-color-scheme`. The lightness numbers
 * are each theme's own, so a palette is compared with itself and never with a table. Contrast is measured on
 * the resolved colours and never read off the grade distance: OKLCH lightness is not luminance. Pass
 * `--contrast-report [--theme <class-or-stem|all>] [<fg> <bg> [--floor <n>]]` (or `npm run theme-contrast-report --
 * --theme <theme>`) to print a complete per-scheme contrast table with measured ratios, required floors and verdicts.
 */
import fs                                                        from 'node:fs';
import path                                                      from 'node:path';
import {fileURLToPath}                                           from 'node:url';
import postcss                                                   from 'postcss';
import selectorParser                                            from 'postcss-selector-parser';
import isEntryModule                                             from './isEntryModule.mjs';
import {colourSources, cssFiles, ownThemeClasses}                from './themeCss.mjs';
import {themeCssRoots}                                           from './themeCssRoots.mjs';
import {PALETTE_EXTRAS, PALETTE_GRADES, SCHEME_PROPERTY, kindOf} from './themeNameShapes.mjs';

const
    dirname  = path.dirname(fileURLToPath(import.meta.url)),
    repoRoot = path.resolve(dirname, '../..');

/**
 * Every tracked surface whose contents can change this guard's verdict, as repo-relative globs.
 * @type {String[]}
 */
export const SCAN_SURFACE = Object.freeze(['resources/css/**/*.css']);

/**
 * The eleven palette grades, lightest first: the list `themeNameShapes` owns, under the name callers import.
 * @type {Number[]}
 */
export const GRADES = PALETTE_GRADES;

/**
 * The `theme-base` component variables that keep a mixed or raw colour by design, keyed
 * `<sheet below resources/css>|<name>`, each with its reason. An entry that no longer matches fails the run.
 * @type {Object<String,String>}
 */
export const BASE_COLOURS_ALLOWED = Object.freeze({
    'theme-base/calendar/view/MainContainer.css|--neo-event-blue-color'         : 'Stored blue calendar identity',
    'theme-base/calendar/view/MainContainer.css|--neo-event-green-color'        : 'Stored green calendar identity',
    'theme-base/calendar/view/MainContainer.css|--neo-event-orange-color'       : 'Stored orange calendar identity',
    'theme-base/calendar/view/MainContainer.css|--neo-event-pink-color'         : 'Stored pink calendar identity',
    'theme-base/calendar/view/MainContainer.css|--neo-event-red-color'          : 'Stored red calendar identity',
    'theme-base/calendar/view/MainContainer.css|--neo-event-yellow-border-color': 'Stored yellow calendar identity',
    'theme-base/calendar/view/MainContainer.css|--neo-event-yellow-color'       : 'Yellow calendar picker and resize control color',
    'theme-base/component/Clock.css|--neo-clock-background-color':
        "The Clock's released rim, light in both schemes: no background role holds its grey (#22653, rule 26)",
    'theme-base/component/Clock.css|--neo-clock-background-image':
        "The Clock's released face, a white-to-grey dome the surface roles flatten to 1.04:1 (#22653, rule 26)",
    'theme-base/component/Clock.css|--neo-clock-disc-background-color':
        "The Clock's released centre disc, the face's own grey (#22653, rule 26)",
    'theme-base/component/Clock.css|--neo-clock-hand-background-color':
        "The Clock's released crimson hand: brand would change its hue (#22653, rule 26)",
    'theme-base/component/wrapper/MonacoEditor.css|--neo-monaco-editor-background-color':
        "Monaco's own vs and vs-dark canvas: a role would draw a seam at the editor's edge (#22295 rule 26)",
    'theme-base/grid/Container.css|--neo-grid-container-cell-background-color-even':
        "The released zebra: one step of text-default into surface, within 0.002 · 0.009 of 14.0's stripe (#22716, comment 7249979342); a role once a second family stripes"
});

const
    BACKGROUND = '--neo-color-background-',
    BORDER     = '--neo-color-border-',
    CANVAS     = BACKGROUND + 'canvas',
    SCHEME     = SCHEME_PROPERTY,
    STATUSES   = Object.freeze(['danger', 'warning', 'success', 'info']),
    TEXT       = '--neo-color-text-';

/**
 * How far one slot's reading of a grade may sit from another's. An `oklch()` literal states its lightness;
 * a hex or rgb value carries 8-bit rounding.
 * @type {Object<String,Number>}
 */
const TOLERANCE = Object.freeze({
    converted: 0.006,
    literal  : 0.0005
});

import {
    CONTRAST_PAIRS,
    contrastRatio,
    createSchemeColorReader,
    encodeLinearSrgbChannel,
    evaluateThemeContrastReport,
    evaluateThemePairContrast,
    formatThemeContrastReport,
    isMeasured,
    matchesThemeFolder,
    matchesThemeSelector,
    measurePairWithReader,
    oklchToLinearSrgb,
    parseColor,
    parseContrastCli,
    resolveValue
} from './themePaletteContrast.mjs';

export {
    CONTRAST_PAIRS,
    contrastRatio,
    encodeLinearSrgbChannel,
    formatThemeContrastReport,
    oklchToLinearSrgb,
    parseColor,
    resolveValue
};

/**
 * @summary Whether a custom property has a palette or role shape under the shared classifier.
 * @param {String} name
 * @returns {Boolean}
 */
function isPaletteOrRole(name) {
    const kind = kindOf(name);

    return kind === 'palette' || kind === 'role'
}

/**
 * @summary Whether a `resources/css`-relative path is a theme folder's `Global.css` (excluding `theme-base/Global.css`,
 * which is a component-variable base sheet).
 * @param {String} cssRelPath
 * @returns {Boolean}
 */
function isThemeGlobal(cssRelPath) {
    return cssRelPath !== 'theme-base/Global.css' && /^theme-[a-z0-9-]+\/Global\.css$/.test(cssRelPath)
}

/**
 * @summary Whether a `resources/css`-relative path is `src/Global.css`.
 * @param {String} cssRelPath
 * @returns {Boolean}
 */
function isSrcGlobal(cssRelPath) {
    return cssRelPath === 'src/Global.css'
}

/**
 * @summary The theme folder and the app of a product palette, `theme-<name>/apps/<app>/Global.css`.
 * @param {String} cssRelPath A `resources/css`-relative path
 * @returns {{app: String, folder: String}|null} null for any other sheet
 */
function productOf(cssRelPath) {
    const match = cssRelPath.match(/^(theme-[a-z0-9-]+)\/apps\/([^/]+)\/Global\.css$/);

    return match && {app: match[2], folder: match[1]}
}

/**
 * Single-pass CSS lexical normalizer: strips comments, neutralizes unquoted `url(...)` tokens and unclosed
 * `<bad-string-token>` lines (as a browser's CSS tokenizer ends them at `\n`) while preserving valid quoted
 * strings intact (so quoted selector attributes such as `[class^="density-"]` keep their values), and writes
 * out identifier escapes outside strings (`.neo-theme-neo-li\67ht` -> `.neo-theme-neo-light`).
 * @type {RegExp}
 */
const CSS_TOKENS = /\/\*[^]*?\*\/|"(?:\\[^]|[^"\\\n])*"|'(?:\\[^]|[^'\\\n])*'|"(?:\\[^]|[^"\\\n])*(?=\n|$)|'(?:\\[^]|[^'\\\n])*(?=\n|$)|url\(\s*(?:\\[^]|[^"'()\\\s])(?:\\[^]|[^()\\])*\)|\\(?:([0-9a-fA-F]{1,6})\s?|([^0-9a-fA-F\s]))/gi;

/**
 * @summary Normalizes raw CSS text before bracket checking and PostCSS parsing.
 * @param {String} raw
 * @returns {String}
 */
function prepareCss(raw) {
    return raw.replace(CSS_TOKENS, (token, hex, char) => {
        if (token.startsWith('/*')) {
            return ' '
        }

        if (token[0] === '"') {
            return token.length >= 2 && token.endsWith('"') && !/(?:^|[^\\])(?:\\\\)*\\$/.test(token.slice(1, -1)) ? token : '""'
        }

        if (token[0] === '\'') {
            return token.length >= 2 && token.endsWith('\'') && !/(?:^|[^\\])(?:\\\\)*\\$/.test(token.slice(1, -1)) ? token : '\'\''
        }

        if (/^url\(/i.test(token)) {
            return 'url()'
        }

        const spelled = hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10FFFF)) : char;

        return spelled && /[\w-]/.test(spelled) ? spelled : token
    })
}

/**
 * @summary Reads a stylesheet with comments stripped, bad strings and unquoted `url()` tokens normalized,
 * valid quoted strings preserved, and identifier escapes resolved.
 * @param {String} file
 * @returns {String}
 */
function readSheet(file) {
    return prepareCss(fs.readFileSync(file, 'utf8'))
}

/**
 * @summary Whether every bracket outside quoted strings in `prepareCss` output closes the one opened last.
 * Where one does not, a browser's blocks and this check's part ways: after `--probe: (} .a {);` it drops
 * the rest of the sheet.
 * @param {String} css
 * @returns {Boolean}
 */
function isBalanced(css) {
    const
        closers = {'(': ')', '[': ']', '{': '}'},
        open    = [];

    for (let index = 0; index < css.length; index++) {
        const char = css[index];

        if (char === '\\') {
            index++
        } else if (char === '"' || char === '\'') {
            for (index++; index < css.length && css[index] !== char && css[index] !== '\n'; index++) {
                if (css[index] === '\\') {
                    index++
                }
            }
        } else if (closers[char]) {
            open.push(closers[char])
        } else if ((char === ')' || char === ']' || char === '}') && open.pop() !== char) {
            return false
        }
    }

    return open.length === 0
}

/**
 * Representative `class` attribute values present on bare themed documents without any density or component
 * sub-scope. Used alongside prefix checks to test `[class...]` attribute selectors.
 * @type {String[]}
 */
const BARE_CLASS_SAMPLES = Object.freeze([
    'neo-body',
    'neo-theme-neo-light',
    'neo-theme-neo-dark',
    'neo-theme-light',
    'neo-theme-dark',
    'neo-theme-cyberpunk',
    'neo-theme-material-light',
    'neo-theme-material-dark',
    'neo-theme-custom',
    'neo-body neo-theme-neo-light',
    'neo-body neo-theme-neo-dark',
    'neo-body neo-theme-custom'
]);

/**
 * @summary Evaluates a CSS attribute operator against one candidate attribute string.
 * @param {String} sample
 * @param {String} operator
 * @param {String} value
 * @returns {Boolean}
 */
function matchesAttributeOperator(sample, operator, value) {
    switch (operator) {
        case '=' : return sample === value;
        case '~=': return Boolean(value) && !/\s/.test(value) && sample.split(/\s+/).includes(value);
        case '|=': return sample === value || sample.startsWith(`${value}-`);
        case '^=': return Boolean(value) && sample.startsWith(value);
        case '$=': return Boolean(value) && sample.endsWith(value);
        case '*=': return Boolean(value) && sample.includes(value);
        default  : return true
    }
}

/**
 * @summary Whether a `[class...]` attribute selector can match a bare theme element (`neo-body` or any
 * `neo-theme-<name>` other than `neo-theme-scope`). Narrower class-prefix selectors such as
 * `[class^="density-"]` return `false`.
 * @param {Object} node `postcss-selector-parser` attribute node
 * @returns {Boolean}
 */
function classAttributeReachesBareTheme(node) {
    if (!node.operator) {
        return true
    }

    const
        rawVal  = node.value ?? '',
        val     = node.insensitive ? rawVal.toLowerCase() : rawVal,
        samples = node.insensitive ? BARE_CLASS_SAMPLES.map(sample => sample.toLowerCase()) : BARE_CLASS_SAMPLES;

    if (samples.some(sample => matchesAttributeOperator(sample, node.operator, val))) {
        return true
    }

    return val.startsWith('neo-theme-') && val !== 'neo-theme-scope' && !val.startsWith('neo-theme-scope-')
}

/**
 * @summary Whether a selector subtree contains an explicit CSS nesting `&` selector.
 * @param {Object} node
 * @returns {Boolean}
 */
function containsNestingSelector(node) {
    return node?.type === 'nesting' || Boolean(node?.nodes?.some(containsNestingSelector))
}

/**
 * @summary Whether a single simple selector can match an element of a bare themed document (without any
 * narrower density, feature, or `.neo-theme-scope` qualifier).
 * @param {Object} node `postcss-selector-parser` node
 * @param {Boolean} parentReachesBareTheme
 * @returns {Boolean}
 */
function simpleReachesBareTheme(node, parentReachesBareTheme) {
    switch (node.type) {
        case 'universal':
            return true;
        case 'nesting':
            return parentReachesBareTheme;
        case 'tag':
            return ['html', 'body', 'div', 'main', 'section'].includes(node.value.toLowerCase());
        case 'id':
            return false;
        case 'class':
            return node.value === 'neo-body' || (node.value.startsWith('neo-theme-') && node.value !== 'neo-theme-scope');
        case 'attribute':
            return node.attribute.trim().toLowerCase() === 'class' ? classAttributeReachesBareTheme(node) : false;
        case 'pseudo': {
            const name = node.value.toLowerCase();

            if (name === ':root' || name === ':scope' || name === ':host' || name === ':host-context') {
                return true
            }

            if (name === ':is' || name === ':where' || name === ':matches' || name === ':-webkit-any' || name === ':-moz-any') {
                return Boolean(node.nodes?.some(arm => selectorArmReachesBareTheme(arm, parentReachesBareTheme, false)))
            }

            if (name === ':not' || name === ':has') {
                return true
            }

            return false
        }
        default:
            return true
    }
}

/**
 * @summary Whether one comma-separated selector arm can match a bare themed document without crossing at
 * least one narrower scope compound.
 * @param {Object} selectorNode `postcss-selector-parser` selector node
 * @param {Boolean} parentReachesBareTheme
 * @param {Boolean} injectImplicitNesting True for top-level arms of a nested CSS rule
 * @returns {Boolean}
 */
function selectorArmReachesBareTheme(selectorNode, parentReachesBareTheme, injectImplicitNesting) {
    const compounds = [[]];

    for (const child of selectorNode.nodes ?? []) {
        if (child.type === 'comment') {
            continue
        }

        if (child.type === 'combinator') {
            compounds.at(-1).length && compounds.push([])
        } else {
            compounds.at(-1).push(child)
        }
    }

    compounds.at(-1).length || compounds.pop();

    if (!compounds.length) {
        return true
    }

    if (injectImplicitNesting && !containsNestingSelector(selectorNode) && !parentReachesBareTheme) {
        return false
    }

    return compounds.every(compound =>
        compound.every(simple => simpleReachesBareTheme(simple, parentReachesBareTheme))
    )
}

/**
 * @summary Parses a CSS rule selector list and returns `true` when ANY effective selector arm reaches the
 * document root, universal selector, or a bare theme (`:is(.neo-theme-*)`, mixed comma/`:where()` lists, etc.).
 * Fails closed (`true`) on malformed selector syntax.
 * @param {String} header
 * @param {Boolean} [parentReachesBareTheme=true]
 * @param {Boolean} [hasParentRule=false]
 * @returns {Boolean}
 */
function selectorListReachesBareTheme(header, parentReachesBareTheme = true, hasParentRule = false) {
    if (!header.trim()) {
        return true
    }

    try {
        const root = selectorParser().astSync(header);

        if (!root.nodes?.length) {
            return true
        }

        return root.nodes.some(arm => selectorArmReachesBareTheme(arm, parentReachesBareTheme, hasParentRule))
    } catch {
        return true
    }
}

/**
 * @summary Walks a stylesheet's PostCSS AST, invoking `onDeclaration` for every custom-property declaration
 * (`--name: value`) and `onProperty` for every `@property --name` registration, while ignoring selector names
 * (`.--neo-foo:hover`), container style queries, and braced token streams inside custom-property values.
 * @param {String} css Raw or `readSheet`-normalized CSS
 * @param {Object} [callbacks={}]
 * @param {Function} [callbacks.onDeclaration]
 * @param {Function} [callbacks.onProperty]
 * @returns {{syntaxError: Boolean, themes: Map<String, Map<String,String>>}}
 */
function walkSheetCustomProperties(css, {onDeclaration, onProperty} = {}) {
    const
        normalized = prepareCss(css),
        themes     = new Map();

    let root;

    try {
        root = postcss.parse(normalized)
    } catch {
        return {syntaxError: true, themes}
    }

    const visit = (container, context) => {
        for (const node of container.nodes ?? []) {
            if (node.type === 'rule') {
                const
                    header      = node.selector.trim(),
                    classes     = context.inRule ? [] : ownThemeClasses(header),
                    reachesBare = selectorListReachesBareTheme(header, context.reachesBare, context.inRule);

                visit(node, {
                    classes,
                    conditions: context.conditions,
                    inRule    : true,
                    reachesBare
                });
                continue
            }

            if (node.type === 'atrule') {
                const atName = node.name.toLowerCase();

                if (atName === 'property') {
                    const name = node.params.trim().match(/^(--[a-zA-Z0-9_-]+)/)?.[1];

                    name && onProperty?.(name, context.conditions, {inRule: context.inRule, scoped: context.inRule && !context.reachesBare});
                    node.nodes && visit(node, {...context, classes: [], inRule: false, reachesBare: true});
                    continue
                }

                const
                    params     = node.params?.trim() ?? '',
                    header     = params ? `@${node.name} ${params}` : `@${node.name}`,
                    conditions = atName === 'layer' ? context.conditions : [...context.conditions, header];

                node.nodes && visit(node, {...context, conditions});
                continue
            }

            if (node.type === 'decl' && node.prop.startsWith('--')) {
                const
                    name  = node.prop.trim(),
                    value = (node.value.trim() + (node.important ? ' !important' : '')).trim();

                if (!/^--[a-zA-Z0-9_-]+$/.test(name)) {
                    continue
                }

                for (const themeClass of context.classes) {
                    themes.has(themeClass) || themes.set(themeClass, new Map());
                    context.conditions.length || themes.get(themeClass).set(name, value)
                }

                onDeclaration?.(context.classes, name, value, context.conditions, {
                    inRule: context.inRule,
                    scoped: context.inRule && !context.reachesBare
                })
            }
        }
    };

    visit(root, {classes: [], conditions: [], inRule: false, reachesBare: true});

    return {syntaxError: false, themes}
}

/**
 * @summary Reads a stylesheet into one declaration map per theme class. A declaration belongs to the theme
 * classes its rule declares on, and a later one wins. That is no cascade: `onDeclaration` hears every custom
 * property the sheet declares, so a caller can refuse a name that has two values or sits in any other rule.
 * A declaration under a condition enters no map, since nothing here reads when it applies.
 * @param {String} css
 * @param {Function} [onDeclaration] Called with `(classes, name, value, conditions, meta)` once for each custom
 * property declared: `classes` holds the theme classes its rule declares on, and is empty for a rule of any
 * other shape and for one nested in a rule; `conditions` holds the conditional at-rules around it (excluding
 * `@layer` and `@property`), outermost first; `meta` carries `{inRule, scoped}`
 * @returns {Map<String, Map<String,String>>}
 */
export function readThemeDeclarations(css, onDeclaration) {
    return walkSheetCustomProperties(css, {onDeclaration}).themes
}

/**
 * @summary Whether two slots read one grade at the same lightness. Two stated OKLCH lightnesses have to
 * match; each converted colour adds its 8-bit rounding.
 * @param {{lightness: Number, literal: Boolean}} a
 * @param {{lightness: Number, literal: Boolean}} b
 * @returns {Boolean}
 */
function sameLightness(a, b) {
    const allowed = a.literal && b.literal ? TOLERANCE.literal : TOLERANCE.converted * (a.literal || b.literal ? 1 : 2);

    return Math.abs(a.lightness - b.lightness) <= allowed
}

/**
 * @summary Picks, among the slots of one grade, the reading most slots share. The first declared wins a tie.
 * @param {Object[]} entries
 * @returns {Object}
 */
function commonReading(entries) {
    let best      = entries[0],
        bestCount = 0;

    for (const candidate of entries) {
        const count = entries.filter(entry => sameLightness(entry, candidate)).length;

        if (count > bestCount) {
            best      = candidate;
            bestCount = count
        }
    }

    return best
}

/**
 * @summary Checks one theme class's palette: every entry and every colour role a colour this check reads, one
 * lightness per grade across its slots, each slot's descent, and the pairs against their floors in the scheme
 * the class declares.
 * @param {Object} data
 * @param {Map<String,String>} data.declarations
 * @param {Set<String>} data.failures
 * @param {String} data.relPath
 * @param {String} data.themeClass
 */
function checkPalette({declarations, failures, relPath, themeClass}) {
    const
        grades = new Map(),
        scheme = declarations.get(SCHEME),
        slots  = new Map(),
        color  = createSchemeColorReader(declarations, scheme);

    for (const [name] of declarations) {
        if (!name.startsWith('--neo-palette-')) {
            continue
        }

        const
            match  = PALETTE_EXTRAS.has(name) ? null : name.match(/^--neo-palette-([a-z]+)-(\d+)$/),
            grade  = match && Number(match[2]),
            parsed = color(name);

        // Every palette entry is read, the extras included: a role that no pair measures can read any of them.
        if (!parsed) {
            failures.add(`[palette] ${relPath} ${name}: cannot read '${declarations.get(name)}' as a colour`)
        } else if (match && !GRADES.includes(grade)) {
            failures.add(`[grade] ${relPath} declares ${name}; ${grade} is not one of the eleven grades`)
        } else if (match) {
            const entry = {grade, lightness: parsed.lightness, literal: parsed.literal, name};

            for (const [group, key] of [[grades, grade], [slots, match[1]]]) {
                group.has(key) ? group.get(key).push(entry) : group.set(key, [entry])
            }
        }
    }

    for (const [grade, entries] of grades) {
        const common = commonReading(entries);

        for (const entry of entries) {
            if (!sameLightness(entry, common)) {
                failures.add(
                    `[grade] ${relPath} ${entry.name} has OKLCH lightness ${entry.lightness.toFixed(3)}; grade ${grade} ` +
                    `is ${common.lightness.toFixed(3)} in ${common.name}, and a grade has one lightness in every slot`
                )
            }
        }
    }

    for (const entries of slots.values()) {
        entries.sort((a, b) => a.grade - b.grade);

        entries.forEach((entry, index) => {
            const lighter = entries[index - 1];

            if (lighter && entry.lightness >= lighter.lightness) {
                failures.add(
                    `[descent] ${relPath} ${entry.name} has OKLCH lightness ${entry.lightness.toFixed(3)}, not under ` +
                    `${lighter.name} at ${lighter.lightness.toFixed(3)}; a slot's grades descend in lightness`
                )
            }
        })
    }

    if (scheme !== 'light' && scheme !== 'dark') {
        failures.add(`[scheme] ${relPath} .${themeClass} declares a palette and no ${SCHEME} of light or dark`);
        return
    }

    const paired = new Set(CONTRAST_PAIRS.flatMap(([foreground, background]) => [foreground, background]));

    // A colour role that no pair measures is read as well: a browser drops a value that is no colour.
    for (const name of declarations.keys()) {
        if (name.startsWith('--neo-color-') && name !== SCHEME && !paired.has(name) && !color(name)) {
            failures.add(`[role] ${relPath} .${themeClass} (${scheme}) ${name}: cannot read '${declarations.get(name)}' as a colour`)
        }
    }

    for (const [foreground, background, floor] of CONTRAST_PAIRS) {
        const
            ratio = measurePairWithReader(color, foreground, background),
            label = `[pair] ${relPath} .${themeClass} (${scheme}) ${foreground} on ${background}`;

        if (ratio === null) {
            failures.add(`${label}: cannot measure; a role is missing, unresolved or not a colour this check reads`);
            continue
        }

        // Written so that a ratio which is no number fails as well.
        if (!(ratio >= floor)) {
            failures.add(`${label} is ${ratio.toFixed(2)}:1; the floor is ${floor}:1`)
        }
    }
}

/**
 * @summary Holds every palette to one set of names: a palette or role name that one theme class declares and
 * another lacks fails once, so an override written against one theme reaches every theme.
 * @param {Object} data
 * @param {Object[]} data.declared Each `{names: String[], relPath: String, themeClass: String}`
 * @param {Set<String>} data.failures
 * @returns {Number} How many distinct names the palettes declare
 */
function checkNames({declared, failures}) {
    const
        names = new Set(declared.flatMap(entry => entry.names)),
        where = entries => [...new Set(entries.map(entry => entry.relPath))].map(relPath =>
            `${relPath} (${entries.filter(entry => entry.relPath === relPath).map(entry => '.' + entry.themeClass).join(', ')})`
        ).join(', ');

    for (const name of names) {
        const lacking = declared.filter(entry => !entry.names.includes(name));

        if (lacking.length) {
            failures.add(
                `[names] ${name} is declared in ${where(declared.filter(entry => entry.names.includes(name)))} and ` +
                `missing in ${where(lacking)}; every theme declares the same palette and role names`
            )
        }
    }

    return names.size
}

/**
 * @summary Refuses a measured name that has two different values for one theme class, in whichever sheets
 * they sit. This check reads one declaration per name and models no specificity, layer or load order, so it
 * cannot tell which value the browser paints.
 * @param {Object} data
 * @param {Map<String,String>} data.declarations The palette sheet's declarations for the class
 * @param {Set<String>} data.failures
 * @param {String} data.relPath The palette sheet, named first in a failure
 * @param {String} data.themeClass
 * @param {Map<String, Map<String,String>>} data.values Per name, each value with the sheet that declares it
 */
function checkCascade({declarations, failures, relPath, themeClass, values}) {
    for (const name of declarations.keys()) {
        const seen = values.get(name);

        if (isMeasured(name) && seen.size > 1) {
            failures.add(
                `[cascade] ${name} has ${seen.size} values for .${themeClass} (${[...new Set([relPath, ...seen.values()])].join(', ')}); ` +
                `this check reads one declaration per name and cannot tell which one the browser paints`
            )
        }
    }
}

/**
 * @summary Measures each product palette as a palette of its own: its theme's palette for the class with the
 * product's values on top, held to every rule `checkPalette` holds a theme to. A product sits in the folder whose
 * `Global.css` declares the class's palette, re-values only names its theme declares for the class, keeps the
 * theme's scheme, and gives each name one value.
 * @param {Object} data
 * @param {Set<String>} data.failures
 * @param {String[]} data.measured Gains `<class> + <app> (<scheme>)` for each overlay measured
 * @param {Map<String,Object>} data.paletteOf Per theme class, `{declarations, folder, relPath, values}` of its palette
 * @param {Map<String,Object>} data.products Per product sheet, `{app, classes, folder, relPath}`; `classes` maps a
 * theme class to the `{conditional, declarations, values}` the theme reader collects for a theme
 */
function checkProducts({failures, measured, paletteOf, products}) {
    for (const {app, classes, folder, relPath} of products.values()) {
        for (const [themeClass, {conditional, declarations, values}] of classes) {
            const base = paletteOf.get(themeClass);

            for (const {conditions, name} of conditional) {
                failures.add(
                    `[conditional] ${relPath} declares ${name} for .${themeClass} inside ${conditions.join(' ')}; ` +
                    `this check reads no condition and cannot tell when that value paints`
                )
            }

            if (base?.folder !== folder) {
                failures.add(
                    `[product] ${relPath} declares on .${themeClass}, whose palette ${base ? `${base.relPath} declares` : 'no theme declares'}; ` +
                    `a product palette sits in the folder whose Global.css declares its class's palette, one overlay per app and class`
                );
                continue
            }

            for (const [name, seen] of values) {
                if (name === SCHEME) {
                    failures.add(`[product] ${relPath} declares ${name} for .${themeClass}; a product palette keeps its theme's scheme`)
                } else if (isPaletteOrRole(name) && !base.values.has(name)) {
                    failures.add(
                        `[product] ${relPath} declares ${name} for .${themeClass}, which its theme does not; ` +
                        `a product palette re-values its theme's names and adds none`
                    )
                } else if (isMeasured(name) && seen.size > 1) {
                    failures.add(
                        `[cascade] ${name} has ${seen.size} values for .${themeClass} in ${relPath}; ` +
                        `this check reads one declaration per name and cannot tell which one the browser paints`
                    )
                }
            }

            const merged = new Map([...base.declarations, ...declarations]);

            measured.push(`${themeClass} + ${app} (${merged.get(SCHEME) ?? 'no scheme'})`);
            checkPalette({declarations: merged, failures, relPath, themeClass})
        }
    }
}

/**
 * @summary Fails a `theme-base` component variable that derives its colour instead of reading a role: a
 * `color-mix()` of two colours as `[mix]`, a raw colour as `[raw]`. An allowed key is marked as matched, so
 * that the caller can fail the entries nothing matched.
 * @param {Object} data
 * @param {Object<String,String>} data.allowed Keys `<sheet below resources/css>|<name>` that stay by design
 * @param {Set<String>} data.allowedMatched
 * @param {String} data.cssRelPath The sheet below its theme root
 * @param {Set<String>} data.failures
 * @param {String} data.name
 * @param {String} data.relPath The sheet as a failure names it
 * @param {String} data.value
 */
function checkBaseColour({allowed, allowedMatched, cssRelPath, failures, name, relPath, value}) {
    const
        {mixes, raw} = colourSources(value),
        key          = `${cssRelPath}|${name}`;

    if (!mixes.length && !raw.length) {
        return
    }

    if (Object.hasOwn(allowed, key)) {
        allowedMatched.add(key);
        return
    }

    for (const mix of mixes) {
        failures.add(
            `[mix] ${relPath} binds ${name} to ${mix}, a colour no role names; ` +
            `a component variable reads roles, or one role mixed with transparent (ADR 0044 decision 4)`
        )
    }

    raw.length && failures.add(
        `[raw] ${relPath} gives ${name} a raw colour (${value}); ` +
        `theme-base reads roles, and a listed value goes into BASE_COLOURS_ALLOWED with its reason`
    )
}

/**
 * @summary Reads every stylesheet under the theme roots, checks each palette it finds, compares their names,
 * measures each product palette on its theme's, and refuses a measured name wherever a sheet declares it outside
 * the one reading this check has of it, and a `theme-base` colour that no role names.
 * @param {Object} [options={}]
 * @param {Object<String,String>} [options.baseColoursAllowed=BASE_COLOURS_ALLOWED] The `theme-base` colours that
 * stay by design; a fixture passes its own
 * @param {String} [options.root=repoRoot] The directory a failure names a sheet relative to
 * @param {String[]} [options.cssRoots] Theme source roots in override order, as `themeCssRoots` lists them: a later
 * root's sheet replaces an earlier root's at the same path. Defaults to `root`'s own `resources/css`
 * @returns {{failures: String[], names: Number, palettes: String[], productPalettes: String[]}} `palettes` names
 * each checked theme class with its scheme, `productPalettes` each measured overlay as `<class> + <app> (<scheme>)`;
 * `names` counts the distinct palette and role names the themes declare
 */
export function inspectThemePalettes({baseColoursAllowed = BASE_COLOURS_ALLOWED, root = repoRoot, cssRoots = [path.join(root, 'resources/css')]} = {}) {
    const
        allowedMatched  = new Set(),
        declared        = [],
        failures        = new Set(),
        files           = new Map(),
        paletteOf       = new Map(),
        palettes        = [],
        productPalettes = [],
        products        = new Map();

    if (!cssRoots.some(cssRoot => fs.existsSync(cssRoot))) {
        return {failures: [`[surface] missing resources/css under ${root}`], names: 0, palettes, productPalettes}
    }

    // A later root replaces an earlier root's sheet at the same path, as the theme build reads them.
    for (const cssRoot of cssRoots.filter(dir => fs.existsSync(dir))) {
        for (const file of cssFiles(cssRoot)) {
            files.set(path.relative(cssRoot, file).replaceAll('\\', '/'), file)
        }
    }

    const
        themes = new Map(),
        theme  = themeClass => themes.get(themeClass) ??
            themes.set(themeClass, {conditional: [], sheets: [], values: new Map()}).get(themeClass),
        overlay = ({app, folder}, relPath, themeClass) => {
            const {classes} = products.get(relPath) ?? products.set(relPath, {app, classes: new Map(), folder, relPath}).get(relPath);

            return classes.get(themeClass) ??
                classes.set(themeClass, {conditional: [], declarations: new Map(), values: new Map()}).get(themeClass)
        };

    // Every sheet first, then every class: any theme Global.css can name a theme class.
    for (const [cssRelPath, file] of files) {
        const
            css         = readSheet(file),
            product     = productOf(cssRelPath),
            relPath     = path.relative(root, file).replaceAll('\\', '/'),
            srcGlobal   = isSrcGlobal(cssRelPath),
            themeGlobal = isThemeGlobal(cssRelPath),
            addSyntax   = () => failures.add(
                `[syntax] ${relPath} has a bracket that does not close the one opened last; a browser reads the rest ` +
                `of such a sheet in another way, and this check cannot follow it`
            );

        if (!isBalanced(css)) {
            addSyntax();
            continue
        }

        if (cssRelPath.startsWith('theme-base/')) {
            walkSheetCustomProperties(css, {
                onDeclaration: (classes, name, value) => checkBaseColour({
                    allowed: baseColoursAllowed, allowedMatched, cssRelPath, failures, name, relPath, value
                })
            })
        }

        if (!themeGlobal && !srcGlobal && !product) {
            const checkOutsideGlobal = name => {
                if (isPaletteOrRole(name)) {
                    failures.add(
                        cssRelPath === 'theme-base/Global.css'
                            ? `[scope] ${relPath} declares or registers ${name} outside a theme Global.css; theme-base/Global.css declares component variables only`
                            : `[scope] ${relPath} declares or registers ${name} outside Global.css; palette and role names are declared in Global.css only`
                    )
                }
            };

            const {syntaxError} = walkSheetCustomProperties(css, {
                onDeclaration: (classes, name) => checkOutsideGlobal(name),
                onProperty   : name => checkOutsideGlobal(name)
            });

            syntaxError && addSyntax();
            continue
        }

        if (srcGlobal) {
            const reportSrcGlobal = name => {
                if (isMeasured(name)) {
                    failures.add(
                        `[scope] ${relPath} declares or registers ${name} outside a theme Global.css; ` +
                        `palette and colour-role names belong to a theme class in theme-<name>/Global.css`
                    )
                } else if (isPaletteOrRole(name)) {
                    failures.add(
                        `[scope] ${relPath} declares or registers ${name} without a scope or condition; ` +
                        `src/Global.css only re-values scale roles under a scope or condition`
                    )
                }
            };

            const {syntaxError} = walkSheetCustomProperties(css, {
                onDeclaration: (classes, name, value, conditions, {inRule, scoped}) => {
                    if (isMeasured(name) || (isPaletteOrRole(name) && !(inRule && (conditions.length > 0 || scoped)))) {
                        reportSrcGlobal(name)
                    }
                },
                onProperty: name => reportSrcGlobal(name)
            });

            syntaxError && addSyntax();
            continue
        }

        const reportThemeGlobalScope = (name, isRegistration = false) => {
            if (isMeasured(name)) {
                failures.add(
                    `[scope] ${relPath} declares or registers ${name} outside a rule that declares on a theme class itself; ` +
                    `a palette or colour-role name has one value per theme class, and nothing here can tell what another rule reaches`
                )
            } else if (isPaletteOrRole(name) && isRegistration) {
                failures.add(
                    `[scope] ${relPath} registers ${name} outside a selector rule; ` +
                    `a scale role is declared or re-valued inside a rule of Global.css`
                )
            }
        };

        const failuresBefore = failures.size;

        const {syntaxError, themes: sheets} = walkSheetCustomProperties(css, {
            onDeclaration: (classes, name, value, conditions, {inRule}) => {
                if (product && !isPaletteOrRole(name)) {
                    failures.add(`[product] ${relPath} declares ${name}, which is no palette or role name; a product palette re-values its theme's names only`);
                    return
                }

                if (product && !isMeasured(name) && !classes.length) {
                    failures.add(`[product] ${relPath} declares ${name} outside a theme class; a product palette re-values names on its theme's classes only`);
                    return
                }

                if (isMeasured(name) && !classes.length) {
                    reportThemeGlobalScope(name);
                    return
                }

                if (!isMeasured(name) && isPaletteOrRole(name) && !inRule) {
                    reportThemeGlobalScope(name, true);
                    return
                }

                for (const themeClass of classes) {
                    // A product palette's values stay its own: they are measured on top of the theme's, never beside them.
                    const {conditional, values} = product ? overlay(product, relPath, themeClass) : theme(themeClass);

                    if (!conditions.length) {
                        values.has(name) || values.set(name, new Map());
                        values.get(name).has(value) || values.get(name).set(value, relPath)
                    } else if (isMeasured(name) || product) {
                        conditional.push({conditions, name, relPath})
                    }
                }
            },
            onProperty: name => product
                ? failures.add(`[product] ${relPath} registers ${name}; a product palette re-values its theme's names and registers none`)
                : reportThemeGlobalScope(name, true)
        });

        if (syntaxError) {
            addSyntax();
            continue
        }

        for (const [themeClass, declarations] of sheets) {
            if (product) {
                overlay(product, relPath, themeClass).declarations = declarations
            } else {
                theme(themeClass).sheets.push({declarations, folder: cssRelPath.split('/')[0], relPath})
            }
        }

        // A product sheet that no rule above refused and that re-values no name on a theme class was never read.
        if (product && failures.size === failuresBefore && !products.has(relPath)) {
            failures.add(`[product] ${relPath} re-values no palette or role name on a theme class; a product palette declares its values there`)
        }
    }

    for (const [themeClass, {conditional, sheets, values}] of themes) {
        const [palette, second] = sheets.filter(({declarations}) =>
            [...declarations.keys()].some(name => name.startsWith('--neo-palette-')));

        // Every theme class, with or without a palette, refuses a palette or colour-role name under a condition.
        for (const {conditions, name, relPath} of conditional) {
            failures.add(
                `[conditional] ${relPath} declares ${name} for .${themeClass} inside ${conditions.join(' ')}; ` +
                `this check reads no condition and cannot tell when that value paints`
            )
        }

        if (!palette) {
            // Without a palette nothing here measures a colour role, so such a theme declares none but the scheme.
            for (const [name, seen] of values) {
                isMeasured(name) && name !== SCHEME && failures.add(
                    `[scope] ${[...seen.values()][0]} declares ${name} for .${themeClass}, which has no palette; ` +
                    `a theme takes its palette and its colour roles together`
                )
            }

            continue
        }

        const {declarations, folder, relPath} = palette;

        paletteOf.set(themeClass, {declarations, folder, relPath, values});

        if (second) {
            failures.add(`[cascade] .${themeClass} has a palette in ${relPath} and in ${second.relPath}; a theme class has one`)
        }

        checkCascade({declarations, failures, relPath, themeClass, values});

        palettes.push(`${themeClass} (${declarations.get(SCHEME) ?? 'no scheme'})`);
        // The names every theme shares are the palette and role names, as the shared classifier tells them.
        declared.push({names: [...declarations.keys()].filter(name => ['palette', 'role'].includes(kindOf(name))), relPath, themeClass});
        checkPalette({declarations, failures, relPath, themeClass})
    }

    checkProducts({failures, measured: productPalettes, paletteOf, products});

    for (const key of Object.keys(baseColoursAllowed).filter(key => !allowedMatched.has(key))) {
        failures.add(`[allowed] BASE_COLOURS_ALLOWED entry ${key} matches no mixed or raw colour any more; delete it`)
    }

    const names = checkNames({declared, failures});

    return {failures: [...failures], names, palettes, productPalettes}
}

/**
 * @summary Collects every palette failure under `root`: a palette entry or a colour role that is no colour
 * this check reads, a grade that two slots read at different lightness, a slot that does not descend, a pair
 * under its contrast floor or one it cannot measure, a measured name with two values, under a condition or
 * outside a theme class, and a sheet whose brackets do not balance.
 * @param {Object} [options={}]
 * @param {String} [options.root=repoRoot]
 * @returns {String[]}
 */
export function collectThemePaletteFailures(options) {
    return inspectThemePalettes(options).failures
}

/**
 * @summary Loads and parses matching theme `Global.css` sheets once across `cssRoots` in override order, returning
 * each matching palette class's declarations alongside any surface, syntax or missing-theme diagnostics.
 * @param {Object} [options={}]
 * @param {String[]} [options.cssRoots] Theme source roots in override order; defaults to `root`'s `resources/css`
 * @param {String} [options.root=repoRoot]
 * @param {String} [options.theme='neo-theme-neo'] Theme class, stem (`neo`, `theme-neo`), or `'all'`
 * @returns {{failures: String[], palettes: Array<{declarations: Map<String,String>, relPath: String, themeClass: String}>}}
 */
function loadMatchingPalettes({root = repoRoot, cssRoots = [path.join(root, 'resources/css')], theme = 'neo-theme-neo'} = {}) {
    const
        failures = [],
        files    = new Map(),
        palettes = [];

    if (!cssRoots.some(cssRoot => fs.existsSync(cssRoot))) {
        return {failures: [`[surface] missing resources/css under ${root}`], palettes}
    }

    for (const cssRoot of cssRoots.filter(dir => fs.existsSync(dir))) {
        for (const file of cssFiles(cssRoot)) {
            const cssRelPath = path.relative(cssRoot, file).replaceAll('\\', '/');

            if (isThemeGlobal(cssRelPath)) {
                files.set(cssRelPath, file)
            }
        }
    }

    for (const [cssRelPath, file] of files) {
        const
            css       = readSheet(file),
            relPath   = path.relative(root, file).replaceAll('\\', '/'),
            addSyntax = () => failures.push(
                `[syntax] ${relPath} has a bracket that does not close the one opened last; a browser reads the rest ` +
                `of such a sheet in another way, and this check cannot follow it`
            );

        if (!isBalanced(css)) {
            matchesThemeFolder(cssRelPath, theme) && addSyntax();
            continue
        }

        const {syntaxError, themes: sheets} = walkSheetCustomProperties(css);

        if (syntaxError) {
            matchesThemeFolder(cssRelPath, theme) && addSyntax();
            continue
        }

        for (const [themeClass, declarations] of sheets) {
            if ([...declarations.keys()].some(name => name.startsWith('--neo-palette-')) && matchesThemeSelector(themeClass, cssRelPath, theme)) {
                palettes.push({declarations, relPath, themeClass})
            }
        }
    }

    if (!palettes.length && !failures.length) {
        failures.push(`[theme] no palette matches '${theme}' under resources/css`)
    }

    return {failures, palettes}
}

/**
 * @summary Measures the contrast ratio of a named foreground/background pair across each scheme of the matching
 * theme palette(s), using the exact `resolveValue`, `parseColor`, alpha-compositing, and `contrastRatio` path of
 * `checkPalette`.
 * @param {String} foregroundInput Role or palette name (`text-default`, `color-text-default`, `--neo-color-text-default`)
 * @param {String} backgroundInput Role or palette name (`background-selected`, `--neo-color-background-selected`)
 * @param {Object} [options={}]
 * @param {String[]} [options.cssRoots]
 * @param {String} [options.root=repoRoot]
 * @param {String} [options.theme='neo-theme-neo'] Theme class, stem (`neo`, `theme-neo`), or `'all'`
 * @returns {{failures: String[], pairs: Array<{background: String, foreground: String, formatted: String, ratio: Number, relPath: String, scheme: String, themeClass: String}>}}
 */
export function measureThemePairContrast(foregroundInput, backgroundInput, {cssRoots, root = repoRoot, theme = 'neo-theme-neo'} = {}) {
    return evaluateThemePairContrast({
        backgroundInput,
        foregroundInput,
        loaded: loadMatchingPalettes({cssRoots, root, theme})
    })
}

/**
 * @summary Evaluates every pair in `pairs` (defaulting dynamically to {@link CONTRAST_PAIRS}) across each scheme of
 * the matching theme palette(s) in a single CSS parse pass. Emits all rows on both passing and failing palettes,
 * decides `passed` / `verdict` from the unrounded WCAG contrast ratio (`ratio >= floor`), and records explicit
 * diagnostics in `failures` for weak pairs, unresolvable roles/colours, missing schemes and unknown themes.
 * @param {Object} [options={}]
 * @param {String[]} [options.cssRoots] Theme source roots in override order; defaults to `root`'s `resources/css`
 * @param {Array[]} [options.pairs=CONTRAST_PAIRS] Tuples `[foreground, background, floor?]`; omitted `floor` uses
 * the registered {@link CONTRAST_PAIRS} floor when present, else `4.5`
 * @param {String} [options.root=repoRoot]
 * @param {String} [options.theme='neo-theme-neo'] Theme class, stem (`neo`, `theme-neo`), or `'all'`
 * @returns {{failures: String[], palettes: String[], rows: Object[]}}
 */
export function reportThemeContrast({cssRoots, pairs = CONTRAST_PAIRS, root = repoRoot, theme = 'neo-theme-neo'} = {}) {
    return evaluateThemeContrastReport({
        loaded: loadMatchingPalettes({cssRoots, root, theme}),
        pairs
    })
}

/**
 * @summary The roots a command-line run reads, decided the way `build-themes` decides them: from a workspace
 * package, the build's theme roots in override order, so the workspace's product palette is measured on the
 * Engine's theme; inside the Engine, or where no package names the run, the Engine's own tree.
 * @param {String} [cwd=process.cwd()]
 * @returns {{cssRoots?: String[], root?: String}} Options for {@link inspectThemePalettes}
 */
function runRoots(cwd = process.cwd()) {
    let name;

    try {
        ({name} = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8')))
    } catch {
        return fs.existsSync(path.join(cwd, 'resources/css')) ? {root: cwd} : {}
    }

    return typeof name === 'string' && !name.includes('neo.mjs') ? {cssRoots: themeCssRoots(cwd, {insideNeo: false}), root: cwd} : {}
}

if (isEntryModule(import.meta.url)) {
    const contrastArgs = parseContrastCli(process.argv.slice(2));

    if (contrastArgs?.mode === 'report') {
        if (contrastArgs.error) {
            console.error(
                `✗ theme contrast report FAILED: ${contrastArgs.error}\n` +
                'Usage: check-theme-palette.mjs --contrast-report [--theme <theme|all>] [<foreground> <background> [--floor <number>]]'
            );
            process.exit(1)
        }

        const
            customPairs = contrastArgs.foreground !== undefined
                ? [[contrastArgs.foreground, contrastArgs.background, contrastArgs.floor]]
                : undefined,
            {failures, rows} = reportThemeContrast({
                ...runRoots(),
                ...(customPairs ? {pairs: customPairs} : {}),
                theme: contrastArgs.theme
            });

        if (rows.length) {
            console.log(formatThemeContrastReport(rows))
        }

        if (failures.length) {
            console.error('✗ theme contrast report FAILED:\n');
            failures.forEach(failure => console.error('    ' + failure));
            process.exit(1)
        }
    } else if (contrastArgs) {
        if (contrastArgs.error || !contrastArgs.foreground || !contrastArgs.background) {
            console.error('Usage: check-theme-palette.mjs --contrast <foreground> <background> [--theme <theme>]');
            process.exit(1)
        }

        const {failures, pairs} = measureThemePairContrast(contrastArgs.foreground, contrastArgs.background, {
            ...runRoots(),
            theme: contrastArgs.theme
        });

        if (failures.length) {
            console.error('✗ theme contrast FAILED:\n');
            failures.forEach(failure => console.error('    ' + failure));
            process.exit(1)
        }

        console.log(`${pairs[0].foreground} on ${pairs[0].background}`);
        pairs.forEach(({formatted, scheme, themeClass}) => console.log(`  ${themeClass} (${scheme}): ${formatted}`))
    } else {
        const {failures, names, palettes, productPalettes} = inspectThemePalettes(runRoots());

        if (failures.length) {
            console.error('✗ theme palette FAILED:\n');
            failures.forEach(failure => console.error('    ' + failure));
            process.exit(1)
        }

        console.log(
            `✓ theme palette — ${palettes.length} palette(s): ${palettes.join(', ') || 'none'}; the same ${names} names ` +
            `in each, every grade at one lightness across its slots, every slot descending, ${CONTRAST_PAIRS.length} ` +
            `pairs at their floors.` +
            (productPalettes.length ? ` ${productPalettes.length} product palette(s), measured on their theme's: ${productPalettes.join(', ')}.` : '')
        )
    }
}
