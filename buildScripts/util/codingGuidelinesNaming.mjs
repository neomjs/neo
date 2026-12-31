/**
 * @module buildScripts/util/codingGuidelinesNaming
 * @summary AST inspection for Neo-owned `SCREAMING_SNAKE_CASE` identifiers with lexical `me = this`
 * binding resolution, pattern-default traversal, and order-independent imported re-export detection.
 */
import {bindingNames, forEachChild} from '../docs/parser/index.mjs';

const screamingSnakePattern = /^_?[A-Z][A-Z0-9]*_[A-Z0-9_]+$/;

/**
 * @summary Reports whether a receiver expression denotes the current instance (`this` or an unshadowed `me = this` alias).
 * @param {Object|null} node
 * @param {Boolean}     meIsInstance
 * @returns {Boolean}
 */
export function isSelfReceiver(node, meIsInstance) {
    return node?.type === 'ThisExpression' || meIsInstance && node?.type === 'Identifier' && node.name === 'me'
}

/**
 * @summary Reports whether a statement list directly declares a local `me` binding.
 * @param {Object[]} statements
 * @param {Boolean}  [includeVar=false]
 * @returns {Boolean}
 */
function declaresMe(statements, includeVar = false) {
    for (const stmt of statements || []) {
        if (stmt?.type === 'VariableDeclaration' && (includeVar || stmt.kind !== 'var')) {
            if (stmt.declarations.some(decl => bindingNames(decl.id).includes('me'))) return true
        } else if (stmt?.type === 'FunctionDeclaration' || stmt?.type === 'ClassDeclaration') {
            if (stmt.id?.name === 'me') return true
        }
    }
    return false
}

/**
 * @summary Reports whether any unshadowed assignment, update, loop target, or `var` redeclaration mutates the active lexical `me` binding.
 * @param {Object[]}    roots
 * @param {Object}      [options]
 * @param {Boolean}     [options.isVar=false]
 * @param {Object|null} [options.selfDecl=null]
 * @returns {Boolean}
 */
function hasMeMutation(roots, {isVar = false, selfDecl = null} = {}) {
    let mutated = false;

    function scan(node) {
        if (!node || typeof node !== 'object' || mutated) return;
        if (node.type === 'AssignmentExpression' && bindingNames(node.left).includes('me') ||
            node.type === 'UpdateExpression' && node.argument?.type === 'Identifier' && node.argument.name === 'me') {
            mutated = true;
            return
        }
        if (node.type === 'VariableDeclaration' && isVar && node.kind === 'var') {
            for (const decl of node.declarations) {
                if (decl !== selfDecl && bindingNames(decl.id).includes('me')) {
                    mutated = true;
                    return
                }
            }
        }
        if (node.type === 'BlockStatement') {
            if (declaresMe(node.body, false)) return
        } else if (node.type === 'StaticBlock') {
            if (declaresMe(node.body, true)) return
        } else if (node.type === 'SwitchStatement') {
            scan(node.discriminant);
            if (node.cases.some(branch => declaresMe(branch.consequent, false))) return;
            for (const branch of node.cases) scan(branch);
            return
        } else if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
            if (node.id?.name === 'me' || node.params.flatMap(bindingNames).includes('me')) return;
            if (node.body?.type === 'BlockStatement' && declaresMe(node.body.body, true)) {
                for (const param of node.params) scan(param);
                return
            }
        } else if (node.type === 'CatchClause') {
            if (bindingNames(node.param).includes('me')) return
        } else if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
            if (node.id?.name === 'me') {
                scan(node.superClass);
                return
            }
        } else if (/^For(In|Of)Statement$/.test(node.type)) {
            if (node.left?.type === 'VariableDeclaration') {
                if (node.left.declarations.some(decl => bindingNames(decl.id).includes('me'))) {
                    if (isVar && node.left.kind === 'var') {
                        mutated = true
                    }
                    return
                }
            } else if (bindingNames(node.left).includes('me')) {
                mutated = true;
                return
            }
        } else if (node.type === 'ForStatement' && node.init?.type === 'VariableDeclaration') {
            if (node.init.kind !== 'var' && node.init.declarations.some(decl => bindingNames(decl.id).includes('me'))) {
                return
            }
        }

        forEachChild(node, scan)
    }

    for (const root of roots) scan(root);
    return mutated
}

/**
 * @summary Reports every Neo-owned `SCREAMING_SNAKE_CASE` declaration, parameter, import binding, class member, `this`/`me` field assignment, re-export specifier, or unquoted object key.
 * @param {Object}   ast
 * @param {String}   file
 * @param {Map}      classes
 * @param {Map}      registrations
 * @param {Object[]} findings
 */
