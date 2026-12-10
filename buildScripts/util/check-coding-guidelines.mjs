/**
 * @module buildScripts/util/check-coding-guidelines
 * @summary Checks the locally decidable Neo class and JSDoc rules. The baseline identifies existing
 * findings by file, rule and member so moving a line cannot create or retire debt.
 */
import {parse}                                                       from 'acorn';
import {execFileSync}                                                from 'node:child_process';
import {mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import path                                                          from 'node:path';
import process                                                       from 'node:process';
import {checkMemberDoc, hasReactiveTag}                              from './codingGuidelinesJsdoc.mjs';
import isEntryModule                                                 from './isEntryModule.mjs';

const ROOTS        = ['src', 'apps', 'examples', 'docs/app'],
      BASELINE_DIR = 'buildScripts/util/check-coding-guidelines-baseline',
      GUIDELINES   = '.github/CODING_GUIDELINES.md',
      NEO_IMPORT   = Symbol('Neo module import'),
      MERGE_OWNERS = new Map([
          ['src/core/Base.mjs', 'Base'],
          ['src/component/Base.mjs', 'Component'],
          ['src/container/Base.mjs', 'Container'],
          ['src/form/field/Text.mjs', 'Text']
      ]),
      SET_INTERNALS = new Map([
          ['src/core/Base.mjs', new Set(['construct', 'initConfig', 'set', 'setFields'])],
          ['src/component/Abstract.mjs', new Set(['set', 'setSilent'])]
      ]),
      // Intentional realm-pure or dynamic plain ES classes that cannot import Neo.mjs or extend Neo.core.Base.
      PLAIN_ES_CLASSES = new Map([
          ['src/component/markdown/Parser.mjs', new Set(['MarkdownParser'])],
          ['src/functional/util/html.mjs', new Set(['HtmlTemplate'])],
          ['src/data/RecordFactory.mjs', new Set(['Record'])]
      ]),
      NATIVE_PLATFORM_BASES = new Set(['Error', 'HTMLElement']),
      RULES = {
          'class-summary-first'     : '§4 (18): Start the class JSDoc with @summary.',
          'compact-jsdoc-loss'      : '§12: Use a lossless JSDoc member/default form and start each tag on its own line.',
          'leaf-merge-config'       : '§8 (29b): Declare config merge policy on the class descriptor.',
          'local-reactive-tag'      : '§5, The @reactive Tag: A local trailing underscore requires a standalone @reactive tag. check-reactive-tags checks inherited reactivity.',
          'max-positional-params'   : '§8 (30a): Accept a single options object instead of 3 or more positional parameters.',
          'method-jsdoc'            : '§8 (30) and §12: Give each method a multiline JSDoc block with an @param per parameter.',
          'method-order'            : '§4 (19): Order class methods alphabetically after construct().',
          'missing-config-jsdoc'    : '§4 (18) and §5 (21): Document this static config with JSDoc.',
          'neo-class-base'          : '§4 (20): Extend Neo.core.Base or a Neo subclass.',
          'neo-class-setup'         : '§4 (20): Register the class with Neo.setupClass.',
          'no-function-keyword'     : '§10 (44): Use a method definition. For an inline handler, prefer a class method over an arrow.',
          'no-instance-method-patch': '§8 (29c): Do not assign an inline function or arrow onto another object inside a method; bind a class method or pass a config.',
          'no-method-const'         : '§8 (35): Use let instead of const inside methods.',
          'no-positional-rest-dodge': '§8 (30a): Do not unpack a rest parameter positionally to bypass the options-object rule.',
          'no-private-methods'      : '§8 (29a): Use an overridable method for class behavior.',
          'prefer-batch-set'        : '§8 (35a): Batch 3 or more consecutive instance property assignments with set({...}) or setSilent({...}).',
          'prefer-me-alias'         : '§8 (34): Declare let me = this when using this more than 2 times in a method.',
          'redundant-vdom-div'      : "§6 (24): Omit tag: 'div' on a VDOM node that already defaults to div.",
          'returns-tag'             : '§8 (30): Use @returns instead of @return.',
          'static-config-order'     : '§5 (21): Put className first, ntype second, other configs in alphabetical order, then vdom or _vdom.'
      };

/** @summary Tracked input paths consumed by the repository's hook/CI alignment check. */
export const SCAN_SURFACE = Object.freeze([...ROOTS.map(root => root + '/**/*.mjs'), BASELINE_DIR + '/**']);

/** @summary Iterates immediate Acorn children without visiting locations and other metadata. */
function forEachChild(node, fn) {
    for (const value of Object.values(node)) {
        if (Array.isArray(value)) {
            for (const child of value) if (child?.type) fn(child)
        } else if (value?.type) {
            fn(value)
        }
    }
}

/** @summary Visits a syntax subtree; returning false leaves ownership of the children to the caller. */
function visit(node, fn, parent) {
    if (node?.type && fn(node, parent) !== false) forEachChild(node, child => visit(child, fn, node))
}

/** @summary Returns a statically known key, including quoted names, without guessing computed expressions. */
function keyName(node) {
    const key = node.key || node.property;
    if (key?.type === 'Literal' && typeof key.value === 'string') return key.value;
    if (!node.computed && key?.type === 'Identifier') return key.name;
}

/** @summary Names introduced by a declaration, parameter or destructuring pattern. */
function bindingNames(pattern) {
    switch (pattern?.type) {
        case 'Identifier': return [pattern.name];
        case 'AssignmentPattern': return bindingNames(pattern.left);
        case 'RestElement': return bindingNames(pattern.argument);
        case 'ObjectPattern': return pattern.properties.flatMap(prop => bindingNames(prop.value || prop.argument));
        case 'ArrayPattern': return pattern.elements.flatMap(bindingNames);
        default: return []
    }
}

/** @summary Resolves the nearest lexical binding, distinguishing an unbound name from a non-class binding. */
function scopeBinding(scope, name) {
    while (scope && !scope.bindings.has(name)) scope = scope.parent;
    return scope?.bindings.get(name)
}

/** @summary Matches registrations and gatekeep exemptions to the visible class in the same execution context. */
function scanClasses(ast, file) {
    const calls = [], gatekeepCalls = [], classes = new Map(), registrations = new Map(), gatekept = new Set();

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
                    (enclosing?.type === 'Property' || enclosing?.type === 'PropertyDefinition' ? keyName(enclosing) : undefined) ??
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
                const statements = node.type === 'ForStatement' ? [node.init, node.test, node.update, node.body] : [node.left, node.right, node.body],
                      neverRuns  = node.test?.type === 'Literal' && !node.test.value;

                scan(statements, scope, {inactive: dormant, inactiveNodes: neverRuns ? [node.update, node.body] : []});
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
                callee.object.name === 'Neo') {
                const method = keyName(callee);
                if (method === 'setupClass') {
                    calls.push({argument: node.arguments[0], scope})
                } else if (method === 'gatekeep' && node.arguments[1]?.type === 'Literal' &&
                    typeof node.arguments[1].value === 'string' && /^Neo\.[A-Za-z0-9_.]+$/.test(node.arguments[1].value)) {
                    gatekeepCalls.push({argument: node.arguments[0], scope})
                }
            }

            forEachChild(node, child => inspect(child, node, dormant))
        }

        for (const statement of statements) inspect(statement, null, inactive || inactiveNodes.includes(statement))
    }

    scan(ast.body, null);
    function resolveRegistration(argument, scope, onMatch) {
        const receiver = scopeBinding(scope, 'Neo');
        if (receiver !== undefined && receiver !== NEO_IMPORT) return;

        if (argument?.type === 'ClassExpression') {
            onMatch(argument, argument.id?.name || 'default')
        } else if (argument?.type === 'Identifier') {
            const declaration = scopeBinding(scope, argument.name);
            if (classes.get(declaration)?.scope.execution === scope.execution) onMatch(declaration, argument.name)
        }
    }

    for (const {argument, scope} of calls) {
        resolveRegistration(argument, scope, (declaration, name) => registrations.set(declaration, name))
    }
    for (const {argument, scope} of gatekeepCalls) {
        resolveRegistration(argument, scope, declaration => gatekept.add(declaration))
    }
    return {classes, registrations, gatekept}
}

