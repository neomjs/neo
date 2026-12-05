import fs      from 'node:fs';
import path    from 'node:path';
import postcss from 'postcss';
import {
    encodeLinearSrgbChannel,
    inspectThemePalettes,
    oklchToLinearSrgb,
    parseColor
} from './check-theme-palette.mjs';
import {
    PALETTE_GRADES,
    PALETTE_SLOTS
} from './themeNameShapes.mjs';

/**
 * @module buildScripts/util/themeOklchPalette
 * @summary Pure OKLCH-to-sRGB gamut fitting, 7x11 palette ramp generation, and `Global.css` rewriting for
 * `create-theme`. Holds lightness and hue fixed at each grade and reduces chroma only as required to keep
 * unclamped linear-sRGB channels inside `[0, 1]`.
 */

/**
 * Maximum permitted excursion outside `[0, 1]` on unclamped linear-sRGB channels when re-reading serialized
 * `oklch(L C H)` values from emitted CSS. Fitted chromas quantize downward so they remain inside `[0, 1]`,
 * and this tolerance bounds IEEE-754 decimal round-trip drift.
 * @type {Number}
 */
export const LINEAR_SRGB_GAMUT_TOLERANCE = 1e-6;

const
    CHROMA_PRECISION    = 10_000,
    GRADE_SET           = new Set(PALETTE_GRADES),
    HEX_COMMENT_RE      = /^#[0-9a-f]{3,8}$/i,
    LIGHTNESS_TOLERANCE = 0.0005,
    PALETTE_PROP_RE     = /^--neo-palette-([a-z]+)-(\d+)$/,
    SERIALIZED_OKLCH_RE = /^oklch\(\s*([+-]?(?:\d+\.?\d*|\.\d+))\s+([+-]?(?:\d+\.?\d*|\.\d+))\s+([+-]?(?:\d+\.?\d*|\.\d+))(?:deg)?\s*\)$/i,
    SLOT_SET            = new Set(PALETTE_SLOTS);

/**
 * @summary Formats an OKLCH lightness scalar to 3–4 decimal places so shared grade lightnesses serialize identically.
 * @param {Number} value Lightness in `(0, 1)`.
 * @returns {String}
 */
function formatLightness(value) {
    const rounded = Number(value.toFixed(4)),
          fixed3  = rounded.toFixed(3);

    return Number(fixed3) === rounded ? fixed3 : rounded.toFixed(4)
}

/**
 * @summary Formats an OKLCH chroma scalar cleanly (0 as `0`, otherwise 3–4 decimal places without trailing noise).
 * @param {Number} value Chroma `>= 0`.
 * @returns {String}
 */
function formatChroma(value) {
    if (value === 0) {
        return '0'
    }

    const rounded = Number(value.toFixed(4)),
          fixed3  = rounded.toFixed(3);

    return Number(fixed3) === rounded ? fixed3 : rounded.toFixed(4).replace(/0+$/, '')
}

/**
 * @summary Formats an OKLCH hue angle in degrees with at least one decimal place (e.g. `270.0`, `142.25`).
 * @param {Number} value Hue in `[0, 360]`.
 * @returns {String}
 */
function formatHue(value) {
    const rounded = Number(value.toFixed(3)),
          fixed1  = rounded.toFixed(1);

    return Number(fixed1) === rounded ? fixed1 : String(rounded)
}

/**
 * @summary Converts an OKLCH colour into **unclamped** linear-light sRGB channels `[r, g, b]` via
 * `check-theme-palette.mjs` (`oklchToLinearSrgb`). Unclamped channels outside `[0, 1]` reveal out-of-gamut
 * colours that display-clamped RGB hides.
 * @param {Number} lightness OKLCH lightness `0..1`.
 * @param {Number} chroma OKLCH chroma `>= 0`.
 * @param {Number} hue OKLCH hue in degrees `0..360`.
 * @returns {Number[]} Unclamped `[r, g, b]` linear-sRGB channels.
 */
export function oklchToUnclampedLinearSrgb(lightness, chroma, hue) {
    return oklchToLinearSrgb([lightness, chroma, hue])
}

/**
 * @summary Whether all three unclamped linear-sRGB channels lie within `[-tolerance, 1 + tolerance]`.
 * @param {Number[]} linearRgb Unclamped `[r, g, b]` channels.
 * @param {Number} [tolerance=0] Allowed numeric excursion outside `[0, 1]`.
 * @returns {Boolean}
 */
