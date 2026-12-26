/**
 * @module Neo.examples.worker.resonanceTable.urlCodec
 * @summary Pure URL-hash encoder/decoder for sharing and restoring Resonance Table scenes.
 *
 * Encodes the active preset id, simulation options (`damping`, `vizMode`), selected element id, and
 * full element array (emitters, baffles, mirrors, domes, lenses, hydrophone probes) into a compact
 * unpadded Base64URL `#scene=...` hash fragment, and validates/clamps every field on decode.
 */

const
    ALLOWED_KINDS = new Set(['baffle', 'dome', 'emitter', 'lens', 'mirror', 'probe']),
    ALLOWED_VIZ   = new Set(['energy', 'phase', 'wave']),
    HASH_PREFIX   = '#scene=',
    MAX_ELEMENTS  = 20,
    TANK_HEIGHT   = 620,
    TANK_WIDTH    = 1000;

/**
 * @summary Clamps a finite numeric value into `[min, max]`, falling back to `fallback`.
 * @param {*}      value
 * @param {Number} min
 * @param {Number} max
 * @param {Number} fallback
 * @returns {Number}
 */
function clampNumber(value, min, max, fallback) {
    let num = Number(value);

    if (!Number.isFinite(num)) {
        return fallback
    }

    return Math.max(min, Math.min(max, num))
}

/**
 * @summary Encodes a UTF-8 string into unpadded Base64URL.
 * @param {String} text
 * @returns {String}
 */
function toBase64Url(text) {
    let bytes  = new TextEncoder().encode(text),
        binary = '';

    for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i])
    }

    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/u, '')
}

/**
 * @summary Decodes an unpadded Base64URL string back to UTF-8 text.
 * @param {String} encoded
 * @returns {String}
 */
function fromBase64Url(encoded) {
    let padded = encoded.replace(/-/g, '+').replace(/_/g, '/'),
        mod    = padded.length % 4;

    if (mod === 2) padded += '==';
    else if (mod === 3) padded += '=';
    else if (mod === 1) throw new Error('Invalid base64url length');

    let binary = atob(padded),
        bytes  = new Uint8Array(binary.length);

    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i)
    }

    return new TextDecoder().decode(bytes)
}

/**
 * @summary Sanitizes one decoded element descriptor against kind allowlist and tank bounds.
 * @param {Object} raw
 * @param {Number} index
 * @returns {Object|null}
 */
function sanitizeElement(raw, index) {
    if (!raw || typeof raw !== 'object' || !ALLOWED_KINDS.has(raw.kind)) {
        return null
    }

    let kind = raw.kind,
        id   = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 40) : `${kind}-${index + 1}`,
        el   = {
            angle: Math.round(clampNumber(raw.angle, -360, 360, 0)),
            id,
            kind,
            label: typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim().slice(0, 40) : id,
            x    : Math.round(clampNumber(raw.x, 40, TANK_WIDTH - 40, TANK_WIDTH * 0.5)),
            y    : Math.round(clampNumber(raw.y, 40, TANK_HEIGHT - 40, TANK_HEIGHT * 0.5))
        };

    if (kind === 'emitter') {
        el.amplitude = Number(clampNumber(raw.amplitude, 0.2, 2.0, 1.15).toFixed(3));
        el.frequency = Number(clampNumber(raw.frequency, 0.12, 0.70, 0.36).toFixed(3));
        el.phase     = Number(clampNumber(raw.phase, -6.3, 6.3, 0).toFixed(3));
        el.radius    = Math.round(clampNumber(raw.radius, 8, 36, 18))
    } else if (kind === 'baffle') {
        el.length    = Math.round(clampNumber(raw.length, 160, 580, 500));
        el.slitCount = Math.round(clampNumber(raw.slitCount, 1, 5, 2));
        el.slitGap   = Math.round(clampNumber(raw.slitGap, 56, 220, 120));
        el.slitWidth = Math.round(clampNumber(raw.slitWidth, 16, 110, 44));
        el.thickness = Math.round(clampNumber(raw.thickness, 8, 32, 16))
    } else if (kind === 'mirror') {
        el.aperture  = Math.round(clampNumber(raw.aperture, 140, 520, 360));
        el.depth     = Math.round(clampNumber(raw.depth, 24, 180, 96));
        el.thickness = Math.round(clampNumber(raw.thickness, 8, 30, 14))
    } else if (kind === 'dome') {
        el.rx        = Math.round(clampNumber(raw.rx, 140, 440, 335));
        el.ry        = Math.round(clampNumber(raw.ry, 110, 290, 245));
        el.thickness = Math.round(clampNumber(raw.thickness, 8, 28, 14))
    } else if (kind === 'lens') {
        el.height          = Math.round(clampNumber(raw.height, 140, 500, 340));
        el.refractiveIndex = Number(clampNumber(raw.refractiveIndex, 1.2, 2.3, 1.75).toFixed(2));
        el.width           = Math.round(clampNumber(raw.width, 48, 220, 118))
    } else if (kind === 'probe') {
        el.channel = raw.channel === 'B' ? 'B' : 'A';
        el.radius  = Math.round(clampNumber(raw.radius, 10, 26, 14))
    }

    return el
}

