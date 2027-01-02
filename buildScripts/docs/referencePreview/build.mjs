import fs     from 'node:fs/promises';
import fsSync from 'node:fs';
import path   from 'node:path';
import {buildClassHierarchy,
        extractFileClasses,
        resolveClassCatalog}   from './extractor.mjs';
import {collectCanonicalExampleIndex, resolveExampleLinks} from './exampleLinks.mjs';
import {collectEngineSourceFiles, resolveSourceRevision}   from './sourceRevision.mjs';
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
 * @param {Map}           [params.importCounts] Default import frequencies for the reader.
 * @param {Boolean}       [params.importsOnly] Count bindings without adding classes.
 * @returns {Promise<{rawClasses: Object[], resolvedList: String[]}>}
 */
export async function extractWorkspaceClasses({
    cwd, files, excludePattern, appNames = [], isEngine, skipFiles = null, importCounts, importsOnly
}) {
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
              extracted      = extractFileClasses({
                  absPath, appNames, importCounts, importsOnly, isEngineSource, repoPath, source, srcPath: relFile
              });

        for (const cls of extracted) {
            rawClasses.push(cls)
        }
    }

    return {rawClasses, resolvedList}
}

/**
 * @summary Uses the most common default binding, breaking ties by name. Qualifies unused generic names.
 * @param {Object} cls
 * @param {Map} importCounts
 * @returns {String}
 */
