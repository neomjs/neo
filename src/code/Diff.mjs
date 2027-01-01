import Buffered    from '../list/Buffered.mjs';
import Catalog     from '../localization/Catalog.mjs';
import DiffUtil    from '../util/Diff.mjs';
import HighlightJs from '../util/HighlightJs.mjs';
import NeoArray    from '../util/Array.mjs';
import Store       from '../data/Store.mjs';

const comparedConfigs  = Object.freeze(['language', 'newText', 'oldText', 'patch']),
      configSymbol     = Symbol.for('configSymbol'),
      eolLabels        = Object.freeze({'\n': 'LF', '\r': 'CR', '\r\n': 'CRLF'}),
      expandStep       = 20,
      narrowBreakpoint = 700,
      rowFields        = Object.freeze([
          {name: 'canExpandAbove', type: 'Boolean'}, {name: 'canExpandBelow', type: 'Boolean'},
          {name: 'gapId',          type: 'String'},  {name: 'header',         type: 'String'},
          {name: 'hiddenCount',    type: 'Integer'}, {name: 'hunk',           type: 'Object'},
          {name: 'hunkIndex',      type: 'Integer'}, {name: 'id',             type: 'String'},
          {name: 'left',           type: 'Object'},  {name: 'line',           type: 'Object'},
          {name: 'message',        type: 'String'},  {name: 'noticeKind',     type: 'String'},
          {name: 'right',          type: 'Object'},  {name: 'type',           type: 'String'}
      ]);

/**
 * @summary Virtualized code diff view supporting unified and side-by-side modes, syntax coloring,
 * word-level change highlights, expandable context gaps, and hunk actions.
 *
 * `Neo.code.Diff` extends {@link Neo.list.Buffered} so diffs spanning 10,000+ lines keep a bounded
 * DOM row pool with fixed single-row geometry in both `unified` and `split` modes (pairing adjacent
 * removed/added lines onto one row instead of synchronizing two scroll containers). Viewports narrower
 * than 700 px render in unified layout without mutating {@link #mode}.
 *
 * Syntax coloring loads {@link Neo.util.HighlightJs} lazily and walks its token tree across each whole
 * file so multi-line strings and comments color accurately on every virtualized row, intersecting token
 * spans with intra-line word diff ranges into pure VDOM text nodes.
 *
 * Because off-screen rows are not mounted in the DOM, native text selection covers only mounted rows
 * (stripping gutters, signs, and chrome via `user-select: none`); call {@link #getText} with `'old'`
 * or `'new'` whenever the complete text of a side is needed when comparing full {@link #oldText} and
 * {@link #newText} inputs (when rendering a {@link #patch}, `getText` returns only the supplied patch
 * fragments for that side).
 *
 * @class Neo.code.Diff
 * @extends Neo.list.Buffered
 * @see Neo.util.Diff
 */
class Diff extends Buffered {
    /**
     * English defaults and translator context for diff chrome, badges, and assistive labels.
     * @member {Object} i18n
     * @static
     */
    static i18n = {
        'neo.code.diff.added'      : {default: 'Added', context: 'Screen-reader label for an added line in a code diff'},
        'neo.code.diff.context'    : {default: 'Unchanged', context: 'Screen-reader label for an unchanged context line in a code diff'},
        'neo.code.diff.empty'      : {default: 'No differences', context: 'Notice shown when two compared texts are identical'},
        'neo.code.diff.eolChanged' : {default: 'Line ending changed', context: 'Accessible label for a line whose line ending changed'},
        'neo.code.diff.expandAbove': {default: {one: 'Show {count} line above', other: 'Show {count} lines above'}, context: 'Button label expanding hidden context lines above the following hunk', params: ['count']},
        'neo.code.diff.expandAll'  : {default: {one: 'Show {count} hidden line', other: 'Show {count} hidden lines'}, context: 'Button label expanding all remaining hidden context lines in a gap', params: ['count']},
        'neo.code.diff.expandBelow': {default: {one: 'Show {count} line below', other: 'Show {count} lines below'}, context: 'Button label expanding hidden context lines below the preceding hunk', params: ['count']},
        'neo.code.diff.hunk'       : {default: 'Change hunk {index}', context: 'Accessible label for a diff hunk header row', params: ['index']},
        'neo.code.diff.noNewline'  : {default: 'No newline at end of file', context: 'Badge and accessible label when a file ends without a trailing newline'},
        'neo.code.diff.removed'    : {default: 'Removed', context: 'Screen-reader label for a removed line in a code diff'},
        'neo.code.diff.simplified' : {default: 'Diff simplified for large changes', context: 'Notice shown when diffing fell back to simplified mode on a very large change'}
    }

    /**
     * Valid values for {@link #mode}.
     * @member {String[]} modes=['split','unified']
     * @protected
     * @static
     */
    static modes = ['split', 'unified']

    static config = {
        /**
         * @member {String} className='Neo.code.Diff'
         * @protected
         */
        className: 'Neo.code.Diff',
        /**
         * @member {String} ntype='code-diff'
         * @protected
         */
        ntype: 'code-diff',
        /**
         * Loads syntax token styles alongside the diff component stylesheet.
         * @member {String[]} additionalThemeFiles=['Neo.util.HighlightJs']
         */
        additionalThemeFiles: ['Neo.util.HighlightJs'],
        /**
         * @member {String[]} baseCls=['neo-code-diff','neo-buffered-list','neo-list']
         */
        baseCls: ['neo-code-diff', 'neo-buffered-list', 'neo-list'],
        /**
         * Unchanged lines kept visible around each change hunk; longer unchanged runs collapse into expandable gaps.
         * @member {Number} context_=3
         * @reactive
         */
        context_: 3,
        /**
         * Disables list-item selection paint so native code text selection works cleanly.
         * @member {Boolean} disableSelection=true
         * @reactive
         */
        disableSelection: true,
        /**
         * Optional action buttons rendered on each hunk header (`{action, text, iconCls?, ariaLabel?}`).
         * Clicking fires {@link #event:hunkAction} without mutating the diff.
         * @member {Object[]|null} hunkActions_=null
         * @reactive
         */
        hunkActions_: null,
        /**
         * Fixed height in pixels of every rendered row, matching CSS row height.
         * @member {Number} itemHeight=22
         * @reactive
         */
        itemHeight: 22,
        /**
         * Syntax highlighting language passed to Highlight.js (e.g. `'javascript'`, `'css'`). Null renders plain code.
         * @member {String|null} language_=null
         * @reactive
         */
        language_: null,
        /**
         * Preferred diff layout (`'unified'` or `'split'`). Viewports narrower than 700 px render unified without mutating this config.
         * @member {String} mode_='unified'
         * @reactive
         */
        mode_: 'unified',
        /**
         * Updated file text to compare against {@link #oldText}. Ignored while {@link #patch} is non-empty.
         * @member {String} newText_=''
         * @reactive
         */
        newText_: '',
        /**
         * Original file text to compare against {@link #newText}. Ignored while {@link #patch} is non-empty.
         * @member {String} oldText_=''
         * @reactive
         */
        oldText_: '',
        /**
         * Unified diff patch text rendered instead of comparing {@link #oldText} and {@link #newText}.
         * Shows the hunks of one file; a patch covering several files runs on without their file names.
         * Context gap expansion is unavailable for patches because full files are absent.
         * @member {String|null} patch_=null
         * @reactive
         */
        patch_: null,
        /**
         * Default row store holding projected diff line, hunk, gap, and notice records.
         * @member {Object} store={keyProperty:'id',model:{fields:rowFields},module:Store}
         * @reactive
         */
        store: {
            keyProperty: 'id',
            model      : {fields: rowFields},
            module     : Store
        },
        /**
         * Row records carry stable string ids as their canonical Store keys.
         * @member {Boolean} useInternalId=false
         */
        useInternalId: false
    }

