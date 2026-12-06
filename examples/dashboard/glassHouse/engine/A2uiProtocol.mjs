import Base from '../../../../src/core/Base.mjs';

const
    CATALOG_BASIC = 'https://a2ui.org/specification/v1_0/basic_catalog.json',
    CATALOG_NEO   = 'neo',
    ENVELOPE_KEYS = Object.freeze([
        'beginRendering',
        'createSurface',
        'dataModelUpdate',
        'deleteSurface',
        'surfaceUpdate',
        'updateComponents',
        'updateDataModel'
    ]);

/**
 * @summary Pure A2UI 1.0 (plus v0.8 compatibility) JSONL parser, RFC 6901 JSON Pointer evaluator,
 * and `@path` / `@call` / `@catalogId` binding resolver for The Glass House.
 *
 * Accepts A2UI 1.0 envelopes (`createSurface`, `updateComponents`, `updateDataModel`, `deleteSurface`)
 * and v0.8 compatibility envelopes (`beginRendering`, `surfaceUpdate`, `dataModelUpdate`) without
 * throwing on malformed lines, returning normalized envelopes alongside structured line diagnostics.
 *
 * @class Neo.examples.dashboard.glassHouse.engine.A2uiProtocol
 * @extends Neo.core.Base
 */
class A2uiProtocol extends Base {
    /**
     * Canonical A2UI 1.0 basic catalog URI.
     * @member {String} CATALOG_BASIC
     * @static
     */
    static CATALOG_BASIC = CATALOG_BASIC
    /**
     * Catalog identifier for Neo Enterprise widgets projected alongside A2UI Basic components.
     * @member {String} CATALOG_NEO='neo'
     * @static
     */
    static CATALOG_NEO = CATALOG_NEO

    static config = {
        /**
         * @member {String} className='Neo.examples.dashboard.glassHouse.engine.A2uiProtocol'
         * @protected
         */
        className: 'Neo.examples.dashboard.glassHouse.engine.A2uiProtocol'
    }

    /**
     * @summary Collects all unique RFC 6901 JSON Pointer paths referenced anywhere inside a value tree.
     * @param {*} value
     * @param {Set<String>} [target=new Set()]
     * @returns {String[]}
     */
    collectBindingPaths(value, target=new Set()) {
        if (!value || typeof value !== 'object') {
            return [...target]
        }

        if (Array.isArray(value)) {
            value.forEach(item => this.collectBindingPaths(item, target));
            return [...target]
        }

        const pathRef = this.readPathReference(value);

        if (pathRef !== null) {
            target.add(pathRef);
            return [...target]
        }

        Object.values(value).forEach(entry => this.collectBindingPaths(entry, target));
        return [...target]
    }

    /**
     * @summary Converts a v0.8 `dataModelUpdate.contents` array into a plain JS object.
     * @param {Object[]} contents
     * @returns {Object}
     * @protected
     */
    convertV08Contents(contents) {
        const result = {};

        if (!Array.isArray(contents)) {
            return result
        }

        contents.forEach(entry => {
            if (!entry || typeof entry.key !== 'string') {
                return
            }

            if (Object.hasOwn(entry, 'valueString')) {
                result[entry.key] = entry.valueString
            } else if (Object.hasOwn(entry, 'valueNumber')) {
                result[entry.key] = entry.valueNumber
            } else if (Object.hasOwn(entry, 'valueBoolean')) {
                result[entry.key] = entry.valueBoolean
            } else if (Array.isArray(entry.valueMap)) {
                result[entry.key] = this.convertV08Contents(entry.valueMap)
            } else if (Object.hasOwn(entry, 'value')) {
                result[entry.key] = entry.value
            }
        });

        return result
    }

