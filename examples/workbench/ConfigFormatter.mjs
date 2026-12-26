import Base from '../../src/core/Base.mjs';

const
    JSON_NUMBER_RE      = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/,
    PROTO_CHAIN_KEYS    = new Set(['__proto__', 'constructor', 'prototype']),
    VALID_IDENTIFIER_RE = /^[a-zA-Z_$][\w$]*$/,
    WRITABLE_TYPES      = new Set(['Array', 'Date', 'Object', 'RegExp']);

/**
 * @summary Formats workbench configs as source and converts changed configs to and from URL hash parameters.
 *
 * Source formatting keeps authored configs readable, and hash parameters let shared examples restore changed values.
 * @class Neo.examples.workbench.ConfigFormatter
 * @extends Neo.core.Base
 */
class ConfigFormatter extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.workbench.ConfigFormatter'
         * @protected
         */
        className: 'Neo.examples.workbench.ConfigFormatter'
    }

    /**
     * @summary Copies the plain objects and arrays of an authored config and keeps classes, functions and instances by
     * reference, so `Neo.create()` can consume the original while the copy stays as the author wrote it.
     * @param {*} value
     * @returns {*}
     */
    static cloneConfig(value) {
        let type = Neo.typeOf(value);

        if (type === 'Array') {
            return value.map(item => this.cloneConfig(item))
        }

        if (type === 'Object') {
            return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, this.cloneConfig(item)]))
        }

        return value
    }

    /**
     * @summary Returns a human-readable omission reason if a value is or contains a function or live Neo instance.
     * @param {*} value
     * @param {Set<*>} [seen]
     * @returns {String|null}
     */
    static describeNonLiteralReason(value, seen=new Set()) {
        let type = Neo.typeOf(value);

        if (type === 'Function') {
            return 'a function, not shown'
        }

        if (type === 'NeoInstance') {
            return `a ${value.className || 'Neo'} instance, not shown`
        }

        if (type === 'Array' || type === 'Object') {
            if (seen.has(value)) {
                return 'a cyclic value, not shown'
            }

            seen.add(value);
            let children = type === 'Array' ? value : Object.values(value);

            for (const item of children) {
                if (this.describeNonLiteralReason(item, seen)) {
                    return 'contains non-literal values, not shown'
                }
            }
        }

        return null
    }

    /**
     * @summary Returns why one value cannot be written as source where it sits: a function, an instance of any class but
     * `Date` and `RegExp`, or a container that is one of its own ancestors. Null for anything else, plain objects and
     * arrays included: they format entry by entry, so a function inside one costs a comment line, not the whole value.
     * @param {*} value
     * @param {Set<Object>} ancestors The objects and arrays currently being formatted around `value`
     * @protected
     * @returns {String|null}
     */
    static describeUnwritableReason(value, ancestors) {
        let type = Neo.typeOf(value);

        if (type === 'Function') {
            return 'a function, not shown'
        }

        if (value !== null && typeof value === 'object' && !WRITABLE_TYPES.has(type)) {
            return `a ${value.className || type} instance, not shown`
        }

        if ((type === 'Array' || type === 'Object') && ancestors.has(value)) {
            return 'a cyclic value, not shown'
        }

        return null
    }

    /**
     * @summary Encodes one JSON-safe config value as a compact unambiguous hash token.
     * @param {*} value
     * @protected
     * @returns {String}
     */
    static encodeConfigToken(value) {
        if (value === null || typeof value === 'boolean' || typeof value === 'number') {
            return String(value)
        }

        if (typeof value === 'string') {
            let collidesWithLiteral =
                value === 'true' ||
                value === 'false' ||
                value === 'null' ||
                JSON_NUMBER_RE.test(value) ||
                value.startsWith('"') ||
                value.startsWith('[') ||
                value.startsWith('{');

            return collidesWithLiteral ? JSON.stringify(value) : value
        }

        return JSON.stringify(value)
    }

    /**
     * @summary Formats an object key as a bare identifier when valid JS syntax, otherwise single-quoted.
     * @param {String} key
     * @returns {String}
     */
    static formatConfigKey(key) {
        return VALID_IDENTIFIER_RE.test(key) ? key : this.formatConfigString(key)
    }

    /**
     * @summary Escapes a string literal as valid single-quoted Neo config source.
     * @param {String} value
     * @returns {String}
     */
    static formatConfigString(value) {
        let escaped = value
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'")
            .replace(/\n/g, '\\n')
            .replace(/\r/g, '\\r')
            .replace(/\t/g, '\\t');

        return `'${escaped}'`
    }

    /**
     * @summary Formats a Neo config value into valid indented JavaScript source. A function or live instance inside an
     * object or array becomes a comment line where it sits.
     * @param {*} value
     * @param {Object} [options={}]
     * @param {Number} [options.indent=4]
     * @param {Set<Object>} [options.ancestors=new Set()] The objects and arrays being formatted around `value`
     * @returns {String}
     */
    static formatConfigValue(value, {indent=4, ancestors=new Set()}={}) {
        let
            me   = this,
            type = Neo.typeOf(value),
            pad  = ' '.repeat(indent);

        if (value === null)      return 'null';
        if (value === undefined) return 'undefined';

        if (type === 'String')   return me.formatConfigString(value);
        if (type === 'Number' || type === 'Boolean') return String(value);
        if (type === 'Date')     return `new Date(${me.formatConfigString(value.toISOString())})`;
        if (type === 'RegExp')   return String(value);
        if (type === 'NeoClass') return value.prototype?.className || 'null';

        if (type === 'Array' || type === 'Object') {
            let entries = type === 'Array' ? value.map(item => [null, item]) : Object.entries(value);

            if (entries.length === 0) return type === 'Array' ? '[]' : '{}';

            let
                childPad = ' '.repeat(indent + 4),
                comments = [],
                written  = [];

            ancestors.add(value);

            entries.forEach(([key, item]) => {
                let reason = me.describeUnwritableReason(item, ancestors);

                if (reason) {
                    comments.push(`${childPad}// ${key === null ? '' : `${key}: `}${reason}`)
                } else {
                    written.push([key === null ? null : me.formatConfigKey(key), me.formatConfigValue(item, {indent: indent + 4, ancestors})])
                }
            });

            ancestors.delete(value);

            let
                keyPad        = Math.max(0, ...written.map(([key]) => key?.length || 0)),
                lines         = written.map(([key, source]) => `${childPad}${key === null ? '' : `${key.padEnd(keyPad, ' ')}: `}${source}`),
                body          = [lines.join(',\n'), ...comments].filter(Boolean).join('\n'),
                [open, close] = type === 'Array' ? ['[', ']'] : ['{', '}'];

            return `${open}\n${body}\n${pad}${close}`
        }

        return String(value)
    }

    /**
     * @summary Builds evaluable Neo config source from a class name and configs. A function or live instance becomes a
     * comment line where it sits, at the top level or nested.
     * @param {String|null} className
     * @param {Object} [configs={}]
     * @returns {String}
     */
    static formatExampleCode(className, configs={}) {
        let me = this;

        if (!className && Object.keys(configs).length === 0) {
            return '{\n}'
        }

        let
            ancestors = new Set([configs]),
            entries   = [['module', className || 'Neo.component.Base']],
            comments  = [];

        Object.entries(configs).forEach(([key, value]) => {
            let reason = me.describeUnwritableReason(value, ancestors);

            if (reason) {
                comments.push(`    // ${key}: ${reason}`)
            } else {
                entries.push([me.formatConfigKey(key), me.formatConfigValue(value, {ancestors})])
            }
        });

        let
            keyPad = Math.max(...entries.map(([key]) => key.length)),
            lines  = entries.map(([key, formattedValue]) => `    ${key.padEnd(keyPad, ' ')}: ${formattedValue}`),
            body   = [lines.join(',\n'), ...comments].filter(Boolean).join('\n');

        return `{\n${body}\n}`
    }

    /**
     * @summary Checks whether a value is a JSON-safe config literal free of prototype-chain keys.
     * @param {*} value
     * @protected
     * @returns {Boolean}
     */
    static isJsonSafeLiteral(value) {
        if (value === null || typeof value === 'boolean' || typeof value === 'string') {
            return true
        }

        if (typeof value === 'number') {
            return Number.isFinite(value)
        }

        let type = Neo.typeOf(value);

        if (type === 'Array') {
            return value.every(item => this.isJsonSafeLiteral(item))
        }

        if (type === 'Object') {
            for (const key of Object.keys(value)) {
                if (PROTO_CHAIN_KEYS.has(key) || !this.isJsonSafeLiteral(value[key])) {
                    return false
                }
            }
            return true
        }

        return false
    }

    /**
     * @summary Parses URL hash parameters back into typed config literals, skipping unsafe or malformed entries.
     * @param {String} [hashString='']
     * @param {Set<String>|null} [excludedKeys=null]
     * @returns {Object}
     */
    static parseConfigParams(hashString='', excludedKeys=null) {
        let parsed = {};

        if (typeof hashString !== 'string') {
            return parsed
        }

        let clean = hashString.replace(/^#/, '');

        if (!clean) {
            return parsed
        }

        for (const segment of clean.split('&')) {
            let eqIndex = segment.indexOf('=');

            if (eqIndex <= 0) {
                continue
            }

            let key, rawValue;

            try {
                key      = decodeURIComponent(segment.slice(0, eqIndex));
                rawValue = decodeURIComponent(segment.slice(eqIndex + 1))
            } catch {
                continue
            }

            if (!key || PROTO_CHAIN_KEYS.has(key) || excludedKeys?.has?.(key)) {
                continue
            }

            let value;

            if (rawValue === 'true') {
                value = true
            } else if (rawValue === 'false') {
                value = false
            } else if (rawValue === 'null') {
                value = null
            } else if (JSON_NUMBER_RE.test(rawValue)) {
                value = Number(rawValue);
                if (!Number.isFinite(value)) continue
            } else if (rawValue.startsWith('"') || rawValue.startsWith('[') || rawValue.startsWith('{')) {
                try {
                    value = JSON.parse(rawValue)
                } catch {
                    continue
                }
                if (!this.isJsonSafeLiteral(value)) continue
            } else {
                value = rawValue
            }

            parsed[key] = value
        }

        return parsed
    }

    /**
     * @summary Serializes changed literal configs into deterministic `key=value` URL hash parameters.
     * @param {Object} [changedConfigs={}]
     * @param {Set<String>|null} [excludedKeys=null]
     * @returns {String}
     */
    static serializeConfigParams(changedConfigs={}, excludedKeys=null) {
        let me = this;

        if (!changedConfigs || typeof changedConfigs !== 'object') {
            return ''
        }

        let params = [];

        Object.keys(changedConfigs).sort().forEach(key => {
            if (!key || PROTO_CHAIN_KEYS.has(key) || excludedKeys?.has?.(key)) {
                return
            }

            let value = changedConfigs[key];

            if (value === undefined || me.describeNonLiteralReason(value) || !me.isJsonSafeLiteral(value)) {
                return
            }

            params.push(`${encodeURIComponent(key)}=${encodeURIComponent(me.encodeConfigToken(value))}`)
        });

        return params.join('&')
    }
}

export default Neo.setupClass(ConfigFormatter);
