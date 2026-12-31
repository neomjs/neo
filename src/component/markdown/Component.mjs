import BaseComponent  from '../Base.mjs';
import Catalog        from '../../localization/Catalog.mjs';
import HighlightJs    from '../../util/HighlightJs.mjs';
import MarkdownParser from './Parser.mjs';

/**
 * @summary Streaming-first markdown component rendering through pure VDOM block subtrees with syntax-highlighted code blocks, one-click copy, and origin-gated image loading.
 *
 * The transcript-grade counterpart to `Neo.component.Markdown` (which is docs-grade: marked-based
 * HTML-string rendering with the portal's embedded-block pipeline). This component never touches
 * an HTML string: its `MarkdownParser` emits per-block vdom subtrees with stable memoized ids, so
 * a streaming `value` append diffs as one insert-only tail batch while the settled prefix no-ops,
 * and growth of the open tail block lands as in-place `updateVtext` mutation. That makes it the
 * right primitive for LLM/agent response surfaces — including hostile input, which the parser
 * renders inert by construction (escaped-text raw HTML, protocol-allowlisted links, origin-gated
 * images).
 *
 * **Code highlighting and one-click copy:** fenced code blocks render with a header showing the
 * fence language (when given) and a localized Copy button backed by
 * `Neo.main.DomAccess.writeClipboardText`. Syntax coloring lazily loads `Neo.util.HighlightJs`
 * and walks highlight.js' internal `_emitter.root` token tree directly into VDOM `<span>` and
 * `{vtype: 'text'}` nodes (never reading `result.value`), styling tokens via the
 * `Neo.util.HighlightJs` theme sheets. While a fence is still open and streaming, highlighting
 * skips the trailing unfinished line, throttles updates to at most once per
 * {@link #highlightThrottleMs}, reuses already-colored ground-state prefixes (falling back to
 * the last ground checkpoint while inside an unclosed multi-line construct), and reconciles
 * cross-line lookbacks on close.
 *
 * **Image origin policy & redirect caveat:** images load automatically only from origins listed in
 * {@link #imageOrigins} (default `['self']`, resolved against the hosting window's page origin
 * `url.href`, while relative image addresses resolve against `document.baseURI` / `url.base`).
 * Allowed images are emitted with their resolved `src`, `referrerpolicy="no-referrer"`,
 * `loading="lazy"`, and a reserved box height so loading never shifts surrounding transcript lines.
 * Non-`http:`/`https:` schemes (including `data:`) and credential-bearing URLs (`user@host`) are
 * refused as plain text. Any other `http:`/`https:` image renders a placeholder showing its alt
 * text, full ASCII host (`url.host`, writing IDN look-alikes as `xn--…`), and a localized
 * "Load image" button that fires the cancellable {@link #event:loadImage} event and, unless
 * aborted, unlocks only that exact URL (never its host). HTTP redirects cannot be checked in
 * advance before the browser issues the request, so applications must list only origins in
 * {@link #imageOrigins} that do not redirect to untrusted destinations.
 *
 * **Marathon transcripts — settled-block windowing:** with `virtualize: true` (the default) only
 * the blocks intersecting the viewport plus `bufferPages` of slack mount into the DOM; evicted
 * ranges collapse into two spacer divs sized from ESTIMATED block heights (`unitHeights` × the
 * parser's structural `units` plus reserved image boxes). Deliberately not pixel-perfect: the
 * over-mounted buffer absorbs estimate drift, which is the right trade for hundreds-of-pages
 * sessions. Eviction and scroll-back re-entry ride the engine's legitimate remove→re-insert
 * lifecycle with reference-memoized subtrees, and the streaming tail window follows appends
 * whenever the user has not scrolled away from the bottom.
 *
 * The component stays deliberately thin: streaming intelligence (append detection, settled-block
 * memoization, id stability) lives in the realm-pure parser; this class binds reactive configs
 * (`value`, `highlight`, `imageOrigins`) to the parser and owns windowing geometry, syntax
 * highlighting, clipboard copy, and image-loading policy.
 * @class Neo.component.markdown.Component
 * @extends Neo.component.Base
 */