    /**
     * @summary Escapes a single RFC 6901 JSON Pointer token (`~` -> `~0`, `/` -> `~1`).
     * @param {String} token
     * @returns {String}
     */
    escapePointerToken(token) {
        return String(token).replace(/~/g, '~0').replace(/\//g, '~1')
    }

    /**
     * @summary Evaluates built-in A2UI 1.0 `@call` / `call` formatting helpers safely.
     * @param {String} name
     * @param {Object} args
     * @returns {*}
     * @protected
     */
    evaluateCall(name, args={}) {
        switch (name) {
            case 'concat': {
                const parts = Array.isArray(args.values) ? args.values : [args.left, args.right];
                return parts.filter(item => item !== undefined && item !== null).join(args.separator ?? '')
            }
            case 'formatCurrency': {
                const amount = Number(args.value ?? 0);
                return Number.isFinite(amount)
                    ? new Intl.NumberFormat(args.locale || 'en-US', {
                        currency: args.currency || 'USD',
                        style   : 'currency'
                    }).format(amount)
                    : ''
            }
            case 'formatNumber': {
                const num = Number(args.value ?? 0);
                return Number.isFinite(num)
                    ? new Intl.NumberFormat(args.locale || 'en-US', {
                        maximumFractionDigits: args.maximumFractionDigits ?? 2
                    }).format(num)
                    : ''
            }
            case 'formatPercent': {
                const ratio = Number(args.value ?? 0);
                return Number.isFinite(ratio)
                    ? new Intl.NumberFormat(args.locale || 'en-US', {
                        maximumFractionDigits: args.maximumFractionDigits ?? 1,
                        style                : 'percent'
                    }).format(ratio)
                    : ''
            }
            case 'upper':
                return String(args.value ?? '').toUpperCase();
            default:
                return args.fallback ?? ''
        }
    }

    /**
     * @summary Resolves an RFC 6901 JSON Pointer against `data`. Returns `undefined` when missing.
     * @param {*} data
     * @param {String} pointer
     * @returns {*}
     */
    getPointer(data, pointer) {
        if (pointer === '' || pointer === '/' || pointer === undefined || pointer === null) {
            return data
        }

        const tokens = this.parsePointerTokens(pointer);

        if (!tokens) {
            return undefined
        }

        let current = data;

        for (const token of tokens) {
            if (current === null || current === undefined || typeof current !== 'object') {
                return undefined
            }

            current = current[token]
        }

        return current
    }

    /**
     * @summary Normalizes one raw A2UI 1.0 or v0.8 component record into a flat `{id, type, catalogId, props}` shape.
     * @param {Object} raw
     * @param {String} [defaultCatalogId]
     * @returns {Object|null}
     */
    normalizeComponent(raw, defaultCatalogId=CATALOG_BASIC) {
        if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id.trim()) {
            return null
        }

        if (typeof raw.component === 'string') {
            const {id, component, catalogId, '@catalogId': atCatalogId, ...props} = raw;

            return {
                catalogId: atCatalogId || catalogId || defaultCatalogId,
                id,
                props,
                type     : component
            }
        }

        if (raw.component && typeof raw.component === 'object' && !Array.isArray(raw.component)) {
            const entries = Object.entries(raw.component);

            if (entries.length === 0) {
                return null
            }

            const [type, body] = entries[0];
            const props        = body && typeof body === 'object' ? {...body} : {};
            const catalogId    = raw['@catalogId'] || raw.catalogId || props['@catalogId'] || props.catalogId || defaultCatalogId;

            delete props['@catalogId'];
            delete props.catalogId;

            return {
                catalogId,
                id: raw.id,
                props,
                type
            }
        }

        return null
    }

    /**
     * @summary Normalizes one parsed JSON object into a canonical A2UI envelope, or returns a diagnostic.
     * @param {Object} raw
     * @param {Number} line
     * @returns {{envelope: Object|null, diagnostic: Object|null}}
     */
    normalizeEnvelope(raw, line=1) {
        let me = this;

        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
            return {
                diagnostic: {line, message: 'Envelope must be a JSON object', raw},
                envelope  : null
            }
        }

        const matchedKey = ENVELOPE_KEYS.find(key => Object.hasOwn(raw, key) && raw[key] && typeof raw[key] === 'object');

        if (!matchedKey) {
            return {
                diagnostic: {line, message: 'Unrecognized A2UI envelope key', raw},
                envelope  : null
            }
        }

        const payload   = raw[matchedKey];
        const surfaceId = typeof payload.surfaceId === 'string' && payload.surfaceId.trim()
            ? payload.surfaceId.trim()
            : null;

        if (!surfaceId) {
            return {
                diagnostic: {line, message: `${matchedKey} requires a non-empty surfaceId`, raw},
                envelope  : null
            }
        }