export function inspectScreamingSnakeCase(ast, file, classes, registrations, findings) {
    const classStack    = [],
          importedNames = new Set(),
          report        = (name, node, owner = null) => {
              if (!name || !screamingSnakePattern.test(name)) return;
              findings.push({file, rule: 'no-screaming-snake-case', name: owner ? owner + '.' + name : name, line: node.loc.start.line})
          };

    // ESM imports are hoisted module-wide; collect unaliased specifiers before walking so
    // `export {A_BB}; import {A_BB} from './x.mjs';` is classified identically in either order.
    for (const stmt of ast.body || []) {
        if (stmt?.type !== 'ImportDeclaration') continue;
        for (const spec of stmt.specifiers) {
            if (spec.type === 'ImportSpecifier') {
                const imported = spec.imported?.name ?? spec.imported?.value;
                if (spec.local?.name && spec.local.name === imported) importedNames.add(spec.local.name)
            }
        }
    }

    function walkPattern(pattern, meIsInstance, meOwner, fnBody) {
        if (!pattern) return;
        if (pattern.type === 'Identifier') {
            report(pattern.name, pattern)
        } else if (pattern.type === 'ObjectPattern') {
            for (const prop of pattern.properties) {
                if (prop.type === 'RestElement') {
                    walkPattern(prop.argument, meIsInstance, meOwner, fnBody)
                } else {
                    if (prop.computed) walk(prop.key, meIsInstance, meOwner, fnBody);
                    walkPattern(prop.value, meIsInstance, meOwner, fnBody)
                }
            }
        } else if (pattern.type === 'ArrayPattern') {
            for (const element of pattern.elements) walkPattern(element, meIsInstance, meOwner, fnBody)
        } else if (pattern.type === 'AssignmentPattern') {
            walkPattern(pattern.left, meIsInstance, meOwner, fnBody);
            walk(pattern.right, meIsInstance, meOwner, fnBody)
        } else if (pattern.type === 'RestElement') {
            walkPattern(pattern.argument, meIsInstance, meOwner, fnBody)
        }
    }

    function walkStatements(statements, scopeRoots, meIsInstance, meOwner, fnBody) {
        let blockMe      = meIsInstance,
            blockMeOwner = meOwner;

        for (const stmt of statements) {
            if (stmt?.type === 'VariableDeclaration') {
                const isVar = stmt.kind === 'var';
                for (const decl of stmt.declarations) {
                    walkPattern(decl.id, blockMe, blockMeOwner, fnBody);
                    walk(decl.init, blockMe, blockMeOwner, fnBody);
                    if (bindingNames(decl.id).includes('me')) {
                        const mutated = hasMeMutation(isVar ? fnBody : scopeRoots, {isVar, selfDecl: decl});
                        blockMe       = !mutated && decl.id.type === 'Identifier' && decl.init?.type === 'ThisExpression';
                        blockMeOwner  = blockMe ? classStack.at(-1) ?? null : null
                    }
                }
                continue
            }
            walk(stmt, blockMe, blockMeOwner, fnBody)
        }
        return {me: blockMe, owner: blockMeOwner}
    }

    function walk(node, meIsInstance = false, meOwner = null, fnBody = ast.body || []) {
        if (!node || typeof node !== 'object') return;
        if (node.type === 'Program' || node.type === 'StaticBlock') {
            walkStatements(node.body, node.body, meIsInstance, meOwner, node.body);
            return
        }
        if (node.type === 'BlockStatement') {
            walkStatements(node.body, node.body, meIsInstance, meOwner, fnBody);
            return
        }
        if (node.type === 'SwitchStatement') {
            walk(node.discriminant, meIsInstance, meOwner, fnBody);
            const switchRoots = node.cases.flatMap(branch => branch.consequent);
            let   switchMe    = meIsInstance,
                  switchOwner = meOwner;
            for (const branch of node.cases) {
                walk(branch.test, switchMe, switchOwner, fnBody);
                ({me: switchMe, owner: switchOwner} = walkStatements(branch.consequent, switchRoots, switchMe, switchOwner, fnBody))
            }
            return
        }
        if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression') {
            if (node.id) report(node.id.name, node.id);
            const shadowsMe  = node.id?.name === 'me' || node.params.flatMap(bindingNames).includes('me'),
                  nextMe     = shadowsMe ? false : meIsInstance,
                  nextOwner  = shadowsMe ? null : meOwner,
                  nextFnBody = node.body?.type === 'BlockStatement' ? node.body.body : [node.body];
            for (const param of node.params) walkPattern(param, nextMe, nextOwner, nextFnBody);
            walk(node.body, nextMe, nextOwner, nextFnBody);
            return
        }
        if (node.type === 'CatchClause') {
            const shadowsMe = bindingNames(node.param).includes('me'),
                  nextMe    = shadowsMe ? false : meIsInstance,
                  nextOwner = shadowsMe ? null : meOwner;
            if (node.param) walkPattern(node.param, nextMe, nextOwner, fnBody);
            walk(node.body, nextMe, nextOwner, fnBody);
            return
        }
        if (/^For(In|Of)Statement$/.test(node.type) && node.left?.type === 'VariableDeclaration') {
            const names     = node.left.declarations.flatMap(decl => bindingNames(decl.id)),
                  shadowsMe = names.includes('me'),
                  nextMe    = shadowsMe ? false : meIsInstance,
                  nextOwner = shadowsMe ? null : meOwner;
            for (const decl of node.left.declarations) {
                walkPattern(decl.id, nextMe, nextOwner, fnBody);
                walk(decl.init, nextMe, nextOwner, fnBody)
            }
            walk(node.right, meIsInstance, meOwner, fnBody);
            walk(node.body, nextMe, nextOwner, fnBody);
            return
        }
        if (node.type === 'ForStatement' && node.init?.type === 'VariableDeclaration') {
            const isVar = node.init.kind === 'var',
                  decls = node.init.declarations;
            let   forMe  = meIsInstance,
                  forOwn = meOwner;

            for (let i = 0; i < decls.length; i++) {
                const decl = decls[i];
                walkPattern(decl.id, forMe, forOwn, fnBody);
                walk(decl.init, forMe, forOwn, fnBody);
                if (bindingNames(decl.id).includes('me')) {
                    const roots   = isVar ? fnBody : [...decls.slice(i + 1), node.test, node.update, node.body],
                          mutated = hasMeMutation(roots, {isVar, selfDecl: decl});
                    forMe  = !mutated && decl.id.type === 'Identifier' && decl.init?.type === 'ThisExpression';
                    forOwn = forMe ? classStack.at(-1) ?? null : null
                }
            }
            walk(node.test, forMe, forOwn, fnBody);
            walk(node.update, forMe, forOwn, fnBody);
            walk(node.body, forMe, forOwn, fnBody);
            return
        }
        if (node.type === 'VariableDeclarator') {
            walkPattern(node.id, meIsInstance, meOwner, fnBody);
            walk(node.init, meIsInstance, meOwner, fnBody);
            return
        }

        const isClass = node.type === 'ClassDeclaration' || node.type === 'ClassExpression';
        if (isClass) {
            if (node.id) report(node.id.name, node.id);
            classStack.push(registrations.get(node) ?? classes.get(node)?.name ?? node.id?.name ?? null)
        } else if (node.type === 'ImportDeclaration') {
            for (const spec of node.specifiers) {
                if (spec.type === 'ImportDefaultSpecifier' || spec.type === 'ImportNamespaceSpecifier') {
                    report(spec.local?.name, spec.local)
                } else if (spec.type === 'ImportSpecifier') {
                    const imported = spec.imported?.name ?? spec.imported?.value;
                    if (spec.local?.name !== imported) report(spec.local?.name, spec.local)
                }
            }
        } else if ((node.type === 'PropertyDefinition' || node.type === 'MethodDefinition') && !node.computed) {
            const owner = classStack.at(-1);
            if (node.key.type === 'Identifier') {
                report(node.key.name, node.key, owner)
            } else if (node.key.type === 'PrivateIdentifier' && screamingSnakePattern.test(node.key.name)) {
                const memberName = '#' + node.key.name;
                findings.push({file, rule: 'no-screaming-snake-case', name: owner ? owner + '.' + memberName : memberName, line: node.key.loc.start.line})
            }
        } else if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' &&
            !node.left.computed && node.left.property.type === 'Identifier' &&
            isSelfReceiver(node.left.object, meIsInstance)) {
            const owner = node.left.object.type === 'ThisExpression' ? classStack.at(-1) : meOwner;
            report(node.left.property.name, node.left.property, owner)
        } else if (node.type === 'ObjectExpression') {
            for (const prop of node.properties) {
                if (prop.type === 'Property' && !prop.computed && prop.key.type === 'Identifier') {
                    report(prop.key.name, prop.key)
                }
            }
        } else if (node.type === 'ExportNamedDeclaration' && Array.isArray(node.specifiers)) {
            for (const spec of node.specifiers) {
                if (spec.type === 'ExportSpecifier' && spec.exported?.type === 'Identifier' &&
                    (node.source !== null || spec.local?.name !== spec.exported.name || importedNames.has(spec.local?.name))) {
                    report(spec.exported.name, spec.exported)
                }
            }
        } else if (node.type === 'ExportAllDeclaration' && node.exported?.type === 'Identifier') {
            report(node.exported.name, node.exported)
        }

        forEachChild(node, child => walk(child, meIsInstance, meOwner, fnBody));
        if (isClass) classStack.pop()
    }

    walk(ast)
}
