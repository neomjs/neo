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
 * resets — so a reset cannot birth two-nodes-one-id across batches. Child ids carry their node's
 * kind, so a tail re-parse cannot hand one node's id to a node of another kind either.
 *
 * **Streaming model:** `update(source)` detects appends (`source.startsWith(previous)`); the
 * settled prefix is reused untouched, and the text after it (the open blocks, and any blank or
 * indented start of the last line) re-parses with the appended slice. The last line has not
 * ended, so a paragraph, list, quote or table that stops at it or runs into it stays open: that
 * line can still become a delimiter row, a continuation or another block. Any non-append change
 * resets the ledger and re-parses fully with fresh ids. ATX headings only — setext underlines are
 * deliberately unsupported because they retro-promote an already-settled paragraph, which breaks
 * the settled-prefix invariant streaming depends on.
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
export const BLOCK_TYPES = Object.freeze({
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
export const SAFE_DESTINATION = /^(?:https?:|mailto:)[^\s]*$|^[^\s:]*$|^#/;

const
    REGEX_BLANK      = /^[ \t]*$/,
    // Checked BEFORE list items: `- - -` is a thematic break, not a list.
    REGEX_BREAK      = /^[ \t]*([-_*])[ \t]*(?:\1[ \t]*){2,}$/,
    REGEX_FENCE_OPEN = /^(`{3,}|~{3,})[ \t]*([\w-]*)[ \t]*$/,
    REGEX_HEADING    = /^(#{1,6})[ \t]+(.*)$/,
    REGEX_OL_ITEM    = /^[ \t]{0,3}(\d{1,9})[.)][ \t]+(.*)$/,
    REGEX_QUOTE      = /^[ \t]{0,3}>[ \t]?(.*)$/,
    REGEX_UL_ITEM    = /^[ \t]{0,3}[-*+][ \t]+(.*)$/;

/**
 * Inline tokenizer order matters: code spans are atomic (their interior is protected from
 * every other pass), links capture before emphasis so labels can contain it, strong before
 * em so `**` is not consumed as two `*`.
 *
 * A link destination keeps one level of balanced parentheses, so a Wikipedia-style
 * `[Foo (bar)](https://…/wiki/Foo_(bar))` closes at the `)` that follows its own `(bar)`
 * instead of at the first `)` it meets.
 * @type {RegExp}
 */
const REGEX_INLINE = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|!?\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))*)\)|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*/g;

/**
 * @summary The per-component streaming markdown parser with a stable-id block ledger.
 *
 * Plain ES class on purpose — instances are trivially constructable in any realm; the owning
 * component (or a Node-side prerenderer) holds one instance per rendered source lifetime.
 */
export default class MarkdownParser {
    /**
     * Ordered ledger of parsed blocks: `{id, type, source, open, vdom}` — `source` is the raw
     * slice the block was parsed from (the memo key), `open` marks the streaming tail the next
     * append re-parses: the block that stops at the unfinished last line, and the one it starts.
     * @member {Object[]} #blocks
     * @private
     */
    #blocks = [];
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
     * @param {Function} [config.getLoadImageLabel] Optional getter returning the localized
     * "Load image" button label for blocked-origin image placeholders.
     * @param {String}   [config.idPrefix='neo-md'] Unique prefix (typically the owning component
     * id) namespacing every emitted vdom id.
     * @param {Function} [config.resolveImage]      Optional image policy callback
     * `(address) => {url, allowed, host?}|null`. When omitted, images render as inert text.
     */
    constructor({getLoadImageLabel = null, idPrefix = 'neo-md', resolveImage = null} = {}) {
        /**
         * @member {Function|null} getLoadImageLabel
         */
        this.getLoadImageLabel = getLoadImageLabel;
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
     * The current block count (diagnostics / tests).
     * @returns {Number}
     */
    get blockCount() {
        return this.#blocks.length
    }

    /**
     * The virtualization index: one `{id, images, open, type, units}` entry per block, in render order.
     * `units` is the block's structural content size (content lines for code/paragraphs/quotes,
     * items for lists, rows+header for tables, 1 for headings/breaks) and `images` counts rendered
     * images/placeholders — the owner maps both to estimated pixel heights. Settled blocks are
     * immutable unless rebuilt explicitly via {@link #rebuildBlock} or {@link #rebuildImageBlocks}.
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
     * True when at least one parsed block contains markdown image syntax.
     * @returns {Boolean}
     */
    get hasImages() {
        return this.#blocks.some(block => block.hasImageSyntax)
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
        let me    = this,
            index = me.#blocks.findIndex(block => block.id === blockId);

        if (index !== -1) {
            let current = me.#blocks[index];

            me.#blocks[index] = me.#createBlock(current.raw, current.id)
        }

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
        let me = this;

        me.#blocks.forEach((block, index) => {
            if (block.hasImageSyntax) {
                me.#blocks[index] = me.#createBlock(block.raw, block.id)
            }
        });