    /** @member {Number} #charWidth=0 */
    #charWidth = 0
    /** @member {Number} #codePadding=0 */
    #codePadding = 0
    /** @member {Number} #codePaddingLeft=0 */
    #codePaddingLeft = 0
    /** @member {Object|null} #diffResult=null */
    #diffResult = null
    /** @member {Map<String,Object>} #expandedGaps */
    #expandedGaps = new Map()
    /** @member {Boolean} #highlightPending=false */
    #highlightPending = false
    /** @member {Number} #highlightRequestId=0 */
    #highlightRequestId = 0
    /** @member {Number[]} #hunkRowIndices=[] */
    #hunkRowIndices = []
    /** @member {Boolean} #jumping=false */
    #jumping = false
    /** @member {Number} #jumpRequestId=0 */
    #jumpRequestId = 0
    /** @member {Number} #maxSplitNewCols=0 */
    #maxSplitNewCols = 0
    /** @member {Number} #maxSplitOldCols=0 */
    #maxSplitOldCols = 0
    /** @member {Number} #maxUnifiedCols=0 */
    #maxUnifiedCols = 0
    /** @member {Array<Object[]>|Object|null} #newTokens=null */
    #newTokens = null
    /** @member {Set<String>} #observedProbeIds */
    #observedProbeIds = new Set()
    /** @member {Array<Object[]>|Object|null} #oldTokens=null */
    #oldTokens = null
    /** @member {Number} #splitCodeWidth=0 */
    #splitCodeWidth = 0
    /** @member {Number} #splitScrollNew=0 */
    #splitScrollNew = 0
    /** @member {Number} #splitScrollOld=0 */
    #splitScrollOld = 0
    /** @member {Boolean} #textsChanged=false */
    #textsChanged = false
    /**
     * {@link #jumpToHunk} scrolls by itself, once the pool has delivered the row.
     * @member {Object} navigator={scrollIntoView:false}
     * @protected
     */
    navigator = {scrollIntoView: false}
    /**
     * Last measured viewport width in pixels (`null` before measurement when width is CSS-driven).
     * @member {Number|null} viewportWidth=null
     * @protected
     */
    viewportWidth = null

    /**
     * Initializes the initial viewport width seed and hunk keyboard listener.
     * @param {Object} config Component configuration
     */
    construct(config) {
        super.construct(config);

        let me = this;

        if (Number.isFinite(me.width) && me.width > 0) me.viewportWidth = me.width;

        me.addDomListeners({keydown: me.onKeyDown, scope: me})
    }

    /**
     * Rebuilds visible rows when the surrounding context line count changes.
     * @param {Number} value    New context line count
     * @param {Number} oldValue Previous context line count
     * @protected
     */
    afterSetContext(value, oldValue) {
        let me = this;

        if (me.isConstructed) {
            me.#expandedGaps.clear();
            me.rebuildRows()
        }
    }

    /**
     * Redraws mounted rows when hunk action definitions change.
     * @param {Object[]|null} value    New hunk action definitions
     * @param {Object[]|null} oldValue Previous hunk action definitions
     * @protected
     */
    afterSetHunkActions(value, oldValue) {
        this.isConstructed && this.createItems()
    }

    /**
     * Updates syntax token spans when the language changes.
     * @param {String|null} value    New language name
     * @param {String|null} oldValue Previous language name
     * @protected
     */
    afterSetLanguage(value, oldValue) {
        this.refreshOnce()
    }

    /**
     * Rebuilds rows and mode classes when switching between unified and split layout.
     * @param {String} value    New layout mode
     * @param {String} oldValue Previous layout mode
     * @protected
     */
    afterSetMode(value, oldValue) {
        let me = this;

        if (me.isConstructed) {
            me.#splitScrollOld = 0;
            me.#splitScrollNew = 0;
            me.syncModeCls();
            me.rebuildRows()
        }
    }

    /**
     * Triggers lazy Highlight.js loading once mounted when a syntax language is configured
     * and syntax tokens have not yet been computed.
     * @param {Boolean} value    New mounted state
     * @param {Boolean} oldValue Previous mounted state
     * @protected
     */
    afterSetMounted(value, oldValue) {
        let me = this;

        super.afterSetMounted(value, oldValue);
        value && me.language && me.#highlightPending && me.syncHighlighting();
        oldValue !== undefined && me.syncProbeObservers(Boolean(value))
    }

    /**
     * Recomputes the diff when {@link #newText} changes.
     * @param {String} value    New text
     * @param {String} oldValue Previous text
     * @protected
     */
    afterSetNewText(value, oldValue) {
        this.#textsChanged = true;
        this.refreshOnce()
    }

    /**
     * Recomputes the diff when {@link #oldText} changes.
     * @param {String} value    New text
     * @param {String} oldValue Previous text
     * @protected
     */
    afterSetOldText(value, oldValue) {
        this.#textsChanged = true;
        this.refreshOnce()
    }

    /**
     * Recomputes the diff when {@link #patch} changes.
     * @param {String|null} value    New patch text
     * @param {String|null} oldValue Previous patch text
     * @protected
     */
    afterSetPatch(value, oldValue) {
        this.#textsChanged = true;
        this.refreshOnce()
    }

    /**
     * Appends hidden `aria-hidden` font-metric (`100ch`) and split code-width probe nodes in split mode
     * so `ResizeObserver` tracks live font-size, font-family, zoom, padding, and gutter changes.
     * @protected
     */
    appendMetricProbe() {
        let me = this;

        if (me.getEffectiveMode() !== 'split') return;

        me.getVdomRoot().cn.push({
            'aria-hidden': true,
            cls          : ['neo-code-diff-metric-probes'],
            id           : `${me.id}__metric-probes`,
            role         : 'presentation',
            tag          : 'li',
            cn           : [
                {cls: ['neo-code-diff-metric-probe'], id: me.getMetricProbeId(), tag: 'span'},
                {
                    cls: ['neo-code-diff-split-cell', 'neo-code-diff-split-old'],
                    tag: 'div',
                    cn : [
                        {cls: ['neo-code-diff-ln'],              tag: 'span'},
                        {cls: ['neo-code-diff-sign'],            tag: 'span'},
                        {cls: ['neo-code-diff-code-width-probe'], id: me.getCodeWidthProbeId(), tag: 'span'}
                    ]
                }
            ]
        })
    }

    /**
     * Appends the sticky bottom per-side horizontal scrollbar strip in split mode whenever either side overflows.
     * @protected
     */
    appendSplitScrollbars() {
        let me = this;

        if (me.getEffectiveMode() !== 'split' || (!me.isSideOverflowing('old') && !me.isSideOverflowing('new'))) {
            return
        }

        let makeHalf = side => ({
            cls: ['neo-code-diff-split-scrollbar-half', `neo-code-diff-split-scrollbar-${side}`],
            cn : [
                {cls: ['neo-code-diff-split-scrollbar-gutter']},
                {
                    cls       : ['neo-code-diff-hscroll', `neo-code-diff-hscroll-${side}`],
                    data      : {splitSide: side},
                    id        : `${me.id}__split-hscroll-${side}`,
                    scrollLeft: side === 'old' ? me.#splitScrollOld : me.#splitScrollNew,
                    cn        : [{cls: ['neo-code-diff-hscroll-track']}]
                }
            ]
        });

        me.getVdomRoot().cn.push({
            'aria-hidden': true,
            cls          : ['neo-code-diff-split-scrollbars'],
            id           : `${me.id}__split-scrollbars`,
            role         : 'presentation',
            tag          : 'li',
            cn           : [makeHalf('old'), makeHalf('new')]
        })
    }

