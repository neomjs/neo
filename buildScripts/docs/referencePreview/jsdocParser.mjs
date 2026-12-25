import {collectTypeReferences} from '../parser/typeParser.mjs';

/**
 * @module buildScripts/docs/referencePreview/jsdocParser
 * @summary Pure JSDoc block-comment parser and AST-backed catalog type-reference span extractor
 * for the Option E API Reference manifest (`schemaVersion: 2`).
 */

const ACCESS_TAGS      = new Set(['public', 'protected', 'private']);
const NEO_CLASS_REF_RE = /\b(?:Neo|Docs|Portal)(?:\.[A-Za-z_]\w*)*\b/g;
const NEO_NS_PREFIX_RE = /^(?:Neo|Docs|Portal)(?:\.[A-Za-z_]\w*)*$/;

/**
 * @summary Returns a blank parsed JSDoc object with all collection fields initialized.
 * @returns {Object}
 */
export function createEmptyJsdoc() {
    return {
        access         : null,
        className      : null,
        defaultOverride: null,
        deprecated     : null,
        description    : '',
        docName        : null,
        endPos         : 0,
        eventName      : null,
        examples       : [],
        extends        : [],
        ignoreDocs     : false,
        line           : null,
        memberDefault  : null,
        memberName     : null,
        memberOf       : null,
        memberType     : '',
        mixes          : [],
        moduleName     : null,
        params         : [],
        reactive       : false,
        readonly       : false,
        returns        : null,
        see            : [],
        singleton      : false,
        startPos       : 0,
        static         : false,
        summary        : '',
        throws         : []
    }
}

/**
 * @summary Trims leading/trailing empty lines and strips common leading indentation across code lines.
 * @param {String[]} rawLines
 * @returns {String[]}
 */
function dedentCodeLines(rawLines) {
    let start = 0,
        end   = rawLines.length;

    while (start < end && !rawLines[start].trim()) start++;
    while (end > start && !rawLines[end - 1].trim()) end--;

    const slice = rawLines.slice(start, end);
    if (!slice.length) return [];

    let minIndent = Infinity;
    for (const line of slice) {
        if (!line.trim()) continue;
        const match = line.match(/^[ \t]*/);
        minIndent = Math.min(minIndent, match ? match[0].length : 0)
    }

    if (!Number.isFinite(minIndent) || minIndent === 0) {
        return slice.map(line => line.trim() ? line : '')
    }

    return slice.map(line => line.trim() ? line.slice(minIndent) : '')
}

/**
 * @summary Parses an `@example` tag body into `{caption?, code, lang}`, extracting an optional leading
 * `<caption>...</caption>`, stripping common indentation, and unwrapping an outer Markdown code fence.
 * @param {String[]} rawLines
 * @returns {{caption?: String, code: String, lang: String}|null}
 */
function parseExampleTag(rawLines) {
    const lines = [...rawLines];
    while (lines.length && !lines[0].trim()) lines.shift();
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    if (!lines.length) return null;

    let   caption       = '';
    const singleCaption = /^\s*<caption>([\s\S]*?)<\/caption>(.*)$/i.exec(lines[0]);

    if (singleCaption) {
        caption = singleCaption[1].trim();
        const trailing = singleCaption[2].trim();
        if (trailing) {
            lines[0] = trailing
        } else {
            lines.shift()
        }
    } else if (/^\s*<caption>/i.test(lines[0])) {
        const closeIdx = lines.findIndex(line => /<\/caption>/i.test(line));
        if (closeIdx > 0) {
            const joined = lines.slice(0, closeIdx + 1).join('\n'),
                  match  = /^\s*<caption>([\s\S]*?)<\/caption>(.*)$/i.exec(joined);
            if (match) {
                caption = match[1].replace(/\s+/g, ' ').trim();
                const trailing = match[2].trim();
                lines.splice(0, closeIdx + 1, ...(trailing ? [trailing] : []))
            }
        }
    }

    let codeLines = dedentCodeLines(lines);
    if (!codeLines.length) return null;

    let   lang      = 'javascript';
    const openMatch = /^(`{3,}|~{3,})\s*([a-zA-Z0-9_+-]*)\s*$/.exec(codeLines[0]);

    if (openMatch && codeLines.length >= 2) {
        const fence    = openMatch[1],
              isCloser = line => {
                  const t = line.trim();
                  return t.startsWith(fence) && t.replaceAll(fence[0], '') === ''
              },
              lastIdx  = codeLines.length - 1;

        if (isCloser(codeLines[lastIdx]) && !codeLines.slice(1, lastIdx).some(isCloser)) {
            lang      = openMatch[2] || 'javascript';
            codeLines = dedentCodeLines(codeLines.slice(1, lastIdx))
        }
    }

    const code = codeLines.join('\n');
    if (!code.trim()) return null;

    return {
        ...(caption ? {caption} : {}),
        code,
        lang
    }
}

/**
 * @summary Reads a balanced `{Type}` prefix from tag text, returning `{type, rest}`.
 * @param {String} text
 * @returns {{type: String, rest: String}}
 */
function splitBalancedType(text) {
    const trimmed = String(text || '').trimStart();

    if (!trimmed.startsWith('{')) {
        return {rest: trimmed, type: ''}
    }

    let depth = 1;
    for (let i = 1; i < trimmed.length; i++) {
        if (trimmed[i] === '\\') {
            i++
        } else if (trimmed[i] === '{') {
            depth++
        } else if (trimmed[i] === '}' && --depth === 0) {
            return {
                rest: trimmed.slice(i + 1).trimStart(),
                type: trimmed.slice(1, i).trim()
            }
        }
    }

    return {rest: trimmed, type: ''}
}

/**
 * @summary Finds the closing `]` matching an opening `[` at index `0`, ignoring nested brackets and quotes.
 * @param {String} text
 * @returns {Number} Index of matching `]`, or `-1`.
 */
function findMatchingBracket(text) {
    let bracket = 0,
        brace   = 0,
        paren   = 0,
        quote   = '';

    for (let i = 0; i < text.length; i++) {
        const ch = text[i];

        if (quote) {
            if (ch === '\\') {
                i++
            } else if (ch === quote) {
                quote = ''
            }
            continue
        }

        if (ch === '\'' || ch === '"' || ch === '`') {
            quote = ch
        } else if (ch === '[') {
            bracket++
        } else if (ch === ']') {
            bracket--;
            if (bracket === 0 && brace === 0 && paren === 0) return i
        } else if (ch === '{') {
            brace++
        } else if (ch === '}' && brace > 0) {
            brace--
        } else if (ch === '(') {
            paren++
        } else if (ch === ')' && paren > 0) {
            paren--
        }
    }

    return -1
}

