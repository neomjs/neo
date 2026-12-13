/**
 * @module buildScripts/docs/parser/typeParser
 * @summary Zero-dependency recursive-descent JSDoc and TypeScript type expression parser.
 *
 * Replaces `catharsis` for `check-jsdoc-types.mjs` and supplies AST symbol spans (`Name` nodes
 * with exact `{start, end}` offsets) for API reference type linking without regex heuristics.
 *
 * Supported grammar:
 * - Qualified names (`Neo.core.Base`, `module:Neo.config`, `Neo.core.Base#foo`, `this`, `*`)
 * - String & numeric literal types (`'dark'|'light'`, `"x"`, `0`, `-1`)
 * - Prefix modifiers (`?T`, `!T`, `...T`, `readonly T`, `keyof T`, `typeof Name`)
 * - Postfix modifiers (`T[]`, `T[K]`, `T=`, `T?`, `T!`, `Array<T>`, `Array.<T>`)
 * - Records (`{a: Object|null, b?: String, readonly c: Number, [k: String]: any}`, `{}`)
 * - Tuples (`[A, B]`, `[String, ...Number[]]`)
 * - JSDoc functions (`function(Object=, *=): Promise<any>`) and TS arrow functions (`(v: String) => Boolean`)
 * - Parenthesized groups (`(A|B)[]`), intersections (`A & B`), and unions (`A | B`)
 */

const PREFIX_KEYWORDS = new Set(['keyof', 'readonly', 'typeof']);
const JSDOC_NS_PREFIX = new Set(['event', 'external', 'module']);
const SINGLE_PUNCT    = new Set(['{', '}', '[', ']', '(', ')', '<', '>', ':', ',', ';', '|', '&', '?', '!', '=', '*', '.', '-']);

/**
 * @summary Tokenizes a JSDoc/TS type expression into positional tokens.
 * @param {String} input
 * @returns {Array<{type: String, value: String, start: Number, end: Number}>}
 * @throws {SyntaxError} On unterminated string literals or illegal characters.
 */
function tokenize(input) {
    const tokens = [],
          len    = input.length;

    let i = 0;

    while (i < len) {
        const ch = input[i];

        if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v') {
            i++;
            continue
        }

        if (ch === '.' && input[i + 1] === '.' && input[i + 2] === '.') {
            tokens.push({end: i + 3, start: i, type: 'ELLIPSIS', value: '...'});
            i += 3;
            continue
        }

        if (ch === '=' && input[i + 1] === '>') {
            tokens.push({end: i + 2, start: i, type: 'ARROW', value: '=>'});
            i += 2;
            continue
        }

        if (ch === '\'' || ch === '"') {
            const quote = ch,
                  start = i++;
            let   closed = false;

            while (i < len) {
                if (input[i] === '\\') {
                    i += 2;
                    continue
                }
                if (input[i] === quote) {
                    i++;
                    closed = true;
                    break
                }
                i++
            }

            if (!closed) {
                throw new SyntaxError(`Unterminated string literal at column ${start + 1} in "${input}"`)
            }

            tokens.push({end: i, start, type: 'STRING', value: input.slice(start, i)});
            continue
        }

        if (ch >= '0' && ch <= '9') {
            const start = i;
            while (i < len && input[i] >= '0' && input[i] <= '9') i++;
            if (input[i] === '.' && input[i + 1] >= '0' && input[i + 1] <= '9') {
                i++;
                while (i < len && input[i] >= '0' && input[i] <= '9') i++
            }
            tokens.push({end: i, start, type: 'NUMBER', value: input.slice(start, i)});
            continue
        }

        if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_' || ch === '$') {
            const start = i++;
            while (i < len && (
                (input[i] >= 'A' && input[i] <= 'Z') ||
                (input[i] >= 'a' && input[i] <= 'z') ||
                (input[i] >= '0' && input[i] <= '9') ||
                input[i] === '_' ||
                input[i] === '$'
            )) {
                i++
            }
            tokens.push({end: i, start, type: 'IDENT', value: input.slice(start, i)});
            continue
        }

        if (ch === '~' || ch === '#') {
            tokens.push({end: i + 1, start: i, type: ch, value: ch});
            i++;
            continue
        }

        if (SINGLE_PUNCT.has(ch)) {
            tokens.push({end: i + 1, start: i, type: ch, value: ch});
            i++;
            continue
        }

        throw new SyntaxError(`Unexpected character '${ch}' at column ${i + 1} in "${input}"`)
    }

    tokens.push({end: len, start: len, type: 'EOF', value: ''});
    return tokens
}