/**
 * @summary Encodes a Resonance Table scene snapshot into a `#scene=<base64url>` hash fragment.
 * @param {Object}   data
 * @param {Number}   [data.damping=0.0022]
 * @param {Object[]} data.elements
 * @param {String}   [data.presetId='double-slit']
 * @param {String|null} [data.selectedId=null]
 * @param {String}   [data.vizMode='wave']
 * @returns {String}
 */
export function encodeSceneHash({damping=0.0022, elements=[], presetId='double-slit', selectedId=null, vizMode='wave'}={}) {
    let cleaned = [];

    for (let i = 0; i < Math.min(elements.length, MAX_ELEMENTS); i++) {
        let item = sanitizeElement(elements[i], i);
        if (item) {
            cleaned.push(item)
        }
    }

    let payload = {
        d: Number(clampNumber(damping, 0.0005, 0.02, 0.0022).toFixed(4)),
        e: cleaned,
        p: typeof presetId === 'string' && presetId.trim() ? presetId.trim().slice(0, 40) : 'double-slit',
        s: typeof selectedId === 'string' && selectedId.trim() ? selectedId.trim().slice(0, 40) : null,
        v: ALLOWED_VIZ.has(vizMode) ? vizMode : 'wave'
    };

    return `${HASH_PREFIX}${toBase64Url(JSON.stringify(payload))}`
}

/**
 * @summary Decodes and validates a `#scene=<base64url>` hash string back into a scene snapshot.
 * @param {String} hash
 * @returns {{damping: Number, elements: Object[], presetId: String, selectedId: String|null, vizMode: String}|null}
 */
export function decodeSceneHash(hash) {
    if (typeof hash !== 'string' || !hash.startsWith(HASH_PREFIX)) {
        return null
    }

    let raw = hash.slice(HASH_PREFIX.length).trim();

    if (!raw || raw.length > 16384) {
        return null
    }

    let parsed;

    try {
        parsed = JSON.parse(fromBase64Url(raw))
    } catch {
        return null
    }

    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.e) || parsed.e.length === 0) {
        return null
    }

    let elements = [];

    for (let i = 0; i < Math.min(parsed.e.length, MAX_ELEMENTS); i++) {
        let item = sanitizeElement(parsed.e[i], i);
        if (item) {
            elements.push(item)
        }
    }

    if (elements.length === 0) {
        return null
    }

    let selectedId = typeof parsed.s === 'string' && elements.some(el => el.id === parsed.s)
        ? parsed.s
        : elements[0].id;

    return {
        damping : Number(clampNumber(parsed.d, 0.0005, 0.02, 0.0022).toFixed(4)),
        elements,
        presetId: typeof parsed.p === 'string' && parsed.p.trim() ? parsed.p.trim().slice(0, 40) : 'double-slit',
        selectedId,
        vizMode : ALLOWED_VIZ.has(parsed.v) ? parsed.v : 'wave'
    }
}
