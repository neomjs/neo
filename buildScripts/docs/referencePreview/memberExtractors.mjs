import path     from 'node:path';
import {marked} from 'marked';
import {
    memberComment,
    readMemberKey,
    visit
} from '../parser/index.mjs';
import {
    combineProse,
    createEmptyJsdoc,
    parseJsdocComment
} from './jsdocParser.mjs';

/**
 * @module buildScripts/docs/referencePreview/memberExtractors
 * @summary Pure AST literal, descriptor, member, accessor, event, and record builders shared across
 * ES classes, `defineComponent(...)` factories, and non-class `@class` / `@module` singletons.
 */

/**
 * @summary Evaluates an Acorn expression to a plain JSON-safe static literal when statically decidable.
 * @param {Object} node   Acorn expression node.
 * @param {String} source Full file source for raw slicing.
 * @returns {{state: 'literal'|'unresolved', value?: *, raw: String}}
 */
export function evaluateStaticLiteral(node, source) {
    if (!node) return {raw: '', state: 'unresolved'};

    const raw = source.slice(node.start, node.end).trim();

    switch (node.type) {
        case 'Literal':
            return {raw, state: 'literal', value: node.regex ? raw : node.value};
        case 'Identifier':
            if (node.name === 'undefined') return {raw: 'undefined', state: 'literal', value: null};
            if (node.name === 'NaN' || node.name === 'Infinity') return {raw: node.name, state: 'literal', value: node.name};
            return {raw, state: 'unresolved'};
        case 'TemplateLiteral':
            return node.expressions.length === 0 && node.quasis.length === 1
                ? {raw, state: 'literal', value: node.quasis[0].value.cooked}
                : {raw, state: 'unresolved'};
        case 'UnaryExpression':
            if ((node.operator === '-' || node.operator === '+') && node.argument?.type === 'Literal' && typeof node.argument.value === 'number') {
                return {raw, state: 'literal', value: node.operator === '-' ? -node.argument.value : +node.argument.value}
            }
            return {raw, state: 'unresolved'};
        case 'ArrayExpression': {
            const values = [];
            for (const element of node.elements) {
                if (!element) {
                    values.push(null);
                    continue
                }
                const evaluated = evaluateStaticLiteral(element, source);
                if (evaluated.state !== 'literal') return {raw, state: 'unresolved'};
                values.push(evaluated.value)
            }
            return {raw, state: 'literal', value: values}
        }
        case 'ObjectExpression': {
            const out = {};
            for (const prop of node.properties) {
                if (prop.type !== 'Property' || prop.kind !== 'init' || prop.computed) return {raw, state: 'unresolved'};
                const {name} = readMemberKey(prop);
                if (!name) return {raw, state: 'unresolved'};
                const evaluated = evaluateStaticLiteral(prop.value, source);
                if (evaluated.state !== 'literal') return {raw, state: 'unresolved'};
                out[name] = evaluated.value
            }
            return {raw, state: 'literal', value: out}
        }
        default:
            return {raw, state: 'unresolved'}
    }
}

/**
 * @summary Recursively walks a descriptor's `value` object to record every nested `[mergeFrom]` hook path.
 * @param {Object}   node
 * @param {String[]} prefix
 * @param {Array<{path: String[], source: {state: String, value?: String}}>} results
 */
function collectMergeFromPaths(node, prefix, results) {
    if (!node || node.type !== 'ObjectExpression') return;

    for (const prop of node.properties) {
        if (prop.type !== 'Property') continue;

        if (prop.computed && prop.key?.type === 'Identifier' && prop.key.name === 'mergeFrom') {
            results.push({
                path  : [...prefix],
                source: prop.value?.type === 'Literal' && typeof prop.value.value === 'string'
                    ? {state: 'literal', value: prop.value.value}
                    : {state: 'unresolved'}
            });
            continue
        }

        const {name} = readMemberKey(prop);
        if (name && prop.value?.type === 'ObjectExpression') {
            collectMergeFromPaths(prop.value, [...prefix, name], results)
        }
    }
}

