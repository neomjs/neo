import {parse}         from 'acorn';
import esbuild         from 'esbuild';
import fs              from 'fs';
import path            from 'path';
import {fileURLToPath} from 'url';
import isEntryModule   from '../util/isEntryModule.mjs';

const __filename     = fileURLToPath(import.meta.url);
const __dirname      = path.dirname(__filename);
const outfile        = path.join(__dirname, '../../dist/mermaid.mjs');
const GLOBAL_OBJECTS = new Set(['global', 'globalThis', 'self', 'window']);

/**
 * The identifier every UMD wrapper inside mermaid's dependency graph is rewritten to.
 *
 * Not a string replacement over the output — esbuild substitutes the identifier while it walks the
 * module graph, so a wrapper in a dependency nobody enumerated is covered by construction. The
 * banner then supplies a value that satisfies every guard form observed in that graph and throws in
 * none of them:
 *
 *   `typeof define == "function"`  → `"object" == "function"`  → false
 *   `typeof define && define.amd`  → `"object" && false`       → false
 *   `(typeof define)[0] == "f"`    → `"o" == "f"`              → false
 *
 * An object rather than `undefined` on purpose: `typeof undefined` is the truthy string
 * `"undefined"`, so the second form above would go on to read `.amd` off `undefined` and throw.
 * @type {String}
 */
const AMD_SHIM = '__neoMermaidNoAmd';

/**
 * @summary Collects binding names introduced by a destructuring or identifier pattern.
 * @param {Object|null} pattern
 * @param {Set<String>} names
 */
function collectPatternNames(pattern, names) {
    if (!pattern) return;

    switch (pattern.type) {
        case 'Identifier':
            names.add(pattern.name);
            break;
        case 'AssignmentPattern':
            collectPatternNames(pattern.left, names);
            break;
        case 'RestElement':
            collectPatternNames(pattern.argument, names);
            break;
        case 'ArrayPattern':
            for (const element of pattern.elements) {
                collectPatternNames(element, names)
            }
            break;
        case 'ObjectPattern':
            for (const property of pattern.properties) {
                collectPatternNames(property.type === 'RestElement' ? property.argument : property.value, names)
            }
            break
    }
}

/**
 * @summary Collects hoisted `var` bindings within a function or module body without entering nested scopes.
 * @param {Object|null} node
 * @param {Set<String>} names
 */
function collectVarBindings(node, names) {
    if (!node || typeof node !== 'object') return;

    if (Array.isArray(node)) {
        for (const item of node) {
            collectVarBindings(item, names)
        }
        return
    }

    if (
        node.type === 'FunctionDeclaration' ||
        node.type === 'FunctionExpression'  ||
        node.type === 'ArrowFunctionExpression' ||
        node.type === 'ClassDeclaration'    ||
        node.type === 'ClassExpression'     ||
        node.type === 'StaticBlock'
    ) {
        return
    }

    if (node.type === 'VariableDeclaration' && node.kind === 'var') {
        for (const declarator of node.declarations) {
            collectPatternNames(declarator.id, names)
        }
        return
    }

    for (const [key, value] of Object.entries(node)) {
        if (key === 'start' || key === 'end' || key === 'loc' || key === 'type') continue;
        if (value && typeof value === 'object') {
            collectVarBindings(value, names)
        }
    }
}

/**
 * @summary Collects lexical, function, class, and import bindings declared directly in a statement list.
 * @param {Object[]} statements
 * @param {Set<String>} names
 */
function collectBlockBindings(statements, names) {
    for (const statement of statements) {
        if (!statement) continue;

        if (statement.type === 'VariableDeclaration' && statement.kind !== 'var') {
            for (const declarator of statement.declarations) {
                collectPatternNames(declarator.id, names)
            }
        } else if (statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') {
            statement.id && names.add(statement.id.name)
        } else if (statement.type === 'ImportDeclaration') {
            for (const specifier of statement.specifiers) {
                names.add(specifier.local.name)
            }
        } else if (statement.type === 'ExportNamedDeclaration' && statement.declaration) {
            collectBlockBindings([statement.declaration], names)
        } else if (statement.type === 'ExportDefaultDeclaration' && statement.declaration?.id) {
            names.add(statement.declaration.id.name)
        }
    }
}

