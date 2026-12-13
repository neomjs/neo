import fsSync                       from 'node:fs';
import path                         from 'node:path';
import {extractWorkspaceClasses}    from '../docs/referencePreview/build.mjs';
import {resolveClassCatalog}        from '../docs/referencePreview/extractor.mjs';
import {parseJsdocComment}          from '../docs/referencePreview/jsdocParser.mjs';
import {parseModule, readMemberKey} from '../docs/parser/index.mjs';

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
 * @summary Finds the leading JSDoc block comment immediately preceding `node`, returning its
 * parsed metadata and 1-based start/end line numbers (or `null` when none exists).
 * @param {String}   source
 * @param {Object[]} comments
 * @param {Object}   node
 * @returns {{jsdoc: Object, startLine: Number, endLine: Number}|null}
 */
function findLeadingJsdocBlock(source, comments, node) {
    for (let i = comments.length - 1; i >= 0; i--) {
        const comment = comments[i];
        if (comment.end > node.start) continue;

        const between = source.slice(comment.end, node.start);
        if (between.trim() !== '') return null;

        if (comment.type === 'Block' && comment.value.startsWith('*')) {
            return {
                endLine  : comment.loc.end.line,
                jsdoc    : parseJsdocComment(comment),
                startLine: comment.loc.start.line
            }
        }

        return null
    }

    return null
}

/**
 * @summary Indexes `static config` property declarations in one source file by 1-based line number.
 * @param {String} source
 * @returns {Map<Number, {key: String, leading: Object|null}>}
 */
function indexConfigPropertiesByLine(source) {
    const map = new Map();
    let ast, comments;

    try {
        ({ast, comments} = parseModule(source))
    } catch {
        return map
    }

    const visitClass = classNode => {
        for (const element of classNode.body?.body || []) {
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
                    map.set(line, {
                        key    : name,
                        leading: findLeadingJsdocBlock(source, comments, prop)
                    })
                }
            }
        }
    };

    for (const stmt of ast.body) {
        if (stmt.type === 'ClassDeclaration') {
            visitClass(stmt)
        } else if (
            (stmt.type === 'ExportDefaultDeclaration' || stmt.type === 'ExportNamedDeclaration') &&
            stmt.declaration?.type === 'ClassDeclaration'
        ) {
            visitClass(stmt.declaration)
        }
    }

    return map
}

/**
 * @summary Scans Engine and workspace classes natively via Acorn ASTs to find own reactive config
 * declarations (direct `foo_` or inherited reactive `foo`) whose leading JSDoc omits `@reactive`.
 * @param {Object}   [options={}]
 * @param {String}   [options.cwd=process.cwd()]
 * @param {String[]} [options.files]
 * @param {String[]} [options.appNames]
 * @param {Boolean}  [options.insideNeo]
 * @returns {Promise<Array<{className: String, configName: String, filePath: String, isDirectlyDefinedReactive: Boolean, line: Number, jsdocEndLine: Number|null}>>}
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

    const {rawClasses} = await extractWorkspaceClasses({
        appNames      : apps,
        cwd,
        excludePattern: DEFAULT_EXCLUDE,
        files         : globs,
        isEngine
    });

    const catalog    = resolveClassCatalog(rawClasses),
          fileCache  = new Map(),
          missing    = [],
          seenChecks = new Set();

    const getPropsByLine = absPath => {
        if (!fileCache.has(absPath)) {
            const source = fsSync.existsSync(absPath) ? fsSync.readFileSync(absPath, 'utf8') : '';
            fileCache.set(absPath, indexConfigPropertiesByLine(source))
        }
        return fileCache.get(absPath)
    };

    for (const cls of catalog.values()) {
        for (const member of cls.configs || []) {
            if (!member.reactive || member.provenance?.via !== 'own') continue;

            const relPath = member.source?.path,
                  line    = member.source?.line;
            if (!relPath || !line) continue;

            const absPath = path.resolve(cwd, relPath),
                  dedupe  = `${absPath}:${line}`;
            if (seenChecks.has(dedupe)) continue;
            seenChecks.add(dedupe);

            const propInfo = getPropsByLine(absPath).get(line);
            if (!propInfo) continue;

            if (!propInfo.leading?.jsdoc?.reactive) {
                const configName = member.sourceKey || propInfo.key;
                missing.push({
                    className                : cls.id,
                    configName,
                    filePath                 : absPath,
                    isDirectlyDefinedReactive: configName.endsWith('_'),
                    jsdocEndLine             : propInfo.leading?.endLine ?? null,
                    line
                })
            }
        }
    }

    return missing
}