/** @summary Detects absent or unbound superclasses and follows known same-module class bindings. */
function hasNonNeoBase(declaration, classes, file) {
    const seen    = new Set();
    let   current = declaration;
    while (current && !seen.has(current)) {
        const {scope} = classes.get(current),
              parent  = current.superClass;

        if (!parent) return !(file === 'src/core/Base.mjs' && current.type === 'ClassDeclaration' &&
            current.id?.name === 'Base' && scope.parent === null);
        if (parent.type === 'Literal') return true;
        seen.add(current);

        if (parent.type === 'Identifier') {
            const binding = scopeBinding(scope, parent.name);
            if (binding === undefined) return true;
            current = classes.has(binding) ? binding : null
        } else if (parent.type === 'ClassExpression') {
            current = parent
        } else {
            return parent.type === 'MemberExpression' && ['globalThis', 'self', 'window'].includes(parent.object.name) &&
                scopeBinding(scope, parent.object.name) === undefined
        }
    }
    return false
}

/** @summary Reports whether an unregistered class intentionally stays outside Neo.setupClass (native Error/HTMLElement subclass or documented plain ES class). */
function isExemptPlainClass(declaration, name, scope, plainClasses) {
    if (plainClasses?.has(name) && !declaration.superClass) return true;
    const parent = declaration.superClass;
    if (!parent) return false;
    if (parent.type === 'Identifier') {
        return NATIVE_PLATFORM_BASES.has(parent.name) && scopeBinding(scope, parent.name) === undefined
    }
    if (parent.type === 'MemberExpression' && ['globalThis', 'self', 'window'].includes(parent.object.name)) {
        return NATIVE_PLATFORM_BASES.has(keyName(parent)) && scopeBinding(scope, parent.object.name) === undefined
    }
    return false
}

/** @summary Finds the immediately preceding JSDoc without associating a previous sibling's comment. */
function memberComment(source, comments, node) {
    let low = 0, high = comments.length;
    while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (comments[middle].end <= node.start) low = middle + 1;
        else high = middle
    }
    const previous = comments[low - 1];
    if (previous?.type === 'Block' && previous.value.startsWith('*') && !source.slice(previous.end, node.start).trim()) {
        return previous
    }
}

/** @summary Compares config declarations within a run of known property names. */
function configOrder(name) {
    if (name === 'className') return '0';
    if (name === 'ntype') return '1';
    if (name === 'vdom' || name === '_vdom') return '3';
    return '2' + name.toLowerCase()
}

/** @summary Inspects actual node literals and their cn children, leaving data, attributes and callback locals alone. */
function checkVdom(node, onDiv) {
    if (!node) return;
    switch (node.type) {
        case 'ObjectExpression': {
            let tag;
            for (const prop of node.properties) {
                const name = keyName(prop);
                if (prop.type === 'SpreadElement' || prop.computed || name === 'tag' && tag) {
                    // Removing an explicit tag could expose an earlier tag on an object being merged.
                    tag = false
                } else if (name === 'tag' && tag !== false) {
                    tag = prop
                }
                if (name === 'cn') checkVdom(prop.value, onDiv)
            }
            if (tag?.value?.value === 'div') onDiv(tag);
            break
        }
        case 'ArrayExpression':
            node.elements.forEach(child => checkVdom(child, onDiv));
            break
        case 'SpreadElement':
            checkVdom(node.argument, onDiv);
            break
        case 'ConditionalExpression':
            checkVdom(node.consequent, onDiv);
            checkVdom(node.alternate, onDiv);
            break
        case 'LogicalExpression':
            checkVdom(node.left, onDiv);
            checkVdom(node.right, onDiv);
            break
        case 'FunctionExpression':
        case 'ArrowFunctionExpression':
            if (node.body.type !== 'BlockStatement') {
                checkVdom(node.body, onDiv)
            } else {
                visit(node.body, child => {
                    if (/Function|Class/.test(child.type)) return false;
                    if (child.type === 'ReturnStatement') checkVdom(child.argument, onDiv)
                })
            }
    }
}

