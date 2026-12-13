/**
 * @module buildScripts/util/themePaletteContrast
 * @summary WCAG contrast-pair registry, OKLab/OKLCH/sRGB colour resolution and alpha-compositing primitives, single-pair
 * evaluator, complete per-scheme contrast report, table formatter, and CLI option parser shared by
 * `check-theme-palette.mjs`.
 */
import {SCHEME_PROPERTY} from './themeNameShapes.mjs';

const
    BACKGROUND = '--neo-color-background-',
    BORDER     = '--neo-color-border-',
    CANVAS     = BACKGROUND + 'canvas',
    SCHEME     = SCHEME_PROPERTY,
    STATUSES   = Object.freeze(['danger', 'warning', 'success', 'info']),
    TEXT       = '--neo-color-text-';

/**
 * The pairs a palette keeps readable, as `[foreground, background, floor]`: text needs 4.5:1 on its
 * region, light text 4.5:1 on `background-brand` (its readers are dark islands, so the pair holds in both schemes),
 * a border and the focus ring 3:1, `background-selected` keeps at least a 1.1:1 step on
 * `background-accent-subtle`, and `background-selected-strong` keeps at least a 1.1:1 step on
 * `background-selected`. A translucent background is measured over the canvas.
 * @type {Array[]}
 */
export const CONTRAST_PAIRS = Object.freeze([
    [TEXT + 'default',                CANVAS,                         4.5],
    [TEXT + 'default',                BACKGROUND + 'surface-raised',  4.5],
    [TEXT + 'default',                BACKGROUND + 'field',           4.5],
    [TEXT + 'default',                BACKGROUND + 'neutral-hover',   4.5],
    [TEXT + 'default',                BACKGROUND + 'neutral-active',  4.5],
    [TEXT + 'default',                BACKGROUND + 'accent-subtle',   4.5],
    [TEXT + 'default',                BACKGROUND + 'selected',        4.5],
    [TEXT + 'default',                BACKGROUND + 'selected-strong', 4.5],
    [BACKGROUND + 'selected',         BACKGROUND + 'accent-subtle',   1.1],
    [BACKGROUND + 'selected-strong',  BACKGROUND + 'selected',        1.1],
    [TEXT + 'strong',          CANVAS,                         4.5],
    [TEXT + 'muted',           CANVAS,                         4.5],
    [TEXT + 'muted',           BACKGROUND + 'surface-raised',  4.5],
    [TEXT + 'subtle',          CANVAS,                         4.5],
    [TEXT + 'subtle',          BACKGROUND + 'field',           4.5],
    [TEXT + 'inverse',         BACKGROUND + 'inverse',         4.5],
    [TEXT + 'accent',          CANVAS,                         4.5],
    [TEXT + 'accent',          BACKGROUND + 'surface-raised',  4.5],
    [TEXT + 'accent',          BACKGROUND + 'accent-subtle',   4.5],
    [TEXT + 'on-accent',       BACKGROUND + 'accent',          4.5],
    [TEXT + 'on-accent',       BACKGROUND + 'accent-hover',    4.5],
    [TEXT + 'on-accent',       BACKGROUND + 'accent-active',   4.5],
    [TEXT + 'brand',           CANVAS,                         4.5],
    [TEXT + 'brand',           BACKGROUND + 'brand-subtle',    4.5],
    ['--neo-palette-white',    BACKGROUND + 'brand',           4.5],
    ...STATUSES.flatMap(status => [
        [TEXT + status,          CANVAS,                         4.5],
        [TEXT + status,          BACKGROUND + 'surface-raised',  4.5],
        [TEXT + status,          BACKGROUND + status + '-subtle', 4.5],
        [TEXT + 'on-' + status,  BACKGROUND + status,            4.5],
        [TEXT + 'on-' + status,  BACKGROUND + status + '-hover', 4.5],
        [TEXT + 'on-' + status,  BACKGROUND + status + '-active', 4.5],
        [BORDER + status,        CANVAS,                         3]
    ]),
    [BORDER + 'accent',        CANVAS,                         3],
    [BORDER + 'accent-hover',  CANVAS,                         3],
    [BORDER + 'brand',         CANVAS,                         3],
    [BORDER + 'strong',        CANVAS,                         3],
    [BORDER + 'strong',        BACKGROUND + 'field',           3],
    [BORDER + 'strong-hover',  CANVAS,                         3],
    [BORDER + 'strong-hover',  BACKGROUND + 'field',           3],
    [BACKGROUND + 'track',     CANVAS,                         3],
    [BACKGROUND + 'handle',    BACKGROUND + 'track',           3],
    [BACKGROUND + 'handle',    BACKGROUND + 'accent',          3],
    ['--neo-color-focus-ring', CANVAS,                         3]
]);

