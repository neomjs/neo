import path     from 'node:path';
import {marked} from 'marked';
import {
    findAnnotatedModuleObjects,
    findDefineComponentCalls,
    parseModule,
    readMemberKey
} from '../parser/index.mjs';
import {buildClassHierarchy, resolveClassCatalog} from './catalogResolver.mjs';
import {
    buildTypeReferences,
    combineProse,
    createEmptyJsdoc,
    parseJsdocComment
} from './jsdocParser.mjs';
import {
    buildEvents,
    createClassRecord,
    deriveClassNameFromPath,
    evaluateStaticLiteral,
    extractConfigObject,
    extractMethodParams,
    extractObjectMembers,
    finalizeAccessors,
    formatMethodSignature,
    leadingJsdoc,
    optionalJsdocMeta,
    recordAccessor,
    resolveImportBinding,
    scanFireSites
} from './memberExtractors.mjs';

export {buildClassHierarchy, buildTypeReferences, deriveClassNameFromPath, parseJsdocComment, resolveClassCatalog};

/**
 * @module buildScripts/docs/referencePreview/extractor
 * @summary AST-canonical Neo.mjs API extractor orchestrating ES classes, `defineComponent(...)`
 * functional components, non-class `@class` singletons (`EffectManager`, `StringFromVnode`),
 * and `module:Neo` / `module:Neo.config` objects.
 */

/**
 * @summary Extracts raw structural + JSDoc class/module records from one `.mjs` source file.
 * @param {Object}      params
 * @param {String}      params.absPath
 * @param {String}      params.srcPath        Workspace-relative POSIX path.
 * @param {String|null} [params.repoPath]     Engine-relative POSIX path (or `null` for non-Engine workspace apps).
 * @param {Boolean}     [params.isEngineSource=true]
 * @param {String}      params.source         File contents.
 * @param {String[]}    [params.appNames=[]]
 * @param {Map}         [params.importCounts] Local name frequencies by resolved module path.
 * @param {Boolean}     [params.importsOnly] Skip class extraction for examples and other callers.
 * @returns {Object[]} Extracted class/module record(s) from this file.
 */
