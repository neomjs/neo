import * as acorn                 from 'acorn';
import fg                         from 'fast-glob';
import {existsSync, readFileSync} from 'node:fs';
import path                       from 'node:path';
import process                    from 'node:process';
import {fileURLToPath}            from 'node:url';
import {parseArgs}                from 'node:util';
import {parseScanRoots}           from './check-file-sizes.mjs';
import isEntryModule              from './isEntryModule.mjs';

/**
 * @module buildScripts/util/check-undeclared-names
 * @summary Fails on a name which a module reads or writes, but never declares or imports.
 *
 * Such a module parses, so `check-parse` cannot see it: the `ReferenceError` is thrown when the line first runs, and a
 * branch without a test ships green. This check resolves every variable reference against the scopes around it.
 *
 * A name which only exists at run time is declared by its file, in a block comment reading `global Cesium, MyApp` (the
 * ESLint notation, `Cesium:readonly` works too). What Node and the browser provide is known, and so is `Neo`. A name
 * which the file guards with `typeof name` is not reported.
 *
 * Usage:
 *   node buildScripts/util/check-undeclared-names.mjs [file.mjs ...] [--repo-root <dir>] [--roots a,b]
 *
 * Without files it walks the roots. It exits 1 on a hit. A file which does not parse is skipped with a note.
 */

/**
 * The browser and worker globals in use which Node does not expose, in alphabetical order. The web storage names are
 * listed for Node 24, the engine floor. What a library or an app provides belongs into a `global` comment of the file.
 * @type {String[]}
 */
const browserNames = [
    'AudioContext', 'CSS', 'CSSImportRule', 'CSSLayerBlockRule', 'CSSMediaRule', 'CSSRule', 'CSSStyleRule',
    'CSSStyleSheet', 'ClipboardEvent', 'DOMMatrix', 'DOMMatrixReadOnly', 'DOMParser', 'DOMRect', 'DataTransfer',
    'Document', 'DragEvent', 'Element', 'FocusEvent', 'FontFace', 'GestureEvent', 'HTMLElement',
    'HTMLInputElement', 'HTMLTextAreaElement', 'Image', 'InputEvent', 'IntersectionObserver', 'KeyboardEvent',
    'MouseEvent', 'MutationObserver', 'Node', 'NodeFilter', 'OffscreenCanvas', 'OscillatorNode', 'Path2D',
    'PointerEvent', 'ResizeObserver', 'SharedWorker', 'Storage', 'Touch', 'TouchEvent', 'UIEvent', 'WheelEvent',
    'Worker', 'XMLHttpRequest', 'XPathResult', 'addEventListener', 'alert', 'caches', 'cancelAnimationFrame',
    'clients', 'createImageBitmap', 'customElements', 'document', 'getComputedStyle', 'getSelection', 'history',
    'indexedDB', 'innerHeight', 'innerWidth', 'isSecureContext', 'localStorage', 'location', 'matchMedia',
    'outerHeight', 'outerWidth', 'requestAnimationFrame', 'screen', 'screenX', 'screenY', 'scrollTo', 'scrollX',
    'scrollY', 'self', 'sessionStorage', 'window'
];

const knownNames = new Set([...Object.getOwnPropertyNames(globalThis), ...browserNames, 'Neo']);

/** @type {String[]} */
export const defaultRoots = ['ai', 'apps', 'buildScripts', 'docs/app', 'examples', 'src', 'test'];

/**
 * The tracked modules of this repository, which a CI mirror has to watch. `ai` is a root for other repositories.
 * @type {String[]}
 */
export const SCAN_SURFACE = Object.freeze(defaultRoots.filter(root => root !== 'ai').map(root => `${root}/**/*.mjs`));

/**
 * The nodes which open a scope, `true` where `var` declarations stop.
 * @type {Object}
 */
const scopeTypes = {
    ArrowFunctionExpression: true,
    BlockStatement         : false,
    CatchClause            : false,
    ClassDeclaration       : false,
    ClassExpression        : false,
    ForInStatement         : false,
    ForOfStatement         : false,
    ForStatement           : false,
    FunctionDeclaration    : true,
    FunctionExpression     : true,
    StaticBlock            : true,
    SwitchStatement        : false
};

/**
 * @summary Whether the identifiers under a key are no reads or writes: names which `walk()` declares itself, names
 * of properties and labels, and the outer name of a re-export.
 * @param {Object} node
 * @param {String} key
 * @returns {Boolean}
 */
const isNoReference = (node, key) => ['exported', 'id', 'label', 'meta', 'param', 'params'].includes(key) ||
    !node.computed && (key === 'key' || key === 'property');

/**
 * @summary One lexical scope. The reference list is the module's, every scope shares it.
 * @param {Object|null} parent
 * @param {Boolean}     isVarScope Whether `var` declarations stop here
 * @returns {Object}
 */
function createScope(parent, isVarScope) {
    const scope = {names: new Set(), parent, references: parent?.references ?? []};

    scope.hoist = isVarScope ? scope : parent.hoist;

    return scope
}

/**
 * @summary Declares every name a binding pattern introduces.
 * @param {Object|null} pattern        A hole in an array pattern is null
 * @param {Object}      scope          The scope which evaluates defaults and computed keys
 * @param {Object}      [target=scope] The scope which receives the names
 */