/**
 * @summary Turns one gamma-encoded sRGB channel into linear light.
 * @param {Number} value 0 to 1
 * @returns {Number}
 */
function toLinear(value) {
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

/**
 * @summary Converts an OKLab colour into unclamped linear-light sRGB channels `[r, g, b]`.
 * @param {Number[]} lab Lightness 0 to 1, `a`, `b`
 * @returns {Number[]} Unclamped `[r, g, b]` linear-sRGB channels
 */
export function oklabToLinearSrgb([lightness, a, b]) {
    const
        l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3,
        m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3,
        s = (lightness - 0.0894841775 * a - 1.2914855480 * b) ** 3;

    return [
         4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
    ]
}

/**
 * @summary Converts an OKLCH colour into unclamped linear-light sRGB channels `[r, g, b]`.
 * @param {Number[]} lch Lightness 0 to 1, chroma, hue in degrees
 * @returns {Number[]} Unclamped `[r, g, b]` linear-sRGB channels
 */
export function oklchToLinearSrgb([lightness, chroma, hue]) {
    const radians = hue * Math.PI / 180;

    return oklabToLinearSrgb([lightness, chroma * Math.cos(radians), chroma * Math.sin(radians)])
}

/**
 * @summary Clamps a linear-light sRGB channel to `[0, 1]` and gamma-encodes it into `[0, 1]`.
 * @param {Number} value Linear-light sRGB channel
 * @returns {Number} Gamma-encoded `[0, 1]` sRGB channel
 */
export function encodeLinearSrgbChannel(value) {
    const clamped = Math.min(1, Math.max(0, value));

    return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * (clamped ** (1 / 2.4)) - 0.055
}

/**
 * @summary Converts an OKLab colour into gamma-encoded sRGB, clamped to the gamut.
 * @param {Number[]} lab Lightness 0 to 1, `a`, `b`
 * @returns {Number[]} `[r, g, b]`, each 0 to 1
 */
function oklabToRgb(lab) {
    return oklabToLinearSrgb(lab).map(encodeLinearSrgbChannel)
}

/**
 * @summary Converts an OKLCH colour into gamma-encoded sRGB, clamped to the gamut.
 * @param {Number[]} lch Lightness 0 to 1, chroma, hue in degrees
 * @returns {Number[]} `[r, g, b]`, each 0 to 1
 */
function oklchToRgb(lch) {
    return oklchToLinearSrgb(lch).map(encodeLinearSrgbChannel)
}

/**
 * @summary The OKLCH lightness of a gamma-encoded sRGB colour.
 * @param {Number[]} rgb `[r, g, b]`, each 0 to 1
 * @returns {Number}
 */
function oklchLightness(rgb) {
    const
        [r, g, b] = rgb.map(toLinear),
        l         = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b),
        m         = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b),
        s         = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

    return 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s
}

/**
 * @summary The WCAG contrast ratio of two opaque sRGB colours.
 * @param {Number[]} rgbA
 * @param {Number[]} rgbB
 * @returns {Number}
 */