/** @summary Checks named VDOM slots, including reactive item templates, and reports their literal tags. */
function checkVdomSlots(root, onDiv) {
    visit(root, node => {
        if (/^Class/.test(node.type)) return false;
        const key = keyName(node.type === 'AssignmentExpression' ? node.left : node);
        if (key === 'vdom' || key === '_vdom' || key === 'itemTpl' || key === 'itemTpl_') {
            checkVdom(node.right || node.value, tag => onDiv(key, tag))
        }
    })
}

/** @summary Checks the instance receiver and locally bound me alias inside a construction hook. */
function checkConstruct(body, onCall) {
    // Only diagnose the alias when its identity is static. A reassignment leaves it to semantic review.
    let reassigned = false;
    visit(body, node => {
        if (node.type === 'AssignmentExpression' && bindingNames(node.left).includes('me') ||
            node.type === 'UpdateExpression' && node.argument.name === 'me') reassigned = true
    });

    function inspect(node, meIsInstance) {
        if (/^(Class|Function)/.test(node.type)) return;
        if (node.type === 'BlockStatement') {
            for (const statement of node.body) {
                if (statement.type !== 'VariableDeclaration') continue;
                const me = statement.declarations.find(declaration => bindingNames(declaration.id).includes('me'));
                if (me) meIsInstance = !reassigned && me.id.type === 'Identifier' && me.init?.type === 'ThisExpression'
            }
        } else if ((node.type === 'ArrowFunctionExpression' && node.params.flatMap(bindingNames).includes('me')) ||
                   (node.type === 'CatchClause' && bindingNames(node.param).includes('me'))) {
            meIsInstance = false
        } else if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
            const {callee} = node;
            if (keyName(callee) === 'mergeConfig' && (callee.object.type === 'ThisExpression' ||
                meIsInstance && callee.object.name === 'me')) onCall(node)
        }
        forEachChild(node, child => inspect(child, meIsInstance))
    }

    inspect(body, false)
}

/** @summary Extracts route handler method names bound in static config (routes, routes_, defaultRoute). */
function collectRouteHandlers(classBody) {
    const handlers = new Set();

    for (const member of classBody) {
        if (member.type !== 'PropertyDefinition' || !member.static || keyName(member) !== 'config' ||
            member.value?.type !== 'ObjectExpression') continue;

        for (const prop of member.value.properties) {
            const key = keyName(prop);

            if (key === 'defaultRoute' && prop.value?.type === 'Literal' && typeof prop.value.value === 'string') {
                handlers.add(prop.value.value)
            } else if ((key === 'routes' || key === 'routes_') && prop.value?.type === 'ObjectExpression') {
                for (const route of prop.value.properties) {
                    if (route.value?.type === 'Literal' && typeof route.value.value === 'string') {
                        handlers.add(route.value.value)
                    } else if (route.value?.type === 'ObjectExpression') {
                        for (const entry of route.value.properties) {
                            const field = keyName(entry);
                            if ((field === 'handler' || field === 'preHandler') &&
                                entry.value?.type === 'Literal' && typeof entry.value.value === 'string') {
                                handlers.add(entry.value.value)
                            }
                        }
                    }
                }
            }
        }
    }

    return handlers
}

/** @summary Visits the syntax a method owns: its blocks and arrow functions, not nested function or class scopes. */
function visitOwned(root, fn) {
    visit(root, (node, parent) => {
        if (/^(Class|Function)(Declaration|Expression)$/.test(node.type)) return false;
        return fn(node, parent)
    })
}

/** @summary Counts lexical this references belonging to a method (including arrows, excluding nested non-arrow scopes). */
function countLexicalThis(fnNode) {
    let count = 0;

    const inspect = node => visitOwned(node, child => {
        if (child.type === 'ThisExpression') {
            count++;
            return false
        }
    });

    fnNode.params.forEach(inspect);
    inspect(fnNode.body);
    return count
}

/** @summary Finds a const the method declares itself; a for...of or for...in head and nested scopes do not count. */
function declaresConst(fnNode) {
    let found = false;

    visitOwned(fnNode.body, (node, parent) => {
        if (node.type === 'VariableDeclaration' && node.kind === 'const' &&
            !(/^For(In|Of)Statement$/.test(parent.type) && parent.left === node)) {
            found = true
        }
    });
    return found
}

/** @summary Finds the function keyword in a method; object-literal method shorthand and accessors are allowed and a nested class is its own scope. */
function usesFunctionKeyword(fnNode) {
    let found = false;

    visit(fnNode.body, (node, parent) => {
        if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') return false;
        if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' &&
            !(parent.type === 'Property' && (parent.method || parent.kind !== 'init'))) {
            found = true
        }
    });
    return found
}

/** @summary Reports whether a receiver expression denotes the current instance (`this` or an unshadowed `me = this` alias). */
function isSelfReceiver(node, meIsInstance) {
    return node?.type === 'ThisExpression' || meIsInstance && node?.type === 'Identifier' && node.name === 'me'
}

/** @summary Extracts `{key, right}` for a simple non-private, non-backing `this.k = expr` / `me.k = expr` assignment statement. */
function selfAssignment(statement, meIsInstance) {
    if (statement?.type !== 'ExpressionStatement') return null;
    const expr = statement.expression;
    if (expr.type !== 'AssignmentExpression' || expr.operator !== '=' || expr.right.type === 'AssignmentExpression') return null;
    const {left} = expr;
    if (left.type !== 'MemberExpression' || left.computed || left.property.type !== 'Identifier' ||
        left.property.name.startsWith('_')) return null;
    return isSelfReceiver(left.object, meIsInstance) ? {key: left.property.name, right: expr.right} : null
}

