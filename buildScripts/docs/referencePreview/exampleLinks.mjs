import fsSync                     from 'node:fs';
import path                       from 'node:path';
import DefaultConfig              from '../../../src/DefaultConfig.mjs';
import {parseModule, visit}       from '../parser/index.mjs';
import {collectEngineSourceFiles} from './sourceRevision.mjs';

/**
 * @module buildScripts/docs/referencePreview/exampleLinks
 * @summary Decides which class each app under `examples/` is about and which example links every class
 * page of the API Reference shows.
 */

const SKIPPABLE_FS_CODES = new Set(['EACCES', 'ELOOP', 'ENOENT', 'ENOTDIR', 'EPERM']);

const WORKBENCH_FILE = 'examples/ConfigurationViewport.mjs';

// An example which uses one of these reads or writes the address of its page
const ADDRESS_NAMES = new Set(['editRoute', 'route', 'routes', 'setRoute']);

// The configs of a window which start another worker
const WORKER_SWITCHES = ['useCanvasWorker', 'useTaskWorker'];

// These write `exampleComponent[name]`; the other handlers write to a child, a plugin or a layout
const CONFIG_HANDLERS = new Set(['onConfigChange', 'onConfigRecordChange', 'onNullableConfigChange', 'onRadioChange']);

const FUNCTION_TYPES = new Set(['ArrowFunctionExpression', 'FunctionDeclaration', 'FunctionExpression']);

// A folder of this name does not say which of the many such classes is meant
const GENERIC_NAMES = new Set(['base', 'component', 'container']);

// Almost every example uses them, and none is about them
const NEVER_LINKED = new Set(['Neo.component.Base', 'Neo.controller.Component']);

const MAIN_NAMES = ['Container', 'Workspace', 'Base', 'Component', 'MainContainer', 'Viewport', 'List'];

// Comment lines show how to import a class; they import nothing
const COMMENT_LINES = /^[ \t]*(?:\*|\/[*\/]).*$/gm;

