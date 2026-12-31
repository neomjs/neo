/**
 * Streaming-first markdown → VDOM parsing for transcript-grade surfaces.
 *
 * Converts markdown source into pure VDOM block subtrees — no HTML string exists at any stage,
 * so the engine's text safety applies by construction: text lands in `vtype: 'text'` nodes via
 * the vdom `text` property, which the DomApi renderer writes through `createTextNode` and the
 * string renderer HTML-escapes at VNode construction. Emitting `html` / `innerHTML` anywhere in
 * this module would reopen the injection surface it exists to remove.
 *
 * **The stable-id contract (the load-bearing design element):** every block subtree carries a
 * deterministic root id born from a monotonic sequence, memoized against the block's raw source
 * slice. A settled block re-emits the *same object* with the *same ids* on every subsequent
 * parse, so the differ no-ops the settled prefix; a streaming append therefore costs exactly one
 * insert-only tail batch (sequential same-parent appends ride the consumer's insertNode batching
 * natively), and growth of the open tail block diffs as in-place `updateVtext` / `updateNode`
 * mutation. Block sequence numbers never recycle — not within a value lifetime and not across
 * resets — so a reset cannot birth two-nodes-one-id across batches. Child ids are parent-scoped
 * and carry their node's kind (`${parentId}-${kind}${index}`), so a tail re-parse can hand one
 * node's id neither to a node of another kind nor to a node under a different parent.
 *
 * **Streaming model:** `update(source)` detects appends (`source.startsWith(previous)`); the
 * settled prefix is reused untouched, and the text after it (the open blocks, and any blank or
 * indented start of the last line) re-parses with the appended slice. The last line has not
 * ended, so a paragraph, list, quote or table that stops at it or runs into it stays open: that
 * line can still become a delimiter row, a continuation or another block. Lists also stay open
 * past blank lines until a complete non-list block follows, because CommonMark lets a later item
 * or indented block turn an earlier tight list loose. Any non-append change resets the ledger
 * and re-parses fully with fresh ids. ATX headings only — setext underlines are deliberately
 * unsupported because they retro-promote an already-settled paragraph, which breaks the
 * settled-prefix invariant streaming depends on.
 *
 * **Lists, task items, and strikethrough:** list items follow CommonMark 0.31.2 indentation
 * rules — nested ordered and unordered lists to any depth, plus paragraphs, fenced code blocks,
 * and blockquotes inside list items, all receiving parent-scoped child ids from their enclosing
 * element so open-list re-parses never reuse ids across parents or shift sibling item counters. Loose lists wrap item
 * paragraphs in `<p>` while tight lists inline them directly. GFM task list markers (`[ ]`,
 * `[x]`, `[X]` followed by whitespace) render a disabled `<input type="checkbox">` with an
 * accessible label. Double-tilde `~~strikethrough~~` renders `<del>`; single-tilde `~text~`
 * deliberately stays plain text so prose like `~5 km` is never struck through.
 *
 * **Security defaults (transcript-grade):** raw HTML lines render as inert text; link
 * destinations pass a protocol allowlist (`http`, `https`, `mailto`, fragment, relative) —
 * everything else renders as plain text. Images stay inert source text unless the owning
 * component supplies a `resolveImage(address)` policy callback returning `{url, allowed}`.
 *
 * **Plain-module discipline:** no class lifecycle, no `Neo` globals, no DOM access — importable
 * from the App Worker, the Node unit-test environment, and the Node-side SSR/SSG pipeline alike.
 * @module component/markdown/Parser
 */

/**
 * Block-level grammar types the segmenter distinguishes.
 * @type {Object}
 */
export const blockTypes = Object.freeze({
    break    : 'break',
    code     : 'code',
    heading  : 'heading',
    list     : 'list',
    paragraph: 'paragraph',
    quote    : 'quote',
    table    : 'table'
});

/**
 * Link / image destinations must match one of these shapes; everything else (notably
 * `javascript:` and `data:` schemes) renders as plain text instead of a live reference.
 * A leading scheme is only accepted from the allowlist; scheme-less destinations
 * (`/path`, `./rel`, `#fragment`, `bare-word`) are inherently inert and pass.
 * @type {RegExp}
 */
export const safeDestination = /^(?:https?:|mailto:)[^\s]*$|^[^\s:]*$|^#/;

const
    headingKinds = ['', 'ha', 'hb', 'hc', 'hd', 'he', 'hf'],
    regexBlank   = /^[ \t]*$/,
    // Checked BEFORE list items: `- - -` is a thematic break, not a list.
    regexBreak     = /^[ \t]{0,3}([-_*])[ \t]*(?:\1[ \t]*){2,}$/,
    // CommonMark §4.5: backtick fence info strings may not contain backticks; tilde fences may.
    // The language token is the first non-whitespace word following the opening marker.
    regexFenceOpen = /^[ \t]{0,3}(?:(`{3,})[ \t]*([^`\s]*)(?:[ \t]+[^`]*)?|(~{3,})[ \t]*(\S*)(?:[ \t]+.*)?)$/,
    regexHeading   = /^(#{1,6})[ \t]+(.*)$/,
    regexQuote     = /^[ \t]{0,3}>[ \t]?(.*)$/,
    regexTask      = /^\[([ xX])\][ \t]+([\s\S]*)$/;

/**
 * Inline tokenizer order matters: code spans are atomic (their interior is protected from
 * every other pass), links capture before emphasis so labels can contain it, double-tilde
 * strikethrough (`~~text~~`, never single `~` or triple `~~~`) and strong before em so `**`
 * is not consumed as two `*`.
 *
 * A link destination keeps one level of balanced parentheses, so a Wikipedia-style
 * `[Foo (bar)](https://…/wiki/Foo_(bar))` closes at the `)` that follows its own `(bar)`
 * instead of at the first `)` it meets.
 * @type {RegExp}
 */
const regexInline = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|!?\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))*)\)|(?<!~)~~(?!~)([^\s~](?:[^~]|(?<!~)~(?!~))*?[^\s~]|[^\s~])~~(?!~)|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*/g;

/**
 * @summary The per-component streaming markdown parser with a stable-id block ledger.
 *
 * Plain ES class on purpose — instances are trivially constructable in any realm; the owning
 * component (or a Node-side prerenderer) holds one instance per rendered source lifetime.
 */
