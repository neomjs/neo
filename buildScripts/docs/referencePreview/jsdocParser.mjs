/**
 * @module buildScripts/docs/referencePreview/jsdocParser
 * @summary Pure JSDoc block-comment parser and catalog type-reference span extractor for the
 * Option E API Reference preview manifest (`schemaVersion: 1`).
 */

const ACCESS_TAGS      = new Set(['public', 'protected', 'private']);
const NEO_CLASS_REF_RE = /\b(?:Neo|Docs|Portal)(?:\.[A-Za-z_]\w*)*\b/g;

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
        endPos         : 0,
        eventName      : null,
        extends        : [],
        ignoreDocs     : false,
        line           : null,
        memberDefault  : null,
        memberName     : null,
        memberType     : '',
        mixes          : [],
        params         : [],
        reactive       : false,
        readonly       : false,
        returns        : null,
        see            : [],
        singleton      : false,
        startPos       : 0,
        static         : false,
        summary        : ''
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
 * @summary Parses a single `@param` / `@property` body (`{Type} [name=default] description`).
 * @param {String} text
 * @returns {{name: String, type: String, optional: Boolean, defaultValue: String|null, description: String}}
 */
function parseParamTag(text) {
    const {type, rest} = splitBalancedType(text);
    let   name         = '',
          optional     = false,
          defaultValue = null,
          description  = '';

    if (rest.startsWith('[')) {
        const closeIdx = rest.indexOf(']');
        if (closeIdx > 0) {
            optional = true;
            const inner = rest.slice(1, closeIdx).trim(),
                  eqIdx = inner.indexOf('=');

            if (eqIdx > 0) {
                name         = inner.slice(0, eqIdx).trim();
                defaultValue = inner.slice(eqIdx + 1).trim()
            } else {
                name = inner
            }
            description = rest.slice(closeIdx + 1).trim().replace(/^-\s+/, '')
        }
    } else {
        const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(rest);
        if (match) {
            name        = match[1];
            description = (match[2] || '').trim().replace(/^-\s+/, '')
        }
    }

    return {defaultValue, description, name, optional, type}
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

        const tagMatch = /^@([A-Za-z][\w-]*)(?:\s+(.*))?$/.exec(trimmed);
        if (tagMatch) {
            currentTag = {
                lines: tagMatch[2] ? [tagMatch[2]] : [],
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
                    const declMatch = /^\[?([^\s=\]]+)(?:=([^\s\]]+))?\]?(?:\s+([\s\S]*))?$/.exec(rest);
                    if (declMatch) {
                        parsed.memberName    = declMatch[1];
                        parsed.memberDefault = declMatch[2] ?? null;
                        if (declMatch[3]?.trim()) {
                            parsed.description = [parsed.description, declMatch[3].trim()].filter(Boolean).join('\n\n')
                        }
                    }
                }
                break
            }
            case 'type': {
                const {type} = splitBalancedType(body);
                if (type) parsed.memberType = type;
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
 * @summary Builds `typeReferences` (`[{start, end, classId, status}]`) matching `MainContainer#renderType`.
 * @param {String}      typeText
 * @param {Set<String>} catalogIds
 * @returns {Array<{start: Number, end: Number, classId: String, status: 'preview'|'unresolved'}>}
 */
export function buildTypeReferences(typeText, catalogIds) {
    if (!typeText || typeof typeText !== 'string') {
        return []
    }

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
