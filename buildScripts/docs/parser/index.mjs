import {parse}                        from 'acorn';
import path                           from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

/**
 * @module buildScripts/docs/parser/index
 * @summary Shared Acorn module parser and AST/JSDoc traversal helpers consumed by the API reference
 * extractor, `check-coding-guidelines.mjs`, and `moveSourceTransforms.mjs`.
 */

export const NEO_IMPORT = Symbol('Neo module import');

/**
 * @summary Parses an ES module with Acorn, optionally collecting block and line comments.
 * @param {String}  source
 * @param {Object}  [options={}]
 * @param {Boolean} [options.allowHashBang=true]
 * @param {Boolean} [options.collectComments=true]
 * @param {Boolean} [options.locations=true]
 * @returns {{ast: Object, comments: Object[]}}
 */
export function parseModule(source, {allowHashBang = true, collectComments = true, locations = true} = {}) {
    const comments = [],
          ast      = parse(source, {
              allowHashBang,
              ecmaVersion: 'latest',
              locations,
              ...(collectComments ? {onComment: comments} : {}),
              sourceType : 'module'
          });

    return {ast, comments}
}

/**
 * @summary Iterates immediate Acorn AST children without visiting location/token metadata.
 * @param {Object}   node
 * @param {Function} fn
 */
export function forEachChild(node, fn) {
    for (const value of Object.values(node)) {
        if (Array.isArray(value)) {
            for (const child of value) if (child?.type) fn(child)
        } else if (value?.type) {
            fn(value)
        }
    }
}

/**
 * @summary Visits an Acorn subtree; returning `false` leaves descent to the caller.
 * @param {Object}      node
 * @param {Function}    fn
 * @param {Object|null} [parent]
 */
export function visit(node, fn, parent) {
    if (node?.type && fn(node, parent) !== false) {
        forEachChild(node, child => visit(child, fn, node))
    }
}

/**
 * @summary Visits an Acorn subtree passing `(node, parent, ancestors)` with nearest ancestor last.
 * @param {Object}      node
 * @param {Function}    fn        Visitor returning `false` to suppress descendant traversal.
 * @param {Object|null} [parent=null]
 * @param {Object[]}    [ancestors=[]]
 */
export function walkWithAncestors(node, fn, parent = null, ancestors = []) {
    if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
    if (fn(node, parent, ancestors) === false) return;

    const next = [...ancestors, node];
    for (const value of Object.values(node)) {
        if (Array.isArray(value)) value.forEach(child => walkWithAncestors(child, fn, node, next));
        else if (value && typeof value === 'object') walkWithAncestors(value, fn, node, next)
    }
}

/**
 * @summary Reads an identifier or literal key node directly without evaluating computed expressions.
 * @param {Object|null} node Key AST node (`Identifier` or `Literal`).
 * @returns {String|Number|Boolean|null|undefined}
 */
export function keyName(node) {
    return node?.type === 'Identifier' ? node.name : node?.type === 'Literal' ? node.value : undefined
}

/**
 * @summary Returns a statically known string property/member name from its owner AST node.
 * @param {Object} node Property, PropertyDefinition, MethodDefinition, or MemberExpression node.
 * @returns {String|undefined}
 */
export function memberKeyName(node) {
    const key = node?.key || node?.property;
    if (key?.type === 'Literal' && typeof key.value === 'string') return key.value;
    if (!node?.computed && key?.type === 'Identifier') return key.name
}

/**
 * @summary Returns a statically known member key plus `#private` classification for public API filtering.
 * @param {Object} node Property, PropertyDefinition, or MethodDefinition node.
 * @returns {{name: String|null, isPrivate: Boolean}}
 */