export function isLinearSrgbInGamut(linearRgb, tolerance = 0) {
    return Array.isArray(linearRgb) &&
        linearRgb.length === 3 &&
        linearRgb.every(channel => Number.isFinite(channel) && channel >= -tolerance && channel <= 1 + tolerance)
}

/**
 * @summary Formats linear-sRGB channels as a 6-digit `#rrggbb` preview string using `encodeLinearSrgbChannel`.
 * @param {Number[]} linearRgb Linear-light `[r, g, b]` channels.
 * @returns {String}
 */
export function linearSrgbToHex(linearRgb) {
    const hex = linearRgb.map(channel =>
        Math.round(encodeLinearSrgbChannel(channel) * 255).toString(16).padStart(2, '0')
    ).join('');

    return `#${hex}`
}

/**
 * @summary Parses a serialized `oklch(L C H)` literal into numeric components.
 * @param {String} value CSS declaration value.
 * @returns {{chroma: Number, hue: Number, lightness: Number}|null}
 */
export function parseSerializedOklch(value) {
    if (typeof value !== 'string') {
        return null
    }

    const match = value.trim().match(SERIALIZED_OKLCH_RE);

    if (!match) {
        return null
    }

    const
        lightness = Number(match[1]),
        chroma    = Number(match[2]),
        hue       = Number(match[3]);

    return [lightness, chroma, hue].every(Number.isFinite) ? {chroma, hue, lightness} : null
}

/**
 * @summary Fits an OKLCH colour into the sRGB gamut by holding `lightness` and `hue` fixed (at their exact
 * serialized values) and reducing `desiredChroma` via binary search only when unclamped linear-sRGB leaves `[0, 1]`.
 * @param {Number} lightness OKLCH lightness in `(0, 1)`.
 * @param {Number} desiredChroma Target OKLCH chroma `>= 0`.
 * @param {Number} hue OKLCH hue in `[0, 360]`.
 * @returns {{chroma: Number, clamped: Boolean, css: String, desiredChroma: Number, hex: String, hue: Number, lightness: Number, linearRgb: Number[]}}
 */
export function fitOklchChromaToSrgb(lightness, desiredChroma, hue) {
    const
        lightnessText = formatLightness(lightness),
        hueText       = formatHue(hue),
        exactL        = Number(lightnessText),
        exactH        = Number(hueText);

    if (desiredChroma === 0) {
        const linearRgb = oklchToUnclampedLinearSrgb(exactL, 0, exactH);

        return {
            chroma       : 0,
            clamped      : false,
            css          : `oklch(${lightnessText} 0 ${hueText})`,
            desiredChroma: 0,
            hex          : linearSrgbToHex(linearRgb),
            hue          : exactH,
            lightness    : exactL,
            linearRgb
        }
    }

    const candidateChroma = Number(desiredChroma.toFixed(4)),
          candidateLinear = oklchToUnclampedLinearSrgb(exactL, candidateChroma, exactH);

    if (isLinearSrgbInGamut(candidateLinear, 0)) {
        const chromaText = formatChroma(candidateChroma),
              exactC     = Number(chromaText),
              linearRgb  = oklchToUnclampedLinearSrgb(exactL, exactC, exactH);

        return {
            chroma   : exactC,
            clamped  : false,
            css      : `oklch(${lightnessText} ${chromaText} ${hueText})`,
            desiredChroma,
            hex      : linearSrgbToHex(linearRgb),
            hue      : exactH,
            lightness: exactL,
            linearRgb
        }
    }

    let low  = 0,
        high = desiredChroma;

    for (let step = 0; step < 56; step++) {
        const mid = (low + high) / 2;

        if (isLinearSrgbInGamut(oklchToUnclampedLinearSrgb(exactL, mid, exactH), 0)) {
            low = mid
        } else {
            high = mid
        }
    }

    let fitted = Math.floor((low + 1e-12) * CHROMA_PRECISION) / CHROMA_PRECISION;

    while (fitted > 0 && !isLinearSrgbInGamut(oklchToUnclampedLinearSrgb(exactL, fitted, exactH), 0)) {
        fitted = Math.max(0, Math.round((fitted - 1 / CHROMA_PRECISION) * CHROMA_PRECISION) / CHROMA_PRECISION)
    }

    const
        chromaText = formatChroma(fitted),
        exactC     = Number(chromaText),
        linearRgb  = oklchToUnclampedLinearSrgb(exactL, exactC, exactH);

    return {
        chroma   : exactC,
        clamped  : true,
        css      : `oklch(${lightnessText} ${chromaText} ${hueText})`,
        desiredChroma,
        hex      : linearSrgbToHex(linearRgb),
        hue      : exactH,
        lightness: exactL,
        linearRgb
    }
}