/**
 * @summary Finds unbound `define` references and global-object `define` accesses in an emitted ESM bundle.
 * @description Uses `acorn` with scope tracking so ES6 class/object methods named `define`, non-global member
 * calls (`this.define`), string literals, comments, and locally shadowed identifiers do not false-positive,
 * while free AMD/UMD `define` probes (`typeof define`, `define(...)`, `define.amd`), explicit global-object
 * member accesses (`window.define`, `globalThis['define']`, `self.define`, `global.define`), and direct
 * destructured `define` reads from unshadowed global objects (`const {define: e} = globalThis`,
 * `({define: e} = window)`) are rejected.
 * @param {String} source Emitted ES module JavaScript source.
 * @returns {Array<{kind: String, start: Number, end: Number}>} Detected global `define` references.
 */
export function findUmdDefineReferences(source) {
    const ast  = parse(source, {ecmaVersion: 'latest', sourceType: 'module'}),
          hits = [];

    const isBound = (name, scope) => {
        for (let current = scope; current; current = current.parent) {
            if (current.names.has(name)) return true
        }
        return false
    };

    const getStaticPropertyName = (key, computed) => {
        if (!computed) {
            if (key?.type === 'Identifier') return key.name;
            if (key?.type === 'Literal' && typeof key.value === 'string') return key.value;
            return null
        }
        if (key?.type === 'Literal' && typeof key.value === 'string') {
            return key.value
        }
        if (key?.type === 'TemplateLiteral' && key.expressions.length === 0) {
            return key.quasis[0]?.value.cooked ?? null
        }
        return null
    };

    const isUnshadowedGlobalObject = (node, scope) => {
        if (!node) return false;

        switch (node.type) {
            case 'Identifier':
                return GLOBAL_OBJECTS.has(node.name) && !isBound(node.name, scope);
            case 'MemberExpression': {
                const propName = getStaticPropertyName(node.property, node.computed);
                return Boolean(propName && GLOBAL_OBJECTS.has(propName)) &&
                    isUnshadowedGlobalObject(node.object, scope)
            }
            case 'ConditionalExpression':
                return isUnshadowedGlobalObject(node.consequent, scope) ||
                    isUnshadowedGlobalObject(node.alternate, scope);
            case 'LogicalExpression':
                return node.operator === '&&'
                    ? isUnshadowedGlobalObject(node.right, scope)
                    : isUnshadowedGlobalObject(node.left, scope) || isUnshadowedGlobalObject(node.right, scope);
            case 'SequenceExpression':
                return isUnshadowedGlobalObject(node.expressions.at(-1), scope);
            case 'AssignmentExpression':
                return node.operator === '=' && isUnshadowedGlobalObject(node.right, scope);
            default:
                return false
        }
    };

    const inspectGlobalObjectPattern = (pattern, scope) => {
        if (!pattern) return;

        if (pattern.type === 'AssignmentPattern') {
            inspectGlobalObjectPattern(pattern.left, scope);
            return
        }

        if (pattern.type !== 'ObjectPattern') return;

        for (const property of pattern.properties) {
            if (property.type === 'RestElement') continue;

            const propName = getStaticPropertyName(property.key, property.computed);

            if (propName === 'define') {
                hits.push({kind: 'global-destructure', start: property.start, end: property.end})
            } else if (propName && GLOBAL_OBJECTS.has(propName)) {
                inspectGlobalObjectPattern(property.value, scope)
            }
        }
    };

    const childScope = (parent, names = new Set()) => ({parent, names});

    const walkPatternExpressions = (pattern, scope) => {
        if (!pattern) return;

        switch (pattern.type) {
            case 'AssignmentPattern':
                if (isUnshadowedGlobalObject(pattern.right, scope)) {
                    inspectGlobalObjectPattern(pattern.left, scope)
                }
                walkPatternExpressions(pattern.left, scope);
                walk(pattern.right, scope);
                break;
            case 'RestElement':
                walkPatternExpressions(pattern.argument, scope);
                break;
            case 'ArrayPattern':
                for (const element of pattern.elements) {
                    walkPatternExpressions(element, scope)
                }
                break;
            case 'ObjectPattern':
                for (const property of pattern.properties) {
                    if (property.type === 'RestElement') {
                        walkPatternExpressions(property.argument, scope)
                    } else {
                        property.computed && walk(property.key, scope);
                        walkPatternExpressions(property.value, scope)
                    }
                }
                break
        }
    };

    const walkChildren = (node, scope) => {
        for (const [key, value] of Object.entries(node)) {
            if (key === 'start' || key === 'end' || key === 'loc' || key === 'type') continue;
            if (Array.isArray(value)) {
                for (const item of value) {
                    item && typeof item === 'object' && walk(item, scope)
                }
            } else if (value && typeof value === 'object') {
                walk(value, scope)
            }
        }
    };

    const walk = (node, scope) => {
        if (!node || typeof node !== 'object') return;

        switch (node.type) {
            case 'Program': {
                const names = new Set();
                collectVarBindings(node.body, names);
                collectBlockBindings(node.body, names);
                const next = childScope(scope, names);
                for (const statement of node.body) {
                    walk(statement, next)
                }
                return
            }
            case 'BlockStatement': {
                const names = new Set();
                collectBlockBindings(node.body, names);
                const next = childScope(scope, names);
                for (const statement of node.body) {
                    walk(statement, next)
                }
                return
            }
            case 'StaticBlock': {
                const names = new Set();
                collectVarBindings(node.body, names);
                collectBlockBindings(node.body, names);
                const next = childScope(scope, names);
                for (const statement of node.body) {
                    walk(statement, next)
                }
                return
            }
            case 'SwitchStatement': {
                walk(node.discriminant, scope);
                const names = new Set();
                for (const switchCase of node.cases) {
                    collectBlockBindings(switchCase.consequent, names)
                }
                const next = childScope(scope, names);
                for (const switchCase of node.cases) {
                    walk(switchCase.test, next);
                    for (const statement of switchCase.consequent) {
                        walk(statement, next)
                    }
                }
                return
            }
            case 'ForStatement': {
                const names = new Set();
                if (node.init?.type === 'VariableDeclaration' && node.init.kind !== 'var') {
                    collectBlockBindings([node.init], names)
                }
                const next = childScope(scope, names);
                walk(node.init, next);
                walk(node.test, next);
                walk(node.update, next);
                walk(node.body, next);
                return
            }
            case 'ForInStatement':
            case 'ForOfStatement': {
                const names = new Set();
                if (node.left?.type === 'VariableDeclaration' && node.left.kind !== 'var') {
                    collectBlockBindings([node.left], names)
                }
                const next = childScope(scope, names);
                if (node.left?.type === 'VariableDeclaration') {
                    walk(node.left, next)
                } else if (node.left?.type === 'Identifier' || node.left?.type === 'MemberExpression') {
                    walk(node.left, next)
                } else {
                    walkPatternExpressions(node.left, next)
                }
                walk(node.right, next);
                walk(node.body, next);
                return
            }
            case 'FunctionDeclaration':
            case 'FunctionExpression':
            case 'ArrowFunctionExpression': {
                let fnScope = scope;
                if (node.type === 'FunctionExpression' && node.id) {
                    fnScope = childScope(fnScope, new Set([node.id.name]))
                }
                const paramNames = new Set();
                for (const param of node.params) {
                    collectPatternNames(param, paramNames)
                }
                const paramScope = childScope(fnScope, paramNames);
                for (const param of node.params) {
                    walkPatternExpressions(param, paramScope)
                }
                const bodyNames = new Set();
                collectVarBindings(node.body, bodyNames);
                if (node.body.type === 'BlockStatement') {
                    collectBlockBindings(node.body.body, bodyNames);
                    const bodyScope = childScope(paramScope, bodyNames);
                    for (const statement of node.body.body) {
                        walk(statement, bodyScope)
                    }
                } else {
                    walk(node.body, childScope(paramScope, bodyNames))
                }
                return
            }
            case 'ClassDeclaration':
            case 'ClassExpression': {
                walk(node.superClass, scope);
                const classScope = node.type === 'ClassExpression' && node.id
                    ? childScope(scope, new Set([node.id.name]))
                    : scope;
                walk(node.body, classScope);
                return
            }
            case 'CatchClause': {
                const names = new Set();
                collectPatternNames(node.param, names);
                const next = childScope(scope, names);
                walkPatternExpressions(node.param, next);
                walk(node.body, next);
                return
            }
            case 'Identifier':
                if (node.name === 'define' && !isBound('define', scope)) {
                    hits.push({kind: 'identifier', start: node.start, end: node.end})
                }
                return;
            case 'MemberExpression': {
                if (
                    isUnshadowedGlobalObject(node.object, scope) &&
                    getStaticPropertyName(node.property, node.computed) === 'define'
                ) {
                    hits.push({kind: 'global-member', start: node.start, end: node.end})
                }
                walk(node.object, scope);
                node.computed && walk(node.property, scope);
                return
            }
            case 'MethodDefinition':
            case 'PropertyDefinition':
                node.computed && walk(node.key, scope);
                walk(node.value, scope);
                return;
            case 'Property':
                node.computed && walk(node.key, scope);
                walk(node.value, scope);
                return;
            case 'VariableDeclarator':
                if (isUnshadowedGlobalObject(node.init, scope)) {
                    inspectGlobalObjectPattern(node.id, scope)
                }
                walkPatternExpressions(node.id, scope);
                walk(node.init, scope);
                return;
            case 'AssignmentExpression':
                if (node.operator === '=' && isUnshadowedGlobalObject(node.right, scope)) {
                    inspectGlobalObjectPattern(node.left, scope)
                }
                if (node.left.type === 'Identifier' || node.left.type === 'MemberExpression') {
                    walk(node.left, scope)
                } else {
                    walkPatternExpressions(node.left, scope)
                }
                walk(node.right, scope);
                return;
            case 'LabeledStatement':
                walk(node.body, scope);
                return;
            case 'BreakStatement':
            case 'ContinueStatement':
            case 'ImportDeclaration':
            case 'ExportAllDeclaration':
            case 'MetaProperty':
                return;
            case 'ExportNamedDeclaration':
                if (node.declaration) {
                    walk(node.declaration, scope)
                } else if (!node.source) {
                    for (const specifier of node.specifiers) {
                        walk(specifier.local, scope)
                    }
                }
                return;
            default:
                walkChildren(node, scope)
        }
    };

    walk(ast, null);
    return hits
}