export function contrastRatio(rgbA, rgbB) {
    const [a, b] = [rgbA, rgbB].map(rgb => {
        const [red, green, blue] = rgb.map(toLinear);

        return 0.2126 * red + 0.7152 * green + 0.0722 * blue
    });

    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/**
 * @summary Composites a colour with alpha over an opaque one.
 * @param {Number[]} top `[r, g, b, alpha]`
 * @param {Number[]} bottom `[r, g, b]`
 * @returns {Number[]} `[r, g, b]`
 */
function composite([red, green, blue, alpha], bottom) {
    return [red, green, blue].map((value, index) => value * alpha + bottom[index] * (1 - alpha))
}

/**
 * @summary Reads a number that CSS may write as a percentage.
 * @param {String} text
 * @returns {Number}
 */
function fraction(text) {
    return text.endsWith('%') ? parseFloat(text) / 100 : parseFloat(text)
}

/**
 * @summary Reads an OKLab `a` or `b` channel, mapping `±100%` to `±0.4` per CSS Color 4.
 * @param {String} text
 * @returns {Number}
 */
function abComponent(text) {
    return text.endsWith('%') ? parseFloat(text) * 0.4 / 100 : parseFloat(text)
}

/**
 * @summary Holds a channel to the range a browser clamps it to.
 * @param {Number} value
 * @param {Number} [max=1]
 * @returns {Number}
 */
function clamp(value, max = 1) {
    return Math.min(max, Math.max(0, value))
}

const
    NUMBER = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:e[+-]?\\d+)?',
    OKLAB  = new RegExp(`^oklab\\(\\s*(${NUMBER}%?)\\s+(${NUMBER}%?)\\s+(${NUMBER}%?)\\s*(?:\\/\\s*(${NUMBER}%?))?\\s*\\)$`),
    OKLCH  = new RegExp(`^oklch\\(\\s*(${NUMBER}%?)\\s+(${NUMBER})\\s+(${NUMBER})(?:deg)?\\s*(?:\\/\\s*(${NUMBER}%?))?\\s*\\)$`),
    // A browser reads two forms: commas throughout, or spaces with `/ alpha`. A mixture is no colour.
    RGB_COMMAS = new RegExp(`^rgba?\\(\\s*(${NUMBER})\\s*,\\s*(${NUMBER})\\s*,\\s*(${NUMBER})\\s*(?:,\\s*(${NUMBER}%?))?\\s*\\)$`),
    RGB_SPACES = new RegExp(`^rgba?\\(\\s*(${NUMBER})\\s+(${NUMBER})\\s+(${NUMBER})\\s*(?:\\/\\s*(${NUMBER}%?))?\\s*\\)$`);

/**
 * @summary Parses a resolved CSS colour as a browser paints it: a channel out of range is clamped. Returns
 * null for a syntax this check cannot measure or a number it cannot read, so a caller fails closed instead
 * of passing a pair it did not read.
 * @param {String} text
 * @returns {{rgba: Number[], lightness: Number, literal: Boolean}|null} `literal` marks a stated OKLab/OKLCH lightness
 */
export function parseColor(text) {
    const
        value   = text.trim().toLowerCase(),
        alphaOf = part => part === undefined ? 1 : clamp(fraction(part)),
        finite  = color => [...color.rgba, color.lightness].every(Number.isFinite) ? color : null;

    let match, rgb;

    if (value === 'transparent') {
        return {rgba: [0, 0, 0, 0], lightness: 0, literal: false}
    }

    if ((match = value.match(OKLAB))) {
        const lightness = clamp(fraction(match[1]));

        rgb = oklabToRgb([lightness, abComponent(match[2]), abComponent(match[3])]);

        return finite({rgba: [...rgb, alphaOf(match[4])], lightness, literal: true})
    }

    if ((match = value.match(OKLCH))) {
        const lightness = clamp(fraction(match[1]));

        rgb = oklchToRgb([lightness, Math.max(0, parseFloat(match[2])), parseFloat(match[3])]);

        return finite({rgba: [...rgb, alphaOf(match[4])], lightness, literal: true})
    }

    if ((match = value.match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/))) {
        const
            hex   = match[1].length < 6 ? [...match[1]].map(char => char + char).join('') : match[1],
            bytes = hex.match(/../g).map(pair => parseInt(pair, 16) / 255);

        rgb = bytes.slice(0, 3);

        return {rgba: [...rgb, bytes[3] ?? 1], lightness: oklchLightness(rgb), literal: false}
    }

    if ((match = value.match(RGB_SPACES) || value.match(RGB_COMMAS))) {
        rgb = [match[1], match[2], match[3]].map(channel => clamp(parseFloat(channel), 255) / 255);

        return finite({rgba: [...rgb, alphaOf(match[4])], lightness: oklchLightness(rgb), literal: false})
    }

    return null
}