/** @summary Reports whether an RHS expression reads any property already written earlier in the current assignment run. */
function readsAssignedKey(rhs, keys, meIsInstance) {
    let dependent = false;

    visitOwned(rhs, node => {
        if (dependent) return false;
        if (node.type === 'MemberExpression' && !node.computed && node.property.type === 'Identifier' &&
            keys.has(node.property.name) && isSelfReceiver(node.object, meIsInstance)) {
            dependent = true;
            return false
        }
    });
    return dependent
}

/** @summary Reports whether a statement contains a `super.<method>(...)` call in the method's own scope. */
function callsSuperMethod(statement, methodName) {
    let called = false;

    visitOwned(statement, node => {
        if (called) return false;
        if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' &&
            node.callee.object.type === 'Super' && keyName(node.callee) === methodName) {
            called = true;
            return false
        }
    });
    return called
}

/** @summary Finds 3+ consecutive independent non-private instance assignments (`this.x = ...` / `me.x = ...`) that can batch via `set({...})`. */
function hasBatchableAssignments(fnNode, methodName) {
    const isConstruct = methodName === 'construct',
          isDestroy   = methodName === 'destroy';
    let meReassigned = false,
        found        = false;

    visitOwned(fnNode.body, node => {
        if (node.type === 'AssignmentExpression' && bindingNames(node.left).includes('me') ||
            node.type === 'UpdateExpression' && node.argument?.name === 'me') {
            meReassigned = true
        }
    });

    function scanStatements(statements, meIsInstance, allowCheck, stopAtSuperDestroy = false) {
        let keys  = new Set(),
            ready = allowCheck;

        for (const statement of statements) {
            if (found) return;
            if (stopAtSuperDestroy && callsSuperMethod(statement, 'destroy')) return;
            if (statement?.type === 'VariableDeclaration') {
                const me = statement.declarations.find(declaration => bindingNames(declaration.id).includes('me'));
                if (me) meIsInstance = !meReassigned && me.id.type === 'Identifier' && me.init?.type === 'ThisExpression'
            }

            const assignment = ready ? selfAssignment(statement, meIsInstance) : null;
            if (assignment) {
                if (keys.has(assignment.key) || readsAssignedKey(assignment.right, keys, meIsInstance)) {
                    keys = new Set([assignment.key])
                } else {
                    keys.add(assignment.key);
                    if (keys.size >= 3) {
                        found = true;
                        return
                    }
                }
            } else {
                keys = new Set();
                if (!ready && callsSuperMethod(statement, 'construct')) {
                    ready = true;
                    continue
                }
            }

            if (ready) inspectNode(statement, meIsInstance)
        }
    }

    function inspectNode(node, meIsInstance) {
        if (!node || found || /^(Class|Function)(Declaration|Expression)$/.test(node.type)) return;
        if (node.type === 'BlockStatement') {
            scanStatements(node.body, meIsInstance, true);
            return
        }
        if (node.type === 'SwitchCase') {
            scanStatements(node.consequent, meIsInstance, true);
            return
        }
        if ((node.type === 'ArrowFunctionExpression' && node.params.flatMap(bindingNames).includes('me')) ||
            (node.type === 'CatchClause' && bindingNames(node.param).includes('me'))) {
            meIsInstance = false
        } else if (/^For(In|Of)Statement$/.test(node.type) && node.left?.type === 'VariableDeclaration' &&
            node.left.declarations.some(declaration => bindingNames(declaration.id).includes('me'))) {
            meIsInstance = false
        } else if (node.type === 'ForStatement' && node.init?.type === 'VariableDeclaration' &&
            node.init.declarations.some(declaration => bindingNames(declaration.id).includes('me'))) {
            meIsInstance = false
        }
        forEachChild(node, child => inspectNode(child, meIsInstance))
    }

    scanStatements(fnNode.body.body, false, !isConstruct, isDestroy);
    return found
}

/** @summary Collects method-local variables whose only initializations and assignments are plain object literals. */
function collectPlainObjectLocals(fnNode) {
    const literals = new Set(),
          nonLit   = new Set(fnNode.params.flatMap(bindingNames));

    visit(fnNode.body, node => {
        if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') return false;
        if (node.type === 'VariableDeclarator') {
            if (node.id.type === 'Identifier') {
                if (node.init?.type === 'ObjectExpression') literals.add(node.id.name);
                else if (node.init) nonLit.add(node.id.name)
            } else {
                for (const name of bindingNames(node.id)) nonLit.add(name)
            }
        } else if (node.type === 'AssignmentExpression') {
            if (node.left.type === 'Identifier') {
                if (node.operator === '=' && node.right.type === 'ObjectExpression') literals.add(node.left.name);
                else nonLit.add(node.left.name)
            } else if (node.left.type !== 'MemberExpression') {
                for (const name of bindingNames(node.left)) nonLit.add(name)
            }
        } else if (/^For(In|Of)Statement$/.test(node.type) && node.left?.type !== 'VariableDeclaration') {
            for (const name of bindingNames(node.left)) nonLit.add(name)
        }
    });

    for (const name of nonLit) literals.delete(name);
    return literals
}