/**
 * @summary Validates and normalizes an author-supplied 11-grade descending lightness ladder.
 * @param {Number[]|String} lightness Raw lightness array or comma-separated string.
 * @returns {Number[]} Normalized 11-element descending lightness array.
 */
export function normalizeLightnessLadder(lightness) {
    const rawValues = typeof lightness === 'string'
        ? lightness.split(',').map(part => part.trim())
        : lightness;

    if (!Array.isArray(rawValues) || rawValues.length !== PALETTE_GRADES.length) {
        throw new Error(`Lightness ladder must supply exactly ${PALETTE_GRADES.length} grades (${PALETTE_GRADES.join(', ')}).`)
    }

    const normalized = rawValues.map((entry, index) => {
        if (entry === '' || entry === null || typeof entry === 'boolean') {
            throw new Error(`Invalid lightness at grade ${PALETTE_GRADES[index]}: '${entry}'.`)
        }

        const numeric = Number(entry);

        if (!Number.isFinite(numeric) || numeric <= 0 || numeric >= 1) {
            throw new Error(`Lightness at grade ${PALETTE_GRADES[index]} must be strictly between 0 and 1 (got '${entry}').`)
        }

        return Number(formatLightness(numeric))
    });

    for (let index = 1; index < normalized.length; index++) {
        if (!(normalized[index] < normalized[index - 1])) {
            throw new Error(
                `Lightness ladder must strictly descend across grades: grade ${PALETTE_GRADES[index]} ` +
                `(${normalized[index]}) is not below grade ${PALETTE_GRADES[index - 1]} (${normalized[index - 1]}).`
            )
        }
    }

    return normalized
}

/**
 * @summary Extracts the 11-grade lightness ladder from a base theme's `Global.css`.
 * @param {String} globalCss Base theme `Global.css` source.
 * @param {String} [baseTheme='base theme'] Base theme name for error messages.
 * @returns {Number[]}
 */
export function extractBaseLightnessLadder(globalCss, baseTheme = 'base theme') {
    let root;

    try {
        root = postcss.parse(globalCss)
    } catch {
        throw new Error(`Cannot parse Global.css of ${baseTheme} to read its lightness ladder.`)
    }

    const byGrade = new Map();

    root.walkDecls(decl => {
        const match = decl.prop.match(PALETTE_PROP_RE);

        if (!match) {
            return
        }

        const
            slot  = match[1],
            grade = Number(match[2]);

        if (!SLOT_SET.has(slot) || !GRADE_SET.has(grade)) {
            return
        }

        const parsed = parseColor(decl.value);

        if (!parsed) {
            throw new Error(`Base theme ${baseTheme} has unreadable palette colour ${decl.prop}: '${decl.value}'.`)
        }

        byGrade.has(grade) || byGrade.set(grade, new Map());
        byGrade.get(grade).set(slot, parsed.lightness)
    });

    const ladder = [];

    for (const grade of PALETTE_GRADES) {
        const slotMap = byGrade.get(grade);

        if (!slotMap || slotMap.size !== PALETTE_SLOTS.length) {
            throw new Error(
                `Base theme '${baseTheme}' does not declare the 7x11 --neo-palette-<slot>-<grade> ramp in Global.css ` +
                '(select a palette-and-roles base such as theme-neo).'
            )
        }

        const values = [...slotMap.values()],
              first  = values[0];

        if (values.some(val => Math.abs(val - first) > 0.012)) {
            throw new Error(`Base theme '${baseTheme}' does not share one lightness across slots at grade ${grade}.`)
        }

        ladder.push(Number(formatLightness(first)))
    }

    return normalizeLightnessLadder(ladder)
}

