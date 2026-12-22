/**
 * @module Neo.util.Markdown
 * @summary Section anchors shared by Learn and the offline Docs generator.
 */

/**
 * @summary Derive a section's unsuffixed anchor from its inline Markdown.
 * The caller supplies its own Marked instance and plain-text renderer.
 * @param {String} text
 * @param {Object} marked
 * @param {Object} renderer
 * @returns {String}
 */
export function headingSlug(text, marked, renderer) {
    const parser = new marked.Parser(marked.getDefaults()),
          title  = parser.parseInline(marked.Lexer.lexInline(text), renderer),
          parts  = title.match(/&(?:#\w+|[a-z][\da-z]*);|[\p{L}\p{M}\p{N}_ -]+/giu) ?? [];

    return parts.filter(part => !part.startsWith('&')).join('').trim().toLowerCase().replaceAll(' ', '-')
}