/** @summary Finds inline arrow/function assignments onto another object's statically named property inside a method. */
function hasInstanceMethodPatch(fnNode) {
    const plainObjects = collectPlainObjectLocals(fnNode);
    let   meReassigned = false,
        found          = false;

    visitOwned(fnNode.body, node => {
        if (node.type === 'AssignmentExpression' && bindingNames(node.left).includes('me') ||
            node.type === 'UpdateExpression' && node.argument?.name === 'me') {
            meReassigned = true
        }
    });

    function shadow(shadowed, names) {
        if (!names.length) return shadowed;
        const next = new Set(shadowed);
        for (const name of names) next.add(name);
        return next
    }

    function inspect(node, meIsInstance, shadowed) {
        if (!node || found || node.type === 'ClassDeclaration' || node.type === 'ClassExpression') return;

        if (node.type === 'BlockStatement') {
            let blockMe       = meIsInstance,
                blockShadowed = shadowed;

            for (const statement of node.body) {
                if (found) return;
                if (statement.type === 'VariableDeclaration') {
                    const me = statement.declarations.find(decl => bindingNames(decl.id).includes('me'));
                    if (me) blockMe = !meReassigned && me.id.type === 'Identifier' && me.init?.type === 'ThisExpression';
                    const nonObj = statement.declarations.flatMap(decl =>
                        decl.id.type === 'Identifier' && (!decl.init || decl.init.type === 'ObjectExpression') ? [] : bindingNames(decl.id)
                    );
                    blockShadowed = shadow(blockShadowed, nonObj)
                }
                inspect(statement, blockMe, blockShadowed)
            }
            return
        }

        if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
            const names        = [...(node.id ? [node.id.name] : []), ...node.params.flatMap(bindingNames)],
                  nextMe       = names.includes('me') ? false : meIsInstance,
                  nextShadowed = shadow(shadowed, names);

            for (const param of node.params) inspect(param, nextMe, nextShadowed);
            inspect(node.body, nextMe, nextShadowed);
            return
        }
        if (node.type === 'CatchClause') {
            const names = bindingNames(node.param);
            inspect(node.body, names.includes('me') ? false : meIsInstance, shadow(shadowed, names));
            return
        }
        if (/^For(In|Of)Statement$/.test(node.type) && node.left?.type === 'VariableDeclaration') {
            const names = node.left.declarations.flatMap(decl => bindingNames(decl.id));
            inspect(node.right, meIsInstance, shadowed);
            inspect(node.body, names.includes('me') ? false : meIsInstance, shadow(shadowed, names));
            return
        }
        if (node.type === 'ForStatement' && node.init?.type === 'VariableDeclaration') {
            const names        = node.init.declarations.flatMap(decl => bindingNames(decl.id)),
                  nextMe       = names.includes('me') ? false : meIsInstance,
                  nextShadowed = shadow(shadowed, names);

            inspect(node.init, meIsInstance, shadowed);
            inspect(node.test, nextMe, nextShadowed);
            inspect(node.update, nextMe, nextShadowed);
            inspect(node.body, nextMe, nextShadowed);
            return
        }

        if (node.type === 'AssignmentExpression' && ['=', '||=', '??='].includes(node.operator) &&
            node.left.type === 'MemberExpression') {
            let rhs = node.right;
            while (rhs.type === 'AssignmentExpression') rhs = rhs.right;

            if (rhs.type === 'ArrowFunctionExpression' || rhs.type === 'FunctionExpression') {
                const prop = keyName(node.left),
                      obj  = node.left.object;

                if (prop && !/^on[a-z]+$/.test(prop) && !isSelfReceiver(obj, meIsInstance) &&
                    !(obj.type === 'Identifier' && plainObjects.has(obj.name) && !shadowed.has(obj.name))) {
                    found = true;
                    return
                }
            }
        }

        forEachChild(node, child => inspect(child, meIsInstance, shadowed))
    }

    inspect(fnNode.body, false, new Set());
    return found
}

/** @summary Reports whether a literal represents a non-negative integer array index (`0`, `'0'`, `1`, ...). */
function isArrayIndexLiteral(node) {
    if (node?.type !== 'Literal') return false;
    return typeof node.value === 'number'
        ? Number.isInteger(node.value) && node.value >= 0
        : typeof node.value === 'string' && /^(?:0|[1-9]\d*)$/.test(node.value)
}

/** @summary Reports whether a destructuring pattern unpacks positional array elements (`[a, b]` or `{0: a}`). */
function isPositionalPattern(pattern) {
    if (pattern?.type === 'ArrayPattern') return true;
    return pattern?.type === 'ObjectPattern' && pattern.properties.some(
        prop => prop.type === 'Property' && isArrayIndexLiteral(prop.key)
    )
}

/** @summary Finds a rest parameter unpacked positionally (`...[a, b]`, `[a, b] = args`, `{0: a} = args`, `args[0]`). */
function hasPositionalRestDodge(fnNode) {
    const rest = fnNode.params.at(-1);
    if (rest?.type !== 'RestElement') return false;
    if (isPositionalPattern(rest.argument)) return true;
    if (rest.argument.type !== 'Identifier') return false;

    const restName   = rest.argument.name,
          isRestRef  = node => node?.type === 'Identifier' && node.name === restName,
          isRestCopy = node => isRestRef(node) || node?.type === 'ArrayExpression' &&
              node.elements.length === 1 && node.elements[0]?.type === 'SpreadElement' && isRestRef(node.elements[0].argument),
          declaresRest = declarations => declarations.some(decl => bindingNames(decl.id).includes(restName));
    let found = false;

    function inspect(node) {
        if (!node || found || node.type === 'ClassDeclaration' || node.type === 'ClassExpression') return;

        if (node.type === 'BlockStatement' && node !== fnNode.body) {
            if (node.body.some(stmt =>
                stmt.type === 'VariableDeclaration' && stmt.kind !== 'var' && declaresRest(stmt.declarations) ||
                stmt.type === 'FunctionDeclaration' && stmt.id?.name === restName)) {
                return
            }
        } else if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
            if (node.id?.name === restName || node.params.flatMap(bindingNames).includes(restName)) return
        } else if (node.type === 'CatchClause') {
            if (bindingNames(node.param).includes(restName)) return
        } else if (/^For(In|Of)Statement$/.test(node.type)) {
            if (node.left?.type === 'VariableDeclaration' && declaresRest(node.left.declarations)) {
                inspect(node.right);
                return
            }
        } else if (node.type === 'ForStatement') {
            if (node.init?.type === 'VariableDeclaration' && declaresRest(node.init.declarations)) {
                for (const decl of node.init.declarations) inspect(decl.init);
                return
            }
        } else if (node.type === 'VariableDeclarator') {
            if (isPositionalPattern(node.id) && isRestCopy(node.init)) {
                found = true;
                return
            }
        } else if (node.type === 'AssignmentExpression') {
            if (isPositionalPattern(node.left) && isRestCopy(node.right)) {
                found = true;
                return
            }
        } else if (node.type === 'MemberExpression') {
            if (node.computed && isRestRef(node.object) && isArrayIndexLiteral(node.property)) {
                found = true;
                return
            }
        }

        forEachChild(node, inspect)
    }

    inspect(fnNode.body);
    return found
}