class MarkdownComponent extends BaseComponent {
    /**
     * @member {Object} i18n English defaults and translator context for streaming Markdown controls.
     */
    static i18n = {
        'neo.component.markdown.code.copied': {
            context: 'Temporary feedback label shown on a code block copy button immediately after its code was copied',
            default: 'Copied'
        },
        'neo.component.markdown.code.copy': {
            context: 'Label and accessible name of the button that copies a fenced code block to the clipboard',
            default: 'Copy'
        },
        'neo.component.markdown.loadImage': {
            context: 'Action button label on a blocked cross-origin Markdown image placeholder that loads that single image URL on click',
            default: 'Load image'
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.component.markdown.Component'
         * @protected
         */
        className: 'Neo.component.markdown.Component',
        /**
         * @member {String} ntype='markdown-vdom'
         * @protected
         */
        ntype: 'markdown-vdom',
        /**
         * Loads the highlight.js token-color sheets alongside this component's own CSS.
         * @member {String[]} additionalThemeFiles=['Neo.util.HighlightJs']
         */
        additionalThemeFiles: ['Neo.util.HighlightJs'],
        /**
         * @member {String[]} baseCls=['neo-markdown-vdom']
         * @protected
         */
        baseCls: ['neo-markdown-vdom'],
        /**
         * Pages of estimated viewport height mounted ABOVE and BELOW the visible range.
         * Generous on purpose: one extra page each way costs little and hides estimate drift.
         * @member {Number} bufferPages_=1
         * @reactive
         */
        bufferPages_: 1,
        /**
         * Duration in milliseconds that the code-block copy button shows the "Copied" confirmation
         * label before reverting to "Copy".
         * @member {Number} copyFeedbackDuration=2000
         */
        copyFeedbackDuration: 2000,
        /**
         * True highlights fenced code blocks whose language is registered in `Neo.util.HighlightJs`.
         * False renders code blocks as plain text while preserving headers and one-click copy.
         * @member {Boolean} highlight_=true
         * @reactive
         */
        highlight_: true,
        /**
         * Minimum interval in milliseconds between full syntax-highlighting passes on an open
         * streaming code block. Text still updates on every append; only re-coloring is throttled.
         * @member {Number} highlightThrottleMs=200
         */
        highlightThrottleMs: 200,
        /**
         * Origins from which markdown images load automatically without a click, e.g.
         * `['self', 'https://cdn.example.com']`. Reactive because changing the allowlist rebuilds
         * image-bearing blocks under their existing ids. HTTP redirects cannot be inspected before
         * fetch — list only origins that do not redirect to untrusted destinations.
         * @member {String[]} imageOrigins_=['self']
         * @reactive
         */
        imageOrigins_: ['self'],
        /**
         * Opts into locale-provider notifications so code-block and image labels update live.
         * @member {Boolean} localized=true
         * @reactive
         */
        localized: true,
        /**
         * Estimated pixel height per structural unit, keyed by the parser's block types, plus
         * `image` for the reserved image box height and `fallbackViewport` before the first scroll.
         * Estimates, not measurements — see the class summary.
         * @member {Object} unitHeights
         */
        unitHeights: {
            break           : 34,
            code            : 21,
            fallbackViewport: 800,
            heading         : 52,
            image           : 240,
            list            : 30,
            paragraph       : 26,
            quote           : 28,
            table           : 38
        },
        /**
         * The markdown source. Streaming producers re-assign the GROWING full source
         * (`value = previous + chunk`); the parser detects the append and re-parses only the
         * open tail block. Any non-append assignment resets the block ledger with fresh ids.
         * @member {String|null} value_=null
         * @reactive
         */
        value_: null,
        /**
         * False renders every parsed block unconditionally (the pre-windowing behavior).
         * @member {Boolean} virtualize_=true
         * @reactive
         */
        virtualize_: true
    }

    /**
     * Exact resolved image URLs explicitly permitted by clicking "Load image" within the current
     * transcript lifetime. Stores full resolved URLs (never hosts) and clears on transcript reset.
     * @member {Set<String>} #allowedImageUrls=new Set()
     * @private
     */
    #allowedImageUrls = new Set()
    /**
     * Last observed viewport height (px); 0 until the first scroll event reports one.
     * @member {Number} clientHeight=0
     * @protected
     */
    clientHeight = 0
    /**
     * Active copy-feedback timers keyed by code block id so repeated clicks restart cleanly and
     * `destroy()` / value resets cancel every pending revert.
     * @member {Map<String, AbortController>} #copiedTimers=new Map()
     * @private
     */
    #copiedTimers = new Map()
    /**
     * True while the component follows the streaming tail (the initial state). Follow-mode
     * transitions ride REAL scroll geometry only — direction deltas between scroll events —
     * never estimate-space comparisons: the tail pin itself fires scroll events (echoes), and
     * mixing those with estimated heights creates a feedback loop that drifts the window.
     * A genuine upward jump (more than half a viewport against the last position) exits
     * follow-mode; scrolling back within 1.5 viewports of the deepest position seen re-enters.
     * @member {Boolean} followMode=true
     * @protected
     */
    followMode = true
    /**
     * Abort controller for the pending trailing open-block highlight flush timer.
     * @member {AbortController|null} #highlightFlushController=null
     * @private
     */
    #highlightFlushController = null
    /**
     * True when the last `HighlightJs.load()` attempt rejected, preventing repeated failed
     * dynamic imports on every streamed token until `highlight` is re-enabled.
     * @member {Boolean} #highlightLoadFailed=false
     * @private
     */
    #highlightLoadFailed = false
    /**
     * In-flight promise for lazy `HighlightJs.load()`, deduplicated across code blocks.
     * @member {Promise<void>|null} #highlightLoadPromise=null
     * @private
     */
    #highlightLoadPromise = null
    /**
     * Whether the most recent default {@link #highlightCode} call returned to highlight.js' root
     * mode stack (`result._top.length === 1`), `false` while inside an open multi-line construct,
     * or `null` when an overridden `highlightCode` bypassed the default implementation.
     * @member {Boolean|null} #lastHighlightAtGround=null
     * @private
     */
    #lastHighlightAtGround = null
    /**
     * The scrollTop reported by the previous scroll event — the direction-delta baseline.
     * @member {Number} lastScrollTop=0
     * @protected
     */
    lastScrollTop = 0
    /**
     * The deepest scrollTop observed (real geometry) — the re-enter-follow reference.
     * @member {Number} maxScrollSeen=0
     * @protected
     */
    maxScrollSeen = 0
    /**
     * The currently mounted block index range `[start, endExclusive]` — the `mountedRows`
     * analog of `Neo.grid.Body`.
     * @member {Number[]} mountedBlocks=[0,0]
     * @protected
     */
    mountedBlocks = [0, 0]
    /**
     * Per-block incremental throttle cache `{groundNodes, groundText, language, needsFullClose, nodes, text, timestamp}`
     * for open streaming code blocks so throttled appends reuse colored prefixes without flicker
     * and ground-state checkpoints avoid re-highlighting settled prefixes across chunk cadences.
     * @member {Map<String, Object>} #openHighlightCache=new Map()
     * @private
     */
    #openHighlightCache = new Map()
    /**
     * Last observed scrollTop (px).
     * @member {Number} scrollTop=0
     * @protected
     */
    scrollTop = 0

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([
            {click : me.onCopyCodeClick,    delegate: '.neo-md-code-copy',  scope: me},
            {click : me.onLoadImageClick,   delegate: '.neo-md-image-load', scope: me},
            {scroll: me.onTranscriptScroll, scope   : me}
        ])
    }