export default class MarkdownParser {
    /**
     * Ordered ledger of parsed blocks: `{codeEntries, hasCode, hasImageSyntax, id, images, level,
     * open, ordered, raw, source, type, units, vdom}` — `source` is the raw slice the block was
     * parsed from (the memo key), `open` marks the streaming tail the next append re-parses: the
     * block that stops at the unfinished last line, and the one it starts.
     * @member {Object[]} #blocks
     * @private
     */
    #blocks = [];
    /**
     * Metadata snapshot `{closed, id, lang, open}` for the code block currently being rendered,
     * exposed via {@link #currentBlock} during `codeHeader` and `highlighter` callbacks.
     * @member {Object|null} #currentBlock
     * @private
     */
    #currentBlock = null;
    /**
     * Monotonic block-id sequence. Never recycled — including across `reset()` — so a reset
     * cannot re-birth a previously-live block id (the cross-batch two-nodes-one-id defect class).
     * @member {Number} #seq
     * @private
     */
    #seq = 0;
    /**
     * The full source of the last `update()` call, for append detection.
     * @member {String} #source
     * @private
     */
    #source = '';
    /**
     * Where the text after the last settled block starts in `#source`. An append re-parses from
     * here, so no character of the unfinished last line is parsed apart from its start.
     * @member {Number} #settledEnd
     * @private
     */
    #settledEnd = 0;

    /**
     * @param {Object}   [config]
     * @param {Function} [config.codeHeader=null]        Optional `(language) => vdomNode|null`
     * factory rendering a header above each fenced code block.
     * @param {Function} [config.getLoadImageLabel=null] Optional getter returning the localized
     * "Load image" button label for blocked-origin image placeholders.
     * @param {Function} [config.highlighter=null]       Optional `(text, language) => vdomNodes|null`
     * callback converting finished code lines into pure VDOM token nodes.
     * @param {String}   [config.idPrefix='neo-md']      Unique prefix (typically the owning component
     * id) namespacing every emitted vdom id.
     * @param {Function} [config.resolveImage=null]      Optional image policy callback
     * `(address) => {url, allowed, host?}|null`. When omitted, images render as inert text.
     */
    constructor({codeHeader = null, getLoadImageLabel = null, highlighter = null, idPrefix = 'neo-md', resolveImage = null} = {}) {
        /**
         * @member {Function|null} codeHeader
         */
        this.codeHeader = codeHeader;
        /**
         * @member {Function|null} getLoadImageLabel
         */
        this.getLoadImageLabel = getLoadImageLabel;
        /**
         * @member {Function|null} highlighter
         */
        this.highlighter = highlighter;
        /**
         * @member {String} idPrefix
         */
        this.idPrefix = idPrefix;
        /**
         * @member {Function|null} resolveImage
         */
        this.resolveImage = resolveImage
    }

    /**
     * Extracts the ASCII host (`url.host`, preserving punycode `xn--…` and explicit ports)
     * from a resolved image URL for display on blocked-origin placeholders.
     * @param {String} url Resolved image URL
     * @returns {String}
     * @protected
     * @static
     */
    static extractImageHost(url) {
        try {
            return new URL(url).host
        } catch {
            return ''
        }
    }

    /**
     * Computes structural size units for virtualization height estimates: content lines for code /
     * paragraphs / quotes, rows + header for tables, recursive item + inner block units for lists,
     * and 1 for headings / breaks / empty items.
     * @param {Object} raw
     * @returns {Number}
     * @protected
     * @static
     */
    static countBlockUnits(raw) {
        switch (raw.type) {
            case blockTypes.list:
                return raw.items.reduce((sum, item) => {
                    if (item.blocks.length === 0) {
                        return sum + 1
                    }

                    return sum + item.blocks.reduce((inner, block) => inner + MarkdownParser.countBlockUnits(block), 0)
                }, 0);
            case blockTypes.quote:
                return Math.max(raw.lines.length, 1);
            case blockTypes.table:
                return raw.rows.length + 1;
            case blockTypes.code:
            case blockTypes.paragraph:
                return Math.max(raw.lines.length, 1);
            default:
                return 1
        }
    }

    /**
     * True when the trailing block of `blocks` is an open paragraph (or a list whose trailing
     * descendant is a paragraph), allowing CommonMark lazy continuation lines.
     * @param {Object[]} blocks
     * @returns {Boolean}
     * @protected
     * @static
     */
    static endsWithParagraph(blocks) {
        const last = blocks.at(-1);

        if (!last) {
            return false
        }

        if (last.type === blockTypes.paragraph) {
            return true
        }

        if (last.type === blockTypes.list) {
            const lastItem = last.items.at(-1);

            return Boolean(lastItem && MarkdownParser.endsWithParagraph(lastItem.blocks))
        }

        return false
    }

    /**
     * Extracts concatenated plain text from a VDOM node list (used for accessible task checkbox labels).
     * @param {Object[]} nodes
     * @returns {String}
     * @protected
     * @static
     */
    static extractPlainText(nodes) {
        let out = '';

        for (const node of nodes) {
            if (node.vtype === 'text') {
                out += node.text
            } else if (node.cn) {
                out += MarkdownParser.extractPlainText(node.cn)
            }
        }

        return out
    }

    /**
     * Checks whether `candidate` closes a fenced code block opened with `fenceChar` of length `fenceLen`
     * (up to 3 leading spaces, at least `fenceLen` matching characters, optional trailing spaces/tabs only).
     * @param {String} candidate
     * @param {String} fenceChar
     * @param {Number} fenceLen
     * @returns {Boolean}
     * @protected
     * @static
     */
    static isClosingFence(candidate, fenceChar, fenceLen) {
        let pos     = 0,
            leading = 0;

        while (pos < candidate.length && candidate[pos] === ' ' && leading < 3) {
            pos++;
            leading++
        }

        let count = 0;

        while (pos < candidate.length && candidate[pos] === fenceChar) {
            pos++;
            count++
        }

        if (count < fenceLen) {
            return false
        }

        while (pos < candidate.length && (candidate[pos] === ' ' || candidate[pos] === '\t')) {
            pos++
        }

        return pos === candidate.length
    }

    /**
     * A GFM table delimiter row: at least two `:?---:?` cells separated by pipes.
     * The two-column floor keeps prose containing a stray `|` unambiguous.
     * @param {String} line Candidate markdown table delimiter line
     * @returns {Boolean}
     * @protected
     * @static
     */
    static isTableDelimiter(line) {
        if (!line?.includes('|')) {
            return false
        }

        let cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|');

        return cells.length >= 2 && cells.every(cell => /^:?-+:?$/.test(cell.trim()))
    }

    /**
     * Measures leading indentation in columns (spaces = 1, tabs advance to the next 4-column tab stop).
     * @param {String} line
     * @returns {{columns: Number, index: Number}}
     * @protected
     * @static
     */
    static measureIndent(line) {
        let columns = 0,
            index   = 0;

        while (index < line.length) {
            const ch = line[index];

            if (ch === ' ') {
                columns++;
                index++
            } else if (ch === '\t') {
                columns += 4 - (columns % 4);
                index++
            } else {
                break
            }
        }

        return {columns, index}
    }