/** @summary Returns the findings, or null when the parser cannot inspect the source. */
function inspectSource(source, file) {
    const comments = [], findings = [], checkedTags = new Set();
    let ast;
    try {
        ast = parse(source, {ecmaVersion: 'latest', sourceType: 'module', locations: true, onComment: comments})
    } catch (error) {
        if (error instanceof SyntaxError) return null;
        throw error
    }
    function reportDiv(owner, key, tag) {
        if (!checkedTags.has(tag)) {
            findings.push({file, rule: 'redundant-vdom-div', name: owner + '.' + key, line: tag.loc.start.line});
            checkedTags.add(tag)
        }
    }
    const {classes, registrations, gatekept} = scanClasses(ast, file),
          plainClasses                       = PLAIN_ES_CLASSES.get(file);
    for (const [declaration, {name, scope}] of classes) {
        if (gatekept.has(declaration)) continue;
        const rule = !registrations.has(declaration)
            ? (isExemptPlainClass(declaration, name, scope, plainClasses) ? null : 'neo-class-setup')
            : hasNonNeoBase(declaration, classes, file) ? 'neo-class-base' : null;
        if (rule) findings.push({file, rule, name, line: declaration.loc.start.line})
    }
    for (const [declaration, className] of registrations) {
        const report        = (rule, name, node) => findings.push({file, rule, name: className + '.' + name, line: node.loc.start.line}),
              routeHandlers = collectRouteHandlers(declaration.body.body),
              nonNeoBase    = hasNonNeoBase(declaration, classes, file),
              setInternals  = SET_INTERNALS.get(file),
              // The JSDoc of an exported class precedes the export keyword, not the class keyword.
              classDoc      = memberComment(source, comments, ast.body.find(statement => statement.declaration === declaration) ?? declaration);
        let previousMethod = '';

        if (!classDoc || /^[\s*]*@(\w+)/m.exec(classDoc.value)?.[1] !== 'summary') {
            findings.push({file, rule: 'class-summary-first', name: classes.get(declaration).name, line: declaration.loc.start.line})
        }
        for (const member of declaration.body.body) {
            const name = keyName(member) ?? member.key?.name ?? '<computed>',
                  doc  = memberComment(source, comments, member);
            if (doc) checkMemberDoc(doc, rule => report(rule, name, doc));

            if (member.type === 'PropertyDefinition' && member.static && name === 'config' && member.value?.type === 'ObjectExpression') {
                let previous;
                for (const prop of member.value.properties) {
                    const key = keyName(prop);
                    if (key === undefined) {
                        previous = undefined;
                        continue
                    }
                    const comment = memberComment(source, comments, prop);
                    if (!comment) report('missing-config-jsdoc', key, prop);
                    else checkMemberDoc(comment, rule => report(rule, key, comment));
                    if (key.endsWith('_') && (!comment || !hasReactiveTag(comment))) report('local-reactive-tag', key, prop);
                    const order = configOrder(key);
                    if (previous !== undefined && order < previous) report('static-config-order', key, prop);
                    previous = order
                }
            }

            if (member.type === 'MethodDefinition') {
                if (member.key.type === 'PrivateIdentifier' &&
                    !(file === 'src/core/Base.mjs' && className === 'Base' && !member.static && name === 'preDestroyHook' && doc)) {
                    report('no-private-methods', '#' + name, member)
                }
                if (name === 'mergeConfig' && member.key.type !== 'PrivateIdentifier' && MERGE_OWNERS.get(file) !== className) {
                    report('leaf-merge-config', name, member)
                }
                if (name === 'construct' && !(file === 'src/core/Base.mjs' && className === 'Base')) {
                    checkConstruct(member.value.body, node => report('leaf-merge-config', name, node))
                }
                if (member.value?.type === 'FunctionExpression') {
                    const memberName = member.kind === 'get' || member.kind === 'set' ? `${member.kind} ${name}`
                        : member.key.type === 'PrivateIdentifier' ? '#' + name : name;

                    if (countLexicalThis(member.value) >= 3) {
                        report('prefer-me-alias', memberName, member)
                    }
                    if (!nonNeoBase && !member.static && !(setInternals?.has(name)) &&
                        hasBatchableAssignments(member.value, name)) {
                        report('prefer-batch-set', memberName, member)
                    }
                    if (member.value.params.length >= 3 && !routeHandlers.has(name) && name !== 'onDataPropertyChange') {
                        report('max-positional-params', memberName, member)
                    }
                    if (declaresConst(member.value)) report('no-method-const', memberName, member);
                    if (usesFunctionKeyword(member.value)) report('no-function-keyword', memberName, member);
                    if (hasInstanceMethodPatch(member.value)) report('no-instance-method-patch', memberName, member);
                    if (hasPositionalRestDodge(member.value)) report('no-positional-rest-dodge', memberName, member);
                    if (!doc || !doc.value.includes('\n') || member.value.params.length && !/^[\s*]*@param\b/m.test(doc.value)) {
                        report('method-jsdoc', memberName, member)
                    }
                    if (doc && /@return\s/.test(doc.value)) report('returns-tag', memberName, doc);
                    if (member.kind === 'method' && !member.static && memberName !== 'construct') {
                        if (previousMethod > name) report('method-order', memberName, member);
                        previousMethod = name
                    }
                }
            }

            checkVdomSlots(member, (key, tag) => reportDiv(className + '.' + name, key, tag))
        }
    }
    visit(ast, node => {
        const callee = node.callee;
        if (node.type === 'CallExpression' && callee?.type === 'MemberExpression' && callee.object.name === 'Neo' &&
            (keyName(callee) === 'app' || keyName(callee) === 'create')) {
            for (const arg of node.arguments) {
                if (arg.type === 'ObjectExpression') checkVdomSlots(arg, (key, tag) => reportDiv('Neo.' + keyName(callee), key, tag))
            }
        }
    });
    return findings
}