/**
 * @summary Normalizes one hue or chroma value, with its slot and array index for diagnostics.
 * @param {String} slot Palette slot name.
 * @param {String} property Channel name, hue or chroma.
 * @param {*} rawValue Input to validate and convert to a number.
 * @param {Object} options
 * @param {Number} [options.index] Zero-based index when the input is part of a ramp.
 * @param {Number} [options.max] Inclusive upper bound when set.
 * @param {Number} [options.min=0] Inclusive lower bound.
 * @returns {Number}
 */
function normalizeSlotScalarValue(slot, property, rawValue, {index, max, min = 0}) {
    const label = index === undefined ? `Slot '${slot}' ${property}` : `Slot '${slot}' ${property}[${index}]`;

    if (rawValue === '' || rawValue === null || rawValue === undefined || typeof rawValue === 'boolean') {
        throw new Error(`Slot '${slot}' requires numeric hue and chroma.`)
    }

    const numeric = Number(rawValue);

    if (!Number.isFinite(numeric) || numeric < min || (max !== undefined && numeric > max)) {
        const range = max !== undefined ? `in [${min}, ${max}]` : `>= ${min}`;

        throw new Error(`${label} must be a finite number ${range} (got '${rawValue}').`)
    }

    return numeric
}

/**
 * @summary Normalizes one channel as a scalar or a complete ramp in palette grade order.
 * @param {String} slot Palette slot name.
 * @param {String} property Channel name, hue or chroma.
 * @param {*} rawValue Scalar or per-grade channel input.
 * @param {Object} options
 * @param {Number} [options.max] Inclusive upper bound when set.
 * @param {Number} [options.min=0] Inclusive lower bound.
 * @returns {Number|Number[]}
 */
function normalizeSlotChannelValues(slot, property, rawValue, {max, min = 0}) {
    if (Array.isArray(rawValue)) {
        if (rawValue.length !== PALETTE_GRADES.length) {
            throw new Error(
                `Slot '${slot}' ${property} array must have ${PALETTE_GRADES.length} values (got ${rawValue.length}).`
            )
        }

        return rawValue.map((entry, index) => normalizeSlotScalarValue(slot, property, entry, {index, max, min}))
    }

    return normalizeSlotScalarValue(slot, property, rawValue, {max, min})
}

/**
 * @summary Validates and normalizes the 7 functional slot `{hue, chroma}` inputs (scalar or 11-grade arrays).
 * @param {Object<String, {chroma: Number|Number[], hue: Number|Number[]}|Array>} palette Raw slot map.
 * @returns {Map<String, {chroma: Number|Number[], hue: Number|Number[]}>}
 */
export function normalizeSlotInputs(palette) {
    if (!palette || typeof palette !== 'object' || Array.isArray(palette)) {
        throw new Error(`Palette input must be an object mapping all 7 slots (${PALETTE_SLOTS.join(', ')}) to {hue, chroma}.`)
    }

    const keys    = Object.keys(palette),
          unknown = keys.filter(key => !SLOT_SET.has(key)),
          missing = PALETTE_SLOTS.filter(slot => !Object.hasOwn(palette, slot));

    if (unknown.length) {
        throw new Error(`Unknown palette slot(s): ${unknown.join(', ')}. Expected: ${PALETTE_SLOTS.join(', ')}.`)
    }

    if (missing.length) {
        throw new Error(`Missing palette slot(s): ${missing.join(', ')}. Provide all 7 slots (${PALETTE_SLOTS.join(', ')}).`)
    }

    const normalized = new Map();

    for (const slot of PALETTE_SLOTS) {
        const raw = palette[slot];

        let rawHue, rawChroma;

        if (Array.isArray(raw)) {
            if (raw.length !== 2) {
                throw new Error(`Slot '${slot}' tuple must have exactly [hue, chroma].`)
            }
            [rawHue, rawChroma] = raw
        } else if (raw && typeof raw === 'object') {
            rawHue    = raw.hue;
            rawChroma = raw.chroma
        } else {
            throw new Error(`Slot '${slot}' must be {hue, chroma} or [hue, chroma].`)
        }

        const
            hue    = normalizeSlotChannelValues(slot, 'hue', rawHue, {max: 360, min: 0}),
            chroma = normalizeSlotChannelValues(slot, 'chroma', rawChroma, {min: 0});

        normalized.set(slot, {chroma, hue})
    }

    return normalized
}