    /**
     * Executes the scroll, buffered pool commit, and focus move for {@link #jumpToHunk} in order
     * so consecutive keyboard jumps always land on the visible requested header.
     * @param {Object} data
     * @param {Object} data.record      Target hunk Store record
     * @param {Number} data.requestId   Monotonic jump sequence token
     * @param {Number} data.targetIndex Store index of the target hunk row
     * @returns {Promise<void>}
     * @protected
     */
    async applyHunkJump({record, requestId, targetIndex}) {
        let me      = this,
            count   = me.store?.getCount() || 0,
            maxTop  = me.getMaxScrollTop(count),
            nextTop = Math.min(Math.max(0, targetIndex * me.itemHeight), maxTop);

        me.#jumping = true;

        try {
            if (nextTop !== me.scrollTop || targetIndex < me.mountedRange[0] || targetIndex >= me.mountedRange[1]) {
                me.scrollTop      = nextTop;
                me.vdom.scrollTop = nextTop;
                await me.createItems();

                if (me.isDestroyed || requestId !== me.#jumpRequestId) return;

                if (me.mounted && typeof Neo.main?.DomAccess?.scrollTo === 'function') {
                    await Neo.main.DomAccess.scrollTo({
                        direction: 'top',
                        id       : me.id,
                        value    : nextTop,
                        windowId : me.windowId
                    })
                }

                if (me.isDestroyed || requestId !== me.#jumpRequestId) return
            }

            if (me.mounted && typeof Neo.main?.addon?.Navigator?.navigateTo === 'function') {
                let slot = me.recordSlotMap.get(me.toRecordMapKey(me.getRecordId(record)));

                if (slot !== undefined) {
                    await Neo.main.addon.Navigator.navigateTo({
                        data    : {...me.navigator, scrollIntoView: false},
                        target  : me.getSlotId(slot),
                        windowId: me.windowId
                    })
                }
            }
        } finally {
            if (requestId === me.#jumpRequestId) me.#jumping = false
        }
    }

    /**
     * Validates {@link #context} as a non-negative integer.
     * @param {Number} value    Proposed context count
     * @param {Number} oldValue Previous context count
     * @returns {Number}
     * @protected
     */
    beforeSetContext(value, oldValue) {
        return Number.isInteger(value) && value >= 0 ? value : (oldValue ?? 3)
    }

    /**
     * Validates {@link #mode} against {@link #modes}.
     * @param {String} value    Proposed mode
     * @param {String} oldValue Previous mode
     * @returns {String}
     * @protected
     */
    beforeSetMode(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'mode')
    }

    /**
     * Projects the active diff result into flat buffered row records and updates hunk navigation indices.
     * @returns {Object[]}
     * @protected
     */
    buildDiffRows() {
        let me         = this,
            diffResult = me.#diffResult || {lines: [], simplified: false},
            mode       = me.getEffectiveMode();

        me.#hunkRowIndices = [];
        return me.patch ? me.buildPatchRows(diffResult, mode) : me.buildFullTextRows(diffResult, mode)
    }

    /**
     * Groups full-text diff lines into hunks with collapsible unchanged gaps and optional notices.
     * @param {Object} diffResult Result object from {@link #getLines}
     * @param {String} mode       Effective render mode (`'unified'` or `'split'`)
     * @returns {Object[]}
     * @protected
     */
    buildFullTextRows(diffResult, mode) {
        let me      = this,
            lines   = diffResult.lines || [],
            rows    = [],
            ctx     = me.context,
            changes = [],
            i;

        for (i = 0; i < lines.length; i++) {
            lines[i].type !== 'context' && changes.push(i)
        }

        if (changes.length === 0) {
            lines.length > 0 && rows.push({id: 'notice-empty', message: me.t('neo.code.diff.empty'), noticeKind: 'empty', type: 'notice'});
            return rows
        }

        diffResult.simplified && rows.push({id: 'notice-simplified', message: me.t('neo.code.diff.simplified'), noticeKind: 'simplified', type: 'notice'});

        let clusters = [],
            curStart = Math.max(0, changes[0] - ctx),
            curEnd   = Math.min(lines.length, changes[0] + 1 + ctx);

        for (i = 1; i < changes.length; i++) {
            let nextStart = Math.max(0, changes[i] - ctx),
                nextEnd   = Math.min(lines.length, changes[i] + 1 + ctx);

            if (nextStart <= curEnd) curEnd = Math.max(curEnd, nextEnd);
            else { clusters.push({end: curEnd, start: curStart}); curStart = nextStart; curEnd = nextEnd }
        }

        clusters.push({end: curEnd, start: curStart});

        let cursor = 0;

        for (i = 0; i < clusters.length; i++) {
            let cluster = clusters[i],
                gapId   = `gap-${i}`,
                gapLen  = cluster.start - cursor;

            if (gapLen > 0) {
                let exp   = me.#expandedGaps.get(gapId) || {above: 0, below: 0},
                    below = Math.min(gapLen, exp.below),
                    above = Math.min(gapLen - below, exp.above),
                    rem   = gapLen - below - above;

                below > 0 && me.pushSegmentRows(rows, {end: cursor + below, lines, mode, prefix: `${gapId}-b`, start: cursor});
                rem > 0 && rows.push({canExpandAbove: true, canExpandBelow: i > 0, gapId, hiddenCount: rem, id: gapId, type: 'gap'});
                above > 0 && me.pushSegmentRows(rows, {end: cluster.start, lines, mode, prefix: `${gapId}-a`, start: cluster.start - above})
            }

            let hunk = me.computeHunkMeta(lines, {end: cluster.end, index: i, start: cluster.start});

            me.#hunkRowIndices.push(rows.length);
            rows.push({header: hunk.header, hunk, hunkIndex: i, id: `hunk-${i}`, type: 'hunk'});
            me.pushSegmentRows(rows, {end: cluster.end, lines, mode, prefix: `h${i}`, start: cluster.start});
            cursor = cluster.end
        }

        let tailLen = lines.length - cursor;

        if (tailLen > 0) {
            let tailId = `gap-${clusters.length}`,
                exp    = me.#expandedGaps.get(tailId) || {above: 0, below: 0},
                below  = Math.min(tailLen, exp.below),
                rem    = tailLen - below;

            below > 0 && me.pushSegmentRows(rows, {end: cursor + below, lines, mode, prefix: `${tailId}-b`, start: cursor});
            rem > 0 && rows.push({canExpandAbove: false, canExpandBelow: true, gapId: tailId, hiddenCount: rem, id: tailId, type: 'gap'})
        }

        return rows
    }

    /**
     * Builds flat rows directly from parsed patch hunks without expandable context gaps.
     * @param {Object} diffResult Result object from {@link Neo.util.Diff.parsePatch}
     * @param {String} mode       Effective render mode (`'unified'` or `'split'`)
     * @returns {Object[]}
     * @protected
     */
    buildPatchRows(diffResult, mode) {
        let me    = this,
            lines = diffResult.lines || [],
            hunks = diffResult.hunks || [],
            rows  = [];

        if (hunks.length === 0 && lines.length > 0) {
            me.pushSegmentRows(rows, {end: lines.length, lines, mode, prefix: 'p0', start: 0});
            return rows
        }

        for (let i = 0; i < hunks.length; i++) {
            let h    = hunks[i],
                hunk = {header: h.header, index: h.index, newCount: h.newCount, newStart: h.newStart, oldCount: h.oldCount, oldStart: h.oldStart};

            me.#hunkRowIndices.push(rows.length);
            rows.push({header: h.header, hunk, hunkIndex: h.index, id: `hunk-${h.index}`, type: 'hunk'});
            me.pushSegmentRows(rows, {end: h.endIndex, lines, mode, prefix: `p${h.index}`, start: h.startIndex})
        }

        return rows
    }

    /**
     * Recursively walks a Highlight.js emitter AST node, splitting multi-line text segments across `\n`
     * into per-line `{cls, end, start}` token spans.
     * @param {Object|String} node  Current Highlight.js emitter node or text leaf
     * @param {Object}        state Mutable walk state `{col, lineIndex, lines, scopeCls}`
     * @protected
     */
    collectTokenLines(node, state) {
        let me = this;

        if (typeof node === 'string') {
            let parts = node.split('\n');

            for (let i = 0; i < parts.length; i++) {
                let seg = parts[i];

                if (i > 0) { state.lineIndex++; state.col = 0; state.lines[state.lineIndex] = [] }

                if (seg.length > 0) {
                    state.scopeCls && state.lines[state.lineIndex].push({cls: state.scopeCls, end: state.col + seg.length, start: state.col});
                    state.col += seg.length
                }
            }
        } else if (node && Array.isArray(node.children)) {
            let prevCls = state.scopeCls;

            if (node.scope) state.scopeCls = me.scopeToCls(node.scope);
            for (let i = 0; i < node.children.length; i++) me.collectTokenLines(node.children[i], state);
            state.scopeCls = prevCls
        }
    }

    /**
     * Computes per-line syntax token spans for old and new sides using {@link #highlightCode}.
     * @protected
     */
    computeHighlightTokens() {
        let me       = this,
            language = me.language,
            lines    = me.#diffResult?.lines || [];

        if (!language || !HighlightJs.hljs) {
            me.#highlightPending = Boolean(language && !HighlightJs.hljs);
            me.#oldTokens        = null;
            me.#newTokens        = null;
            return
        }

        me.#highlightPending = false;

        if (me.patch) {
            let oldTextLines = [],
                newTextLines = [],
                oldIndexMap  = new Map(),
                newIndexMap  = new Map();

            for (let i = 0; i < lines.length; i++) {
                let line = lines[i];

                if (line.type !== 'add')    { oldIndexMap.set(line, oldTextLines.length); oldTextLines.push(line.text) }
                if (line.type !== 'remove') { newIndexMap.set(line, newTextLines.length); newTextLines.push(line.text) }
            }

            let oldRaw = oldTextLines.length ? me.highlightCode(oldTextLines.join('\n'), language) : null,
                newRaw = newTextLines.length ? me.highlightCode(newTextLines.join('\n'), language) : null;

            me.#oldTokens = oldRaw ? {byLine: oldIndexMap, spans: oldRaw} : null;
            me.#newTokens = newRaw ? {byLine: newIndexMap, spans: newRaw} : null
        } else {
            let oldLines = DiffUtil.splitLines(me.oldText ?? ''),
                newLines = DiffUtil.splitLines(me.newText ?? '');

            me.#oldTokens = oldLines.length ? me.highlightCode(oldLines.map(l => l.text).join('\n'), language) : null;
            me.#newTokens = newLines.length ? me.highlightCode(newLines.map(l => l.text).join('\n'), language) : null
        }
    }

    /**
     * Computes the `@@ -oldStart,oldCount +newStart,newCount @@` metadata for a hunk range.
     * @param {Object[]} lines Diff lines array
     * @param {Object}   range Range descriptor `{end, index, start}`
     * @returns {Object}
     * @protected
     */
    computeHunkMeta(lines, {end, index, start}) {
        let oldStart = 0,
            newStart = 0,
            oldCount = 0,
            newCount = 0,
            i;

        for (i = start; i < end; i++) {
            let line = lines[i];

            if (line.type !== 'add')    { if (oldCount === 0) oldStart = line.oldNumber; oldCount++ }
            if (line.type !== 'remove') { if (newCount === 0) newStart = line.newNumber; newCount++ }
        }

        if (oldCount === 0) {
            for (i = start - 1; i >= 0; i--) { if (lines[i].oldNumber !== null) { oldStart = lines[i].oldNumber; break } }
        }

        if (newCount === 0) {
            for (i = start - 1; i >= 0; i--) { if (lines[i].newNumber !== null) { newStart = lines[i].newNumber; break } }
        }

        return {header: `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`, index, newCount, newStart, oldCount, oldStart}
    }

    /**
     * Builds the pure VDOM payload for a collapsible unchanged-context gap row.
     * @param {Object} record Gap row record
     * @returns {Object}
     * @protected
     */
    createGapContent(record) {
        let me      = this,
            count   = record.hiddenCount,
            step    = Math.min(expandStep, count),
            buttons = [];

        if (count <= expandStep || (!record.canExpandAbove && !record.canExpandBelow)) {
            buttons.push({tag: 'button', cls: ['neo-code-diff-gap-btn'], data: {gapDirection: 'all', gapId: record.gapId}, text: me.t('neo.code.diff.expandAll', {count}), type: 'button'})
        } else {
            record.canExpandBelow && buttons.push({tag: 'button', cls: ['neo-code-diff-gap-btn'], data: {gapDirection: 'down', gapId: record.gapId}, text: me.t('neo.code.diff.expandBelow', {count: step}), type: 'button'});
            record.canExpandAbove && buttons.push({tag: 'button', cls: ['neo-code-diff-gap-btn'], data: {gapDirection: 'up', gapId: record.gapId}, text: me.t('neo.code.diff.expandAbove', {count: step}), type: 'button'})
        }

        return {cls: ['neo-code-diff-row', 'neo-code-diff-gap'], cn: [{cls: ['neo-code-diff-gap-controls'], cn: buttons}]}
    }

    /**
     * Builds the pure VDOM payload for a hunk header row and its optional {@link #hunkActions} buttons.
     * @param {Object} record Hunk row record
     * @returns {Object}
     * @protected
     */
    createHunkContent(record) {
        let me      = this,
            actions = Array.isArray(me.hunkActions) ? me.hunkActions : [],
            cn      = [{tag: 'span', cls: ['neo-code-diff-hunk-header'], text: record.header}];

        if (actions.length > 0) {
            let btns = actions.map((entry, i) => {
                let btnCn   = [],
                    btnNode = {tag: 'button', cls: ['neo-code-diff-hunk-action'], data: {hunkActionIndex: String(i), hunkIndex: String(record.hunkIndex)}, type: 'button'};

                if (entry.ariaLabel) btnNode['aria-label'] = entry.ariaLabel;
                if (entry.iconCls)   btnCn.push({tag: 'span', 'aria-hidden': true, cls: ['neo-code-diff-hunk-action-icon', ...String(entry.iconCls).split(/\s+/).filter(Boolean)]});
                if (entry.text)      btnCn.push({tag: 'span', cls: ['neo-code-diff-hunk-action-text'], text: entry.text});
                btnNode.cn = btnCn;
                return btnNode
            });

            cn.push({cls: ['neo-code-diff-hunk-actions'], cn: btns})
        }

        return {'aria-label': me.t('neo.code.diff.hunk', {index: record.hunkIndex + 1}), cls: ['neo-code-diff-row', 'neo-code-diff-hunk'], cn}
    }

    /**
     * Renders one diff row as a pure VDOM object (never raw HTML strings).
     * Subclasses may override this seam to customize row presentation.
     * @param {Object} record Diff row record
     * @returns {Object}
     */
    createItemContent(record) {
        let me = this;

        if (record.type === 'hunk')   return me.createHunkContent(record);
        if (record.type === 'gap')    return me.createGapContent(record);
        if (record.type === 'notice') {
            return {cls: ['neo-code-diff-row', 'neo-code-diff-notice', `neo-code-diff-notice-${record.noticeKind}`], cn: [{tag: 'span', cls: ['neo-code-diff-notice-text'], text: record.message}]}
        }
        if (record.type === 'split') {
            return {cls: ['neo-code-diff-row', 'neo-code-diff-split-row'], cn: [me.createSplitCell(record.left, 'old'), me.createSplitCell(record.right, 'new')]}
        }

        let line = record.line;
        return {cls: ['neo-code-diff-row', 'neo-code-diff-unified-row', `neo-code-diff-line-${line.type}`], cn: me.createLineSideNodes(line, {side: line.type === 'remove' ? 'old' : 'new', unified: true})}
    }

    /**
     * Extends buffered pool rendering to append the sticky split-mode horizontal scrollbar strip
     * whenever either split side overflows the viewport.
     * @param {Boolean} [silent=false]
     * @returns {Promise<*>}
     */
    createItems(silent=false) {
        let me = this;

        if (!me.store || !Number.isFinite(me.itemHeight) || me.itemHeight <= 0) {
            return Promise.resolve()
        }

        let focusState = me.captureItemFocusState();

        super.createItems(true);
        me.appendSplitScrollbars();
        me.appendMetricProbe();

        if (silent) return Promise.resolve();

        return me.promiseUpdate().then(data => {
            me.restoreItemFocus(focusState);
            me.syncProbeObservers(true);
            me.fire('createItems');
            return data
        })
    }

    /**
     * Builds the VDOM child nodes for a unified row or one half of a split row, including non-selectable
     * gutters, sign, assistive label, syntax/word-diff code spans, and EOL/EOF badges.
     * @param {Object} line    Diff line entry
     * @param {Object} options Display options `{side, unified}`
     * @returns {Object[]}
     * @protected
     */
    createLineSideNodes(line, {side, unified}) {
        let me     = this,
            sign   = line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' ',
            srKey  = line.type === 'add' ? 'neo.code.diff.added' : line.type === 'remove' ? 'neo.code.diff.removed' : 'neo.code.diff.context',
            nodes  = [],
            badges = [];

        if (unified) {
            nodes.push(
                {tag: 'span', 'aria-hidden': true, cls: ['neo-code-diff-ln', 'neo-code-diff-ln-old'], text: line.oldNumber !== null ? String(line.oldNumber) : ''},
                {tag: 'span', 'aria-hidden': true, cls: ['neo-code-diff-ln', 'neo-code-diff-ln-new'], text: line.newNumber !== null ? String(line.newNumber) : ''}
            )
        } else {
            let num = side === 'old' ? line.oldNumber : line.newNumber;
            nodes.push({tag: 'span', 'aria-hidden': true, cls: ['neo-code-diff-ln'], text: num !== null ? String(num) : ''})
        }

        nodes.push({tag: 'span', 'aria-hidden': true, cls: ['neo-code-diff-sign'], text: sign});
        line.type !== 'context' && nodes.push({tag: 'span', cls: ['neo-code-diff-sr-only'], text: `${me.t(srKey)} `});

        if (line.eolChanged && line.eol && eolLabels[line.eol]) {
            let eolLabel = eolLabels[line.eol];
            badges.push({tag: 'span', 'aria-label': `${me.t('neo.code.diff.eolChanged')}: ${eolLabel}`, cls: ['neo-code-diff-badge', 'neo-code-diff-eol-badge'], text: eolLabel, title: me.t('neo.code.diff.eolChanged')})
        }

        if (line.noNewline) {
            let noNewlineText = me.t('neo.code.diff.noNewline');
            badges.push({tag: 'span', 'aria-label': noNewlineText, cls: ['neo-code-diff-badge', 'neo-code-diff-eof-badge'], text: noNewlineText, title: noNewlineText})
        }

        let codeNodes = me.renderCodeNodes(line, me.getLineTokens(line, side));

        if (unified) {
            nodes.push({tag: 'code', cls: ['neo-code-diff-code'], cn: codeNodes}, ...badges)
        } else {
            let cols     = me.measureLineCols(line),
                scrollX  = side === 'old' ? me.#splitScrollOld : me.#splitScrollNew,
                wrapCls  = ['neo-code-diff-code-wrap'],
                codeNode = {
                    cls       : ['neo-code-diff-code'],
                    cn        : [{cls: ['neo-code-diff-code-track'], cn: [...codeNodes, ...badges], tag: 'span'}],
                    data      : {splitSide: side},
                    scrollLeft: scrollX,
                    tag       : 'code'
                };

            if (scrollX > 2 && cols > 0) wrapCls.push('neo-code-diff-cut-start');
            if (me.isLineCutEnd(cols, scrollX)) wrapCls.push('neo-code-diff-cut-end');

            nodes.push({cls: wrapCls, cn: [codeNode], data: {lineCols: String(cols)}})
        }

        return nodes
    }

    /**
     * Stamps stable slot-owned IDs onto split-mode `<code>` scrollers so synchronized horizontal
     * scrolling skips the actively scrolling element without emitting a backward delta.
     * @param {Object} item `{record, logicalIndex, poolIndex}`
     * @returns {Object}
     * @protected
     */
    createPooledItem(item) {
        let me   = this,
            node = super.createPooledItem(item);

        if (item.record?.type === 'split' && Array.isArray(node.cn)) {
            for (let i = 0; i < node.cn.length; i++) {
                let code = node.cn[i]?.cn?.find(n => n.cls?.includes('neo-code-diff-code-wrap'))?.cn?.[0];

                if (code?.data?.splitSide) {
                    code.id = `${me.id}__slot-${item.poolIndex}-${code.data.splitSide}-code`
                }
            }
        }

        return node
    }

    /**
     * Builds one side cell (`old` or `new`) inside a single split-mode row.
     * @param {Object|null} line Diff line entry for this side, or null for a padding cell
     * @param {String}      side `'old'` or `'new'`
     * @returns {Object}
     * @protected
     */
    createSplitCell(line, side) {
        if (!line) {
            return {'aria-hidden': true, cls: ['neo-code-diff-split-cell', `neo-code-diff-split-${side}`, 'neo-code-diff-line-empty']}
        }

        return {cls: ['neo-code-diff-split-cell', `neo-code-diff-split-${side}`, `neo-code-diff-line-${line.type}`], cn: this.createLineSideNodes(line, {side, unified: false})}
    }

    /**
     * Cancels pending highlight loads and clears gap state before parent teardown.
     * @param {...*} args Arguments forwarded to `super.destroy`
     */
    destroy(...args) {
        let me = this;

        me.#highlightRequestId++;
        me.#jumpRequestId++;
        me.#jumping = false;
        me.syncProbeObservers(false);
        me.#expandedGaps.clear();
        me.#diffResult = null;
        me.#oldTokens  = null;
        me.#newTokens  = null;
        super.destroy(...args)
    }

    /**
     * Reveals up to 20 hidden unchanged lines inside a collapsed context gap, or all hidden lines
     * when `direction` is `'all'`. Disabled (returns `false`) while rendering a {@link #patch}.
     * @param {String} gapId             Identifier of the gap row to expand
     * @param {String} [direction='all'] `'up'` (above next hunk), `'down'` (below prior hunk), or `'all'`
     * @returns {Boolean}
     */
    expandGap(gapId, direction='all') {
        let me = this;

        if (me.patch || !gapId) return false;

        let current = me.#expandedGaps.get(gapId) || {above: 0, below: 0},
            next    = direction === 'all'
                ? {above: current.above, below: Infinity}
                : {above: current.above + (direction === 'up' ? expandStep : 0), below: current.below + (direction === 'up' ? 0 : expandStep)};

        me.#expandedGaps.set(gapId, next);
        me.rebuildRows();
        return true
    }

    /**
     * Returns the DOM id of the split-mode code viewport width probe node.
     * @returns {String}
     * @protected
     */
    getCodeWidthProbeId() {
        return `${this.id}__code-width-probe`
    }

    /**
     * Returns the layout mode currently painted (`'unified'` when viewport width is below 700 px).
     * @returns {String}
     */
    getEffectiveMode() {
        let me = this;

        return me.mode === 'split' && (me.viewportWidth === null || me.viewportWidth >= narrowBreakpoint) ? 'split' : 'unified'
    }

    /**
     * Resolves cached syntax token spans for a single diff line on the requested side.
     * @param {Object} line Diff line entry
     * @param {String} side `'old'` or `'new'`
     * @returns {Object[]|null}
     * @protected
     */
    getLineTokens(line, side) {
        let tokens = side === 'old' ? this.#oldTokens : this.#newTokens;

        if (!tokens) return null;
        if (Array.isArray(tokens)) {
            let lineNum = side === 'old' ? line.oldNumber : line.newNumber;
            return lineNum ? (tokens[lineNum - 1] || null) : null
        }

        let idx = tokens.byLine.get(line);
        return idx !== undefined ? (tokens.spans[idx] || null) : null
    }

    /**
     * Computes the structured diff result for the current inputs.
     * Subclasses override this seam to plug in a custom comparison strategy.
     * @returns {{lines: Object[], simplified: Boolean}}
     */
    getLines() {
        let me = this;

        return me.patch ? DiffUtil.parsePatch(me.patch) : DiffUtil.compare(me.oldText ?? '', me.newText ?? '')
    }

    /**
     * Returns the DOM id of the `100ch` font-metric probe node.
     * @returns {String}
     * @protected
     */
    getMetricProbeId() {
        return `${this.id}__metric-probe`
    }

    /**
     * Returns the last measured pixel width of one split-mode code cell viewport.
     * @returns {Number}
     * @protected
     */
    getSplitCodeWidth() {
        return this.#splitCodeWidth
    }

    /**
     * Returns the full text of the `'old'` or `'new'` side when comparing {@link #oldText} and
     * {@link #newText} (including rows outside the mounted buffer), or the supplied patch fragments
     * for that side when rendering {@link #patch}.
     * @param {String} side `'old'` or `'new'`
     * @returns {String}
     */
    getText(side) {
        let me = this;

        if (!me.patch) return side === 'old' ? String(me.oldText ?? '') : String(me.newText ?? '');

        let lines = me.#diffResult?.lines || [],
            skip  = side === 'old' ? 'add' : 'remove',
            out   = [];

        for (let i = 0; i < lines.length; i++) {
            lines[i].type !== skip && out.push(lines[i].text + lines[i].eol)
        }

        return out.join('')
    }

    /**
     * Returns true when a batched `set()` still carries another changed comparison or language config.
     * @returns {Boolean}
     * @protected
     */
    hasPendingCompare() {
        let me     = this,
            symbol = me[configSymbol];

        return Boolean(symbol && comparedConfigs.some(name => Object.hasOwn(symbol, name) && symbol[name] !== me[`_${name}`]))
    }

    /**
     * Tokenizes whole-file source text into per-line Highlight.js token spans using `_emitter.rootNode`
     * (never `.value` HTML). Subclasses may override this seam to supply another highlighter.
     * @param {String} text     Whole-file text joined with `\n`
     * @param {String} language Language identifier
     * @returns {Array<Object[]>|null}
     */
    highlightCode(text, language) {
        let hljs = HighlightJs.hljs;

        if (!text || !language || !hljs?.getLanguage?.(language)) return null;

        let emitter  = hljs.highlight(text, {ignoreIllegals: true, language})?._emitter,
            rootNode = emitter?.root ?? emitter?.rootNode;
        if (!rootNode) return null;

        let state = {col: 0, lineIndex: 0, lines: [[]], scopeCls: null};
        this.collectTokenLines(rootNode, state);
        return state.lines
    }

    /**
     * Returns true when a split-mode line of `cols` visual columns extends past the visible cell edge.
     * @param {Number} cols    Visual column length from {@link #measureLineCols}
     * @param {Number} scrollX Current horizontal scroll offset for the side in pixels
     * @returns {Boolean}
     * @protected
     */
    isLineCutEnd(cols, scrollX) {
        let me        = this,
            codeWidth = me.getSplitCodeWidth();

        return codeWidth > 0 && me.#charWidth > 0 && cols * me.#charWidth + me.#codePaddingLeft > scrollX + codeWidth + 1
    }

    /**
     * Returns true when the widest line on a split side exceeds its visible code cell width.
     * @param {String} side `'old'` or `'new'`
     * @returns {Boolean}
     * @protected
     */
    isSideOverflowing(side) {
        let me        = this,
            codeWidth = me.getSplitCodeWidth(),
            maxCols   = side === 'old' ? me.#maxSplitOldCols : me.#maxSplitNewCols;

        return codeWidth > 0 && me.#charWidth > 0 && maxCols * me.#charWidth + me.#codePadding > codeWidth + 1
    }

    /**
     * Scrolls to and focuses a hunk row by logical store index, awaiting buffered pool delivery
     * before moving DOM focus so consecutive keyboard jumps always land on the visible header.
     * @param {Number} targetIndex Store index of the target hunk row
     * @returns {Number}
     * @protected
     */
    jumpToHunk(targetIndex) {
        let me     = this,
            record = me.store?.getAt(targetIndex);

        if (!record) return -1;

        let requestId = ++me.#jumpRequestId;

        me._focusIndex = targetIndex;
        me.applyHunkJump({record, requestId, targetIndex});
        return targetIndex
    }

    /**
     * Computes visual monospace column width for a diff line (4-column tabs, wide glyphs, and badges).
     * @param {Object|null} line Diff line entry
     * @returns {Number}
     * @protected
     */
    measureLineCols(line) {
        if (!line) return 0;

        let text = line.text || '',
            cols = 0;

        for (let i = 0; i < text.length; i++) {
            let code = text.charCodeAt(i);

            if (code === 9) {
                cols = (Math.floor(cols / 4) + 1) * 4
            } else if (code >= 0xD800 && code <= 0xDBFF && i + 1 < text.length) {
                cols += 2;
                i++
            } else {
                cols += code > 0x2E7F ? 2 : 1
            }
        }

        if (line.eolChanged && line.eol && eolLabels[line.eol]) cols += 7;
        if (line.noNewline) cols += 28;
        return cols
    }

    /**
     * Jumps focus and scroll position to the next change hunk (wrapping to the first hunk after the last).
     * @param {Number} [fromIndex] Optional reference row index; defaults to {@link #focusIndex}
     * @returns {Number} Target store row index, or `-1` when no hunks exist
     */
    nextHunk(fromIndex) {
        return this.stepHunk(1, fromIndex)
    }

    /**
     * Handles hunk action button clicks and context-gap expansion clicks before delegating to `super.onClick`.
     * @param {Object} data Serialized DOM click event payload
     */
    onClick(data) {
        let me   = this,
            path = data?.path || [];

        for (let i = 0; i < path.length; i++) {
            let ds = path[i]?.data;

            if (ds?.hunkActionIndex !== undefined) {
                let action = me.hunkActions?.[Number(ds.hunkActionIndex)],
                    record = me.store?.get(`hunk-${Number(ds.hunkIndex)}`);

                if (action && record) {
                    /**
                     * Fires when a button declared in {@link #hunkActions} is clicked.
                     * @event hunkAction
                     * @param {Object}        data
                     * @param {Object}        data.action    The clicked entry from `hunkActions`
                     * @param {Neo.code.Diff} data.component This diff component instance
                     * @param {Object}        data.hunk      Hunk coordinates `{oldStart, oldCount, newStart, newCount, header, index}`
                     * @param {Number}        data.hunkIndex Zero-based index of the hunk
                     */
                    me.fire('hunkAction', {action, component: me, hunk: record.hunk, hunkIndex: record.hunkIndex})
                }
                return
            }

            if (ds?.gapId) {
                me.expandGap(ds.gapId, ds.gapDirection || 'all');
                return
            }
        }

        super.onClick(data)
    }

    /**
     * Computes initial diff rows and syncs layout mode classes once constructed.
     * @protected
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.syncModeCls();
        me.refreshDiff()
    }

    /**
     * Handles keyboard hunk jumping (`F7`, `Shift+F7`, `Alt+ArrowDown`, `Alt+ArrowUp`) while preserving
     * row arrow navigation and native copy shortcuts.
     * @param {Object} data Serialized DOM keydown event payload
     * @protected
     */
    onKeyDown(data) {
        let me     = this,
            key    = data?.key,
            isNext = (key === 'F7' && !data.shiftKey) || (key === 'ArrowDown' && data.altKey),
            isPrev = (key === 'F7' && data.shiftKey) || (key === 'ArrowUp' && data.altKey);

        if (!isNext && !isPrev) return;

        let fromIndex;

        if (!me.#jumping) {
            let path = data.path || [];

            for (let i = 0; i < path.length; i++) {
                let recordId = me.getItemRecordId(path[i]),
                    record   = recordId !== null ? me.store?.get(recordId) : null,
                    idx      = record ? me.store.indexOf(record) : -1;

                if (idx >= 0) { fromIndex = idx; break }
            }
        }

        isNext ? me.nextHunk(fromIndex) : me.previousHunk(fromIndex)
    }

    /**
     * Redraws localized labels and badges when the active locale changes.
     * @param {Object} payload Locale change payload
     * @protected
     */
    onLocaleChange(payload) {
        let me = this;

        super.onLocaleChange(payload);
        me.isConstructed && !me.isDestroying && !me.isDestroyed && me.rebuildRows()
    }

    /**
     * Tracks live `100ch` font-metric and split code-width probe deliveries alongside viewport resizing
     * so cut-line marks, scrollbars, and the 700 px unified fallback stay accurate without pixel constants.
     * @param {Object} data Resize payload
     * @protected
     */
    onResize(data) {
        let me = this;

        if (data?.id === me.getMetricProbeId()) {
            let contentWidth = Number(data?.contentBoxSize?.inlineSize ?? data?.contentRect?.width),
                borderWidth  = Number(data?.borderBoxSize?.inlineSize ?? data?.rect?.width),
                paddingLeft  = Number(data?.contentRect?.x ?? data?.contentRect?.left);

            // Probe uses `box-sizing: border-box; width: 100ch` so font-size, font-family, zoom,
            // AND padding-inline changes all resize the observed content box.
            if (Number.isFinite(borderWidth) && borderWidth > 0) {
                let nextCharWidth   = borderWidth / 100,
                    nextCodePadding = Number.isFinite(contentWidth) && borderWidth >= contentWidth ? borderWidth - contentWidth : 0,
                    nextPaddingLeft = Number.isFinite(paddingLeft) && paddingLeft >= 0 ? paddingLeft : nextCodePadding / 2,
                    changed         = Math.abs(nextCharWidth - me.#charWidth) > 0.005 ||
                                      Math.abs(nextCodePadding - me.#codePadding) > 0.05 ||
                                      Math.abs(nextPaddingLeft - me.#codePaddingLeft) > 0.05;

                me.#charWidth       = nextCharWidth;
                me.#codePadding     = nextCodePadding;
                me.#codePaddingLeft = nextPaddingLeft;

                changed && me.getEffectiveMode() === 'split' && me.createItems()
            }
            return
        }

        if (data?.id === me.getCodeWidthProbeId()) {
            let width = Number(data?.contentBoxSize?.inlineSize ?? data?.contentRect?.width ?? data?.rect?.width);

            if (Number.isFinite(width) && width > 0 && Math.abs(width - me.#splitCodeWidth) > 0.5) {
                me.#splitCodeWidth = width;
                me.getEffectiveMode() === 'split' && me.createItems()
            }
            return
        }

        let width = Number(data?.rect?.width ?? data?.contentRect?.width ?? data?.width),
            prev  = me.getEffectiveMode();

        super.onResize(data);

        if (Number.isFinite(width) && width > 0 && width !== me.viewportWidth) {
            me.viewportWidth = width;

            if (me.getEffectiveMode() !== prev) {
                me.#splitScrollOld = 0;
                me.#splitScrollNew = 0;
                me.#splitCodeWidth = 0;
                me.syncModeCls();
                me.rebuildRows()
            } else if (me.getEffectiveMode() === 'split') {
                me.createItems()
            }
        }
    }

    /**
     * Suppresses transient scroll-capture echoes while a programmatic hunk jump is settling,
     * and synchronizes horizontal scrolling across every row of the active split side.
     * @param {Object} data Serialized DOM scroll event payload
     */
    onScrollCapture(data) {
        if (this.#jumping) return;

        let me   = this,
            side = data?.target?.data?.splitSide;

        if (side === 'old' || side === 'new') {
            super.onScrollCapture(data);
            me.syncSplitScroll({
                clientWidth: Number(data.clientWidth) || 0,
                scrollLeft : Number(data.scrollLeft) || 0,
                side,
                sourceId   : data.target.id
            });
            return
        }

        super.onScrollCapture(data)
    }

    /**
     * Jumps focus and scroll position to the previous change hunk (wrapping to the last hunk before the first).
     * @param {Number} [fromIndex] Optional reference row index; defaults to {@link #focusIndex}
     * @returns {Number} Target store row index, or `-1` when no hunks exist
     */
    previousHunk(fromIndex) {
        return this.stepHunk(-1, fromIndex)
    }

    /**
     * Appends unified or paired split rows for a slice of diff lines.
     * @param {Object[]} rows    Target row array
     * @param {Object}   segment Segment options `{end, lines, mode, prefix, start}`
     * @protected
     */
    pushSegmentRows(rows, {end, lines, mode, prefix, start}) {
        let i = start;

        if (mode === 'unified') {
            for (; i < end; i++) rows.push({id: `${prefix}-u-${i}`, line: lines[i], type: 'line'});
            return
        }

        while (i < end) {
            let line = lines[i];

            if (line.type === 'context') {
                rows.push({id: `${prefix}-s-${i}`, left: line, right: line, type: 'split'});
                i++
            } else if (line.type === 'remove') {
                let remStart = i;
                while (i < end && lines[i].type === 'remove') i++;
                let remEnd   = i,
                    addStart = i;
                while (i < end && lines[i].type === 'add') i++;
                let count = Math.max(remEnd - remStart, i - addStart);

                for (let p = 0; p < count; p++) {
                    rows.push({
                        id   : `${prefix}-s-${remStart}-${p}`,
                        left : remStart + p < remEnd ? lines[remStart + p] : null,
                        right: addStart + p < i ? lines[addStart + p] : null,
                        type : 'split'
                    })
                }
            } else {
                rows.push({id: `${prefix}-s-${i}`, left: null, right: line, type: 'split'});
                i++
            }
        }
    }

    /**
     * Rebuilds the Store rows from the cached diff result without re-running Myers diffing,
     * publishing the widest visual line extents as CSS custom properties on the list root.
     * @protected
     */
    rebuildRows() {
        let me   = this,
            rows = me.buildDiffRows(),
            mode = me.getEffectiveMode(),
            uMax = 0,
            oMax = 0,
            nMax = 0;

        for (let i = 0; i < rows.length; i++) {
            let row = rows[i];

            if (row.type === 'line') {
                let cols = me.measureLineCols(row.line);
                if (cols > uMax) uMax = cols
            } else if (row.type === 'split') {
                let lCols = me.measureLineCols(row.left),
                    rCols = me.measureLineCols(row.right);
                if (lCols > oMax) oMax = lCols;
                if (rCols > nMax) nMax = rCols
            }
        }

        me.#maxUnifiedCols  = uMax;
        me.#maxSplitOldCols = oMax;
        me.#maxSplitNewCols = nMax;
        me.syncContentWidths(mode);

        if (me.store) me.store.data = rows
    }

    /**
     * Recomputes the diff via {@link #getLines}, refreshes syntax tokens, and reloads Store rows.
     * @protected
     */
    refreshDiff() {
        let me = this;

        me.#textsChanged   = false;
        me.#splitScrollOld = 0;
        me.#splitScrollNew = 0;
        me.#expandedGaps.clear();
        me.#diffResult = me.getLines();
        me.computeHighlightTokens();
        me.rebuildRows();
        me.#highlightPending && me.mounted && me.syncHighlighting()
    }

    /**
     * Compares and colors once when one `set()` updates several comparison or language configs:
     * the last changed config in the batch performs the work.
     * @protected
     */
    refreshOnce() {
        let me = this;

        if (!me.isConstructed || me.hasPendingCompare()) return;

        me.#textsChanged ? me.refreshDiff() : me.syncHighlighting()
    }

    /**
     * Intersects syntax token spans with intra-line word change intervals into pure VDOM nodes.
     * @param {Object}        line   Diff line entry carrying `text` and `changes`
     * @param {Object[]|null} tokens Sorted non-overlapping syntax token spans for this line
     * @returns {Object[]}
     * @protected
     */
    renderCodeNodes(line, tokens) {
        let text    = line.text || '',
            changes = line.changes || [],
            tokList = tokens || [],
            len     = text.length;

        if (len === 0 || (tokList.length === 0 && changes.length === 0)) return [{vtype: 'text', text}];

        let nodes = [],
            pos   = 0,
            tIdx  = 0,
            cIdx  = 0;

        while (pos < len) {
            while (tIdx < tokList.length && tokList[tIdx].end <= pos) tIdx++;
            while (cIdx < changes.length && changes[cIdx].end <= pos) cIdx++;

            let tok      = tokList[tIdx],
                chg      = changes[cIdx],
                inTok    = Boolean(tok && tok.start <= pos && pos < tok.end),
                inChg    = Boolean(chg && chg.start <= pos && pos < chg.end),
                nextStop = Math.min(
                    len,
                    inTok ? tok.end : (tok ? tok.start : len),
                    inChg ? chg.end : (chg ? chg.start : len)
                ),
                slice    = text.slice(pos, nextStop);

            if (inTok || inChg) {
                let cls = inTok ? [...tok.cls] : [];
                inChg && cls.push('neo-code-diff-word-change');
                nodes.push({tag: 'span', cls, text: slice})
            } else {
                nodes.push({vtype: 'text', text: slice})
            }

            pos = nextStop
        }

        return nodes
    }

    /**
     * Converts a Highlight.js dotted scope string (e.g. `'title.class.inherited'`) into its CSS class list.
     * @param {String} scope Highlight.js scope name
     * @returns {String[]}
     * @protected
     */
    scopeToCls(scope) {
        let parts = String(scope).split('.'),
            cls   = [`hljs-${parts[0]}`];

        for (let i = 1; i < parts.length; i++) cls.push(`${parts[i]}${'_'.repeat(i)}`);
        return cls
    }

    /**
     * Steps forward (`direction > 0`) or backward (`direction < 0`) to the next change hunk with wrap-around.
     * @param {Number} direction   `1` for next hunk, `-1` for previous hunk
     * @param {Number} [fromIndex] Optional reference row index
     * @returns {Number}
     * @protected
     */
    stepHunk(direction, fromIndex) {
        let me      = this,
            indices = me.#hunkRowIndices;

        if (indices.length === 0) return -1;

        let current = Number.isInteger(fromIndex)
            ? fromIndex
            : Neo.isNumber(me.focusIndex)
                ? me.focusIndex
                : me.focusIndex ? me.store.indexOf(me.focusIndex) : (direction > 0 ? -1 : Infinity);

        if (direction > 0) {
            for (let i = 0; i < indices.length; i++) {
                if (indices[i] > current) return me.jumpToHunk(indices[i])
            }
            return me.jumpToHunk(indices[0])
        }

        for (let i = indices.length - 1; i >= 0; i--) {
            if (indices[i] < current) return me.jumpToHunk(indices[i])
        }

        return me.jumpToHunk(indices[indices.length - 1])
    }

    /**
     * Keeps root CSS custom properties aligned with the widest row across the full diff so
     * horizontal scroll extents hold steady across virtualized row recycling.
     * @param {String} mode Effective layout mode (`'unified'` or `'split'`)
     * @protected
     */
    syncContentWidths(mode) {
        let me    = this,
            style = me.style ? {...me.style} : {};

        if (mode === 'unified') {
            style['--neo-code-diff-unified-width']   = me.#maxUnifiedCols > 0
                ? `calc(var(--neo-code-diff-ln-width) * 2 + var(--neo-code-diff-sign-width) + var(--neo-code-diff-code-padding-inline) * 2 + ${me.#maxUnifiedCols + 4}ch)`
                : null;
            style['--neo-code-diff-split-old-width'] = null;
            style['--neo-code-diff-split-new-width'] = null
        } else {
            style['--neo-code-diff-unified-width']   = null;
            style['--neo-code-diff-split-old-width'] = me.#maxSplitOldCols > 0
                ? `calc(${me.#maxSplitOldCols + 4}ch + var(--neo-code-diff-code-padding-inline) * 2)`
                : null;
            style['--neo-code-diff-split-new-width'] = me.#maxSplitNewCols > 0
                ? `calc(${me.#maxSplitNewCols + 4}ch + var(--neo-code-diff-code-padding-inline) * 2)`
                : null
        }

        me.style = style
    }

    /**
     * Ensures Highlight.js is loaded when {@link #language} is set, recomputes token spans, and repaints rows.
     * @returns {Promise<void>}
     */
    async syncHighlighting() {
        let me        = this,
            requestId = ++me.#highlightRequestId;

        if (!me.language) {
            me.#oldTokens = null;
            me.#newTokens = null;
            me.createItems();
            return
        }

        if (!HighlightJs.hljs) {
            try { await HighlightJs.load() } catch { return }
            if (me.isDestroyed || requestId !== me.#highlightRequestId) return
        }

        me.computeHighlightTokens();
        me.createItems()
    }

    /**
     * Keeps root layout modifier classes aligned with {@link #getEffectiveMode}.
     * @protected
     */
    syncModeCls() {
        let me      = this,
            isSplit = me.getEffectiveMode() === 'split',
            {cls}   = me;

        NeoArray.toggle(cls, 'neo-code-diff-split', isSplit);
        NeoArray.toggle(cls, 'neo-code-diff-unified', !isSplit);
        me.cls = cls
    }

    /**
     * Registers or unregisters the split-mode font-metric and code-width probes with the main-thread
     * `ResizeObserver` addon, skipping redundant calls when the desired target set is unchanged.
     * @param {Boolean} active Whether observers should be attached
     * @returns {Promise<void>}
     * @protected
     */
    async syncProbeObservers(active) {
        let me             = this,
            {id, windowId} = me,
            desired        = active && me.mounted && !me.isDestroyed && !me.isDestroying && me.getEffectiveMode() === 'split'
                ? [me.getMetricProbeId(), me.getCodeWidthProbeId()]
                : [],
            observed    = me.#observedProbeIds,
            toAdd       = desired.filter(targetId => !observed.has(targetId)),
            toRemove    = [...observed].filter(targetId => !desired.includes(targetId));

        if (!toAdd.length && !toRemove.length) return;

        let ResizeObserver;

        try {
            ResizeObserver = await Neo.currentWorker?.getAddon?.('ResizeObserver', windowId)
        } catch {
            return
        }

        if (!ResizeObserver) return;

        for (let i = 0; i < toRemove.length; i++) {
            let targetId = toRemove[i];
            observed.delete(targetId);
            ResizeObserver.unregister({componentId: id, id: targetId, windowId})
        }

        if (!active || !me.mounted || me.isDestroyed || me.isDestroying || me.getEffectiveMode() !== 'split') return;

        for (let i = 0; i < toAdd.length; i++) {
            let targetId = toAdd[i];
            if (!observed.has(targetId)) {
                observed.add(targetId);
                ResizeObserver.register({componentId: id, id: targetId, windowId})
            }
        }
    }

    /**
     * Synchronizes horizontal scroll offset and cut-line indicators across every mounted row
     * and the bottom scrollbar track for one split side without snapping the actively scrolling node.
     * @param {Object} data
     * @param {Number} data.clientWidth Observed code viewport clientWidth in pixels
     * @param {Number} data.scrollLeft  Observed scrollLeft in pixels
     * @param {String} data.side        `'old'` or `'new'`
     * @param {String} data.sourceId    DOM id of the element that initiated the scroll
     * @protected
     */
    syncSplitScroll({clientWidth, scrollLeft, side, sourceId}) {
        let me   = this,
            prev = side === 'old' ? me.#splitScrollOld : me.#splitScrollNew;

        if (clientWidth > 0) me.#splitCodeWidth = clientWidth;
        if (Math.abs(scrollLeft - prev) < 0.5) return;

        if (side === 'old') me.#splitScrollOld = scrollLeft;
        else me.#splitScrollNew = scrollLeft;

        let cellIdx = side === 'old' ? 0 : 1,
            cn      = me.getVdomRoot()?.cn || [];

        for (let i = 0; i < cn.length; i++) {
            let item = cn[i];

            if (item?.cls?.includes('neo-code-diff-split-scrollbars')) {
                let hscroll = item.cn?.[cellIdx]?.cn?.[1];
                if (hscroll && hscroll.id !== sourceId) hscroll.scrollLeft = scrollLeft;
                continue
            }

            if (!item?.cls?.includes('neo-code-diff-split-row')) continue;

            let cell = item.cn?.[cellIdx],
                wrap = cell?.cn?.find(n => n.cls?.includes('neo-code-diff-code-wrap')),
                code = wrap?.cn?.[0];

            if (!wrap || !code) continue;

            if (code.id !== sourceId) code.scrollLeft = scrollLeft;

            let cols = Number(wrap.data?.lineCols) || 0;
            NeoArray.toggle(wrap.cls, 'neo-code-diff-cut-start', scrollLeft > 2 && cols > 0);
            NeoArray.toggle(wrap.cls, 'neo-code-diff-cut-end',   me.isLineCutEnd(cols, scrollLeft))
        }

        me.update()
    }
}

Catalog.registerDefaults(Diff.i18n, 'Neo.code.Diff');
export default Neo.setupClass(Diff);