/**
 * @summary Scans one balanced JS default value expression starting at `startIdx`, preserving inner
 * whitespace inside `{...}`, `[...]`, `(...)`, string literals, `new Foo(...)`, and arrow functions.
 * @param {String} text
 * @param {Number} startIdx
 * @returns {{value: String, endIdx: Number}}
 */
function scanBalancedDefaultValue(text, startIdx) {
    let   i   = startIdx;
    const len = text.length;

    while (i < len && (text[i] === ' ' || text[i] === '\t')) i++;

    const valueStart = i;
    if (i >= len) return {endIdx: i, value: ''};

    const advanceBalanced = () => {
        let brace   = 0,
            bracket = 0,
            paren   = 0,
            quote   = '';

        const first = text[i];
        if (first === '\'' || first === '"' || first === '`') {
            quote = first;
            i++;
            while (i < len) {
                if (text[i] === '\\') {
                    i += 2;
                    continue
                }
                if (text[i] === quote) {
                    i++;
                    return
                }
                i++
            }
            return
        }

        while (i < len) {
            const ch = text[i];

            if (quote) {
                if (ch === '\\') {
                    i += 2;
                    continue
                }
                if (ch === quote) quote = '';
                i++;
                continue
            }

            if (ch === '\'' || ch === '"' || ch === '`') {
                quote = ch;
                i++;
                continue
            }

            if (ch === '{') {
                brace++;
                i++;
                continue
            }
            if (ch === '}') {
                if (brace > 0) {
                    brace--;
                    i++;
                    if (brace === 0 && bracket === 0 && paren === 0 && first === '{') return;
                    continue
                }
                break
            }
            if (ch === '[') {
                bracket++;
                i++;
                continue
            }
            if (ch === ']') {
                if (bracket > 0) {
                    bracket--;
                    i++;
                    if (brace === 0 && bracket === 0 && paren === 0 && first === '[') return;
                    continue
                }
                break
            }
            if (ch === '(') {
                paren++;
                i++;
                continue
            }
            if (ch === ')') {
                if (paren > 0) {
                    paren--;
                    i++;
                    if (brace === 0 && bracket === 0 && paren === 0 && first === '(') return;
                    continue
                }
                break
            }

            if (brace === 0 && bracket === 0 && paren === 0 && /\s/.test(ch)) {
                break
            }

            i++
        }
    };

    // Handle `new Constructor(...)` or `async (...) => ...`
    if (/^new\s+/.test(text.slice(i))) {
        i += 3;
        while (i < len && (text[i] === ' ' || text[i] === '\t')) i++;
        advanceBalanced()
    } else if (/^async\s+/.test(text.slice(i))) {
        i += 5;
        while (i < len && (text[i] === ' ' || text[i] === '\t')) i++;
        advanceBalanced()
    } else {
        advanceBalanced()
    }

    // Handle arrow function `(...) => body` or `arg => body`
    const arrowMatch = /^[^\S\n]*=>[^\S\n]*/.exec(text.slice(i));
    if (arrowMatch) {
        i += arrowMatch[0].length;
        advanceBalanced()
    }

    return {
        endIdx: i,
        value : text.slice(valueStart, i).trim()
    }
}

