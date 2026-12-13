import fs                           from 'fs-extra';
import {parse, writeJSON}           from './docletPipeline/index.mjs';
import {publishedMemberDefault}     from './docletPipeline/memberDefaults.mjs';
import {buildReferencePreview}      from './referencePreview/build.mjs';
import {marked}                     from 'marked';
import path                         from 'path';
import {getNamespace, setNamespace} from './namespaceTree.mjs';

console.log('Starting JSDoc documentation generation...');
const totalStartTime = new Date();

const __dirname   = path.resolve(),
      cwd         = process.cwd(),
      requireJson = path => JSON.parse(fs.readFileSync((path))),
      packageJson = requireJson(path.resolve(cwd, 'package.json')),
      insideNeo   = packageJson.name.includes('neo.mjs'),
      neoPath     = insideNeo ? '' : 'node_modules/neo.mjs/',
      appNames    = [],
      options     = {
          access        : 'all',
          files         : [`${neoPath}src/**/*.mjs`, `${neoPath}ai/**/*.mjs`, `${neoPath}docs/app/**/*.mjs`],
          includePattern: ".+\\.(m)js(doc)?$",
          // Underscore-prefixed paths, plus the gitignored machine-local config overlays
          // (ai/config.mjs + ai/mcp/server/*/config.mjs): their canonical doc source is the
          // tracked config.template.mjs sibling, which IS parsed — parsing the overlay too
          // double-documents identical content and couples the build to per-machine state.
          excludePattern: "(^|\\/|\\\\)_|ai\\/config\\.mjs$|ai\\/mcp\\/server\\/[^\\/]+\\/config\\.mjs$",
          recurse       : true,
          undocumented  : false
      };

let appJsonPath = path.resolve(cwd, 'buildScripts/myApps.json'),
    appJson;

if (fs.existsSync(appJsonPath)) {
    appJson = requireJson(appJsonPath);
} else {
    appJsonPath = path.resolve(__dirname, 'buildScripts/webpack/json/myApps.json');

    if (fs.existsSync(appJsonPath)) {
        appJson = requireJson(appJsonPath);
    } else {
        appJson = requireJson(path.resolve(__dirname, 'buildScripts/webpack/json/myApps.template.json'));
    }
}

appJson?.apps.forEach(key => {
    if (key !== 'Docs') { // the docs app is automatically included
        appNames.push(key);
        options.files.push(`apps/${key.toLowerCase()}/**/*.mjs`);
    }
});

// Optimized namespace builder using plain objects instead of globalThis
function createNamespaceTree(names) {
    names = Array.isArray(names) ? names : names.split('.');

    const root    = {};
    let   current = root;

    for (const name of names) {
        if (!current[name]) {
            current[name] = {};
        }
        current = current[name];
    }

    return root;
}

let neoStructure = [{
    className: null,
    id       : 1,
    isLeaf   : false,
    name     : "src",
    path     : "",
    parentId : null,
    singleton: false
}, {
    className: null,
    collapsed: true,
    id       : 2,
    isLeaf   : false,
    name     : "apps",
    path     : "",
    parentId : null,
    singleton: false
}];

let neoStructureId = 2;

// Pre-index docs for O(1) lookups
function indexDocs(docs) {
    const byClassName = new Map();
    const appNamesSet = new Set(appNames);

    for (const doc of docs) {
        if ((doc.$kind === 'class' || doc.$kind === 'module') && doc.neoClassName) {
            byClassName.set(doc.neoClassName, doc);
        }
    }

    return { byClassName, appNamesSet };
}