/**
 * @summary Detects `[isDescriptor]: true` objects and extracts descriptor `options`, inner `value`
 * node, and nested `[mergeFrom]: '<targetConfig>'` hooks.
 * @param {Object} node   Acorn expression node for a `static config` property value.
 * @param {String} source Full file source.
 * @returns {{descriptor: Object|null, valueNode: Object}}
 */
export function unwrapConfigDescriptor(node, source) {
    if (!node || node.type !== 'ObjectExpression') {
        return {descriptor: null, valueNode: node}
    }

    let isDesc    = false,
        valueNode = null;

    const options = {};

    for (const prop of node.properties) {
        if (prop.type !== 'Property') continue;

        if (prop.computed && prop.key?.type === 'Identifier' && prop.key.name === 'isDescriptor') {
            if (prop.value?.type === 'Literal' && prop.value.value === true) isDesc = true;
            continue
        }

        const {name} = readMemberKey(prop);
        if (!name) continue;

        if (name === 'value') {
            valueNode = prop.value
        } else if (name === 'clone' || name === 'cloneOnGet' || name === 'merge') {
            const evaluated = evaluateStaticLiteral(prop.value, source);
            options[name] = evaluated.state === 'literal'
                ? {state: 'literal', value: evaluated.value}
                : {state: 'unresolved'}
        } else if (name === 'isEqual') {
            options.isEqual = {state: 'callable'}
        }
    }

    if (!isDesc) {
        return {descriptor: null, valueNode: node}
    }

    const mergeFrom = [];
    collectMergeFromPaths(valueNode, [], mergeFrom);

    return {
        descriptor: {mergeFrom, options},
        valueNode : valueNode || node
    }
}

/**
 * @summary Maps a repository-relative POSIX `.mjs` path into its canonical Neo/Docs/App class name.
 * @param {String}   srcPath  POSIX path relative to workspace root (e.g. `src/button/Base.mjs`).
 * @param {String[]} appNames Configured app names (`['Portal', ...]`).
 * @returns {{className: String, root: String}|null}
 */