// The relative specifier of `import`, `export … from` and `import()`
const RELATIVE_SPECIFIER = /\b(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g;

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
 * @summary The local name of the class a returned value mounts: `{module: X}` or `Neo.create(X, …)`.
 * @param {Object|null} argument AST node of the return value.
 * @returns {String|undefined}
 */
function readMountedName(argument) {
    if (argument?.type === 'ObjectExpression') {
        return argument.properties.find(property => property.key?.name === 'module')?.value.name
    }

    if (argument?.callee?.object?.name === 'Neo' && argument.callee.property.name === 'create') {
        return argument.arguments[0]?.name
    }
}

/**
 * @summary The value of a class member: a method's function, or a field's expression.
 * @param {Object|undefined} classNode
 * @param {String}           name
 * @returns {Object|undefined}
 */
function findMember(classNode, name) {
    return classNode?.body.body.find(member => member.key?.name === name)?.value
}

/**
 * @summary The local name of the class a workbench mounts: the one its `createExampleComponent()` returns, or the
 * one of its config `field` as the form fields have it.
 * @param {Object|undefined} classNode
 * @returns {String|undefined}
 */
function findMountedName(classNode) {
    let name;

    visit(findMember(classNode, 'createExampleComponent')?.body, node => {
        if (node.type === 'ReturnStatement') {
            name ??= readMountedName(node.argument)
        }

        // A nested function returns to its own caller
        return !FUNCTION_TYPES.has(node.type)
    });

    return name ?? readProperties(readProperties(findMember(classNode, 'config')).field).module?.name
}

/**
 * @summary The number or text an AST node writes, `undefined` for anything which is not a literal.
 * @param {Object|undefined} node
 * @returns {*}
 */
function readLiteral(node) {
    const negated = node?.type === 'UnaryExpression' && node.operator === '-' ? node.argument.value : undefined;

    return typeof negated === 'number' ? -negated : node?.value
}

/**
 * @summary The properties of an object literal by name.
 * @param {Object|undefined} node
 * @returns {Object} Name to AST node, empty for anything but an object literal.
 */
function readProperties(node) {
    return Object.fromEntries(node?.properties?.map(({key, value}) => [key?.name, value]) ?? [])
}

/**
 * @summary What a module's class offers to change: one entry per config, in source order.
 * @param {Object|undefined} classNode
 * @returns {Object[]} `{name, control, min, max, step, options}`. The last four only where the workbench has literals.
 */
function readControls(classNode) {
    const controls = new Map(),
          mapped   = new Map(),
          read     = node => (node?.type === 'Identifier' && mapped.get(node.name)) || [readLiteral(node)];

    visit(classNode, node => {
        const field = readProperties(node);

        // `['clearable', 'required'].map(config => ({…}))` writes one control per literal
        if (node.callee?.property?.name === 'map' && node.callee.object.type === 'ArrayExpression') {
            mapped.set(node.arguments[0].params?.[0]?.name, node.callee.object.elements.map(readLiteral))
        }

        visit(field.listeners, ({type, callee, arguments: args}) => {
            const handler = type === 'CallExpression' && callee.property?.name === 'bind' && callee.object?.property?.name;

            for (const name of CONFIG_HANDLERS.has(handler) ? read(args[1]) : []) {
                if (typeof name !== 'string') continue;

                const entry   = controls.get(name) ?? {control: field.module?.name, options: []},
                      options = handler === 'onRadioChange' ? read(args[2]) :
                          readProperties(field.store).data?.elements?.map(record => readLiteral(readProperties(record).id)) ?? [];

                entry.options.push(...options.filter(option => option !== undefined));

                controls.set(name, {
                    ...entry,
                    min : readLiteral(field.minValue),
                    max : readLiteral(field.maxValue),
                    step: readLiteral(field.stepSize)
                })
            }
        })
    });

    return [...controls].map(([name, {control, max, min, options, step}]) =>
        ({name, control, min, max, step, options: options.length ? options : undefined}))
}

/**
 * @summary The local name of the class an `app.mjs` starts with: `mainView: X` or `mainView: {module: X}`.
 * @param {Object} ast
 * @returns {String|undefined}
 */
function findMainViewName(ast) {
    let name;

    visit(ast, node => {
        const {mainView} = readProperties(node);
        name ??= mainView?.name ?? readProperties(mainView).module?.name
    });

    return name
}

/**
 * @summary Reads one example module: its relative imports, the name of its class, the file of its superclass and of
 * the view it starts, whether it needs a page of its own, and what a workbench needs: the file of the class it mounts,
 * the configs it offers itself, and the ones of its superclass which it leaves out.
 * @param {String} engineRoot
 * @param {String} file Engine-relative POSIX path.
 * @returns {{className: (String|undefined), configs: Object[], imports: String[], mainView: (String|undefined),
 * mounted: (String|undefined), needsOwnPage: Boolean, omitted: (String[]|null), superFile: (String|undefined)}|null}
 * `omitted` is `null` for a module which offers none of the inherited configs, the whole result is `null` for a missing
 * or unparseable module.
 */
function parseExampleModule(engineRoot, file) {
    let source, ast;
    try {
        source = fsSync.readFileSync(path.join(engineRoot, file), 'utf8')
    } catch (error) {
        if (SKIPPABLE_FS_CODES.has(error?.code)) {
            return null
        }
        throw error
    }

    try {
        ({ast} = parseModule(source, {collectComments: false, locations: false}))
    } catch {
        // As the extractor does under `src/`: one broken file must not stop the reference
        return null
    }

    const bindings = new Map(),
          imports  = [];
    let needsOwnPage = false;

    visit(ast, node => {
        if ((node.type === 'ImportDeclaration' || node.type === 'ImportExpression') && node.source.value?.startsWith?.('.')) {
            const target = path.posix.join(path.posix.dirname(file), node.source.value);

            imports.push(target);
            node.specifiers?.forEach(specifier => bindings.set(specifier.local.name, target))
        }

        needsOwnPage ||=
            // The key of an object or the called method of `Neo.Main`
            ADDRESS_NAMES.has((node.type === 'Property' ? node.key : node.property)?.name) ||
            // The data worker looks for this module in the project of the page, which can be a workspace
            node.key?.name === 'modulePath' && readLiteral(node.value)?.startsWith?.('examples/')
    });

    const classNode = ast.body.map(node => node.declaration || node).find(node => node.type === 'ClassDeclaration'),
          controls  = findMember(classNode, 'createConfigurationComponents');

    let omitted = controls ? null : [];

    visit(controls, ({arguments: args, callee, type}) => {
        // `super.createConfigurationComponents().filter(control => !['required'].includes(control.labelText))`
        if (callee?.property?.name === 'filter' && callee.object.callee?.object?.type === 'Super') {
            visit(args[0], ({elements}) => {omitted ??= elements?.map(readLiteral)})
        } else if (type === 'Super') {
            omitted ??= []
        }
    });

    return {
        className: readLiteral(readProperties(findMember(classNode, 'config')).className),
        configs  : readControls(classNode),
        imports,
        mainView : bindings.get(findMainViewName(ast)),
        mounted  : bindings.get(findMountedName(classNode)),
        needsOwnPage,
        omitted,
        superFile: bindings.get(classNode?.superClass?.name)
    }
}

/**
 * @summary Parses each example module once.
 * @param {String}              engineRoot
 * @param {String}              file    Engine-relative POSIX path.
 * @param {Map<String, Object>} modules Cache of parsed modules.
 * @returns {Object|null}
 */
function readModule(engineRoot, file, modules) {
    modules.has(file) || modules.set(file, parseExampleModule(engineRoot, file));
    return modules.get(file)
}

/**
 * @summary What it takes to show an example inside another page: the class of its view, and the main thread addons and
 * workers which its window needs beyond the Engine's defaults, by their names in a `neo-config.json`.
 * @param {String} engineRoot
 * @param {String} dir  Engine-relative example folder.
 * @param {String} view Class name of the example's main view.
 * @returns {{needs: (String[]|undefined), view: (String|undefined)}} Empty for an example with a remote API, because a
 * window reads one API file.
 */
function readStage(engineRoot, dir, view) {
    let config;
    try {
        config = JSON.parse(fsSync.readFileSync(path.join(engineRoot, dir, 'neo-config.json'), 'utf8'))
    } catch {
        // A missing or broken file asks for nothing
        return {view}
    }

    if (config.remotesApiUrl) {
        return {}
    }

    const needs = [
        ...(config.mainThreadAddons ?? []).filter(name => !DefaultConfig.mainThreadAddons.includes(name)),
        ...WORKER_SWITCHES.filter(name => config[name])
    ];

    return {view, needs: needs.length ? needs : undefined}
}

/**
 * @summary What a workbench mounts and offers, with what it inherits from an abstract one.
 * @param {String}              engineRoot
 * @param {String|undefined}    file    Engine-relative POSIX path.
 * @param {Map<String, Object>} modules Cache of parsed modules.
 * @returns {{configs: Object[], mounted: (String|undefined)}|undefined} `undefined` for any other module.
 */
function readWorkbench(engineRoot, file, modules) {
    if (file === WORKBENCH_FILE) {
        return {configs: []}
    }

    const module = file?.startsWith('examples/') && readModule(engineRoot, file, modules),
          parent = module && readWorkbench(engineRoot, module.superFile, modules);

    return parent ? {
        configs: [...parent.configs.filter(({name}) => module.omitted?.includes(name) === false), ...module.configs],
        mounted: module.mounted ?? parent.mounted
    } : undefined
}

/**
 * @summary Follows the relative imports of an example from its `app.mjs`, as far as its own folder goes.
 * @param {String}              engineRoot
 * @param {String}              dir     Engine-relative example folder.
 * @param {Map<String, Object>} modules Cache of parsed modules.
 * @returns {{engineFiles: String[], stage: {needs: (String[]|undefined), view: (String|undefined)},
 * workbench: (Object|undefined)}} The Engine files it imports, what it takes to show it inside another page (nothing
 * when it needs a page of its own), and its workbench.
 */
function readExample(engineRoot, dir, modules) {
    const engineFiles = new Set(),
          files       = new Set([`${dir}/app.mjs`]);
    let needsOwnPage = false,
        workbench;

    for (const file of files) {
        const module = readModule(engineRoot, file, modules);

        if (!module) continue;

        workbench = readWorkbench(engineRoot, file, modules) ?? workbench;

        needsOwnPage ||= module.needsOwnPage;

        for (const target of module.imports) {
            if (target.startsWith('src/')) {
                engineFiles.add(target)
            } else if (target.startsWith(`${dir}/`) && target.endsWith('.mjs')) {
                files.add(target)
            }
        }
    }

    const mainView = readModule(engineRoot, `${dir}/app.mjs`, modules)?.mainView,
          // An Engine class as the main view gets its content from the app, so its name alone shows nothing
          view     = !needsOwnPage && mainView?.startsWith('examples/') ? readModule(engineRoot, mainView, modules)?.className : undefined;

    return {engineFiles: [...engineFiles], stage: view ? readStage(engineRoot, dir, view) : {}, workbench}
}

/**
 * @summary The Engine class of a module. A workbench may mount its example's own subclass, so this
 * follows `extends` through `examples/`.
 * @param {String}              engineRoot
 * @param {String|undefined}    file        Engine-relative POSIX path.
 * @param {Map<String, Object>} modules     Cache of parsed modules.
 * @param {Map<String, Object>} classByFile
 * @returns {Object|undefined}
 */
function findEngineClass(engineRoot, file, modules, classByFile) {
    while (file?.startsWith('examples/')) {
        file = readModule(engineRoot, file, modules)?.superFile
    }

    return classByFile.get(file)
}

/**
 * @summary The folder an example of its own name has: `Neo.button.Base` becomes `button/base`.
 * @param {Object} cls
 * @returns {String}
 */
function folderOf(cls) {
    return cls.id.slice(4).replaceAll('.', '/').toLowerCase()
}

/**
 * @summary The class an example's folders name: a used one by the last folder, or any by its package and
 * name together (`stateProvider`).
 * @param {String}              folder             Lowercased folder below `examples/`.
 * @param {Object[]}            near               Used classes of the example's package.
 * @param {Map<String, Object>} classByPackageName
 * @returns {Object|undefined}
 */
function findByName(folder, near, classByPackageName) {
    const segments = folder.split('/'),
          leaf     = segments.at(-1);

    return (!GENERIC_NAMES.has(leaf) && near.find(cls => cls.name.toLowerCase() === leaf)) ||
        classByPackageName.get(leaf) || classByPackageName.get(segments[0])
}

/**
 * @summary Whether a class renders something.
 * @param {Object} cls
 * @returns {Boolean}
 */
function isComponent(cls) {
    return cls.ancestors.includes('Neo.component.Abstract')
}

/**
 * @summary The main component among the used classes of the example's package.
 * @param {Object[]} near
 * @returns {Object|undefined}
 */
function findMainComponent(near) {
    const components = near.filter(isComponent);

    return MAIN_NAMES.map(name => components.find(cls => cls.name === name)).find(Boolean)
}

/**
 * @summary Words from the example's folder name: `dragAndResize` becomes `Drag and resize`.
 * @param {String} file Canonical `examples/…/index.html` path.
 * @returns {String}
 */
function folderTitle(file) {
    const words = path.posix.basename(path.posix.dirname(file))
        .split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[a-z])(?=\d)/)
        .map(word => word === word.toUpperCase() ? word : word.toLowerCase())
        .join(' ');

    return words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * @summary Maps each file to the files under `src/` which import or re-export it. The import of a parent
 * class does not count: a subclass does not build its parent.
 * @param {String}              engineRoot
 * @param {Map<String, String>} parentFiles Class file to the file of its parent class.
 * @returns {Map<String, Set<String>>}
 */
