import Base from '../core/Base.mjs';

const
    forbiddenNames      = new Set(['__proto__', 'constructor', 'globalThis', 'Neo', 'prototype', 'this']),
    forbiddenProperties = new Set(['__proto__', 'constructor', 'prototype']),
    identifierStartRE   = /[A-Za-z_$]/,
    identifierPartRE    = /[\w$]/,
    plainPathRE         = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/,
    reservedLiterals    = new Set(['false', 'null', 'true']);

/**
 * @summary Parses, caches, and safely evaluates declarative binding expressions and templates for `Neo.state.Provider`.
 *
 * Implements a zero-`eval`, zero-`new Function` recursive-descent parser and evaluator for declarative
 * string bindings and formulas:
 * - Bare safe paths (e.g. `'user.name'`) are detected via {@link #isPlainPath} so `Provider` can keep its
 *   direct lookup fast-path.
 * - Strings containing `{...}` are parsed as templates (with `{{` / `}}` escaping literal braces). A template
 *   consisting of a single `{expr}` with no surrounding text preserves the evaluated value's runtime type.
 * - All other strings are parsed as expressions supporting literals (`true`, `false`, `null`, numbers,
 *   single/double-quoted strings, arrays), paths, computed member access, `!` / unary `-` / `+`,
 *   `* / %`, `+ -`, `< <= > >=`, `=== !==`, `&& || ??`, `a ? b : c`, parentheses, and named format pipes
 *   (`value | formatName(arg1, arg2)`), resolved lazily via `Neo.util.Format.format(...)`.
 * - Prototype-chain and global escape vectors (`constructor`, `prototype`, `__proto__`, `this`, `globalThis`,
 *   `Neo`), arbitrary function calls, and assignments are refused at parse time and on dynamic property access.
 *
 * @class Neo.state.Expression
 * @extends Neo.core.Base
 * @singleton
 */