/**
 * @summary Finds locally decidable class and doclet violations without requiring generated documentation.
 * @param {String} source Module source.
 * @param {String} file Repository-relative path.
 * @returns {Object[]} Findings with file, rule, member name and line. Syntax errors belong to check-parse.
 */
export function findViolations(source, file) {
    return inspectSource(source, file) ?? []
}

/** @summary Indexes locations by file, rule and member; repeated names retain their multiplicity. */
function groupFindings(findings) {
    const groups = Object.create(null);
    for (const {file, rule, name} of findings) {
        const rules = groups[file] ??= Object.create(null);
        (rules[rule] ??= []).push(name)
    }
    return groups
}

/** @summary Writes one sorted array per file/rule so removing known debt produces a local, readable diff. */
function formatBaseline(groups) {
    const files = Object.keys(groups).sort().map(file => {
        const rules = Object.keys(groups[file]).sort().map(rule =>
            '    ' + JSON.stringify(rule) + ': ' + JSON.stringify(groups[file][rule].sort())
        );
        return '  ' + JSON.stringify(file) + ': {\n' + rules.join(',\n') + '\n  }'
    });
    return '{\n' + files.join(',\n') + '\n}\n'
}

/**
 * @summary Maps a source file to its baseline shard, one per area: the first directory below a scan root.
 * Waves are scoped by area, so two of them in different areas never edit the same shard.
 * @param {String} file Repository-relative source path.
 * @returns {String} Repository-relative shard path.
 */
export function baselineShard(file) {
    const root  = ROOTS.find(prefix => file.startsWith(prefix + '/')),
          parts = file.slice(root.length + 1).split('/');
    return `${BASELINE_DIR}/${parts.length > 1 ? root + '/' + parts[0] : root}.json`
}

/**
 * @summary Merges every baseline shard into one map keyed by source file, from the index when staged.
 * @param {String}  root   Repository root.
 * @param {Boolean} staged Read the staged shards instead of the working tree.
 * @returns {Object} Recorded findings by file and rule.
 */
function readBaseline(root, staged) {
    const baseline = {};
    if (staged) {
        const shards = execFileSync('git', ['ls-files', '-z', '--', BASELINE_DIR], {cwd: root, encoding: 'utf8'})
            .split('\0').filter(shard => shard.endsWith('.json'));
        for (const shard of shards) {
            Object.assign(baseline, JSON.parse(execFileSync('git', ['show', ':' + shard], {cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024})))
        }
    } else {
        const dir = path.join(root, BASELINE_DIR);
        for (const shard of readdirSync(dir, {recursive: true}).filter(shard => shard.endsWith('.json'))) {
            Object.assign(baseline, JSON.parse(readFileSync(path.join(dir, shard), 'utf8')))
        }
    }
    return baseline
}

/**
 * @summary Writes one shard per area with findings and deletes the shards of areas that have none left.
 * @param {String} root   Repository root.
 * @param {Object} groups Findings grouped by file and rule.
 */
function writeBaseline(root, groups) {
    const dir    = path.join(root, BASELINE_DIR),
          shards = Object.create(null);
    for (const file of Object.keys(groups)) {
        (shards[baselineShard(file)] ??= Object.create(null))[file] = groups[file]
    }
    mkdirSync(dir, {recursive: true});
    for (const shard of readdirSync(dir, {recursive: true}).filter(shard => shard.endsWith('.json'))) {
        if (!shards[`${BASELINE_DIR}/${shard.split(path.sep).join('/')}`]) rmSync(path.join(dir, shard))
    }
    for (const [shard, entries] of Object.entries(shards)) {
        mkdirSync(path.dirname(path.join(root, shard)), {recursive: true});
        writeFileSync(path.join(root, shard), formatBaseline(entries))
    }
}

/** @summary Reads tracked sources from the selected snapshot; one batch reads the exact staged blobs. */
function scanFiles(root, {staged, ref, selected}) {
    const options = {cwd: root, maxBuffer: 128 * 1024 * 1024},
          command = ref ? ['ls-tree', '-r', '-z', ref] : ['ls-files', '--stage', '-z'],
          listed  = execFileSync('git', [...command, '--', ...ROOTS], {...options, encoding: 'utf8'}),
          files   = [];
    for (const record of listed.split('\0')) {
        if (!record) continue;
        const tab  = record.indexOf('\t'),
              file = record.slice(tab + 1);
        if (!file.endsWith('.mjs') || selected && !selected.has(file)) continue;
        const [mode, object, stageOrOid] = record.slice(0, tab).split(' ');
        if (!ref && stageOrOid !== '0') throw new Error('Unmerged index entry: ' + file);
        if (mode === '100644' || mode === '100755') files.push({file, oid: ref ? stageOrOid : object})
    }

    let blobs, offset = 0;
    if ((staged || ref) && files.length) {
        blobs = execFileSync('git', ['cat-file', '--batch'], {...options, input: files.map(f => f.oid).join('\n') + '\n'})
    }
    const findings = [], unparsed = new Set();
    for (const {file, oid} of files) {
        let source;
        if (blobs) {
            const end              = blobs.indexOf(10, offset),
                  [id, type, size] = blobs.toString('ascii', offset, end).split(' ');
            if (id !== oid || type !== 'blob' || !/^\d+$/.test(size)) throw new Error('Unreadable staged source: ' + file);
            offset = end + 1;
            source = blobs.toString('utf8', offset, offset + Number(size));
            offset += Number(size) + 1
        } else {
            try {
                source = readFileSync(path.join(root, file), 'utf8')
            } catch (error) {
                if (error.code === 'ENOENT') continue;
                throw error
            }
        }
        const rows = inspectSource(source, file);
        if (rows) findings.push(...rows);
        else unparsed.add(file)
    }
    return {findings, unparsed}
}