function readImporters(engineRoot, parentFiles) {
    const importers = new Map();

    for (const file of collectEngineSourceFiles(engineRoot)) {
        if (!file.startsWith('src/')) continue;

        const code   = fsSync.readFileSync(path.join(engineRoot, file), 'utf8').replace(COMMENT_LINES, ''),
              parent = parentFiles.get(file);

        for (const [, specifier] of code.matchAll(RELATIVE_SPECIFIER)) {
            const target = path.posix.join(path.posix.dirname(file), specifier);

            if (target !== parent) {
                importers.has(target) || importers.set(target, new Set());
                importers.get(target).add(file)
            }
        }
    }

    return importers
}

/**
 * @summary The first example of the class which builds a part: up the imports of the part's file, level by
 * level and inside its package folder, until a class which has an example.
 * @param {String}                   file        The part's Engine-relative file.
 * @param {Map<String, Set<String>>} importers
 * @param {Map<String, Object>}      classByFile
 * @param {Map<String, Object[]>}    own         Class id to the examples about it.
 * @returns {{file: String, of: String, stage: Object}|undefined}
 */
function findHostExample(file, importers, classByFile, own) {
    const folder = `${file.split('/').slice(0, 2).join('/')}/`,
          seen   = new Set([file]);
    let level = [file];

    while (level.length) {
        const next = [];

        for (const target of level) {
            for (const importer of importers.get(target) ?? []) {
                if (importer.startsWith(folder) && !seen.has(importer)) {
                    seen.add(importer);
                    next.push(importer)
                }
            }
        }

        const [host] = next.map(importer => classByFile.get(importer)?.id).filter(id => own.has(id)).sort();

        if (host) {
            const [{file, stage}] = own.get(host);

            return {file, of: host, stage}
        }

        level = next
    }
}