    /**
     * The lazily-created streaming parser. Lazy on purpose: reactive config processing fires
     * `afterSetValue` during `super.construct()`, before any field initializer on this class
     * would have run — the getter sidesteps that ordering hazard and binds the parser's id
     * namespace, code-block hooks, and image policy callbacks to this component once.
     * @returns {MarkdownParser}
     */
    get parser() {
        let me = this;

        return me._parser ??= new MarkdownParser({
            codeHeader       : me.resolveCodeHeader.bind(me),
            getLoadImageLabel: () => me.t('neo.component.markdown.loadImage'),
            highlighter      : me.resolveCodeHighlight.bind(me),
            idPrefix         : me.id,
            resolveImage     : address => me.resolveImage(address)
        })
    }

    /**
     * Triggered after the highlight config changes at runtime: rebuilds code-bearing blocks under
     * their existing ids so settled block identity for non-code blocks is preserved.
     * @param {Boolean}           value    New highlight flag
     * @param {Boolean|undefined} oldValue Previous highlight flag
     * @protected
     */
    afterSetHighlight(value, oldValue) {
        let me = this;

        if (oldValue !== undefined) {
            me.clearHighlightThrottleState();

            if (value) {
                me.#highlightLoadFailed = false
            }

            if (me.value && me._parser?.hasCode) {
                me.renderWindow(me.parser.rebuildBlocks(block => block.hasCode), me.followMode)
            }
        }
    }

    /**
     * Triggered after {@link #imageOrigins} changes: rebuilds image-bearing blocks in place
     * under their existing ids so newly allowed or newly restricted origins take effect.
     * @param {String[]}           value    New allowed image origins
     * @param {String[]|undefined} oldValue Previous allowed image origins
     * @protected
     */
    afterSetImageOrigins(value, oldValue) {
        let me = this;

        if ((oldValue !== undefined || me._parser) && me.value) {
            me.rebuildImages()
        }
    }

    /**
     * Triggered after the value config got changed: swaps the rendered block set to the
     * parser's output (windowed when `virtualize` is on). Settled blocks come back
     * reference-identical, so the vdom engine no-ops them; only genuine tail changes produce
     * deltas.
     *
     * A nullish value or non-append replacement is a RESET boundary: the parser ledger and
     * click-approved image URLs clear with it, so replaying even the identical source afterwards
     * births fresh block ids and does not carry consent from a prior transcript.
     * @param {String|null} value    Incoming markdown source
     * @param {String|null} oldValue Previous markdown source
     * @protected
     */
    afterSetValue(value, oldValue) {
        let me = this;

        if (value) {
            if (oldValue && !value.startsWith(oldValue)) {
                me.#allowedImageUrls.clear();
                me.clearCopiedTimers();
                me.clearHighlightThrottleState()
            }

            me.renderWindow(me.parser.update(value), true)
        } else {
            // The reset boundary covers BOTH state owners: the parser's block ledger AND this
            // component's windowing / click-consent / highlight-throttle state. A fresh stream
            // after a wipe must start in follow-mode at the tail — stale reader-mode state
            // (followMode false, old scroll depths) would mount the HEAD window for the new
            // transcript. The viewport size survives on purpose: the element did not change.
            me.#allowedImageUrls.clear();
            me.clearCopiedTimers();
            me.clearHighlightThrottleState();
            me.parser.reset();
            me.setSilent({
                followMode   : true,
                lastScrollTop: 0,
                maxScrollSeen: 0,
                mountedBlocks: [0, 0],
                scrollTop    : 0
            });
            me.vdom.cn = [];
            me.update()
        }
    }

