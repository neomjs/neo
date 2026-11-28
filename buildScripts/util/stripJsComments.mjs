/**
 * @summary Blanks JavaScript line and block comments to spaces while preserving string/template literals
 * and exact line numbers, so JSDoc `@example` prose does not false-fire and `//` inside URLs stays intact.
 * @param {String} source
 * @returns {String}
 */
export function stripJsComments(source) {
    let out = '',
        i   = 0;

    while (i < source.length) {
        const
            ch   = source[i],
            next = source[i + 1];

        if (ch === '/' && next === '*') {
            out += '  ';
            i += 2;

            while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
                out += source[i] === '\n' ? '\n' : ' ';
                i++
            }

            if (i < source.length) {
                out += '  ';
                i += 2
            }

            continue
        }

        if (ch === '/' && next === '/') {
            while (i < source.length && source[i] !== '\n') {
                out += ' ';
                i++
            }

            continue
        }

        if (ch === "'" || ch === '"' || ch === '`') {
            const quote = ch;

            out += ch;
            i++;

            while (i < source.length) {
                const current = source[i];

                out += current;
                i++;

                if (current === '\\' && i < source.length) {
                    out += source[i];
                    i++;
                    continue
                }

                if (current === quote) break
            }

            continue
        }

        out += ch;
        i++
    }

    return out
}