export function extractFileClasses({
    absPath, srcPath, repoPath = null, isEngineSource = true, source, appNames = [], importCounts, importsOnly
}) {
    let ast, comments;

    try {
        ({ast, comments} = parseModule(source))
    } catch {
        return []
    }

    const importMap = new Map();
    for (const stmt of ast.body) {
        if (stmt.type !== 'ImportDeclaration') continue;
        const resolved = resolveImportBinding(srcPath, stmt.source?.value, appNames);
        if (!resolved) continue;

        for (const spec of stmt.specifiers) {
            if (spec.type === 'ImportDefaultSpecifier') {
                const name = spec.local.name;

                importMap.set(name, resolved);

                if (importCounts) {
                    if (!importCounts.has(resolved.repoPath)) importCounts.set(resolved.repoPath, new Map());

                    const counts = importCounts.get(resolved.repoPath);

                    counts.set(name, (counts.get(name) || 0) + 1)
                }
            }
        }
    }

    if (importsOnly) return [];

    const derived          = deriveClassNameFromPath(srcPath, appNames),
          canonicalSrcPath = repoPath ?? (isEngineSource ? srcPath.replace(/^node_modules\/neo\.mjs\//, '') : srcPath),
          fileStem         = path.posix.basename(canonicalSrcPath, '.mjs'),
          results          = [];

    const eventComments = [];
    for (const comment of comments) {
        const parsed = parseJsdocComment(comment);
        if (parsed?.eventName) eventComments.push(parsed)
    }

    // 1. Standard ES ClassDeclarations
    const classNodes = [];
    for (const stmt of ast.body) {
        if (stmt.type === 'ClassDeclaration') {
            classNodes.push({exported: false, node: stmt, outerNode: stmt})
        } else if (stmt.type === 'ExportDefaultDeclaration' && stmt.declaration?.type === 'ClassDeclaration') {
            classNodes.push({exported: true, node: stmt.declaration, outerNode: stmt})
        } else if (stmt.type === 'ExportNamedDeclaration' && stmt.declaration?.type === 'ClassDeclaration') {
            classNodes.push({exported: true, node: stmt.declaration, outerNode: stmt})
        }
    }

    for (const {exported, node: classNode, outerNode} of classNodes) {
        const classJsdoc = leadingJsdoc(source, comments, outerNode);
        if (classJsdoc.ignoreDocs) continue;

        const diagnostics         = [],
              configs             = [],
              constructorExamples = [],
              fields              = [],
              accessorMap         = new Map(),
              methods             = [],
              methodSpans         = [],
              fireSites           = scanFireSites(classNode.body);

        let declaredClassName = null,
            declaredNtype     = null,
            declaredSingleton = Boolean(classJsdoc.singleton),
            isObservable      = false,
            additionalThemes  = [];

        const astMixinEntries = [];

        for (const element of classNode.body.body) {
            const elemJsdoc = leadingJsdoc(source, comments, element);
            if (elemJsdoc.ignoreDocs) continue;

            if (
                element.type === 'PropertyDefinition' &&
                element.static &&
                !element.computed &&
                element.key?.type === 'Identifier' &&
                element.key.name === 'config' &&
                element.value?.type === 'ObjectExpression'
            ) {
                const cfg = extractConfigObject({
                    canonicalSrcPath, comments, configNode: element.value, configs, diagnostics, importMap, source
                });
                if (cfg.declaredClassName) declaredClassName = cfg.declaredClassName;
                if (cfg.declaredNtype) declaredNtype = cfg.declaredNtype;
                if (cfg.declaredSingleton) declaredSingleton = true;
                if (cfg.additionalThemes.length > 0) additionalThemes = cfg.additionalThemes;
                astMixinEntries.push(...cfg.astMixinEntries);
                continue
            }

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
                    resolvedDefault = {fromTag: true, raw: elemJsdoc.defaultOverride, state: 'literal', value: elemJsdoc.defaultOverride}
                }

                const prose = combineProse(elemJsdoc.summary, elemJsdoc.description);

                fields.push({
                    access         : elemJsdoc.access || 'public',
                    ...optionalJsdocMeta(elemJsdoc),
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

            if (element.type === 'MethodDefinition') {
                const {isPrivate, name: methodName} = readMemberKey(element);
                if (isPrivate || !methodName) continue;

                if (methodName === 'constructor') {
                    if (elemJsdoc.examples.length > 0) {
                        constructorExamples.push(...elemJsdoc.examples)
                    }
                    continue
                }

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
                    recordAccessor({
                        accessorMap,
                        canonicalSrcPath,
                        elemJsdoc,
                        isStatic: Boolean(element.static),
                        kind    : element.kind,
                        line    : element.loc?.start?.line ?? null,
                        name    : methodName
                    });
                    continue
                }

                const prose = combineProse(elemJsdoc.summary, elemJsdoc.description);

                methods.push({
                    access: elemJsdoc.access || 'public',
                    async : Boolean(element.value?.async),
                    ...optionalJsdocMeta(elemJsdoc, true),
                    default        : {state: 'not-applicable'},
                    deprecated     : elemJsdoc.deprecated || false,
                    description    : prose,
                    descriptionHtml: prose ? marked.parse(prose).trim() : '',
                    kind           : 'method',
                    line           : element.loc?.start?.line ?? null,
                    name           : methodName,
                    params         : extractMethodParams(element.value, elemJsdoc),
                    returns        : elemJsdoc.returns ? [{description: elemJsdoc.returns.description, type: elemJsdoc.returns.type}] : [],
                    signature      : formatMethodSignature(methodName, element.value, source),
                    source         : {line: element.loc?.start?.line ?? null, path: canonicalSrcPath},
                    sourceKey      : methodName,
                    static         : Boolean(element.static),
                    summary        : elemJsdoc.summary || ''
                })
            }
        }

        // Skip unexported internal helper classes in multi-class files (e.g. `class DriveAbort extends Error`)
        if (classNodes.length > 1 && !declaredClassName && !classJsdoc.className && !exported && classNode.id?.name !== fileStem) {
            continue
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

        results.push(createClassRecord({
            absPath,
            accessors: finalizeAccessors(accessorMap),
            additionalThemes,
            canonicalId,
            canonicalSrcPath,
            classJsdoc,
            configs,
            constructorExamples,
            declaredNtype,
            declaredSingleton,
            derived,
            diagnostics,
            endLine  : classNode.loc?.end?.line ?? null,
            events   : buildEvents({canonicalSrcPath, diagnostics, eventComments, fireSites, methodSpans}),
            fields,
            isEngineSource,
            line     : classNode.loc?.start?.line ?? null,
            methods,
            parent,
            parentBinding,
            repoPath,
            srcPath,
            uniqueMixins
        }))
    }

    // 2. Functional `defineComponent(...)` components (Gap 1)
    for (const def of findDefineComponentCalls(ast, {srcPath})) {
        const classJsdoc = leadingJsdoc(source, comments, def.outerNode);
        if (classJsdoc.ignoreDocs) continue;

        const diagnostics = [],
              configs     = [],
              fields      = [],
              accessorMap = new Map(),
              methods     = [],
              methodSpans = [],
              fireSites   = scanFireSites(def.specNode);

        let declaredClassName = def.className,
            declaredNtype     = null,
            declaredSingleton = Boolean(classJsdoc.singleton),
            additionalThemes  = [];

        const astMixinEntries = [];

        if (def.configNode) {
            const cfg = extractConfigObject({
                canonicalSrcPath, comments, configNode: def.configNode, configs, diagnostics, importMap, source
            });
            if (cfg.declaredClassName) declaredClassName = cfg.declaredClassName;
            if (cfg.declaredNtype) declaredNtype = cfg.declaredNtype;
            if (cfg.declaredSingleton) declaredSingleton = true;
            if (cfg.additionalThemes.length > 0) additionalThemes = cfg.additionalThemes;
            astMixinEntries.push(...cfg.astMixinEntries)
        }

        extractObjectMembers({
            accessorMap, canonicalSrcPath, comments, fields, methods, methodSpans,
            objectNode: def.specNode, skipKeys: new Set(['config']), source
        });

        const canonicalId = declaredClassName || classJsdoc.className || derived?.className || def.bindingName;
        if (!canonicalId) continue;

        results.push(createClassRecord({
            absPath,
            accessors    : finalizeAccessors(accessorMap),
            additionalThemes,
            canonicalId,
            canonicalSrcPath,
            classJsdoc,
            configs,
            declaredNtype,
            declaredSingleton,
            derived,
            diagnostics,
            endLine      : def.callNode.loc?.end?.line ?? null,
            events       : buildEvents({canonicalSrcPath, diagnostics, eventComments, fireSites, methodSpans}),
            fields,
            isEngineSource,
            line         : def.callNode.loc?.start?.line ?? null,
            methods,
            parent       : classJsdoc.extends[0] || 'Neo.functional.component.Base',
            parentBinding: {source: 'src/functional/component/Base.mjs', symbol: 'defineComponent'},
            repoPath,
            srcPath,
            uniqueMixins : astMixinEntries
        }))
    }

    // 3. Non-class `@class` singletons (`EffectManager`, `StringFromVnode`), `module:Neo.config`, and `@module Neo` (Gap 2)
    if (results.length === 0) {
        for (const obj of findAnnotatedModuleObjects(ast, source, comments)) {
            const classJsdoc = parseJsdocComment(obj.comment) || createEmptyJsdoc();
            if (classJsdoc.ignoreDocs) continue;

            const diagnostics = [],
                  configs     = [],
                  fields      = [],
                  accessorMap = new Map(),
                  methods     = [],
                  methodSpans = [],
                  fireSites   = new Map();

            for (const objectNode of obj.objectNodes) {
                extractObjectMembers({
                    accessorMap, canonicalSrcPath, comments, fields, methods, methodSpans, objectNode, source
                })
            }

            if (obj.kind === 'module-config') {
                const seenKeys = new Set(fields.map(f => f.name));
                for (const comment of comments) {
                    const parsed = parseJsdocComment(comment);
                    if (!parsed?.docName?.startsWith('config.')) continue;
                    const key = parsed.docName.slice('config.'.length);
                    if (!key || seenKeys.has(key)) continue;
                    seenKeys.add(key);

                    const prose = combineProse(parsed.summary, parsed.description);
                    fields.push({
                        access : parsed.access || 'public',
                        ...optionalJsdocMeta(parsed),
                        default: parsed.defaultOverride
                            ? {fromTag: true, raw: parsed.defaultOverride, state: 'literal', value: parsed.defaultOverride}
                            : {raw: 'undefined', state: 'literal', value: null},
                        deprecated     : parsed.deprecated || false,
                        description    : prose,
                        descriptionHtml: prose ? marked.parse(prose).trim() : '',
                        kind           : 'field',
                        line           : parsed.line,
                        name           : key,
                        readOnly       : Boolean(parsed.readonly),
                        source         : {line: parsed.line, path: canonicalSrcPath},
                        sourceKey      : key,
                        static         : false,
                        summary        : parsed.summary || '',
                        type           : parsed.memberType || ''
                    })
                }
            }

            const canonicalId = obj.kind === 'module-config' ? 'Neo.config'
                              : obj.kind === 'module'        ? (classJsdoc.moduleName || 'Neo')
                              : (classJsdoc.className || derived?.className);

            if (!canonicalId) continue;

            results.push(createClassRecord({
                absPath,
                accessors        : finalizeAccessors(accessorMap),
                additionalThemes : [],
                canonicalId,
                canonicalSrcPath,
                classJsdoc,
                configs,
                declaredNtype    : null,
                declaredSingleton: true,
                derived,
                diagnostics,
                endLine          : obj.outerNode.loc?.end?.line ?? null,
                events           : buildEvents({canonicalSrcPath, diagnostics, eventComments, fireSites, methodSpans}),
                fields,
                isEngineSource,
                isModule         : obj.kind !== 'object-class',
                line             : obj.outerNode.loc?.start?.line ?? null,
                methods,
                parent           : classJsdoc.extends[0] || null,
                parentBinding    : null,
                repoPath,
                srcPath,
                uniqueMixins     : []
            }))
        }
    }

    return results
}
