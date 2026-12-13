import {parse}  from 'acorn';
import path     from 'node:path';
import {marked} from 'marked';
import {
    buildTypeReferences,
    combineProse,
    createEmptyJsdoc,
    parseJsdocComment
} from './jsdocParser.mjs';

export {buildTypeReferences, parseJsdocComment};

/**
 * @module buildScripts/docs/referencePreview/extractor
 * @summary AST-canonical Neo.mjs API extractor paired with JSDoc comment metadata for the Option E
 * normalized reference manifest (`schemaVersion: 1`).
 *
 * Structural ownership:
 * - AST owns `kind` (`config`, `field`, `static-field`, `getter`, `accessor`, `method`),
 *   `sourceKey`, `name`, `static`, `readOnly`, `#private` exclusion, `declaresReactivity`,
 *   `[isDescriptor]` / `[mergeFrom]` unwrapping, literal defaults, declaration lines, `signature`,
 *   `extends`, `mixins`, `static observable`, and `Neo.setupClass`-exact mixin + inheritance resolution.
 * - JSDoc comments own `@summary`, prose descriptions, `@type`, `@member` types, `@default`
 *   overrides for non-literal expressions, `@param` / `@returns`, `@access` / `@protected` /
 *   `@private` / `@singleton` / `@deprecated` / `@see`, and file-tail + inline `@event` blocks.
 * - Mismatches (`nameMismatch`, `staleMixinAlias`, `defaultMismatch`, static `.fire()` without an
 *   authored `@event`) go to `diagnostics[]` rather than polluting public API members.
 */

/**
 * @summary Returns a statically known property/member key name, flagging `#private` identifiers
 * so the visibility gate excludes them from the public API catalog.
 * @param {Object} node Acorn Property / PropertyDefinition / MethodDefinition node.
 * @returns {{name: String|null, isPrivate: Boolean}}
 */
function readMemberKey(node) {
    const key = node?.key;

    if (!key) {
        return {isPrivate: false, name: null}
    }

    if (key.type === 'PrivateIdentifier') {
        return {isPrivate: true, name: `#${key.name}`}
    }

    if (!node.computed && key.type === 'Identifier') {
        return {isPrivate: false, name: key.name}
    }

    if (key.type === 'Literal' && (typeof key.value === 'string' || typeof key.value === 'number')) {
        return {isPrivate: false, name: String(key.value)}
    }

    return {isPrivate: false, name: null}
}

/**
 * @summary Evaluates an Acorn expression to a plain JSON-safe static literal when statically decidable.
 * @param {Object} node Acorn expression node.
 * @param {String} source Full file source for raw slicing.
 * @returns {{state: 'literal'|'unresolved', value?: *, raw: String}}
 */
function evaluateStaticLiteral(node, source) {
    if (!node) {
        return {raw: '', state: 'unresolved'}
    }

    const raw = source.slice(node.start, node.end).trim();

    switch (node.type) {
        case 'Literal': {
            if (node.regex) {
                return {raw, state: 'literal', value: raw}
            }
            return {raw, state: 'literal', value: node.value}
        }
        case 'Identifier': {
            if (node.name === 'undefined') {
                return {raw: 'undefined', state: 'literal', value: null}
            }
            if (node.name === 'NaN' || node.name === 'Infinity') {
                return {raw: node.name, state: 'literal', value: node.name}
            }
            return {raw, state: 'unresolved'}
        }
        case 'TemplateLiteral': {
            if (node.expressions.length === 0 && node.quasis.length === 1) {
                return {raw, state: 'literal', value: node.quasis[0].value.cooked}
            }
            return {raw, state: 'unresolved'}
        }
        case 'UnaryExpression': {
            if ((node.operator === '-' || node.operator === '+') && node.argument?.type === 'Literal' && typeof node.argument.value === 'number') {
                const value = node.operator === '-' ? -node.argument.value : +node.argument.value;
                return {raw, state: 'literal', value}
            }
            return {raw, state: 'unresolved'}
        }
        case 'ArrayExpression': {
            const values = [];
            for (const element of node.elements) {
                if (!element) {
                    values.push(null);
                    continue
                }
                const evaluated = evaluateStaticLiteral(element, source);
                if (evaluated.state !== 'literal') {
                    return {raw, state: 'unresolved'}
                }
                values.push(evaluated.value)
            }
            return {raw, state: 'literal', value: values}
        }
        case 'ObjectExpression': {
            const out = {};
            for (const prop of node.properties) {
                if (prop.type !== 'Property' || prop.kind !== 'init' || prop.computed) {
                    return {raw, state: 'unresolved'}
                }
                const {name} = readMemberKey(prop);
                if (!name) {
                    return {raw, state: 'unresolved'}
                }
                const evaluated = evaluateStaticLiteral(prop.value, source);
                if (evaluated.state !== 'literal') {
                    return {raw, state: 'unresolved'}
                }
                out[name] = evaluated.value
            }
            return {raw, state: 'literal', value: out}
        }
        default:
            return {raw, state: 'unresolved'}
    }
}