        return me.#blocks.map(block => block.vdom)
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
            // A block that turns into another type (a paragraph into a table) cannot change in place: its
            // children would take the ids of the old ones, so it becomes a new block under a fresh id
            me.#blocks.push(me.#createBlock(raw, raw.type === open[index]?.type ? open[index].id : null))
        });

        me.#settledEnd += settledEnd
    }

    /**
     * Parses one raw block slice into its ledger entry. Reusing `reuseId` preserves block identity
     * for growing open tail blocks and targeted image-policy rebuilds (`rebuildBlock` /
     * `rebuildImageBlocks`).
     * @param {Object}      raw            `{type, lines, lang, open, source}` from the segmenter
     * @param {String|null} [reuseId=null] Existing block id to preserve
     * @returns {Object} The ledger entry `{hasImageSyntax, id, images, open, raw, source, type, units, vdom}`
     * @private
     */
    #createBlock(raw, reuseId = null) {
        let me    = this,
            id    = reuseId ?? `${me.idPrefix}__md-${me.#seq++}`,
            child = 0,
            state = {blockId: id, hasImageSyntax: false, images: 0};

        // An id carries its node's kind: a re-parse of the growing tail can shift a position to another kind
        // (an unclosed `**` turns into `strong`, or a placeholder turns into an `img` frame), and the differ matches by id
        let childId = kind => `${id}-${kind}${child++}`,
            inline  = content => me.#parseInline(content, {childId, state}),
            vdom;

        switch (raw.type) {
            case BLOCK_TYPES.break:
                vdom = {tag: 'hr', id};
                break
            case BLOCK_TYPES.code:
                vdom = {
                    tag: 'pre',
                    id,
                    cls: ['neo-md-code'],
                    cn : [{
                        tag: 'code',
                        id : childId('code'),
                        ...(raw.lang ? {cls: [`language-${raw.lang}`]} : {}),
                        cn : [{vtype: 'text', id: childId('t'), text: raw.lines.join('\n')}]
                    }]
                };
                break
            case BLOCK_TYPES.heading:
                vdom = {
                    tag: `h${raw.level}`,
                    id,
                    cls: [`neo-h${raw.level}`],
                    cn : inline(raw.lines[0])
                };
                break
            case BLOCK_TYPES.list:
                vdom = {
                    tag: raw.ordered ? 'ol' : 'ul',
                    id,
                    ...(raw.ordered && raw.start !== undefined ? {start: String(raw.start)} : {}),
                    cn : raw.items.map(item => ({
                        tag: 'li',
                        id : childId('li'),
                        cn : inline(item)
                    }))
                };
                break
            case BLOCK_TYPES.quote:
                vdom = {
                    tag: 'blockquote',
                    id,
                    cls: ['neo-md-quote'],
                    cn : inline(raw.lines.join(' '))
                };
                break
            case BLOCK_TYPES.table:
                vdom = {
                    tag: 'table',
                    id,
                    cls: ['neo-md-table'],
                    cn : [
                        {tag: 'thead', id: childId('thead'), cn: [{
                            tag: 'tr',
                            id : childId('tr'),
                            cn : raw.header.map(cell => ({tag: 'th', id: childId('th'), cn: inline(cell)}))
                        }]},
                        {tag: 'tbody', id: childId('tbody'), cn: raw.rows.map(row => ({
                            tag: 'tr',
                            id : childId('tr'),
                            cn : row.map(cell => ({tag: 'td', id: childId('td'), cn: inline(cell)}))
                        }))}
                    ]
                };
                break
            default:
                vdom = {
                    tag: 'p',
                    id,
                    cn : inline(raw.lines.join(' '))
                }
        }

        // Structural size units for virtualization estimates: content lines for code /
        // paragraphs / quotes, items for lists, rows + header for tables, 1 for the rest.
        let units = raw.type === BLOCK_TYPES.list  ? raw.items.length :
                    raw.type === BLOCK_TYPES.table ? raw.rows.length + 1 :
                    raw.lines                      ? Math.max(raw.lines.length, 1) :
                    1;

        return {
            hasImageSyntax: state.hasImageSyntax,
            id,
            images        : state.images,
            open          : raw.open,
            raw,
            source        : raw.source,
            type          : raw.type,
            units,
            vdom
        }
    }

    /**
     * Inline pass: code spans (atomic), links (allowlisted destinations), images (governed by
     * `resolveImage` when provided, inert text otherwise), strong, em. Everything outside a token
     * — including raw HTML, which the engine renders inert via `textContent` — lands in text nodes.
     * @param {String}   content         Inline markdown text
     * @param {Object}   context         Block-scoped inline context
     * @param {Function} context.childId Deterministic id dispenser called with the node's kind
     * @param {Object}   context.state   Mutable block state `{blockId, hasImageSyntax, images}`
     * @returns {Object[]} vdom `cn` array
     * @private
     */
    #parseInline(content, {childId, state}) {
        let me     = this,
            cn     = [],
            text   = value => value && cn.push({vtype: 'text', id: childId('t'), text: value}),
            cursor = 0;

        for (const match of content.matchAll(REGEX_INLINE)) {
            let [full, , codeSpan, label, destination, strong, em] = match;

            text(content.slice(cursor, match.index));
            cursor = match.index + full.length;

            if (codeSpan !== undefined) {
                cn.push({tag: 'code', id: childId('code'), cls: ['neo-md-inline-code'], cn: [
                    {vtype: 'text', id: childId('t'), text: codeSpan.trim()}
                ]})
            } else if (destination !== undefined) {
                if (full.startsWith('!')) {
                    state.hasImageSyntax = true;

                    let resolved = me.resolveImage?.(destination);

                    if (!resolved || typeof resolved.url !== 'string' || !resolved.url) {
                        text(full)
                    } else if (resolved.allowed) {
                        state.images++;
                        cn.push({
                            tag: 'span',
                            id : childId('img-frame'),
                            cls: ['neo-md-image-frame'],
                            cn : [{
                                tag           : 'img',
                                id            : childId('img'),
                                alt           : label,
                                cls           : ['neo-md-image'],
                                loading       : 'lazy',
                                referrerpolicy: 'no-referrer',
                                src           : resolved.url
                            }]
                        })
                    } else {
                        let host      = resolved.host ?? MarkdownParser.extractImageHost(resolved.url),
                            loadLabel = me.getLoadImageLabel?.() || 'Load image';

                        state.images++;
                        cn.push({
                            tag: 'span',
                            id : childId('img-ph'),
                            cls: ['neo-md-image-placeholder'],
                            cn : [
                                ...(label ? [{
                                    tag: 'span',
                                    id : childId('img-alt'),
                                    cls: ['neo-md-image-alt'],
                                    cn : [{vtype: 'text', id: childId('t'), text: label}]
                                }] : []),
                                {
                                    tag: 'span',
                                    id : childId('img-host'),
                                    cls: ['neo-md-image-host'],
                                    cn : [{vtype: 'text', id: childId('t'), text: host}]
                                },
                                {
                                    tag             : 'button',
                                    id              : childId('img-load'),
                                    cls             : ['neo-md-image-load'],
                                    'data-block-id' : state.blockId,
                                    'data-image-url': resolved.url,
                                    type            : 'button',
                                    cn              : [{vtype: 'text', id: childId('t'), text: loadLabel}]
                                }
                            ]
                        })
                    }
                } else if (!SAFE_DESTINATION.test(destination)) {
                    text(full)
                } else {
                    cn.push({
                        tag : 'a',
                        id  : childId('a'),
                        href: destination,
                        cn  : [{vtype: 'text', id: childId('t'), text: label || destination}]
                    })
                }
            } else if (strong !== undefined) {
                cn.push({tag: 'strong', id: childId('strong'), cn: [{vtype: 'text', id: childId('t'), text: strong}]})
            } else if (em !== undefined) {
                cn.push({tag: 'em', id: childId('em'), cn: [{vtype: 'text', id: childId('t'), text: em}]})
            }
        }

        text(content.slice(cursor));

        return cn
    }

    /**
     * Line-based block segmentation. Fences consume everything until their closing marker —
     * or the end of input, which leaves them `open` (the streaming state the next append
     * continues); a heading or break is open while its line has not ended.
     *
     * The last line has not ended: after a final newline it is the empty string of a line that
     * has not arrived, and any other last line can still grow. A paragraph, list, quote or table
     * that stops at it or runs into it is `open`, because that line can still turn into a row, a
     * continuation or a terminator.
     * @param {String} source
     * @returns {{blocks: Object[], settledEnd: Number}} raw blocks `{type, lines, level?, lang?, open, source}`,
     * and the offset where the text after the last settled block starts
     * @private
     */
    #segment(source) {
        const
            blocks     = [],
            lines      = source.split('\n'),
            reachesEnd = end => end >= lines.length - 1,
            sourceOf   = (start, end) => lines.slice(start, reachesEnd(end) ? lines.length : end).join('\n');

        let index   = 0,
            settled = 0; // the line after the last settled block

        // Every branch has moved `index` past its block when it pushes
        const push = block => {
            blocks.push(block);
            block.open || (settled = index)
        };

        while (index < lines.length) {
            const line = lines[index];

            if (REGEX_BLANK.test(line)) {
                index++;
                continue
            }

            const fence = line.match(REGEX_FENCE_OPEN);

            if (fence) {
                const
                    marker    = fence[1],
                    fenceChar = marker[0],
                    fenceLen  = marker.length,
                    // A closing fence is marker characters ONLY (at least as many as the opener,
                    // same character, no info string) — `\`\`\`js` inside a fence must NOT close it.
                    isClosing = candidate => {
                        let pos = 0;

                        while (pos < candidate.length && candidate[pos] === fenceChar) {
                            pos++
                        }

                        if (pos < fenceLen) {
                            return false
                        }

                        while (pos < candidate.length && (candidate[pos] === ' ' || candidate[pos] === '\t')) {
                            pos++
                        }

                        return pos === candidate.length
                    },
                    start     = index,
                    content   = [];

                let closed = false;

                index++;

                while (index < lines.length) {
                    if (isClosing(lines[index])) {
                        closed = true;
                        index++;
                        break
                    }

                    content.push(lines[index]);
                    index++
                }

                push({
                    type : BLOCK_TYPES.code,
                    lines: content,
                    lang : fence[2] || null,
                    // A closing marker on the unfinished last line can still grow into content
                    open  : !closed || index >= lines.length,
                    source: lines.slice(start, index).join('\n')
                });
                continue
            }

            const heading = line.match(REGEX_HEADING);

            if (heading) {
                index++;

                push({
                    type  : BLOCK_TYPES.heading,
                    lines : [heading[2].trim()],
                    level : heading[1].length,
                    open  : index >= lines.length,
                    source: line
                });
                continue
            }

            if (REGEX_BREAK.test(line)) {
                index++;

                push({type: BLOCK_TYPES.break, open: index >= lines.length, source: line});
                continue
            }

            const listMatch = line.match(REGEX_UL_ITEM) ? 'ul' : line.match(REGEX_OL_ITEM) ? 'ol' : null;

            if (listMatch) {
                const
                    ordered = listMatch === 'ol',
                    itemRe  = ordered ? REGEX_OL_ITEM : REGEX_UL_ITEM,
                    start   = index,
                    items   = [];
                let startNumber = 1;

                while (index < lines.length) {
                    const current = lines[index],
                          item    = current.match(itemRe);

                    if (item) {
                        if (ordered && items.length === 0) {
                            startNumber = Number(item[1])
                        }

                        items.push(item[ordered ? 2 : 1].trim())
                    } else if (items.length > 0 && !this.#opensBlock(current)) {
                        // Soft-wrapped continuation of the previous item.
                        items[items.length - 1] += ' ' + current.trim()
                    } else {
                        break
                    }

                    index++
                }

                push({
                    type  : BLOCK_TYPES.list,
                    items,
                    ordered,
                    ...(ordered && startNumber !== 1 ? {start: startNumber} : {}),
                    open  : reachesEnd(index),
                    source: sourceOf(start, index)
                });
                continue
            }

            if (REGEX_QUOTE.test(line)) {
                const
                    start   = index,
                    content = [];

                while (index < lines.length && REGEX_QUOTE.test(lines[index])) {
                    content.push(lines[index].match(REGEX_QUOTE)[1]);
                    index++
                }

                push({
                    type  : BLOCK_TYPES.quote,
                    lines : content,
                    open  : reachesEnd(index),
                    source: sourceOf(start, index)
                });
                continue
            }

            if (line.includes('|') && index + 1 < lines.length && MarkdownParser.isTableDelimiter(lines[index + 1])) {
                const
                    start  = index,
                    header = MarkdownParser.splitTableRow(line),
                    rows   = [];

                index += 2; // header + delimiter row

                while (index < lines.length && lines[index].includes('|') && !REGEX_BLANK.test(lines[index])) {
                    // Pad / truncate body rows to the header's column count.
                    const cells = MarkdownParser.splitTableRow(lines[index]);

                    while (cells.length < header.length) {
                        cells.push('')
                    }

                    rows.push(cells.slice(0, header.length));
                    index++
                }

                push({
                    type  : BLOCK_TYPES.table,
                    header,
                    rows,
                    open  : reachesEnd(index),
                    source: sourceOf(start, index)
                });
                continue
            }

            const
                start   = index,
                content = [];

            while (index < lines.length && !this.#opensBlock(lines[index])) {
                content.push(lines[index]);
                index++
            }

            push({
                type : BLOCK_TYPES.paragraph,
                lines: content,
                // A paragraph is only "settled" once a terminator (blank line / next block
                // opener) exists after it — the trailing paragraph stays open for appends.
                open  : reachesEnd(index),
                source: sourceOf(start, index)
            })
        }

        // A settled block ends before the last line, so a newline follows its text
        return {blocks, settledEnd: settled && lines.slice(0, settled).join('\n').length + 1}
    }

    /**
     * True when a line opens a non-paragraph block — the paragraph terminator and the
     * list-continuation boundary share this single definition. Table headers are deliberately
     * absent: a `|`-containing line is paragraph text until its delimiter row exists, which is
     * what lets a streamed table promote from the open tail paragraph when the delimiter
     * arrives in a later chunk.
     * @param {String} line
     * @returns {Boolean}
     * @private
     */
    #opensBlock(line) {
        return REGEX_BLANK.test(line)      ||
            REGEX_FENCE_OPEN.test(line)    ||
            REGEX_HEADING.test(line)       ||
            REGEX_BREAK.test(line)         ||
            REGEX_UL_ITEM.test(line)       ||
            REGEX_OL_ITEM.test(line)       ||
            REGEX_QUOTE.test(line)
    }
}