function preferredImportName({name, namespace, repoPath, source}, importCounts) {
    const counts = importCounts.get(repoPath || source),
          parent = namespace?.split('.').at(-1);

    if (counts) return [...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b))[0][0];

    return parent && (name === 'Base' || name === 'Container') ? parent[0].toUpperCase() + parent.slice(1) + name : name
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
 * @param {Boolean} [options.includePractice=false] Validate lessons only for a complete reference build.
 * @param {Boolean}  [options.insideNeo]           Whether `cwd` is the Engine repository itself.
 * @param {Number}   [options.maxOutputBytes]      Maximum permitted total output size in bytes (defaults to `MAX_OUTPUT_BYTES`).
 * @param {String}   [options.outputDir]           Target directory (defaults to `<cwd>/docs/output`).
 * @param {Object}   [options.sourceRevision]      Optional pre-resolved revision binding (tests/overrides).
 * @param {Object}   [options.themeHooksManifest]  Optional pre-loaded theme hooks manifest.
 * @returns {Promise<{index: Object, classesDir: String, outputDir: String, fileCount: Number, classCount: Number, practiceOmissions: String[], sourceRevision: Object, totalBytes: Number}>}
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

    const importCounts               = new Map(),
          {rawClasses, resolvedList} = await extractWorkspaceClasses({
              appNames, cwd, excludePattern, files: globs, importCounts, isEngine
          });

    // Count callers outside the catalog too, including examples and _export modules.
    await extractWorkspaceClasses({
        appNames, cwd: resolvedRoot, importCounts, importsOnly: true, isEngine: true,
        files    : fsSync.globSync('{src,apps,docs,examples}/**/*.mjs', {
            cwd    : resolvedRoot,
            exclude: ['**/dist/**', 'docs/output/**', '**/node_modules/**']
        }),
        skipFiles: new Set(resolvedList.filter(file => file.startsWith(neoPrefix)).map(file => file.slice(neoPrefix.length)))
    });

    // The lightweight tag checker also imports this module, before a workspace adds its build tools.
    const catalog        = resolveClassCatalog(rawClasses),
          practice       = includePractice ? await (await import('./practice.mjs')).buildPractice(resolvedRoot, catalog) : null,
          revision       = sourceRevision || resolveSourceRevision({cwd, engineRoot: resolvedRoot, env, insideNeo: isEngine}),
          coveredFiles   = revision.source === 'git-checkout' ? null : new Set(collectEngineSourceFiles(resolvedRoot)),
          themeHooks     = themeHooksManifest ?? loadLocalThemeHooks(cwd, resolvedRoot),
          exampleIndex   = collectCanonicalExampleIndex(resolvedRoot),
          exampleLinks   = resolveExampleLinks(catalog, exampleIndex, resolvedRoot),
          sortedIds      = [...catalog.keys()].sort((a, b) => a.localeCompare(b)),
          stagingDir     = path.join(path.dirname(targetDir), `.docs-output-tmp-${process.pid}-${Date.now()}`),
          stagingClasses = path.join(stagingDir, 'classes');

    await fs.mkdir(stagingClasses, {recursive: true});

    const classEntries = [],
          counts       = {},
          searchRows   = [];

    const kindToCode = {
        config        : 'c',
        event         : 'e',
        field         : 'f',
        getter        : 'g',
        method        : 'm',
        'static-field': 'sf'
    };

    try {
        const stagedFiles = [];
        let   totalBytes  = 0;

        /**
         * @summary Stages a serialized payload and adds its byte length to `totalBytes` without
         * starting the write, so the budget check rejects oversized output before any file exists.
         * @param {String} relPath
         * @param {Object} payload
         */
        const stageJsonWrite = (relPath, payload) => {
            const json = JSON.stringify(payload);
            totalBytes += Buffer.byteLength(json, 'utf8');
            stagedFiles.push({json, relPath})
        };

        for (const id of sortedIds) {
            const cls          = catalog.get(id),
                  clsHooks     = resolveThemeHooksForClass(cls, themeHooks),
                  examples     = exampleLinks.get(id) ?? [],
                  ownConfigs   = cls.configs.filter(m => m.provenance.via === 'own'),
                  ownFields    = cls.fields.filter(m => m.provenance.via === 'own'),
                  ownAccs      = cls.accessors.filter(m => m.provenance.via === 'own'),
                  ownMethods   = cls.methods.filter(m => m.provenance.via === 'own'),
                  ownEvents    = cls.events.filter(m => m.provenance.via === 'own'),
                  ownMembers   = [...ownConfigs, ...ownFields, ...ownAccs, ...ownMethods, ...ownEvents],
                  shardMembers = cls.ownMembers || ownMembers;

            // One set of totals per origin, so the reader adds up exactly the classes it lists
            const totals = counts[cls.isEngineSource ? cls.root : 'workspace'] ??= {
                accessors: 0, classes: 0, configs: 0, diagnostics: 0, events: 0, fields: 0, methods: 0
            };

            totals.classes++;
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
            const compactOwnMembers                                                                                     = shardMembers.map(({deprecated, descriptionHtml, ...member}) => deprecated ? {...member, deprecated} : member),
                  {accessors, configs, descriptionHtml, events, fields, members, methods, ownMembers: _own, ...clsMeta} = cls,
                  classFileRel                                                                                          = `classes/${id}.json`,
                  classPayload                                                                                          = {
                      schemaVersion : SCHEMA_VERSION,
                      sourceRevision: clsRevision,
                      revision      : clsRevision.status === 'verified' ? clsRevision.commit : null,
                      examples,
                      ...clsMeta,
                      importName: preferredImportName(cls, importCounts),
                      members   : compactOwnMembers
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

            stageJsonWrite(classFileRel, classPayload)
        }

        const indexPayload = {
            classes        : classEntries,
            counts,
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
            stagedFiles.push({json: practice.data, relPath: 'practice.json'})
        }

        stageJsonWrite('index.json', indexPayload);
        stageJsonWrite('search.json', searchPayload);

        const resolvedFiles = new Set(resolvedList);

        if (extraFiles) {
            const extraMap = typeof extraFiles === 'function'
                ? await extraFiles({catalog, rawClasses, resolvedFiles})
                : extraFiles;

            for (const [relPath, content] of Object.entries(extraMap || {})) {
                const text = typeof content === 'string' ? content : JSON.stringify(content);
                totalBytes += Buffer.byteLength(text, 'utf8');
                stagedFiles.push({json: text, relPath})
            }
        }

        if (maxOutputBytes > 0 && totalBytes > maxOutputBytes) {
            throw new Error(
                `Reference docs output (${(totalBytes / 1_000_000).toFixed(2)} MB) exceeds the ${(maxOutputBytes / 1_000_000).toFixed(0)} MB budget`
            )
        }

        // Every write starts only after the budget check and is observed to settlement, so a rejected
        // write can no longer race the staging cleanup below as an unhandled rejection (nor leave a
        // sibling still writing into the directory it removes), and the first failure keeps its
        // original error.
        const settled = await Promise.allSettled(stagedFiles.map(({json, relPath}) =>
            fs.writeFile(path.join(stagingDir, relPath), json, 'utf8'))),
              failure = settled.find(({status}) => status === 'rejected');

        if (failure) {
            throw failure.reason
        }

        await atomicSwapDirectory(stagingDir, targetDir);

        return {
            catalog,
            classCount       : sortedIds.length,
            classesDir       : path.join(targetDir, 'classes'),
            fileCount        : stagedFiles.length,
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
