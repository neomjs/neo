import {setup} from '../../../setup.mjs';

const appName = 'MarkdownListGrammarTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect}    from '@playwright/test';
import Neo               from '../../../../../src/Neo.mjs';
import * as core         from '../../../../../src/core/_export.mjs';
import MarkdownComponent from '../../../../../src/component/markdown/Component.mjs';
import MarkdownParser    from '../../../../../src/component/markdown/Parser.mjs';

/**
 * @summary Pins CommonMark 0.31.2 list/list-item grammar, GFM task list items, double-tilde
 * strikethrough, 10x200 random-cut streaming equivalence, settled-prefix zero-delta streaming,
 * virtualization unit estimates, and accessible disabled task checkboxes.
 */

/**
 * Serializes parser VDOM nodes into canonical CommonMark/GFM HTML for structural comparison
 * (preserving tag nesting, `<ol start="...">`, `<a href="...">`, and `<input>` checked/disabled/type).
 * @param {Object[]} nodes
 * @returns {String}
 */
const vdomToHtml = nodes => nodes.map(node => {
    if (node.vtype === 'text') {
        return node.text
    }

    if (node.tag === 'hr') {
        return '<hr />'
    }

    if (node.tag === 'input') {
        let attrs = '';

        if (node.checked) {
            attrs += ' checked=""'
        }

        if (node.disabled) {
            attrs += ' disabled=""'
        }

        attrs += ` type="${node.type}"`;
        return `<input${attrs}>`
    }

    let attrs = '';

    if (node.start !== undefined) {
        attrs += ` start="${node.start}"`
    }

    if (node.href !== undefined) {
        attrs += ` href="${node.href}"`
    }

    return `<${node.tag}${attrs}>${vdomToHtml(node.cn ?? [])}</${node.tag}>`
}).join('');

/**
 * Normalizes inter-tag and soft-wrap whitespace so spec HTML fixtures compare on exact element
 * structure and text content.
 * @param {String} html
 * @returns {String}
 */
const normalizeHtml = html => html
    .replace(/\n+/g, '\n')
    .replace(/>\n+</g, '><')
    .replace(/>\n+/g, '>')
    .replace(/\n+</g, '<')
    .replace(/\n/g, ' ')
    .trim();

/**
 * Full recursive VDOM shape projection (ignoring generated ids, preserving tag/vtype, cls,
 * attributes, and full subtree text/order) for streaming vs one-shot equivalence checks.
 * @param {Object[]} nodes
 * @returns {Object[]}
 */
const structuralShape = nodes => nodes.map(node => {
    if (node.vtype === 'text') {
        return {text: node.text, vtype: 'text'}
    }

    const shape = {tag: node.tag};

    if (node.cls?.length)              shape.cls         = node.cls;
    if (node.start !== undefined)      shape.start       = node.start;
    if (node.href !== undefined)       shape.href        = node.href;
    if (node.type !== undefined)       shape.type        = node.type;
    if (node.disabled !== undefined)   shape.disabled    = node.disabled;
    if (node.checked !== undefined)    shape.checked     = node.checked;
    if (node['aria-label'] !== undefined) shape.ariaLabel = node['aria-label'];
    if (node.cn)                       shape.cn          = structuralShape(node.cn);

    return shape
});

const findNodes = (nodes, predicate, out = []) => {
    for (const node of nodes) {
        if (predicate(node)) {
            out.push(node)
        }

        if (node.cn) {
            findNodes(node.cn, predicate, out)
        }
    }

    return out
};

const collectIds = (nodes, out = new Set()) => {
    for (const node of nodes) {
        node.id && out.add(node.id);
        node.cn && collectIds(node.cn, out)
    }

    return out
};

/**
 * Deterministic PRNG (Mulberry32) so the 10 x 200 random-cut property suite is reproducible across runs.
 * @param {Number} seed
 * @returns {Function}
 */
