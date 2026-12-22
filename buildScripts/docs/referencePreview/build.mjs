import fs     from 'node:fs/promises';
import fsSync from 'node:fs';
import path   from 'node:path';
import {buildClassHierarchy,
        extractFileClasses,
        resolveClassCatalog}   from './extractor.mjs';
import {collectEngineSourceFiles, resolveSourceRevision} from './sourceRevision.mjs';
import {buildPractice}                                   from './practice.mjs';
import {getThemeNamespace,
        getThemeSheetPath}     from '../../../src/util/Theme.mjs';

/**
 * @module buildScripts/docs/referencePreview/build
 * @summary Atomically generates the compact own-members-only API Reference manifest
 * (`docs/output/index.json`, `search.json`, `classes/<ClassName>.json`, `schemaVersion: 2`)
 * with verified Engine `sourceRevision` binding and a 25 MB output budget.
 */

export const SCHEMA_VERSION   = 2;
export const MAX_OUTPUT_BYTES = 25_000_000;

/**
 * @summary Attaches CSS custom-property theme hooks to each resolved class when `theme-hooks.json`
 * is present in the workspace or Engine resources directory.
 * @param {Object}      cls
 * @param {Object|null} themeHooksManifest
 * @returns {Array<{className: String, name: String, roles: String[], declaredIn: String[], readers: String[]}>}
 */