/** @summary Builds navigation records with source URLs shared by the generated member doclets. */
function generateStructure(namespaceTree, target, parentId, docIndex) {
    const namespace = getNamespace(namespaceTree, target);

    if (!namespace) {
        console.log('Missing namespace:', target);
        return;
    }

    const entries = Object.entries(namespace);

    for (const [key, value] of entries) {
        const id        = ++neoStructureId;
        const isLeaf    = Object.keys(value).length === 0;
        let   className = null;
        let   singleton = false;
        let   srcPath   = null;
        let   path      = '';
        let   hasMatch  = false;

        // Check app names
        for (const appName of appNames) {
            if (target.indexOf(appName + 'Empty.') === 0) {
                path = target.substr(appName.length * 2 + 6);
                className = isLeaf ? appName + (path ? path + '.' : '.') + key : null;
                hasMatch = true;
                break;
            }
        }

        if (!hasMatch) {
            if (target.indexOf('DocsEmpty.') === 0) {
                path = target.substr(15);
                className = isLeaf ? 'Docs.app.' + (path ? path + '.' : '') + key : null;
            } else {
                path = target.substr(target.indexOf('NeoEmpty.') === 0 ? 9 : 8);
                className = isLeaf ? 'Neo.' + (path ? path + '.' : '') + key : null;
                className = className === 'Neo.Neo' ? 'Neo' : className;
            }
        }

        if (isLeaf && className) {
            const docItem = docIndex.byClassName.get(className);

            if (docItem) {
                srcPath = docItem.meta.srcPath;

                // Check for singleton tag
                if (docItem.tags) {
                    singleton = docItem.tags.some(tag => tag.title === 'singleton');
                }
            }
        }

        neoStructure.push({
            className,
            collapsed: appNames.includes(key) || key === 'Docs',
            id,
            isLeaf,
            name     : key,
            path,
            parentId,
            singleton,
            srcPath
        });

        generateStructure(namespaceTree, target + '.' + key, id, docIndex);
    }
}

// Cache for path processing to avoid repeated regex operations
const pathCache = new Map();