export function readMemberKey(node) {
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
 * @summary Resolves a syntactic namespace chain (`Neo.setupClass`, `Neo.app`) without computed segments.
 * @param {Object|null} node Expression node.
 * @returns {String|null}
 */
export function memberName(node) {
    if (!node) return null;
    if (node.type === 'Identifier') return node.name;
    if (node.type !== 'MemberExpression' || node.computed || node.property.type !== 'Identifier') return null;
    const root = memberName(node.object);
    return root ? `${root}.${node.property.name}` : null
}

/**
 * @summary Returns all identifier names introduced by a declaration, parameter, or destructuring pattern.
 * @param {Object|null} pattern
 * @returns {String[]}
 */
export function bindingNames(pattern) {
    switch (pattern?.type) {
        case 'Identifier': return [pattern.name];
        case 'AssignmentPattern': return bindingNames(pattern.left);
        case 'RestElement': return bindingNames(pattern.argument);
        case 'ObjectPattern': return pattern.properties.flatMap(prop => bindingNames(prop.value || prop.argument));
        case 'ArrayPattern': return pattern.elements.flatMap(bindingNames);
        default: return []
    }
}

/**
 * @summary Resolves the nearest lexical binding, distinguishing an unbound name from a non-class binding.
 * @param {Object|null} scope
 * @param {String}      name
 * @returns {*}
 */
export function scopeBinding(scope, name) {
    while (scope && !scope.bindings.has(name)) scope = scope.parent;
    return scope?.bindings.get(name)
}

/**
 * @summary Scans module classes and matches `Neo.setupClass` / `Neo.gatekeep` calls in the same execution scope.
 * @param {Object} ast  Acorn Program AST.
 * @param {String} file Repository-relative POSIX file path.
 * @returns {{classes: Map<Object, Object>, gatekept: Set<Object>, registrations: Map<Object, String>}}
 */
export function scanClasses(ast, file) {
    const calls = [], classes = new Map(), gatekept = new Set(), registrations = new Map();

    function scan(statements, parent, {execution = parent?.execution ?? ast, parameters = [], inactive = false,
        inactiveNodes = [], ownVarScope = false} = {}) {
        const bindings = new Map(parameters.map(name => [name, null])),
              scope    = {bindings, execution, parent};

        scope.varScope = parent && parent.execution === execution && !ownVarScope ? parent.varScope : scope;

        for (const statement of statements) {
            const declaration = statement?.declaration || statement;
            if (declaration?.type === 'ClassDeclaration' && declaration.id) {
                bindings.set(declaration.id.name, declaration)
            } else if (declaration?.type === 'VariableDeclaration') {
                const target = declaration.kind === 'var' ? scope.varScope.bindings : bindings;

                for (const {id, init} of declaration.declarations) {
                    for (const name of bindingNames(id)) {
                        target.set(name, id.type === 'Identifier' && init?.type === 'ClassExpression' ? init : null)
                    }
                }
            } else if (declaration?.type === 'FunctionDeclaration' && declaration.id) {
                bindings.set(declaration.id.name, null)
            } else if (declaration?.type === 'ImportDeclaration') {
                const source = declaration.source.value,
                      neo    = source.startsWith('.') && path.posix.normalize(path.posix.join(path.posix.dirname(file), source)) === 'src/Neo.mjs';
                for (const specifier of declaration.specifiers) {
                    bindings.set(specifier.local.name, neo && specifier.type === 'ImportDefaultSpecifier' ? NEO_IMPORT : null)
                }
            }
        }

        function inspect(node, enclosing, dormant) {
            if (!node) return;

            if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
                const name = node.id?.name ?? enclosing?.id?.name ??
                    (enclosing?.type === 'Property' || enclosing?.type === 'PropertyDefinition' ? memberKeyName(enclosing) : undefined) ??
                    (enclosing?.type === 'ExportDefaultDeclaration' ? 'default' : '<anonymous>');
                classes.set(node, {name, scope})
            }
            if (['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)) {
                scan(node.body.type === 'BlockStatement' ? node.body.body : [node.body], scope, {
                    execution: node, inactive: dormant, parameters: node.params.flatMap(bindingNames)
                });
                return
            }
            if (node.type === 'CatchClause') {
                scan(node.body.body, scope, {inactive: dormant, parameters: bindingNames(node.param)});
                return
            }
            if (node.type === 'BlockStatement' || node.type === 'StaticBlock') {
                scan(node.body, scope, {inactive: dormant, ownVarScope: node.type === 'StaticBlock'});
                return
            }
            if (['ForStatement', 'ForInStatement', 'ForOfStatement'].includes(node.type)) {
                const bodyNodes = node.type === 'ForStatement' ? [node.init, node.test, node.update, node.body] : [node.left, node.right, node.body],
                      neverRuns = node.test?.type === 'Literal' && !node.test.value;

                scan(bodyNodes, scope, {inactive: dormant, inactiveNodes: neverRuns ? [node.update, node.body] : []});
                return
            }
            if (node.type === 'SwitchStatement') {
                inspect(node.discriminant, node, dormant);
                scan(node.cases.flatMap(({test, consequent}) => [test, ...consequent]), scope, {inactive: dormant});
                return
            }
            if (node.type === 'IfStatement' || node.type === 'ConditionalExpression' || node.type === 'WhileStatement') {
                const condition = node.test.type === 'Literal' ? Boolean(node.test.value) : undefined;

                inspect(node.test, node, dormant);
                inspect(node.consequent ?? node.body, node, dormant || condition === false);
                inspect(node.alternate, node, dormant || condition === true);
                return
            }
            if (node.type === 'LogicalExpression' && node.left.type === 'Literal') {
                const {value}    = node.left,
                      skipsRight = node.operator === '&&' ? !value : node.operator === '||' ? Boolean(value) : value !== null;

                inspect(node.left, node, dormant);
                inspect(node.right, node, dormant || skipsRight);
                return
            }

            const callee = node.callee;
            if (!dormant && node.type === 'CallExpression' && callee?.type === 'MemberExpression' &&
                callee.object.name === 'Neo' && ['gatekeep', 'setupClass'].includes(memberKeyName(callee))) {
                calls.push({argument: node.arguments[0], gatekeep: memberKeyName(callee) === 'gatekeep', scope})
            }

            forEachChild(node, child => inspect(child, node, dormant))
        }

        for (const statement of statements) inspect(statement, null, inactive || inactiveNodes.includes(statement))
    }

    scan(ast.body, null);
    for (const {argument, gatekeep, scope} of calls) {
        const receiver = scopeBinding(scope, 'Neo');
        if (receiver !== undefined && receiver !== NEO_IMPORT) continue;

        if (argument?.type === 'ClassExpression') {
            if (gatekeep) gatekept.add(argument);
            else registrations.set(argument, argument.id?.name || 'default')
        } else if (argument?.type === 'Identifier') {
            const declaration = scopeBinding(scope, argument.name);
            if (classes.get(declaration)?.scope.execution === scope.execution) {
                if (gatekeep) gatekept.add(declaration);
                else registrations.set(declaration, argument.name)
            }
        }
    }
    return {classes, gatekept, registrations}
}

/**
 * @summary Linear-time check that `text` contains only whitespace and `// ...` single-line comments.
 * @param {String} text
 * @returns {Boolean}
 */
export function isOnlyWhitespaceAndLineComments(text) {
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
 * @summary Binary-searches `comments` for the JSDoc block immediately preceding `node`.
 * @param {String}   source
 * @param {Object[]} comments Sorted Acorn comment list.
 * @param {Object}   node     Target AST node (uses `node.start`).
 * @param {Object}   [options={}]
 * @param {Boolean}  [options.allowLineComments=false] Allow `//` comments between the JSDoc block and `node`.
 * @returns {Object|undefined}
 */
export function memberComment(source, comments, node, {allowLineComments = false} = {}) {
    let low  = 0,
        high = comments.length;

    while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (comments[middle].end <= node.start) low = middle + 1;
        else high = middle
    }

    if (!allowLineComments) {
        const previous = comments[low - 1];
        if (previous?.type === 'Block' && previous.value.startsWith('*') && !source.slice(previous.end, node.start).trim()) {
            return previous
        }
        return undefined
    }

    for (let i = low - 1; i >= 0; i--) {
        const candidate = comments[i],
              gap       = source.slice(candidate.end, node.start);

        if (candidate.type === 'Block' && candidate.value.startsWith('*')) {
            return isOnlyWhitespaceAndLineComments(gap) ? candidate : undefined
        }

        if (!isOnlyWhitespaceAndLineComments(gap)) {
            return undefined
        }
    }

    return undefined
}

/**
 * @summary Finds top-level `defineComponent({config: {...}, ...})` calls imported from Neo's functional layer.
 * @param {Object} ast
 * @param {Object} [context={}]
 * @param {String} [context.srcPath]    Workspace-relative POSIX source path.
 * @param {String} [context.file]       Absolute module path.
 * @param {String} [context.engineRoot] Canonical Engine root directory.
 * @returns {Array<{bindingName: String|null, callNode: Object, className: String|null, configNode: Object|null, outerNode: Object, specNode: Object}>}
 */
export function findDefineComponentCalls(ast, {srcPath, file, engineRoot} = {}) {
    const factories = [];

    for (const stmt of ast.body) {
        if (stmt.type !== 'ImportDeclaration') continue;
        const spec = stmt.source?.value;
        if (!spec || (!spec.startsWith('./') && !spec.startsWith('../'))) continue;

        let target;
        if (file && engineRoot) {
            target = path.relative(engineRoot, fileURLToPath(new URL(spec, pathToFileURL(file)))).split(path.sep).join('/')
        } else if (srcPath) {
            target = path.posix.normalize(path.posix.join(path.posix.dirname(srcPath.replace(/\\/g, '/')), spec))
                .replace(/^node_modules\/neo\.mjs\//, '')
        } else {
            target = spec.replace(/^(?:\.\.\/|\.\/)+/, '')
        }

        for (const item of stmt.specifiers) {
            const imported = item.type === 'ImportDefaultSpecifier'   ? 'default'
                           : item.type === 'ImportNamespaceSpecifier' ? '*'
                           : keyName(item.imported);

            const isFactory = (target === 'src/functional/_export.mjs' && ['defineComponent', '*'].includes(imported)) ||
                (target === 'src/functional/defineComponent.mjs' && ['default', 'defineComponent', '*'].includes(imported));

            if (isFactory) {
                factories.push({imported, local: item.local.name})
            }
        }
    }

    if (factories.length === 0) return [];

    const matchesFactory = call => call?.type === 'CallExpression' && factories.some(entry =>
        memberName(call.callee) === (entry.imported === '*' ? `${entry.local}.defineComponent` : entry.local)
    );

    const results          = [];
    const inspectCandidate = (expr, outerNode, bindingName = null) => {
        const call = matchesFactory(expr) ? expr
                   : expr?.type === 'CallExpression' && ['Neo.setupClass', 'Neo.gatekeep'].includes(memberName(expr.callee)) && matchesFactory(expr.arguments[0])
                       ? expr.arguments[0]
                       : null;

        if (!call || call.arguments[0]?.type !== 'ObjectExpression') return;

        const specNode   = call.arguments[0],
              configProp = specNode.properties.find(prop => prop.type === 'Property' && !prop.computed && memberKeyName(prop) === 'config'),
              configNode = configProp?.value?.type === 'ObjectExpression' ? configProp.value : null,
              cnProp     = configNode?.properties.find(prop => prop.type === 'Property' && !prop.computed && memberKeyName(prop) === 'className'),
              className  = cnProp?.value?.type === 'Literal' && typeof cnProp.value.value === 'string' ? cnProp.value.value : null;

        results.push({bindingName, callNode: call, className, configNode, outerNode, specNode})
    };

    for (const stmt of ast.body) {
        if (stmt.type === 'ExportDefaultDeclaration') {
            inspectCandidate(stmt.declaration, stmt)
        } else if (stmt.type === 'ExportNamedDeclaration' && stmt.declaration?.type === 'VariableDeclaration') {
            for (const decl of stmt.declaration.declarations) {
                inspectCandidate(decl.init, stmt, decl.id?.type === 'Identifier' ? decl.id.name : null)
            }
        } else if (stmt.type === 'VariableDeclaration') {
            for (const decl of stmt.declarations) {
                inspectCandidate(decl.init, stmt, decl.id?.type === 'Identifier' ? decl.id.name : null)
            }
        } else if (stmt.type === 'ExpressionStatement') {
            inspectCandidate(stmt.expression, stmt)
        }
    }

    return results
}

/**
 * @summary Finds top-level non-class `@class` singletons (`EffectManager`, `StringFromVnode`),
 * `module:Neo.config` (`DefaultConfig`), and `@module Neo` singleton objects along with any
 * top-level `Object.assign(target, {...})` extensions.
 * @param {Object}   ast
 * @param {String}   source
 * @param {Object[]} comments
 * @returns {Array<{bindingName: String|null, comment: Object, kind: 'object-class'|'module-config'|'module', objectNodes: Object[], outerNode: Object}>}
 */
export function findAnnotatedModuleObjects(ast, source, comments) {
    const assignObjectsByName = new Map();

    const addAssignedObjects = (targetName, callExpr) => {
        if (!targetName || callExpr?.type !== 'CallExpression' || memberName(callExpr.callee) !== 'Object.assign') return;
        const objs = callExpr.arguments.filter(arg => arg?.type === 'ObjectExpression');
        if (objs.length === 0) return;
        if (!assignObjectsByName.has(targetName)) assignObjectsByName.set(targetName, []);
        assignObjectsByName.get(targetName).push(...objs)
    };

    for (const stmt of ast.body) {
        if (stmt.type !== 'ExpressionStatement') continue;
        const expr = stmt.expression;

        if (expr.type === 'CallExpression' && memberName(expr.callee) === 'Object.assign' && expr.arguments[0]?.type === 'Identifier') {
            addAssignedObjects(expr.arguments[0].name, expr)
        } else if (expr.type === 'AssignmentExpression') {
            let left  = expr.left,
                right = expr.right;
            while (right?.type === 'AssignmentExpression') right = right.right;
            if (left?.type === 'Identifier') {
                addAssignedObjects(left.name, right)
            }
        }
    }

    const results = [];

    for (const stmt of ast.body) {
        const declStmt = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt;

        let bindingName = null,
            initNode    = null;

        if (declStmt?.type === 'VariableDeclaration' && declStmt.declarations.length === 1) {
            const decl = declStmt.declarations[0];
            bindingName = decl.id?.type === 'Identifier' ? decl.id.name : null;
            initNode    = decl.init
        } else if (stmt.type === 'ExportDefaultDeclaration' && stmt.declaration?.type === 'ObjectExpression') {
            initNode = stmt.declaration
        } else {
            continue
        }

        const comment = memberComment(source, comments, stmt, {allowLineComments: true});
        if (!comment) continue;

        const text = comment.value;
        let   kind = null;

        if (/@class\s+\S+/.test(text)) {
            kind = 'object-class'
        } else if (/@memberOf!?\s+module:Neo\b/i.test(text) && /@name\s+config\b/.test(text)) {
            kind = 'module-config'
        } else if (/@module\s+Neo\b/.test(text) && /@singleton\b/.test(text)) {
            kind = 'module'
        }

        if (!kind) continue;

        const objectNodes = [];
        if (initNode?.type === 'ObjectExpression') {
            objectNodes.push(initNode)
        }
        if (bindingName && assignObjectsByName.has(bindingName)) {
            objectNodes.push(...assignObjectsByName.get(bindingName))
        }

        if (objectNodes.length > 0) {
            results.push({bindingName, comment, kind, objectNodes, outerNode: stmt})
        }
    }

    return results
}
