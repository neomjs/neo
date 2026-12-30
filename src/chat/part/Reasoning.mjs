import Catalog                   from '../../localization/Catalog.mjs';
import Component                 from '../../component/Base.mjs';
import Container                 from '../../container/Base.mjs';
import {isDescriptor, mergeFrom} from '../../core/ConfigSymbols.mjs';
import MarkdownComponent         from '../../component/markdown/Component.mjs';

/**
 * @summary Collapsible chat message part that presents agent reasoning without burying the answer.
 *
 * While the reasoning part is still growing (`endedAt` empty), shows a single-line status header
 * ("Thinking for N s" or "Thinking" when `startedAt` is absent) with a CSS-only animated ellipsis
 * and a fixed-height, faded single-line preview of the latest non-empty line beneath it so the
 * collapsed height never jumps as updates stream in. Once reasoning finishes, collapses to the
 * single-line header ("Thought for N s" or "Thought").
 *
 * Composes keyed `header`, `preview`, and `body` children via `[mergeFrom]` slots without overriding
 * `createItems()`, creates its {@link Neo.component.markdown.Component} lazily on the first open with
 * `virtualize: false`, derives elapsed seconds strictly from `startedAt`/`endedAt` timestamps rather
 * than tick counting, and announces state transitions once on start and once on completion.
 *
 * @class Neo.chat.part.Reasoning
 * @extends Neo.container.Base
 */