/**
 * @summary Parses a JSDoc or TypeScript type expression into a validated AST.
 * @param {String} input Raw inner type expression (outer `{...}` tag wrapper stripped).
 * @returns {Object} Root AST node.
 * @throws {SyntaxError} When the expression is empty or syntactically malformed.
 */
export function parseType(input) {
    if (typeof input !== 'string' || !input.trim()) {
        throw new SyntaxError('Empty JSDoc type expression')
    }

    const tokens = tokenize(input);
    let   pos    = 0;

    const peek = (offset = 0) => tokens[pos + offset] || tokens[tokens.length - 1];
    const next = () => tokens[pos++];
    const fail = (msg, tok = peek()) => {
        throw new SyntaxError(`${msg} at column ${tok.start + 1} in "${input}"`)
    };
    const expect = type => {
        const tok = peek();
        if (tok.type !== type) {
            fail(`Expected '${type}', got '${tok.value || tok.type}'`, tok)
        }
        return next()
    };

    const isTypeTerminator = tok => (
        tok.type === 'EOF' || tok.type === ',' || tok.type === ';' ||
        tok.type === ')'   || tok.type === '}' || tok.type === ']' ||
        tok.type === '>'   || tok.type === '|' || tok.type === '&' ||
        tok.type === ':'   || tok.type === '='
    );

    const parseUnion = () => {
        const first = parseIntersection();
        if (peek().type !== '|') return first;

        const types = [first];
        while (peek().type === '|') {
            next();
            types.push(parseIntersection())
        }
        return {end: types[types.length - 1].end, start: first.start, type: 'UnionType', types}
    };

    const parseIntersection = () => {
        const first = parsePrefix();
        if (peek().type !== '&') return first;

        const types = [first];
        while (peek().type === '&') {
            next();
            types.push(parsePrefix())
        }
        return {end: types[types.length - 1].end, start: first.start, type: 'IntersectionType', types}
    };

    const parsePrefix = () => {
        const tok = peek();

        if (tok.type === 'ELLIPSIS') {
            next();
            const expression = parsePrefix();
            return {end: expression.end, expression, start: tok.start, type: 'RestType'}
        }

        if (tok.type === '?') {
            next();
            if (isTypeTerminator(peek())) {
                return {end: tok.end, start: tok.start, type: 'UnknownType'}
            }
            const expression = parsePrefix();
            return {end: expression.end, expression, start: tok.start, type: 'NullableType'}
        }

        if (tok.type === '!') {
            next();
            const expression = parsePrefix();
            return {end: expression.end, expression, start: tok.start, type: 'NonNullableType'}
        }

        if (tok.type === 'IDENT' && PREFIX_KEYWORDS.has(tok.value) && !isTypeTerminator(peek(1))) {
            next();
            const expression = tok.value === 'typeof' ? parseQualifiedName() : parsePrefix();
            return {end: expression.end, expression, operator: tok.value, start: tok.start, type: 'UnaryType'}
        }

        return parsePostfix()
    };

    const parsePostfix = () => {
        let node = parsePrimary();

        while (true) {
            const tok = peek();

            // JSDoc generic application `Array.<T>` or TS `Array<T>`
            if ((tok.type === '.' && peek(1).type === '<') || tok.type === '<') {
                if (tok.type === '.') next();
                next(); // consume '<'
                const args = [];
                if (peek().type === '>') {
                    fail('Empty type argument list')
                }
                args.push(parseUnion());
                while (peek().type === ',') {
                    next();
                    args.push(parseUnion())
                }
                const close = expect('>');
                node = {args, end: close.end, expression: node, start: node.start, type: 'TypeApplication'};
                continue
            }

            if (tok.type === '[') {
                next();
                if (peek().type === ']') {
                    const close = next();
                    node = {end: close.end, expression: node, start: node.start, type: 'ArrayType'}
                } else {
                    const index = parseUnion(),
                          close = expect(']');
                    node = {end: close.end, expression: node, index, start: node.start, type: 'IndexedAccessType'}
                }
                continue
            }

            if (tok.type === '=' || tok.type === '?' || tok.type === '!') {
                next();
                const kind = tok.type === '=' ? 'OptionalType' : tok.type === '?' ? 'NullableType' : 'NonNullableType';
                node = {end: tok.end, expression: node, start: node.start, type: kind};
                continue
            }

            break
        }

        return node
    };

    const parsePrimary = () => {
        const tok = peek();

        if (tok.type === '*') {
            next();
            return {end: tok.end, start: tok.start, type: 'AllType'}
        }

        if (tok.type === 'STRING') {
            next();
            return {end: tok.end, start: tok.start, type: 'LiteralType', value: tok.value}
        }

        if (tok.type === 'NUMBER') {
            next();
            return {end: tok.end, start: tok.start, type: 'LiteralType', value: Number(tok.value)}
        }

        if (tok.type === '-' && peek(1).type === 'NUMBER') {
            next();
            const num = next();
            return {end: num.end, start: tok.start, type: 'LiteralType', value: -Number(num.value)}
        }

        if (tok.type === '{') {
            return parseRecordType()
        }

        if (tok.type === '[') {
            return parseTupleType()
        }

        if (tok.type === '(') {
            const arrow = tryParseArrowFunction();
            if (arrow) return arrow;

            const open  = next(),
                  expr  = parseUnion(),
                  close = expect(')');
            return {end: close.end, expression: expr, start: open.start, type: 'ParenthesizedType'}
        }

        if (tok.type === 'IDENT' && tok.value === 'function' && peek(1).type === '(') {
            return parseJsdocFunctionType()
        }

        if (tok.type === 'IDENT') {
            return parseQualifiedName()
        }

        fail(`Unexpected token '${tok.value || tok.type}'`, tok)
    };

    const parseQualifiedName = () => {
        const first = expect('IDENT');
        let   end   = first.end;

        if (JSDOC_NS_PREFIX.has(first.value) && peek().type === ':') {
            next();
            const seg = expect('IDENT');
            end = seg.end
        }

        while (true) {
            const sep = peek();
            if ((sep.type === '.' || sep.type === '~' || sep.type === '#') && peek(1).type === 'IDENT') {
                next();
                const seg = next();
                end = seg.end
            } else {
                break
            }
        }

        return {end, name: input.slice(first.start, end), start: first.start, type: 'Name'}
    };

    const parseRecordType = () => {
        const open   = expect('{'),
              fields = [];

        while (peek().type !== '}') {
            let readonly = false;
            if (peek().type === 'IDENT' && peek().value === 'readonly' &&
                peek(1).type !== ':' && peek(1).type !== '?' && peek(1).type !== ',' && peek(1).type !== ';') {
                next();
                readonly = true
            }

            if (peek().type === '[') {
                const start  = next().start,
                      keyTok = expect('IDENT');
                expect(':');
                const keyType = parseUnion();
                expect(']');
                expect(':');
                const valueType = parseUnion();
                fields.push({end: valueType.end, key: keyTok.value, keyType, readonly, start, type: 'IndexSignature', valueType})
            } else {
                const keyTok = peek();
                if (keyTok.type !== 'IDENT' && keyTok.type !== 'STRING' && keyTok.type !== 'NUMBER') {
                    fail(`Expected record property key, got '${keyTok.value || keyTok.type}'`, keyTok)
                }
                next();

                let optional = false;
                if (peek().type === '?') {
                    next();
                    optional = true
                }

                expect(':');
                const valueType = parseUnion();
                fields.push({end: valueType.end, key: keyTok.value, optional, readonly, start: keyTok.start, type: 'FieldType', valueType})
            }

            if (peek().type === ',' || peek().type === ';') {
                next();
                if (peek().type === '}') break
            } else if (peek().type !== '}') {
                fail(`Expected ',' or '}' in record type, got '${peek().value || peek().type}'`)
            }
        }

        const close = expect('}');
        return {end: close.end, fields, start: open.start, type: 'RecordType'}
    };

    const parseTupleType = () => {
        const open     = expect('['),
              elements = [];

        if (peek().type !== ']') {
            elements.push(parseUnion());
            while (peek().type === ',') {
                next();
                if (peek().type === ']') break;
                elements.push(parseUnion())
            }
        }

        const close = expect(']');
        return {elements, end: close.end, start: open.start, type: 'TupleType'}
    };

    const parseJsdocFunctionType = () => {
        const fnTok  = expect('IDENT'),
              params = [];
        expect('(');

        if (peek().type !== ')') {
            while (true) {
                const tok = peek();
                if (tok.type === 'IDENT' && (tok.value === 'this' || tok.value === 'new') && peek(1).type === ':') {
                    next();
                    next();
                    params.push({modifier: tok.value, valueType: parseUnion()})
                } else if (tok.type === 'IDENT' && (peek(1).type === ':' || (peek(1).type === '?' && peek(2).type === ':'))) {
                    next();
                    const optional = peek().type === '?' ? (next(), true) : false;
                    expect(':');
                    params.push({name: tok.value, optional, valueType: parseUnion()})
                } else {
                    params.push({valueType: parseUnion()})
                }

                if (peek().type === ',') {
                    next();
                    continue
                }
                break
            }
        }

        const close      = expect(')');
        let   returnType = null;
        if (peek().type === ':') {
            next();
            returnType = parseUnion()
        }

        return {
            arrow: false,
            end  : returnType ? returnType.end : close.end,
            params,
            returnType,
            start: fnTok.start,
            type : 'FunctionType'
        }
    };

    const tryParseArrowFunction = () => {
        const saved = pos;

        try {
            const open   = expect('('),
                  params = [];

            if (peek().type !== ')') {
                while (true) {
                    const rest = peek().type === 'ELLIPSIS' ? (next(), true) : false;
                    const tok  = peek();

                    if (tok.type === 'IDENT' && (peek(1).type === ':' || (peek(1).type === '?' && peek(2).type === ':'))) {
                        next();
                        const optional = peek().type === '?' ? (next(), true) : false;
                        expect(':');
                        params.push({name: tok.value, optional, rest, valueType: parseUnion()})
                    } else {
                        params.push({rest, valueType: parseUnion()})
                    }

                    if (peek().type === ',') {
                        next();
                        continue
                    }
                    break
                }
            }

            expect(')');
            if (peek().type !== 'ARROW') {
                pos = saved;
                return null
            }

            next(); // consume '=>'
            const returnType = parseUnion();
            return {arrow: true, end: returnType.end, params, returnType, start: open.start, type: 'FunctionType'}
        } catch {
            pos = saved;
            return null
        }
    };

    const ast = parseUnion();

    if (peek().type !== 'EOF') {
        fail(`Unexpected trailing token '${peek().value || peek().type}'`)
    }

    return ast
}

