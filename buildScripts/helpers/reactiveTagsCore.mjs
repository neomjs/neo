import fsSync                              from 'node:fs';
import path                                from 'node:path';
import {extractWorkspaceClasses}           from '../docs/referencePreview/build.mjs';
import {resolveClassCatalog}               from '../docs/referencePreview/extractor.mjs';
import {parseJsdocComment}                 from '../docs/referencePreview/jsdocParser.mjs';
import {parseModule, readMemberKey, visit} from '../docs/parser/index.mjs';

/**
 * @module buildScripts/helpers/reactiveTagsCore
 * @summary Native Acorn AST scanner locating reactive `static config` properties missing `@reactive`
 * JSDoc tags across Engine and workspace classes without depending on retired `docs/output/all.json`.
 */

const DEFAULT_EXCLUDE = /(^|\/|\\)_|ai\/config\.mjs$|ai\/mcp\/server\/[^/]+\/config\.mjs$/;

/**
 * @summary Loads configured workspace app names from `myApps.json` (falling back to the template).
 * @param {String} cwd
 * @returns {String[]}
 */
export function loadConfiguredAppNames(cwd) {
    const candidates = [
        path.join(cwd, 'buildScripts/myApps.json'),
        path.join(cwd, 'buildScripts/webpack/json/myApps.json'),
        path.join(cwd, 'buildScripts/webpack/json/myApps.template.json')
    ];

    for (const filePath of candidates) {
        if (fsSync.existsSync(filePath)) {
            const data = JSON.parse(fsSync.readFileSync(filePath, 'utf8'));
            return (data?.apps || []).filter(name => name !== 'Docs')
        }
    }

    return []
}

/**
 * @summary Returns `true` when `relPath` refers to a writable workspace source file inside `cwd`
 * and outside installed `node_modules/` packages.
 * @param {String} cwd
 * @param {String} relPath
 * @returns {Boolean}
 */
