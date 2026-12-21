import Base          from '../../../src/core/Base.mjs';
import OpticsPhysics from './OpticsPhysics.mjs';

/**
 * @summary Portable `#bench=...` Base64URL encoder and validated decoder so any optical circuit can be
 * shared and reopened verbatim across browsers and sessions.
 *
 * @class Neo.examples.worker.neonOptics.BenchCodec
 * @extends Neo.core.Base
 */
class BenchCodec extends Base {
    /**
     * Allowed optical element kinds accepted during URL decoding.
     * @member {Set<String>} allowedKinds
     * @protected
     * @static
     */
    static allowedKinds = new Set(['emitter', 'prism', 'lens', 'mirror', 'well', 'splitter'])
    /**
     * Hash prefix identifying encoded Neon Optics bench circuits.
     * @member {String} prefix='bench='
     * @static
     */
    static prefix = 'bench='

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.BenchCodec'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.BenchCodec'
    }

    /**
     * @summary Clamps a finite numeric value into `[min, max]`, falling back to `fallback`.
     * @param {Object} data          Clamp inputs
     * @param {Number} data.fallback Default returned when value is non-finite
     * @param {Number} data.max      Upper bound
     * @param {Number} data.min      Lower bound
     * @param {*}      data.value    Raw input value
     * @returns {Number}
     * @protected
     */
    static clampNumber({fallback, max, min, value}) {
        let n = Number(value);
        return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback
    }

    /**
     * @summary Decodes and validates a `#bench=...` hash string, returning `null` when absent or malformed.
     * @param {String} [hash=''] Location hash fragment
     * @returns {{presetId: String, elements: Object[]}|null}
     */
    static decode(hash='') {
        let me  = this,
            raw = String(hash || '').replace(/^#/, '');

        if (!raw.startsWith(me.prefix)) {
            return null
        }

        try {
            let parsed = JSON.parse(me.fromBase64Url(raw.slice(me.prefix.length)));

            if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.e) || parsed.e.length === 0) {
                return null
            }

            let elements = [];

            for (let idx = 0; idx < Math.min(24, parsed.e.length); idx++) {
                let item = parsed.e[idx];

                if (!item || !me.allowedKinds.has(item.k)) {
                    continue
                }

                elements.push({
                    id        : typeof item.i === 'string' && item.i.trim() ? item.i.slice(0, 32) : `${item.k}-${idx + 1}`,
                    kind      : item.k,
                    label     : typeof item.l === 'string' && item.l.trim() ? item.l.slice(0, 48) : item.k,
                    x         : me.clampNumber({value: item.x,  min: 10,     max: OpticsPhysics.BENCH_WIDTH  - 10, fallback: 500}),
                    y         : me.clampNumber({value: item.y,  min: 10,     max: OpticsPhysics.BENCH_HEIGHT - 10, fallback: 310}),
                    angle     : me.clampNumber({value: item.a,  min: -360,   max: 360,   fallback: 0}),
                    size      : me.clampNumber({value: item.s,  min: 16,     max: 520,   fallback: 140}),
                    n0        : me.clampNumber({value: item.n,  min: 1.0,    max: 3.0,   fallback: 1.52}),
                    dispersion: me.clampNumber({value: item.d,  min: 0,      max: 0.12,  fallback: 0.014}),
                    curvature : me.clampNumber({value: item.c,  min: -0.015, max: 0.015, fallback: 0}),
                    strength  : me.clampNumber({value: item.st, min: 0.05,   max: 2.5,   fallback: 1}),
                    rays      : Math.round(me.clampNumber({value: item.r, min: 0, max: 25, fallback: item.k === 'emitter' ? 9 : 0})),
                    spread    : me.clampNumber({value: item.sp, min: 0,      max: 90,    fallback: 0}),
                    apexAngle : me.clampNumber({value: item.ap, min: 25,     max: 110,   fallback: 60}),
                    mode      : item.m === 'laser' ? 'laser' : 'white',
                    wavelength: Math.round(me.clampNumber({value: item.w, min: 410, max: 670, fallback: 550})),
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

    /**
     * @summary Serializes a preset id and element array into a compact `#bench=<base64url>` hash fragment.
     * @param {Object}   [data={}]            Circuit snapshot
     * @param {Object[]} [data.elements=[]]   Optical elements on the bench
     * @param {String}   [data.presetId='custom'] Active preset identifier
     * @returns {String}
     */
    static encode({elements=[], presetId='custom'}={}) {
        let compact = {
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

        return `#${this.prefix}${this.toBase64Url(JSON.stringify(compact))}`
    }

    /**
     * @summary Decodes a URL-safe Base64 string back to UTF-8.
     * @param {String} encoded Base64URL payload
     * @returns {String}
     * @protected
     */
    static fromBase64Url(encoded) {
        let padded = encoded.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(encoded.length / 4) * 4, '='),
            binary = atob(padded),
            bytes  = Uint8Array.from(binary, ch => ch.charCodeAt(0));

        return new TextDecoder().decode(bytes)
    }

    /**
     * @summary Encodes a UTF-8 string into URL-safe unpadded Base64.
     * @param {String} text Plain UTF-8 string
     * @returns {String}
     * @protected
     */
    static toBase64Url(text) {
        let bytes = new TextEncoder().encode(text),
            chars = Array.from(bytes, b => String.fromCharCode(b)).join('');

        return btoa(chars).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
    }
}

export default Neo.setupClass(BenchCodec);