/**
 * @summary Resolves a declaration's value for one scheme: each `var()` read is replaced from
 * `declarations`, and each `light-dark(a, b)` gives `a` for light and `b` for dark.
 * @param {String} value
 * @param {Map<String,String>} declarations
 * @param {String} scheme `light` or `dark`
 * @returns {String|null} null when a read has no declaration, carries a fallback, or the nesting does not end
 */
export function resolveValue(value, declarations, scheme) {
    let text = value.trim();

    for (let round = 0; round < 32 && /var\(|light-dark\(/.test(text); round++) {
        let missing = false;

        text = text.replace(/var\(\s*(--[a-zA-Z0-9_-]+)\s*\)/g, (read, name) => {
            if (!declarations.has(name)) {
                missing = true;
                return read
            }

            return declarations.get(name)
        });

        if (missing) {
            return null
        }

        const start = text.indexOf('light-dark(');

        if (start !== -1 && !text.includes('var(')) {
            const args = [''];

            let depth = 1,
                end   = start + 11;

            for (; end < text.length; end++) {
                const char = text[end];

                if (char === '(') {
                    depth++
                } else if (char === ')' && --depth === 0) {
                    break
                }

                if (char === ',' && depth === 1) {
                    args.push('')
                } else {
                    args[args.length - 1] += char
                }
            }

            if (depth !== 0 || args.length !== 2) {
                return null
            }

            text = text.slice(0, start) + args[scheme === 'light' ? 0 : 1].trim() + text.slice(end + 1)
        }
    }

    return /var\(|light-dark\(/.test(text) ? null : text.trim()
}

/**
 * @summary Whether this check measures a name: a palette entry or a colour role, the scheme included. Only
 * such a name can change a verdict given here, so only it is held to one reading.
 * @param {String} name
 * @returns {Boolean}
 */
export function isMeasured(name) {
    return name.startsWith('--neo-palette-') || name.startsWith('--neo-color-')
}

/**
 * @summary Builds a memoized per-scheme colour resolver over the measured declarations of one palette class, so
 * repeated pair evaluations resolve `var()` / `light-dark()` chains and parse colours at most once per name.
 * @param {Map<String,String>} declarations
 * @param {String} scheme `'light'` or `'dark'`
 * @returns {Function} `(name: String) => ({rgba: Number[], lightness: Number, literal: Boolean}|null)`
 */
export function createSchemeColorReader(declarations, scheme) {
    const
        cache = new Map(),
        known = new Map([...declarations].filter(([name]) => isMeasured(name)));

    return name => {
        if (cache.has(name)) {
            return cache.get(name)
        }

        const
            resolved = known.has(name) ? resolveValue(known.get(name), known, scheme) : null,
            parsed   = resolved === null ? null : parseColor(resolved);

        cache.set(name, parsed);
        return parsed
    }
}

/**
 * @summary Measures the contrast ratio of `foreground` over `background` using a pre-built scheme colour reader,
 * compositing a translucent background over `--neo-color-background-canvas` and a translucent foreground over the
 * resulting region. Returns `null` when any required entry is missing or unreadable.
 * @param {Function} color Per-scheme colour reader from {@link createSchemeColorReader}
 * @param {String} foreground
 * @param {String} background
 * @returns {Number|null}
 */
export function measurePairWithReader(color, foreground, background) {
    const
        canvas = color(CANVAS),
        front  = color(foreground),
        back   = color(background);

    if (!front || !back || !canvas || canvas.rgba[3] < 1) {
        return null
    }

    const region = back.rgba[3] < 1 ? composite(back.rgba, canvas.rgba) : back.rgba.slice(0, 3);

    return contrastRatio(composite(front.rgba, region), region)
}

/**
 * @summary Measures the contrast ratio of `foreground` over `background` for one scheme of a palette's
 * declarations, compositing a translucent background over `--neo-color-background-canvas` and a translucent
 * foreground over the resulting region. Returns `null` when any required entry is missing or unreadable.
 * @param {Object} data
 * @param {String} data.background
 * @param {Map<String,String>} data.declarations
 * @param {String} data.foreground
 * @param {String} data.scheme
 * @returns {Number|null}
 */
export function measurePairRatio({background, declarations, foreground, scheme}) {
    return measurePairWithReader(createSchemeColorReader(declarations, scheme), foreground, background)
}

/**
 * @summary Resolves a CLI or caller colour-role/palette token (`text-default`, `color-text-default`,
 * `neutral-500`, `--neo-color-text-default`, `--neo-palette-neutral-500`) against a palette's declarations.
 * @param {String} input
 * @param {Map<String,String>} declarations
 * @returns {String|null}
 */
export function resolveMeasuredName(input, declarations) {
    if (typeof input !== 'string' || !input.trim()) {
        return null
    }

    const raw = input.trim();

    for (const candidate of [
        raw,
        `--neo-${raw}`,
        `--neo-color-${raw}`,
        `--neo-palette-${raw}`
    ]) {
        if (isMeasured(candidate) && declarations.has(candidate)) {
            return candidate
        }
    }

    return null
}

/**
 * @summary Whether a `theme` CLI/API selector could correspond to a `theme-<name>/Global.css` folder when reporting
 * syntax failures prior to class extraction.
 * @param {String} cssRelPath
 * @param {String} [theme='neo-theme-neo']
 * @returns {Boolean}
 */
export function matchesThemeFolder(cssRelPath, theme = 'neo-theme-neo') {
    const normalized = String(theme ?? 'neo-theme-neo').trim().replace(/^\./, '');

    if (!normalized) {
        return false
    }

    if (normalized === 'all') {
        return true
    }

    const folder = cssRelPath.split('/')[0];

    if (normalized.startsWith('neo-theme-')) {
        const suffix = normalized.slice(10);

        return Boolean(suffix) && (folder === `theme-${suffix}` || suffix.startsWith(`${folder.slice(6)}-`))
    }

    if (normalized.startsWith('theme-')) {
        return Boolean(normalized.slice(6)) && folder === normalized
    }

    return folder === `theme-${normalized}`
}

/**
 * @summary Whether a `themeClass` declared in `cssRelPath` matches a `theme` selector (`'all'`, exact class,
 * `'neo-theme-<stem>'`, `'theme-<stem>'`, or bare `<stem>`).
 * @param {String} themeClass
 * @param {String} cssRelPath
 * @param {String} [theme='neo-theme-neo']
 * @returns {Boolean}
 */
export function matchesThemeSelector(themeClass, cssRelPath, theme = 'neo-theme-neo') {
    const normalized = String(theme ?? 'neo-theme-neo').trim().replace(/^\./, '');

    if (!normalized) {
        return false
    }

    if (normalized === 'all') {
        return true
    }

    if (normalized.startsWith('neo-theme-')) {
        return Boolean(normalized.slice(10)) && (
            themeClass === normalized ||
            themeClass.startsWith(`${normalized}-`)
        )
    }

    const stem = normalized.startsWith('theme-') ? normalized.slice(6) : normalized;

    return Boolean(stem) && (
        cssRelPath.startsWith(`theme-${stem}/`) ||
        themeClass === `neo-theme-${stem}` ||
        themeClass.startsWith(`neo-theme-${stem}-`)
    )
}

/**
 * @summary Evaluates one foreground/background pair across pre-loaded matching palettes.
 * @param {Object} data
 * @param {String} data.backgroundInput
 * @param {String} data.foregroundInput
 * @param {{failures: String[], palettes: Object[]}} data.loaded
 * @returns {{failures: String[], pairs: Object[]}}
 */
export function evaluateThemePairContrast({backgroundInput, foregroundInput, loaded}) {
    const
        failures = [...loaded.failures],
        pairs    = [];

    if (!loaded.palettes.length) {
        return {failures, pairs}
    }

    for (const {declarations, relPath, themeClass} of loaded.palettes) {
        const
            scheme     = declarations.get(SCHEME),
            foreground = resolveMeasuredName(foregroundInput, declarations),
            background = resolveMeasuredName(backgroundInput, declarations);

        if (!foreground) {
            failures.push(`[name] ${relPath} (.${themeClass}) does not declare '${foregroundInput}' as a palette or colour-role name`);
            continue
        }

        if (!background) {
            failures.push(`[name] ${relPath} (.${themeClass}) does not declare '${backgroundInput}' as a palette or colour-role name`);
            continue
        }

        if (scheme !== 'light' && scheme !== 'dark') {
            failures.push(`[scheme] ${relPath} (.${themeClass}) declares no ${SCHEME} of light or dark`);
            continue
        }

        const ratio = measurePairRatio({background, declarations, foreground, scheme});

        if (ratio === null) {
            failures.push(`[pair] ${relPath} .${themeClass} (${scheme}) ${foreground} on ${background}: cannot measure`);
            continue
        }

        pairs.push({
            background,
            foreground,
            formatted: `${ratio.toFixed(2)}:1`,
            ratio,
            relPath,
            scheme,
            themeClass
        })
    }

    return {failures, pairs}
}

/**
 * @summary Evaluates every pair in `pairs` (defaulting dynamically to {@link CONTRAST_PAIRS}) across pre-loaded
 * matching palettes. Emits all rows on both passing and failing palettes and uses unrounded WCAG contrast ratios
 * (`ratio >= floor`) for threshold verdicts.
 * @param {Object} data
 * @param {{failures: String[], palettes: Object[]}} data.loaded
 * @param {Array[]} [data.pairs=CONTRAST_PAIRS]
 * @returns {{failures: String[], palettes: String[], rows: Object[]}}
 */
export function evaluateThemeContrastReport({loaded, pairs = CONTRAST_PAIRS}) {
    const
        failures        = [...loaded.failures],
        palettes        = [],
        registeredFloor = new Map(CONTRAST_PAIRS.map(([fg, bg, floor]) => [`${fg}|${bg}`, floor])),
        rows            = [];

    if (!Array.isArray(pairs) || !pairs.length) {
        failures.push('[pair] contrast report requires at least one [foreground, background, floor] pair');
        return {failures, palettes, rows}
    }

    for (const {declarations, relPath, themeClass} of loaded.palettes) {
        const scheme = declarations.get(SCHEME);

        if (scheme !== 'light' && scheme !== 'dark') {
            failures.push(`[scheme] ${relPath} (.${themeClass}) declares no ${SCHEME} of light or dark`);
            continue
        }

        const color = createSchemeColorReader(declarations, scheme);

        palettes.push(`${themeClass} (${scheme})`);

        for (const entry of pairs) {
            const
                [foregroundInput, backgroundInput, rawFloor] = Array.isArray(entry) ? entry : [],
                foreground                                   = resolveMeasuredName(foregroundInput, declarations),
                background                                   = resolveMeasuredName(backgroundInput, declarations),
                defaultFloor                                 = foreground && background ? registeredFloor.get(`${foreground}|${background}`) : undefined,
                floor                                        = rawFloor === undefined ? (defaultFloor ?? 4.5) : Number(rawFloor);

            if (!(Number.isFinite(floor) && floor > 0)) {
                failures.push(`[floor] invalid contrast floor '${rawFloor}' for '${foregroundInput ?? ''}' on '${backgroundInput ?? ''}'; expected a positive number`);
                continue
            }

            const floorFormatted = `${floor}:1`;

            if (!foreground || !background) {
                !foreground && failures.push(`[name] ${relPath} (.${themeClass}) does not declare '${foregroundInput}' as a palette or colour-role name`);
                !background && failures.push(`[name] ${relPath} (.${themeClass}) does not declare '${backgroundInput}' as a palette or colour-role name`);

                rows.push({
                    background: background ?? String(backgroundInput ?? '').trim(),
                    floor,
                    floorFormatted,
                    foreground: foreground ?? String(foregroundInput ?? '').trim(),
                    formatted : 'unmeasurable',
                    passed    : false,
                    ratio     : null,
                    relPath,
                    scheme,
                    themeClass,
                    verdict   : 'FAIL'
                });
                continue
            }

            const ratio = measurePairWithReader(color, foreground, background);

            if (ratio === null) {
                failures.push(`[pair] ${relPath} .${themeClass} (${scheme}) ${foreground} on ${background}: cannot measure; a role is missing, unresolved or not a colour this check reads`);

                rows.push({
                    background,
                    floor,
                    floorFormatted,
                    foreground,
                    formatted: 'unmeasurable',
                    passed   : false,
                    ratio    : null,
                    relPath,
                    scheme,
                    themeClass,
                    verdict  : 'FAIL'
                });
                continue
            }

            const
                formatted = `${ratio.toFixed(2)}:1`,
                // Threshold decisions use the unrounded WCAG ratio, never the 2-decimal display string.
                passed    = ratio >= floor,
                verdict   = passed ? 'PASS' : 'FAIL';

            if (!passed) {
                failures.push(`[pair] ${relPath} .${themeClass} (${scheme}) ${foreground} on ${background} is ${formatted}; the floor is ${floor}:1`)
            }

            rows.push({
                background,
                floor,
                floorFormatted,
                foreground,
                formatted,
                passed,
                ratio,
                relPath,
                scheme,
                themeClass,
                verdict
            })
        }
    }

    return {failures, palettes, rows}
}

/**
 * @summary Formats contrast-report rows into a fixed-column plain-text table with header `THEME_CLASS`, `SCHEME`,
 * `FOREGROUND`, `BACKGROUND`, `RATIO`, `FLOOR` and `VERDICT`.
 * @param {Object[]} rows Rows returned by {@link evaluateThemeContrastReport}
 * @returns {String}
 */
export function formatThemeContrastReport(rows) {
    if (!rows.length) {
        return ''
    }

    const
        headers = ['THEME_CLASS', 'SCHEME', 'FOREGROUND', 'BACKGROUND', 'RATIO', 'FLOOR', 'VERDICT'],
        cells   = rows.map(row => [
            row.themeClass,
            row.scheme,
            row.foreground,
            row.background,
            row.formatted,
            row.floorFormatted,
            row.verdict
        ]),
        widths  = headers.map((header, col) =>
            Math.max(header.length, ...cells.map(line => line[col].length))
        ),
        formatLine = values => values.map((value, col) =>
            col === 4 || col === 5 ? value.padStart(widths[col]) : value.padEnd(widths[col])
        ).join('  ');

    return [formatLine(headers), ...cells.map(formatLine)].join('\n')
}

/**
 * @summary Parses CLI arguments for `--contrast` (single-pair) and `--contrast-report` (complete or custom-pair
 * table report), returning `null` when invoked in default guard mode.
 * @param {String[]} argv
 * @returns {{background?: String, error?: String, floor?: String, foreground?: String, mode: 'pair'|'report', theme: String}|null}
 */
export function parseContrastCli(argv) {
    const
        hasContrast = argv.includes('--contrast'),
        hasReport   = argv.includes('--contrast-report');

    if (!hasContrast && !hasReport) {
        return null
    }

    const positional = [];
    let   error      = hasContrast && hasReport ? 'Specify either --contrast or --contrast-report, not both' : undefined,
          floor,
          theme      = 'neo-theme-neo';

    for (let index = 0; index < argv.length; index++) {
        const arg = argv[index];

        if (arg === '--contrast' || arg === '--contrast-report') {
            continue
        }

        if (arg === '--theme') {
            const next = argv[index + 1];

            if (next === undefined || next.startsWith('-')) {
                theme = ''
            } else {
                theme = next;
                index++
            }
            continue
        }

        if (arg.startsWith('--theme=')) {
            theme = arg.slice(8);
            continue
        }

        if (hasReport && arg === '--floor') {
            const next = argv[index + 1];

            if (next === undefined) {
                floor = ''
            } else {
                floor = next;
                index++
            }
            continue
        }

        if (hasReport && arg.startsWith('--floor=')) {
            floor = arg.slice(8);
            continue
        }

        if (arg.startsWith('--neo-color-') || arg.startsWith('--neo-palette-')) {
            positional.push(arg);
            continue
        }

        if (arg.startsWith('-')) {
            error = `Unknown option '${arg}'`;
            continue
        }

        positional.push(arg)
    }

    if (hasReport) {
        if (!error && (positional.length === 1 || positional.length > 3)) {
            error = 'Expected either no pair arguments (all CONTRAST_PAIRS) or <foreground> <background> [<floor>]'
        } else if (!error && positional.length === 3 && floor !== undefined) {
            error = 'Specify contrast floor either as the 3rd argument or via --floor, not both'
        } else if (!error && positional.length === 0 && floor !== undefined) {
            error = '--floor requires a custom <foreground> <background> pair'
        }

        return {
            background: positional[1],
            error,
            floor     : floor ?? positional[2],
            foreground: positional[0],
            mode      : 'report',
            theme
        }
    }

    if (!error && positional.length > 2) {
        error = 'Too many positional arguments'
    }

    return {background: positional[1], error, foreground: positional[0], mode: 'pair', theme}
}
