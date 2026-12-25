/**
 * @module Docs.view.referenceMarkdown
 * @summary Zero-dependency structured Markdown and JSDoc prose renderer for the API reference reader.
 */

const INLINE_TOKEN_RE = /\{@link\s+([^|\s}]+)(?:\s*\|\s*([^}]+)|\s+([^}]+))?\}|```([^`\n]+)```|`([^`\n]+)`|\*\*(?=\S)([^\n]*?\S)\*\*|(?<![*\w])\*(?!\*|\s)([^\n*]*?\S)\*(?![*\w])/g;

/**
 * @summary Strips the common leading indentation shared by all non-empty code lines.
 * @param {String[]} lines Raw lines inside a fenced code block.
 * @returns {String}
 */
function dedentLines(lines) {
    let minIndent = Infinity;

    for (let line of lines) {
        if (!line.trim()) continue;
        let match = line.match(/^[ \t]*/);
        minIndent = Math.min(minIndent, match ? match[0].length : 0)
    }

    if (!Number.isFinite(minIndent) || minIndent === 0) {
        return lines.join('\n')
    }

    return lines.map(line => line.slice(minIndent)).join('\n')
}

/**
 * @summary Resolves a JSDoc `{@link ...}` reference against the reader's class catalog. A member of the
 * open class is looked up. The catalog lists no members, so one of another class gets the kind `member`, or
 * `static` when the text names it with a dot.
 * @param {Object}      reader Active API reference reader instance.
 * @param {String}      target Raw target identifier (e.g. `Neo.data.Store`, `Neo.core.Base#set`, `#foo`).
 * @param {String|null} label  Optional explicit link label.
 * @returns {Object}
 */
function resolveLinkNode(reader, target, label) {
    let classes = reader?.catalogClasses,
        // A dot names a static member (`Neo.collection.Sorter.getValue`), but right after `Neo` it names a class
        staticPath            = classes?.has(target) ? null : target.match(/^(\w+\.[\w.]+|)\.(\w+)$/),
        [rawOwner, rawMember] = staticPath?.slice(1) || target.split('#'),
        owner                 = rawOwner && rawOwner !== 'config' && rawOwner !== 'member' ? rawOwner : reader?.currentClass?.id,
        // A text may name a config the way its class declares it: `Neo.component.Canvas#drawn_`
        memberName            = rawMember ? rawMember.replace(/^(?:member|property|config|method|event)-|_$/g, '') : null,
        entry                 = classes?.get(owner),
        // A member of the open class goes by its name: `#drawn_` would read like source
        text                  = label || (rawOwner || !memberName ? target.replace(/_$/, '') : memberName);

    if (entry && memberName) {
        let isOpen = owner === reader.currentClass?.id,
            member = isOpen && reader.allClassMembers?.(reader.currentClass).find(
                item => item.name === memberName && (!staticPath || item.static));

        if (member || !isOpen) {
            return {
                tag : 'a',
                href: reader.memberHref(entry.id, member || {kind: 'member', name: memberName, static: Boolean(staticPath)}),
                text
            }
        }
    }

    if (entry && !rawMember) {
        return {tag: 'a', href: reader.classHref(entry.id), text}
    }

    return {tag: 'code', text}
}

/**
 * @summary Renders inline JSDoc `{@link}`, inline code, bold (`**text**`), and italic (`*text*`) spans.
 * @param {Object} reader    Active API reference reader instance.
 * @param {String} text      Single-line or inline prose text.
 * @param {Number} [depth=0] Recursion depth guard for nested inline formatting.
 * @returns {Object[]}
 */
export function renderInlineProse(reader, text, depth=0) {
    let source = String(text ?? '');

    if (!source) return [];
    if (depth > 3) return [{tag: 'span', text: source}];

    let start = 0,
        nodes = [];

    for (let match of source.matchAll(INLINE_TOKEN_RE)) {
        let [full, linkTarget, pipeLabel, spaceLabel, tripleCode, inlineCode, boldText, italicText] = match;

        if (match.index > start) {
            nodes.push({tag: 'span', text: source.slice(start, match.index)})
        }

        if (linkTarget !== undefined) {
            nodes.push(resolveLinkNode(reader, linkTarget, pipeLabel || spaceLabel || null))
        } else if (tripleCode !== undefined) {
            nodes.push({tag: 'code', text: tripleCode})
        } else if (inlineCode !== undefined) {
            nodes.push({tag: 'code', text: inlineCode})
        } else if (boldText !== undefined) {
            nodes.push({tag: 'strong', cn: renderInlineProse(reader, boldText, depth + 1)})
        } else if (italicText !== undefined) {
            nodes.push({tag: 'em', cn: renderInlineProse(reader, italicText, depth + 1)})
        }

        start = match.index + full.length
    }

    if (start < source.length) {
        nodes.push({tag: 'span', text: source.slice(start)})
    }

    return nodes
}

/**
 * @summary Materializes a parsed list frame into a semantic `<ul>` or `<ol>` VDOM node.
 * @param {Object} reader Active API reference reader instance.
 * @param {Object} frame  List stack frame (`{items, tag}`).
 * @returns {Object}
 */
function buildListNode(reader, frame) {
    return {
        tag: frame.tag,
        cls: ['md-list'],
        cn : frame.items.map(item => ({
            tag: 'li',
            cn : [
                ...renderInlineProse(reader, item.textLines.join(' ')),
                ...item.nested
            ]
        }))
    }
}

/**
 * @summary Renders source code below a line with its language and a button which copies it.
 * @param {Object}   reader             Active API reference reader instance.
 * @param {Object}   data
 * @param {String}   data.code
 * @param {String}   [data.lang]
 * @param {Number[]} [data.markedLines] The first line to highlight, and the one after the last.
 * @returns {Object}
 */
export function renderCodeBlock(reader, {code, lang, markedLines}) {
    let index    = reader.registerCodeBlock(code),
        isCopied = reader.copiedCodeIndex === index,
        lines    = code.split('\n'),
        text     = (...range) => lines.slice(...range).map(line => line + '\n').join('');

    return {
        cls: ['md-code-block'],
        cn : [{
            cls: ['md-code-head'],
            cn : [{
                tag : 'span',
                cls : ['md-code-lang'],
                text: lang || 'code'
            }, {
                tag         : 'button',
                'aria-label': isCopied ? 'Copied code block' : 'Copy code block',
                cls         : isCopied ? ['md-code-copy', 'is-copied'] : ['md-code-copy'],
                data        : {codeIndex: String(index)},
                text        : isCopied ? 'Copied' : 'Copy',
                type        : 'button'
            }]
        }, {
            tag: 'pre',
            cn : [{
                tag: 'code',
                ...(lang ? {cls: [`language-${lang}`]} : {}),
                ...(markedLines ? {cn: [
                    {tag: 'span', text: text(0, markedLines[0])},
                    {tag: 'mark', text: text(...markedLines)},
                    {tag: 'span', text: text(markedLines[1])}
                ]} : {text: code})
            }]
        }]
    }
}

/**
 * @summary Renders structured zero-dependency Markdown blocks (headings, paragraphs, nested bullet
 * and ordered lists, dedented fenced code blocks with copy buttons, and inline formatting/`{@link}`).
 * @param {Object} reader Active API reference reader instance.
 * @param {String} text   Authored JSDoc/Markdown prose.
 * @returns {Object[]}
 */
export function renderMarkdown(reader, text) {
    let source = String(text ?? '').replace(/\r\n?/g, '\n');

    if (!source.trim()) return [];

    let lines          = source.split('\n'),
        blocks         = [],
        paragraph      = [],
        listStack      = [],
        flushParagraph = () => {
            if (!paragraph.length) return;
            blocks.push({
                tag: 'p',
                cls: ['md-paragraph'],
                cn : renderInlineProse(reader, paragraph.join(' '))
            });
            paragraph = []
        },
        popListFrame = () => {
            let finished = listStack.pop(),
                node     = buildListNode(reader, finished);

            if (listStack.length) {
                let parentItems = listStack[listStack.length - 1].items;
                if (parentItems.length) {
                    parentItems[parentItems.length - 1].nested.push(node);
                    return
                }
            }

            blocks.push(node)
        },
        flushLists = () => {
            while (listStack.length) {
                popListFrame()
            }
        };

    for (let i = 0; i < lines.length; i++) {
        let line       = lines[i],
            trimmed    = line.trim(),
            fenceMatch = line.match(/^\s*```([a-zA-Z0-9_+-]*)\s*$/);

        if (fenceMatch) {
            flushParagraph();
            flushLists();

            let lang     = fenceMatch[1] || '',
                rawLines = [];

            for (i = i + 1; i < lines.length; i++) {
                if (/^\s*```\s*$/.test(lines[i])) break;
                rawLines.push(lines[i])
            }

            blocks.push(renderCodeBlock(reader, {code: dedentLines(rawLines), lang}));
            continue
        }

        if (!trimmed) {
            flushParagraph();
            flushLists();
            continue
        }

        let headingMatch = line.match(/^\s*(#{1,4})\s+(.+?)\s*#*$/);

        if (headingMatch) {
            flushParagraph();
            flushLists();

            let level = headingMatch[1].length,
                tag   = level <= 2 ? 'h2' : level === 3 ? 'h3' : 'h4';

            blocks.push({
                tag,
                cls: ['md-heading', `md-heading-${level}`],
                cn : renderInlineProse(reader, headingMatch[2])
            });
            continue
        }

        let bulletMatch = line.match(/^(\s*)[-*]\s+(.+)$/),
            orderMatch  = !bulletMatch && line.match(/^(\s*)\d+\.\s+(.+)$/),
            listMatch   = bulletMatch || orderMatch;

        if (listMatch) {
            flushParagraph();

            let indent  = listMatch[1].length,
                tag     = bulletMatch ? 'ul' : 'ol',
                content = listMatch[2].trim();

            while (listStack.length > 1 && indent < listStack[listStack.length - 1].indent) {
                popListFrame()
            }

            let top = listStack[listStack.length - 1];

            if (!top || indent > top.indent) {
                listStack.push({indent, items: [], tag})
            } else if (top.tag !== tag) {
                popListFrame();
                listStack.push({indent, items: [], tag})
            }

            listStack[listStack.length - 1].items.push({nested: [], textLines: [content]});
            continue
        }

        if (listStack.length && /^\s+\S/.test(line)) {
            let items = listStack[listStack.length - 1].items;

            if (items.length) {
                items[items.length - 1].textLines.push(trimmed);
                continue
            }
        }

        flushLists();
        paragraph.push(trimmed)
    }

    flushParagraph();
    flushLists();

    return blocks
}

/**
 * @summary Detects whether prose contains multi-block Markdown constructs rather than a single inline line.
 * @param {String} text Authored JSDoc/Markdown prose.
 * @returns {Boolean}
 */
export function hasBlockMarkdown(text) {
    let source = String(text ?? '');

    return /\r?\n\s*\r?\n/.test(source) || /^\s*(?:```|#{1,4}\s+|[-*]\s+|\d+\.\s+)/m.test(source)
}

/**
 * @summary Renders a deprecation banner when `@deprecated` carries a reason string.
 * @param {Object}         reader     Active API reference reader instance.
 * @param {Boolean|String} deprecated Deprecation flag or reason prose.
 * @returns {Object[]}
 */
export function renderDeprecationNotice(reader, deprecated) {
    if (typeof deprecated !== 'string' || !deprecated.trim()) return [];

    return [{
        tag : 'aside',
        role: 'note',
        cls : ['deprecation-notice', 'md-prose'],
        cn  : [{
            tag: 'p',
            cls: ['md-paragraph'],
            cn : [{tag: 'strong', text: 'Deprecated: '}, ...renderInlineProse(reader, deprecated)]
        }]
    }]
}

/**
 * @summary Renders JSDoc `@example` code snippets with copy buttons and optional captions.
 * @param {Object}   reader            Active API reference reader instance.
 * @param {Object[]} [examples]        Parsed `codeExamples` entries.
 * @param {String}   [headingTag='h2'] Heading tag (`h3` inside class intro, `h2` on member pages).
 * @returns {Object[]}
 */
export function renderCodeExamples(reader, examples, headingTag='h2') {
    if (!examples?.length) return [];

    return [{
        tag: 'section',
        cls: ['jsdoc-examples'],
        cn : [
            {tag: headingTag, cls: ['jsdoc-examples-heading'], text: examples.length === 1 ? 'Example' : 'Examples'},
            ...examples.flatMap(({caption, code, lang}) => [
                ...(caption ? [{tag: 'p', cls: ['jsdoc-example-caption'], cn: renderInlineProse(reader, caption)}] : []),
                renderCodeBlock(reader, {code, lang: lang || 'javascript'})
            ])
        ]
    }]
}

/**
 * @summary Formats one `@see` reference as a safe external link, catalog link, or inline/block prose.
 * @param {Object} reader Active API reference reader instance.
 * @param {String} entry  Raw `@see` text.
 * @returns {Object[]}
 */
function renderSeeItem(reader, entry) {
    let text = String(entry ?? '').trim();

    if (/^https?:\/\/\S+$/i.test(text)) {
        return [{tag: 'a', href: text, rel: 'noopener', target: '_blank', text}]
    }

    let urlWithLabel = /^(https?:\/\/\S+)\s+([^\n]+)$/i.exec(text);

    if (urlWithLabel) {
        return [{tag: 'a', href: urlWithLabel[1], rel: 'noopener', target: '_blank', text: urlWithLabel[2].trim()}]
    }

    if (/^(?:Neo|Docs|Portal)(?:\.[A-Za-z_]\w*)+(?:[#.]\w+)?$|^#[A-Za-z_]\w*$/.test(text)) {
        return renderInlineProse(reader, `{@link ${text}}`)
    }

    let hashLead = /^(#[A-Za-z_]\w*)(\s+[\s\S]+)$/.exec(text);

    if (hashLead) {
        return [...renderInlineProse(reader, `{@link ${hashLead[1]}}`), ...renderInlineProse(reader, hashLead[2])]
    }

    return hasBlockMarkdown(text) ? renderMarkdown(reader, text) : renderInlineProse(reader, text)
}

/**
 * @summary Renders a `See also` list for class or member `@see` references.
 * @param {Object}   reader            Active API reference reader instance.
 * @param {String[]} [seeList]         Parsed `@see` entries.
 * @param {String}   [headingTag='h2'] Heading tag (`h3` inside class intro, `h2` on member pages).
 * @returns {Object[]}
 */
export function renderSeeAlso(reader, seeList, headingTag='h2') {
    if (!seeList?.length) return [];

    return [{
        tag: 'section',
        cls: ['see-also'],
        cn : [
            {tag: headingTag, cls: ['see-also-heading'], text: 'See also'},
            {tag: 'ul', cls: ['see-also-list'], cn: seeList.map(entry => ({tag: 'li', cn: renderSeeItem(reader, entry)}))}
        ]
    }]
}
