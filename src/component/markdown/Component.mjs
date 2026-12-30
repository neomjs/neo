import BaseComponent  from '../Base.mjs';
import Catalog        from '../../localization/Catalog.mjs';
import MarkdownParser from './Parser.mjs';

/**
 * @summary Streaming-first markdown component rendering through pure VDOM block subtrees with origin-gated image loading.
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
 * (`value`, `imageOrigins`) to the parser and owns windowing geometry and image-loading policy.
 * @class Neo.component.markdown.Component
 * @extends Neo.component.Base
 */
class MarkdownComponent extends BaseComponent {
    /**
     * @member {Object} i18n English defaults and translator context for streaming Markdown controls.
     */
    static i18n = {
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
         * Origins from which markdown images load automatically without a click, e.g.
         * `['self', 'https://cdn.example.com']`. Reactive because changing the allowlist rebuilds
         * image-bearing blocks under their existing ids. HTTP redirects cannot be inspected before
         * fetch — list only origins that do not redirect to untrusted destinations.
         * @member {String[]} imageOrigins_=['self']
         * @reactive
         */
        imageOrigins_: ['self'],
        /**
         * Opts into locale-provider notifications so blocked-image placeholder labels update live.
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
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([
            {click : me.onLoadImageClick,   delegate: '.neo-md-image-load', scope: me},
            {scroll: me.onTranscriptScroll, scope   : me}
        ])
    }

    /**
     * Last observed viewport height (px); 0 until the first scroll event reports one.
     * @member {Number} clientHeight=0
     * @protected
     */
    clientHeight = 0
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
     * Last observed scrollTop (px).
     * @member {Number} scrollTop=0
     * @protected
     */
    scrollTop = 0

    /**
     * The lazily-created streaming parser. Lazy on purpose: reactive config processing fires
     * `afterSetValue` during `super.construct()`, before any field initializer on this class
     * would have run — the getter sidesteps that ordering hazard and binds the parser's id
     * namespace and image policy callbacks to this component once.
     * @returns {MarkdownParser}
     */
    get parser() {
        let me = this;

        return me._parser ??= new MarkdownParser({
            getLoadImageLabel: () => me.t('neo.component.markdown.loadImage'),
            idPrefix         : me.id,
            resolveImage     : address => me.resolveImage(address)
        })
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
                me.#allowedImageUrls.clear()
            }

            me.renderWindow(me.parser.update(value), true)
        } else {
            // The reset boundary covers BOTH state owners: the parser's block ledger AND this
            // component's windowing / click-consent state. A fresh stream after a wipe must start in
            // follow-mode at the tail — stale reader-mode state (followMode false, old scroll
            // depths) would mount the HEAD window for the new transcript. The viewport size
            // survives on purpose: the element did not change.
            me.#allowedImageUrls.clear();
            me.parser.reset();
            Object.assign(me, {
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
     * Refreshes localized "Load image" button labels on blocked-image placeholders when the active
     * locale changes.
     * @param {Object} payload Locale change payload
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);

        let me = this;

        if (me.isConstructed && !me.isDestroying && !me.isDestroyed && me._parser && me.value) {
            me.rebuildImages()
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