    /**
     * Triggered after the virtualize config got changed at runtime: re-renders the current
     * block set under the new mode.
     * @param {Boolean} value    New virtualization flag
     * @param {Boolean} oldValue Previous virtualization flag
     * @protected
     */
    afterSetVirtualize(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.value) {
            me.renderWindow(me.parser.update(me.value), false)
        }
    }

    /**
     * Triggered when the component attaches to or moves between browser windows: re-evaluates
     * image origins and relative URLs against the new window's `document.baseURI` and origin.
     * @param {String|null} value    New window id
     * @param {String|null} oldValue Previous window id
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        let me = this;

        if (value && value !== oldValue && me._parser && me.value) {
            me.rebuildImages()
        }
    }

    /**
     * Waits for {@link #copyFeedbackDuration} and reverts the target code block's copy button
     * label back to "Copy" unless superseded by a newer click or component destruction.
     * @param {String}          blockId    Owning code block id
     * @param {AbortController} controller Cancellation handle for this feedback window
     * @returns {Promise<void>}
     * @protected
     */
    async clearCopiedFeedback(blockId, controller) {
        let me = this;

        try {
            await me.timeout(me.copyFeedbackDuration, {signal: controller.signal})
        } catch {
            return
        }

        if (me.isDestroying || me.isDestroyed || me.#copiedTimers.get(blockId) !== controller) {
            return
        }

        me.#copiedTimers.delete(blockId);
        me.setCodeBlockCopied(blockId, false)
    }

    /**
     * Aborts and clears every active copy-feedback timer.
     * @protected
     */
    clearCopiedTimers() {
        let me = this;

        for (const controller of me.#copiedTimers.values()) {
            controller.abort()
        }

        me.#copiedTimers.clear()
    }

    /**
     * Aborts any pending trailing highlight flush timer and empties the open-block cache.
     * @protected
     */
    clearHighlightThrottleState() {
        let me = this;

        me.#highlightFlushController?.abort();
        me.#highlightFlushController = null;
        me.#openHighlightCache.clear()
    }

    /**
     * Joins two token VDOM node arrays without mutating either input, merging adjacent boundary
     * `{vtype: 'text'}` nodes so incremental chunks match contiguous text runs.
     * @param {Object[]} prefix Leading token nodes
     * @param {Object[]} suffix Trailing token nodes
     * @returns {Object[]}
     * @protected
     */
    concatTokenNodes(prefix, suffix) {
        if (!prefix.length) {
            return suffix
        }

        if (!suffix.length) {
            return prefix
        }

        let last  = prefix.at(-1),
            first = suffix[0];

        if (last?.vtype === 'text' && first?.vtype === 'text') {
            return [
                ...prefix.slice(0, -1),
                {vtype: 'text', text: last.text + first.text},
                ...suffix.slice(1)
            ]
        }

        return [...prefix, ...suffix]
    }

    /**
     * Builds the VDOM header for a fenced code block: optional language badge and localized
     * Copy button. Subclasses may override this seam to customize header chrome.
     * @param {String|null} language Fence language token, or `null` when omitted
     * @returns {Object} VDOM node for `.neo-md-code-header`
     * @protected
     */
    createCodeHeader(language) {
        let me      = this,
            blockId = me.parser.currentBlock?.id,
            copied  = Boolean(blockId && me.#copiedTimers.has(blockId)),
            label   = me.t(copied ? 'neo.component.markdown.code.copied' : 'neo.component.markdown.code.copy'),
            cn      = [];

        if (language) {
            cn.push({
                tag: 'span',
                cls: ['neo-md-code-lang'],
                cn : [{vtype: 'text', text: language}]
            })
        }

        cn.push({
            tag         : 'button',
            'aria-label': label,
            cls         : copied ? ['neo-md-code-copy', 'neo-copied'] : ['neo-md-code-copy'],
            ...(blockId ? {'data-block-id': blockId} : {}),
            type: 'button',
            cn  : [{vtype: 'text', text: label}]
        });

        return {
            tag: 'div',
            cls: ['neo-md-code-header'],
            cn
        }
    }

    /**
     * Cancels pending copy-feedback and highlight-flush timers before tearing down the component.
     * @param {...*} args Arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        let me = this;

        me.clearCopiedTimers();
        me.clearHighlightThrottleState();
        super.destroy(...args)
    }

    /**
     * Lazily loads the highlight.js bundle once and rebuilds all code blocks in place under
     * their existing ids when it becomes ready. Load failures are swallowed so code blocks stay
     * readable as plain text without throwing.
     * @returns {Promise<void>}
     * @protected
     */
    ensureHighlightLoaded() {
        let me = this;

        if (!me.highlight || HighlightJs.hljs || me.#highlightLoadFailed) {
            return Promise.resolve()
        }

        if (!me.#highlightLoadPromise) {
            me.#highlightLoadPromise = me.loadHighlightBundle()
        }

        return me.#highlightLoadPromise
    }

    /**
     * Estimated pixel height of one block from its structural units and reserved image boxes —
     * never a DOM measurement.
     * @param {Object} meta A `parser.blockMeta` entry `{id, images, open, type, units}`
     * @returns {Number}
     */
    estimateHeight(meta) {
        let {unitHeights} = this,
            base          = (unitHeights[meta.type] ?? unitHeights.paragraph) * meta.units,
            images        = meta.images || 0;

        return base + images * (unitHeights.image ?? 0)
    }

    /**
     * Locates the `.neo-md-code-copy` button VDOM node inside a code block subtree.
     * @param {Object|null} node Root or descendant VDOM node
     * @returns {Object|null}
     * @protected
     */
    findCopyButton(node) {
        if (!node || typeof node !== 'object') {
            return null
        }

        if (node.cls?.includes('neo-md-code-copy')) {
            return node
        }

        let children = node.cn,
            i        = 0,
            len      = children?.length ?? 0,
            found;

        for (; i < len; i++) {
            found = this.findCopyButton(children[i]);

            if (found) {
                return found
            }
        }

        return null
    }

    /**
     * Trailing flush invoked after {@link #highlightThrottleMs} so an open streaming code block
     * that goes idle receives full syntax coloring once the throttle window expires.
     * @param {AbortController} controller Cancellation handle for this flush wait
     * @returns {Promise<void>}
     * @protected
     */
    async flushPendingHighlight(controller) {
        let me = this;

        try {
            await me.timeout(me.highlightThrottleMs, {signal: controller.signal})
        } catch {
            return
        }

        if (me.isDestroying || me.isDestroyed || me.#highlightFlushController !== controller) {
            return
        }

        me.#highlightFlushController = null;

        if (me.highlight && me.value && me._parser?.hasCode) {
            for (const entry of me.#openHighlightCache.values()) {
                entry.timestamp = -Infinity
            }

            me.renderWindow(me.parser.rebuildBlocks(block => block.hasCode && block.open), me.followMode)
        }
    }

    /**
     * Checks whether joining two lines across an incremental chunk boundary alters highlight.js'
     * `_emitter.root` token tree (never reading `result.value`), plus guards multi-line openers
     * whose closing delimiter arrives on a later line (e.g. `<tag`, `<<HEREDOC`).
     * @param {Object} data
     * @param {String} data.language Fence language token
     * @param {String} data.nextLine First line after the boundary
     * @param {String} data.prevLine Final line before the boundary
     * @returns {Boolean}
     * @protected
     */
    hasBoundaryLookback({language, nextLine, prevLine}) {
        if ((prevLine.includes('<') && !prevLine.includes('>')) || prevLine.includes('<<')) {
            return true
        }

        let me     = this,
            {hljs} = HighlightJs;

        if (!hljs || !hljs.getLanguage(language)) {
            return true
        }

        let joined = hljs.highlight(`${prevLine}\n${nextLine}\n`, {language})?._emitter?.root?.children,
            left   = hljs.highlight(prevLine, {language})?._emitter?.root?.children,
            right  = hljs.highlight(`\n${nextLine}\n`, {language})?._emitter?.root?.children;

        if (!Array.isArray(joined) || !Array.isArray(left) || !Array.isArray(right)) {
            return true
        }

        return JSON.stringify(me.tokenChildrenToVdom(joined))
            !== JSON.stringify(me.concatTokenNodes(me.tokenChildrenToVdom(left), me.tokenChildrenToVdom(right)))
    }

    /**
     * Converts code text into pure VDOM `<span>` and `{vtype: 'text'}` token nodes using
     * highlight.js' `_emitter.root` tree (never reading `result.value`). Returns `null` when
     * highlighting is disabled, the bundle is unloaded, or the language is unregistered.
     * Subclasses may override this seam to plug in a custom highlighter.
     * @param {String}      text     Code source lines to highlight
     * @param {String|null} language Fence language token
     * @returns {Object[]|null}
     * @protected
     */
    highlightCode(text, language) {
        let me     = this,
            {hljs} = HighlightJs;

        if (!me.highlight || !hljs || !language || !hljs.getLanguage(language)) {
            return null
        }

        let result = hljs.highlight(text, {language}),
            root   = result?._emitter?.root;

        if (!root || !Array.isArray(root.children)) {
            return null
        }

        me.#lastHighlightAtGround = Array.isArray(result._top) && result._top.length === 1;
        return me.tokenChildrenToVdom(root.children)
    }

    /**
     * Performs the actual `HighlightJs.load()` call and re-renders code blocks in place upon
     * success.
     * @returns {Promise<void>}
     * @protected
     */
    async loadHighlightBundle() {
        let me = this;

        try {
            await HighlightJs.load()
        } catch {
            me.#highlightLoadFailed = true;
            return
        } finally {
            me.#highlightLoadPromise = null
        }

        if (me.isDestroying || me.isDestroyed || !me.highlight || !me.value || !HighlightJs.hljs || !me._parser?.hasCode) {
            return
        }

        me.#openHighlightCache.clear();
        me.renderWindow(me.parser.rebuildBlocks(block => block.hasCode), me.followMode)
    }

    /**
     * Delegated click handler for `.neo-md-code-copy`: resolves the owning code block id from
     * the event path, copies the block's exact raw source (open or settled, top-level or nested)
     * to the clipboard, and shows transient "Copied" feedback without disturbing settled block
     * identity.
     * @param {Object} data Delegated DOM click event payload
     * @returns {Promise<Boolean>} True when the clipboard write succeeded
     * @protected
     */
    async onCopyCodeClick(data) {
        let me        = this,
            copyBtn   = data?.path?.find(item => item.cls?.includes('neo-md-code-copy')) || data?.target,
            blockNode = data?.path?.find(item => item.cls?.includes('neo-md-code-block')),
            blockId   = blockNode?.id ?? copyBtn?.data?.blockId ?? null,
            text      = blockId ? me.parser.getCodeText(blockId) : null,
            copied    = false;

        if (text === null) {
            return false
        }

        if (typeof Neo.main?.DomAccess?.writeClipboardText === 'function') {
            try {
                copied = await Neo.main.DomAccess.writeClipboardText({
                    text,
                    windowId: me.windowId
                }) === true
            } catch {
                copied = false
            }
        }

        if (me.isDestroying || me.isDestroyed) {
            return copied
        }

        if (copied) {
            me.#copiedTimers.get(blockId)?.abort();

            let controller = new AbortController();

            me.#copiedTimers.set(blockId, controller);
            me.setCodeBlockCopied(blockId, true);
            me.clearCopiedFeedback(blockId, controller)
        }

        /**
         * Fires after a fenced code block's Copy button is activated.
         * @event copyCode
         * @param {Object}                           data
         * @param {String}                           data.blockId   Owning fenced code block id
         * @param {Neo.component.markdown.Component} data.component The markdown component instance
         * @param {Boolean}                          data.copied    True when the clipboard write succeeded
         * @param {String}                           data.text      Exact raw code text copied
         */
        me.fire('copyCode', {
            blockId,
            component: me,
            copied,
            text
        });

        return copied
    }

    /**
     * Handles clicks on a blocked cross-origin image placeholder's "Load image" button.
     * Fires the cancellable {@link #event:loadImage} event before permitting that single exact
     * resolved URL (never its host) and rebuilding only the owning block under its existing id.
     * @param {Object} data Delegated click event payload
     * @protected
     */
    onLoadImageClick(data) {
        let me       = this,
            target   = data?.path?.find(item => item.cls?.includes('neo-md-image-load')) || data?.target,
            blockId  = target?.data?.blockId,
            imageUrl = target?.data?.imageUrl;

        if (!blockId || !imageUrl) {
            return
        }

        let request = {
            abort    : false,
            component: me,
            url      : imageUrl
        };

        /**
         * Fired before a blocked image loads after the user clicks "Load image".
         * Set `data.abort = true` in a synchronous listener to refuse loading the image.
         * @event loadImage
         * @param {Object}                           data
         * @param {Boolean}                          data.abort     Set to `true` to veto the load
         * @param {Neo.component.markdown.Component} data.component The markdown component instance
         * @param {String}                           data.url       The exact resolved image URL requested
         */
        me.fire('loadImage', request);

        if (request.abort || me.isDestroying || me.isDestroyed) {
            return
        }

        me.#allowedImageUrls.add(imageUrl);
        me.renderWindow(me.parser.rebuildBlock(blockId), me.followMode)
    }

    /**
     * Refreshes localized code-block Copy labels and blocked-image placeholder labels under their
     * existing block ids when the active locale changes.
     * @param {Object} payload Locale change payload
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);

        let me = this;

        if (me.isConstructed && !me.isDestroying && !me.isDestroyed && me._parser && me.value && (me._parser.hasImages || me._parser.hasCode)) {
            me.renderWindow(me._parser.rebuildBlocks(block => block.hasImageSyntax || block.hasCode), me.followMode)
        }
    }

    /**
     * Scroll listener — the follow-mode state machine over REAL geometry:
     *
     * - In follow-mode, scroll events are mostly the tail pin's own echoes and are ignored
     *   for windowing; only a genuine upward jump (half a viewport against the previous
     *   position) exits follow and hands the window to the reader.
     * - Outside follow-mode, returning within 1.5 viewports of the deepest position seen
     *   re-enters follow (tail window + pin); otherwise the page-quantized window recomputes
     *   and re-renders ONLY when the mounted range actually moved — scrolling inside the
     *   buffer is delta-free.
     * @param {Object} data Main-thread scroll payload
     * @param {Number} data.scrollTop
     * @param {Number} [data.clientHeight]
     * @protected
     */
    onTranscriptScroll({scrollTop, clientHeight}) {
        let me = this;

        clientHeight && (me.clientHeight = clientHeight);

        let
            viewport = me.clientHeight || me.unitHeights.fallbackViewport,
            upJump   = me.lastScrollTop - scrollTop > viewport / 2;

        me.set({
            lastScrollTop: scrollTop,
            maxScrollSeen: Math.max(me.maxScrollSeen, scrollTop),
            scrollTop
        });

        if (!me.virtualize || !me.value) {
            return
        }

        if (me.followMode) {
            if (upJump) {
                me.followMode = false;
                me.renderWindow(me.parser.update(me.value), false)
            }
            // else: pin echo / minor drift — no windowing reaction.
        } else if (me.maxScrollSeen - scrollTop < viewport * 1.5) {
            me.followMode = true;
            me.renderWindow(me.parser.update(me.value), true)
        } else {
            let range = me.windowRange(me.parser.blockMeta);

            if (range[0] !== me.mountedBlocks[0] || range[1] !== me.mountedBlocks[1]) {
                me.renderWindow(me.parser.update(me.value), false)
            }
        }
    }

    /**
     * Sums estimated heights over a block index range.
     * @param {Object[]} meta  Parser `blockMeta` array
     * @param {Number}   start Inclusive start index
     * @param {Number}   end   Exclusive end index
     * @returns {Number}
     * @protected
     */
    rangeEstimate(meta, start, end) {
        let sum = 0,
            i   = start;

        for (; i < end; i++) {
            sum += this.estimateHeight(meta[i])
        }

        return sum
    }

    /**
     * Rebuilds only blocks containing markdown image syntax under their existing ids and
     * re-renders the active window without moving the reader's scroll position.
     * @protected
     */
    rebuildImages() {
        let me = this;

        if (me._parser?.hasImages) {
            me.renderWindow(me._parser.rebuildImageBlocks(), me.followMode)
        }
    }

    /**
     * Renders the current block set: every block when `virtualize` is off, otherwise the
     * mounted window framed by two estimate-sized spacer divs. The spacers carry STABLE ids,
     * so window movement diffs as spacer-height `updateNode`s plus inserts/removes at the
     * window edges — never wholesale churn.
     * @param {Object[]} blocks     The parser's full block vdom array
     * @param {Boolean}  followTail True (value appends) keeps the tail mounted when the user
     * is at/near the bottom; false (scroll/mode changes) preserves the scrolled window.
     * @protected
     */
    renderWindow(blocks, followTail) {
        let me = this;

        if (!me.virtualize) {
            me.mountedBlocks = [0, blocks.length];
            me.vdom.cn       = blocks;
            me.update();
            return
        }

        let
            meta     = me.parser.blockMeta,
            viewport = me.clientHeight || me.unitHeights.fallbackViewport,
            atTail   = me.followMode;

        let range;

        if (followTail && atTail) {
            // Streaming follow: mount the tail window (last viewport + buffer pages worth).
            range = me.tailRange(meta, viewport)
        } else {
            range = me.windowRange(meta)
        }

        let
            topHeight    = me.rangeEstimate(meta, 0, range[0]),
            bottomHeight = me.rangeEstimate(meta, range[1], meta.length);

        me.mountedBlocks = range;

        me.vdom.cn = [
            {tag: 'div', id: `${me.id}__md-top-spacer`, cls: ['neo-md-spacer'], style: {height: `${topHeight}px`}},
            ...blocks.slice(range[0], range[1]),
            {tag: 'div', id: `${me.id}__md-bottom-spacer`, cls: ['neo-md-spacer'], style: {height: `${bottomHeight}px`}}
        ];

        if (followTail && atTail) {
            // Pin the DOM scroll position to the tail, not just the mounted window: the
            // browser clamps the overshoot to the real maximum, which makes the estimate
            // error irrelevant — overshoot IS "bottom". Without this, a streaming reader
            // would sit at scrollTop 0 staring into the top spacer.
            me.vdom.scrollTop = topHeight + me.rangeEstimate(meta, range[0], meta.length) + 100000
        }

        me.update()
    }

    /**
     * Parser bridge for `codeHeader`: warms up the lazy highlight.js bundle when a fenced
     * block names a language and delegates header construction to {@link #createCodeHeader}.
     * @param {String|null} language Fence language token
     * @returns {Object|null}
     * @protected
     */
    resolveCodeHeader(language) {
        let me = this;

        if (language && me.highlight && !HighlightJs.hljs) {
            me.ensureHighlightLoaded()
        }

        return me.createCodeHeader(language)
    }

    /**
     * Parser bridge for `highlighter`: triggers lazy bundle loading when needed, applies
     * {@link #highlightThrottleMs} throttling with zero-flicker prefix reuse and ground-state
     * incremental suffix highlighting for open streaming blocks, reuses exact single-pass open
     * results on close, and runs one authoritative full pass when an incrementally highlighted
     * block closes so cross-line grammar lookbacks settle identically to a fresh highlight.
     * @param {String}      text     Finished code lines
     * @param {String|null} language Fence language token
     * @returns {Object[]|null}
     * @protected
     */
    resolveCodeHighlight(text, language) {
        let me = this;

        if (!me.highlight || !language) {
            return null
        }

        if (!HighlightJs.hljs) {
            me.ensureHighlightLoaded();
            return null
        }

        let block  = me.parser.currentBlock,
            cached = block ? me.#openHighlightCache.get(block.id) : null;

        if (block && block.open && !block.closed) {
            let now = performance.now();

            if (cached && cached.language === language) {
                if (cached.text === text) {
                    return cached.nodes
                }

                if (now - cached.timestamp < me.highlightThrottleMs) {
                    me.scheduleHighlightFlush();

                    if (text.startsWith(cached.text)) {
                        return me.concatTokenNodes(cached.nodes, [{vtype: 'text', text: text.slice(cached.text.length)}])
                    }

                    return null
                }
            }

            me.#highlightFlushController?.abort();
            me.#highlightFlushController = null;

            let useIncremental = Boolean(
                    cached
                    && cached.language === language
                    && cached.groundText
                    && text.startsWith(cached.groundText)
                    && text.charCodeAt(cached.groundText.length) === 10
                ),
                nodes;

            me.#lastHighlightAtGround = null;

            if (useIncremental) {
                let prevNl         = cached.groundText.lastIndexOf('\n'),
                    prevLine       = prevNl === -1 ? cached.groundText : cached.groundText.slice(prevNl + 1),
                    delta          = text.slice(cached.groundText.length),
                    nextNl         = delta.indexOf('\n', 1),
                    nextLine       = nextNl === -1 ? delta.slice(1) : delta.slice(1, nextNl),
                    needsFullClose = cached.needsFullClose || me.hasBoundaryLookback({language, nextLine, prevLine}),
                    deltaNodes     = me.highlightCode(delta, language);

                if (deltaNodes) {
                    let atGround = me.#lastHighlightAtGround === true;

                    nodes = me.concatTokenNodes(cached.groundNodes, deltaNodes);

                    me.#openHighlightCache.set(block.id, {
                        groundNodes   : atGround ? nodes : cached.groundNodes,
                        groundText    : atGround ? text  : cached.groundText,
                        language,
                        needsFullClose: needsFullClose || !atGround,
                        nodes,
                        text,
                        timestamp     : now
                    })
                }

                return nodes ?? null
            }

            nodes = me.highlightCode(text, language);

            if (nodes) {
                let atGround = me.#lastHighlightAtGround === true;

                me.#openHighlightCache.set(block.id, {
                    groundNodes   : atGround ? nodes : [],
                    groundText    : atGround ? text  : '',
                    language,
                    needsFullClose: !atGround,
                    nodes,
                    text,
                    timestamp     : now
                })
            }

            return nodes
        }

        if (block) {
            me.#openHighlightCache.delete(block.id);

            if (me.#openHighlightCache.size === 0) {
                me.#highlightFlushController?.abort();
                me.#highlightFlushController = null
            }

            if (cached && cached.language === language && !cached.needsFullClose) {
                if (cached.text === text) {
                    return cached.nodes
                }

                if (cached.groundText && text.startsWith(cached.groundText) && text.charCodeAt(cached.groundText.length) === 10) {
                    let prevNl   = cached.groundText.lastIndexOf('\n'),
                        prevLine = prevNl === -1 ? cached.groundText : cached.groundText.slice(prevNl + 1),
                        delta    = text.slice(cached.groundText.length),
                        nextNl   = delta.indexOf('\n', 1),
                        nextLine = nextNl === -1 ? delta.slice(1) : delta.slice(1, nextNl);

                    if (!me.hasBoundaryLookback({language, nextLine, prevLine})) {
                        me.#lastHighlightAtGround = null;

                        let deltaNodes = me.highlightCode(delta, language);

                        if (deltaNodes) {
                            return me.concatTokenNodes(cached.groundNodes, deltaNodes)
                        }
                    }
                }
            }
        }

        me.#lastHighlightAtGround = null;
        return me.highlightCode(text, language)
    }

    /**
     * Resolves a markdown image address against this window's `document.baseURI`
     * (`Neo.windowConfigs[windowId].url.base`) and evaluates it against {@link #imageOrigins} and
     * single-URL click approvals. Subclasses override this method to customize image policy.
     *
     * Refuses non-`http:`/`https:` schemes (including `data:`), fragment-only references, and
     * credential-bearing URLs (`username`/`password`) by returning `{allowed: false, url: null}` so
     * the parser leaves them as inert text. `'self'` resolves strictly to the origin of `url.href`;
     * with no page address, `'self'` matches nothing.
     * @param {String} address Raw markdown image destination
     * @returns {{allowed: Boolean, url: String|null}}
     */
    resolveImage(address) {
        if (typeof address !== 'string') {
            return {allowed: false, url: null}
        }

        let trimmed = address.trim();

        if (!trimmed || trimmed.startsWith('#')) {
            return {allowed: false, url: null}
        }

        let me        = this,
            winConfig = Neo.windowConfigs?.[me.windowId] || Neo.config,
            urlConfig = winConfig?.url,
            baseHref  = typeof urlConfig?.base === 'string'
                ? urlConfig.base
                : (typeof urlConfig?.href === 'string' ? urlConfig.href : null),
            pageHref  = typeof urlConfig?.href === 'string' ? urlConfig.href : null,
            parsed;

        try {
            parsed = baseHref ? new URL(trimmed, baseHref) : new URL(trimmed)
        } catch {
            return {allowed: false, url: null}
        }

        if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
            return {allowed: false, url: null}
        }

        let resolvedUrl = parsed.href;

        if (me.#allowedImageUrls.has(resolvedUrl)) {
            return {allowed: true, url: resolvedUrl}
        }

        let origins    = Array.isArray(me.imageOrigins) ? me.imageOrigins : [],
            selfOrigin = null,
            allowed    = false;

        if (pageHref) {
            try {
                let parsedPage = new URL(pageHref);

                if (parsedPage.protocol === 'http:' || parsedPage.protocol === 'https:') {
                    selfOrigin = parsedPage.origin
                }
            } catch {}
        }

        for (const entry of origins) {
            if (entry === 'self') {
                if (selfOrigin && parsed.origin === selfOrigin) {
                    allowed = true;
                    break
                }
            } else if (typeof entry === 'string') {
                try {
                    let allowedUrl = new URL(entry);

                    if (
                        (allowedUrl.protocol === 'http:' || allowedUrl.protocol === 'https:')
                        && !allowedUrl.username
                        && !allowedUrl.password
                        && parsed.origin === allowedUrl.origin
                    ) {
                        allowed = true;
                        break
                    }
                } catch {}
            }
        }

        return {allowed, url: resolvedUrl}
    }

    /**
     * Schedules a single trailing highlight flush after {@link #highlightThrottleMs} when one
     * is not already armed.
     * @protected
     */
    scheduleHighlightFlush() {
        let me = this;

        if (me.#highlightFlushController || me.isDestroying || me.isDestroyed) {
            return
        }

        let controller = new AbortController();

        me.#highlightFlushController = controller;
        me.flushPendingHighlight(controller)
    }

    /**
     * Maps a highlight.js token `scope` string to its CSS class list, matching highlight.js'
     * `scopeToCSSClass`: `language:foo` → `['language-foo']`, dotted scopes `title.function` →
     * `['hljs-title', 'function_']`, `title.class.inherited` →
     * `['hljs-title', 'class_', 'inherited__']`.
     * @param {String} scope Token scope name from `_emitter.root`
     * @returns {String[]}
     * @protected
     */
    scopeToClasses(scope) {
        if (scope.startsWith('language:')) {
            return [`language-${scope.slice(9)}`]
        }

        if (scope.includes('.')) {
            let pieces = scope.split('.'),
                first  = pieces.shift(),
                cls    = [`hljs-${first}`],
                i      = 0,
                len    = pieces.length;

            for (; i < len; i++) {
                cls.push(`${pieces[i]}${'_'.repeat(i + 1)}`)
            }

            return cls
        }

        return [`hljs-${scope}`]
    }

    /**
     * Updates the copy button's label and `neo-copied` modifier inside one code block in place
     * so settled block object identity is preserved and unrelated blocks are untouched.
     * @param {String}  blockId Target code block id
     * @param {Boolean} copied  True shows "Copied", false restores "Copy"
     * @protected
     */
    setCodeBlockCopied(blockId, copied) {
        let me   = this,
            info = me.parser.getCodeBlockInfo(blockId);

        if (!info) {
            return
        }

        let button = me.findCopyButton(info.codeVdom),
            label  = me.t(copied ? 'neo.component.markdown.code.copied' : 'neo.component.markdown.code.copy');

        if (button) {
            button['aria-label'] = label;
            button.cls           = copied ? ['neo-md-code-copy', 'neo-copied'] : ['neo-md-code-copy'];

            if (button.cn?.[0]?.vtype === 'text') {
                button.cn[0].text = label
            } else {
                button.cn = [{vtype: 'text', id: `${button.id}-t0`, text: label}]
            }

            if (me.vdom.cn?.includes(info.blockVdom)) {
                me.update()
            }
        } else {
            me.renderWindow(me.parser.rebuildBlocks(block => block.id === info.topBlockId), me.followMode)
        }
    }

    /**
     * The mounted range for a tail-following render: walks backwards from the last block
     * until viewport + buffer pages of estimated height accumulate.
     * @param {Object[]} meta
     * @param {Number} viewport
     * @returns {Number[]} `[start, endExclusive]`
     * @protected
     */
    tailRange(meta, viewport) {
        let target = viewport * (1 + this.bufferPages);

        let height = 0,
            start  = meta.length;

        while (start > 0 && height < target) {
            start--;
            height += this.estimateHeight(meta[start])
        }

        return [start, meta.length]
    }

    /**
     * Recursively converts highlight.js `_emitter.root` children (strings and `{scope, children}`
     * nodes) into pure VDOM `{vtype: 'text'}` and `<span>` nodes, merging adjacent text runs.
     * @param {Array<String|Object>} children Token children array
     * @returns {Object[]}
     * @protected
     */
    tokenChildrenToVdom(children) {
        let me    = this,
            nodes = [],
            i     = 0,
            len   = children.length,
            child, last, nested;

        for (; i < len; i++) {
            child = children[i];

            if (typeof child === 'string') {
                if (child.length > 0) {
                    last = nodes.at(-1);

                    if (last?.vtype === 'text') {
                        last.text += child
                    } else {
                        nodes.push({vtype: 'text', text: child})
                    }
                }
            } else if (child && Array.isArray(child.children)) {
                nested = me.tokenChildrenToVdom(child.children);

                if (child.scope) {
                    nodes.push({
                        tag: 'span',
                        cls: me.scopeToClasses(child.scope),
                        cn : nested
                    })
                } else {
                    nodes.push(...nested)
                }
            }
        }

        return nodes
    }

    /**
     * The mounted range for the current scroll position: all blocks whose estimated extent
     * intersects the PAGE-QUANTIZED window `[(page - buffer) ... (page + 1 + buffer)]` pages.
     * Quantizing to viewport pages is the load-bearing trick: scrolling within a page never
     * moves the range (zero deltas), and crossing a page boundary slides it by whole pages —
     * the literal "mount one more page" semantics. Linear scan on purpose — block counts sit
     * in the thousands and the scan is microseconds; binary search over prefix sums is
     * complexity this estimate-grade math does not need.
     * @param {Object[]} meta
     * @returns {Number[]} `[start, endExclusive]`
     * @protected
     */
    windowRange(meta) {
        let me = this;

        let
            viewport = me.clientHeight || me.unitHeights.fallbackViewport,
            page     = Math.floor(me.scrollTop / viewport),
            lower    = Math.max(0, (page - me.bufferPages) * viewport),
            upper    = (page + 1 + me.bufferPages) * viewport;

        let cursor = 0,
            start  = 0,
            end    = meta.length,
            startFound = false,
            i = 0;

        for (; i < meta.length; i++) {
            let next = cursor + me.estimateHeight(meta[i]);

            if (!startFound && next > lower) {
                start      = i;
                startFound = true
            }

            if (cursor > upper) {
                end = i;
                break
            }

            cursor = next
        }

        return [start, end]
    }
}

Catalog.registerDefaults(MarkdownComponent.i18n, 'Neo.component.markdown.Component');

export default Neo.setupClass(MarkdownComponent);