/**
 * @summary Detects `[isDescriptor]: true` objects and extracts descriptor `options`, inner `value`
 * node, and nested `[mergeFrom]: '<targetConfig>'` hooks.
 * @param {Object} node   Acorn expression node for a `static config` property value.
 * @param {String} source Full file source.
 * @returns {{descriptor: Object|null, valueNode: Object}}
 */
function unwrapConfigDescriptor(node, source) {
    if (!node || node.type !== 'ObjectExpression') {
        return {descriptor: null, valueNode: node}
    }

    let isDesc    = false,
        valueNode = null;

    const options = {};

    for (const prop of node.properties) {
        if (prop.type !== 'Property') continue;

        if (prop.computed && prop.key?.type === 'Identifier' && prop.key.name === 'isDescriptor') {
            if (prop.value?.type === 'Literal' && prop.value.value === true) {
                isDesc = true
            }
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
        descriptor: {
            mergeFrom,
            options
        },
        valueNode : valueNode || node
    }
}

/**
 * @summary Recursively walks a descriptor's `value` object to record every nested `[mergeFrom]` hook path.
 * @param {Object}   node
 * @param {String[]} prefix
 * @param {Array<{path: String[], source: {state: String, value?: String}}>} results
 */
function collectMergeFromPaths(node, prefix, results) {
    if (!node || node.type !== 'ObjectExpression') {
        return
    }

    for (const prop of node.properties) {
        if (prop.type !== 'Property') continue;

        if (prop.computed && prop.key?.type === 'Identifier' && prop.key.name === 'mergeFrom') {
            if (prop.value?.type === 'Literal' && typeof prop.value.value === 'string') {
                results.push({
                    path  : [...prefix],
                    source: {state: 'literal', value: prop.value.value}
                })
            } else {
                results.push({
                    path  : [...prefix],
                    source: {state: 'unresolved'}
                })
            }
            continue
        }

        const {name} = readMemberKey(prop);
        if (!name) continue;

        if (prop.value?.type === 'ObjectExpression') {
            collectMergeFromPaths(prop.value, [...prefix, name], results)
        }
    }
}

/**
 * @summary Maps a repository-relative POSIX `.mjs` path into its canonical Neo/Docs/App class name.
 * @param {String}   srcPath   POSIX path relative to workspace root (e.g. `src/button/Base.mjs`).
 * @param {String[]} appNames  Configured app names (`['Portal', ...]`).
 * @returns {{className: String, root: String}|null}
 */
export function deriveClassNameFromPath(srcPath, appNames = []) {
    const clean = srcPath.replace(/^node_modules\/neo\.mjs\//, '').replace(/\\/g, '/');

    if (!clean.endsWith('.mjs')) {
        return null
    }

    const noExt = clean.slice(0, -4);

    if (noExt === 'src/Neo') {
        return {className: 'Neo', root: 'src'}
    }

    if (noExt.startsWith('src/')) {
        return {className: `Neo.${noExt.slice(4).replaceAll('/', '.')}`, root: 'src'}
    }

    if (noExt.startsWith('ai/')) {
        return {className: `Neo.ai.${noExt.slice(3).replaceAll('/', '.')}`, root: 'ai'}
    }

    if (noExt.startsWith('docs/app/')) {
        return {className: `Docs.app.${noExt.slice(9).replaceAll('/', '.')}`, root: 'docs'}
    }

    if (noExt.startsWith('apps/')) {
        const rest    = noExt.slice(5),
              parts   = rest.split('/'),
              folder  = parts[0],
              matched = appNames.find(name => name.toLowerCase() === folder.toLowerCase());

        if (matched) {
            return {className: `${matched}.${parts.slice(1).join('.')}`, root: 'apps'}
        }
        const pascal = folder.charAt(0).toUpperCase() + folder.slice(1);
        return {className: `${pascal}.${parts.slice(1).join('.')}`, root: 'apps'}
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
function resolveImportBinding(fromSrcPath, specifier, appNames) {
    if (!specifier || (!specifier.startsWith('./') && !specifier.startsWith('../'))) {
        return null
    }

    const dir      = path.posix.dirname(fromSrcPath.replace(/\\/g, '/')),
          resolved = path.posix.normalize(path.posix.join(dir, specifier)),
          derived  = deriveClassNameFromPath(resolved, appNames);

    if (!derived) {
        return null
    }

    return {
        className: derived.className,
        repoPath : resolved.replace(/^node_modules\/neo\.mjs\//, '')
    }
}

/**
 * @summary Linear-time check that `text` contains only whitespace and `// ...` single-line comments.
 * @param {String} text
 * @returns {Boolean}
 */
function isOnlyWhitespaceAndLineComments(text) {
    let i = 0;

    while (i < text.length) {
        const ch = text[i];

        if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\v') {
            i++;
            continue
        }

        if (ch === '/' && text[i + 1] === '/') {
            const nextNewline = text.indexOf('\n', i + 2);
            if (nextNewline === -1) return true;
            i = nextNewline + 1;
            continue
        }

        return false
    }

    return true
}

/**
 * @summary Finds the closest preceding JSDoc comment immediately before a given byte offset.
 * @param {Object[]} comments Sorted Acorn comment array.
 * @param {Number}   startPos Byte offset of target AST node.
 * @param {String}   source   Full source string.
 * @returns {Object|null}
 */
function findLeadingJsdoc(comments, startPos, source) {
    let best = null;

    for (let i = comments.length - 1; i >= 0; i--) {
        const c = comments[i];
        if (c.end > startPos) continue;
        if (c.type === 'Block' && c.value.startsWith('*')) {
            if (isOnlyWhitespaceAndLineComments(source.slice(c.end, startPos))) {
                best = c
            }
            break
        }
        if (!isOnlyWhitespaceAndLineComments(source.slice(c.end, startPos))) {
            break
        }
    }

    return best
}

/**
 * @summary Walks an Acorn AST subtree calling `fn(node)` on every AST node.
 * @param {Object}   node
 * @param {Function} fn
 */
function walkAst(node, fn) {
    if (!node || typeof node !== 'object') return;
    if (node.type) fn(node);

    for (const value of Object.values(node)) {
        if (Array.isArray(value)) {
            for (const item of value) {
                if (item && typeof item === 'object' && item.type) {
                    walkAst(item, fn)
                }
            }
        } else if (value && typeof value === 'object' && value.type) {
            walkAst(value, fn)
        }
    }
}

/**
 * @summary Formats a method's source parameter signature (e.g. `focus(data={})`).
 * @param {String} methodName
 * @param {Object} fnNode     Acorn FunctionExpression.
 * @param {String} source
 * @returns {String}
 */
function formatMethodSignature(methodName, fnNode, source) {
    const params = (fnNode?.params || []).map(p => source.slice(p.start, p.end).replace(/\s+/g, ' ').trim());
    return `${methodName}(${params.join(', ')})`
}

/**
 * @summary Extracts raw structural + JSDoc class records from one `.mjs` source file.
 * @param {Object}   params
 * @param {String}   params.absPath
 * @param {String}   params.srcPath        Workspace-relative POSIX path.
 * @param {String|null} [params.repoPath]  Engine-relative POSIX path (or `null` for non-Engine workspace apps).
 * @param {Boolean}  [params.isEngineSource=true]
 * @param {String}   params.source         File contents.
 * @param {String[]} [params.appNames=[]]
 * @returns {Object[]} Extracted class record(s) from this file.
 */
export function extractFileClasses({absPath, srcPath, repoPath = null, isEngineSource = true, source, appNames = []}) {
    const comments = [];
    let ast;

    try {
        ast = parse(source, {
            allowHashBang: true,
            ecmaVersion  : 'latest',
            locations    : true,
            onComment    : comments,
            sourceType   : 'module'
        })
    } catch {
        return []
    }

    // Build ES import map: local binding -> {className, repoPath}
    const importMap = new Map();
    for (const stmt of ast.body) {
        if (stmt.type !== 'ImportDeclaration') continue;
        const resolved = resolveImportBinding(srcPath, stmt.source?.value, appNames);
        if (!resolved) continue;

        for (const spec of stmt.specifiers) {
            if (spec.type === 'ImportDefaultSpecifier') {
                importMap.set(spec.local.name, resolved)
            }
        }
    }

    const classNodes = [];
    for (const stmt of ast.body) {
        if (stmt.type === 'ClassDeclaration') {
            classNodes.push({node: stmt, outerNode: stmt})
        } else if (stmt.type === 'ExportDefaultDeclaration' && stmt.declaration?.type === 'ClassDeclaration') {
            classNodes.push({node: stmt.declaration, outerNode: stmt})
        } else if (stmt.type === 'ExportNamedDeclaration' && stmt.declaration?.type === 'ClassDeclaration') {
            classNodes.push({node: stmt.declaration, outerNode: stmt})
        }
    }

    if (classNodes.length === 0) {
        return []
    }

    const derived          = deriveClassNameFromPath(srcPath, appNames),
          canonicalSrcPath = repoPath ?? (isEngineSource ? srcPath.replace(/^node_modules\/neo\.mjs\//, '') : srcPath),
          results          = [];

    // Pre-scan all standalone @event JSDoc comments in this file (both file-tail and inline inside methods)
    const eventComments = [];
    for (const comment of comments) {
        const parsed = parseJsdocComment(comment);
        if (parsed?.eventName) {
            eventComments.push(parsed)
        }
    }

    for (const {node: classNode, outerNode} of classNodes) {
        const classJsdoc = parseJsdocComment(findLeadingJsdoc(comments, outerNode.start, source)) || createEmptyJsdoc();
        if (classJsdoc.ignoreDocs) {
            continue
        }

        const diagnostics = [];

        let declaredClassName = null,
            declaredNtype     = null,
            declaredSingleton = Boolean(classJsdoc.singleton),
            isObservable      = false,
            additionalThemes  = [];

        const astMixinEntries = [],
              configs         = [],
              fields          = [],
              accessorMap     = new Map(),
              methods         = [],
              methodSpans     = [],
              fireSites       = new Map();

        // Scan static/instance fire() call sites inside the class body (diagnostic only)
        walkAst(classNode.body, sub => {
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

                if (!fireSites.has(evName)) {
                    fireSites.set(evName, [])
                }
                if (line !== null) {
                    fireSites.get(evName).push(line)
                }
            }
        });

        for (const element of classNode.body.body) {
            const elemJsdoc = parseJsdocComment(findLeadingJsdoc(comments, element.start, source)) || createEmptyJsdoc();
            if (elemJsdoc.ignoreDocs) continue;

            // 1. `static config = { ... }`
            if (
                element.type === 'PropertyDefinition' &&
                element.static &&
                !element.computed &&
                element.key?.type === 'Identifier' &&
                element.key.name === 'config' &&
                element.value?.type === 'ObjectExpression'
            ) {
                for (const prop of element.value.properties) {
                    if (prop.type !== 'Property') continue;
                    const {isPrivate, name: sourceKey} = readMemberKey(prop);
                    if (isPrivate || !sourceKey) continue;

                    const propJsdoc               = parseJsdocComment(findLeadingJsdoc(comments, prop.start, source)) || createEmptyJsdoc(),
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
                        // Neo.setupClass consumes static config.mixins via applyMixins() and deletes it from ctor.config;
                        // surface it strictly in the separate mixins list, never as an effective public config.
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
                        resolvedDefault = {
                            fromTag: true,
                            raw    : propJsdoc.defaultOverride,
                            state  : 'literal',
                            value  : propJsdoc.defaultOverride
                        }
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
                continue
            }

            // 2. Class fields (static or instance PropertyDefinition outside static config)
            if (element.type === 'PropertyDefinition') {
                const {isPrivate, name: fieldName} = readMemberKey(element);
                if (isPrivate || !fieldName) continue;

                if (element.static && fieldName === 'observable' && element.value?.type === 'Literal' && element.value.value === true) {
                    isObservable = true
                }

                if (element.static && fieldName === 'mixins' && element.value?.type === 'ArrayExpression') {
                    for (const item of element.value.elements) {
                        if (item?.type === 'Identifier' && importMap.has(item.name)) {
                            const binding = importMap.get(item.name);
                            astMixinEntries.push({classId: binding.className, source: binding.repoPath, symbol: item.name})
                        } else if (item?.type === 'Literal' && typeof item.value === 'string') {
                            astMixinEntries.push({classId: item.value, source: null, symbol: item.value})
                        }
                    }
                }

                if (elemJsdoc.memberName && elemJsdoc.memberName !== fieldName) {
                    diagnostics.push({
                        code     : 'nameMismatch',
                        declared : elemJsdoc.memberName,
                        line     : element.loc?.start?.line ?? null,
                        member   : fieldName,
                        message  : `@member names '${elemJsdoc.memberName}' on field '${fieldName}'`,
                        sourceKey: fieldName
                    })
                }

                const astDefault      = element.value ? evaluateStaticLiteral(element.value, source) : {raw: '', state: 'unresolved'};
                let   resolvedDefault = astDefault;
                if (astDefault.state === 'unresolved' && elemJsdoc.defaultOverride) {
                    resolvedDefault = {
                        fromTag: true,
                        raw    : elemJsdoc.defaultOverride,
                        state  : 'literal',
                        value  : elemJsdoc.defaultOverride
                    }
                }

                const prose = combineProse(elemJsdoc.summary, elemJsdoc.description);

                fields.push({
                    access         : elemJsdoc.access || 'public',
                    default        : resolvedDefault,
                    deprecated     : elemJsdoc.deprecated || false,
                    description    : prose,
                    descriptionHtml: prose ? marked.parse(prose).trim() : '',
                    kind           : element.static ? 'static-field' : 'field',
                    line           : element.loc?.start?.line ?? null,
                    name           : fieldName,
                    readOnly       : Boolean(elemJsdoc.readonly),
                    source         : {line: element.loc?.start?.line ?? null, path: canonicalSrcPath},
                    sourceKey      : fieldName,
                    static         : Boolean(element.static),
                    summary        : elemJsdoc.summary || '',
                    type           : elemJsdoc.memberType || ''
                });
                continue
            }

            // 3. Methods and paired get/set accessors
            if (element.type === 'MethodDefinition') {
                const {isPrivate, name: methodName} = readMemberKey(element);
                if (isPrivate || !methodName || methodName === 'constructor') continue;

                methodSpans.push({end: element.end, name: methodName, start: element.start});

                if (element.kind === 'get' || element.kind === 'set') {
                    if (elemJsdoc.memberName && elemJsdoc.memberName !== methodName) {
                        diagnostics.push({
                            code     : 'nameMismatch',
                            declared : elemJsdoc.memberName,
                            line     : element.loc?.start?.line ?? null,
                            member   : methodName,
                            message  : `@member names '${elemJsdoc.memberName}' on accessor '${methodName}'`,
                            sourceKey: methodName
                        })
                    }

                    const key      = `${element.static ? 'static:' : ''}${methodName}`,
                          existing = accessorMap.get(key) || {
                              access         : 'public',
                              deprecated     : false,
                              description    : '',
                              descriptionHtml: '',
                              hasGetter      : false,
                              hasSetter      : false,
                              line           : element.loc?.start?.line ?? null,
                              name           : methodName,
                              source         : {line: element.loc?.start?.line ?? null, path: canonicalSrcPath},
                              sourceKey      : methodName,
                              static         : Boolean(element.static),
                              summary        : '',
                              type           : ''
                          };

                    if (element.kind === 'get') {
                        existing.hasGetter   = true;
                        existing.line        = element.loc?.start?.line ?? existing.line;
                        existing.source.line = existing.line
                    } else {
                        existing.hasSetter = true
                    }

                    if (elemJsdoc.access) existing.access = elemJsdoc.access;
                    if (elemJsdoc.deprecated) existing.deprecated = elemJsdoc.deprecated;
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

                    accessorMap.set(key, existing);
                    continue
                }

                // Regular method
                const astParams = (element.value?.params || []).map((param, idx) => {
                    if (param.type === 'Identifier') return param.name;
                    if (param.type === 'AssignmentPattern' && param.left?.type === 'Identifier') return param.left.name;
                    if (param.type === 'RestElement' && param.argument?.type === 'Identifier') return `...${param.argument.name}`;
                    return `param${idx + 1}`
                });

                const params = elemJsdoc.params.length > 0
                    ? elemJsdoc.params.map(p => ({
                        defaultValue: p.defaultValue,
                        description : p.description,
                        name        : p.name,
                        optional    : p.optional,
                        type        : p.type
                    }))
                    : astParams.map(name => ({
                        defaultValue: null,
                        description : '',
                        name,
                        optional    : false,
                        type        : ''
                    }));

                const prose = combineProse(elemJsdoc.summary, elemJsdoc.description);

                methods.push({
                    access         : elemJsdoc.access || 'public',
                    async          : Boolean(element.value?.async),
                    default        : {state: 'not-applicable'},
                    deprecated     : elemJsdoc.deprecated || false,
                    description    : prose,
                    descriptionHtml: prose ? marked.parse(prose).trim() : '',
                    kind           : 'method',
                    line           : element.loc?.start?.line ?? null,
                    name           : methodName,
                    params,
                    returns        : elemJsdoc.returns ? [{description: elemJsdoc.returns.description, type: elemJsdoc.returns.type}] : [],
                    signature      : formatMethodSignature(methodName, element.value, source),
                    source         : {line: element.loc?.start?.line ?? null, path: canonicalSrcPath},
                    sourceKey      : methodName,
                    static         : Boolean(element.static),
                    summary        : elemJsdoc.summary || ''
                })
            }
        }

        const accessors = [...accessorMap.values()].map(acc => ({
            access         : acc.access,
            default        : {state: 'computed'},
            deprecated     : acc.deprecated,
            description    : acc.description,
            descriptionHtml: acc.descriptionHtml,
            kind           : 'getter',
            line           : acc.line,
            name           : acc.name,
            readOnly       : acc.hasGetter && !acc.hasSetter,
            source         : acc.source,
            sourceKey      : acc.sourceKey,
            static         : acc.static,
            summary        : acc.summary,
            type           : acc.type
        }));

        // Authored @event blocks in this file, tagged with inline-vs-file-tail provenance
        const authoredEventNames = new Set(),
              events             = [];

        for (const evDoc of eventComments) {
            if (authoredEventNames.has(evDoc.eventName)) continue;
            authoredEventNames.add(evDoc.eventName);

            const enclosingMethod = methodSpans.find(span => evDoc.startPos >= span.start && evDoc.endPos <= span.end),
                  prose           = combineProse(evDoc.summary, evDoc.description);

            events.push({
                access         : evDoc.access || 'public',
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

        const canonicalId = declaredClassName || classJsdoc.className || derived?.className || classNode.id?.name;
        if (!canonicalId) continue;

        let parent        = null,
            parentBinding = null;

        if (classNode.superClass?.type === 'Identifier') {
            const binding = importMap.get(classNode.superClass.name);
            if (binding) {
                parent        = binding.className;
                parentBinding = {source: binding.repoPath, symbol: classNode.superClass.name}
            } else {
                parent = classJsdoc.extends[0] || classNode.superClass.name
            }
        } else if (classJsdoc.extends[0]) {
            parent = classJsdoc.extends[0]
        }

        if (isObservable && !astMixinEntries.some(m => m.classId === 'Neo.core.Observable')) {
            astMixinEntries.push({classId: 'Neo.core.Observable', source: 'src/core/Observable.mjs', symbol: 'Observable'})
        }

        const uniqueMixins = [],
              seenMixins   = new Set();
        for (const entry of astMixinEntries) {
            if (!seenMixins.has(entry.classId)) {
                seenMixins.add(entry.classId);
                uniqueMixins.push(entry)
            }
        }

        const mixinIds = uniqueMixins.map(m => m.classId);

        for (const docMixin of classJsdoc.mixes) {
            if (mixinIds.length > 0 && !mixinIds.includes(docMixin)) {
                diagnostics.push({
                    astMixins: [...mixinIds],
                    code     : 'staleMixinAlias',
                    declared : docMixin,
                    line     : classJsdoc.line ?? classNode.loc?.start?.line ?? null,
                    message  : `@mixes '${docMixin}' does not match AST mixins [${mixinIds.join(', ')}]`
                })
            }
        }

        const dotIdx     = canonicalId.lastIndexOf('.'),
              shortName  = dotIdx > -1 ? canonicalId.slice(dotIdx + 1) : canonicalId,
              namespace  = dotIdx > -1 ? canonicalId.slice(0, dotIdx) : '',
              classProse = combineProse(classJsdoc.summary, classJsdoc.description);

        results.push({
            absPath,
            accessors,
            additionalThemeFiles: additionalThemes,
            configs,
            deprecated          : classJsdoc.deprecated || false,
            description         : classProse,
            descriptionHtml     : classProse ? marked.parse(classProse).trim() : '',
            diagnostics,
            endLine             : classNode.loc?.end?.line ?? null,
            events,
            fields,
            id                  : canonicalId,
            isEngineSource,
            line                : classNode.loc?.start?.line ?? null,
            methods,
            mixinEntries        : uniqueMixins,
            mixins              : mixinIds,
            name                : shortName,
            namespace,
            ntype               : declaredNtype,
            parent,
            parentBinding,
            repoPath            : repoPath ?? (isEngineSource ? canonicalSrcPath : null),
            root                : derived?.root || 'src',
            see                 : classJsdoc.see,
            singleton           : declaredSingleton,
            source              : canonicalSrcPath,
            srcPath,
            summary             : classJsdoc.summary || ''
        })
    }

    return results
}

/**
 * @summary Resolves inheritance chains (`parentState`, `ancestors`), `Neo.setupClass`-exact mixin
 * precedence, inherited reactivity, `overrides`, inherited `@event` blocks, lifecycle hooks, and
 * catalog-linked `typeReferences` across all extracted classes.
 * @param {Object[]} rawClasses
 * @returns {Map<String, Object>} Resolved per-class normalized manifests keyed by canonical `id`.
 */
export function resolveClassCatalog(rawClasses) {
    const byId = new Map();

    for (const cls of rawClasses) {
        byId.set(cls.id, cls)
    }

    const catalogIds = new Set(byId.keys()),
          resolved   = new Map();

    const getChainRootToLeaf = cls => {
        const chain = [],
              seen  = new Set();
        let current = cls;

        while (current && !seen.has(current.id)) {
            seen.add(current.id);
            chain.push(current);
            current = current.parent ? byId.get(current.parent) : null
        }

        return chain.reverse()
    };

    const decorateMember = member => {
        const out = {...member};
        if (typeof out.type === 'string' && out.type) {
            const refs = buildTypeReferences(out.type, catalogIds);
            if (refs.length > 0) out.typeReferences = refs
        }
        if (Array.isArray(out.params)) {
            out.params = out.params.map(p => {
                const refs = buildTypeReferences(p.type || '', catalogIds);
                return refs.length > 0 ? {...p, typeReferences: refs} : p
            })
        }
        if (Array.isArray(out.returns)) {
            out.returns = out.returns.map(r => {
                const refs = buildTypeReferences(r.type || '', catalogIds);
                return refs.length > 0 ? {...r, typeReferences: refs} : r
            })
        }
        if (Array.isArray(out.payload)) {
            out.payload = out.payload.map(p => {
                const refs = buildTypeReferences(p.type || '', catalogIds);
                return refs.length > 0 ? {...p, typeReferences: refs} : p
            })
        }
        return out
    };

    for (const cls of rawClasses) {
        const chain       = getChainRootToLeaf(cls),
              ancestors   = chain.slice(0, -1).reverse().map(c => c.id),
              parentState = !cls.parent ? 'root' : (byId.has(cls.parent) ? 'resolved' : 'external');

        const configMap   = new Map(),
              fieldMap    = new Map(),
              accessorMap = new Map(),
              methodMap   = new Map(),
              eventMap    = new Map(),
              allMixins   = new Map();

        // Merge config descriptors across inheritance/mixins using Neo.setupClass's last-defined-wins option merge
        // so subclass overrides without a new descriptor still preserve inherited merge/clone/isEqual behavior.
        const mergeDescriptors = (cur, prev) => {
            if (!prev && !cur) return null;
            if (!cur) {
                return {
                    mergeFrom: [...(prev.mergeFrom || [])],
                    options  : {...(prev.options || {})}
                }
            }
            if (!prev) {
                return {
                    mergeFrom: [...(cur.mergeFrom || [])],
                    options  : {...(cur.options || {})}
                }
            }
            const mergedFrom = new Map();
            for (const item of [...(prev.mergeFrom || []), ...(cur.mergeFrom || [])]) {
                mergedFrom.set((item.path || []).join('.'), item)
            }
            return {
                mergeFrom: [...mergedFrom.values()],
                options  : {...(prev.options || {}), ...(cur.options || {})}
            }
        };

        const applyMixinClass = (mixinEntry, installedOn) => {
            const mixinCls = byId.get(mixinEntry.classId);
            if (!mixinCls) return;

            if (!allMixins.has(mixinCls.id)) {
                allMixins.set(mixinCls.id, {
                    classId: mixinCls.id,
                    source : mixinEntry.source || mixinCls.source,
                    symbol : mixinEntry.symbol || mixinCls.name
                })
            }

            const stamp = (m, extra = {}) => ({
                ...m,
                declaringClass: mixinCls.id,
                id            : `${mixinCls.id}#${m.kind}/${m.name}`,
                installedOn,
                provenance    : {declaringClass: mixinCls.id, installedOn, via: 'mixin'},
                ...extra
            });

            for (const cfg of mixinCls.configs) {
                const prev = configMap.get(cfg.name);
                configMap.set(cfg.name, stamp(cfg, {
                    descriptor: mergeDescriptors(cfg.descriptor, prev?.descriptor),
                    overrides : prev ? prev.declaringClass : null,
                    reactive  : Boolean(cfg.declaresReactivity || prev?.reactive)
                }))
            }
            for (const fld of mixinCls.fields) {
                fieldMap.set(`${fld.static ? 'static:' : ''}${fld.name}`, stamp(fld))
            }
            for (const acc of mixinCls.accessors) {
                accessorMap.set(`${acc.static ? 'static:' : ''}${acc.name}`, stamp(acc))
            }
            for (const m of mixinCls.methods) {
                methodMap.set(`${m.static ? 'static:' : ''}${m.name}`, stamp(m))
            }
            for (const ev of mixinCls.events) {
                eventMap.set(ev.name, stamp(ev))
            }
        };

        for (const step of chain) {
            const via   = step.id === cls.id ? 'own' : 'extends',
                  stamp = (m, extra = {}) => ({
                      ...m,
                      declaringClass: step.id,
                      id            : `${step.id}#${m.kind}/${m.name}`,
                      provenance    : {declaringClass: step.id, via},
                      ...extra
                  });

            const mergeInherited = (m, prev) => ({
                access         : m.access === 'public' && prev?.access && prev.access !== 'public' ? prev.access : m.access,
                description    : m.description || prev?.description || '',
                descriptionHtml: m.descriptionHtml || prev?.descriptionHtml || '',
                overrides      : prev ? prev.declaringClass : null,
                summary        : m.summary || prev?.summary || ''
            });

            for (const cfg of step.configs) {
                const prev = configMap.get(cfg.name);
                configMap.set(cfg.name, stamp(cfg, {
                    ...mergeInherited(cfg, prev),
                    descriptor: mergeDescriptors(cfg.descriptor, prev?.descriptor),
                    reactive  : Boolean(cfg.declaresReactivity || prev?.reactive)
                }))
            }
            for (const fld of step.fields) {
                const key  = `${fld.static ? 'static:' : ''}${fld.name}`,
                      prev = fieldMap.get(key);
                fieldMap.set(key, stamp(fld, mergeInherited(fld, prev)))
            }
            for (const acc of step.accessors) {
                const key  = `${acc.static ? 'static:' : ''}${acc.name}`,
                      prev = accessorMap.get(key);
                accessorMap.set(key, stamp(acc, mergeInherited(acc, prev)))
            }
            for (const m of step.methods) {
                const key  = `${m.static ? 'static:' : ''}${m.name}`,
                      prev = methodMap.get(key);
                methodMap.set(key, stamp(m, mergeInherited(m, prev)))
            }
            for (const ev of step.events) {
                eventMap.set(ev.name, stamp(ev))
            }

            // Same-class mixins apply AFTER the class's own definitions (Neo.setupClass / applyMixins)
            for (const mixinEntry of step.mixinEntries) {
                applyMixinClass(mixinEntry, step.id)
            }
        }

        // Recompute lifecycle hooks across effective instance methods
        const effectiveInstanceMethods = new Set(
            [...methodMap.values()].filter(m => !m.static).map(m => m.name)
        );
        for (const cfg of configMap.values()) {
            if (!cfg.reactive) {
                cfg.hooks = [];
                continue
            }
            const pascal = cfg.name.charAt(0).toUpperCase() + cfg.name.slice(1),
                  hooks  = [];

            for (const prefix of ['beforeGet', 'beforeSet', 'afterSet']) {
                const candidate = `${prefix}${pascal}`;
                if (effectiveInstanceMethods.has(candidate)) {
                    hooks.push(candidate)
                }
            }
            cfg.hooks = hooks
        }

        const resolvedEventNames  = new Set(eventMap.keys()),
              filteredDiagnostics = cls.diagnostics.filter(diag =>
                  diag.code !== 'fireSiteWithoutAuthoredEvent' || !resolvedEventNames.has(diag.event)
              );

        const sortByName = (a, b) => a.name.localeCompare(b.name) || Number(a.static) - Number(b.static);

        const configs   = [...configMap.values()].map(decorateMember).sort(sortByName),
              fields    = [...fieldMap.values()].map(decorateMember).sort(sortByName),
              accessors = [...accessorMap.values()].map(decorateMember).sort(sortByName),
              methods   = [...methodMap.values()].map(decorateMember).sort(sortByName),
              events    = [...eventMap.values()].map(decorateMember).sort(sortByName);

        resolved.set(cls.id, {
            accessors,
            additionalThemeFiles: cls.additionalThemeFiles,
            ancestors,
            configs,
            deprecated          : cls.deprecated,
            description         : cls.description,
            descriptionHtml     : cls.descriptionHtml,
            diagnostics         : filteredDiagnostics,
            directMixins        : cls.mixinEntries.map(m => m.classId),
            endLine             : cls.endLine,
            events,
            fields,
            id                  : cls.id,
            isEngineSource      : cls.isEngineSource,
            line                : cls.line,
            members             : [...configs, ...fields, ...accessors, ...methods, ...events],
            methods,
            mixins              : [...allMixins.values()].sort((a, b) => a.classId.localeCompare(b.classId)),
            name                : cls.name,
            namespace           : cls.namespace,
            ntype               : cls.ntype,
            parent              : cls.parent,
            parentBinding       : cls.parentBinding,
            parentState,
            repoPath            : cls.repoPath,
            root                : cls.root,
            see                 : cls.see,
            singleton           : cls.singleton,
            source              : cls.source,
            srcPath             : cls.srcPath,
            summary             : cls.summary
        })
    }

    return resolved
}