/**
 * @summary Collects all `Name` AST nodes (`{name, start, end}`) in source order from a type string or AST.
 * @param {String|Object} exprOrAst Raw type expression string or parsed AST from {@link parseType}.
 * @returns {Array<{name: String, start: Number, end: Number}>}
 */
export function collectTypeReferences(exprOrAst) {
    const ast  = typeof exprOrAst === 'string' ? parseType(exprOrAst) : exprOrAst,
          refs = [];

    const walk = node => {
        if (!node || typeof node !== 'object') return;

        if (node.type === 'Name') {
            refs.push({end: node.end, name: node.name, start: node.start});
            return
        }

        switch (node.type) {
            case 'UnionType':
            case 'IntersectionType':
                node.types.forEach(walk);
                break;
            case 'TupleType':
                node.elements.forEach(walk);
                break;
            case 'TypeApplication':
                walk(node.expression);
                node.args.forEach(walk);
                break;
            case 'RecordType':
                for (const field of node.fields) {
                    if (field.keyType) walk(field.keyType);
                    walk(field.valueType)
                }
                break;
            case 'FunctionType':
                for (const param of node.params) {
                    walk(param.valueType)
                }
                if (node.returnType) walk(node.returnType);
                break;
            case 'IndexedAccessType':
                walk(node.expression);
                walk(node.index);
                break;
            default:
                if (node.expression) walk(node.expression);
                break
        }
    };

    walk(ast);
    return refs
}

