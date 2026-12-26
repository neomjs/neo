import {DEFAULT_SETTINGS} from './settings.mjs';
import {PRESETS}          from './presets.mjs';

const
    HASH_PREFIX = '#aether=',
    VALID_KEYS  = new Set(['a', 'c', 'm', 'o', 'p', 'v', 'w']),
    VALID_MODES = new Set(['pressure', 'smoke', 'velocity', 'vorticity']),
    VALID_OBS   = new Set(['airfoil', 'cylinder', 'venturi']),
    VALID_PROFS = new Set(['0012', '2412']);

/**
 * @summary Decodes a validated `#aether=...` URL hash into a tunnel settings patch.
 *
 * Accepts either a preset shorthand (`#aether=deep-stall`) or explicit key/value pairs
 * (`#aether=o=airfoil&p=2412&a=12&w=1.45&v=0.3&c=22&m=smoke`). Rejects malformed or
 * out-of-range hashes cleanly by returning `null`.
 * @param {String} [hash=''] Window location hash
 * @returns {Object|null}
 */
export function decodeTunnelHash(hash='') {
    if (typeof hash !== 'string' || hash.length > 512) {
        return null
    }

    let normalized = hash.startsWith('#') ? hash : (hash.startsWith('aether=') ? `#${hash}` : '');

    if (!normalized.startsWith(HASH_PREFIX)) {
        return null
    }

    let payload = normalized.slice(HASH_PREFIX.length).trim();

    if (!payload) {
        return null
    }

    if (Object.hasOwn(PRESETS, payload)) {
        let {label, ...settings} = PRESETS[payload];

        return {...DEFAULT_SETTINGS, ...settings}
    }

    let params  = new URLSearchParams(payload),
        entries = Array.from(params.entries());

    if (!entries.length || entries.some(([key]) => !VALID_KEYS.has(key))) {
        return null
    }

    let obstacle  = params.get('o') ?? DEFAULT_SETTINGS.obstacle,
        profile   = params.get('p') ?? DEFAULT_SETTINGS.profile,
        mode      = params.get('m') ?? DEFAULT_SETTINGS.mode,
        angle     = params.has('a') ? Number(params.get('a')) : DEFAULT_SETTINGS.angle,
        wind      = params.has('w') ? Number(params.get('w')) : DEFAULT_SETTINGS.wind,
        viscosity = params.has('v') ? Number(params.get('v')) : DEFAULT_SETTINGS.viscosity,
        vorticity = params.has('c') ? Number(params.get('c')) : DEFAULT_SETTINGS.vorticity;

    if (
        !VALID_OBS.has(obstacle) ||
        !VALID_PROFS.has(profile) ||
        !VALID_MODES.has(mode) ||
        !Number.isFinite(angle)     || angle     < -15 || angle     > 28 ||
        !Number.isFinite(wind)      || wind      < 0.2 || wind      > 2.5 ||
        !Number.isFinite(viscosity) || viscosity < 0   || viscosity > 1 ||
        !Number.isFinite(vorticity) || vorticity < 0   || vorticity > 40
    ) {
        return null
    }

    return {
        ...DEFAULT_SETTINGS,
        angle    : Math.round(angle),
        mode,
        obstacle,
        profile,
        viscosity: Math.round(viscosity * 100) / 100,
        vorticity: Math.round(vorticity),
        wind     : Math.round(wind * 100) / 100
    }
}

/**
 * @summary Serializes active tunnel settings into a compact, deterministic `#aether=...` URL hash.
 * @param {Object} settings Active tunnel settings
 * @returns {String}
 */
export function encodeTunnelHash(settings) {
    let source = {...DEFAULT_SETTINGS, ...settings},
        params = new URLSearchParams();

    params.set('o', VALID_OBS.has(source.obstacle) ? source.obstacle : DEFAULT_SETTINGS.obstacle);
    params.set('p', VALID_PROFS.has(source.profile) ? source.profile : DEFAULT_SETTINGS.profile);
    params.set('a', String(Math.round(Math.max(-15, Math.min(28, Number(source.angle) || 0)))));
    params.set('w', String(Math.round(Math.max(0.2, Math.min(2.5, Number(source.wind) || DEFAULT_SETTINGS.wind)) * 100) / 100));
    params.set('v', String(Math.round(Math.max(0, Math.min(1, Number(source.viscosity) ?? DEFAULT_SETTINGS.viscosity)) * 100) / 100));
    params.set('c', String(Math.round(Math.max(0, Math.min(40, Number(source.vorticity) || 0)))));
    params.set('m', VALID_MODES.has(source.mode) ? source.mode : DEFAULT_SETTINGS.mode);

    return HASH_PREFIX + params.toString()
}