/**
 * @summary Parses an inline `@member` / `@property` declaration (`name=default description` or
 * `[name=default] description`) without truncating defaults that contain spaces or nested brackets.
 * @param {String} rest
 * @returns {{name: String, defaultValue: String|null, optional: Boolean, description: String}}
 */
export function parseMemberDeclaration(rest) {
    const trimmed = String(rest || '').trim();
    if (!trimmed) {
        return {defaultValue: null, description: '', name: '', optional: false}
    }

    if (trimmed.startsWith('[')) {
        const closeIdx = findMatchingBracket(trimmed);
        if (closeIdx > 0) {
            const inner       = trimmed.slice(1, closeIdx).trim(),
                  description = trimmed.slice(closeIdx + 1).trim().replace(/^-\s+/, ''),
                  eqIdx       = inner.indexOf('=');

            if (eqIdx > 0) {
                return {
                    defaultValue: inner.slice(eqIdx + 1).trim(),
                    description,
                    name        : inner.slice(0, eqIdx).trim(),
                    optional    : true
                }
            }

            return {defaultValue: null, description, name: inner, optional: true}
        }
    }

    const nameMatch = /^([^\s=]+)/.exec(trimmed);
    if (!nameMatch) {
        return {defaultValue: null, description: trimmed, name: '', optional: false}
    }

    const name      = nameMatch[1],
          afterName = trimmed.slice(name.length),
          eqMatch   = /^[^\S\n]*=[^\S\n]*/.exec(afterName);

    if (eqMatch) {
        const defaultStart = name.length + eqMatch[0].length,
              scanned      = scanBalancedDefaultValue(trimmed, defaultStart),
              description  = trimmed.slice(scanned.endIdx).trim().replace(/^-\s+/, '');

        return {
            defaultValue: scanned.value || null,
            description,
            name,
            optional    : false
        }
    }

    return {
        defaultValue: null,
        description : afterName.trim().replace(/^-\s+/, ''),
        name,
        optional    : false
    }
}

/**
 * @summary Parses a single `@param` / `@property` body (`{Type} [name=default] description`).
 * @param {String} text
 * @returns {{name: String, type: String, optional: Boolean, defaultValue: String|null, description: String}}
 */
function parseParamTag(text) {
    const {type, rest} = splitBalancedType(text),
          decl         = parseMemberDeclaration(rest);

    return {
        defaultValue: decl.defaultValue,
        description : decl.description,
        name        : decl.name,
        optional    : decl.optional,
        type
    }
}

/**
 * @summary Parses a JSDoc block comment into structured prose and tags.
 * @param {Object|null} comment Acorn block comment node.
 * @returns {Object|null}
 */