/**
 * @summary Bundles mermaid so its UMD wrappers cannot register into another AMD loader.
 *
 * @description
 * Mermaid's published chunks can carry vendored UMD wrappers which branch on `typeof define` and
 * hand any global AMD loader an ANONYMOUS factory. Bundling from the package entry with esbuild
 * rewrites free `define` identifiers across the real module graph, and {@link findUmdDefineReferences}
 * verifies the emitted AST before shipping.
 *
 * Consumed by {@link Neo.main.addon.Mermaid}. Same shape as `buildScripts/build/parse5.mjs`:
 * bundle an installed package into `dist/` and let the addon import the artifact, which also makes
 * the library reachable in a deployed build where `node_modules` is absent.
 * @param {String} [targetOutfile=outfile]
 * @returns {Promise<void>}
 */
export async function build(targetOutfile = outfile) {
    try {
        await esbuild.build({
            banner     : {js: `const ${AMD_SHIM}={amd:false};`},
            bundle     : true,
            define     : {define: AMD_SHIM},
            entryPoints: ['mermaid'],
            format     : 'esm',
            metafile   : true,
            minify     : true,
            outfile    : targetOutfile
        });

        const emitted = fs.readFileSync(targetOutfile, 'utf8'),
              hits    = findUmdDefineReferences(emitted);

        if (hits.length > 0) {
            throw new Error(
                `mermaid bundle still carries ${hits.length} UMD registration(s). The esbuild ` +
                '`define` substitution did not reach them — inspect the wrapper shape before ' +
                'shipping, or a page carrying an AMD loader will fail to render every diagram.'
            )
        }

        console.log(`Successfully bundled mermaid to dist/mermaid.mjs (${(emitted.length / 1048576).toFixed(2)} MB, 0 UMD registrations)`)
    } catch (error) {
        console.error('Error bundling mermaid:', error.message);
        process.exit(1)
    }
}

if (isEntryModule(import.meta.url)) {
    build()
}