/**
 * @summary Parses CLI `--slot`, `--palette`, and `--lightness` flags into `{lightness, palette}` for `generateTheme`.
 * @param {Object} options
 * @param {String} [options.lightness] Comma-separated 11-grade lightness string.
 * @param {String} [options.palette] Inline JSON or path to a JSON file.
 * @param {String[]} [options.slot] Repeatable `<slot>=<hue>,<chroma>` entries.
 * @param {String} [cwd=process.cwd()] Working directory used to resolve a JSON file path.
 * @returns {{lightness?: Number[], palette?: Object<String, {chroma: Number|Number[], hue: Number|Number[]}>}|null} `null` when no ramp flags were passed.
 */
export function parseCliPaletteArgs({lightness, palette, slot} = {}, cwd = process.cwd()) {
    const hasSlots     = Array.isArray(slot) && slot.length > 0,
          hasPalette   = palette !== undefined,
          hasLightness = lightness !== undefined;

    if (!hasSlots && !hasPalette && !hasLightness) {
        return null
    }

    if (hasLightness && !hasSlots && !hasPalette) {
        throw new Error('Pass --slot or --palette when specifying --lightness.')
    }

    const mergedSlots = {};
    let   jsonLadder;

    if (hasPalette) {
        const trimmed = palette.trim();

        if (!trimmed) {
            throw new Error('--palette cannot be empty.')
        }

        let parsed;

        if (trimmed.startsWith('{')) {
            try {
                parsed = JSON.parse(trimmed)
            } catch (error) {
                throw new Error(`Invalid --palette JSON: ${error.message}`)
            }
        } else {
            const resolvedPath = path.resolve(cwd, trimmed);

            if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
                throw new Error(`Palette file not found: ${trimmed}`)
            }

            try {
                parsed = JSON.parse(fs.readFileSync(resolvedPath, 'utf8'))
            } catch (error) {
                throw new Error(`Invalid JSON in palette file '${trimmed}': ${error.message}`)
            }
        }

        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('--palette JSON must be an object.')
        }

        const slotSource = parsed.slots && typeof parsed.slots === 'object' && !Array.isArray(parsed.slots)
            ? parsed.slots
            : parsed;

        if (parsed.slots && parsed.lightness !== undefined) {
            jsonLadder = parsed.lightness
        }

        Object.assign(mergedSlots, slotSource)
    }

    if (hasSlots) {
        const seenCliSlots = new Set();

        for (const entry of slot) {
            const match = String(entry).trim().match(/^([a-z]+)=([^,]+),([^,]+)$/i);

            if (!match) {
                throw new Error(`Invalid --slot '${entry}'. Expected <slot>=<hue>,<chroma> (e.g. accent=267,0.19).`)
            }

            const slotName = match[1].toLowerCase();

            if (seenCliSlots.has(slotName)) {
                throw new Error(`Duplicate --slot '${slotName}'.`)
            }

            seenCliSlots.add(slotName);
            mergedSlots[slotName] = {
                chroma: match[3].trim(),
                hue   : match[2].trim()
            }
        }
    }

    const
        normalizedMap   = normalizeSlotInputs(mergedSlots),
        paletteObject   = Object.fromEntries(normalizedMap),
        effectiveLadder = hasLightness ? lightness : jsonLadder;

    return {
        ...(effectiveLadder !== undefined ? {lightness: normalizeLightnessLadder(effectiveLadder)} : {}),
        palette: paletteObject
    }
}

/**
 * @summary Builds the complete 7x11 sRGB-fitted OKLCH ramp entries across `PALETTE_SLOTS` and `PALETTE_GRADES`.
 * @param {Object} options
 * @param {Number[]} options.lightnessLadder Validated 11-grade descending lightness array.
 * @param {Map<String, {chroma: Number|Number[], hue: Number|Number[]}>} options.slots Validated 7-slot `{hue, chroma}` map.
 * @returns {Map<String, Object>} Keyed by `--neo-palette-<slot>-<grade>`.
 */
export function buildOklchPaletteRamps({lightnessLadder, slots}) {
    const ramps = new Map();

    for (const [slot, {chroma: desiredChroma, hue}] of slots) {
        PALETTE_GRADES.forEach((grade, index) => {
            const
                gradeChroma = Array.isArray(desiredChroma) ? desiredChroma[index] : desiredChroma,
                gradeHue    = Array.isArray(hue) ? hue[index] : hue,
                prop        = `--neo-palette-${slot}-${grade}`,
                fitted      = fitOklchChromaToSrgb(lightnessLadder[index], gradeChroma, gradeHue);

            ramps.set(prop, {
                ...fitted,
                grade,
                prop,
                slot
            })
        })
    }

    return ramps
}