class Reasoning extends Container {
    /**
     * Bounded per-part ledger of completion identities already announced across pooled row recycling.
     * @member {Set<String>} announcedEnds
     * @static
     */
    static announcedEnds = new Set()
    /**
     * Bounded per-part ledger of start identities already announced across pooled row recycling.
     * @member {Set<String>} announcedStarts
     * @static
     */
    static announcedStarts = new Set()
    /**
     * @member {Object} i18n English defaults and translator context for reasoning labels and announcements.
     */
    static i18n = {
        'neo.chat.part.reasoning.announcedStart': {
            context: 'Screen-reader status announcement emitted once when an AI agent begins reasoning',
            default: 'Thinking'
        },
        'neo.chat.part.reasoning.thinking': {
            context: 'Header label while an AI agent is reasoning and no start timestamp is present',
            default: 'Thinking'
        },
        'neo.chat.part.reasoning.thinkingFor': {
            context: 'Header label while an AI agent is reasoning; {seconds} is whole elapsed seconds',
            default: 'Thinking for {seconds} s',
            params : ['seconds']
        },
        'neo.chat.part.reasoning.thought': {
            context: 'Header label after an AI agent finishes reasoning when no start timestamp is present',
            default: 'Thought'
        },
        'neo.chat.part.reasoning.thoughtFor': {
            context: 'Header label after an AI agent finishes reasoning; {seconds} is total whole seconds',
            default: 'Thought for {seconds} s',
            params : ['seconds']
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.chat.part.Reasoning'
         * @protected
         */
        className: 'Neo.chat.part.Reasoning',
        /**
         * @member {String} ntype='chat-part-reasoning'
         * @protected
         */
        ntype: 'chat-part-reasoning',
        /**
         * @member {String[]} baseCls=['neo-chat-part-reasoning','neo-container']
         */
        baseCls: ['neo-chat-part-reasoning', 'neo-container'],
        /**
         * Deep-merged configuration overrides applied to the `body` container slot via `[mergeFrom]`.
         * Not reactive; read when children are created.
         * @member {Object|null} bodyConfig={[isDescriptor]: true, merge: 'deep', value: null}
         */
        bodyConfig: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * True reveals the full reasoning Markdown inside {@link #items}'s `body` slot. Runtime disclosure
         * state is owned externally by {@link Neo.chat.MessageView#expandedParts} across row recycling.
         * @member {Boolean} expanded_={[isDescriptor]: true, blueprint: false, value: false}
         * @reactive
         */
        expanded_: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : false
        },
        /**
         * Deep-merged configuration overrides applied to the `header` component slot via `[mergeFrom]`.
         * Not reactive; read when children are created.
         * @member {Object|null} headerConfig={[isDescriptor]: true, merge: 'deep', value: null}
         */
        headerConfig: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Keyed composite layout (`header`, `preview`, `body`) merged declaratively via `[mergeFrom]`.
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                header: {
                    module     : Component,
                    [mergeFrom]: 'headerConfig',
                    baseCls    : ['neo-chat-part-reasoning-header'],
                    weight     : 10,

                    vdom: {
                        cn: [
                            {tag: 'button', 'aria-expanded': 'false', cls: ['neo-chat-part-reasoning-toggle'], type: 'button', cn: [
                                {tag: 'span', 'aria-hidden': 'true', cls: ['neo-chat-part-reasoning-chevron']},
                                {tag: 'span', cls: ['neo-chat-part-reasoning-label']},
                                {tag: 'span', 'aria-hidden': 'true', cls: ['neo-chat-part-reasoning-ellipsis'], removeDom: true, cn: [
                                    {tag: 'span', cls: ['neo-chat-part-reasoning-dot']},
                                    {tag: 'span', cls: ['neo-chat-part-reasoning-dot']},
                                    {tag: 'span', cls: ['neo-chat-part-reasoning-dot']}
                                ]}
                            ]},
                            {tag: 'span', 'aria-atomic': 'true', 'aria-live': 'polite', cls: ['neo-chat-part-reasoning-live'], role: 'status'}
                        ]
                    }
                },
                preview: {
                    module     : Component,
                    [mergeFrom]: 'previewConfig',
                    baseCls    : ['neo-chat-part-reasoning-preview'],
                    hidden     : true,
                    weight     : 20
                },
                body: {
                    module     : Container,
                    [mergeFrom]: 'bodyConfig',
                    baseCls    : ['neo-chat-part-reasoning-body', 'neo-container'],
                    hidden     : true,
                    layout     : 'base',
                    weight     : 30
                }
            }
        },
        /**
         * Uses base layout so `header`, `preview`, and `body` size intrinsically via CSS flexbox.
         * @member {Object|String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * Opts into locale-provider notifications and reactive `i18nOverrides` re-renders.
         * @member {Boolean} localized=true
         * @reactive
         */
        localized: true,
        /**
         * Reasoning message part rendered by this component (`{id, type: 'reasoning', text, startedAt, endedAt}`).
         * Uses reference equality without cloning so untouched parts skip redraws in O(1).
         * @member {Object|null} part_={[isDescriptor]: true, blueprint: false, clone: 'none', isEqual: (a, b) => a === b, value: null}
         * @reactive
         */
        part_: {
            [isDescriptor]: true,
            blueprint     : false,
            clone         : 'none',
            isEqual       : (a, b) => a === b,
            value         : null
        },
        /**
         * Deep-merged configuration overrides applied to the `preview` component slot via `[mergeFrom]`.
         * Not reactive; read when children are created.
         * @member {Object|null} previewConfig={[isDescriptor]: true, merge: 'deep', value: null}
         */
        previewConfig: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Owning message record reference for context across pooled row recycling.
         * @member {Object|null} record={[isDescriptor]: true, blueprint: false, value: null}
         */
        record: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : null
        }
    }

    /**
     * Composite identity key of the reasoning part currently tracked for start/end announcements.
     * @member {String|null} #announcedIdentity=null
     * @private
     */
    #announcedIdentity = null
    /**
     * Last announced lifecycle phase (`null`, `'started'`, or `'ended'`) for `#announcedIdentity`.
     * @member {String|null} #announcedPhase=null
     * @private
     */
    #announcedPhase = null
    /**
     * Active interval handle refreshing the live elapsed label while reasoning is open and timed.
     * @member {Number|Object|null} #elapsedTimerId=null
     * @private
     */
    #elapsedTimerId = null
    /**
     * Snapshot of the last rendered header VDOM inputs so no-op ticks emit zero VDOM updates.
     * @member {Object|null} #lastHeaderState=null
     * @private
     */
    #lastHeaderState = null
    /**
     * Last part id rendered, used to detect part switches during pooled row reuse.
     * @member {*} #lastPartId=undefined
     * @private
     */
    #lastPartId = undefined
    /**
     * Last owning message record identity rendered, used to detect pooled row swaps.
     * @member {*} #lastRecordKey=undefined
     * @private
     */
    #lastRecordKey = undefined
    /**
     * Current text mirrored in the polite live region; mutated only on start and end transitions.
     * @member {String} #liveText=''
     * @private
     */
    #liveText = ''
    /**
     * Lazily instantiated Markdown renderer created inside `body` on the first open.
     * @member {Neo.component.markdown.Component|null} #markdown=null
     * @private
     */
    #markdown = null
    /**
     * True when `#markdown` needs its `value` synchronized on next open or active render.
     * @member {Boolean} #markdownDirty=false
     * @private
     */
    #markdownDirty = false
    /**
     * True when pooled record/part switching requires resetting the Markdown parser before rendering.
     * @member {Boolean} #needsParserReset=false
     * @private
     */
    #needsParserReset = false

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners({
            click   : me.onToggleClick,
            delegate: '.neo-chat-part-reasoning-toggle',
            scope   : me
        })
    }

    /**
     * @summary Updates disclosure visibility, lazily creates Markdown on first open, and fires `expandedChange`.
     * @param {Boolean} value    New expanded state
     * @param {Boolean} oldValue Previous expanded state
     * @protected
     */
    afterSetExpanded(value, oldValue) {
        let me       = this,
            expanded = Boolean(value);

        me.toggleCls('neo-expanded', expanded);

        if (me.isConstructed) {
            me.syncHeader();
            me.syncPreview();
            me.syncBody()
        }

        if (oldValue !== undefined) {
            me.fire('expandedChange', {
                component: me,
                expanded,
                part     : me.part,
                record   : me.record
            })
        }
    }

    /**
     * @summary Reconciles header, preview, announcements, timers, and body when {@link #part} changes.
     * @param {Object|null} value    Incoming reasoning part
     * @param {Object|null} oldValue Previous reasoning part
     * @protected
     */
    afterSetPart(value, oldValue) {
        let me             = this,
            recordKey      = me.record?.id ?? me.record ?? null,
            partId         = value?.id ?? null,
            recordSwitched = me.#lastRecordKey !== undefined && me.#lastRecordKey !== recordKey,
            partSwitched   = Boolean(me.#lastPartId && partId && me.#lastPartId !== partId);

        me.#lastRecordKey = recordKey;
        me.#lastPartId    = partId;

        if (recordSwitched || partSwitched) {
            me.#needsParserReset = true
        }

        me.#markdownDirty = true;

        if (me.isConstructed) {
            me.syncAll()
        }
    }

    /**
     * @summary Builds the config for the lazily-created Markdown child. Subclasses may override this seam.
     * @param {String} source Initial Markdown source text
     * @returns {Object}
     * @protected
     */
    createMarkdownConfig(source) {
        return {
            module    : MarkdownComponent,
            cls       : ['neo-chat-part-reasoning-markdown'],
            value     : source || null,
            virtualize: false
        }
    }

    /**
     * @summary Clears any active elapsed refresh timer before destroying the component.
     * @param {...*} args Arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        let me = this;

        me.stopElapsedTimer();
        me.#markdown = null;

        super.destroy(...args)
    }

    /**
     * @summary Lazily creates the Markdown child inside `body` on the first open and returns it.
     * @returns {Neo.component.markdown.Component|null}
     * @protected
     */
    ensureMarkdown() {
        let me   = this,
            body = me.getReference('body');

        if (!body || body.isDestroying || body.isDestroyed) {
            return null
        }

        if (!me.#markdown || me.#markdown.isDestroyed) {
            let source = me.getSource(me.part);

            me.#markdown         = body.insert(0, me.createMarkdownConfig(source), true);
            me.#markdownDirty    = false;
            me.#needsParserReset = false
        }

        return me.#markdown
    }

    /**
     * @summary Returns the stable accessible name for the toggle button while reasoning is active so screen
     * readers do not announce every 1-second elapsed tick on a focused button, or `null` once ended.
     * @param {Object|null} part Reasoning part object
     * @returns {String|null}
     * @protected
     */
    getAccessibleLabel(part) {
        if (!part || !this.isActive(part)) {
            return null
        }

        return this.t('neo.chat.part.reasoning.thinking')
    }

    /**
     * @summary Computes the polite screen-reader announcement string for `'started'` or `'ended'` transitions.
     * @param {Object|null} part  Reasoning part object
     * @param {String}      phase Lifecycle transition (`'started'` or `'ended'`)
     * @returns {String}
     * @protected
     */
    getAnnouncement(part, phase) {
        if (!part) {
            return ''
        }

        if (phase === 'started') {
            return this.t('neo.chat.part.reasoning.announcedStart')
        }

        return this.getLabel(part)
    }

    /**
     * @summary Omits internally composed header, preview, and lazy body children from authored blueprints.
     * @returns {undefined}
     * @protected
     */
    getAuthoredItems() {
        return undefined
    }

    /**
     * @summary Computes whole elapsed seconds directly from `startedAt` and `endedAt` (or current wall time),
     * clamping completed thoughts to at least 1 s.
     * @param {Object|null} part Reasoning part object
     * @returns {Number|null} Non-negative whole seconds, or `null` when `startedAt` is missing/invalid
     * @protected
     */
    getElapsedSeconds(part) {
        let me      = this,
            startMs = me.parseTimestamp(part?.startedAt);

        if (startMs === null) {
            return null
        }

        let endMs       = me.parseTimestamp(part?.endedAt),
            referenceMs = endMs !== null ? endMs : me.getNow(),
            seconds     = Math.max(0, Math.floor((referenceMs - startMs) / 1000));

        return endMs !== null ? Math.max(1, seconds) : seconds
    }

    /**
     * @summary Builds a stable per-message/part composite key shared across pooled row swaps.
     * @param {Object|null} part Reasoning part object
     * @returns {String|null}
     * @protected
     */
    getIdentityKey(part) {
        if (!part) {
            return null
        }

        let recordId  = this.record?.id ?? null,
            partId    = part.id ?? null,
            startedAt = part.startedAt ?? null;

        if (recordId === null && partId === null && startedAt === null) {
            return JSON.stringify([this.id])
        }

        return JSON.stringify([recordId, partId, startedAt])
    }

    /**
     * @summary Returns the localized header line for a reasoning part. Subclasses may override this seam.
     * @param {Object|null} part Reasoning part object
     * @returns {String}
     * @protected
     */
    getLabel(part) {
        if (!part) {
            return ''
        }

        let me      = this,
            active  = me.isActive(part),
            seconds = me.getElapsedSeconds(part);

        if (active) {
            return seconds === null
                ? me.t('neo.chat.part.reasoning.thinking')
                : me.t('neo.chat.part.reasoning.thinkingFor', {seconds})
        }

        return seconds === null
            ? me.t('neo.chat.part.reasoning.thought')
            : me.t('neo.chat.part.reasoning.thoughtFor', {seconds})
    }

    /**
     * @summary Extracts the latest non-empty line from reasoning text with common Markdown syntax marks
     * (headings, lists, blockquotes, fences, bold/italic, inline code, links) stripped for plain-text preview.
     * @param {String} text Raw reasoning text
     * @returns {String}
     * @protected
     */
    getLastLine(text) {
        if (typeof text !== 'string' || text.length === 0) {
            return ''
        }

        let lines = text.split(/\r?\n/),
            i, line;

        for (i = lines.length - 1; i >= 0; i--) {
            line = this.stripMarkdownMarks(lines[i]);

            if (line.length > 0) {
                return line
            }
        }

        return ''
    }

    /**
     * @summary Returns current epoch milliseconds; override in subclasses or tests for deterministic clocks.
     * @returns {Number}
     * @protected
     */
    getNow() {
        return Date.now()
    }

    /**
     * @summary Extracts raw Markdown text from a reasoning part.
     * @param {Object|null} part Reasoning part object
     * @returns {String}
     * @protected
     */
    getSource(part) {
        return typeof part?.text === 'string' ? part.text : ''
    }

    /**
     * @summary Returns true when the reasoning part is still growing (`endedAt` absent or invalid).
     * @param {Object|null} part Reasoning part object
     * @returns {Boolean}
     * @protected
     */
    isActive(part) {
        return Boolean(part) && this.parseTimestamp(part.endedAt) === null
    }

    /**
     * @summary Synchronizes initial children, announcements, and elapsed timer after construction configs settle.
     * @protected
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.#lastRecordKey = me.record?.id ?? me.record ?? null;
        me.#lastPartId    = me.part?.id ?? null;

        me.syncAll()
    }

    /**
     * @summary Re-resolves the localized header label when the owning locale or `i18nOverrides` change.
     * @param {Object} payload Locale change payload
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);

        let me = this;

        if (me.isConstructed && !me.isDestroying && !me.isDestroyed) {
            me.syncHeader()
        }
    }

    /**
     * @summary Toggles disclosure state when the header button is activated.
     * @protected
     */
    onToggleClick() {
        this.expanded = !this.expanded
    }

    /**
     * @summary Parses an ISO-8601 string, `Date`, or finite epoch millisecond value into milliseconds.
     * @param {String|Number|Date|null|undefined} value Timestamp input
     * @returns {Number|null}
     * @protected
     */
    parseTimestamp(value) {
        if (value === null || value === undefined || value === '') {
            return null
        }

        if (typeof value === 'number') {
            return Number.isFinite(value) ? value : null
        }

        if (value instanceof Date) {
            let ms = value.getTime();

            return Number.isFinite(ms) ? ms : null
        }

        if (typeof value === 'string') {
            let ms = Date.parse(value);

            return Number.isFinite(ms) ? ms : null
        }

        return null
    }

    /**
     * @summary Records a key into a bounded static announcement ledger.
     * @param {Set<String>} ledger Target ledger set
     * @param {String}      key    Composite identity key
     * @protected
     */
    recordAnnouncement(ledger, key) {
        ledger.add(key);

        if (ledger.size > 500) {
            let oldest = ledger.values().next().value;

            ledger.delete(oldest)
        }
    }

    /**
     * @summary Starts periodic wall-clock label refreshes while an open reasoning part has a valid `startedAt`.
     * @protected
     */
    startElapsedTimer() {
        let me = this;

        if (me.#elapsedTimerId !== null || me.isDestroying || me.isDestroyed) {
            return
        }

        me.#elapsedTimerId = setInterval(() => {
            if (me.isDestroying || me.isDestroyed) {
                me.stopElapsedTimer();
                return
            }

            me.syncHeader()
        }, 1000);

        me.#elapsedTimerId?.unref?.()
    }

    /**
     * @summary Stops the wall-clock elapsed label refresh interval if running.
     * @protected
     */
    stopElapsedTimer() {
        let me = this;

        if (me.#elapsedTimerId !== null) {
            clearInterval(me.#elapsedTimerId);
            me.#elapsedTimerId = null
        }
    }

    /**
     * @summary Strips common Markdown formatting marks from one reasoning line without requiring a parser.
     * @param {String} raw Raw single line of reasoning text
     * @returns {String}
     * @protected
     */
    stripMarkdownMarks(raw) {
        let line = raw.trim();

        if (line.length === 0 || /^`{3,}/.test(line) || /^[-*_]{3,}$/.test(line)) {
            return ''
        }

        line = line
            .replace(/^(?:>\s*)+/, '')
            .replace(/^#{1,6}\s+/, '')
            .replace(/^(?:[-*+]|\d+[.)])\s+/, '')
            .replace(/^\[[ xX]\]\s+/, '')
            .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
            .replace(/`+/g, '')
            .replace(/\*\*|__|~~/g, '')
            .replace(/(^|[\s([{"'])[*_](?=\S)/g, '$1')
            .replace(/(?<=\S)[*_](?=[\s)\]}.,!?;:'"]|$)/g, '')
            .replace(/\s+/g, ' ')
            .trim();

        return line
    }

    /**
     * @summary Reconciles active modifier class, announcements, header, preview, body, and timer state.
     * @protected
     */
    syncAll() {
        let me     = this,
            active = me.isActive(me.part);

        me.toggleCls('neo-active', active);
        me.syncAnnouncement();
        me.syncHeader();
        me.syncPreview();
        me.syncBody();
        me.syncElapsedTimer()
    }

    /**
     * @summary Emits polite live-region announcements at most once per part on start and once on completion,
     * never re-announcing when a recycled row scrolls back into view.
     * @protected
     */
    syncAnnouncement() {
        let me   = this,
            part = me.part;

        if (!part) {
            me.#announcedIdentity = null;
            me.#announcedPhase    = null;
            me.#liveText          = '';
            return
        }

        let {announcedEnds, announcedStarts} = me.constructor,
            identity                         = me.getIdentityKey(part),
            active                           = me.isActive(part);

        if (me.#announcedIdentity !== identity) {
            me.#announcedIdentity = identity;

            if (active) {
                me.#announcedPhase = 'started';

                if (announcedStarts.has(identity)) {
                    me.#liveText = ''
                } else {
                    me.recordAnnouncement(announcedStarts, identity);
                    me.#liveText = me.getAnnouncement(part, 'started')
                }
            } else {
                me.#announcedPhase = 'ended';
                me.#liveText       = ''
            }

            return
        }

        if (active) {
            if (me.#announcedPhase !== 'started') {
                me.#announcedPhase = 'started';

                if (announcedStarts.has(identity)) {
                    me.#liveText = ''
                } else {
                    me.recordAnnouncement(announcedStarts, identity);
                    me.#liveText = me.getAnnouncement(part, 'started')
                }
            }
        } else if (me.#announcedPhase === 'started') {
            me.#announcedPhase = 'ended';

            if (announcedEnds.has(identity)) {
                me.#liveText = ''
            } else {
                me.recordAnnouncement(announcedEnds, identity);
                me.#liveText = me.getAnnouncement(part, 'ended')
            }
        }
    }

    /**
     * @summary Lazily initializes and synchronizes the Markdown body when expanded, or hides it when collapsed.
     * @protected
     */
    syncBody() {
        let me       = this,
            body     = me.getReference('body'),
            expanded = Boolean(me.expanded);

        if (!body || body.isDestroying || body.isDestroyed) {
            return
        }

        if (!expanded) {
            if (!body.hidden) {
                body.hidden = true
            }

            return
        }

        let created  = !me.#markdown || me.#markdown.isDestroyed,
            markdown = me.ensureMarkdown();

        if (!markdown) {
            return
        }

        if (!created && (me.#markdownDirty || me.#needsParserReset)) {
            let source = me.getSource(me.part);

            if (!me.part || !source) {
                markdown.parser.reset();

                if (markdown.value) {
                    markdown.value = null
                } else if (markdown.vdom.cn?.length > 0) {
                    markdown.vdom.cn = [];
                    markdown.update()
                }
            } else if (me.#needsParserReset) {
                markdown.parser.reset();

                if (markdown.value === source) {
                    markdown.renderWindow(markdown.parser.update(source), false)
                } else {
                    markdown.value = source
                }
            } else {
                markdown.value = source
            }

            me.#markdownDirty    = false;
            me.#needsParserReset = false
        }

        if (created || body.hidden) {
            body.hidden      = false;
            body.updateDepth = -1;
            body.update()
        }
    }

    /**
     * @summary Enables the wall-clock refresh timer only while an active part has a valid `startedAt`.
     * @protected
     */
    syncElapsedTimer() {
        let me   = this,
            part = me.part;

        if (me.isActive(part) && me.parseTimestamp(part?.startedAt) !== null) {
            me.startElapsedTimer()
        } else {
            me.stopElapsedTimer()
        }
    }

    /**
     * @summary Synchronizes the header toggle button, ARIA attributes, ellipsis, and live region in VDOM.
     * @protected
     */
    syncHeader() {
        let me     = this,
            header = me.getReference('header'),
            body   = me.getReference('body');

        if (!header || header.isDestroying || header.isDestroyed) {
            return
        }

        let accessibleLabel = me.getAccessibleLabel(me.part),
            active          = me.isActive(me.part),
            expanded        = Boolean(me.expanded),
            label           = me.getLabel(me.part),
            controlsId      = expanded && body ? body.id : null,
            liveText        = me.#liveText,
            prev            = me.#lastHeaderState;

        if (
            prev
            && prev.accessibleLabel === accessibleLabel
            && prev.active          === active
            && prev.controlsId      === controlsId
            && prev.expanded        === expanded
            && prev.label           === label
            && prev.liveText        === liveText
        ) {
            return
        }

        me.#lastHeaderState = {accessibleLabel, active, controlsId, expanded, label, liveText};

        let root         = header.getVdomRoot(),
            toggleNode   = root.cn[0],
            liveNode     = root.cn[1],
            labelNode    = toggleNode.cn[1],
            ellipsisNode = toggleNode.cn[2];

        toggleNode['aria-expanded'] = String(expanded);

        if (accessibleLabel) {
            toggleNode['aria-label'] = accessibleLabel;
            labelNode['aria-hidden'] = 'true'
        } else {
            delete toggleNode['aria-label'];
            delete labelNode['aria-hidden']
        }

        if (controlsId) {
            toggleNode['aria-controls'] = controlsId
        } else {
            delete toggleNode['aria-controls']
        }

        labelNode.text         = label;
        ellipsisNode.removeDom = !active;
        liveNode.text          = liveText;

        header.update()
    }

    /**
     * @summary Synchronizes the fixed-height last-line preview while closed and actively reasoning.
     * @protected
     */
    syncPreview() {
        let me      = this,
            preview = me.getReference('preview');

        if (!preview || preview.isDestroying || preview.isDestroyed) {
            return
        }

        let show     = !me.expanded && me.isActive(me.part),
            nextText = show ? me.getLastLine(me.getSource(me.part)) : '';

        if (preview.hidden !== !show || preview.text !== nextText) {
            preview.set({
                hidden: !show,
                text  : nextText
            })
        }
    }
}

/**
 * Fires when this reasoning part is expanded or collapsed.
 * @event expandedChange
 * @param {Object}                  data
 * @param {Neo.chat.part.Reasoning} data.component
 * @param {Boolean}                 data.expanded
 * @param {Object|null}             data.part
 * @param {Object|null}             data.record
 */

Catalog.registerDefaults(Reasoning.i18n, 'Neo.chat.part.Reasoning');
export default Neo.setupClass(Reasoning);