/**
 * @summary Links Engine classes to examples. The first rule which finds a class decides what an example is
 * about: the folder's name, the mounted class of a workbench, a class the folders name, or the main
 * component of the package. A component no example is about shows one of another class and says whose:
 * one which uses it, or else one of the class which builds it.
 * @param {Map<String, Object>} catalog      Resolved class catalog.
 * @param {Map<String, String>} exampleIndex From `collectCanonicalExampleIndex()`.
 * @param {String}              engineRoot
 * @returns {Map<String, Object[]>} Class id to `{path, title, of?, view?, needs?, module?, configs?}` entries.
 */
export function resolveExampleLinks(catalog, exampleIndex, engineRoot) {
    if (!exampleIndex.size) {
        return new Map()
    }

    const classes            = [...catalog.values()].filter(cls => cls.isEngineSource && cls.id.startsWith('Neo.') && !NEVER_LINKED.has(cls.id)),
          classByFile        = new Map(classes.map(cls => [cls.repoPath, cls])),
          classByFolder      = new Map(classes.map(cls => [folderOf(cls), cls])),
          classByPackageName = new Map(classes.filter(cls => cls.id.split('.').length === 3).map(cls => [folderOf(cls).replace('/', ''), cls])),
          modules            = new Map(),
          own                = new Map(),
          borrowed           = new Map(),
          links              = new Map();

    for (const file of [...exampleIndex.values()].sort()) {
        const dir                             = path.posix.dirname(file),
              folder                          = dir.slice('examples/'.length).toLowerCase(),
              root                            = folder.split('/')[0],
              {engineFiles, stage, workbench} = readExample(engineRoot, dir, modules),
              near                            = engineFiles.map(engineFile => classByFile.get(engineFile))
                  .filter(cls => cls && (cls.name.toLowerCase() === folder || folderOf(cls).split('/')[0] === root)),
              exact                    = classByFolder.get(folder),
              wrapped                  = workbench && findEngineClass(engineRoot, workbench.mounted, modules, classByFile),
              // Outside its own examples, a plain container only holds what the workbench shows
              mounted                  = wrapped?.id === 'Neo.container.Base' && root !== 'container' ? undefined : wrapped,
              // The imports of a workbench include its controls, so they do not say what it is about
              subject                  = exact ?? mounted ?? findByName(folder, near, classByPackageName) ??
                  (workbench ? undefined : findMainComponent(near));

        if (!subject) continue;

        // The first example represents the class: the one in its own folder, or else its basic one
        const example = {
            control: mounted && {module: mounted.id, configs: workbench.configs},
            file,
            folder,
            rank   : exact ? 0 : folder.endsWith('/basic') ? 1 : 2,
            stage
        };

        own.set(subject.id, [...(own.get(subject.id) ?? []), example].sort((a, b) => a.rank - b.rank));

        // Only an example placed by its imports shows the other classes of its package
        if (!exact && !workbench) {
            for (const cls of near) {
                if (cls !== subject && !borrowed.has(cls.id)) borrowed.set(cls.id, {file, of: subject.id, stage})
            }
        }
    }

    const parentFiles = new Map([...catalog.values()].map(cls => [cls.repoPath, cls.parentBinding?.source])),
          importers   = readImporters(engineRoot, parentFiles);

    for (const cls of classes) {
        const examples = own.get(cls.id);

        if (examples) {
            links.set(cls.id, examples.map(({control, file, folder, stage}) => ({
                path : file,
                title: folder === folderOf(cls) ? cls.name : folderTitle(file),
                ...stage,
                ...control
            })))
        } else if (isComponent(cls)) {
            const lent = borrowed.get(cls.id) ?? findHostExample(cls.repoPath, importers, classByFile, own);

            lent && links.set(cls.id, [{path: lent.file, title: folderTitle(lent.file), of: lent.of, ...lent.stage}])
        }
    }

    return links
}