function declare(pattern, scope, target=scope) {
    if (pattern?.type === 'Identifier') {
        target.names.add(pattern.name)
    } else if (pattern?.type === 'AssignmentPattern') {
        declare(pattern.left, scope, target);
        walk(pattern.right, scope)
    } else if (pattern?.type === 'Property') {
        pattern.computed && walk(pattern.key, scope);
        declare(pattern.value, scope, target)
    } else if (pattern) {
        // array patterns, object patterns and rest elements only nest further patterns
        (pattern.elements ?? pattern.properties ?? [pattern.argument]).forEach(part => declare(part, scope, target))
    }
}

/**
 * @summary Records what a node declares and which names it uses, then does the same for its children.
 * @param {*}      node  Anything without a `type` is no node and ignored
 * @param {Object} scope
 */
function walk(node, scope) {
    const type = node?.type;

    if (type === 'Identifier') {
        scope.references.push({line: node.loc.start.line, name: node.name, scope})
    } else if (type === 'ImportDeclaration') {
        node.specifiers.forEach(({local}) => scope.names.add(local.name))
    } else if (type === 'ExportNamedDeclaration') {
        // acorn rejects a local export of an undeclared name, so only the declaration can hold references
        walk(node.declaration, scope)
    } else if (type === 'VariableDeclaration') {
        node.declarations.forEach(({id, init}) => {
            declare(id, scope, node.kind === 'var' ? scope.hoist : scope);
            walk(init, scope)
        })
    } else if (type === 'UnaryExpression' && node.operator === 'typeof' && node.argument.type === 'Identifier') {
        scope.references.push({isGuard: true, line: node.loc.start.line, name: node.argument.name, scope})
    } else if (type) {
        const inner = type in scopeTypes ? createScope(scope, scopeTypes[type]) : scope;

        // a declaration names the scope around it, a function or class expression names only itself
        node.id && (type.endsWith('Declaration') ? scope : inner).names.add(node.id.name);
        scopeTypes[type] && type !== 'ArrowFunctionExpression' && inner.names.add('arguments');
        (node.params ?? [node.param]).forEach(pattern => declare(pattern, inner));

        Object.entries(node).forEach(([key, value]) => {
            // a function body hoists its `var` into a scope of its own, which parameter defaults cannot see
            const below = key === 'body' && scopeTypes[type] ? createScope(inner, true) : inner;

            isNoReference(node, key) || [value].flat().forEach(child => walk(child, below))
        })
    }
}

/**
 * @summary The names a module reads or writes without declaring them.
 * @param {String} source Module source
 * @returns {Array<{line: Number, name: String}>} One entry per name and line
 * @throws {SyntaxError} When the source does not parse
 */
export function findUndeclaredNames(source) {
    const comments = [],
          ast      = acorn.parse(source, {
              allowHashBang: true,
              ecmaVersion  : 'latest',
              locations    : true,
              onComment    : comments,
              sourceType   : 'module'
          }),
          root     = createScope(null, true),
          hits     = new Map();

    comments.forEach(({type, value}) => {
        // `global A, B:readonly -- description`, the ESLint notation
        const list = type === 'Block' && /^\s*global\s([\s\S]*)/.exec(value)?.[1];

        list && list.split(/\s-{2,}\s/)[0].replace(/\s*:\s*/g, ':').split(/[\s,]+/)
            .forEach(entry => root.names.add(entry.split(':')[0]))
    });

    walk(ast, root);

    const unresolved = root.references.filter(({name, scope}) => {
              while (scope && !scope.names.has(name)) {
                  scope = scope.parent
              }

              return !scope && !knownNames.has(name)
          }),
          // `typeof name` never throws: a file which asks for a name it does not declare handles its absence
          guarded = new Set(unresolved.filter(({isGuard}) => isGuard).map(({name}) => name));

    unresolved.forEach(({line, name}) => guarded.has(name) || hits.set(`${line} ${name}`, {line, name}));

    return [...hits.values()].sort((a, b) => a.line - b.line)
}

/**
 * @summary Checks the given files, or every module under the roots, and prints the hits.
 */
function main() {
    const {positionals, values} = parseArgs({
              allowPositionals: true,
              options         : {'repo-root': {type: 'string'}, roots: {type: 'string'}}
          }),
          repoRoot = path.resolve(values['repo-root'] ?? fileURLToPath(new URL('../..', import.meta.url))),
          roots    = values.roots === undefined ? defaultRoots : parseScanRoots(values.roots);

    // a root which is not there would scan nothing and pass
    if (!existsSync(repoRoot)) {
        throw new Error(`check-undeclared-names: the repo root does not exist: ${repoRoot}`)
    }

    const files = positionals.length > 0
        ? positionals.filter(file => file.endsWith('.mjs'))
        : fg.sync(roots.map(root => `${fg.escapePath(root)}/**/*.mjs`), {
            cwd   : repoRoot,
            ignore: ['**/{dist,node_modules,resources,test-results}/**', 'docs/output/**']
        });

    let count = 0;

    files.sort().forEach(file => {
        const absolute = path.resolve(repoRoot, file),
              relative = path.relative(repoRoot, absolute);

        try {
            findUndeclaredNames(readFileSync(absolute, 'utf8')).forEach(({line, name}) => {
                count++;
                console.error(`${relative}:${line}  ${name}`)
            })
        } catch (error) {
            if (!(error instanceof SyntaxError)) {
                throw error
            }

            console.log(`${relative}  skipped, it does not parse: check-parse owns that`)
        }
    });

    console.log(`check-undeclared-names: ${files.length} file(s), ${count} undeclared name(s).`);
    count > 0 && console.error('Import or declare each name. If it only exists at run time, its file says so: /* global Name */');

    process.exitCode = count > 0 ? 1 : 0
}

if (isEntryModule(import.meta.url)) {
    main()
}