/** @summary Matches each finding to one recorded occurrence and reports both new and retired debt. */
function compareBaseline({findings, unparsed}, baseline, selected, checkingPriorSource = false) {
    const remaining = new Map(), messages = [];
    for (const [file, rules] of Object.entries(baseline)) {
        if (selected && !selected.has(file) || !checkingPriorSource && unparsed.has(file)) continue;
        if (!rules || typeof rules !== 'object' || Array.isArray(rules) || !Object.keys(rules).length) {
            throw new Error('Empty or invalid baseline entry: ' + file)
        }
        for (const [rule, names] of Object.entries(rules)) {
            if (!Object.hasOwn(RULES, rule) || !Array.isArray(names) || !names.length || !names.every(name => typeof name === 'string' && name)) {
                throw new Error('Empty or invalid baseline rule in ' + file + ': ' + rule)
            }
            for (const name of names) {
                const key = JSON.stringify([file, rule, name]);
                remaining.set(key, (remaining.get(key) || 0) + 1)
            }
        }
    }
    for (const {file, rule, name, line} of findings) {
        const key = JSON.stringify([file, rule, name]), count = remaining.get(key);
        if (count) {
            if (count === 1) remaining.delete(key);
            else remaining.set(key, count - 1)
        } else if (!checkingPriorSource) {
            messages.push(`${file}:${line} [${rule}] ${name} — ${GUIDELINES} ${RULES[rule]}`)
        }
    }
    for (const [key, count] of remaining) {
        const [file, rule, name] = JSON.parse(key);
        const change             = checkingPriorSource ? 'new baseline occurrence(s) absent from the base revision' : 'retired baseline occurrence(s)';
        messages.push(`${file} [${rule}] ${name} — remove ${count} ${change}. ${GUIDELINES} ${RULES[rule]}`)
    }
    return messages
}

/** @summary Prints the findings present now and absent at a ref, by file and rule; repeated names keep their multiplicity. */
function reportSince(findings, prior, ref) {
    const before = groupFindings(prior),
          added  = findings.filter(({file, rule, name}) => {
              const names = before[file]?.[rule], index = names?.indexOf(name) ?? -1;
              if (index !== -1) names.splice(index, 1);
              return index === -1
          }),
          groups = groupFindings(added);

    for (const file of Object.keys(groups).sort()) {
        console.log(file);
        for (const rule of Object.keys(groups[file]).sort()) {
            console.log(`  ${rule} (${groups[file][rule].length}): ${groups[file][rule].sort().join(', ')}`)
        }
    }
    if (added.length) {
        console.log(`check-coding-guidelines: ${added.length} finding(s) added since ${ref}.`);
        process.exitCode = 1
    } else {
        console.log(`check-coding-guidelines: OK — no findings added since ${ref}.`)
    }
}

/** @summary Runs the repository scan, compares only the staged paths against the staged baseline, or lists the findings added since a ref. */
function main(args) {
    const root   = execFileSync('git', ['rev-parse', '--show-toplevel'], {encoding: 'utf8'}).trim(),
          staged = args.includes('--staged'),
          write  = args.includes('--write-baseline'),
          since  = args.includes('--since') ? args[args.indexOf('--since') + 1] : undefined,
          paths  = args.filter(arg => !arg.startsWith('--') && arg !== since);
    if (args.some(arg => arg.startsWith('--') && !['--staged', '--write-baseline', '--since'].includes(arg)) ||
        write && (staged || paths.length) ||
        args.includes('--since') && (!since || since.startsWith('-') || staged || write || paths.length)) {
        throw new Error('Usage: check-coding-guidelines.mjs [--staged | --write-baseline | --since <ref> | paths...]')
    }
    let selected;
    if (staged) {
        const changed = execFileSync('git', ['diff', '--cached', '--name-only', '--no-renames', '-z'], {cwd: root, encoding: 'utf8'}).split('\0');
        if (!changed.some(file => file.startsWith(BASELINE_DIR + '/') ||
            ['buildScripts/util/check-coding-guidelines.mjs', 'buildScripts/util/codingGuidelinesJsdoc.mjs'].includes(file))) {
            selected = new Set(changed)
        }
    } else if (paths.length) {
        selected = new Set(paths.map(file => path.relative(root, path.resolve(file)).split(path.sep).join('/')))
    }
    const snapshot             = scanFiles(root, {staged, selected}),
          {findings, unparsed} = snapshot;
    if (since) {
        reportSince(findings, scanFiles(root, {ref: since}).findings, since);
        return
    }
    if (write) {
        if (unparsed.size) throw new Error('Cannot remeasure unparseable source: ' + [...unparsed].join(', '));
        writeBaseline(root, groupFindings(findings));
        console.log(`Recorded ${findings.length} existing coding-guideline findings in ${BASELINE_DIR}/.`);
        return
    }
    const baseline = readBaseline(root, staged),
          messages = compareBaseline(snapshot, baseline, selected);
    // A regenerated ledger can agree perfectly with a regression. When the ledger changes, prove
    // that its entries already existed in the PR base (or local HEAD) using this same analyzer.
    const ref = process.env.BASE_SHA || execFileSync('git', ['rev-parse', '--revs-only', 'HEAD'], {cwd: root, encoding: 'utf8'}).trim();
    if (!messages.length && ref && execFileSync('git', ['diff', ...(staged ? ['--cached'] : []), '--name-only', ref, '--', BASELINE_DIR],
        {cwd: root, encoding: 'utf8'}).trim()) {
        const recorded = new Set(Object.keys(baseline));
        messages.push(...compareBaseline(scanFiles(root, {ref, selected: recorded}), baseline, recorded, true))
    }
    if (messages.length) {
        messages.forEach(message => console.error(message));
        process.exitCode = 1
    } else {
        console.log(`check-coding-guidelines: OK — ${findings.length} existing finding(s) in the checked paths.`)
    }
}

if (isEntryModule(import.meta.url)) {
    try {
        main(process.argv.slice(2))
    } catch (error) {
        console.error('check-coding-guidelines:', error.message);
        process.exitCode = 1
    }
}