export function deriveClassNameFromPath(srcPath, appNames = []) {
    const clean = srcPath.replace(/^node_modules\/neo\.mjs\//, '').replace(/\\/g, '/');
    if (!clean.endsWith('.mjs')) return null;

    const noExt = clean.slice(0, -4);

    if (noExt === 'src/Neo') return {className: 'Neo', root: 'src'};
    if (noExt.startsWith('src/')) return {className: `Neo.${noExt.slice(4).replaceAll('/', '.')}`, root: 'src'};
    if (noExt.startsWith('ai/')) return {className: `Neo.ai.${noExt.slice(3).replaceAll('/', '.')}`, root: 'ai'};
    if (noExt.startsWith('docs/app/')) return {className: `Docs.app.${noExt.slice(9).replaceAll('/', '.')}`, root: 'docs'};

    if (noExt.startsWith('apps/')) {
        const parts   = noExt.slice(5).split('/'),
              folder  = parts[0],
              matched = appNames.find(name => name.toLowerCase() === folder.toLowerCase()),
              prefix  = matched || folder.charAt(0).toUpperCase() + folder.slice(1);
        return {className: `${prefix}.${parts.slice(1).join('.')}`, root: 'apps'}
    }

    return null
}

/**
 * @summary Resolves an ES import specifier relative to `srcPath` into `{className, repoPath}`.
 * @param {String}   fromSrcPath
 * @param {String}   specifier
 * @param {String[]} appNames
 * @returns {{className: String, repoPath: String}|null}
 */
export function resolveImportBinding(fromSrcPath, specifier, appNames) {
    if (!specifier || (!specifier.startsWith('./') && !specifier.startsWith('../'))) return null;

    const dir      = path.posix.dirname(fromSrcPath.replace(/\\/g, '/')),
          resolved = path.posix.normalize(path.posix.join(dir, specifier)),
          derived  = deriveClassNameFromPath(resolved, appNames);

    if (!derived) return null;

    return {
        className: derived.className,
        repoPath : resolved.replace(/^node_modules\/neo\.mjs\//, '')
    }
}

/**
 * @summary Formats a method's source parameter signature (e.g. `focus(data={})`).
 * @param {String} methodName
 * @param {Object} fnNode
 * @param {String} source
 * @returns {String}
 */
export function formatMethodSignature(methodName, fnNode, source) {
    const params = (fnNode?.params || []).map(p => source.slice(p.start, p.end).replace(/\s+/g, ' ').trim());
    return `${methodName}(${params.join(', ')})`
}

/**
 * @summary Builds normalized method parameter entries from JSDoc `@param` tags or AST parameter names.
 * @param {Object} fnNode
 * @param {Object} jsdoc
 * @returns {Object[]}
 */
export function extractMethodParams(fnNode, jsdoc) {
    if (jsdoc.params.length > 0) {
        return jsdoc.params.map(p => ({
            defaultValue: p.defaultValue,
            description : p.description,
            name        : p.name,
            optional    : p.optional,
            type        : p.type
        }))
    }

    return (fnNode?.params || []).map((param, idx) => {
        const name = param.type === 'Identifier'                                           ? param.name
                   : param.type === 'AssignmentPattern' && param.left?.type === 'Identifier' ? param.left.name
                   : param.type === 'RestElement' && param.argument?.type === 'Identifier'   ? `...${param.argument.name}`
                   : `param${idx + 1}`;
        return {defaultValue: null, description: '', name, optional: false, type: ''}
    })
}

/**
 * @summary Builds optional JSDoc metadata fields (`codeExamples`, `see`, `throws`) omitting empty arrays.
 * @param {Object}  jsdoc
 * @param {Boolean} [includeThrows=false]
 * @returns {Object}
 */
export function optionalJsdocMeta(jsdoc, includeThrows=false) {
    return {
        ...(jsdoc.examples?.length > 0 ? {codeExamples: jsdoc.examples} : {}),
        ...(jsdoc.see?.length > 0 ? {see: jsdoc.see} : {}),
        ...(includeThrows && jsdoc.throws?.length > 0 ? {throws: jsdoc.throws} : {})
    }
}

/**
 * @summary Reads leading JSDoc parsed record for an AST node (allowing `//` line comments in between).
 * @param {String}   source
 * @param {Object[]} comments
 * @param {Object}   node
 * @returns {Object}
 */
export function leadingJsdoc(source, comments, node) {
    return parseJsdocComment(memberComment(source, comments, node, {allowLineComments: true})) || createEmptyJsdoc()
}

/**
 * @summary Extracts `static config` (or `defineComponent({config})`) properties into normalized config items.
 * @param {Object} params
 * @returns {{additionalThemes: String[], astMixinEntries: Object[], declaredClassName: String|null, declaredNtype: String|null, declaredSingleton: Boolean}}
 */
export function extractConfigObject({canonicalSrcPath, comments, configNode, configs, diagnostics, importMap, source}) {
    let declaredClassName = null,
        declaredNtype     = null,
        declaredSingleton = false,
        additionalThemes  = [];

    const astMixinEntries = [];

    for (const prop of configNode.properties) {
        if (prop.type !== 'Property') continue;
        const {isPrivate, name: sourceKey} = readMemberKey(prop);
        if (isPrivate || !sourceKey) continue;

        const propJsdoc               = leadingJsdoc(source, comments, prop),
              declaresReactivity      = sourceKey.endsWith('_'),
              publicName              = declaresReactivity ? sourceKey.slice(0, -1) : sourceKey,
              {descriptor, valueNode} = unwrapConfigDescriptor(prop.value, source),
              astDefault              = evaluateStaticLiteral(valueNode, source);

        if (propJsdoc.ignoreDocs) continue;

        if (publicName === 'className' && astDefault.state === 'literal' && typeof astDefault.value === 'string') {
            declaredClassName = astDefault.value
        } else if (publicName === 'ntype' && astDefault.state === 'literal' && typeof astDefault.value === 'string') {
            declaredNtype = astDefault.value
        } else if (publicName === 'singleton' && astDefault.state === 'literal' && astDefault.value === true) {
            declaredSingleton = true
        } else if (publicName === 'additionalThemeFiles' && astDefault.state === 'literal' && Array.isArray(astDefault.value)) {
            additionalThemes = astDefault.value.filter(item => typeof item === 'string')
        } else if (publicName === 'mixins') {
            if (valueNode?.type === 'ArrayExpression') {
                for (const item of valueNode.elements) {
                    if (item?.type === 'Identifier' && importMap.has(item.name)) {
                        const binding = importMap.get(item.name);
                        astMixinEntries.push({classId: binding.className, source: binding.repoPath, symbol: item.name})
                    } else if (item?.type === 'Literal' && typeof item.value === 'string') {
                        astMixinEntries.push({classId: item.value, source: null, symbol: item.value})
                    }
                }
            }
            continue
        }

        if (propJsdoc.memberName && propJsdoc.memberName !== sourceKey && propJsdoc.memberName !== publicName) {
            diagnostics.push({
                code    : 'nameMismatch',
                declared: propJsdoc.memberName,
                line    : prop.loc?.start?.line ?? null,
                member  : publicName,
                message : `@member names '${propJsdoc.memberName}' on static config '${sourceKey}'`,
                sourceKey
            })
        }

        let resolvedDefault = astDefault;
        if (astDefault.state === 'unresolved' && propJsdoc.defaultOverride) {
            resolvedDefault = {fromTag: true, raw: propJsdoc.defaultOverride, state: 'literal', value: propJsdoc.defaultOverride}
        } else if (astDefault.state === 'literal' && typeof propJsdoc.memberDefault === 'string') {
            const strippedJsdoc = propJsdoc.memberDefault.replace(/^['"]|['"]$/g, ''),
                  astString     = String(astDefault.value);

            if (
                typeof astDefault.value !== 'object' &&
                astDefault.value !== null &&
                strippedJsdoc !== astString &&
                propJsdoc.memberDefault !== astDefault.raw
            ) {
                diagnostics.push({
                    astDefault  : astDefault.raw,
                    code        : 'defaultMismatch',
                    jsdocDefault: propJsdoc.memberDefault,
                    line        : prop.loc?.start?.line ?? null,
                    member      : publicName,
                    message     : `AST default (${astDefault.raw}) differs from JSDoc default (${propJsdoc.memberDefault})`,
                    sourceKey
                })
            }
        }

        const prose = combineProse(propJsdoc.summary, propJsdoc.description);

        configs.push({
            access         : propJsdoc.access || 'public',
            ...optionalJsdocMeta(propJsdoc),
            declaresReactivity,
            default        : resolvedDefault,
            deprecated     : propJsdoc.deprecated || false,
            description    : prose,
            descriptionHtml: prose ? marked.parse(prose).trim() : '',
            descriptor,
            hooks          : [],
            kind           : 'config',
            line           : prop.loc?.start?.line ?? null,
            name           : publicName,
            overrides      : null,
            reactive       : declaresReactivity,
            readOnly       : Boolean(propJsdoc.readonly),
            source         : {line: prop.loc?.start?.line ?? null, path: canonicalSrcPath},
            sourceKey,
            static         : false,
            summary        : propJsdoc.summary || '',
            type           : propJsdoc.memberType || ''
        })
    }

    return {additionalThemes, astMixinEntries, declaredClassName, declaredNtype, declaredSingleton}
}

/**
 * @summary Adds a getter or setter entry into the paired `accessorMap`.
 * @param {Object} params
 */
export function recordAccessor({accessorMap, canonicalSrcPath, elemJsdoc, isStatic, kind, line, name}) {
    const key      = `${isStatic ? 'static:' : ''}${name}`,
          existing = accessorMap.get(key) || {
              access         : 'public',
              codeExamples   : [],
              deprecated     : false,
              description    : '',
              descriptionHtml: '',
              hasGetter      : false,
              hasSetter      : false,
              line,
              name,
              see            : [],
              source         : {line, path: canonicalSrcPath},
              sourceKey      : name,
              static         : Boolean(isStatic),
              summary        : '',
              throws         : [],
              type           : ''
          };

    if (kind === 'get') {
        existing.hasGetter   = true;
        existing.line        = line ?? existing.line;
        existing.source.line = existing.line
    } else {
        existing.hasSetter = true
    }

    if (elemJsdoc.access) existing.access = elemJsdoc.access;
    if (elemJsdoc.deprecated) existing.deprecated = elemJsdoc.deprecated;
    if (elemJsdoc.examples?.length) existing.codeExamples.push(...elemJsdoc.examples);
    if (elemJsdoc.see?.length) {
        for (const entry of elemJsdoc.see) {
            if (!existing.see.includes(entry)) existing.see.push(entry)
        }
    }
    if (elemJsdoc.throws?.length) existing.throws.push(...elemJsdoc.throws);
    if (!existing.summary && elemJsdoc.summary) existing.summary = elemJsdoc.summary;
    if (!existing.description) {
        const prose = combineProse(elemJsdoc.summary, elemJsdoc.description);
        if (prose) {
            existing.description     = prose;
            existing.descriptionHtml = marked.parse(prose).trim()
        }
    }
    if (!existing.type) {
        existing.type = elemJsdoc.returns?.type || elemJsdoc.memberType || elemJsdoc.params?.[0]?.type || ''
    }

    accessorMap.set(key, existing)
}

/**
 * @summary Finalizes paired `accessorMap` values into normalized getter/accessor records.
 * @param {Map<String, Object>} accessorMap
 * @returns {Object[]}
 */
export function finalizeAccessors(accessorMap) {
    return [...accessorMap.values()].map(acc => ({
        access         : acc.access,
        ...(acc.codeExamples.length > 0 ? {codeExamples: acc.codeExamples} : {}),
        default        : {state: 'computed'},
        deprecated     : acc.deprecated,
        description    : acc.description,
        descriptionHtml: acc.descriptionHtml,
        kind           : 'getter',
        line           : acc.line,
        name           : acc.name,
        readOnly       : acc.hasGetter && !acc.hasSetter,
        ...(acc.see.length > 0 ? {see: acc.see} : {}),
        source   : acc.source,
        sourceKey: acc.sourceKey,
        static   : acc.static,
        summary  : acc.summary,
        ...(acc.throws.length > 0 ? {throws: acc.throws} : {}),
        type           : acc.type
    }))
}

/**
 * @summary Extracts methods, getters/setters, and fields from plain object literals (`defineComponent`,
 * `@class` singletons, `DefaultConfig`, `Neo`).
 * @param {Object} params
 */
export function extractObjectMembers({
    accessorMap,
    canonicalSrcPath,
    comments,
    fields,
    methods,
    methodSpans,
    objectNode,
    skipKeys = null,
    source
}) {
    for (const prop of objectNode.properties) {
        if (prop.type !== 'Property') continue;
        const {isPrivate, name} = readMemberKey(prop);
        if (isPrivate || !name || (skipKeys && skipKeys.has(name))) continue;

        const propJsdoc = leadingJsdoc(source, comments, prop);
        if (propJsdoc.ignoreDocs) continue;

        const line = prop.loc?.start?.line ?? null;

        if (prop.kind === 'get' || prop.kind === 'set') {
            recordAccessor({accessorMap, canonicalSrcPath, elemJsdoc: propJsdoc, isStatic: false, kind: prop.kind, line, name});
            continue
        }

        if (prop.method || prop.value?.type === 'FunctionExpression' || prop.value?.type === 'ArrowFunctionExpression') {
            methodSpans.push({end: prop.end, name, start: prop.start});
            const prose = combineProse(propJsdoc.summary, propJsdoc.description);

            methods.push({
                access: propJsdoc.access || 'public',
                async : Boolean(prop.value?.async),
                ...optionalJsdocMeta(propJsdoc, true),
                default        : {state: 'not-applicable'},
                deprecated     : propJsdoc.deprecated || false,
                description    : prose,
                descriptionHtml: prose ? marked.parse(prose).trim() : '',
                kind           : 'method',
                line,
                name,
                params         : extractMethodParams(prop.value, propJsdoc),
                returns        : propJsdoc.returns ? [{description: propJsdoc.returns.description, type: propJsdoc.returns.type}] : [],
                signature      : formatMethodSignature(name, prop.value, source),
                source         : {line, path: canonicalSrcPath},
                sourceKey      : name,
                static         : false,
                summary        : propJsdoc.summary || ''
            });
            continue
        }

        const astDefault      = prop.value ? evaluateStaticLiteral(prop.value, source) : {raw: '', state: 'unresolved'};
        let   resolvedDefault = astDefault;
        if (astDefault.state === 'unresolved' && propJsdoc.defaultOverride) {
            resolvedDefault = {fromTag: true, raw: propJsdoc.defaultOverride, state: 'literal', value: propJsdoc.defaultOverride}
        }

        const prose = combineProse(propJsdoc.summary, propJsdoc.description);

        fields.push({
            access         : propJsdoc.access || 'public',
            ...optionalJsdocMeta(propJsdoc),
            default        : resolvedDefault,
            deprecated     : propJsdoc.deprecated || false,
            description    : prose,
            descriptionHtml: prose ? marked.parse(prose).trim() : '',
            kind           : 'field',
            line,
            name,
            readOnly       : Boolean(propJsdoc.readonly),
            source         : {line, path: canonicalSrcPath},
            sourceKey      : name,
            static         : false,
            summary        : propJsdoc.summary || '',
            type           : propJsdoc.memberType || ''
        })
    }
}

/**
 * @summary Scans `this.fire('event')` / `me.fire('event')` call sites inside an AST subtree.
 * @param {Object} subtree
 * @returns {Map<String, Number[]>}
 */
export function scanFireSites(subtree) {
    const fireSites = new Map();

    visit(subtree, sub => {
        if (
            sub.type === 'CallExpression' &&
            sub.callee?.type === 'MemberExpression' &&
            !sub.callee.computed &&
            sub.callee.property?.type === 'Identifier' &&
            sub.callee.property.name === 'fire' &&
            (sub.callee.object?.type === 'ThisExpression' ||
             (sub.callee.object?.type === 'Identifier' && sub.callee.object.name === 'me')) &&
            sub.arguments?.[0]?.type === 'Literal' &&
            typeof sub.arguments[0].value === 'string'
        ) {
            const evName = sub.arguments[0].value,
                  line   = sub.loc?.start?.line ?? null;

            if (!fireSites.has(evName)) fireSites.set(evName, []);
            if (line !== null) fireSites.get(evName).push(line)
        }
    });

    return fireSites
}

/**
 * @summary Builds normalized `@event` items from file JSDoc blocks and records missing-event fire diagnostics.
 * @param {Object} params
 * @returns {Object[]}
 */
export function buildEvents({canonicalSrcPath, diagnostics, eventComments, fireSites, methodSpans}) {
    const authoredEventNames = new Set(),
          events             = [];

    for (const evDoc of eventComments) {
        if (authoredEventNames.has(evDoc.eventName)) continue;
        authoredEventNames.add(evDoc.eventName);

        const enclosingMethod = methodSpans.find(span => evDoc.startPos >= span.start && evDoc.endPos <= span.end),
              prose           = combineProse(evDoc.summary, evDoc.description);

        events.push({
            access         : evDoc.access || 'public',
            ...optionalJsdocMeta(evDoc),
            default        : {state: 'not-applicable'},
            deprecated     : evDoc.deprecated || false,
            description    : prose,
            descriptionHtml: prose ? marked.parse(prose).trim() : '',
            eventProvenance: enclosingMethod
                ? {method: enclosingMethod.name, placement: 'inline'}
                : {placement: 'file-tail'},
            kind   : 'event',
            line   : evDoc.line,
            name   : evDoc.eventName,
            payload: evDoc.params.map(p => ({
                defaultValue: p.defaultValue,
                description : p.description,
                name        : p.name,
                optional    : p.optional,
                type        : p.type
            })),
            payloadSource: 'authored',
            source       : {line: evDoc.line, path: canonicalSrcPath},
            sourceKey    : evDoc.eventName,
            static       : false,
            summary      : evDoc.summary || ''
        })
    }

    for (const [evName, lines] of fireSites.entries()) {
        if (!authoredEventNames.has(evName)) {
            diagnostics.push({
                code     : 'fireSiteWithoutAuthoredEvent',
                event    : evName,
                fireSites: lines,
                line     : lines[0] ?? null,
                message  : `Static fire('${evName}') call has no local authored @event block`
            })
        }
    }

    return events
}

/**
 * @summary Builds a normalized raw class/module record for `resolveClassCatalog`.
 * @param {Object} params
 * @returns {Object}
 */
export function createClassRecord({
    absPath,
    accessors,
    additionalThemes,
    canonicalId,
    canonicalSrcPath,
    classJsdoc,
    configs,
    constructorExamples = [],
    declaredNtype,
    declaredSingleton,
    derived,
    diagnostics,
    endLine,
    events,
    fields,
    isEngineSource,
    isModule = false,
    line,
    methods,
    parent,
    parentBinding,
    repoPath,
    srcPath,
    uniqueMixins
}) {
    const dotIdx       = canonicalId.lastIndexOf('.'),
          shortName    = dotIdx > -1 ? canonicalId.slice(dotIdx + 1) : canonicalId,
          namespace    = dotIdx > -1 ? canonicalId.slice(0, dotIdx) : '',
          classProse   = combineProse(classJsdoc.summary, classJsdoc.description),
          codeExamples = [...(classJsdoc.examples || []), ...constructorExamples];

    return {
        absPath,
        accessors,
        additionalThemeFiles: additionalThemes,
        ...(codeExamples.length > 0 ? {codeExamples} : {}),
        configs,
        deprecated     : classJsdoc.deprecated || false,
        description    : classProse,
        descriptionHtml: classProse ? marked.parse(classProse).trim() : '',
        diagnostics,
        endLine,
        events,
        fields,
        id             : canonicalId,
        isEngineSource,
        isModule,
        line,
        methods,
        mixinEntries   : uniqueMixins,
        mixins         : uniqueMixins.map(m => m.classId),
        name           : shortName,
        namespace,
        ntype          : declaredNtype,
        parent,
        parentBinding,
        pathClassName  : derived?.className || null,
        repoPath       : repoPath ?? (isEngineSource ? canonicalSrcPath : null),
        root           : derived?.root || 'src',
        ...(classJsdoc.see?.length > 0 ? {see: classJsdoc.see} : {}),
        singleton: declaredSingleton,
        source   : canonicalSrcPath,
        srcPath,
        summary  : classJsdoc.summary || ''
    }
}