function processPath(itemPath, filename, appNames) {
    const cacheKey = itemPath + '|' + filename;
    if (pathCache.has(cacheKey)) {
        return pathCache.get(cacheKey);
    }

    let path  = itemPath.replace(/\\/g, '/'); // sync windows paths to macOS
    let index = path.indexOf('/ai/');

    if (index > -1) {
        path = 'ai.' + path.substr(index + 4) + '.';
    } else if (path.endsWith('/ai')) {
        path = 'ai.';
    } else {
        index = path.indexOf('/src/');

        if (index > -1) {
            path = path.substr(index + 5) + '.';
        } else {
            index = path.indexOf('/src');

            if (index > -1) {
                path = path.substr(index + 4); // top level files
            } else {
                index = path.indexOf('/apps/');

                if (index > -1) {
                    for (const appName of appNames) {
                        const lAppName = appName.toLowerCase();
                        let   pathLen  = path.lastIndexOf('/' + lAppName);

                        if (pathLen !== -1) {
                            // top level files
                            if (pathLen === path.length - appName.length - 1) {
                                path = appName + path.substr(index + appName.length + 6) + '.';
                                break;
                            } else {
                                pathLen = path.indexOf(lAppName + '/');

                                if (pathLen > -1) {
                                    path = appName + path.substr(index + appName.length + 6) + '.';
                                    break;
                                }
                            }
                        }
                    }
                } else {
                    index = path.indexOf('/docs/');

                    if (index > -1) {
                        path = 'Docs.' + path.substr(index + 10) + '.';
                    }
                }
            }
        }
    }

    path = path.replace(/\//g, '.');
    const result = path + filename;
    pathCache.set(cacheKey, result);
    return result;
}

console.log('Start default doclet parsing.');
const startDateDefault = new Date();

parse(options)
    .then(async function (docs) {
        console.log('Default doclet parsing done.');
        const processTimeDefault = (Math.round((new Date - startDateDefault) * 100) / 100000).toFixed(2);
        console.log(`default doclet parsing time: ${processTimeDefault}s`);

        const startDate = new Date();

        // Create namespace trees
        const neoTree  = {};
        const docsTree = {};
        const appTrees = {};
        appNames.forEach(name => appTrees[name] = {});

        const structure      = {};
        const classHierarchy = {};
        const fileNamespaces = {};

        // Single pass through docs - do everything at once
        for (let i = 0; i < docs.length; i++) {
            const item = docs[i];

            // Check for @ignoreDocs tag
            if (item.tags && item.tags.some(tag => tag.title === 'ignoredocs')) {
                continue;
            }

            docs[i].id = i + 1;

            // Docs serves source relative to the project root, regardless of checkout or package name.
            item.meta.srcPath = path.relative(cwd, path.resolve(item.meta.path, item.meta.filename)).split(path.sep).join('/');

            const filename = item.meta.filename.substr(0, item.meta.filename.lastIndexOf('.'));
            const fullPath = processPath(item.meta.path, filename, appNames);

            structure[fullPath] = true;

            // Determine which tree this belongs to
            let hasMatch     = false;
            let neoClassName = '';

            for (const appName of appNames) {
                if (fullPath.indexOf(appName + '.') === 0) {
                    setNamespace(appTrees[appName], appName + 'Empty.' + fullPath, {});
                    neoClassName = fullPath;
                    hasMatch = true;
                    break;
                }
            }

            if (!hasMatch) {
                if (fullPath.indexOf('Docs') === 0) {
                    setNamespace(docsTree, 'DocsEmpty.' + fullPath, {});
                    neoClassName = 'Docs.app' + fullPath.substr(4);
                } else {
                    neoClassName = fullPath === 'Neo' ? fullPath : 'Neo.' + fullPath;
                    setNamespace(neoTree, 'NeoEmpty.' + fullPath, {});
                }
            }

            item.neoClassName = neoClassName;

            // Get/create namespace for classData
            let namespace;
            if (neoClassName === 'Neo') {
                namespace = getNamespace(neoTree, 'Neo.Neo') || {};
                setNamespace(neoTree, 'Neo.Neo', namespace);
            } else {
                if (hasMatch) {
                    const appName = appNames.find(name => fullPath.indexOf(name + '.') === 0);
                    namespace = getNamespace(appTrees[appName], neoClassName) || {};
                    setNamespace(appTrees[appName], neoClassName, namespace);
                } else if (fullPath.indexOf('Docs') === 0) {
                    namespace = getNamespace(docsTree, neoClassName) || {};
                    setNamespace(docsTree, neoClassName, namespace);
                } else {
                    namespace = getNamespace(neoTree, neoClassName) || {};
                    setNamespace(neoTree, neoClassName, namespace);
                }
            }

            namespace.classData = namespace.classData || [];
            namespace.classData.push(item);

            // Store for later file writing
            fileNamespaces[fullPath] = namespace;

            // Parse markdown descriptions. JSDoc gives the prose after a leading `@summary` to `summary`
            // (CODING_GUIDELINES 18), so the description the Docs app renders starts with it, and the index the
            // app downloads drops the raw copy.
            const prose = [item.summary, item.description].filter(Boolean).join('\n\n');

            if (prose) {
                item.description = marked.parse(prose);
            }

            delete item.summary;

            item.params?.forEach(param => {
                if (param.description) {
                    param.description = marked.parse(param.description);
                }
            });

            // Handle member-specific logic
            if (item.kind === 'member') {
                if (item.comment) {
                    item.meta.lineno += item.comment.split('\n').length;
                }

                item.defaultvalue = publishedMemberDefault(item);
            }

            if (item.memberof === 'module:Neo.config') {
                item.name = 'config.' + item.name;
            }

            // Build class hierarchy in same pass
            if (item.$kind === 'class' && item.neoClassName && item.neoClassName !== 'Neo') {
                const parentClass = item.augments?.length > 0 ? item.augments[0] : null;
                classHierarchy[item.neoClassName] = parentClass;
            }
        }

        // Write all.json
        await writeJSON({
            path  : './docs/output/all.json',
            indent: 0,
            force : true
        }, docs);

        // Write individual files
        const writePromises = [];
        for (const [key, namespace] of Object.entries(fileNamespaces)) {
            const firstChar = key.charAt(0);
            let   filePath  = key.replace(/\./g, '/');

            if (firstChar === firstChar.toUpperCase() && key.includes('.')) {
                filePath = 'apps/' + filePath + '.json';
            } else {
                filePath = 'src/' + filePath + '.json';
            }

            writePromises.push(
                writeJSON({
                    path  : './docs/output/' + filePath,
                    indent: 0,
                    force : true
                }, namespace)
            );
        }

        // Index docs for structure generation
        const docIndex = indexDocs(docs);

        // Generate structures
        generateStructure(neoTree, 'NeoEmpty', 1, docIndex);
        generateStructure(docsTree, 'DocsEmpty', 2, docIndex);

        appNames.forEach(key => {
            generateStructure(appTrees[key], key + 'Empty', 2, docIndex);
        });

        // Sort and write class hierarchy
        const sortedKeys = Object.keys(classHierarchy).sort();

        // Convert to JSON object for structured access
        const hierarchyJson = {};
        sortedKeys.forEach(key => {
            hierarchyJson[key] = classHierarchy[key] || null;
        });

        writePromises.push(
            // One key per line, not one line. Keys are already sorted above, so disjoint
            // additions land at different offsets and git can 3-way merge them; at indent 0 every
            // class-adding PR pair conflicts on this file with no semantic disagreement, and the
            // only correct resolution for a generated artifact is to regenerate it. Whitespace is
            // safe to change: the Knowledge Base hashes the PARSED `extends` value, never these
            // bytes (neo-agent-brain `DatabaseService#createContentHash`).
            writeJSON({
                path  : './docs/output/class-hierarchy.json',
                indent: 1,
                force : true
            }, hierarchyJson)
        );

        // Filter out leaf nodes with null srcPath
        neoStructure = neoStructure.filter(item => !item.isLeaf || item.srcPath !== null);

        // Prune empty folders
        let changed = true;
        while (changed) {
            changed = false;
            const parentIds     = new Set(neoStructure.map(item => item.parentId));
            const initialLength = neoStructure.length;

            neoStructure = neoStructure.filter(item => {
                if (item.isLeaf) return true;
                // Keep items that are parents of existing nodes
                if (parentIds.has(item.id)) return true;
                return false;
            });

            if (neoStructure.length !== initialLength) changed = true;
        }

        // Sort structure
        neoStructure.sort(function (a, b) {
            const nameA = a.name || '';
            const nameB = b.name || '';

            if (nameA[0] === nameA[0].toLocaleLowerCase() && nameB[0] === nameB[0].toLocaleLowerCase() ||
                nameA[0] === nameA[0].toLocaleUpperCase() && nameB[0] === nameB[0].toLocaleUpperCase()) {
                return nameA.localeCompare(nameB);
            }
            if (nameA[0] === nameA[0].toLocaleLowerCase()) {
                return -1;
            }
            return 1;
        });

        writePromises.push(
            writeJSON({
                path  : './docs/output/structure.json',
                indent: 0,
                force : true
            }, neoStructure)
        );

        // Atomically rebuild the normalized Option E API reference preview manifest
        // alongside legacy outputs so stale preview indexes/class JSONs never survive a rebuild.
        writePromises.push(
            buildReferencePreview({
                appNames,
                cwd,
                excludePattern: new RegExp(options.excludePattern),
                files         : options.files,
                insideNeo,
                outputDir     : path.resolve(cwd, 'docs/output/reference-preview')
            }).then(result => {
                const sizeMb = (result.totalBytes / 1_000_000).toFixed(2);
                console.log(`Generated docs/output/reference-preview (${result.index.counts.classes} classes, ${sizeMb} MB, sourceRevision: ${result.index.sourceRevision.status})`);
            })
        );

        // Wait for all writes to complete in parallel
        await Promise.all(writePromises);

        console.log('Generated docs/output/class-hierarchy.json');

        const processTime = (Math.round((new Date - startDate) * 100) / 100000).toFixed(2);
        console.log(`custom doclet parsing time: ${processTime}s`);

        const totalTime = (Math.round((new Date - totalStartTime) * 100) / 100000).toFixed(2);
        console.log(`\nTotal documentation generation time: ${totalTime}s`);
    })
    .catch(function (err) {
        // A failed parse batch means the docs JSON silently loses every file in that batch —
        // the build must fail loudly instead of shipping incomplete docs (build-all runs this
        // by default and docs/app consumes the output).
        console.error(err.stack);
        process.exitCode = 1;
    });