        const version = raw.version || (matchedKey === 'beginRendering' || matchedKey === 'surfaceUpdate' || matchedKey === 'dataModelUpdate' ? '0.8' : '1.0');

        if (matchedKey === 'createSurface' || matchedKey === 'beginRendering') {
            return {
                diagnostic: null,
                envelope  : {
                    catalogId    : payload['@catalogId'] || payload.catalogId || CATALOG_BASIC,
                    kind         : 'createSurface',
                    rootId       : payload.root || payload.rootId || 'root',
                    sendDataModel: payload.sendDataModel === true,
                    surfaceId,
                    theme        : payload.theme || null,
                    version
                }
            }
        }

        if (matchedKey === 'updateComponents' || matchedKey === 'surfaceUpdate') {
            const list       = Array.isArray(payload.components) ? payload.components : [];
            const components = list
                .map(item => me.normalizeComponent(item, payload['@catalogId'] || payload.catalogId || CATALOG_BASIC))
                .filter(Boolean);

            return {
                diagnostic: null,
                envelope  : {
                    components,
                    kind: 'updateComponents',
                    surfaceId,
                    version
                }
            }
        }

        if (matchedKey === 'updateDataModel' || matchedKey === 'dataModelUpdate') {
            const path  = typeof payload.path === 'string' ? payload.path : '/';
            const value = matchedKey === 'dataModelUpdate' && Array.isArray(payload.contents)
                ? me.convertV08Contents(payload.contents)
                : payload.value;

            return {
                diagnostic: null,
                envelope  : {
                    kind : 'updateDataModel',
                    path,
                    surfaceId,
                    value,
                    version
                }
            }
        }