/**
 * @summary Detects whether a parsed type AST contains TypeScript-only constructs that legacy
 * `jsdoc-api` / `catharsis` rejects (arrow functions, named function params, tuples, intersections,
 * `keyof`/`typeof`/`readonly`, indexed access, literal types, optional/readonly record fields, or
 * index signatures).
 * @param {Object} node
 * @returns {Boolean}
 */
function hasLegacyIncompatibleSyntax(node) {
    if (!node || typeof node !== 'object') {
        return false
    }

    switch (node.type) {
        case 'IntersectionType':
        case 'TupleType':
        case 'IndexedAccessType':
        case 'UnaryType':
        case 'LiteralType':
        case 'IndexSignature':
            return true;
        case 'FunctionType':
            if (node.arrow || node.params.some(p => p.name || p.optional || p.rest)) {
                return true
            }
            return node.params.some(p => hasLegacyIncompatibleSyntax(p.valueType)) || hasLegacyIncompatibleSyntax(node.returnType);
        case 'RecordType':
            return node.fields.some(f => f.type === 'IndexSignature' || f.optional || f.readonly || hasLegacyIncompatibleSyntax(f.valueType));
        case 'UnionType':
            return node.types.some(hasLegacyIncompatibleSyntax);
        case 'TypeApplication':
            return hasLegacyIncompatibleSyntax(node.expression) || node.args.some(hasLegacyIncompatibleSyntax);
        default:
            return hasLegacyIncompatibleSyntax(node.expression)
    }
}