class Expression extends Base {
    static config = {
        /**
         * @member {String} className='Neo.state.Expression'
         * @protected
         */
        className: 'Neo.state.Expression',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Compiled expression/template cache keyed by `${mode}:${source}`.
     * @member {Map.<String, Object>} #cache
     * @private
     */
    #cache = new Map()

    /**
     * Applies a named format pipe lazily through `Neo.util.Format.format({name, value, args, component, locale})`.
     * @param {Object}                  data           Format invocation options
     * @param {Array}                   data.args      Evaluated format arguments
     * @param {Neo.component.Base|null} data.component Receiving component for reactive locale lookup
     * @param {String|null}             data.locale    Optional explicit BCP 47 locale tag
     * @param {String}                  data.name      Registered format name
     * @param {Number}                  data.position  Character position in source for diagnostics
     * @param {String}                  data.source    Original expression source string
     * @param {*}                       data.value     Input value to format
     * @returns {*}
     * @protected
     */
    applyFormat(data) {
        let {args, component=null, locale=null, name, position=0, source='', value} = data,
            Format = Neo.ns('Neo.util.Format', false);

        if (!Format || typeof Format.format !== 'function') {
            throw this.createError({
                message: `Unknown format "${name}"`,
                position,
                source
            })
        }

        try {
            return Format.format({args, component, locale, name, value})
        } catch (error) {
            throw this.createError({
                message: error?.message || `Format "${name}" failed`,
                position,
                source
            })
        }
    }

    /**
     * Clears the compiled expression cache. Primarily useful for isolated test teardown.
     */
    clearCache() {
        this.#cache.clear()
    }

    /**
     * Builds a structured expression error annotated with source and character position.
     * @param {Object} data          Error payload
     * @param {String} data.message  Human-readable diagnostic message
     * @param {Number} data.position Zero-based character offset in source
     * @param {String} data.source   Original expression source string
     * @returns {Error}
     * @protected
     */
    createError(data) {
        let {message, position=0, source=''} = data,
            error = new Error(message);

        error.position = position;
        error.source   = source;

        return error
    }

    /**
     * Parses (with caching) and synchronously evaluates an expression, path, or template against `options.data`.
     * Throws a positioned Error when `source` is invalid or triggers a runtime security/format refusal.
     * @param {String|Object}           source              Expression/template string or pre-compiled descriptor
     * @param {Object}                  [options={}]        Evaluation options
     * @param {Neo.component.Base|null} [options.component] Receiving component for reactive locale lookup
     * @param {Object}                  [options.data]      Hierarchical state data proxy or plain data object
     * @param {String|null}             [options.locale]    Optional explicit BCP 47 locale tag
     * @param {String}                  [options.mode='auto'] Parse mode (`'auto'`, `'expression'`, `'template'`)
     * @returns {*}
     */
    evaluate(source, options={}) {
        let me       = this,
            compiled = typeof source === 'string' ? me.parse(source, options.mode || 'auto') : source;

        if (!compiled) {
            throw me.createError({
                message : 'Expression must be a string or compiled descriptor',
                position: 0,
                source  : String(source ?? '')
            })
        }

        if (compiled.error) {
            throw me.createError(compiled.error)
        }

        return me.evaluateCompiled(compiled, options)
    }

    /**
     * Evaluates a pre-compiled descriptor produced by {@link #parse}.
     * @param {Object}                  compiled            Compiled descriptor (`{ast, mode, singleExpr, source}`)
     * @param {Object}                  [options={}]        Evaluation options
     * @param {Neo.component.Base|null} [options.component] Receiving component for reactive locale lookup
     * @param {Object}                  [options.data]      Hierarchical state data proxy or plain data object
     * @param {String|null}             [options.locale]    Optional explicit BCP 47 locale tag
     * @returns {*}
     */
    evaluateCompiled(compiled, options={}) {
        let me = this;

        if (compiled.error) {
            throw me.createError(compiled.error)
        }

        if (compiled.mode === 'template') {
            let parts = compiled.ast;

            if (compiled.singleExpr) {
                return me.evaluateNode(parts[0].ast, options)
            }

            let i      = 0,
                len    = parts.length,
                output = '',
                part, val;

            for (; i < len; i++) {
                part = parts[i];

                if (part.type === 'text') {
                    output += part.value
                } else {
                    val     = me.evaluateNode(part.ast, options);
                    output += val == null ? '' : String(val)
                }
            }

            return output
        }

        return me.evaluateNode(compiled.ast, options)
    }

    /**
     * Parses and evaluates a single expression (never treating `{...}` as a template).
     * @param {String}                  source              Expression string
     * @param {Object}                  [options={}]        Evaluation options
     * @param {Neo.component.Base|null} [options.component] Receiving component for reactive locale lookup
     * @param {Object}                  [options.data]      Hierarchical state data proxy or plain data object
     * @param {String|null}             [options.locale]    Optional explicit BCP 47 locale tag
     * @returns {*}
     */
    evaluateExpression(source, options={}) {
        return this.evaluate(source, {...options, mode: 'expression'})
    }

    /**
     * Evaluates one AST node against `options.data`.
     * @param {Object} node    Parsed AST node
     * @param {Object} options Evaluation options (`{component, data, locale}`)
     * @returns {*}
     * @protected
     */
    evaluateNode(node, options) {
        let me   = this,
            data = options.data;

        if (node.type === 'literal') {
            return node.value
        }

        if (node.type === 'path') {
            return me.resolvePath(node, data)
        }

        if (node.type === 'array') {
            let elements = node.elements,
                i        = 0,
                len      = elements.length,
                result   = new Array(len);

            for (; i < len; i++) {
                result[i] = me.evaluateNode(elements[i], options)
            }

            return result
        }

        if (node.type === 'member') {
            let obj = me.evaluateNode(node.object, options),
                key;

            if (obj == null) {
                return undefined
            }

            key = node.computed ? me.evaluateNode(node.property, options) : node.property;

            if (key == null) {
                return undefined
            }

            if (forbiddenProperties.has(String(key))) {
                throw me.createError({
                    message : `Access to "${key}" is not allowed`,
                    position: node.position,
                    source  : node.source
                })
            }

            return obj[key]
        }

        if (node.type === 'unary') {
            let arg = me.evaluateNode(node.argument, options);

            if (node.operator === '!') {
                return !arg
            }

            if (node.operator === '-') {
                return -arg
            }

            return +arg
        }

        if (node.type === 'logical') {
            let left = me.evaluateNode(node.left, options);

            if (node.operator === '&&') {
                return left ? me.evaluateNode(node.right, options) : left
            }

            if (node.operator === '||') {
                return left ? left : me.evaluateNode(node.right, options)
            }

            return left !== null && left !== undefined ? left : me.evaluateNode(node.right, options)
        }

        if (node.type === 'binary') {
            let left  = me.evaluateNode(node.left, options),
                right = me.evaluateNode(node.right, options),
                op    = node.operator;

            if (op === '+')   return left + right;
            if (op === '-')   return left - right;
            if (op === '*')   return left * right;
            if (op === '/')   return left / right;
            if (op === '%')   return left % right;
            if (op === '<')   return left < right;
            if (op === '<=')  return left <= right;
            if (op === '>')   return left > right;
            if (op === '>=')  return left >= right;
            if (op === '===') return left === right;
            if (op === '!==') return left !== right
        }

        if (node.type === 'conditional') {
            return me.evaluateNode(node.test, options)
                ? me.evaluateNode(node.consequent, options)
                : me.evaluateNode(node.alternate, options)
        }

        if (node.type === 'pipe') {
            let value  = me.evaluateNode(node.value, options),
                rawArg = node.args,
                len    = rawArg.length,
                args   = new Array(len),
                i      = 0;

            for (; i < len; i++) {
                args[i] = me.evaluateNode(rawArg[i], options)
            }

            return me.applyFormat({
                args,
                component: options.component ?? null,
                locale   : options.locale ?? null,
                name     : node.name,
                position : node.position,
                source   : node.source,
                value
            })
        }

        return undefined
    }

    /**
     * Parses and evaluates a template string (preserving type when the template is a single `{expr}` with no surrounding text).
     * @param {String}                  source              Template string
     * @param {Object}                  [options={}]        Evaluation options
     * @param {Neo.component.Base|null} [options.component] Receiving component for reactive locale lookup
     * @param {Object}                  [options.data]      Hierarchical state data proxy or plain data object
     * @param {String|null}             [options.locale]    Optional explicit BCP 47 locale tag
     * @returns {*}
     */
    evaluateTemplate(source, options={}) {
        return this.evaluate(source, {...options, mode: 'template'})
    }

    /**
     * Returns true when `source` is a safe bare dotted data path eligible for direct lookup and `twoWay` bindings.
     * Excludes expressions, templates, literals (`true`/`false`/`null`), `stores.*` paths, and forbidden names.
     * @param {String} source Candidate binding string
     * @returns {Boolean}
     */
    isPlainPath(source) {
        if (typeof source !== 'string' || !plainPathRE.test(source)) {
            return false
        }

        let segments = source.split('.'),
            first    = segments[0],
            i        = 0,
            len      = segments.length;

        if (first === 'stores' || (len === 1 && reservedLiterals.has(first))) {
            return false
        }

        for (; i < len; i++) {
            if (forbiddenNames.has(segments[i])) {
                return false
            }
        }

        return true
    }

    /**
     * Parses and caches a binding expression or template string.
     * Returns `{ast, mode, singleExpr, source}` on success or `{error: {message, position, source}, mode, source}` on failure.
     * @param {String} source        Expression or template string
     * @param {String} [mode='auto'] Parse mode (`'auto'`, `'expression'`, `'template'`)
     * @returns {Object}
     */
    parse(source, mode='auto') {
        let me = this;

        if (typeof source !== 'string') {
            return {
                error : {message: 'Expression must be a string', position: 0, source: String(source ?? '')},
                mode,
                source: String(source ?? '')
            }
        }

        let cacheKey = `${mode}:${source}`,
            cached   = me.#cache.get(cacheKey);

        if (cached) {
            return cached
        }

        let resolvedMode = mode === 'auto'
            ? (source.includes('{') || source.includes('}') ? 'template' : 'expression')
            : mode,
            result;

        try {
            if (resolvedMode === 'template') {
                result = me.parseTemplate(source)
            } else {
                let ast = me.parseExpressionSource({offset: 0, slice: source, source});

                result = {
                    ast,
                    mode      : ast.type === 'path' && me.isPlainPath(source) ? 'path' : 'expression',
                    singleExpr: false,
                    source
                }
            }
        } catch (error) {
            result = {
                error: {
                    message : error.message,
                    position: error.position ?? 0,
                    source
                },
                mode  : resolvedMode,
                source
            }
        }

        me.#cache.set(cacheKey, result);

        return result
    }

    /**
     * Parses additive (`+`, `-`) binary expressions.
     * @param {Object} state Parser cursor state
     * @returns {Object}
     * @protected
     */
    parseAdditive(state) {
        let me   = this,
            node = me.parseMultiplicative(state),
            tok;

        while ((tok = state.tokens[state.index]) && (tok.type === '+' || tok.type === '-')) {
            state.index++;
            node = {left: node, operator: tok.type, right: me.parseMultiplicative(state), type: 'binary'}
        }

        return node
    }

    /**
     * Parses equality (`===`, `!==`) binary expressions.
     * @param {Object} state Parser cursor state
     * @returns {Object}
     * @protected
     */
    parseEquality(state) {
        let me   = this,
            node = me.parseRelational(state),
            tok;

        while ((tok = state.tokens[state.index]) && (tok.type === '===' || tok.type === '!==')) {
            state.index++;
            node = {left: node, operator: tok.type, right: me.parseRelational(state), type: 'binary'}
        }

        return node
    }

    /**
     * Tokenizes and parses one expression slice with character offsets anchored to `source`.
     * @param {Object} data        Slice parse options
     * @param {Number} data.offset Character offset of `slice` inside `source`
     * @param {String} data.slice  Expression substring to parse
     * @param {String} data.source Full original expression or template string
     * @returns {Object}
     * @protected
     */
    parseExpressionSource(data) {
        let me = this,
            {offset=0, slice, source} = data,
            tokens                    = me.tokenize({offset, slice, source});

        return me.parseExpressionTokens({offset, source, tokens})
    }

    /**
     * Parses a pre-tokenized expression stream into an AST node.
     * @param {Object}   data        Token stream parse options
     * @param {Number}   [data.offset=0] Character offset for empty-expression diagnostics
     * @param {String}   data.source Full original expression or template string
     * @param {Object[]} data.tokens Token list produced by {@link #tokenize}
     * @returns {Object}
     * @protected
     */
    parseExpressionTokens(data) {
        let me = this,
            {offset=0, source, tokens} = data;

        if (tokens.length === 0) {
            throw me.createError({
                message : 'Empty expression',
                position: offset,
                source
            })
        }

        let state = {index: 0, source, tokens},
            node  = me.parsePipe(state);

        if (state.index < tokens.length) {
            let extra = tokens[state.index];

            throw me.createError({
                message : `Unexpected token "${extra.raw}"`,
                position: extra.position,
                source
            })
        }

        return node
    }

    /**
     * Parses logical AND (`&&`) expressions.
     * @param {Object} state Parser cursor state
     * @returns {Object}
     * @protected
     */
    parseLogicalAnd(state) {
        let me   = this,
            node = me.parseEquality(state),
            tok;

        while ((tok = state.tokens[state.index]) && tok.type === '&&') {
            state.index++;
            node = {left: node, operator: '&&', right: me.parseEquality(state), type: 'logical'}
        }

        return node
    }

    /**
     * Parses logical OR (`||`) expressions.
     * @param {Object} state Parser cursor state
     * @returns {Object}
     * @protected
     */
    parseLogicalOr(state) {
        let me   = this,
            node = me.parseLogicalAnd(state),
            tok;

        while ((tok = state.tokens[state.index]) && tok.type === '||') {
            state.index++;
            node = {left: node, operator: '||', right: me.parseLogicalAnd(state), type: 'logical'}
        }

        return node
    }

    /**
     * Parses multiplicative (`*`, `/`, `%`) binary expressions.
     * @param {Object} state Parser cursor state
     * @returns {Object}
     * @protected
     */
    parseMultiplicative(state) {
        let me   = this,
            node = me.parseUnary(state),
            tok;

        while ((tok = state.tokens[state.index]) && (tok.type === '*' || tok.type === '/' || tok.type === '%')) {
            state.index++;
            node = {left: node, operator: tok.type, right: me.parseUnary(state), type: 'binary'}
        }

        return node
    }

    /**
     * Parses nullish coalescing (`??`) expressions.
     * @param {Object} state Parser cursor state
     * @returns {Object}
     * @protected
     */
    parseNullish(state) {
        let me   = this,
            node = me.parseLogicalOr(state),
            tok;

        while ((tok = state.tokens[state.index]) && tok.type === '??') {
            state.index++;
            node = {left: node, operator: '??', right: me.parseLogicalOr(state), type: 'logical'}
        }

        return node
    }

    /**
     * Parses format pipes (`expr | formatName` or `expr | formatName(arg1, arg2)`).
     * @param {Object} state Parser cursor state
     * @returns {Object}
     * @protected
     */
    parsePipe(state) {
        let me   = this,
            node = me.parseTernary(state),
            tok;

        while ((tok = state.tokens[state.index]) && tok.type === '|') {
            let pipePos = tok.position,
                nameTok, args;

            state.index++;
            nameTok = state.tokens[state.index];

            if (!nameTok || nameTok.type !== 'identifier') {
                throw me.createError({
                    message : 'Expected format name after "|"',
                    position: nameTok ? nameTok.position : pipePos,
                    source  : state.source
                })
            }

            state.index++;
            args = [];

            if (state.tokens[state.index]?.type === '(') {
                state.index++;

                if (state.tokens[state.index]?.type !== ')') {
                    args.push(me.parseTernary(state));

                    while (state.tokens[state.index]?.type === ',') {
                        state.index++;
                        args.push(me.parseTernary(state))
                    }
                }

                if (state.tokens[state.index]?.type !== ')') {
                    let cur = state.tokens[state.index];

                    throw me.createError({
                        message : `Expected ")" after arguments for format "${nameTok.value}"`,
                        position: cur ? cur.position : state.source.length,
                        source  : state.source
                    })
                }

                state.index++
            }

            node = {
                args,
                name    : nameTok.value,
                position: nameTok.position,
                source  : state.source,
                type    : 'pipe',
                value   : node
            }
        }

        return node
    }

    /**
     * Parses postfix member accesses (`.prop`, `[expr]`) and refuses function call syntax `(...)`.
     * @param {Object} state Parser cursor state
     * @returns {Object}
     * @protected
     */
    parsePostfix(state) {
        let me   = this,
            node = me.parsePrimary(state),
            tok;

        while ((tok = state.tokens[state.index])) {
            if (tok.type === '.') {
                let dotPos = tok.position,
                    propTok;

                state.index++;
                propTok = state.tokens[state.index];

                if (!propTok || (propTok.type !== 'identifier' && propTok.type !== 'boolean' && propTok.type !== 'null')) {
                    throw me.createError({
                        message : 'Expected property name after "."',
                        position: propTok ? propTok.position : dotPos,
                        source  : state.source
                    })
                }

                if (forbiddenProperties.has(propTok.raw)) {
                    throw me.createError({
                        message : `Access to "${propTok.raw}" is not allowed`,
                        position: propTok.position,
                        source  : state.source
                    })
                }

                state.index++;

                if (node.type === 'path') {
                    let segments = [...node.segments, propTok.raw];

                    node = {
                        fullPath   : segments.join('.'),
                        isStorePath: segments[0] === 'stores',
                        position   : node.position,
                        segments,
                        source     : state.source,
                        type       : 'path'
                    }
                } else {
                    node = {
                        computed: false,
                        object  : node,
                        position: propTok.position,
                        property: propTok.raw,
                        source  : state.source,
                        type    : 'member'
                    }
                }
            } else if (tok.type === '[') {
                let bracketPos = tok.position,
                    propNode;

                state.index++;
                propNode = me.parseTernary(state);

                if (state.tokens[state.index]?.type !== ']') {
                    let cur = state.tokens[state.index];

                    throw me.createError({
                        message : 'Expected "]" to close bracket access',
                        position: cur ? cur.position : state.source.length,
                        source  : state.source
                    })
                }

                state.index++;

                if (propNode.type === 'literal' && forbiddenProperties.has(String(propNode.value))) {
                    throw me.createError({
                        message : `Access to "${propNode.value}" is not allowed`,
                        position: bracketPos,
                        source  : state.source
                    })
                }

                node = {
                    computed: true,
                    object  : node,
                    position: bracketPos,
                    property: propNode,
                    source  : state.source,
                    type    : 'member'
                }
            } else if (tok.type === '(') {
                throw me.createError({
                    message : 'Function calls are not allowed in expressions',
                    position: tok.position,
                    source  : state.source
                })
            } else {
                break
            }
        }

        return node
    }

    /**
     * Parses primary expressions (literals, identifiers, parenthesized expressions, and array literals).
     * @param {Object} state Parser cursor state
     * @returns {Object}
     * @protected
     */
    parsePrimary(state) {
        let me  = this,
            tok = state.tokens[state.index];

        if (!tok) {
            throw me.createError({
                message : 'Unexpected end of expression',
                position: state.source.length,
                source  : state.source
            })
        }

        if (tok.type === 'number' || tok.type === 'string' || tok.type === 'boolean' || tok.type === 'null') {
            state.index++;
            return {position: tok.position, type: 'literal', value: tok.value}
        }

        if (tok.type === 'identifier') {
            state.index++;
            return {
                fullPath   : tok.value,
                isStorePath: tok.value === 'stores',
                position   : tok.position,
                segments   : [tok.value],
                source     : state.source,
                type       : 'path'
            }
        }

        if (tok.type === '(') {
            let expr;

            state.index++;
            expr = me.parsePipe(state);

            if (state.tokens[state.index]?.type !== ')') {
                let cur = state.tokens[state.index];

                throw me.createError({
                    message : 'Expected ")" to close group',
                    position: cur ? cur.position : state.source.length,
                    source  : state.source
                })
            }

            state.index++;
            return expr
        }

        if (tok.type === '[') {
            let elements = [];

            state.index++;

            if (state.tokens[state.index]?.type !== ']') {
                elements.push(me.parseTernary(state));

                while (state.tokens[state.index]?.type === ',') {
                    state.index++;
                    elements.push(me.parseTernary(state))
                }
            }

            if (state.tokens[state.index]?.type !== ']') {
                let cur = state.tokens[state.index];

                throw me.createError({
                    message : 'Expected "]" to close array literal',
                    position: cur ? cur.position : state.source.length,
                    source  : state.source
                })
            }

            state.index++;
            return {elements, position: tok.position, type: 'array'}
        }

        throw me.createError({
            message : `Unexpected token "${tok.raw}"`,
            position: tok.position,
            source  : state.source
        })
    }

    /**
     * Parses relational (`<`, `<=`, `>`, `>=`) binary expressions.
     * @param {Object} state Parser cursor state
     * @returns {Object}
     * @protected
     */
    parseRelational(state) {
        let me   = this,
            node = me.parseAdditive(state),
            tok;

        while ((tok = state.tokens[state.index]) && (tok.type === '<' || tok.type === '<=' || tok.type === '>' || tok.type === '>=')) {
            state.index++;
            node = {left: node, operator: tok.type, right: me.parseAdditive(state), type: 'binary'}
        }

        return node
    }

    /**
     * Parses a template string containing `{expr}` interpolations and `{{` / `}}` escaped braces.
     * @param {String} source Full template string
     * @returns {Object}
     * @protected
     */
    parseTemplate(source) {
        let me    = this,
            parts = [],
            text  = '',
            i     = 0,
            len   = source.length,
            ch;

        while (i < len) {
            ch = source[i];

            if (ch === '{') {
                if (source[i + 1] === '{') {
                    text += '{';
                    i    += 2;
                    continue
                }

                if (text.length > 0) {
                    parts.push({type: 'text', value: text});
                    text = ''
                }

                let openPos = i,
                    start   = i + 1,
                    quote   = null,
                    closed  = false;

                i = start;

                while (i < len) {
                    ch = source[i];

                    if (quote) {
                        if (ch === '\\') {
                            i += 2;
                            continue
                        }

                        if (ch === quote) {
                            quote = null
                        }

                        i++;
                        continue
                    }

                    if (ch === '\'' || ch === '"') {
                        quote = ch;
                        i++;
                        continue
                    }

                    if (ch === '{') {
                        throw me.createError({
                            message : 'Nested "{" is not allowed inside a template expression',
                            position: i,
                            source
                        })
                    }

                    if (ch === '}') {
                        closed = true;
                        break
                    }

                    i++
                }

                if (!closed) {
                    throw me.createError({
                        message : 'Unclosed "{" in template',
                        position: openPos,
                        source
                    })
                }

                let slice = source.slice(start, i),
                    ast   = me.parseExpressionSource({offset: start, slice, source});

                parts.push({ast, position: start, type: 'expr'});
                i++
            } else if (ch === '}') {
                if (source[i + 1] === '}') {
                    text += '}';
                    i    += 2;
                    continue
                }

                throw me.createError({
                    message : 'Unmatched "}" in template',
                    position: i,
                    source
                })
            } else {
                text += ch;
                i++
            }
        }

        if (text.length > 0) {
            parts.push({type: 'text', value: text})
        }

        return {
            ast       : parts,
            mode      : 'template',
            singleExpr: parts.length === 1 && parts[0].type === 'expr',
            source
        }
    }

    /**
     * Parses ternary conditional (`test ? consequent : alternate`) expressions.
     * @param {Object} state Parser cursor state
     * @returns {Object}
     * @protected
     */
    parseTernary(state) {
        let me   = this,
            node = me.parseNullish(state);

        if (state.tokens[state.index]?.type === '?') {
            let consequent, alternate;

            state.index++;
            consequent = me.parsePipe(state);

            if (state.tokens[state.index]?.type !== ':') {
                let cur = state.tokens[state.index];

                throw me.createError({
                    message : 'Expected ":" in conditional expression',
                    position: cur ? cur.position : state.source.length,
                    source  : state.source
                })
            }

            state.index++;
            alternate = me.parsePipe(state);

            return {alternate, consequent, test: node, type: 'conditional'}
        }

        return node
    }

    /**
     * Parses unary (`!`, `-`, `+`) expressions.
     * @param {Object} state Parser cursor state
     * @returns {Object}
     * @protected
     */
    parseUnary(state) {
        let me  = this,
            tok = state.tokens[state.index];

        if (tok && (tok.type === '!' || tok.type === '-' || tok.type === '+')) {
            state.index++;
            return {argument: me.parseUnary(state), operator: tok.type, type: 'unary'}
        }

        return me.parsePostfix(state)
    }

    /**
     * Resolves a static dotted path against `data`.
     * Non-`stores.*` dotted paths look up the full dotted key first so Record-backed paths
     * (such as `currentUser.firstName`) stay reactive via `Provider`'s mirrored data configs,
     * then fall back to a null-safe step-by-step walk.
     * @param {Object} node Path AST node (`{fullPath, isStorePath, position, segments, source}`)
     * @param {Object} data Hierarchical data proxy or plain data object
     * @returns {*}
     * @protected
     */
    resolvePath(node, data) {
        if (data == null) {
            return undefined
        }

        let {fullPath, isStorePath, segments} = node,
            len                               = segments.length;

        if (len === 1) {
            return data[segments[0]]
        }

        if (!isStorePath) {
            let directValue = data[fullPath];

            if (directValue !== undefined) {
                return directValue
            }
        }

        let current = data,
            i       = 0;

        for (; i < len; i++) {
            if (current == null) {
                return undefined
            }

            current = current[segments[i]]
        }

        return current
    }

    /**
     * Tokenizes an expression slice into typed tokens with source-anchored character positions.
     * Refuses forbidden identifiers, assignments, loose equality, and unrecognized characters.
     * @param {Object} data        Tokenization options
     * @param {Number} data.offset Zero-based offset of `slice` in `source`
     * @param {String} data.slice  Expression substring to tokenize
     * @param {String} data.source Full original expression or template string
     * @returns {Object[]}
     * @protected
     */
    tokenize(data) {
        let me = this,
            {offset=0, slice, source} = data,
            tokens = [],
            i      = 0,
            len    = slice.length,
            ch, next, pos, three;

        while (i < len) {
            ch = slice[i];

            if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
                i++;
                continue
            }

            pos = offset + i;

            // String literal
            if (ch === '\'' || ch === '"') {
                let quote  = ch,
                    str    = '',
                    closed = false;

                i++;

                while (i < len) {
                    ch = slice[i];

                    if (ch === '\\') {
                        i++;

                        if (i >= len) {
                            break
                        }

                        let esc = slice[i];

                        if (esc === 'n')      str += '\n';
                        else if (esc === 'r') str += '\r';
                        else if (esc === 't') str += '\t';
                        else                  str += esc;

                        i++;
                        continue
                    }

                    if (ch === quote) {
                        closed = true;
                        i++;
                        break
                    }

                    str += ch;
                    i++
                }

                if (!closed) {
                    throw me.createError({
                        message : 'Unterminated string literal',
                        position: pos,
                        source
                    })
                }

                tokens.push({position: pos, raw: str, type: 'string', value: str});
                continue
            }

            // Number literal
            if ((ch >= '0' && ch <= '9') || (ch === '.' && slice[i + 1] >= '0' && slice[i + 1] <= '9')) {
                let start  = i,
                    hasDot = false;

                while (i < len) {
                    ch = slice[i];

                    if (ch >= '0' && ch <= '9') {
                        i++
                    } else if (ch === '.' && !hasDot) {
                        hasDot = true;
                        i++
                    } else {
                        break
                    }
                }

                if ((slice[i] === 'e' || slice[i] === 'E') && (
                    (slice[i + 1] >= '0' && slice[i + 1] <= '9') ||
                    ((slice[i + 1] === '+' || slice[i + 1] === '-') && slice[i + 2] >= '0' && slice[i + 2] <= '9')
                )) {
                    i++;

                    if (slice[i] === '+' || slice[i] === '-') {
                        i++
                    }

                    while (i < len && slice[i] >= '0' && slice[i] <= '9') {
                        i++
                    }
                }

                let raw = slice.slice(start, i);

                tokens.push({position: pos, raw, type: 'number', value: Number(raw)});
                continue
            }

            // Identifier or literal keyword
            if (identifierStartRE.test(ch)) {
                let start = i;

                i++;

                while (i < len && identifierPartRE.test(slice[i])) {
                    i++
                }

                let word = slice.slice(start, i);

                if (forbiddenNames.has(word)) {
                    throw me.createError({
                        message : `Identifier "${word}" is not allowed in expressions`,
                        position: pos,
                        source
                    })
                }

                if (word === 'true' || word === 'false') {
                    tokens.push({position: pos, raw: word, type: 'boolean', value: word === 'true'})
                } else if (word === 'null') {
                    tokens.push({position: pos, raw: word, type: 'null', value: null})
                } else {
                    tokens.push({position: pos, raw: word, type: 'identifier', value: word})
                }

                continue
            }

            three = slice.slice(i, i + 3);

            if (three === '===' || three === '!==') {
                tokens.push({position: pos, raw: three, type: three});
                i += 3;
                continue
            }

            next = slice.slice(i, i + 2);

            if (next === '<=' || next === '>=' || next === '&&' || next === '||' || next === '??') {
                tokens.push({position: pos, raw: next, type: next});
                i += 2;
                continue
            }

            if (next === '==' || next === '!=') {
                throw me.createError({
                    message : `Use "${next}=" instead of "${next}"`,
                    position: pos,
                    source
                })
            }

            if (ch === '=') {
                throw me.createError({
                    message : 'Assignment "=" is not allowed in expressions',
                    position: pos,
                    source
                })
            }

            if ('!-+*/%<>?:|()[],.'.includes(ch)) {
                tokens.push({position: pos, raw: ch, type: ch});
                i++;
                continue
            }

            throw me.createError({
                message : `Unexpected character "${ch}"`,
                position: pos,
                source
            })
        }

        return tokens
    }
}

export default Neo.setupClass(Expression);
