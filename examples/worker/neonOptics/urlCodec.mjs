import {BENCH_HEIGHT, BENCH_WIDTH} from './physics.mjs';

/**
 * @module Neo.examples.worker.neonOptics.urlCodec
 * @summary Portable `#bench=...` Base64URL encoder and validated decoder so any optical circuit can be
 * shared and reopened verbatim across browsers and sessions.
 */

const
    ALLOWED_KINDS = new Set(['emitter', 'prism', 'lens', 'mirror', 'well', 'splitter']),
    HASH_PREFIX   = 'bench=';

/**
 * @summary Clamps a finite numeric value into `[min, max]`, falling back to `fallback`.
 * @param {*} value
 * @param {Number} min
 * @param {Number} max
 * @param {Number} fallback
 * @returns {Number}
 */
function clampNumber(value, min, max, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback
}

/**
 * @summary Encodes a UTF-8 string into URL-safe unpadded Base64.
 * @param {String} text
 * @returns {String}
 */
function toBase64Url(text) {
    const
        bytes = new TextEncoder().encode(text),
        chars = Array.from(bytes, b => String.fromCharCode(b)).join('');

    return btoa(chars).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

/**
 * @summary Decodes a URL-safe Base64 string back to UTF-8.
 * @param {String} encoded
 * @returns {String}
 */
function fromBase64Url(encoded) {
    const
        padded = encoded.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(encoded.length / 4) * 4, '='),
        binary = atob(padded),
        bytes  = Uint8Array.from(binary, ch => ch.charCodeAt(0));

    return new TextDecoder().decode(bytes)
}

/**
 * @summary Serializes a preset id and element array into a compact `#bench=<base64url>` hash fragment.
 * @param {{presetId: String, elements: Object[]}} state
 * @returns {String}
 */
export function encodeBenchHash({presetId = 'custom', elements = []}) {
    const compact = {
        p: String(presetId).slice(0, 40),
        e: elements.slice(0, 24).map(el => ({
            i : String(el.id || 'el').slice(0, 32),
            k : el.kind,
            l : String(el.label || el.kind).slice(0, 48),
            x : Math.round((el.x || 0) * 10) / 10,
            y : Math.round((el.y || 0) * 10) / 10,
            a : Math.round((el.angle || 0) * 10) / 10,
            s : Math.round((el.size || 120) * 10) / 10,
            n : Math.round((el.n0 ?? 1.52) * 1000) / 1000,
            d : Math.round((el.dispersion ?? 0) * 10000) / 10000,
            c : Math.round((el.curvature ?? 0) * 100000) / 100000,
            st: Math.round((el.strength ?? 1) * 1000) / 1000,
            r : Math.round(el.rays || 0),
            sp: Math.round((el.spread || 0) * 10) / 10,
            ap: Math.round((el.apexAngle || 60) * 10) / 10,
            m : el.mode === 'laser' ? 'laser' : 'white',
            w : Math.round(el.wavelength || 550),
            on: el.active !== false ? 1 : 0
        }))
    };

    return `#${HASH_PREFIX}${toBase64Url(JSON.stringify(compact))}`
}

/**
 * @summary Decodes and validates a `#bench=...` hash string, returning `null` when absent or malformed.
 * @param {String} hash
 * @returns {{presetId: String, elements: Object[]}|null}
 */
export function decodeBenchHash(hash = '') {
    const raw = String(hash || '').replace(/^#/, '');

    if (!raw.startsWith(HASH_PREFIX)) {
        return null
    }

    try {
        const parsed = JSON.parse(fromBase64Url(raw.slice(HASH_PREFIX.length)));

        if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.e) || parsed.e.length === 0) {
            return null
        }

        const elements = [];

        for (let idx = 0; idx < Math.min(24, parsed.e.length); idx++) {
            const item = parsed.e[idx];
            if (!item || !ALLOWED_KINDS.has(item.k)) {
                continue
            }

            elements.push({
                id        : typeof item.i === 'string' && item.i.trim() ? item.i.slice(0, 32) : `${item.k}-${idx + 1}`,
                kind      : item.k,
                label     : typeof item.l === 'string' && item.l.trim() ? item.l.slice(0, 48) : item.k,
                x         : clampNumber(item.x,  10, BENCH_WIDTH - 10, 500),
                y         : clampNumber(item.y,  10, BENCH_HEIGHT - 10, 310),
                angle     : clampNumber(item.a, -360, 360, 0),
                size      : clampNumber(item.s,  16, 520, 140),
                n0        : clampNumber(item.n,  1.0, 3.0, 1.52),
                dispersion: clampNumber(item.d,  0, 0.12, 0.014),
                curvature : clampNumber(item.c, -0.015, 0.015, 0),
                strength  : clampNumber(item.st, 0.05, 2.5, 1),
                rays      : Math.round(clampNumber(item.r, 0, 25, item.k === 'emitter' ? 9 : 0)),
                spread    : clampNumber(item.sp, 0, 90, 0),
                apexAngle : clampNumber(item.ap, 25, 110, 60),
                mode      : item.m === 'laser' ? 'laser' : 'white',
                wavelength: Math.round(clampNumber(item.w, 410, 670, 550)),
                active    : item.on !== 0
            })
        }

        if (elements.length === 0) {
            return null
        }

        return {
            presetId: typeof parsed.p === 'string' ? parsed.p.slice(0, 40) : 'custom',
            elements
        }
    } catch {
        return null
    }
}