/**
 * @summary Serializes a validated type AST into a Closure/catharsis-safe type expression.
 * @param {Object} node
 * @returns {String}
 */
function serializeClosureType(node) {
    switch (node.type) {
        case 'AllType':
            return '*';
        case 'UnknownType':
            return '?';
        case 'Name':
            return node.name;
        case 'LiteralType':
            return typeof node.value === 'number' ? 'Number' : 'String';
        case 'UnionType':
            return `(${node.types.map(serializeClosureType).join('|')})`;
        case 'IntersectionType':
            return 'Object';
        case 'TupleType': {
            const elemTypes = [...new Set(node.elements.map(serializeClosureType))];
            return elemTypes.length === 0 ? 'Array'
                 : elemTypes.length === 1 ? `Array.<${elemTypes[0]}>`
                 : `Array.<(${elemTypes.join('|')})>`
        }
        case 'ArrayType':
            return `Array.<${serializeClosureType(node.expression)}>`;
        case 'IndexedAccessType':
            return '*';
        case 'UnaryType':
            if (node.operator === 'keyof') {
                return 'String'
            }
            if (node.operator === 'typeof') {
                return '*'
            }
            return serializeClosureType(node.expression);
        case 'TypeApplication':
            return `${serializeClosureType(node.expression)}.<${node.args.map(serializeClosureType).join(', ')}>`;
        case 'RecordType': {
            if (node.fields.some(f => f.type === 'IndexSignature')) {
                return 'Object'
            }
            const parts = node.fields.map(f => {
                const value = serializeClosureType(f.valueType);
                return `${f.key}: ${f.optional ? `(${value}|undefined)` : value}`
            });
            return `{${parts.join(', ')}}`
        }
        case 'FunctionType': {
            const params = node.params.map(p => {
                if (p.modifier) {
                    return `${p.modifier}:${serializeClosureType(p.valueType)}`
                }
                const base = serializeClosureType(p.valueType);
                return `${p.rest ? '...' : ''}${base}${p.optional ? '=' : ''}`
            });
            const ret = node.returnType ? `:${serializeClosureType(node.returnType)}` : '';
            return `function(${params.join(', ')})${ret}`
        }
        case 'OptionalType':
            return `${serializeClosureType(node.expression)}=`;
        case 'NullableType':
            return `?${serializeClosureType(node.expression)}`;
        case 'NonNullableType':
            return `!${serializeClosureType(node.expression)}`;
        case 'RestType':
            return `...${serializeClosureType(node.expression)}`;
        case 'ParenthesizedType':
            return `(${serializeClosureType(node.expression)})`;
        default:
            return '*'
    }
}

/**
 * @summary Converts a TypeScript-extended JSDoc type expression into a legacy Closure/catharsis-safe
 * string for the transitional `docletPipeline` pass, returning `null` when the expression is already
 * pure JSDoc/Closure (or unparseable) so legacy output stays untouched.
 * @param {String} input Raw inner type expression (outer `{...}` stripped).
 * @returns {String|null}
 */
export function toLegacyClosureType(input) {
    let ast;
    try {
        ast = parseType(input)
    } catch {
        return null
    }

    if (!hasLegacyIncompatibleSyntax(ast)) {
        return null
    }

    return serializeClosureType(ast)
}