    /**
     * Parses a CommonMark 0.31.2 list item marker at the start of `line` (at most 3 leading columns,
     * never a thematic break). Returns null when the line does not start a list item.
     * @param {String} line
     * @returns {Object|null}
     * @protected
     * @static
     */
    static parseListMarker(line) {
        if (regexBreak.test(line)) {
            return null
        }

        const {columns: indent, index} = MarkdownParser.measureIndent(line);

        if (indent > 3 || index >= line.length) {
            return null
        }

        let ordered   = false,
            marker    = null,
            markerEnd = index,
            start     = 1;

        const ch = line[index];

        if (ch === '-' || ch === '*' || ch === '+') {
            marker    = ch;
            markerEnd = index + 1
        } else if (ch >= '0' && ch <= '9') {
            let digitsEnd = index;

            while (digitsEnd < line.length && line[digitsEnd] >= '0' && line[digitsEnd] <= '9') {
                digitsEnd++
            }

            const digitCount = digitsEnd - index;

            if (digitCount < 1 || digitCount > 9 || digitsEnd >= line.length) {
                return null
            }

            const delim = line[digitsEnd];

            if (delim !== '.' && delim !== ')') {
                return null
            }

            ordered   = true;
            marker    = delim;
            start     = Number(line.slice(index, digitsEnd));
            markerEnd = digitsEnd + 1
        } else {
            return null
        }

        const markerWidth = markerEnd - index;

        // End of line right after marker → empty list item (e.g. `-` or `1.`)
        if (markerEnd === line.length) {
            return {
                canInterruptParagraph: false,
                contentIndent        : indent + markerWidth + 1,
                emptyFirstLine       : true,
                indent,
                marker,
                ordered,
                rest                 : '',
                start
            }
        }

        // Must be followed by at least one space or tab
        if (line[markerEnd] !== ' ' && line[markerEnd] !== '\t') {
            return null
        }

        // Count whitespace columns after marker starting from column `indent + markerWidth`
        let afterCols = 0,
            pos       = markerEnd,
            col       = indent + markerWidth;

        while (pos < line.length) {
            if (line[pos] === ' ') {
                afterCols++;
                col++;
                pos++
            } else if (line[pos] === '\t') {
                const tabWidth = 4 - (col % 4);

                afterCols += tabWidth;
                col       += tabWidth;
                pos++
            } else {
                break
            }
        }

        // Only whitespace after marker → blank first line (CommonMark Examples 279, 282)
        if (pos === line.length) {
            return {
                canInterruptParagraph: false,
                contentIndent        : indent + markerWidth + 1,
                emptyFirstLine       : true,
                indent,
                marker,
                ordered,
                rest                 : '',
                start
            }
        }

        // CommonMark §5.2: 1..4 spaces advance contentIndent; 5+ spaces treat only 1 space as marker padding
        const padding       = afterCols <= 4 ? afterCols : 1,
              contentIndent = indent + markerWidth + padding,
              rest          = afterCols <= 4 ? line.slice(pos) : MarkdownParser.stripIndent(line.slice(markerEnd), 1);

        return {
            canInterruptParagraph: !ordered || start === 1,
            contentIndent,
            emptyFirstLine       : false,
            indent,
            marker,
            ordered,
            rest,
            start
        }
    }

    /**
     * Splits a table row into trimmed cell strings (outer pipes optional).
     * @param {String} line Markdown table row line
     * @returns {String[]}
     * @protected
     * @static
     */
    static splitTableRow(line) {
        return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
    }

    /**
     * Strips up to `targetColumns` leading indentation columns from `line`, expanding a split tab into
     * the remaining spaces so inner indentation stays aligned.
     * @param {String} line
     * @param {Number} targetColumns
     * @returns {String}
     * @protected
     * @static
     */
    static stripIndent(line, targetColumns) {
        let columns = 0,
            index   = 0;

        while (index < line.length && columns < targetColumns) {
            const ch = line[index];

            if (ch === ' ') {
                columns++;
                index++
            } else if (ch === '\t') {
                const tabWidth = 4 - (columns % 4);

                if (columns + tabWidth > targetColumns) {
                    return ' '.repeat(columns + tabWidth - targetColumns) + line.slice(index + 1)
                }

                columns += tabWidth;
                index++
            } else {
                break
            }
        }

        return line.slice(index)
    }

    /**
     * The current block count (diagnostics / tests).
     * @returns {Number}
     */
    get blockCount() {
        return this.#blocks.length
    }

