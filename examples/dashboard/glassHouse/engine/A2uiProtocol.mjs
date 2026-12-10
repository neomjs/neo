import Base from '../../../../src/core/Base.mjs';

const
    ARRAY_INDEX_RE = /^(?:0|[1-9]\d*)$/,
    CATALOG_BASIC  = 'https://a2ui.org/specification/v1_0/basic_catalog.json',
    CATALOG_NEO    = 'neo',
    ENVELOPE_KEYS  = Object.freeze([
        'beginRendering',
        'createSurface',
        'dataModelUpdate',
        'deleteSurface',
        'surfaceUpdate',
        'updateComponents',
        'updateDataModel'
    ]),
    MAX_V08_DEPTH    = 64,
    PROTO_CHAIN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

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
        let me = this;

        if (!value || typeof value !== 'object') {
            return [...target]
        }

        if (Array.isArray(value)) {
            value.forEach(item => me.collectBindingPaths(item, target));
            return [...target]
        }

        let pathRef = me.readPathReference(value);

        if (pathRef !== null) {
            target.add(pathRef);
            return [...target]
        }

        Object.values(value).forEach(entry => me.collectBindingPaths(entry, target));
        return [...target]
    }

    /**
     * @summary Converts a v0.8 `dataModelUpdate.contents` array into a plain JS object with bounded recursion.
     * @param {Object}        data
     * @param {Object[]}      data.contents
     * @param {Number}        [data.depth=0]
     * @param {Object[]|null} [data.diagnostics=null]
     * @param {Number}        [data.line=1]
     * @returns {Object}
     * @protected
     */
    convertV08Contents({contents, depth=0, diagnostics=null, line=1}) {
        let result = {};

        if (!Array.isArray(contents)) {
            return result
        }

        if (depth > MAX_V08_DEPTH) {
            diagnostics?.push({
                line,
                message: `v0.8 dataModelUpdate.contents exceeded max depth (${MAX_V08_DEPTH})`
            });
            return result
        }

        contents.forEach(entry => {
            if (!entry || typeof entry.key !== 'string') {
                return
            }

            if (PROTO_CHAIN_KEYS.has(entry.key)) {
                diagnostics?.push({
                    line,
                    message: `Forbidden prototype-chain key '${entry.key}' in v0.8 dataModelUpdate.contents`
                });
                return
            }

            if (Object.hasOwn(entry, 'valueString')) {
                result[entry.key] = entry.valueString
            } else if (Object.hasOwn(entry, 'valueNumber')) {
                result[entry.key] = entry.valueNumber
            } else if (Object.hasOwn(entry, 'valueBoolean')) {
                result[entry.key] = entry.valueBoolean
            } else if (Array.isArray(entry.valueMap)) {
                result[entry.key] = this.convertV08Contents({
                    contents: entry.valueMap,
                    depth   : depth + 1,
                    diagnostics,
                    line
                })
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
                let parts = Array.isArray(args.values) ? args.values : [args.left, args.right];
                return parts.filter(item => item !== undefined && item !== null).join(args.separator ?? '')
            }
            case 'formatCurrency': {
                let amount = Number(args.value ?? 0);
                return Number.isFinite(amount)
                    ? new Intl.NumberFormat(args.locale || 'en-US', {
                        currency: args.currency || 'USD',
                        style   : 'currency'
                    }).format(amount)
                    : ''
            }
            case 'formatNumber': {
                let num = Number(args.value ?? 0);
                return Number.isFinite(num)
                    ? new Intl.NumberFormat(args.locale || 'en-US', {
                        maximumFractionDigits: args.maximumFractionDigits ?? 2
                    }).format(num)
                    : ''
            }
            case 'formatPercent': {
                let ratio = Number(args.value ?? 0);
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
     * @summary Resolves an RFC 6901 JSON Pointer against `data` walking own properties only.
     *
     * Per RFC 6901 §4: `""` resolves to the whole document, `"/"` resolves to the `""` key,
     * array tokens require canonical non-negative integers (`0` or `[1-9]\d*`), and prototype-chain
     * tokens (`__proto__`, `constructor`, `prototype`) are refused.
     * @param {*} data
     * @param {String} pointer
     * @returns {*}
     */
    getPointer(data, pointer) {
        if (pointer === '' || pointer === undefined || pointer === null) {
            return data
        }

        let tokens = this.parsePointerTokens(pointer),
            current;

        if (!tokens) {
            return undefined
        }

        current = data;

        for (let token of tokens) {
            if (current === null || current === undefined || typeof current !== 'object') {
                return undefined
            }

            if (Array.isArray(current)) {
                if (!ARRAY_INDEX_RE.test(token)) {
                    return undefined
                }

                let idx = Number(token);

                if (idx >= current.length) {
                    return undefined
                }

                current = current[idx]
            } else {
                if (!Object.hasOwn(current, token)) {
                    return undefined
                }

                current = current[token]
            }
        }

        return current
    }

    /**
     * @summary Mutates a copy-on-write clone of `data` at RFC 6901 `pointer`, returning a diagnostic on refusal.
     *
     * Enforces RFC 6901 §4 array index rules (`-` appends on set and fails on delete; leading zeros,
     * negative numbers, and non-integers fail) and blocks prototype-chain tokens (`__proto__`,
     * `constructor`, `prototype`) without ever mutating `Object.prototype`.
     * @param {Object} options
     * @param {*}      options.data
     * @param {String} options.pointer
     * @param {*}      [options.value] Pass `undefined` to delete the target member
     * @returns {{data: *, diagnostic: Object|null, ok: Boolean}}
     */
    mutatePointer({data, pointer, value}) {
        let validation = this.validatePointer(pointer),
            tokens, root, cursor, leaf;

        if (!validation.ok) {
            return {
                data,
                diagnostic: {message: validation.reason, pointer},
                ok        : false
            }
        }

        ({tokens} = validation);

        if (tokens.length === 0) {
            return {
                data      : value === undefined ? {} : structuredClone(value),
                diagnostic: null,
                ok        : true
            }
        }

        root   = data && typeof data === 'object' ? structuredClone(data) : {};
        cursor = root;

        for (let i = 0; i < tokens.length - 1; i++) {
            let token     = tokens[i],
                nextToken = tokens[i + 1];

            if (Array.isArray(cursor)) {
                if (!ARRAY_INDEX_RE.test(token)) {
                    return {
                        data,
                        diagnostic: {message: `Invalid array index token '${token}' in pointer '${pointer}'`, pointer},
                        ok        : false
                    }
                }

                let idx = Number(token);

                if (idx >= cursor.length) {
                    return {
                        data,
                        diagnostic: {message: `Array index ${idx} out of bounds in pointer '${pointer}'`, pointer},
                        ok        : false
                    }
                }

                if (!cursor[idx] || typeof cursor[idx] !== 'object') {
                    if (value === undefined) {
                        return {data: root, diagnostic: null, ok: true}
                    }

                    cursor[idx] = (ARRAY_INDEX_RE.test(nextToken) || nextToken === '-') ? [] : {}
                }

                cursor = cursor[idx]
            } else {
                let hasOwn = Object.hasOwn(cursor, token);

                if (!hasOwn || !cursor[token] || typeof cursor[token] !== 'object') {
                    if (value === undefined) {
                        return {data: root, diagnostic: null, ok: true}
                    }

                    cursor[token] = (ARRAY_INDEX_RE.test(nextToken) || nextToken === '-') ? [] : {}
                }

                cursor = cursor[token]
            }
        }

        leaf = tokens[tokens.length - 1];

        if (Array.isArray(cursor)) {
            if (value === undefined) {
                if (!ARRAY_INDEX_RE.test(leaf)) {
                    return {
                        data,
                        diagnostic: {message: `Invalid array delete token '${leaf}' in pointer '${pointer}'`, pointer},
                        ok        : false
                    }
                }

                let idx = Number(leaf);

                if (idx >= cursor.length) {
                    return {
                        data,
                        diagnostic: {message: `Array index ${idx} out of bounds in pointer '${pointer}'`, pointer},
                        ok        : false
                    }
                }

                cursor.splice(idx, 1)
            } else if (leaf === '-') {
                cursor.push(structuredClone(value))
            } else {
                if (!ARRAY_INDEX_RE.test(leaf)) {
                    return {
                        data,
                        diagnostic: {message: `Invalid array index token '${leaf}' in pointer '${pointer}'`, pointer},
                        ok        : false
                    }
                }

                let idx = Number(leaf);

                if (idx > cursor.length) {
                    return {
                        data,
                        diagnostic: {message: `Array index ${idx} out of bounds in pointer '${pointer}'`, pointer},
                        ok        : false
                    }
                }

                cursor[idx] = structuredClone(value)
            }
        } else if (value === undefined) {
            if (Object.hasOwn(cursor, leaf)) {
                delete cursor[leaf]
            }
        } else {
            cursor[leaf] = structuredClone(value)
        }

        return {data: root, diagnostic: null, ok: true}
    }

    /**
     * @summary Normalizes one raw A2UI 1.0 or v0.8 component record into a flat `{id, type, catalogId, props}` shape.
     *
     * Unwraps v0.8 `children: {explicitList: [...]}` arrays and emits a diagnostic for unsupported
     * `children: {template: {...}}` bindings.
     * @param {Object}        data
     * @param {String}        [data.defaultCatalogId]
     * @param {Object[]|null} [data.diagnostics=null]
     * @param {Number}        [data.line=1]
     * @param {Object}        data.raw
     * @returns {Object|null}
     */
    normalizeComponent({defaultCatalogId=CATALOG_BASIC, diagnostics=null, line=1, raw}) {
        if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id.trim()) {
            return null
        }

        let normalizeChildren = (props, componentId) => {
            let rawChildren = props.children;

            if (rawChildren && typeof rawChildren === 'object' && !Array.isArray(rawChildren)) {
                if (Array.isArray(rawChildren.explicitList)) {
                    props.children = rawChildren.explicitList.filter(item => typeof item === 'string')
                } else if (Object.hasOwn(rawChildren, 'template')) {
                    props.children = [];
                    diagnostics?.push({
                        line,
                        message: `Unsupported v0.8 children.template on component '${componentId}'`
                    })
                } else {
                    props.children = []
                }
            }

            return props
        };

        if (typeof raw.component === 'string') {
            let {id, component, catalogId, '@catalogId': atCatalogId, ...props} = raw;

            return {
                catalogId: atCatalogId || catalogId || defaultCatalogId,
                id,
                props    : normalizeChildren(props, id),
                type     : component
            }
        }

        if (raw.component && typeof raw.component === 'object' && !Array.isArray(raw.component)) {
            let entries = Object.entries(raw.component);

            if (entries.length === 0) {
                return null
            }

            let [type, body] = entries[0],
                props        = body && typeof body === 'object' ? {...body} : {},
                catalogId    = raw['@catalogId'] || raw.catalogId || props['@catalogId'] || props.catalogId || defaultCatalogId;

            delete props['@catalogId'];
            delete props.catalogId;

            return {
                catalogId,
                id   : raw.id,
                props: normalizeChildren(props, raw.id),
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
        let me = this,
            matchedKey, payload, surfaceId, version;

        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
            return {
                diagnostic: {line, message: 'Envelope must be a JSON object', raw},
                envelope  : null
            }
        }

        matchedKey = ENVELOPE_KEYS.find(key => Object.hasOwn(raw, key) && raw[key] && typeof raw[key] === 'object');

        if (!matchedKey) {
            return {
                diagnostic: {line, message: 'Unrecognized A2UI envelope key', raw},
                envelope  : null
            }
        }

        payload   = raw[matchedKey];
        surfaceId = typeof payload.surfaceId === 'string' && payload.surfaceId.trim()
            ? payload.surfaceId.trim()
            : null;

        if (!surfaceId) {
            return {
                diagnostic: {line, message: `${matchedKey} requires a non-empty surfaceId`, raw},
                envelope  : null
            }
        }

        version = raw.version || (matchedKey === 'beginRendering' || matchedKey === 'surfaceUpdate' || matchedKey === 'dataModelUpdate' ? '0.8' : '1.0');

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
            let itemDiagnostics = [],
                list            = Array.isArray(payload.components) ? payload.components : [],
                components      = list
                    .map(item => me.normalizeComponent({
                        defaultCatalogId: payload['@catalogId'] || payload.catalogId || CATALOG_BASIC,
                        diagnostics     : itemDiagnostics,
                        line,
                        raw             : item
                    }))
                    .filter(Boolean);

            return {
                diagnostic : itemDiagnostics[0] || null,
                diagnostics: itemDiagnostics,
                envelope   : {
                    components,
                    kind: 'updateComponents',
                    surfaceId,
                    version
                }
            }
        }

        if (matchedKey === 'updateDataModel' || matchedKey === 'dataModelUpdate') {
            let itemDiagnostics = [],
                path            = typeof payload.path === 'string' ? payload.path : '',
                pointerCheck    = me.validatePointer(path),
                value;

            if (!pointerCheck.ok) {
                return {
                    diagnostic: {line, message: pointerCheck.reason, raw},
                    envelope  : null
                }
            }

            value = matchedKey === 'dataModelUpdate' && Array.isArray(payload.contents)
                ? me.convertV08Contents({
                    contents   : payload.contents,
                    depth      : 0,
                    diagnostics: itemDiagnostics,
                    line
                })
                : payload.value;

            return {
                diagnostic : itemDiagnostics[0] || null,
                diagnostics: itemDiagnostics,
                envelope   : {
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
        let me             = this,
            diagnostics    = [],
            envelopes      = [],
            collectOutcome = outcome => {
                if (Array.isArray(outcome.diagnostics) && outcome.diagnostics.length > 0) {
                    diagnostics.push(...outcome.diagnostics)
                } else if (outcome.diagnostic) {
                    diagnostics.push(outcome.diagnostic)
                }

                outcome.envelope && envelopes.push(outcome.envelope)
            },
            lines;

        if (Array.isArray(input)) {
            input.forEach((item, index) => collectOutcome(me.normalizeEnvelope(item, index + 1)));
            return {diagnostics, envelopes}
        }

        if (input && typeof input === 'object') {
            collectOutcome(me.normalizeEnvelope(input, 1));
            return {diagnostics, envelopes}
        }

        if (typeof input !== 'string') {
            diagnostics.push({line: 1, message: 'Input must be a JSONL string, object, or array', raw: input});
            return {diagnostics, envelopes}
        }

        lines = input.split(/\r?\n/);

        lines.forEach((rawLine, index) => {
            let trimmed = rawLine.trim(),
                parsed;

            if (!trimmed || trimmed.startsWith('//')) {
                return
            }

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

            collectOutcome(me.normalizeEnvelope(parsed, index + 1))
        });

        return {diagnostics, envelopes}
    }

    /**
     * @summary Splits an RFC 6901 pointer into unescaped reference tokens; returns `null` if invalid or forbidden.
     * @param {String} pointer
     * @returns {String[]|null}
     * @protected
     */
    parsePointerTokens(pointer) {
        let result = this.validatePointer(pointer);
        return result.ok ? result.tokens : null
    }

    /**
     * @summary Tests whether a mutated RFC 6901 pointer intersects a component binding pointer.
     * @param {String} mutatedPath
     * @param {String} bindingPath
     * @returns {Boolean}
     */
    pointerIntersects(mutatedPath, bindingPath) {
        let a = mutatedPath ?? '',
            b = bindingPath ?? '';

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
     * @param {Object} data
     * @param {Object} [data.dataModel={}]
     * @param {String} [data.scopePath='']
     * @param {*}      data.value
     * @returns {*}
     */
    resolveValue({dataModel={}, scopePath='', value}) {
        let me = this,
            pathRef, callName, out;

        if (value === null || value === undefined || typeof value !== 'object') {
            return value
        }

        if (Array.isArray(value)) {
            return value.map(item => me.resolveValue({dataModel, scopePath, value: item}))
        }

        pathRef = me.readPathReference(value);

        if (pathRef !== null) {
            let fullPath = pathRef === ''
                    ? scopePath
                    : pathRef.startsWith('/')
                        ? pathRef
                        : `${scopePath}/${pathRef}`,
                resolved = me.getPointer(dataModel, fullPath);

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

        callName = typeof value['@call'] === 'string' ? value['@call'] : (typeof value.call === 'string' ? value.call : null);

        if (callName) {
            let rawArgs      = value.args && typeof value.args === 'object' ? value.args : {},
                resolvedArgs = {};

            Object.entries(rawArgs).forEach(([key, argVal]) => {
                if (!PROTO_CHAIN_KEYS.has(key)) {
                    resolvedArgs[key] = me.resolveValue({dataModel, scopePath, value: argVal})
                }
            });

            return me.evaluateCall(callName, resolvedArgs)
        }

        out = {};

        Object.entries(value).forEach(([key, entry]) => {
            if (!PROTO_CHAIN_KEYS.has(key)) {
                out[key] = me.resolveValue({dataModel, scopePath, value: entry})
            }
        });

        return out
    }

    /**
     * @summary Returns a copy-on-write clone of `data` with RFC 6901 `pointer` set to `value` (or deleted when `value === undefined`).
     * @param {Object} options
     * @param {Object} options.data
     * @param {String} options.pointer
     * @param {*}      [options.value]
     * @returns {*}
     */
    setPointer({data, pointer, value}) {
        return this.mutatePointer({data, pointer, value}).data
    }

    /**
     * @summary Unescapes one RFC 6901 token (`~1` -> `/`, then `~0` -> `~`).
     * @param {String} token
     * @returns {String}
     */
    unescapePointerToken(token) {
        return String(token).replace(/~1/g, '/').replace(/~0/g, '~')
    }

    /**
     * @summary Validates an RFC 6901 pointer and returns its unescaped tokens or a refusal reason.
     * @param {String} pointer
     * @returns {Object}
     * @protected
     */
    validatePointer(pointer) {
        if (typeof pointer !== 'string') {
            return {ok: false, reason: 'JSON Pointer must be a string'}
        }

        if (pointer === '') {
            return {ok: true, tokens: []}
        }

        if (!pointer.startsWith('/')) {
            return {ok: false, reason: `Invalid RFC 6901 pointer '${pointer}' (must be '' or start with '/')`}
        }

        let tokens = pointer.slice(1).split('/').map(token => this.unescapePointerToken(token));

        for (let token of tokens) {
            if (PROTO_CHAIN_KEYS.has(token)) {
                return {ok: false, reason: `Forbidden prototype-chain token '${token}' in pointer '${pointer}'`}
            }
        }

        return {ok: true, tokens}
    }
}

export default Neo.setupClass(A2uiProtocol);