        return {
            diagnostic: null,
            envelope  : {
                kind: 'deleteSurface',
                surfaceId,
                version
            }
        }
    }

    /**
     * @summary Parses an A2UI JSONL string, single envelope object, or array of envelopes without throwing.
     * @param {String|Object|Object[]} input
     * @returns {{envelopes: Object[], diagnostics: Object[]}}
     */
    parseJsonl(input) {
        let me          = this,
            diagnostics = [],
            envelopes   = [];

        if (Array.isArray(input)) {
            input.forEach((item, index) => {
                const {diagnostic, envelope} = me.normalizeEnvelope(item, index + 1);
                diagnostic && diagnostics.push(diagnostic);
                envelope   && envelopes.push(envelope)
            });

            return {diagnostics, envelopes}
        }

        if (input && typeof input === 'object') {
            const {diagnostic, envelope} = me.normalizeEnvelope(input, 1);
            diagnostic && diagnostics.push(diagnostic);
            envelope   && envelopes.push(envelope);
            return {diagnostics, envelopes}
        }

        if (typeof input !== 'string') {
            diagnostics.push({line: 1, message: 'Input must be a JSONL string, object, or array', raw: input});
            return {diagnostics, envelopes}
        }

        const lines = input.split(/\r?\n/);

        lines.forEach((rawLine, index) => {
            const trimmed = rawLine.trim();

            if (!trimmed || trimmed.startsWith('//')) {
                return
            }

            let parsed;

            try {
                parsed = JSON.parse(trimmed)
            } catch (error) {
                diagnostics.push({
                    line   : index + 1,
                    message: `Invalid JSON: ${error.message}`,
                    raw    : rawLine
                });
                return
            }

            const {diagnostic, envelope} = me.normalizeEnvelope(parsed, index + 1);
            diagnostic && diagnostics.push(diagnostic);
            envelope   && envelopes.push(envelope)
        });

        return {diagnostics, envelopes}
    }

    /**
     * @summary Splits an RFC 6901 pointer into unescaped reference tokens; returns `null` if invalid.
     * @param {String} pointer
     * @returns {String[]|null}
     * @protected
     */
    parsePointerTokens(pointer) {
        if (typeof pointer !== 'string') {
            return null
        }

        if (pointer === '' || pointer === '/') {
            return []
        }

        if (!pointer.startsWith('/')) {
            return null
        }

        return pointer.slice(1).split('/').map(token => this.unescapePointerToken(token))
    }

    /**
     * @summary Tests whether a mutated RFC 6901 pointer intersects a component binding pointer.
     * @param {String} mutatedPath
     * @param {String} bindingPath
     * @returns {Boolean}
     */
    pointerIntersects(mutatedPath, bindingPath) {
        const a = mutatedPath === '/' ? '' : (mutatedPath || '');
        const b = bindingPath === '/' ? '' : (bindingPath || '');

        if (a === '' || b === '' || a === b) {
            return true
        }

        return b.startsWith(`${a}/`) || a.startsWith(`${b}/`)
    }

    /**
     * @summary Extracts an A2UI `@path` / `path` string if `value` is a path-binding object.
     * @param {*} value
     * @returns {String|null}
     * @protected
     */
    readPathReference(value) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
            return null
        }

        if (typeof value['@path'] === 'string') {
            return value['@path']
        }

        if (typeof value.path === 'string' && Object.keys(value).every(key => key === 'path' || key === 'literalString' || key === 'fallback')) {
            return value.path
        }

        return null
    }

    /**
     * @summary Resolves A2UI 1.0 literal, `@path`/`path`, and `@call`/`call` dynamic values against `dataModel`.
     * @param {*} value
     * @param {Object} dataModel
     * @param {String} [scopePath='']
     * @returns {*}
     */
    resolveValue(value, dataModel={}, scopePath='') {
        let me = this;

        if (value === null || value === undefined || typeof value !== 'object') {
            return value
        }

        if (Array.isArray(value)) {
            return value.map(item => me.resolveValue(item, dataModel, scopePath))
        }

        const pathRef = me.readPathReference(value);

        if (pathRef !== null) {
            const fullPath = pathRef.startsWith('/') ? pathRef : `${scopePath}/${pathRef}`.replace(/\/+/g, '/');
            const resolved = me.getPointer(dataModel, fullPath);
            return resolved !== undefined ? resolved : (value.fallback ?? value.literalString ?? undefined)
        }

        if (Object.hasOwn(value, 'literalString')) {
            return value.literalString
        }

        if (Object.hasOwn(value, 'literalNumber')) {
            return value.literalNumber
        }

        if (Object.hasOwn(value, 'literalBoolean')) {
            return value.literalBoolean
        }

        const callName = typeof value['@call'] === 'string' ? value['@call'] : (typeof value.call === 'string' ? value.call : null);

        if (callName) {
            const rawArgs      = value.args && typeof value.args === 'object' ? value.args : {};
            const resolvedArgs = {};

            Object.entries(rawArgs).forEach(([key, argVal]) => {
                resolvedArgs[key] = me.resolveValue(argVal, dataModel, scopePath)
            });

            return me.evaluateCall(callName, resolvedArgs)
        }

        const out = {};

        Object.entries(value).forEach(([key, entry]) => {
            out[key] = me.resolveValue(entry, dataModel, scopePath)
        });

        return out
    }

    /**
     * @summary Returns a copy-on-write clone of `data` with RFC 6901 `pointer` set to `value` (or deleted when `value === undefined`).
     * @param {Object} data
     * @param {String} pointer
     * @param {*} value
     * @returns {*}
     */
    setPointer(data, pointer, value) {
        const tokens = this.parsePointerTokens(pointer);

        if (tokens === null) {
            return data
        }

        if (tokens.length === 0) {
            return value === undefined ? {} : structuredClone(value)
        }

        const root   = data && typeof data === 'object' ? structuredClone(data) : {};
        let   cursor = root;

        for (let i = 0; i < tokens.length - 1; i++) {
            const token     = tokens[i];
            const nextToken = tokens[i + 1];

            if (!cursor[token] || typeof cursor[token] !== 'object') {
                cursor[token] = /^\d+$/.test(nextToken) ? [] : {}
            }

            cursor = cursor[token]
        }

        const leaf = tokens[tokens.length - 1];

        if (value === undefined) {
            if (Array.isArray(cursor)) {
                cursor.splice(Number(leaf), 1)
            } else {
                delete cursor[leaf]
            }
        } else {
            cursor[leaf] = structuredClone(value)
        }

        return root
    }

    /**
     * @summary Unescapes one RFC 6901 token (`~1` -> `/`, then `~0` -> `~`).
     * @param {String} token
     * @returns {String}
     */
    unescapePointerToken(token) {
        return String(token).replace(/~1/g, '/').replace(/~0/g, '~')
    }
}

export default Neo.setupClass(A2uiProtocol);