function resolveThemeHooksForClass(cls, themeHooksManifest) {
    if (!themeHooksManifest?.components) {
        return []
    }

    const sheetClasses = new Set([cls.id, ...(cls.ancestors || []), ...(cls.additionalThemeFiles || [])]),
          hooks        = new Map();

    for (const className of sheetClasses) {
        const file = getThemeSheetPath(getThemeNamespace(className));
        for (const hook of themeHooksManifest.components[file] || []) {
            if (!hooks.has(hook.name)) {
                hooks.set(hook.name, {
                    className,
                    declaredIn: hook.declaredIn || [],
                    file,
                    name      : hook.name,
                    readers   : hook.readers || [],
                    roles     : hook.roles || []
                })
            }
        }
    }

    return [...hooks.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * @summary Loads `resources/theme-hooks.json` (version 1) if present in `cwd` or `engineRoot`.
 * @param {String} cwd
 * @param {String} engineRoot
 * @returns {Object|null}
 */
function loadLocalThemeHooks(cwd, engineRoot) {
    const candidates = [
        path.join(cwd, 'resources/theme-hooks.json'),
        path.join(engineRoot, 'resources/theme-hooks.json')
    ];

    for (const file of candidates) {
        if (!fsSync.existsSync(file)) continue;
        try {
            const parsed = JSON.parse(fsSync.readFileSync(file, 'utf8'));
            if (parsed?.schemaVersion === 1) {
                return parsed
            }
        } catch {
            // Runtime reader also resolves theme-hooks.json lazily
        }
    }

    return null
}

const SKIPPABLE_FS_CODES = new Set(['EACCES', 'ELOOP', 'ENOENT', 'ENOTDIR', 'EPERM']);

/**
 * @summary Returns `true` when `realDir` equals or encloses any active ancestor directory on the current walk stack.
 * @param {Set<String>} ancestors
 * @param {String}      realDir
 * @returns {Boolean}
 */
function isAncestorPath(ancestors, realDir) {
    const prefix = realDir.endsWith(path.sep) ? realDir : `${realDir}${path.sep}`;

    for (const ancestor of ancestors) {
        if (ancestor === realDir || ancestor.startsWith(prefix)) {
            return true
        }
    }

    return false
}

/**
 * @summary Walks `<engineRoot>/examples` once via `fsSync.readdirSync` and maps lowercased POSIX
 * relative paths (`examples/<pkg>/<name>/index.html`) to their canonical on-disk casing.
 * Skips inaccessible/disappearing optional subtrees (`EACCES`/`EPERM`/`ENOENT`/`ENOTDIR`/`ELOOP`)
 * and blocks descent back into any ancestor path while preserving non-cyclic symlink aliases.
 * @param {String} engineRoot
 * @returns {Map<String, String>}
 */
export function collectCanonicalExampleIndex(engineRoot) {
    const index        = new Map(),
          examplesRoot = path.join(engineRoot, 'examples');

    let rootReal;
    try {
        if (!fsSync.statSync(examplesRoot).isDirectory()) {
            return index
        }
        rootReal = fsSync.realpathSync(examplesRoot)
    } catch (error) {
        if (SKIPPABLE_FS_CODES.has(error?.code)) {
            return index
        }
        throw error
    }

    const walk = (absDir, relPrefix, parentReal, ancestors) => {
        let entries;
        try {
            entries = fsSync.readdirSync(absDir, {withFileTypes: true})
                .sort((a, b) => a.name < b.name ? -1 : (a.name > b.name ? 1 : 0))
        } catch (error) {
            if (SKIPPABLE_FS_CODES.has(error?.code)) {
                return
            }
            throw error
        }

        for (const entry of entries) {
            if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;

            const full = path.join(absDir, entry.name),
                  rel  = `${relPrefix}/${entry.name}`;

            let isDir   = entry.isDirectory(),
                isFile  = entry.isFile(),
                realDir = null;

            if (entry.isSymbolicLink()) {
                try {
                    const stat = fsSync.statSync(full);
                    isDir  = stat.isDirectory();
                    isFile = stat.isFile();
                    if (isDir) {
                        realDir = fsSync.realpathSync(full)
                    }
                } catch (error) {
                    if (SKIPPABLE_FS_CODES.has(error?.code)) {
                        continue
                    }
                    throw error
                }
            } else if (isDir) {
                realDir = path.join(parentReal, entry.name)
            }

            if (isDir) {
                if (isAncestorPath(ancestors, realDir)) continue;
                ancestors.add(realDir);
                try {
                    walk(full, rel, realDir, ancestors)
                } finally {
                    ancestors.delete(realDir)
                }
            } else if (isFile && entry.name === 'index.html') {
                const key = rel.toLowerCase();
                if (!index.has(key)) {
                    index.set(key, rel)
                }
            }
        }
    };

    walk(examplesRoot, 'examples', rootReal, new Set([rootReal]));
    return index
}

/**
 * @summary Resolves a class's example link(s) from the canonical on-disk `examples/<pkg>/<name>/index.html` index.
 * @param {Object}              cls
 * @param {Map<String, String>} exampleIndex
 * @returns {Array<{title: String, path: String}>}
 */
export function resolveClassExamples(cls, exampleIndex) {
    if (!cls.isEngineSource || !cls.id.startsWith('Neo.') || !exampleIndex?.size) {
        return []
    }

    const parts     = cls.id.slice(4).split('.').map(p => p.toLowerCase()),
          canonical = exampleIndex.get(`examples/${parts.join('/')}/index.html`);

    return canonical ? [{path: canonical, title: cls.name}] : []
}

/**
 * @summary Atomically replaces `targetDir` with `stagingDir`, leaving zero stale files behind even
 * on reused workspaces (`A3`).
 * @param {String} stagingDir
 * @param {String} targetDir
 * @returns {Promise<void>}
 */
async function atomicSwapDirectory(stagingDir, targetDir) {
    const parent    = path.dirname(targetDir),
          backupDir = path.join(parent, `.docs-output-old-${process.pid}-${Date.now()}`);

    await fs.mkdir(parent, {recursive: true});

    let hadExisting = false;
    try {
        await fs.access(targetDir);
        hadExisting = true
    } catch {
        hadExisting = false
    }

    if (hadExisting) {
        await fs.rename(targetDir, backupDir)
    }

    try {
        await fs.rename(stagingDir, targetDir)
    } catch (error) {
        if (hadExisting) {
            await fs.rename(backupDir, targetDir).catch(() => {})
        }
        throw error
    }

    if (hadExisting) {
        await fs.rm(backupDir, {force: true, recursive: true})
    }
}

/**
 * @summary Recursively collects `.mjs` files under `dir`, skipping `dist/`, `docs/output/`, and dotfiles.
 * @param {String}   absDir
 * @param {String}   cwd
 * @param {Set<String>} out
 */
function walkMjsDir(absDir, cwd, out) {
    if (!fsSync.existsSync(absDir)) return;

    for (const entry of fsSync.readdirSync(absDir, {withFileTypes: true})) {
        if (entry.name.startsWith('.')) continue;

        const full = path.join(absDir, entry.name),
              rel  = path.relative(cwd, full).split(path.sep).join('/');

        if (rel === 'dist' || rel.startsWith('dist/') || rel.includes('/dist/') ||
            rel === 'docs/output' || rel.startsWith('docs/output/') || rel.includes('/docs/output/')) {
            continue
        }

        let isDir  = entry.isDirectory(),
            isFile = entry.isFile();

        if (entry.isSymbolicLink()) {
            try {
                const stat = fsSync.statSync(full);
                isDir  = stat.isDirectory();
                isFile = stat.isFile()
            } catch {
                continue
            }
        }

        if (isDir) {
            walkMjsDir(full, cwd, out)
        } else if (isFile && entry.name.endsWith('.mjs')) {
            out.add(rel)
        }
    }
}

/**
 * @summary Resolves sorted `.mjs` files matching the same source globs as `generate-docs-json`
 * without requiring external glob dependencies in consumer workspaces.
 * @param {String[]} globs
 * @param {String}   cwd
 * @param {RegExp}   excludePattern
 * @returns {Promise<String[]>}
 */
async function resolveSourceFiles(globs, cwd, excludePattern) {
    const out = new Set();

    for (const pattern of globs) {
        const normalized = pattern.split(path.sep).join('/');

        if (normalized.endsWith('/**/*.mjs')) {
            const rootDir = path.resolve(cwd, normalized.slice(0, -'/**/*.mjs'.length));
            walkMjsDir(rootDir, cwd, out)
        } else if (normalized.includes('*')) {
            for await (const match of fs.glob(normalized, {cwd})) {
                const rel = match.split(path.sep).join('/');
                if (rel.endsWith('.mjs') && !rel.includes('/dist/') && !rel.startsWith('dist/') &&
                    !rel.includes('/docs/output/') && !rel.startsWith('docs/output/')) {
                    out.add(rel)
                }
            }
        } else {
            const full = path.resolve(cwd, normalized);
            if (fsSync.existsSync(full) && fsSync.statSync(full).isFile()) {
                out.add(path.relative(cwd, full).split(path.sep).join('/'))
            }
        }
    }

    return [...out]
        .filter(file => !excludePattern || !excludePattern.test(file))
        .sort()
}

/**
 * @summary Extracts raw class records for every resolved `.mjs` file matching `globs`, skipping any
 * already-parsed paths in `skipFiles`.
 * @param {Object}        params
 * @param {String}        params.cwd
 * @param {String[]}      params.files
 * @param {RegExp}        params.excludePattern
 * @param {String[]}      [params.appNames=[]]
 * @param {Boolean}       params.isEngine
 * @param {Set<String>}   [params.skipFiles=null]
 * @returns {Promise<{rawClasses: Object[], resolvedList: String[]}>}
 */
export async function extractWorkspaceClasses({cwd, files, excludePattern, appNames = [], isEngine, skipFiles = null}) {
    const resolvedList = await resolveSourceFiles(files, cwd, excludePattern),
          rawClasses   = [];

    for (const relFile of resolvedList) {
        if (skipFiles && skipFiles.has(relFile)) continue;

        const absPath = path.resolve(cwd, relFile);
        let source;
        try {
            source = await fs.readFile(absPath, 'utf8')
        } catch {
            continue
        }

        const isEngineSource = isEngine || relFile.startsWith('node_modules/neo.mjs/'),
              repoPath       = isEngineSource ? relFile.replace(/^node_modules\/neo\.mjs\//, '') : null,
              extracted      = extractFileClasses({absPath, appNames, isEngineSource, repoPath, source, srcPath: relFile});

        for (const cls of extracted) {
            rawClasses.push(cls)
        }
    }

    return {rawClasses, resolvedList}
}

/**
 * @summary Generates the sorted `className -> superClassName | null` map natively from Acorn ASTs.
 * @param {Object}      [options={}]
 * @param {String}      [options.cwd=process.cwd()]
 * @param {String[]}    [options.files]
 * @param {RegExp}      [options.excludePattern]
 * @param {String[]}    [options.appNames=[]]
 * @param {Boolean}     [options.insideNeo]
 * @param {Object[]}    [options.existingClasses=[]] Pre-extracted raw classes to reuse without reparsing.
 * @param {Set<String>} [options.existingFiles=null] Workspace-relative paths already covered by `existingClasses`.
 * @returns {Promise<Object<String, String|null>>}
 */
export async function generateClassHierarchy({
    cwd             = process.cwd(),
    files           = null,
    excludePattern  = /(^|\/|\\)_|ai\/config\.mjs$|ai\/mcp\/server\/[^/]+\/config\.mjs$/,
    appNames        = [],
    insideNeo       = null,
    existingClasses = [],
    existingFiles   = null
} = {}) {
    const pkgPath   = path.join(cwd, 'package.json'),
          pkg       = fsSync.existsSync(pkgPath) ? JSON.parse(fsSync.readFileSync(pkgPath, 'utf8')) : {},
          isEngine  = insideNeo ?? Boolean(pkg?.name?.includes('neo.mjs')),
          neoPrefix = isEngine ? '' : 'node_modules/neo.mjs/',
          globs     = files || [`${neoPrefix}src/**/*.mjs`, `${neoPrefix}ai/**/*.mjs`, `${neoPrefix}docs/app/**/*.mjs`, ...(isEngine ? ['apps/**/*.mjs'] : [])];

    const {rawClasses} = await extractWorkspaceClasses({
        appNames, cwd, excludePattern, files: globs, isEngine, skipFiles: existingFiles
    });

    const catalog = resolveClassCatalog([...existingClasses, ...rawClasses]);
    return buildClassHierarchy(catalog)
}

/**
 * @summary Generates `docs/output/{index.json,search.json,classes/<ClassName>.json}` atomically.
 * @param {Object}   [options={}]
 * @param {String}   [options.cwd=process.cwd()]
 * @param {String[]} [options.files]               Glob patterns or explicit workspace-relative `.mjs` paths.
 * @param {RegExp}   [options.excludePattern]      Regex excluding `_` or machine-local overlay files.
 * @param {String[]} [options.appNames=[]]         Configured app names for `apps/<app>/` resolution.
 * @param {String}   [options.engineRoot]          Optional explicit Engine root override.
 * @param {Object}   [options.env=process.env]     Environment map for staged source-revision provenance.
 * @param {Function|Object|null} [options.extraFiles=null] Optional extra files (`{[relPath]: string}` or async factory `({rawClasses, resolvedFiles}) => ({...})`) staged atomically alongside the manifest.
 * @param {Boolean}  [options.includePractice=false] Validate lessons only for a complete reference build.
 * @param {Boolean}  [options.insideNeo]           Whether `cwd` is the Engine repository itself.
 * @param {Number}   [options.maxOutputBytes]      Maximum permitted total output size in bytes (defaults to `MAX_OUTPUT_BYTES`).
 * @param {String}   [options.outputDir]           Target directory (defaults to `<cwd>/docs/output`).
 * @param {Object}   [options.sourceRevision]      Optional pre-resolved revision binding (tests/overrides).
 * @param {Object}   [options.themeHooksManifest]  Optional pre-loaded theme hooks manifest.
 * @returns {Promise<{index: Object, classesDir: String, outputDir: String, fileCount: Number, classCount: Number, sourceRevision: Object, totalBytes: Number}>}
 */
export async function buildReferencePreview({
    cwd                = process.cwd(),
    files              = null,
    excludePattern     = /(^|\/|\\)_|ai\/config\.mjs$|ai\/mcp\/server\/[^/]+\/config\.mjs$/,
    appNames           = [],
    engineRoot         = null,
    env                = process.env,
    extraFiles         = null,
    includePractice    = false,
    insideNeo          = null,
    maxOutputBytes     = MAX_OUTPUT_BYTES,
    outputDir          = null,
    sourceRevision     = null,
    themeHooksManifest = null
} = {}) {
    const pkgPath      = path.join(cwd, 'package.json'),
          pkg          = fsSync.existsSync(pkgPath) ? JSON.parse(fsSync.readFileSync(pkgPath, 'utf8')) : {},
          isEngine     = insideNeo ?? Boolean(pkg?.name?.includes('neo.mjs')),
          neoPrefix    = isEngine ? '' : 'node_modules/neo.mjs/',
          resolvedRoot = path.resolve(engineRoot || path.resolve(cwd, isEngine ? '.' : 'node_modules/neo.mjs')),
          targetDir    = path.resolve(outputDir || path.join(cwd, 'docs/output')),
          globs        = files || [`${neoPrefix}src/**/*.mjs`, `${neoPrefix}ai/**/*.mjs`, `${neoPrefix}docs/app/**/*.mjs`];

    const {rawClasses, resolvedList} = await extractWorkspaceClasses({
        appNames, cwd, excludePattern, files: globs, isEngine
    });

    const catalog        = resolveClassCatalog(rawClasses),
          practice       = includePractice ? await buildPractice(resolvedRoot, catalog) : null,
          revision       = sourceRevision || resolveSourceRevision({cwd, engineRoot: resolvedRoot, env, insideNeo: isEngine}),
          coveredFiles   = revision.source === 'git-checkout' ? null : new Set(collectEngineSourceFiles(resolvedRoot)),
          themeHooks     = themeHooksManifest ?? loadLocalThemeHooks(cwd, resolvedRoot),
          exampleIndex   = collectCanonicalExampleIndex(resolvedRoot),
          sortedIds      = [...catalog.keys()].sort((a, b) => a.localeCompare(b)),
          stagingDir     = path.join(path.dirname(targetDir), `.docs-output-tmp-${process.pid}-${Date.now()}`),
          stagingClasses = path.join(stagingDir, 'classes');

    await fs.mkdir(stagingClasses, {recursive: true});

    const classEntries = [],
          searchRows   = [],
          totals       = {
              accessors  : 0,
              classes    : sortedIds.length,
              configs    : 0,
              diagnostics: 0,
              events     : 0,
              fields     : 0,
              methods    : 0
          };

    const kindToCode = {
        config        : 'c',
        event         : 'e',
        field         : 'f',
        getter        : 'g',
        method        : 'm',
        'static-field': 'sf'
    };

    try {
        const writeJobs  = [];
        let   totalBytes = 0;

        const queueJsonWrite = (relPath, payload) => {
            const json = JSON.stringify(payload);
            totalBytes += Buffer.byteLength(json, 'utf8');
            writeJobs.push(fs.writeFile(path.join(stagingDir, relPath), json, 'utf8'))
        };

        for (const id of sortedIds) {
            const cls          = catalog.get(id),
                  clsHooks     = resolveThemeHooksForClass(cls, themeHooks),
                  examples     = resolveClassExamples(cls, exampleIndex),
                  ownConfigs   = cls.configs.filter(m => m.provenance.via === 'own'),
                  ownFields    = cls.fields.filter(m => m.provenance.via === 'own'),
                  ownAccs      = cls.accessors.filter(m => m.provenance.via === 'own'),
                  ownMethods   = cls.methods.filter(m => m.provenance.via === 'own'),
                  ownEvents    = cls.events.filter(m => m.provenance.via === 'own'),
                  ownMembers   = [...ownConfigs, ...ownFields, ...ownAccs, ...ownMethods, ...ownEvents],
                  shardMembers = cls.ownMembers || ownMembers;

            totals.configs     += ownConfigs.length;
            totals.fields      += ownFields.length;
            totals.accessors   += ownAccs.length;
            totals.methods     += ownMethods.length;
            totals.events      += ownEvents.length;
            totals.diagnostics += cls.diagnostics.length;

            // Every Engine file linked from a non-git consumer/staged build must be covered by the verified digest;
            // otherwise mark the class unverified rather than emitting a verified link to unhashed bytes.
            const linkedPaths = [
                      cls.repoPath,
                      ...shardMembers.map(m => m.source?.path?.replace(/^node_modules\/neo\.mjs\//, ''))
                  ].filter(Boolean),
                  uncovered   = Boolean(
                      cls.isEngineSource &&
                      revision.status === 'verified' &&
                      coveredFiles &&
                      linkedPaths.some(rel => !coveredFiles.has(rel))
                  ),
                  clsRevision = uncovered
                      ? {...revision, commit: null, status: 'unverified'}
                      : revision;

            // Write each class's raw own declarations once (preserving declarations displaced by same-class
            // mixins and keeping standalone inheritance out of mixin shards, with no inherited copies,
            // no duplicate categorized arrays, no unread descriptionHtml, and no per-class themeHooks copy)
            // so docs/output stays well under the 25 MB GitHub Pages budget; the reader runs foldClassMembers() on demand.
            const compactOwnMembers                                                                                     = shardMembers.map(({descriptionHtml, ...member}) => member),
                  {accessors, configs, descriptionHtml, events, fields, members, methods, ownMembers: _own, ...clsMeta} = cls,
                  classFileRel                                                                                          = `classes/${id}.json`,
                  classPayload                                                                                          = {
                      schemaVersion : SCHEMA_VERSION,
                      sourceRevision: clsRevision,
                      revision      : clsRevision.status === 'verified' ? clsRevision.commit : null,
                      examples,
                      ...clsMeta,
                      members       : compactOwnMembers
                  };

            const classIdx = classEntries.length;
            classEntries.push({
                counts        : {
                    accessors : cls.accessors.length,
                    configs   : cls.configs.length,
                    events    : cls.events.length,
                    fields    : cls.fields.length,
                    methods   : cls.methods.length,
                    themeHooks: clsHooks.length
                },
                file          : classFileRel,
                id            : cls.id,
                isEngineSource: cls.isEngineSource,
                line          : cls.line,
                mixins        : cls.directMixins || cls.mixins.map(m => m.classId),
                name          : cls.name,
                namespace     : cls.namespace,
                ntype         : cls.ntype,
                parent        : cls.parent,
                parentState   : cls.parentState,
                repoPath      : cls.repoPath,
                root          : cls.root,
                singleton     : cls.singleton,
                source        : cls.source,
                summary       : cls.summary || (cls.description ? cls.description.split(/\n\s*\n/)[0].trim() : '')
            });

            // Own members go into lazy `search.json` as compact tuples:
            // [classIdx, kindCode, name, sourceKeyOrNull, accessCode ('p'|'r'|'v'), flags (1=reactive,2=static,4=readonly)]
            const accCode = a => a === 'protected' ? 'r' : (a === 'private' ? 'v' : 'p');
            for (const item of ownMembers) {
                const flags = (item.reactive ? 1 : 0) | (item.static ? 2 : 0) | (item.readOnly ? 4 : 0);
                searchRows.push([
                    classIdx,
                    kindToCode[item.kind] || item.kind,
                    item.name,
                    item.sourceKey !== item.name ? item.sourceKey : null,
                    accCode(item.access),
                    flags
                ])
            }

            queueJsonWrite(classFileRel, classPayload)
        }

        const indexPayload = {
            classes        : classEntries,
            counts         : totals,
            generatedAt    : new Date().toISOString(),
            schemaVersion  : SCHEMA_VERSION,
            searchIndexFile: 'search.json',
            sourceRevision : revision
        };

        const searchPayload = {
            entries      : searchRows,
            schemaVersion: SCHEMA_VERSION
        };

        if (practice) {
            indexPayload.practice = practice.binding;
            totalBytes += practice.bytes;
            writeJobs.push(fs.writeFile(path.join(stagingDir, 'practice.json'), practice.data, 'utf8'))
        }

        queueJsonWrite('index.json', indexPayload);
        queueJsonWrite('search.json', searchPayload);

        const resolvedFiles = new Set(resolvedList);

        if (extraFiles) {
            const extraMap = typeof extraFiles === 'function'
                ? await extraFiles({catalog, rawClasses, resolvedFiles})
                : extraFiles;

            for (const [relPath, content] of Object.entries(extraMap || {})) {
                const text = typeof content === 'string' ? content : JSON.stringify(content);
                totalBytes += Buffer.byteLength(text, 'utf8');
                writeJobs.push(fs.writeFile(path.join(stagingDir, relPath), text, 'utf8'))
            }
        }

        if (maxOutputBytes > 0 && totalBytes > maxOutputBytes) {
            throw new Error(
                `Reference docs output (${(totalBytes / 1_000_000).toFixed(2)} MB) exceeds the ${(maxOutputBytes / 1_000_000).toFixed(0)} MB budget`
            )
        }

        await Promise.all(writeJobs);
        await atomicSwapDirectory(stagingDir, targetDir);

        return {
            catalog,
            classCount       : sortedIds.length,
            classesDir       : path.join(targetDir, 'classes'),
            fileCount        : writeJobs.length,
            index            : indexPayload,
            outputDir        : targetDir,
            practiceOmissions: practice?.omitted || [],
            rawClasses,
            resolvedFiles,
            sourceRevision   : revision,
            totalBytes
        }
    } catch (error) {
        await fs.rm(stagingDir, {force: true, recursive: true}).catch(() => {});
        throw error
    }
}