const createRng = seed => {
    let state = seed >>> 0;

    return () => {
        state = (state + 0x6D2B79F5) >>> 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t     = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
};

/**
 * Official CommonMark 0.31.2 §5.2 List items + §5.3 Lists examples (52 examples) and
 * GFM 0.29 Task list items + Strikethrough examples (4 examples) = 56 verbatim spec examples.
 *
 * Omitted examples from CommonMark 0.31.2 §5.2–§5.3 (22) and GFM (1), with reasons:
 * - Indented code blocks (17 — Parser intentionally supports fenced code blocks only; 4-space lines stay prose):
 *   CommonMark Examples 253, 254, 257, 264, 270, 271, 272, 273, 274, 278 (3rd item indented code), 286, 287,
 *   288, 289, 290, 309 (also HTML comment), 313.
 * - Blockquote lazy continuation across unprefixed lines (2 — top-level blockquote consumes `>`-prefixed lines):
 *   CommonMark Examples 292, 293.
 * - Setext headings (1 — explicitly out of scope per module header): CommonMark Example 300.
 * - Raw HTML comment blocks (1 + Example 309 above — raw HTML stays inert text): CommonMark Example 308.
 * - Link reference definitions (1 — retro-resolution breaks streaming settled-prefix invariant): CommonMark Example 317.
 * - Single-tilde strikethrough (1 — deliberately excluded so prose like `~5 km` stays text):
 *   GFM Example 491 (`~~Hi~~ Hello, ~there~ world!`).
 */
const SPEC_EXAMPLES = [
    // CommonMark 0.31.2 — 5.2 List items
    {id: 'CM #255', md: '- one\n\n two\n', html: '<ul>\n<li>one</li>\n</ul>\n<p>two</p>\n'},
    {id: 'CM #256', md: '- one\n\n  two\n', html: '<ul>\n<li>\n<p>one</p>\n<p>two</p>\n</li>\n</ul>\n'},
    {id: 'CM #258', md: ' -    one\n\n      two\n', html: '<ul>\n<li>\n<p>one</p>\n<p>two</p>\n</li>\n</ul>\n'},
    {id: 'CM #259', md: '   > > 1.  one\n>>\n>>     two\n', html: '<blockquote>\n<blockquote>\n<ol>\n<li>\n<p>one</p>\n<p>two</p>\n</li>\n</ol>\n</blockquote>\n</blockquote>\n'},
    {id: 'CM #260', md: '>>- one\n>>\n  >  > two\n', html: '<blockquote>\n<blockquote>\n<ul>\n<li>one</li>\n</ul>\n<p>two</p>\n</blockquote>\n</blockquote>\n'},
    {id: 'CM #261', md: '-one\n\n2.two\n', html: '<p>-one</p>\n<p>2.two</p>\n'},
    {id: 'CM #262', md: '- foo\n\n\n  bar\n', html: '<ul>\n<li>\n<p>foo</p>\n<p>bar</p>\n</li>\n</ul>\n'},
    {id: 'CM #263', md: '1.  foo\n\n    ```\n    bar\n    ```\n\n    baz\n\n    > bam\n', html: '<ol>\n<li>\n<p>foo</p>\n<pre><code>bar\n</code></pre>\n<p>baz</p>\n<blockquote>\n<p>bam</p>\n</blockquote>\n</li>\n</ol>\n'},
    {id: 'CM #265', md: '123456789. ok\n', html: '<ol start="123456789">\n<li>ok</li>\n</ol>\n'},
    {id: 'CM #266', md: '1234567890. not ok\n', html: '<p>1234567890. not ok</p>\n'},
    {id: 'CM #267', md: '0. ok\n', html: '<ol start="0">\n<li>ok</li>\n</ol>\n'},
    {id: 'CM #268', md: '003. ok\n', html: '<ol start="3">\n<li>ok</li>\n</ol>\n'},
    {id: 'CM #269', md: '-1. not ok\n', html: '<p>-1. not ok</p>\n'},
    {id: 'CM #275', md: '   foo\n\nbar\n', html: '<p>foo</p>\n<p>bar</p>\n'},
    {id: 'CM #276', md: '-    foo\n\n  bar\n', html: '<ul>\n<li>foo</li>\n</ul>\n<p>bar</p>\n'},
    {id: 'CM #277', md: '-  foo\n\n   bar\n', html: '<ul>\n<li>\n<p>foo</p>\n<p>bar</p>\n</li>\n</ul>\n'},
    {id: 'CM #279', md: '-   \n  foo\n', html: '<ul>\n<li>foo</li>\n</ul>\n'},
    {id: 'CM #280', md: '-\n\n  foo\n', html: '<ul>\n<li></li>\n</ul>\n<p>foo</p>\n'},
    {id: 'CM #281', md: '- foo\n-\n- bar\n', html: '<ul>\n<li>foo</li>\n<li></li>\n<li>bar</li>\n</ul>\n'},
    {id: 'CM #282', md: '- foo\n-   \n- bar\n', html: '<ul>\n<li>foo</li>\n<li></li>\n<li>bar</li>\n</ul>\n'},
    {id: 'CM #283', md: '1. foo\n2.\n3. bar\n', html: '<ol>\n<li>foo</li>\n<li></li>\n<li>bar</li>\n</ol>\n'},
    {id: 'CM #284', md: '*\n', html: '<ul>\n<li></li>\n</ul>\n'},
    {id: 'CM #285', md: 'foo\n*\n\nfoo\n1.\n', html: '<p>foo\n*</p>\n<p>foo\n1.</p>\n'},
    {id: 'CM #291', md: '  1.  A paragraph\n    with two lines.\n', html: '<ol>\n<li>A paragraph\nwith two lines.</li>\n</ol>\n'},
    {id: 'CM #294', md: '- foo\n  - bar\n    - baz\n      - boo\n', html: '<ul>\n<li>foo\n<ul>\n<li>bar\n<ul>\n<li>baz\n<ul>\n<li>boo</li>\n</ul>\n</li>\n</ul>\n</li>\n</ul>\n</li>\n</ul>\n'},
    {id: 'CM #295', md: '- foo\n - bar\n  - baz\n   - boo\n', html: '<ul>\n<li>foo</li>\n<li>bar</li>\n<li>baz</li>\n<li>boo</li>\n</ul>\n'},
    {id: 'CM #296', md: '10) foo\n    - bar\n', html: '<ol start="10">\n<li>foo\n<ul>\n<li>bar</li>\n</ul>\n</li>\n</ol>\n'},
    {id: 'CM #297', md: '10) foo\n   - bar\n', html: '<ol start="10">\n<li>foo</li>\n</ol>\n<ul>\n<li>bar</li>\n</ul>\n'},
    {id: 'CM #298', md: '- - foo\n', html: '<ul>\n<li>\n<ul>\n<li>foo</li>\n</ul>\n</li>\n</ul>\n'},
    {id: 'CM #299', md: '1. - 2. foo\n', html: '<ol>\n<li>\n<ul>\n<li>\n<ol start="2">\n<li>foo</li>\n</ol>\n</li>\n</ul>\n</li>\n</ol>\n'},
    // CommonMark 0.31.2 — 5.3 Lists
    {id: 'CM #301', md: '- foo\n- bar\n+ baz\n', html: '<ul>\n<li>foo</li>\n<li>bar</li>\n</ul>\n<ul>\n<li>baz</li>\n</ul>\n'},
    {id: 'CM #302', md: '1. foo\n2. bar\n3) baz\n', html: '<ol>\n<li>foo</li>\n<li>bar</li>\n</ol>\n<ol start="3">\n<li>baz</li>\n</ol>\n'},
    {id: 'CM #303', md: 'Foo\n- bar\n- baz\n', html: '<p>Foo</p>\n<ul>\n<li>bar</li>\n<li>baz</li>\n</ul>\n'},
    {id: 'CM #304', md: 'The number of windows in my house is\n14.  The number of doors is 6.\n', html: '<p>The number of windows in my house is\n14.  The number of doors is 6.</p>\n'},
    {id: 'CM #305', md: 'The number of windows in my house is\n1.  The number of doors is 6.\n', html: '<p>The number of windows in my house is</p>\n<ol>\n<li>The number of doors is 6.</li>\n</ol>\n'},
    {id: 'CM #306', md: '- foo\n\n- bar\n\n\n- baz\n', html: '<ul>\n<li>\n<p>foo</p>\n</li>\n<li>\n<p>bar</p>\n</li>\n<li>\n<p>baz</p>\n</li>\n</ul>\n'},
    {id: 'CM #307', md: '- foo\n  - bar\n    - baz\n\n\n      bim\n', html: '<ul>\n<li>foo\n<ul>\n<li>bar\n<ul>\n<li>\n<p>baz</p>\n<p>bim</p>\n</li>\n</ul>\n</li>\n</ul>\n</li>\n</ul>\n'},
    {id: 'CM #310', md: '- a\n - b\n  - c\n   - d\n  - e\n - f\n- g\n', html: '<ul>\n<li>a</li>\n<li>b</li>\n<li>c</li>\n<li>d</li>\n<li>e</li>\n<li>f</li>\n<li>g</li>\n</ul>\n'},
    {id: 'CM #311', md: '1. a\n\n  2. b\n\n   3. c\n', html: '<ol>\n<li>\n<p>a</p>\n</li>\n<li>\n<p>b</p>\n</li>\n<li>\n<p>c</p>\n</li>\n</ol>\n'},
    {id: 'CM #312', md: '- a\n - b\n  - c\n   - d\n    - e\n', html: '<ul>\n<li>a</li>\n<li>b</li>\n<li>c</li>\n<li>d\n- e</li>\n</ul>\n'},
    {id: 'CM #314', md: '- a\n- b\n\n- c\n', html: '<ul>\n<li>\n<p>a</p>\n</li>\n<li>\n<p>b</p>\n</li>\n<li>\n<p>c</p>\n</li>\n</ul>\n'},
    {id: 'CM #315', md: '* a\n*\n\n* c\n', html: '<ul>\n<li>\n<p>a</p>\n</li>\n<li></li>\n<li>\n<p>c</p>\n</li>\n</ul>\n'},
    {id: 'CM #316', md: '- a\n- b\n\n  c\n- d\n', html: '<ul>\n<li>\n<p>a</p>\n</li>\n<li>\n<p>b</p>\n<p>c</p>\n</li>\n<li>\n<p>d</p>\n</li>\n</ul>\n'},
    {id: 'CM #318', md: '- a\n- ```\n  b\n\n\n  ```\n- c\n', html: '<ul>\n<li>a</li>\n<li>\n<pre><code>b\n\n\n</code></pre>\n</li>\n<li>c</li>\n</ul>\n'},
    {id: 'CM #319', md: '- a\n  - b\n\n    c\n- d\n', html: '<ul>\n<li>a\n<ul>\n<li>\n<p>b</p>\n<p>c</p>\n</li>\n</ul>\n</li>\n<li>d</li>\n</ul>\n'},
    {id: 'CM #320', md: '* a\n  > b\n  >\n* c\n', html: '<ul>\n<li>a\n<blockquote>\n<p>b</p>\n</blockquote>\n</li>\n<li>c</li>\n</ul>\n'},
    {id: 'CM #321', md: '- a\n  > b\n  ```\n  c\n  ```\n- d\n', html: '<ul>\n<li>a\n<blockquote>\n<p>b</p>\n</blockquote>\n<pre><code>c\n</code></pre>\n</li>\n<li>d</li>\n</ul>\n'},
    {id: 'CM #322', md: '- a\n', html: '<ul>\n<li>a</li>\n</ul>\n'},
    {id: 'CM #323', md: '- a\n  - b\n', html: '<ul>\n<li>a\n<ul>\n<li>b</li>\n</ul>\n</li>\n</ul>\n'},
    {id: 'CM #324', md: '1. ```\n   foo\n   ```\n\n   bar\n', html: '<ol>\n<li>\n<pre><code>foo\n</code></pre>\n<p>bar</p>\n</li>\n</ol>\n'},
    {id: 'CM #325', md: '* foo\n  * bar\n\n  baz\n', html: '<ul>\n<li>\n<p>foo</p>\n<ul>\n<li>bar</li>\n</ul>\n<p>baz</p>\n</li>\n</ul>\n'},
    {id: 'CM #326', md: '- a\n  - b\n  - c\n\n- d\n  - e\n  - f\n', html: '<ul>\n<li>\n<p>a</p>\n<ul>\n<li>b</li>\n<li>c</li>\n</ul>\n</li>\n<li>\n<p>d</p>\n<ul>\n<li>e</li>\n<li>f</li>\n</ul>\n</li>\n</ul>\n'},
    // GFM 0.29 — Task list items & Strikethrough extensions
    {id: 'GFM #279', md: '- [ ] foo\n- [x] bar\n', html: '<ul>\n<li><input disabled="" type="checkbox"> foo</li>\n<li><input checked="" disabled="" type="checkbox"> bar</li>\n</ul>\n'},
    {id: 'GFM #280', md: '- [x] foo\n  - [ ] bar\n  - [x] baz\n- [ ] bim\n', html: '<ul>\n<li><input checked="" disabled="" type="checkbox"> foo\n<ul>\n<li><input disabled="" type="checkbox"> bar</li>\n<li><input checked="" disabled="" type="checkbox"> baz</li>\n</ul>\n</li>\n<li><input disabled="" type="checkbox"> bim</li>\n</ul>\n'},
    {id: 'GFM #492', md: 'This ~~has a\n\nnew paragraph~~.\n', html: '<p>This ~~has a</p>\n<p>new paragraph~~.</p>\n'},
    {id: 'GFM #493', md: 'This will ~~~not~~~ strike.\n', html: '<p>This will ~~~not~~~ strike.</p>\n'}
];

test.describe('MarkdownParser — AC-1: CommonMark 0.31.2 & GFM spec examples', () => {
    test('passes 56 verbatim official CommonMark 0.31.2 and GFM list/task/strikethrough examples', () => {
        expect(SPEC_EXAMPLES.length).toBeGreaterThanOrEqual(40);

        for (const example of SPEC_EXAMPLES) {
            const parser     = new MarkdownParser({idPrefix: 'spec'}),
                  blocks     = parser.update(example.md),
                  actual     = normalizeHtml(vdomToHtml(blocks)),
                  expectHtml = normalizeHtml(example.html);

            expect(actual, `${example.id}: ${JSON.stringify(example.md)}`).toBe(expectHtml)
        }
    });

    test('strikethrough matches double-tilde ~~text~~ while keeping single tilde (~5 km~) and triple tildes as text', () => {
        const parser = new MarkdownParser({idPrefix: 'strike'}),
              blocks = parser.update(
                  '~~Hi~~ Hello, about ~5 km~ and ~10 km~ away, ~~**bold**~~, `~~code~~`, ~~ spaced ~~, ~~~nope~~~.\n\n' +
                  'Range ~~a ~ b~~ works too.\n'
              );

        expect(vdomToHtml(blocks)).toBe(
            '<p><del>Hi</del> Hello, about ~5 km~ and ~10 km~ away, <del><strong>bold</strong></del>, ' +
            '<code>~~code~~</code>, ~~ spaced ~~, ~~~nope~~~.</p>' +
            '<p>Range <del>a ~ b</del> works too.</p>'
        )
    });
});

test.describe('MarkdownParser — AC-2: 10 long texts x 200 random streaming cuts', () => {
    const LONG_DOCUMENTS = [
        // 1. Deeply nested mixed bullet and numbered lists with tasks and strikethrough
        '# Release Plan\n\nIntro with ~~old scope~~ and ~5 km~ distance.\n\n' +
        '- [x] Audit workers\n  1. Check App Worker\n     - Verify VDOM ids\n     - [ ] Verify ~~legacy~~ deltas\n  2. Check Canvas Worker\n' +
        '- [ ] Ship streaming markdown\n  - [X] Nested lists\n  - [ ] Task checkboxes\n\nClosing note.\n',

        // 2. Loose list with multi-paragraph items, fenced code blocks, and quotes inside items
        '1.  First step\n\n    Second paragraph inside item one.\n\n    ```js\n    const x = 1;\n\n    const y = 2;\n    ```\n\n    > Keep settled blocks untouched.\n\n' +
        '2.  Second step\n\n    - Nested tight A\n    - Nested tight B\n\n    Trailing paragraph in item two.\n\nAfter list.\n',

        // 3. Tight list with fenced code containing blank lines and blockquotes (CommonMark Examples 318/320/321 pattern)
        'Preface.\n\n- alpha\n- ```js\n  line 1\n\n\n  line 2\n  ```\n- gamma\n  > quote one\n  >\n  ```ts\n  type T = number;\n  ```\n- delta\n\nTail.\n',

        // 4. Marker switches, delimiter switches, empty items, and non-1 ordered list not interrupting paragraph
        'The count of nodes is\n14. Not a list item.\n\n- one\n-\n- three\n+ new bullet list\n+ second item\n1. ordered dot\n2. still dot\n3) paren list\n4) still paren\n\nDone.\n',

        // 5. Same-line nested markers and deep indentation boundaries
        '- - alpha\n  - beta\n1. - 2. gamma\n     - delta\n10) ten\n    - inside ten\n   - outside ten\n\nFinal.\n',

        // 6. Tight outer list containing loose inner list, then loose outer list containing tight inner lists
        '- a\n  - b\n\n    c\n- d\n\n* top one\n  * child one\n  * child two\n\n* top two\n  * child three\n  * child four\n\nEnd.\n',

        // 7. Mixed tables, headings, thematic breaks, blockquotes containing lists, and tasks
        '## Summary\n\n| Check | Status |\n|---|---|\n| Lists | ~~todo~~ done |\n| Tasks | ok |\n\n' +
        '> > 1. Quoted item\n>>\n>>     Quoted second para\n\n- - -\n\n- [x] Verify [docs](https://neomjs.com)\n- [ ] Check ~~stale~~ entry\n',

        // 8. Lazy continuation lines and 0..3 space sibling shifts (CommonMark Examples 295/310/312 pattern)
        '- a\n - b\n  - c\n   - d\n    - lazy line\n  - e\n - f\n- g\n\n  1.  Multi-line item\n    continued lazily here.\n\nAfter.\n',

        // 9. Strikethrough edge cases across inline code, links, bold, em, and paragraph breaks
        'Paragraph with ~~strike **bold** and *em*~~ plus `~~literal~~` and [link](https://neomjs.com/a_(b)).\n\n' +
        'Unclosed ~~starts here\n\nand ends here~~ across paragraphs.\n\n' +
        '- [x] Item ~~one~~ with ~3 ms~ latency\n- [ ] Item ~~~three~~~ tildes\n',

        // 10. Large transcript combining all block types and multiple lists separated by headings
        '# Architecture Notes\n\nFirst settled paragraph.\n\n### Phase 1\n\n' +
        '- [x] Parse markers\n  - Unordered `-`, `*`, `+`\n  - Ordered `1.` and `1)`\n- [x] Handle blanks\n\n' +
        '### Phase 2\n\n1. Build VDOM\n\n   ```json\n   {"ok": true}\n   ```\n\n2. Verify stability\n   - Zero settled deltas\n   - Deterministic ids\n\n---\n\nAll done.\n'
    ];

    test('ten long texts each cut at 200 random schedules match one-shot structure, text, and kind/parent-stable ids', () => {
        expect(LONG_DOCUMENTS).toHaveLength(10);

        const rng = createRng(25211);

        LONG_DOCUMENTS.forEach((doc, docIndex) => {
            const expected = structuralShape(new MarkdownParser({idPrefix: 'whole'}).update(doc));

            for (let trial = 0; trial < 200; trial++) {
                // Draw 4..18 random cut points across the document so every run cuts lines, markers,
                // blank lines, checkboxes, tildes, and fences in different combinations.
                const cutCount = 4 + Math.floor(rng() * 15),
                      cutSet   = new Set([doc.length]);

                for (let k = 0; k < cutCount; k++) {
                    cutSet.add(1 + Math.floor(rng() * doc.length))
                }

                const cuts    = [...cutSet].sort((a, b) => a - b),
                      parser  = new MarkdownParser({idPrefix: 'stream'}),
                      kinds   = new Map(),
                      parents = new Map(),
                      track   = (nodes, parentId = 'root') => {
                          for (const node of nodes) {
                              const kind       = node.vtype === 'text' ? '#text' : node.tag,
                                    prevKind   = kinds.get(node.id),
                                    prevParent = parents.get(node.id);

                              if (prevKind !== undefined && prevKind !== kind) {
                                  expect(prevKind, `doc ${docIndex} trial ${trial} id ${node.id}`).toBe(kind)
                              }

                              if (prevParent !== undefined && prevParent !== parentId) {
                                  expect(prevParent, `doc ${docIndex} trial ${trial} id ${node.id} parent`).toBe(parentId)
                              }

                              if (parentId !== 'root' && !node.id.startsWith(`${parentId}-`)) {
                                  expect(node.id, `${node.id} scoped under ${parentId}`).toMatch(new RegExp(`^${parentId}-`))
                              }

                              kinds.set(node.id, kind);
                              parents.set(node.id, parentId);
                              node.cn && track(node.cn, node.id)
                          }
                      };

                let blocks = [];

                for (const end of cuts) {
                    blocks = parser.update(doc.slice(0, end));
                    track(blocks)
                }

                expect(structuralShape(blocks), `doc ${docIndex} trial ${trial}`).toEqual(expected)
            }
        })
    });

    test('char-by-char streaming of task items, tight→loose transitions, strikethrough, and nested lists never reuses an id across parents', () => {
        const docs = [
            '- [ ] **Harbour** is open\n- [x] Second item\n',
            '- one **two** x\n\n- two\n',
            '- one\n\n- two\n',
            '- first\n\n  second\n',
            '- [ ] first **bold** tail\n\n- [x] second\n',
            '~~**hi** x~~\n',
            'foo ~~**hi** x~~ bar\n',
            '- a\n- b\n  - x\n  - y\n\n- c\n',
            '> - a **b** c\n>\n> - d\n',
            '| A | B |\n|---|---|\n| ~~**x** y~~ | z |\n'
        ];

        for (const doc of docs) {
            const parser  = new MarkdownParser({idPrefix: 'char'}),
                  kinds   = new Map(),
                  parents = new Map(),
                  track   = (nodes, parentId = 'root') => {
                      for (const node of nodes) {
                          const kind       = node.vtype === 'text' ? '#text' : node.tag,
                                prevKind   = kinds.get(node.id),
                                prevParent = parents.get(node.id);

                          if (prevKind !== undefined && prevKind !== kind) {
                              expect(prevKind, `${node.id} kind in ${JSON.stringify(doc)}`).toBe(kind)
                          }

                          if (prevParent !== undefined && prevParent !== parentId) {
                              expect(prevParent, `${node.id} parent in ${JSON.stringify(doc)}`).toBe(parentId)
                          }

                          if (parentId !== 'root' && !node.id.startsWith(`${parentId}-`)) {
                              expect(node.id, `${node.id} prefixed by ${parentId}`).toMatch(new RegExp(`^${parentId}-`))
                          }

                          kinds.set(node.id, kind);
                          parents.set(node.id, parentId);
                          node.cn && track(node.cn, node.id)
                      }
                  };

            for (let end = 1; end <= doc.length; end++) {
                track(parser.update(doc.slice(0, end)))
            }
        }
    });

    test('task checkbox and separator space mint ids before inline parsing and stay stable as inline tokens stream', () => {
        const parser = new MarkdownParser({idPrefix: 'task-stable'}),
              steps  = [
                  '- [ ] *',
                  '- [ ] **Har',
                  '- [ ] **Harbour*',
                  '- [ ] **Harbour**',
                  '- [ ] **Harbour** is open'
              ];

        let expectedInputId = null,
            expectedSpaceId = null;

        for (const source of steps) {
            const [list]         = parser.update(source),
                  [li]           = list.cn,
                  [input, space] = li.cn;

            expect(input.tag).toBe('input');
            expect(space.vtype).toBe('text');
            expect(space.text).toBe(' ');

            expectedInputId ??= input.id;
            expectedSpaceId ??= space.id;

            expect(input.id).toBe(expectedInputId);
            expect(space.id).toBe(expectedSpaceId);
            expect(input.id.startsWith(`${li.id}-`)).toBe(true);
            expect(space.id.startsWith(`${li.id}-`)).toBe(true)
        }
    });
});

test.describe('MarkdownParser — AC-3, AC-4 & units: settled stability, accessibility, height units', () => {
    let component, runId = 0;

    test.afterEach(() => {
        component && !component.isDestroyed && component.destroy();
        component = null
    });

    test('AC-3: growing a nested list across sub-items, tasks, fences, and blank-line looseness emits zero deltas for settled prefix blocks', async () => {
        runId++;

        const prefix = '# Report\n\nSettled intro paragraph.\n\n```js\nconst settled = true;\n```\n\n';

        component = Neo.create(MarkdownComponent, {
            appName,
            id        : `md-list-stream-${runId}`,
            value     : `${prefix}- [x] Step one\n  - child a`,
            virtualize: false
        });

        await component.initVnode();
        component.mounted = true;

        const settledPrefixNodes = component.vdom.cn.slice(0, 3),
              settledPrefixIds   = collectIds(settledPrefixNodes),
              listId             = component.vdom.cn[3].id;

        expect(settledPrefixNodes.map(n => n.tag)).toEqual(['h1', 'p', 'div']);
        expect(settledPrefixNodes[2].cls).toEqual(['neo-md-code-block']);
        expect(settledPrefixNodes[2].cn[1].tag).toBe('pre');
        expect(component.vdom.cn[3].tag).toBe('ul');

        const steps = [
            `${prefix}- [x] Step one\n  - child a\n  - child b\n    - grandchild`,
            `${prefix}- [x] Step one\n  - child a\n  - child b\n    - grandchild\n\n  \`\`\`js\n  const inside = 1;\n  \`\`\``,
            `${prefix}- [x] Step one\n  - child a\n  - child b\n    - grandchild\n\n  \`\`\`js\n  const inside = 1;\n  \`\`\`\n\n- [ ] Step two with ~~old~~ text\n  > note inside item`
        ];

        for (const nextValue of steps) {
            component.setSilent({value: nextValue});

            const {deltas} = await component.promiseUpdate();

            // Settled prefix blocks keep exact object identity and ids
            expect(component.vdom.cn[0]).toBe(settledPrefixNodes[0]);
            expect(component.vdom.cn[1]).toBe(settledPrefixNodes[1]);
            expect(component.vdom.cn[2]).toBe(settledPrefixNodes[2]);
            // Open list keeps its original block id across growth + loose transition
            expect(component.vdom.cn[3].id).toBe(listId);

            // No delta may touch any settled prefix id
            for (const delta of deltas) {
                const touchedIds = [delta.id, delta.parentId, delta.vnode?.id].filter(Boolean);

                for (const touched of touchedIds) {
                    expect(settledPrefixIds.has(touched), `settled id ${touched} must not receive a delta`).toBe(false)
                }
            }
        }
    });

    test('AC-4: task checkboxes are disabled, reflect checked state, and expose accessible labels', () => {
        const parser = new MarkdownParser({idPrefix: 'tasks'}),
              blocks = parser.update(
                  '- [ ] Unchecked item\n' +
                  '- [x] Checked **bold** and ~~old~~ [link](https://neomjs.com)\n' +
                  '- [X] Uppercase checked\n' +
                  '  - [ ] Nested unchecked\n' +
                  '- [not a task] stays text\n'
              );

        const inputs = findNodes(blocks, node => node.tag === 'input');

        expect(inputs).toHaveLength(4);
        inputs.forEach(input => {
            expect(input.type).toBe('checkbox');
            expect(input.disabled).toBe(true)
        });

        expect(inputs[0].checked).toBeUndefined();
        expect(inputs[0]['aria-label']).toBe('Unchecked item');

        expect(inputs[1].checked).toBe(true);
        expect(inputs[1]['aria-label']).toBe('Checked bold and old link');

        expect(inputs[2].checked).toBe(true);
        expect(inputs[2]['aria-label']).toBe('Uppercase checked');

        expect(inputs[3].checked).toBeUndefined();
        expect(inputs[3]['aria-label']).toBe('Nested unchecked')
    });

    test('CommonMark §4.5: fenced code block strips opening-fence indentation inside a list item and at top level', () => {
        const parser = new MarkdownParser({idPrefix: 'fence-indent'});

        // Four-space indented fence under a 2-space bullet (2 cols from list + 2 cols from opening fence)
        const listBlocks = parser.update('- Install it:\n    ```python\n    import os\n      def run():\n        return os.name\n    ```');
        const listCode   = findNodes(listBlocks, node => node.tag === 'code');

        expect(listCode).toHaveLength(1);
        expect(listCode[0].cls).toEqual(['language-python']);
        expect(listCode[0].cn[0].text).toBe('import os\n  def run():\n    return os.name');

        // CommonMark Examples 131-132: top-level indented fences strip up to the opening fence indent
        const topBlocks = parser.update('   ```\n   aaa\n    aaa\n  aaa\n   ```');
        const topCode   = findNodes(topBlocks, node => node.tag === 'code');

        expect(topCode).toHaveLength(1);
        expect(topCode[0].cn[0].text).toBe('aaa\n aaa\naaa')
    });

    test('blockMeta units count nested items and lines of blocks inside list items', () => {
        const parser = new MarkdownParser({idPrefix: 'units'});

        parser.update(
            '- one\n- two\n- three\n\n' +
            '1. parent\n   - nested a\n   - nested b\n   ```js\n   line1\n   line2\n   line3\n   ```\n   > quote1\n   > quote2\n'
        );

        const meta = parser.blockMeta;

        expect(meta).toHaveLength(2);
        // Flat 3-item list = 3 units
        expect(meta[0].units).toBe(3);
        // parent paragraph (1) + 2 nested items (2) + 3-line fence (3) + 2-line quote (2) = 8 units
        expect(meta[1].units).toBe(8)
    });
});
