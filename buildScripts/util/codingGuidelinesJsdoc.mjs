// Plain prose may mention a user, an npm scope or a decorator. Only an intended documentation
// tag has metadata to lose when it follows another tag on the same line.
const memberTags = new Set((
    'abstract access alias augments author borrows class classdesc constant constructor copyright ' +
    'default defaultvalue deprecated description enum event example exception exports extends external ' +
    'file fires function inherits instance interface internal invariant kind license listens material ' +
    'member memberof method mixes mixin module name namespace override package param private property ' +
    'protected public reactive readonly requires return returns see since singleton static summary ' +
    'template this throws todo tutorial type typedef version warning yields'
).split(' '));

/**
 * @summary Returns the documentation lines the guard reads. Markdown fences and example bodies can
 * contain literal JSDoc examples; a following tag starts documentation again.
 * @param {Object} comment An Acorn JSDoc block comment.
 * @returns {String[]}
 */
function tagLines(comment) {
    const lines = [];

    let fence   = '',
        example = false;

    for (const raw of comment.value.split(/\r?\n/)) {
        const line   = raw.replace(/^\s*\*\s?/, '').trim(),
              marker = line.match(/^(`{3,}|~{3,})/);

        if (fence) {
            if (line.startsWith(fence) && line.replaceAll(fence[0], '') === '') fence = '';
        } else if (marker) {
            fence = marker[1]
        } else if (/^@example\b/.test(line)) {
            example = true
        } else if (!example || /^@\w/.test(line)) {
            example = false;
            lines.push(line)
        }
    }

    return lines
}

/**
 * @summary Whether the local config carries its own standalone reactive marker.
 * @param {Object|null} comment An Acorn JSDoc block comment.
 * @returns {Boolean}
 */
export function hasReactiveTag(comment) {
    return Boolean(comment && tagLines(comment).includes('@reactive'))
}

/**
 * @summary Reports documented metadata loss when a second JSDoc tag shares a line with another tag or prose.
 *
 * Neo's native Acorn docs extractor parses defaults directly from the AST and balanced inline JSDoc
 * expressions, so legacy `jsdoc-api` inline-default truncation rules no longer apply. Starting each
 * JSDoc tag on its own line remains required so access and modifier tags are never swallowed into
 * prose descriptions.
 * @param {Object}   comment An Acorn JSDoc block comment.
 * @param {Function} report  Receives the violated rule once per comment.
 */
export function checkMemberDoc(comment, report) {
    const lines = tagLines(comment);

    for (const line of lines) {
        const prose = line.replace(/`[^`]*`|\{@[\w-]+[^}]*\}/g, '')
            .replace(/^(@default(?:value)?\s+)(?:'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/, '$1');

        if ((prose.startsWith('@') && [...prose.matchAll(/\s@([A-Za-z][\w-]*)(?=\s|$)/g)].some(match => memberTags.has(match[1].toLowerCase()))) ||
            /\S\s+@(?:member|param|property|returns?|throws|type)\s+\{/.test(prose) ||
            /\S\s+@(?:private|protected|reactive|readonly|static)$/.test(prose)) {
            report('compact-jsdoc-loss');
            return
        }
    }
}