/**
 * @summary Verifies every serialized `--neo-palette-<slot>-<grade>` declaration in `globalCss` against
 * unclamped linear-sRGB `[0, 1]` channels within `tolerance`, shared grade lightness, and descending slot lightness.
 * @param {String} globalCss Serialized `Global.css` content.
 * @param {Number} [tolerance=LINEAR_SRGB_GAMUT_TOLERANCE] Stated numeric tolerance on unclamped linear-sRGB channels.
 * @returns {{checked: Number, entries: Map<String, {chroma: Number, hue: Number, lightness: Number, linearRgb: Number[]}>}}
 */
export function verifySerializedPaletteGamut(globalCss, tolerance = LINEAR_SRGB_GAMUT_TOLERANCE) {
    if (!Number.isFinite(tolerance) || tolerance < 0) {
        throw new Error(`Invalid linear-sRGB gamut tolerance: '${tolerance}'.`)
    }

    const
        ast     = postcss.parse(globalCss),
        entries = new Map();

    ast.walkDecls(decl => {
        const match = decl.prop.match(PALETTE_PROP_RE);

        if (!match) {
            return
        }

        const
            slot  = match[1],
            grade = Number(match[2]);

        if (!SLOT_SET.has(slot) || !GRADE_SET.has(grade)) {
            return
        }

        const parsed = parseSerializedOklch(decl.value);

        if (!parsed) {
            throw new Error(`Serialized palette property ${decl.prop} is not an oklch(L C H) value: '${decl.value}'.`)
        }

        const linearRgb = oklchToUnclampedLinearSrgb(parsed.lightness, parsed.chroma, parsed.hue);

        if (!isLinearSrgbInGamut(linearRgb, tolerance)) {
            throw new Error(
                `Serialized ${decl.prop} (${decl.value}) exceeds sRGB in unclamped linear-sRGB ` +
                `[${linearRgb.map(channel => channel.toFixed(6)).join(', ')}] beyond tolerance ${tolerance}.`
            )
        }

        entries.set(decl.prop, {...parsed, grade, linearRgb, slot})
    });

    if (entries.size !== PALETTE_SLOTS.length * PALETTE_GRADES.length) {
        throw new Error(
            `Expected ${PALETTE_SLOTS.length * PALETTE_GRADES.length} serialized palette declarations, found ${entries.size}.`
        )
    }

    for (const grade of PALETTE_GRADES) {
        const gradeEntries = PALETTE_SLOTS.map(slot => entries.get(`--neo-palette-${slot}-${grade}`)),
              reference    = gradeEntries[0].lightness;

        for (const entry of gradeEntries) {
            if (Math.abs(entry.lightness - reference) > LIGHTNESS_TOLERANCE) {
                throw new Error(
                    `Serialized grade ${grade} lightness mismatch: --neo-palette-${entry.slot}-${grade} ` +
                    `(${entry.lightness}) !== ${reference}.`
                )
            }
        }
    }

    for (const slot of PALETTE_SLOTS) {
        for (let index = 1; index < PALETTE_GRADES.length; index++) {
            const
                lighter = entries.get(`--neo-palette-${slot}-${PALETTE_GRADES[index - 1]}`),
                darker  = entries.get(`--neo-palette-${slot}-${PALETTE_GRADES[index]}`);

            if (!(darker.lightness < lighter.lightness)) {
                throw new Error(
                    `Serialized slot '${slot}' does not descend at grade ${PALETTE_GRADES[index]} ` +
                    `(${darker.lightness} >= ${lighter.lightness}).`
                )
            }
        }
    }

    return {checked: entries.size, entries}
}