function isWritableSourceFile(cwd, relPath) {
    if (!relPath || typeof relPath !== 'string') return false;

    const normalized = relPath.replace(/\\/g, '/');
    if (/(^|\/)node_modules(\/|$)/.test(normalized)) {
        return false
    }

    const absRoot = path.resolve(cwd),
          absFile = path.resolve(absRoot, relPath),
          rel     = path.relative(absRoot, absFile);

    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

/**
 * @summary Finds the leading JSDoc block comment immediately preceding `node`, returning its
 * parsed metadata, character span `[start, end]`, and 1-based start/end line numbers (or `null`
 * when none exists).
 * @param {String}   source
 * @param {Object[]} comments
 * @param {Object}   node
 * @returns {{jsdoc: Object, start: Number, end: Number, startLine: Number, endLine: Number}|null}
 */
function findLeadingJsdocBlock(source, comments, node) {
    for (let i = comments.length - 1; i >= 0; i--) {
        const comment = comments[i];
        if (comment.end > node.start) continue;

        const between = source.slice(comment.end, node.start);
        if (between.trim() !== '') return null;

        if (comment.type === 'Block' && comment.value.startsWith('*')) {
            return {
                end      : comment.end,
                endLine  : comment.loc.end.line,
                jsdoc    : parseJsdocComment(comment),
                start    : comment.start,
                startLine: comment.loc.start.line
            }
        }

        return null
    }

    return null
}

/**
 * @summary Indexes every `static config` property declaration in one source file with its owning
 * class line range, exact property key, character offsets, and leading JSDoc span.
 * @param {String} source
 * @returns {Array<{classEndLine: Number, classStartLine: Number, key: String, leading: Object|null, line: Number, propEnd: Number, propStart: Number}>}
 */
function indexConfigProperties(source) {
    const declarations = [];
    let ast, comments;

    try {
        ({ast, comments} = parseModule(source))
    } catch {
        return declarations
    }

    visit(ast, node => {
        if (node.type !== 'ClassDeclaration' && node.type !== 'ClassExpression') return;

        const classStartLine = node.loc?.start?.line ?? 0,
              classEndLine   = node.loc?.end?.line ?? 0;

        for (const element of node.body?.body || []) {
            if (
                element.type !== 'PropertyDefinition' ||
                !element.static ||
                element.computed ||
                element.key?.type !== 'Identifier' ||
                element.key.name !== 'config' ||
                element.value?.type !== 'ObjectExpression'
            ) continue;

            for (const prop of element.value.properties) {
                if (prop.type !== 'Property') continue;
                const {isPrivate, name} = readMemberKey(prop);
                if (isPrivate || !name) continue;

                const line = prop.loc?.start?.line;
                if (line) {
                    declarations.push({
                        classEndLine,
                        classStartLine,
                        key      : name,
                        leading  : findLeadingJsdocBlock(source, comments, prop),
                        line,
                        propEnd  : prop.end,
                        propStart: prop.start
                    })
                }
            }
        }
    });

    return declarations
}

/**
 * @summary Scans Engine and workspace classes natively via Acorn ASTs to find writable own reactive
 * config declarations (direct `foo_` or inherited reactive `foo`) whose leading JSDoc omits
 * `@reactive`. Installed `node_modules/neo.mjs` sources remain in the catalog for inheritance
 * resolution but are never returned as writable edit targets.
 * @param {Object}   [options={}]
 * @param {String}   [options.cwd=process.cwd()]
 * @param {String[]} [options.files]
 * @param {String[]} [options.appNames]
 * @param {Boolean}  [options.insideNeo]
 * @returns {Promise<Array<{className: String, configName: String, filePath: String, isDirectlyDefinedReactive: Boolean, jsdocEnd: Number|null, jsdocEndLine: Number|null, jsdocStart: Number|null, line: Number, propStart: Number}>>}
 */
export async function findMissingReactiveTags({
    cwd       = process.cwd(),
    files     = null,
    appNames  = null,
    insideNeo = null
} = {}) {
    const pkgPath   = path.join(cwd, 'package.json'),
          pkg       = fsSync.existsSync(pkgPath) ? JSON.parse(fsSync.readFileSync(pkgPath, 'utf8')) : {},
          isEngine  = insideNeo ?? Boolean(pkg?.name?.includes('neo.mjs')),
          neoPrefix = isEngine ? '' : 'node_modules/neo.mjs/',
          apps      = appNames ?? loadConfiguredAppNames(cwd),
          globs     = files || [
              `${neoPrefix}src/**/*.mjs`,
              `${neoPrefix}ai/**/*.mjs`,
              `${neoPrefix}docs/app/**/*.mjs`,
              ...apps.map(name => `apps/${name.toLowerCase()}/**/*.mjs`)
          ];

    const {rawClasses, resolvedList} = await extractWorkspaceClasses({
        appNames      : apps,
        cwd,
        excludePattern: DEFAULT_EXCLUDE,
        files         : globs,
        isEngine
    });

    const scannedFiles = new Set(resolvedList),
          catalog      = resolveClassCatalog(rawClasses),
          fileCache    = new Map(),
          missing      = [],
          seenChecks   = new Set();

    const getDeclarations = absPath => {
        if (!fileCache.has(absPath)) {
            const source = fsSync.existsSync(absPath) ? fsSync.readFileSync(absPath, 'utf8') : '';
            fileCache.set(absPath, indexConfigProperties(source))
        }
        return fileCache.get(absPath)
    };

    for (const cls of catalog.values()) {
        const scannedRelPath = cls.srcPath;
        if (!scannedRelPath || !scannedFiles.has(scannedRelPath)) continue;
        if (!isWritableSourceFile(cwd, scannedRelPath)) continue;

        const absPath = path.resolve(cwd, scannedRelPath),
              decls   = getDeclarations(absPath);

        for (const member of cls.configs || []) {
            if (!member.reactive || member.provenance?.via !== 'own') continue;

            const line       = member.source?.line,
                  configName = member.sourceKey || member.name;
            if (!line || !configName) continue;

            const propInfo = decls.find(decl =>
                decl.key === configName &&
                decl.line === line &&
                (!cls.line || (decl.classStartLine <= cls.line && cls.line <= decl.classEndLine))
            );
            if (!propInfo) continue;

            const dedupe = `${absPath}:${propInfo.propStart}`;
            if (seenChecks.has(dedupe)) continue;
            seenChecks.add(dedupe);

            if (!propInfo.leading?.jsdoc?.reactive) {
                missing.push({
                    className                : cls.id,
                    configName,
                    filePath                 : absPath,
                    isDirectlyDefinedReactive: configName.endsWith('_'),
                    jsdocEnd                 : propInfo.leading?.end ?? null,
                    jsdocEndLine             : propInfo.leading?.endLine ?? null,
                    jsdocStart               : propInfo.leading?.start ?? null,
                    line,
                    propStart                : propInfo.propStart
                })
            }
        }
    }

    return missing
}
