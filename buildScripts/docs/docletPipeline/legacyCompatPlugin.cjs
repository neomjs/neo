'use strict';

/**
 * @module buildScripts/docs/docletPipeline/legacyCompatPlugin
 * @summary Transitional JSDoc `beforeParse` bridge keeping `generateDocsJson.mjs`'s legacy
 * `jsdoc-api` pass compatible with modern TypeScript type expressions (`typeParser.mjs`) and
 * balanced compact/spaced `@member` inline defaults until `#24187` retires `docletPipeline/`.
 */

const {toLegacyClosureType}    = require('../parser/typeParser.mjs');
const {parseMemberDeclaration} = require('../referencePreview/jsdocParser.mjs');

const TYPE_TAG_RE   = /@(param|returns?|type|property|prop|typedef|yields?|throws|exception|augments|member|enum)\b/g;
const MEMBER_TAG_RE = /^(\s*(?:\*\s?)?)(@member)\s+(\{)/;
const SECOND_TAG_RE = /(?:^|\s)@(?:abstract|access|alias|augments|author|borrows|class|classdesc|constant|constructor|copyright|default|defaultvalue|deprecated|description|enum|event|example|exception|exports|extends|external|file|fires|function|inherits|instance|interface|internal|invariant|kind|license|listens|material|member|memberof|method|mixes|mixin|module|name|namespace|override|package|param|private|property|protected|public|reactive|readonly|requires|return|returns|see|since|singleton|static|summary|template|this|throws|todo|tutorial|type|typedef|version|warning|yields)\b/i;

/**
 * @summary Finds the closing `}` matching the opening `{` at `openIdx`, skipping quoted strings.
 * @param {String} text
 * @param {Number} openIdx
 * @returns {Number}
 */
function findMatchingBrace(text, openIdx) {
    let depth = 0,
        quote = '';

    for (let i = openIdx; i < text.length; i++) {
        const ch = text[i];

        if (quote) {
            if (ch === '\\') {
                i++;
                continue
            }
            if (ch === quote) {
                quote = ''
            }
            continue
        }

        if (ch === '\'' || ch === '"' || ch === '`') {
            quote = ch;
            continue
        }

        if (ch === '{') {
            depth++
        } else if (ch === '}') {
            depth--;
            if (depth === 0) {
                return i
            }
        }
    }

    return -1
}

/**
 * @summary Rewrites TypeScript-only `{type}` expressions inside a single `/** ... *\/` comment block
 * into catharsis-safe Closure syntax while leaving pure Closure/JSDoc expressions byte-identical.
 * @param {String} block
 * @returns {String}
 */
function rewriteTsTypesInBlock(block) {
    let out    = '',
        cursor = 0;

    TYPE_TAG_RE.lastIndex = 0;
    let match;

    while ((match = TYPE_TAG_RE.exec(block)) !== null) {
        const afterTag = match.index + match[0].length;
        const wsMatch  = /^[^\S\n]*\{/.exec(block.slice(afterTag));

        if (!wsMatch) {
            continue
        }

        const openIdx  = afterTag + wsMatch[0].length - 1,
              closeIdx = findMatchingBrace(block, openIdx);

        if (closeIdx === -1) {
            continue
        }

        const rawInner = block.slice(openIdx + 1, closeIdx),
              cleaned  = rawInner.replace(/\r?\n\s*\*\s?/g, ' ').trim(),
              bridged  = toLegacyClosureType(cleaned);

        if (bridged) {
            out   += block.slice(cursor, openIdx + 1) + bridged;
            cursor = closeIdx
        }

        TYPE_TAG_RE.lastIndex = closeIdx + 1
    }

    return cursor === 0 ? block : out + block.slice(cursor)
}

/**
 * @summary Rewrites balanced `@member {Type} name=<default>` declarations containing whitespace
 * (or one-line collection defaults) into `@member {Type} name` + `@default <default>` so legacy
 * `jsdoc-api` does not truncate the default at the first space or leak trailing tokens into prose.
 * Preserves forbidden multi-tag single lines untouched so existing multi-tag loss tests stay honest.
 * @param {String} block
 * @returns {String}
 */
function rewriteSpacedMemberDefaults(block) {
    const isOneLine = !block.includes('\n');

    if (isOneLine) {
        const inner = block.slice(3, -2).trim();
        if (!inner.startsWith('@member')) {
            return block
        }

        const typeOpen = inner.indexOf('{');
        if (typeOpen === -1) {
            return block
        }

        const typeClose = findMatchingBrace(inner, typeOpen);
        if (typeClose === -1) {
            return block
        }

        const typeExpr = inner.slice(typeOpen + 1, typeClose).trim(),
              rest     = inner.slice(typeClose + 1),
              parsed   = parseMemberDeclaration(rest);

        if (!parsed.name || !parsed.defaultValue || SECOND_TAG_RE.test(parsed.description)) {
            return block
        }

        const needsBridge = /\s/.test(parsed.defaultValue) || /^[\[{]/.test(parsed.defaultValue);
        if (!needsBridge) {
            return block
        }

        const lines = ['/**'];
        if (parsed.description) {
            lines.push(` * ${parsed.description}`)
        }
        lines.push(` * @member {${typeExpr}} ${parsed.name}`);
        lines.push(` * @default ${parsed.defaultValue}`);
        lines.push(' */');
        return lines.join('\n')
    }

    const lines = block.split('\n');
    let   dirty = false;
    const out   = [];

    for (const line of lines) {
        const match = MEMBER_TAG_RE.exec(line);
        if (!match) {
            out.push(line);
            continue
        }

        const openIdx  = match.index + match[0].length - 1,
              closeIdx = findMatchingBrace(line, openIdx);

        if (closeIdx === -1) {
            out.push(line);
            continue
        }

        const typeExpr = line.slice(openIdx + 1, closeIdx).trim(),
              rest     = line.slice(closeIdx + 1),
              parsed   = parseMemberDeclaration(rest);

        if (!parsed.name || !parsed.defaultValue || !/\s/.test(parsed.defaultValue) || SECOND_TAG_RE.test(parsed.description)) {
            out.push(line);
            continue
        }

        dirty = true;
        const prefix = match[1];
        if (parsed.description) {
            out.push(`${prefix}${parsed.description}`)
        }
        out.push(`${prefix}@member {${typeExpr}} ${parsed.name}`);
        out.push(`${prefix}@default ${parsed.defaultValue}`)
    }

    return dirty ? out.join('\n') : block
}

exports.handlers = {
    beforeParse(e) {
        if (!e || typeof e.source !== 'string' || !e.source.includes('/**')) {
            return
        }

        e.source = e.source.replace(/\/\*\*[\s\S]*?\*\//g, block =>
            rewriteSpacedMemberDefaults(rewriteTsTypesInBlock(block))
        )
    }
};
