/**
 * @module buildScripts/docs/docletPipeline/memberDefaults
 * @summary The published default for a member doclet — the stage that decides what the legacy docs app shows.
 *
 * The parser's `defaultvalue` is not always what ships: for an array or object type this re-derives
 * an inline `@member {Type} name=default` value from the comment text so a trailing `]` eaten by
 * JSDoc's `[name=default]` optional-parameter syntax is restored.
 *
 * The search for `=` is anchored at the `@member` tag line (after its `{type}` wrapper) so a `=>`
 * or `==` in prose above the tag never wins the slice, a one-line `/** @member {Object} x={...} *\/`
 * strips its closing marker instead of returning an empty string, and a separate `@default` tag
 * (no `=` on the `@member` line) or `@memberOf!` returns `item.defaultvalue` directly instead of
 * slicing from index `0` (`'/**'`).
 */

// A `@member` that OPENS its line: the indent, then either a continuation line's `*` or the block's
// own opener, then the tag. Matching the tag ANYWHERE would let a description that names it anchor
// the slice, which is the defect this module exists to remove, one line further along.
const TAG_ANCHOR = /^[^\S\n]*(?:\/\*\*|\*)?[^\S\n]*@member\b/m;

/**
 * @summary Returns the index immediately after the balanced `{type}` block on a `@member` tag line,
 * or `0` when no `{type}` wrapper precedes the member name.
 * @param {String} line
 * @returns {Number}
 */
function indexAfterTagType(line) {
    const openIdx = line.indexOf('{');
    if (openIdx === -1) {
        return 0
    }

    let depth = 0;
    for (let i = openIdx; i < line.length; i++) {
        if (line[i] === '{') {
            depth++
        } else if (line[i] === '}') {
            depth--;
            if (depth === 0) {
                return i + 1
            }
        }
    }

    return 0
}

/**
 * @summary The default as published, which may differ from the parser's `defaultvalue`.
 * @param {Object} item A doclet whose `kind` is `member`.
 * @returns {*}
 */
export function publishedMemberDefault(item) {
    if (item.defaultvalue && item.type?.names) {
        const type = item.type.names[0].toLowerCase();

        if (type.indexOf('array') > -1 || type.indexOf('object') > -1) {
            const comment   = item.comment || '',
                  anchorIdx = comment.search(TAG_ANCHOR);

            if (anchorIdx === -1) {
                return item.defaultvalue
            }

            const lineEndIdx = comment.indexOf('\n', anchorIdx),
                  rawLine    = lineEndIdx === -1
                      ? comment.slice(anchorIdx).replace(/\*\/\s*$/, '')
                      : comment.slice(anchorIdx, lineEndIdx),
                  afterType  = indexAfterTagType(rawLine),
                  eqIdx      = rawLine.indexOf('=', afterType);

            if (eqIdx === -1) {
                return item.defaultvalue
            }

            return rawLine.slice(eqIdx + 1).trim()
        }
    }

    return item.defaultvalue
}