/**
 * @summary Rewrites the 7x11 `--neo-palette-<slot>-<grade>` declarations (and any adjacent hex preview comments
 * or header lightness table) in a retargeted `Global.css` once, preserving all extra palette properties, roles,
 * selectors, and editability.
 * @param {Object} options
 * @param {String} options.baseTheme Selected base theme name.
 * @param {String} options.globalCss Retargeted `Global.css` source text.
 * @param {Number[]|String} [options.lightness] Optional 11-grade descending lightness ladder.
 * @param {Object<String, {chroma: Number|Number[], hue: Number|Number[]}|Array>} options.palette 7-slot `{hue, chroma}` map.
 * @returns {{css: String, lightnessLadder: Number[], ramps: Map<String, Object>}}
 */
export function applyOklchPaletteToGlobalCss({baseTheme, globalCss, lightness, palette}) {
    const
        slots           = normalizeSlotInputs(palette),
        lightnessLadder = lightness !== undefined
            ? normalizeLightnessLadder(lightness)
            : extractBaseLightnessLadder(globalCss, baseTheme),
        ramps           = buildOklchPaletteRamps({lightnessLadder, slots}),
        ast             = postcss.parse(globalCss),
        seenProps       = new Set();

    ast.walkDecls(decl => {
        if (!ramps.has(decl.prop)) {
            return
        }

        if (seenProps.has(decl.prop)) {
            throw new Error(`Base theme '${baseTheme}' declares ${decl.prop} multiple times in Global.css.`)
        }

        const entry = ramps.get(decl.prop);

        seenProps.add(decl.prop);
        decl.value = entry.css;

        const nextNode = decl.next();

        if (nextNode?.type === 'comment' && HEX_COMMENT_RE.test(nextNode.text.trim()) &&
            nextNode.source?.start?.line === decl.source?.end?.line) {
            nextNode.text = entry.hex
        }
    });

    if (seenProps.size !== ramps.size) {
        throw new Error(
            `Base theme '${baseTheme}' does not declare the full 7x11 --neo-palette-<slot>-<grade> ramp in Global.css ` +
            `(found ${seenProps.size} of ${ramps.size}; select a palette-and-roles base such as theme-neo).`
        )
    }

    const formattedLadder = lightnessLadder.map(val => formatLightness(val).padEnd(5, ' ')).join(' ').trimEnd();

    ast.walkComments(comment => {
        if (/\blightness\s+(?:0\.\d+\s+){10}0\.\d+/.test(comment.text)) {
            comment.text = comment.text.replace(
                /(\blightness\s+)(?:0\.\d+\s+){10}0\.\d+/,
                `$1${formattedLadder}`
            )
        }
    });

    const css = ast.toString();

    verifySerializedPaletteGamut(css, LINEAR_SRGB_GAMUT_TOLERANCE);

    return {css, lightnessLadder, ramps}
}

/**
 * @summary Measures a newly scaffolded theme with `inspectThemePalettes` and isolates diagnostics affecting
 * the generated theme folder or its exact target theme classes so authors see any remaining role-contrast
 * failures immediately without matching longer sibling theme slugs.
 * @param {Object} options
 * @param {String} options.cwd Workspace or Engine root.
 * @param {String[]} options.roots Theme CSS source roots in build override order.
 * @param {String[]} [options.themeClasses] Exact target `.neo-theme-*` class names (without leading dot).
 * @param {String} options.themeName Generated theme folder (`theme-<slug>`).
 * @returns {{allFailures: String[], failures: String[], names: Number, palettes: String[]}}
 */
export function inspectGeneratedThemePalette({cwd, roots, themeClasses, themeName}) {
    const
        slug          = themeName.replace(/^theme-/, ''),
        targetClasses = new Set(themeClasses?.length ? themeClasses : [
            `neo-theme-${slug}`,
            `neo-theme-${slug}-light`,
            `neo-theme-${slug}-dark`
        ]),
        folderNeedle  = `${themeName}/`,
        hasTargetClass = line => {
            for (const cls of targetClasses) {
                if (line.includes(`.${cls} `) || line.includes(`.${cls})`)) {
                    return true
                }
            }
            return false
        },
        result        = inspectThemePalettes({
            baseColoursAllowed: {},
            cssRoots          : roots,
            root              : cwd
        }),
        failures      = result.failures.filter(line => line.includes(folderNeedle) || hasTargetClass(line)),
        palettes      = result.palettes.filter(entry => {
            for (const cls of targetClasses) {
                if (entry === cls || entry.startsWith(`${cls} `)) {
                    return true
                }
            }
            return false
        });

    return {
        allFailures: result.failures,
        failures,
        names      : result.names,
        palettes
    }
}