    /**
     * The virtualization index: one `{id, images, open, type, units}` entry per block, in render order.
     * `units` is the block's structural content size (content lines for code/paragraphs/quotes,
     * nested items + inner block lines for lists, rows+header for tables, 1 for headings/breaks)
     * and `images` counts rendered images/placeholders — the owner maps both to estimated pixel
     * heights. Settled blocks are immutable unless rebuilt explicitly via {@link #rebuildBlock} or
     * {@link #rebuildImageBlocks}; only the open entries at the end can still change.
     * @returns {Object[]}
     */
    get blockMeta() {
        return this.#blocks.map(block => ({
            id    : block.id,
            images: block.images,
            open  : block.open,
            type  : block.type,
            units : block.units
        }))
    }

    /**
     * Metadata snapshot `{closed, id, lang, open}` for the code block currently being rendered
     * inside `codeHeader` or `highlighter` callbacks, or `null` outside code-block rendering.
     * @returns {Object|null}
     */
    get currentBlock() {
        return this.#currentBlock
    }

    /**
     * True when at least one parsed block (top-level or nested inside a list/blockquote) contains
     * a fenced code block.
     * @returns {Boolean}
     */
    get hasCode() {
        return this.#blocks.some(block => block.hasCode)
    }

    /**
     * True when at least one parsed block contains markdown image syntax.
     * @returns {Boolean}
     */
    get hasImages() {
        return this.#blocks.some(block => block.hasImageSyntax)
    }

    /**
     * Returns the current VDOM root node for a top-level or nested code block in the ledger, or
     * `null` when absent.
     * @param {String} blockId The block's deterministic root id
     * @returns {Object|null}
     */
    getBlockVdom(blockId) {
        for (const block of this.#blocks) {
            if (block.id === blockId) {
                return block.vdom
            }

            if (block.hasCode && block.codeEntries.has(blockId)) {
                return block.codeEntries.get(blockId).vdom
            }
        }

        return null
    }

    /**
     * Locates a fenced code block (top-level or nested inside a list/blockquote) and returns its
     * raw text, code-block VDOM node, and owning top-level block metadata.
     * @param {String} blockId The fenced code block's deterministic root id
     * @returns {{blockVdom: Object, codeVdom: Object, text: String, topBlockId: String}|null}
     */
    getCodeBlockInfo(blockId) {
        for (const block of this.#blocks) {
            if (block.hasCode) {
                const entry = block.codeEntries.get(blockId);

                if (entry) {
                    return {
                        blockVdom : block.vdom,
                        codeVdom  : entry.vdom,
                        text      : entry.text,
                        topBlockId: block.id
                    }
                }
            }
        }

        return null
    }

    /**
     * Returns the exact raw source text of a fenced code block (open or settled, top-level or
     * nested inside a list/blockquote), or `null` when `blockId` does not name a code block.
     * @param {String} blockId The code block's deterministic root id
     * @returns {String|null}
     */
    getCodeText(blockId) {
        return this.getCodeBlockInfo(blockId)?.text ?? null
    }

    /**
     * @summary Rebuilds one block in place under its existing id without disturbing sibling blocks.
     *
     * Used after an explicit "Load image" click so the target block swaps its placeholder for an
     * `<img>` subtree while every other settled block stays reference-identical.
     * @param {String} blockId Target block root id
     * @returns {Object[]} The ordered block vdom array
     */
    rebuildBlock(blockId) {
        return this.rebuildBlocks(block => block.id === blockId)
    }

    /**
     * @summary Rebuilds every top-level block matching `predicate` in place under its existing id.
     *
     * Untouched blocks keep strict reference equality and `#seq` does not advance, so deferred
     * syntax highlighting, reactive `highlight` / `imageOrigins` toggles, and locale switches
     * never churn unrelated settled blocks.
     * @param {Function} predicate Receives a ledger entry `{hasCode, hasImageSyntax, id, open, type, ...}`
     * @returns {Object[]} The ordered block vdom array
     */
    rebuildBlocks(predicate) {
        const me = this;

        me.#blocks.forEach((block, index) => {
            if (predicate(block)) {
                me.#blocks[index] = me.#createBlock(block.raw, block.id)
            }
        });

        return me.#blocks.map(block => block.vdom)
    }

    /**
     * @summary Rebuilds every block containing markdown image syntax in place under its existing id.
     *
     * Used when the owning component's image policy (`imageOrigins`), window context, or locale
     * changes; text-only blocks stay untouched and reference-identical.
     * @returns {Object[]} The ordered block vdom array
     */
    rebuildImageBlocks() {
        return this.rebuildBlocks(block => block.hasImageSyntax)
    }

    /**
     * Clears the block ledger and source memory. The id sequence deliberately keeps counting —
     * see `#seq`.
     */
    reset() {
        this.#blocks     = [];
        this.#settledEnd = 0;
        this.#source     = ''
    }

    /**
     * @summary Parses the full markdown source, reusing settled blocks on streaming appends.
     *
     * Append path (`source.startsWith(previous)`): settled blocks are returned by reference
     * (same objects, same ids — the differ no-ops them); the open tail block re-parses merged
     * with the appended slice and keeps its id (growth = in-place mutation, not re-birth).
     * Non-append path: full reset, fresh ids for every block.
     * @param {String} source The complete markdown source seen so far
     * @returns {Object[]} The ordered block vdom array (the owning component's `cn`)
     */
    update(source) {
        const me = this;

        source ??= '';

        if (source !== me.#source) {
            const previous = me.#source;

            if (previous.length > 0 && source.startsWith(previous)) {
                me.#appendParse(source)
            } else {
                me.reset();

                const {blocks, settledEnd} = me.#segment(source);

                me.#blocks     = blocks.map(raw => me.#createBlock(raw));
                me.#settledEnd = settledEnd
            }

            me.#source = source
        }

        return me.#blocks.map(block => block.vdom)
    }

    /**
     * Incremental re-parse: keep every settled block untouched, drop the open ones, and segment
     * the source from the end of the settled prefix. A new block of the same type as the open
     * block at its position keeps that block's id and diffs in place.
     * @param {String} source The new full source
     * @private
     */
    #appendParse(source) {
        const
            me   = this,
            open = [];

        while (me.#blocks.at(-1)?.open) {
            open.unshift(me.#blocks.pop())
        }

        const {blocks, settledEnd} = me.#segment(source.slice(me.#settledEnd));

        blocks.forEach((raw, index) => {
            const prev = open[index];

            // A block that turns into another kind (paragraph → table, ul → ol, h1 → h2) cannot
            // change in place: its children would take the ids of the old ones, so it becomes a
            // new block under a fresh id.
            const reuseId = prev                      &&
                            raw.type === prev.type    &&
                            raw.level === prev.level  &&
                            raw.ordered === prev.ordered
                ? prev.id
                : null;

            me.#blocks.push(me.#createBlock(raw, reuseId))
        });

        me.#settledEnd += settledEnd
    }

    /**
     * True when `line` opens a block that can interrupt an open paragraph (used for both paragraph
     * termination and CommonMark lazy-continuation boundaries). Table headers are deliberately
     * absent so a streamed table promotes from its open paragraph when the delimiter row arrives.
     * @param {String} line
     * @returns {Boolean}
     * @private
     */
    #canInterruptParagraph(line) {
        if (
            regexBlank.test(line)     ||
            regexFenceOpen.test(line) ||
            regexHeading.test(line)   ||
            regexBreak.test(line)     ||
            regexQuote.test(line)
        ) {
            return true
        }

        const marker = MarkdownParser.parseListMarker(line);

        return Boolean(marker && marker.canInterruptParagraph)
    }

    /**
     * Creates a deterministic child-id dispenser scoped to `parentId`. Encoding the parent id and
     * child kind into every descendant id (`${parentId}-${kind}${index}`) guarantees by
     * construction that streaming re-parses never reuse an existing id under a different parent
     * (e.g. tight `<li>` → loose `<li><p>`, `<p>` → `<del>`, or `<em>` → `<strong>`).
     * @param {String} parentId Enclosing parent node id
     * @returns {Function} Child-id dispenser accepting a kind token
     * @private
     */
    #childIdScope(parentId) {
        let index = 0;

        return kind => `${parentId}-${kind}${index++}`
    }

    /**
     * Parses one top-level raw block slice into its ledger entry. Reusing `reuseId` preserves
     * block identity for growing open tail blocks and targeted rebuilds
     * (`rebuildBlock` / `rebuildBlocks` / `rebuildImageBlocks`).
     * @param {Object}      raw            Raw block descriptor from `#segment()`
     * @param {String|null} [reuseId=null] Existing block id to preserve
     * @returns {Object} The ledger entry `{codeEntries, hasCode, hasImageSyntax, id, images, level, open, ordered, raw, source, type, units, vdom}`
     * @private
     */
    #createBlock(raw, reuseId = null) {
        const
            me    = this,
            id    = reuseId ?? `${me.idPrefix}__md-${me.#seq++}`,
            state = {
                blockId       : id,
                blockOpen     : Boolean(raw.open),
                codeEntries   : new Map(),
                hasCode       : false,
                hasImageSyntax: false,
                images        : 0
            },
            vdom  = me.#renderBlock(raw, {id, state}),
            units = MarkdownParser.countBlockUnits(raw);

        return {
            codeEntries   : state.codeEntries,
            hasCode       : state.hasCode,
            hasImageSyntax: state.hasImageSyntax,
            id,
            images        : state.images,
            level         : raw.level,
            open          : raw.open,
            ordered       : raw.ordered,
            raw,
            source        : raw.source,
            type          : raw.type,
            units,
            vdom
        }
    }

    /**
     * Inline pass: code spans (atomic), links (allowlisted destinations), images (governed by
     * `resolveImage` when provided, inert text otherwise), double-tilde strikethrough (`~~text~~`),
     * strong, em. Everything outside a token — including raw HTML, which the engine renders inert
     * via `textContent` — lands in text nodes.
     * @param {String}   content         Inline markdown text
     * @param {Object}   context         Block-scoped inline context
     * @param {Function} context.childId Deterministic id dispenser called with the node's kind
     * @param {Object}   context.state   Mutable block state `{blockId, hasImageSyntax, images}`
     * @returns {Object[]} vdom `cn` array
     * @private
     */
    #parseInline(content, {childId, state}) {
        const
            me   = this,
            cn   = [],
            text = value => value && cn.push({vtype: 'text', id: childId('t'), text: value});

        let cursor = 0;

        for (const match of content.matchAll(regexInline)) {
            const [full, , codeSpan, label, destination, strike, strong, em] = match;

            text(content.slice(cursor, match.index));
            cursor = match.index + full.length;

            if (codeSpan !== undefined) {
                const codeId = childId('code');

                cn.push({tag: 'code', id: codeId, cls: ['neo-md-inline-code'], cn: [
                    {vtype: 'text', id: `${codeId}-t0`, text: codeSpan.trim()}
                ]})
            } else if (destination !== undefined) {
                if (full.startsWith('!')) {
                    state.hasImageSyntax = true;

                    let resolved = me.resolveImage?.(destination);

                    if (!resolved || typeof resolved.url !== 'string' || !resolved.url) {
                        text(full)
                    } else if (resolved.allowed) {
                        const frameId = childId('imgframe');

                        state.images++;
                        cn.push({
                            tag: 'span',
                            id : frameId,
                            cls: ['neo-md-image-frame'],
                            cn : [{
                                tag           : 'img',
                                id            : `${frameId}-img0`,
                                alt           : label,
                                cls           : ['neo-md-image'],
                                loading       : 'lazy',
                                referrerpolicy: 'no-referrer',
                                src           : resolved.url
                            }]
                        })
                    } else {
                        const
                            host      = resolved.host ?? MarkdownParser.extractImageHost(resolved.url),
                            loadLabel = me.getLoadImageLabel?.() || 'Load image',
                            phId      = childId('imgph'),
                            phChild   = me.#childIdScope(phId),
                            altId     = label ? phChild('imgalt') : null,
                            hostId    = phChild('imghost'),
                            loadId    = phChild('imgload');

                        state.images++;
                        cn.push({
                            tag: 'span',
                            id : phId,
                            cls: ['neo-md-image-placeholder'],
                            cn : [
                                ...(altId ? [{
                                    tag: 'span',
                                    id : altId,
                                    cls: ['neo-md-image-alt'],
                                    cn : [{vtype: 'text', id: `${altId}-t0`, text: label}]
                                }] : []),
                                {
                                    tag: 'span',
                                    id : hostId,
                                    cls: ['neo-md-image-host'],
                                    cn : [{vtype: 'text', id: `${hostId}-t0`, text: host}]
                                },
                                {
                                    tag             : 'button',
                                    id              : loadId,
                                    cls             : ['neo-md-image-load'],
                                    'data-block-id' : state.blockId,
                                    'data-image-url': resolved.url,
                                    type            : 'button',
                                    cn              : [{vtype: 'text', id: `${loadId}-t0`, text: loadLabel}]
                                }
                            ]
                        })
                    }
                } else if (!safeDestination.test(destination)) {
                    text(full)
                } else {
                    const linkId = childId('a');

                    cn.push({
                        tag : 'a',
                        id  : linkId,
                        href: destination,
                        cn  : [{vtype: 'text', id: `${linkId}-t0`, text: label || destination}]
                    })
                }
            } else if (strike !== undefined) {
                const delId = childId('del');

                cn.push({tag: 'del', id: delId, cn: me.#parseInline(strike, {childId: me.#childIdScope(delId), state})})
            } else if (strong !== undefined) {
                const strongId = childId('strong');

                cn.push({tag: 'strong', id: strongId, cn: [{vtype: 'text', id: `${strongId}-t0`, text: strong}]})
            } else if (em !== undefined) {
                const emId = childId('em');

                cn.push({tag: 'em', id: emId, cn: [{vtype: 'text', id: `${emId}-t0`, text: em}]})
            }
        }

        text(content.slice(cursor));

        return cn
    }

    /**
     * Renders one raw block (top-level or nested inside a list item / quote) into VDOM using the
     * caller-provided `id`, a fresh parent-scoped child dispenser, and mutable `state`.
     * @param {Object} raw           Raw block descriptor
     * @param {Object} context       Render context `{id, state}`
     * @param {String} context.id    Deterministic block node id
     * @param {Object} context.state Mutable block state `{blockId, hasImageSyntax, images}`
     * @returns {Object}
     * @private
     */
    #renderBlock(raw, {id, state}) {
        const
            me      = this,
            childId = me.#childIdScope(id),
            inline  = content => me.#parseInline(content, {childId, state});

        switch (raw.type) {
            case blockTypes.break:
                return {tag: 'hr', id};
            case blockTypes.code:
                return me.#renderCodeBlock(raw, {childId, id, state});
            case blockTypes.heading:
                return {
                    tag: `h${raw.level}`,
                    id,
                    cls: [`neo-h${raw.level}`],
                    cn : inline(raw.lines[0])
                };
            case blockTypes.list:
                return {
                    tag: raw.ordered ? 'ol' : 'ul',
                    id,
                    ...(raw.ordered && raw.start !== undefined && raw.start !== 1 ? {start: String(raw.start)} : {}),
                    cn : raw.items.map(item => me.#renderListItem(item, {childId, loose: raw.loose, state}))
                };
            case blockTypes.quote:
                return {
                    tag: 'blockquote',
                    id,
                    cls: ['neo-md-quote'],
                    cn : raw.blocks.map(child => me.#renderNestedBlock(child, {childId, state}))
                };
            case blockTypes.table: {
                const
                    theadId    = childId('thead'),
                    theadTrId  = `${theadId}-tr0`,
                    theadCells = me.#childIdScope(theadTrId),
                    tbodyId    = childId('tbody'),
                    tbodyRows  = me.#childIdScope(tbodyId);

                return {
                    tag: 'table',
                    id,
                    cls: ['neo-md-table'],
                    cn : [
                        {tag: 'thead', id: theadId, cn: [{
                            tag: 'tr',
                            id : theadTrId,
                            cn : raw.header.map(cell => {
                                const thId = theadCells('th');

                                return {tag: 'th', id: thId, cn: me.#parseInline(cell, {childId: me.#childIdScope(thId), state})}
                            })
                        }]},
                        {tag: 'tbody', id: tbodyId, cn: raw.rows.map(row => {
                            const
                                trId    = tbodyRows('tr'),
                                trCells = me.#childIdScope(trId);

                            return {
                                tag: 'tr',
                                id : trId,
                                cn : row.map(cell => {
                                    const tdId = trCells('td');

                                    return {tag: 'td', id: tdId, cn: me.#parseInline(cell, {childId: me.#childIdScope(tdId), state})}
                                })
                            }
                        })}
                    ]
                }
            }
            default:
                return {
                    tag: 'p',
                    id,
                    cn : inline(raw.lines.map(line => line.trim()).join(' '))
                }
        }
    }

    /**
     * Renders one fenced code block into its pure VDOM subtree (top-level or nested inside a list
     * item / blockquote).
     *
     * When `codeHeader` returns a VDOM node, wraps `[header, pre]` in a `.neo-md-code-block`
     * container under the block's root `id`; otherwise returns the bare `<pre>` under `id`.
     * When `highlighter` returns VDOM children for finished lines, `<code>` carries `hljs` and
     * deterministic parent-scoped ids are stamped recursively on every returned node. While an
     * open fence is unclosed, only finished lines (`raw.lines.slice(0, -1)`) reach `highlighter`
     * and the trailing open line lands as plain text so partial syntax never flickers.
     * @param {Object}   raw             `{type, lines, lang, closed, open, source}` from the segmenter
     * @param {Object}   context         Render context `{childId, id, state}`
     * @param {Function} context.childId Parent-scoped child-id dispenser for `id`
     * @param {String}   context.id      Deterministic block root id
     * @param {Object}   context.state   Mutable block state
     * @returns {Object} Block root VDOM node
     * @private
     */
    #renderCodeBlock(raw, {childId, id, state}) {
        const
            me        = this,
            isOpen    = Boolean(state.blockOpen && !raw.closed),
            fullText  = raw.lines.join('\n'),
            hasHeader = typeof me.codeHeader === 'function';

        state.hasCode = true;

        me.#currentBlock = {
            closed: Boolean(raw.closed),
            id,
            lang  : raw.lang,
            open  : Boolean(state.blockOpen)
        };

        let codeCn      = null,
            headerVdom  = null,
            highlighted = false,
            preId, codeId, codeChild;

        try {
            if (hasHeader) {
                const rawHeader = me.codeHeader(raw.lang);

                if (rawHeader) {
                    headerVdom = me.#stampIds(rawHeader, childId)
                }
            }

            preId     = headerVdom ? childId('pre') : id;
            codeId    = (headerVdom ? me.#childIdScope(preId) : childId)('code');
            codeChild = me.#childIdScope(codeId);

            if (typeof me.highlighter === 'function' && raw.lines.length > 0) {
                const finishedLines = isOpen ? raw.lines.slice(0, -1) : raw.lines;

                if (finishedLines.length > 0) {
                    const finishedText = finishedLines.join('\n');

                    if (finishedText.length > 0) {
                        const nodes = me.highlighter(finishedText, raw.lang);

                        if (Array.isArray(nodes)) {
                            highlighted = true;
                            codeCn      = nodes.map(node => me.#stampIds(node, codeChild));

                            if (isOpen) {
                                codeCn.push({vtype: 'text', id: codeChild('t'), text: '\n' + raw.lines.at(-1)})
                            }
                        }
                    }
                }
            }
        } finally {
            me.#currentBlock = null
        }

        if (!codeCn) {
            codeCn = [{vtype: 'text', id: codeChild('t'), text: fullText}]
        }

        const codeCls = [];

        raw.lang    && codeCls.push(`language-${raw.lang}`);
        highlighted && codeCls.push('hljs');

        const preVdom = {
            tag: 'pre',
            id : preId,
            cls: ['neo-md-code'],
            cn : [{
                tag: 'code',
                id : codeId,
                ...(codeCls.length > 0 ? {cls: codeCls} : {}),
                cn : codeCn
            }]
        };

        const result = headerVdom ? {
            tag: 'div',
            id,
            cls: ['neo-md-code-block'],
            cn : [headerVdom, preVdom]
        } : preVdom;

        state.codeEntries.set(id, {text: fullText, vdom: result});

        return result
    }

    /**
     * Renders a single `<li>` item (tight or loose) with optional GFM task checkbox prefix.
     * @param {Object}   item            `{blocks}`
     * @param {Object}   context         List-item render context `{childId, loose, state}`
     * @param {Function} context.childId Enclosing list's child-id dispenser
     * @param {Boolean}  context.loose   True when the enclosing list wraps item paragraphs in `<p>`
     * @param {Object}   context.state   Mutable block state `{blockId, hasImageSyntax, images}`
     * @returns {Object}
     * @private
     */
    #renderListItem(item, {childId, loose, state}) {
        const
            me      = this,
            liId    = childId('li'),
            liChild = me.#childIdScope(liId),
            cn      = [];

        let isTask = false;

        item.blocks.forEach((child, blockIndex) => {
            if (child.type === blockTypes.paragraph) {
                let text     = child.lines.map(line => line.trim()).join(' '),
                    checkbox = null;

                if (blockIndex === 0) {
                    const taskMatch = text.match(regexTask);

                    if (taskMatch) {
                        isTask   = true;
                        text     = taskMatch[2];
                        checkbox = {checked: taskMatch[1].toLowerCase() === 'x'}
                    }
                }

                // Mint the loose <p> wrapper and task prefix ids before #parseInline so checkbox
                // and space ids stay stable across inline token growth and tight→loose wrapping
                // never reuses direct <li> child ids inside <p>.
                const
                    pId         = loose ? liChild('p') : null,
                    ownChild    = pId ? me.#childIdScope(pId) : liChild,
                    inputId     = checkbox ? ownChild('input') : null,
                    spaceId     = checkbox ? ownChild('t') : null,
                    inlineNodes = me.#parseInline(text, {childId: ownChild, state});

                if (checkbox) {
                    const labelText = MarkdownParser.extractPlainText(inlineNodes).trim(),
                          inputNode = {
                              tag     : 'input',
                              id      : inputId,
                              cls     : ['neo-md-task-checkbox'],
                              type    : 'checkbox',
                              disabled: true,
                              ...(checkbox.checked ? {checked: true} : {}),
                              ...(labelText ? {'aria-label': labelText} : {})
                          },
                          prefix = [inputNode, {vtype: 'text', id: spaceId, text: ' '}];

                    if (pId) {
                        cn.push({tag: 'p', id: pId, cn: [...prefix, ...inlineNodes]})
                    } else {
                        cn.push(...prefix, ...inlineNodes)
                    }
                } else if (pId) {
                    cn.push({tag: 'p', id: pId, cn: inlineNodes})
                } else {
                    cn.push(...inlineNodes)
                }
            } else {
                cn.push(me.#renderNestedBlock(child, {childId: liChild, state}))
            }
        });

        return {
            tag: 'li',
            id : liId,
            ...(isTask ? {cls: ['neo-md-task-item']} : {}),
            cn
        }
    }

    /**
     * Renders a child block inside a list item or blockquote, minting its kind-typed id from the
     * enclosing container's `childId` dispenser so streaming re-parses never recycle ids across
     * different node kinds or parents.
     * @param {Object}   child           Nested raw block descriptor
     * @param {Object}   context         Render context `{childId, state}`
     * @param {Function} context.childId Enclosing container's child-id dispenser
     * @param {Object}   context.state   Mutable block state `{blockId, hasImageSyntax, images}`
     * @returns {Object}
     * @private
     */
    #renderNestedBlock(child, {childId, state}) {
        const kind = child.type === blockTypes.break   ? 'hr' :
                     child.type === blockTypes.code    ? (this.codeHeader ? 'codeblock' : 'pre') :
                     child.type === blockTypes.heading ? headingKinds[child.level] :
                     child.type === blockTypes.list    ? (child.ordered ? 'ol' : 'ul') :
                     child.type === blockTypes.quote   ? 'blockquote' :
                     child.type === blockTypes.table   ? 'table' :
                     'p';

        return this.#renderBlock(child, {id: childId(kind), state})
    }

    /**
     * Line-based top-level block segmentation. Fences consume everything until their closing
     * marker — or the end of input, which leaves them `open` (the streaming state the next append
     * continues); a heading or break is open while its line has not ended.
     *
     * The last line has not ended: after a final newline it is the empty string of a line that
     * has not arrived, and any other last line can still grow. A paragraph, quote or table that
     * stops at it or runs into it is `open`, and a list stays `open` past blank lines until a
     * complete non-list block follows it.
     * @param {String} source
     * @returns {{blocks: Object[], settledEnd: Number}} raw blocks and settled prefix byte offset
     * @private
     */
    #segment(source) {
        const
            rawLines          = source.split('\n'),
            lines             = rawLines.map(line => line.endsWith('\r') ? line.slice(0, -1) : line),
            {blocks, settled} = this.#segmentBlocks(lines, true);

        // A settled block ends before the last line, so a newline follows its raw text
        return {blocks, settledEnd: settled && rawLines.slice(0, settled).join('\n').length + 1}
    }

    /**
     * Recursive block segmenter shared by top-level source, list item bodies, and blockquotes.
     * Tracks whether a blank line appeared directly between two sibling blocks (CommonMark §5.3
     * looseness condition) and, at top level, the streaming `open` / `settled` boundaries.
     * @param {String[]} lines
     * @param {Boolean} [isTopLevel=false]
     * @returns {{blocks: Object[], hasDirectBlankBetweenBlocks: Boolean, settled: Number}}
     * @private
     */
    #segmentBlocks(lines, isTopLevel = false) {
        const
            me         = this,
            blocks     = [],
            reachesEnd = end => end >= lines.length - 1,
            sourceOf   = (start, end) => lines.slice(start, reachesEnd(end) ? lines.length : end).join('\n');

        let index                       = 0,
            settled                     = 0,
            sawBlankSinceLastBlock      = false,
            hasDirectBlankBetweenBlocks = false;

        // Every branch has moved `index` past its block when it pushes
        const push = block => {
            if (blocks.length > 0 && sawBlankSinceLastBlock) {
                hasDirectBlankBetweenBlocks = true
            }

            sawBlankSinceLastBlock = false;
            blocks.push(block);

            if (isTopLevel && !block.open) {
                settled = index
            }
        };

        while (index < lines.length) {
            const line = lines[index];

            if (regexBlank.test(line)) {
                if (blocks.length > 0) {
                    sawBlankSinceLastBlock = true
                }

                index++;
                continue
            }

            const fence = line.match(regexFenceOpen);

            if (fence) {
                const
                    fenceIndent = MarkdownParser.measureIndent(line).columns,
                    marker      = fence[1] || fence[3],
                    lang        = (fence[2] || fence[4]) || null,
                    fenceChar   = marker[0],
                    fenceLen    = marker.length,
                    start       = index,
                    content     = [];

                let closed = false;

                index++;

                while (index < lines.length) {
                    if (MarkdownParser.isClosingFence(lines[index], fenceChar, fenceLen)) {
                        closed = true;
                        index++;
                        break
                    }

                    content.push(fenceIndent > 0 ? MarkdownParser.stripIndent(lines[index], fenceIndent) : lines[index]);
                    index++
                }

                push({
                    type  : blockTypes.code,
                    lines : content,
                    lang,
                    closed,
                    // A closing marker on the unfinished last line can still grow into content
                    open  : isTopLevel && (!closed || index >= lines.length),
                    source: isTopLevel ? lines.slice(start, index).join('\n') : ''
                });
                continue
            }

            const heading = line.match(regexHeading);

            if (heading) {
                index++;

                push({
                    type  : blockTypes.heading,
                    lines : [(heading[2] ?? '').trim()],
                    level : heading[1].length,
                    open  : isTopLevel && index >= lines.length,
                    source: isTopLevel ? line : ''
                });
                continue
            }

            if (regexBreak.test(line)) {
                index++;

                push({
                    type  : blockTypes.break,
                    open  : isTopLevel && index >= lines.length,
                    source: isTopLevel ? line : ''
                });
                continue
            }

            const firstListMarker = MarkdownParser.parseListMarker(line);

            if (firstListMarker) {
                const
                    start      = index,
                    listMarker = firstListMarker.marker,
                    ordered    = firstListMarker.ordered,
                    startNum   = firstListMarker.start,
                    items      = [];

                let loose        = false,
                    nextNonBlank = lines.length;

                while (index < lines.length) {
                    const blankStart = index;

                    let scan = index;

                    while (scan < lines.length && regexBlank.test(lines[scan])) {
                        scan++
                    }

                    const hadBlank = scan > blankStart;

                    if (scan >= lines.length) {
                        nextNonBlank = scan;
                        index        = blankStart;
                        break
                    }

                    const marker = MarkdownParser.parseListMarker(lines[scan]);

                    if (!marker || marker.marker !== listMarker) {
                        nextNonBlank = scan;
                        index        = blankStart;
                        break
                    }

                    if (hadBlank && items.length > 0) {
                        loose = true
                    }

                    index = scan;

                    const
                        contentIndent = marker.contentIndent,
                        itemLines     = [];

                    if (marker.emptyFirstLine) {
                        index++;

                        // CommonMark §5.2: a list item can begin with at most one blank line (Example 280).
                        if (index < lines.length && !regexBlank.test(lines[index])) {
                            const {columns} = MarkdownParser.measureIndent(lines[index]);

                            if (columns >= contentIndent) {
                                itemLines.push(MarkdownParser.stripIndent(lines[index], contentIndent));
                                index++
                            } else {
                                items.push({blocks: []});
                                continue
                            }
                        } else {
                            items.push({blocks: []});
                            continue
                        }
                    } else {
                        itemLines.push(marker.rest);
                        index++
                    }

                    while (index < lines.length) {
                        if (regexBlank.test(lines[index])) {
                            const blankRunStart = index;

                            let next = index;

                            while (next < lines.length && regexBlank.test(lines[next])) {
                                next++
                            }

                            if (next < lines.length && MarkdownParser.measureIndent(lines[next]).columns >= contentIndent) {
                                for (let b = blankRunStart; b < next; b++) {
                                    itemLines.push('')
                                }

                                itemLines.push(MarkdownParser.stripIndent(lines[next], contentIndent));
                                index = next + 1;
                                continue
                            }

                            index = blankRunStart;
                            break
                        }

                        const {columns} = MarkdownParser.measureIndent(lines[index]);

                        if (columns >= contentIndent) {
                            itemLines.push(MarkdownParser.stripIndent(lines[index], contentIndent));
                            index++;
                            continue
                        }

                        // CommonMark lazy continuation: an unindented line immediately following an
                        // item's open paragraph continues it unless it opens a list item or block.
                        if (
                            itemLines.length > 0                              &&
                            !regexBlank.test(itemLines.at(-1))                &&
                            !MarkdownParser.parseListMarker(lines[index])     &&
                            !me.#canInterruptParagraph(lines[index])          &&
                            MarkdownParser.endsWithParagraph(me.#segmentBlocks(itemLines, false).blocks)
                        ) {
                            itemLines[itemLines.length - 1] += ' ' + lines[index].trimStart();
                            index++;
                            continue
                        }

                        break
                    }

                    const parsedItem = me.#segmentBlocks(itemLines, false);

                    if (parsedItem.hasDirectBlankBetweenBlocks) {
                        loose = true
                    }

                    items.push({blocks: parsedItem.blocks})
                }

                push({
                    type  : blockTypes.list,
                    items,
                    loose,
                    ordered,
                    ...(ordered && startNum !== 1 ? {start: startNum} : {}),
                    // A list stays open past blank lines until a complete non-list line follows
                    open  : isTopLevel && reachesEnd(nextNonBlank),
                    source: isTopLevel ? sourceOf(start, index) : ''
                });
                continue
            }

            if (regexQuote.test(line)) {
                const
                    start   = index,
                    content = [];

                while (index < lines.length && regexQuote.test(lines[index])) {
                    content.push(lines[index].match(regexQuote)[1]);
                    index++
                }

                const parsedQuote = me.#segmentBlocks(content, false);

                push({
                    type  : blockTypes.quote,
                    blocks: parsedQuote.blocks,
                    lines : content,
                    open  : isTopLevel && reachesEnd(index),
                    source: isTopLevel ? sourceOf(start, index) : ''
                });
                continue
            }

            if (line.includes('|') && index + 1 < lines.length && MarkdownParser.isTableDelimiter(lines[index + 1])) {
                const
                    start  = index,
                    header = MarkdownParser.splitTableRow(line),
                    rows   = [];

                index += 2; // header + delimiter row

                while (index < lines.length && lines[index].includes('|') && !regexBlank.test(lines[index])) {
                    // Pad / truncate body rows to the header's column count.
                    const cells = MarkdownParser.splitTableRow(lines[index]);

                    while (cells.length < header.length) {
                        cells.push('')
                    }

                    rows.push(cells.slice(0, header.length));
                    index++
                }

                push({
                    type  : blockTypes.table,
                    header,
                    rows,
                    open  : isTopLevel && reachesEnd(index),
                    source: isTopLevel ? sourceOf(start, index) : ''
                });
                continue
            }

            const
                start   = index,
                content = [line];

            index++;

            while (index < lines.length && !me.#canInterruptParagraph(lines[index])) {
                content.push(lines[index]);
                index++
            }

            push({
                type : blockTypes.paragraph,
                lines: content,
                // A paragraph is only "settled" once a terminator (blank line / next block
                // opener) exists after it — the trailing paragraph stays open for appends.
                open  : isTopLevel && reachesEnd(index),
                source: isTopLevel ? sourceOf(start, index) : ''
            })
        }

        return {blocks, hasDirectBlankBetweenBlocks, settled}
    }

    /**
     * Clones a VDOM node tree and stamps a deterministic parent-scoped kind-prefixed id on every
     * node so caller-provided header and highlighter subtrees obey the parser's stable-id contract
     * without mutating cached inputs.
     * @param {Object}   node    VDOM node (`{vtype: 'text', text}` or element node)
     * @param {Function} childId Parent-scoped deterministic id dispenser
     * @returns {Object}
     * @private
     */
    #stampIds(node, childId) {
        if (node.vtype === 'text') {
            return {vtype: 'text', id: childId('t'), text: node.text}
        }

        const
            tag   = node.tag || 'div',
            id    = childId(tag),
            clone = {...node, id};

        if (Array.isArray(node.cn)) {
            const ownChild = this.#childIdScope(id);

            clone.cn = node.cn.map(child => this.#stampIds(child, ownChild))
        }

        return clone
    }
}