export function parseJsdocComment(comment) {
    if (!comment || comment.type !== 'Block' || !comment.value.startsWith('*')) {
        return null
    }

    const rawLines   = comment.value.slice(1).split(/\r?\n/),
          cleaned    = rawLines.map(line => line.replace(/^\s*\*\s?/, '')),
          proseLines = [],
          tags       = [];

    let currentTag = null,
        fence      = '';

    for (const line of cleaned) {
        const trimmed = line.trim(),
              marker  = trimmed.match(/^(`{3,}|~{3,})/);

        if (fence) {
            if (trimmed.startsWith(fence) && trimmed.replaceAll(fence[0], '') === '') {
                fence = ''
            }
            if (currentTag) {
                currentTag.lines.push(line)
            } else {
                proseLines.push(line)
            }
            continue
        }

        if (marker) {
            fence = marker[1];
            if (currentTag) {
                currentTag.lines.push(line)
            } else {
                proseLines.push(line)
            }
            continue
        }

        const tagMatch = /^@([A-Za-z][\w-]*)(!)?(?:\s+(.*))?$/.exec(trimmed);
        if (tagMatch) {
            currentTag = {
                lines: tagMatch[3] ? [tagMatch[3]] : [],
                name : tagMatch[1].toLowerCase()
            };
            tags.push(currentTag)
        } else if (currentTag) {
            currentTag.lines.push(line)
        } else {
            proseLines.push(line)
        }
    }

    const parsed = createEmptyJsdoc();
    parsed.description = proseLines.join('\n').trim();
    parsed.endPos      = comment.end ?? 0;
    parsed.line        = comment.loc?.start?.line ?? null;
    parsed.startPos    = comment.start ?? 0;

    for (const tag of tags) {
        const body = tag.lines.join('\n').trim();

        switch (tag.name) {
            case 'summary':
                parsed.summary = body;
                break;
            case 'description':
            case 'classdesc':
                parsed.description = [parsed.description, body].filter(Boolean).join('\n\n');
                break;
            case 'class':
                if (body) parsed.className = body.split(/\s+/)[0];
                break;
            case 'module':
                if (body) parsed.moduleName = body.split(/\s+/)[0];
                break;
            case 'memberof':
                if (body) parsed.memberOf = body.split(/\s+/)[0];
                break;
            case 'name':
                if (body) parsed.docName = body.split(/\s+/)[0];
                break;
            case 'extends':
            case 'augments':
                if (body) parsed.extends.push(body.split(/\s+/)[0]);
                break;
            case 'mixes':
                if (body) parsed.mixes.push(body.split(/\s+/)[0]);
                break;
            case 'member':
            case 'property': {
                const {type, rest} = splitBalancedType(body);
                if (type) parsed.memberType = type;

                if (rest) {
                    const decl = parseMemberDeclaration(rest);
                    if (decl.name) {
                        parsed.memberName    = decl.name;
                        parsed.memberDefault = decl.defaultValue;
                        if (decl.description) {
                            parsed.description = [parsed.description, decl.description].filter(Boolean).join('\n\n')
                        }
                    }
                }
                break
            }
            case 'type': {
                const {rest, type} = splitBalancedType(body);
                const resolvedType = type || rest.split(/\s+/)[0];
                if (resolvedType) parsed.memberType = resolvedType;
                break
            }
            case 'default':
            case 'defaultvalue':
                if (body) parsed.defaultOverride = body;
                break;
            case 'param':
            case 'arg':
            case 'argument':
                parsed.params.push(parseParamTag(body));
                break;
            case 'returns':
            case 'return': {
                const {type, rest} = splitBalancedType(body);
                parsed.returns = {description: rest.replace(/^-\s+/, ''), type};
                break
            }
            case 'throws':
            case 'exception': {
                const {type, rest} = splitBalancedType(body);
                if (type || rest) {
                    parsed.throws.push({description: rest.replace(/^-\s+/, ''), type})
                }
                break
            }
            case 'example': {
                const example = parseExampleTag(tag.lines);
                if (example) parsed.examples.push(example);
                break
            }
            case 'event':
                if (body) {
                    const rawEvent = body.split(/\s+/)[0];
                    parsed.eventName = rawEvent.includes('#') ? rawEvent.split('#').pop() : rawEvent
                }
                break;
            case 'access':
                if (ACCESS_TAGS.has(body.toLowerCase())) parsed.access = body.toLowerCase();
                break;
            case 'protected':
                parsed.access = 'protected';
                break;
            case 'private':
                parsed.access = 'private';
                break;
            case 'public':
                parsed.access = 'public';
                break;
            case 'reactive':
                parsed.reactive = true;
                break;
            case 'readonly':
                parsed.readonly = true;
                break;
            case 'static':
                parsed.static = true;
                break;
            case 'singleton':
                parsed.singleton = true;
                break;
            case 'deprecated':
                parsed.deprecated = body || true;
                break;
            case 'see':
                if (body) parsed.see.push(body);
                break;
            case 'ignoredocs':
                parsed.ignoreDocs = true;
                break
        }
    }

    return parsed
}

/**
 * @summary Joins `@summary` and prose into clean plain markdown text (preserving `{@link ...}` and inline code).
 * @param {String} summary
 * @param {String} description
 * @returns {String}
 */
export function combineProse(summary, description) {
    return [summary, description].filter(Boolean).join('\n\n').trim()
}

/**
 * @summary Builds `typeReferences` (`[{start, end, classId, status}]`) backed by `typeParser.mjs`
 * AST spans so string literals and record keys never false-match; falls back cleanly on non-standard text.
 * @param {String}      typeText
 * @param {Set<String>} catalogIds
 * @returns {Array<{start: Number, end: Number, classId: String, status: 'preview'|'unresolved'}>}
 */
export function buildTypeReferences(typeText, catalogIds) {
    if (!typeText || typeof typeText !== 'string') {
        return []
    }

    try {
        const refs = [];
        for (const {end, name, start} of collectTypeReferences(typeText)) {
            if (catalogIds.has(name) || NEO_NS_PREFIX_RE.test(name)) {
                refs.push({
                    classId: name,
                    end,
                    start,
                    status : catalogIds.has(name) ? 'preview' : 'unresolved'
                })
            }
        }
        return refs
    } catch {
        const refs = [];
        for (const match of typeText.matchAll(NEO_CLASS_REF_RE)) {
            const classId = match[0],
                  start   = match.index,
                  end     = start + classId.length;

            refs.push({
                classId,
                end,
                start,
                status: catalogIds.has(classId) ? 'preview' : 'unresolved'
            })
        }
        return refs
    }
}
