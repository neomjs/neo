import Button                                from '../../button/Base.mjs';
import Catalog                               from '../../localization/Catalog.mjs';
import Component                             from '../../component/Base.mjs';
import Container                             from '../../container/Base.mjs';
import {internalId, isDescriptor, mergeFrom} from '../../core/ConfigSymbols.mjs';
import StatusBadge                           from '../../component/StatusBadge.mjs';
import {resolveCallback}                     from '../../util/Function.mjs';

/**
 * @summary Collapsible chat `toolCall` card with live status, elapsed timing, structured args, bounded result preview, and per-tool custom renderers.
 *
 * Composes keyed `header`, `live-region`, and lazy `body` slots via `[mergeFrom]`. Streams raw arguments without
 * mid-stream JSON parsing, truncates large results without `.split('\n')`, auto-opens once on failure, and renders
 * all untrusted fields via `text` exclusively.
 *
 * @class Neo.chat.part.ToolCall
 * @extends Neo.container.Base
 */
class ToolCall extends Container {
    /**
     * Statuses that tick the 1s live elapsed timer while `part.endedAt` is unset.
     * @member {Set<String>} activeStatuses
     * @protected
     * @static
     */
    static activeStatuses = new Set(['running', 'streaming'])
    /**
     * Bounded per-part ledger of last announced statuses across pooled row recycling.
     * @member {Map<String, String>} announcedStates
     * @static
     */
    static announcedStates = new Map()
    /**
     * Shared UTF-8 encoder for byte-accurate truncation notices.
     * @member {TextEncoder} textEncoder
     * @protected
     * @static
     */
    static textEncoder = new TextEncoder()
    /**
     * @member {Object} i18n English defaults and translator context.
     */
    static i18n = {
        'neo.chat.part.toolCall.action.collapse'  : {context: 'Accessible action hint on an expanded tool call disclosure button', default: 'Hide details'},
        'neo.chat.part.toolCall.action.copied'    : {context: 'Confirmation text shown after copying tool call arguments or result', default: 'Copied'},
        'neo.chat.part.toolCall.action.copyArgs'  : {context: 'Label and accessible name of the button that copies tool call arguments', default: 'Copy arguments'},
        'neo.chat.part.toolCall.action.copyResult': {context: 'Label and accessible name of the button that copies tool call result', default: 'Copy result'},
        'neo.chat.part.toolCall.action.expand'    : {context: 'Accessible action hint on a collapsed tool call disclosure button', default: 'Show details'},
        'neo.chat.part.toolCall.announcement'     : {context: 'Polite AT announcement on tool call status change', default: '{name}: {status}', params: ['name', 'status']},
        'neo.chat.part.toolCall.emptyArgs'        : {context: 'Placeholder text when a tool call has no arguments', default: 'No arguments'},
        'neo.chat.part.toolCall.emptyResult'      : {context: 'Placeholder text when a completed tool call has no result payload', default: 'No result'},
        'neo.chat.part.toolCall.section.arguments': {context: 'Heading above the arguments section inside an expanded tool call card', default: 'Arguments'},
        'neo.chat.part.toolCall.section.result'   : {context: 'Heading above the result section inside an expanded tool call card', default: 'Result'},
        'neo.chat.part.toolCall.status.done'      : {context: 'Status badge label when a tool call completed successfully', default: 'Done'},
        'neo.chat.part.toolCall.status.failed'    : {context: 'Status badge label when a tool call failed with an error', default: 'Failed'},
        'neo.chat.part.toolCall.status.running'   : {context: 'Status badge label while a tool call is executing', default: 'Running'},
        'neo.chat.part.toolCall.status.stopped'   : {context: 'Status badge label when a tool call was stopped before completion', default: 'Stopped'},
        'neo.chat.part.toolCall.status.streaming' : {context: 'Status badge label while tool call arguments are streaming in', default: 'Streaming'},
        'neo.chat.part.toolCall.status.waiting'   : {context: 'Status badge label while a tool call awaits approval or external input', default: 'Waiting'},
        'neo.chat.part.toolCall.truncatedChars'   : {context: 'Notice below a single-line result truncated by character budget', default: 'Showing first {shownChars} characters ({remainingBytes} remaining)', params: ['shownChars', 'remainingBytes']},
        'neo.chat.part.toolCall.truncatedLines'   : {context: 'Notice below a multi-line result truncated by line budget', default: 'Showing first {shownLines} lines ({remainingLines} more lines, {remainingBytes} remaining)', params: ['shownLines', 'remainingLines', 'remainingBytes']},
        'neo.chat.part.toolCall.unnamed'          : {context: 'Fallback title when a tool call part has no name', default: 'Tool call'}
    }
    /**
     * Maps lifecycle statuses to {@link Neo.component.StatusBadge} state and non-color icon class.
     * @member {Object} statusMeta
     * @protected
     * @static
     */
    static statusMeta = {
        done     : {badgeState: 'success', iconCls: 'fa fa-check'},
        failed   : {badgeState: 'error',   iconCls: 'fa fa-xmark'},
        running  : {badgeState: 'info',    iconCls: 'fa fa-spinner'},
        stopped  : {badgeState: 'neutral', iconCls: 'fa fa-stop'},
        streaming: {badgeState: 'info',    iconCls: 'fa fa-ellipsis'},
        waiting  : {badgeState: 'alert',   iconCls: 'fa fa-clock'}
    }

    static config = {
        /**
         * @member {String} className='Neo.chat.part.ToolCall'
         * @protected
         */
        className: 'Neo.chat.part.ToolCall',
        /**
         * @member {String} ntype='chat-part-tool-call'
         * @protected
         */
        ntype: 'chat-part-tool-call',
        /**
         * Shared set of `(recordId, partId)` keys already auto-opened on failure; defaults to an instance-private Set.
         * @member {Set<String>|null} autoOpenedParts=null
         */
        autoOpenedParts: null,
        /**
         * @member {String[]} baseCls=['neo-chat-part-tool-call','neo-container']
         */
        baseCls: ['neo-chat-part-tool-call', 'neo-container'],
        /**
         * Deep-merged overrides applied to the lazy `body` slot via `[mergeFrom]`.
         * @member {Object|null} bodyConfig={[isDescriptor]: true, merge: 'deep', value: null}
         */
        bodyConfig: {[isDescriptor]: true, merge: 'deep', value: null},
        /**
         * True reveals the lazily created arguments and result body beneath the header button.
         * @member {Boolean} expanded_=false
         * @reactive
         */
        expanded_: false,
        /**
         * Deep-merged overrides applied to the `header` disclosure button via `[mergeFrom]`.
         * @member {Object|null} headerConfig={[isDescriptor]: true, merge: 'deep', value: null}
         */
        headerConfig: {[isDescriptor]: true, merge: 'deep', value: null},
        /**
         * Keyed composite layout (`header`, `live-region`, lazy `body`) merged via `[mergeFrom]`.
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                header: {
                    module     : Container,
                    [mergeFrom]: 'headerConfig',
                    baseCls    : ['neo-chat-part-tool-call-header', 'neo-chat-part-tool-call-toggle', 'neo-container'],
                    layout     : 'base',
                    tag        : 'button',
                    vdom       : {'aria-expanded': 'false', type: 'button', cn: []},
                    weight     : 10,
                    items      : {
                        chevron : {module: Component,   baseCls: ['neo-chat-part-tool-call-chevron'],  tag: 'span', vdom: {'aria-hidden': 'true'}},
                        name    : {module: Component,   baseCls: ['neo-chat-part-tool-call-name'],     tag: 'span'},
                        summary : {module: Component,   baseCls: ['neo-chat-part-tool-call-summary'],  hidden: true, tag: 'span'},
                        duration: {module: Component,   baseCls: ['neo-chat-part-tool-call-duration'], hidden: true, tag: 'span'},
                        status  : {module: StatusBadge, cls: ['neo-chat-part-tool-call-status'],       tag: 'span'}
                    }
                },
                'live-region': {
                    module : Component,
                    baseCls: ['neo-chat-part-tool-call-live'],
                    role   : 'status',
                    tag    : 'span',
                    vdom   : {'aria-atomic': 'true', 'aria-live': 'polite'},
                    weight : 15
                },
                body: {
                    module     : Container,
                    [mergeFrom]: 'bodyConfig',
                    baseCls    : ['neo-chat-part-tool-call-body', 'neo-container'],
                    hidden     : true,
                    layout     : 'base',
                    weight     : 20
                }
            }
        },
        /**
         * Base layout so header and lazy body size intrinsically via CSS flexbox.
         * @member {Object|String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * Byte ceiling for JSON pretty-printing on results; larger payloads skip `JSON.parse`.
         * @member {Number} maxJsonFormatBytes=131072
         */
        maxJsonFormatBytes: 131072,
        /**
         * Character ceiling for the default result preview before truncation.
         * @member {Number} maxResultChars=65536
         */
        maxResultChars: 65536,
        /**
         * Line ceiling for the default result preview before truncation.
         * @member {Number} maxResultLines=200
         */
        maxResultLines: 200,
        /**
         * Character ceiling for the collapsed header summary.
         * @member {Number} maxSummaryLength=80
         */
        maxSummaryLength: 80,
        /**
         * Tool call part rendered by this card (reference equality, no clone). `null` renders a minimal safe card.
         * @member {Object|null} part_={[isDescriptor]: true, clone: 'none', isEqual: (a, b) => a === b, value: null}
         * @reactive
         */
        part_: {[isDescriptor]: true, clone: 'none', isEqual: (a, b) => a === b, value: null},
        /**
         * Owning message record reference for context and collision-free auto-open tracking.
         * @member {Object|null} record_={[isDescriptor]: true, clone: 'none', isEqual: (a, b) => a === b, value: null}
         * @reactive
         */
        record_: {[isDescriptor]: true, clone: 'none', isEqual: (a, b) => a === b, value: null},
        /**
         * Per-tool custom result renderers keyed by `part.name` (config object, Neo class, or `(part, cmp) => config`).
         * @member {Object} renderers_={[isDescriptor]: true, merge: 'deep', value: {}}
         * @reactive
         */
        renderers_: {[isDescriptor]: true, merge: 'deep', value: {}},
        /**
         * Optional `(part, cmp) => string` summary function or controller method name; falls back to first text arg.
         * @member {Function|String|null} summarize=null
         */
        summarize: null
    }

    #autoOpenedKeys         = new Set()
    #bodyCreated            = false
    #bodyDirty              = false
    #currentStatus          = null
    #elapsedIntervalId      = null
    #lastAnnouncedPartKey   = null
    #lastAnnouncedStatus    = null
    #lastRenderedRenderers  = null
    #lastRenderedResultPart = null
    #parsedArgsCache        = new WeakMap()
    #renderedCustomRenderer = false

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);
        let me = this;
        me.addDomListeners({click: me.onToggleClick, delegate: '.neo-chat-part-tool-call-toggle', scope: me})
    }

    /**
     * @summary Updates disclosure state, lazily materializes body items on first open, and fires `expandedChange`.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetExpanded(value, oldValue) {
        let me       = this,
            expanded = Boolean(value);

        me.toggleCls('neo-expanded', expanded);
        if (me.isConstructed) me.syncExpandedState();
        if (oldValue !== undefined) me.fire('expandedChange', {component: me, expanded, part: me.part, record: me.record})
    }

    /**
     * @summary Synchronizes header, timer, failure auto-open, and expanded body when `part` changes.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetPart(value, oldValue) {
        let me = this;
        if (!me.isConstructed) return;
        me.syncHeader();
        me.syncElapsedTimer();
        me.maybeAutoOpenOnFailure(value);
        me.expanded ? me.syncBody() : (me.#bodyDirty = true)
    }

    /**
     * @summary Marks collapsed body dirty when the owning message record swaps.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetRecord(value, oldValue) {
        let me = this;
        if (oldValue !== undefined && me.isConstructed && !me.expanded) me.#bodyDirty = true
    }

    /**
     * @summary Refreshes the expanded result renderer when {@link #renderers} changes at runtime.
     * @param {Object} value
     * @param {Object} oldValue
     * @protected
     */
    afterSetRenderers(value, oldValue) {
        let me = this;
        if (oldValue !== undefined && me.isConstructed) {
            me.expanded && me.#bodyCreated ? me.syncResultSection() : (me.#bodyDirty = true)
        }
    }

    /**
     * @summary Deep-merges runtime {@link #renderers} assignments onto the existing map.
     * @param {Object|null}      value
     * @param {Object|undefined} oldValue
     * @returns {Object}
     * @protected
     */
    beforeSetRenderers(value, oldValue) {
        return oldValue && value ? Neo.mergeConfig(oldValue, value, 'deep') : (value ?? {})
    }

    /**
     * @summary Builds `text`-only VDOM nodes for arguments (raw `<pre>` while streaming, `<dl>` once completed).
     * @param {Object|null} part
     * @returns {Object[]}
     * @protected
     */
    buildArgsVdom(part) {
        let me      = this,
            rawArgs = typeof part?.args === 'string' ? part.args : '',
            empty   = () => [{cls: ['neo-chat-part-tool-call-empty-note'], tag: 'span', text: me.t('neo.chat.part.toolCall.emptyArgs')}],
            pre     = (text, extra) => [{cls: extra ? ['neo-chat-part-tool-call-pre', extra] : ['neo-chat-part-tool-call-pre'], tag: 'pre', cn: [{tag: 'code', text}]}];

        if (!part) return empty();
        if (part.status === 'streaming') return pre(rawArgs, 'neo-chat-part-tool-call-args-stream');

        let parsed = me.getParsedArgs(part);

        if (Neo.isObject(parsed)) {
            let entries = Object.entries(parsed);
            if (!entries.length) return empty();

            return [{
                cls: ['neo-chat-part-tool-call-kv'],
                tag: 'dl',
                cn : entries.map(([key, val]) => {
                    let text = me.formatValue(val);
                    return {
                        cls: ['neo-chat-part-tool-call-kv-row'],
                        cn : [
                            {cls: ['neo-chat-part-tool-call-kv-key'], tag: 'dt', text: String(key)},
                            val !== null && typeof val === 'object'
                                ? {cls: ['neo-chat-part-tool-call-kv-value'], tag: 'dd', cn: [{cls: ['neo-chat-part-tool-call-pre', 'neo-chat-part-tool-call-kv-pre'], tag: 'pre', cn: [{tag: 'code', text}]}]}
                                : {cls: ['neo-chat-part-tool-call-kv-value'], tag: 'dd', text}
                        ]
                    }
                })
            }]
        }

        return parsed !== null ? pre(me.formatValue(parsed)) : rawArgs ? pre(rawArgs) : empty()
    }

    /**
     * @summary Builds `text`-only VDOM nodes for the bounded default result preview and truncation notice.
     * @param {Object|null} part
     * @returns {Object[]}
     * @protected
     */
    buildDefaultResultVdom(part) {
        let me     = this,
            result = part?.result;

        if (!part || result === null || result === undefined || result === '') {
            return [{cls: ['neo-chat-part-tool-call-empty-note'], tag: 'span', text: me.t('neo.chat.part.toolCall.emptyResult')}]
        }

        let raw = typeof result === 'string' ? result : me.formatValue(result);

        if (typeof result === 'string' && raw.length <= me.maxJsonFormatBytes) {
            let trimmed = raw.trim();
            if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
                try { raw = JSON.stringify(JSON.parse(trimmed), null, 2) } catch {}
            }
        }

        let info  = me.truncateText(raw),
            nodes = [{cls: ['neo-chat-part-tool-call-pre', 'neo-chat-part-tool-call-result-pre'], tag: 'pre', cn: [{tag: 'code', text: info.text}]}];

        if (info.truncated) {
            let locale         = me.getLocaleProvider?.()?.getLocale?.() || undefined,
                fmt            = n => n.toLocaleString(locale),
                remainingBytes = me.formatBytes(info.remainingBytes),
                text           = info.charCapped
                    ? me.t('neo.chat.part.toolCall.truncatedChars', {remainingBytes, shownChars: fmt(info.shownChars)})
                    : me.t('neo.chat.part.toolCall.truncatedLines', {remainingBytes, remainingLines: `${fmt(info.remainingLines)}${info.scanCapped ? '+' : ''}`, shownLines: fmt(info.shownLines)});
            nodes.push({cls: ['neo-chat-part-tool-call-truncation'], text})
        }

        return nodes
    }

    /**
     * @summary Writes text to the window clipboard and fires `copy` bound to the initiating part.
     * @param {Object}      data
     * @param {Object|null} data.part
     * @param {String}      data.target `'args'` or `'result'`
     * @param {String}      data.text
     * @returns {Promise<Boolean>}
     * @protected
     */
    async copyText({part, target, text}) {
        let me     = this,
            record = me.record,
            copied = false;

        if (!part || !text) return false;

        if (typeof Neo.main?.DomAccess?.writeClipboardText === 'function') {
            try { copied = await Neo.main.DomAccess.writeClipboardText({text, windowId: me.windowId}) === true } catch {}
        }

        if (!me.isDestroying && !me.isDestroyed) {
            me.fire('copy', {component: me, copied, part, record, target, text})
        }

        return copied
    }

    /**
     * @summary Counts hidden UTF-8 bytes without allocating an encoded copy of the result.
     * ASCII contributes one byte per character. From the first other character, advance by the
     * encoder's consumed code units so a surrogate pair never straddles two writes.
     * @param {String} text
     * @returns {Number}
     * @protected
     */
    countResultBytes(text) {
        let offset = text.search(/[\u0080-\uFFFF]/);

        if (offset === -1) return text.length;

        let buffer  = new Uint8Array(Math.min(32768, (text.length - offset) * 3)),
            bytes   = offset,
            encoder = this.constructor.textEncoder;

        while (offset < text.length) {
            let {read, written} = encoder.encodeInto(text.slice(offset, offset + buffer.length), buffer);

            offset += read;
            bytes  += written
        }

        return bytes
    }

    /**
     * @summary Clears any active elapsed timer before destroying the component.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;
        if (me.#elapsedIntervalId !== null) {
            clearInterval(me.#elapsedIntervalId);
            me.#elapsedIntervalId = null
        }
        super.destroy(...args)
    }

    /**
     * @summary Lazily populates `body` with arguments and result sections on first open.
     * @protected
     */
    ensureBodyItems() {
        let me   = this,
            body = me.getReference('body');

        if (me.#bodyCreated || !body || body.isDestroying || body.isDestroyed) return;
        me.#bodyCreated = true;

        let section = (key, handler, content) => ({
            module: Container, baseCls: ['neo-chat-part-tool-call-section', `neo-chat-part-tool-call-${key}-section`, 'neo-container'], layout: 'base', reference: `${key}-section`,
            items : [
                {
                    module: Container, baseCls: ['neo-chat-part-tool-call-section-header', 'neo-container'], layout: 'base',
                    items : [
                        {module: Component, baseCls: ['neo-chat-part-tool-call-section-title'], reference: `${key}-title`, tag: 'span'},
                        {module: Button, cls: ['neo-chat-part-tool-call-copy', `neo-chat-part-tool-call-copy-${key}`], handler, iconCls: 'fa fa-copy', reference: `copy-${key}-button`, size: 'small', ui: 'ghost'}
                    ]
                },
                content
            ]
        });

        body.add([
            section('args',   'up.onCopyArgsClick',   {module: Component, baseCls: ['neo-chat-part-tool-call-args-content'], reference: 'args-content', vdom: {cn: []}}),
            section('result', 'up.onCopyResultClick', {module: Container, baseCls: ['neo-chat-part-tool-call-result-content', 'neo-container'], layout: 'base', reference: 'result-slot'})
        ], true);
        me.syncSectionLabels()
    }

    /**
     * @summary Serializes arguments for clipboard copy without parsing mid-stream fragments.
     * @param {Object|null} part
     * @returns {String}
     * @protected
     */
    formatArgsForCopy(part) {
        if (!part) return '';
        let parsed = part.status === 'streaming' ? null : this.getParsedArgs(part);
        return parsed !== null ? this.formatValue(parsed) : (typeof part.args === 'string' ? part.args : '')
    }

    /**
     * @summary Formats a byte count into `B`, `KB`, or `MB`.
     * @param {Number} bytes
     * @returns {String}
     * @protected
     */
    formatBytes(bytes) {
        let n = Math.max(0, Number(bytes) || 0);
        return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`
    }

    /**
     * @summary Formats elapsed milliseconds (`0s` live; `ms` / `1.4s` / `1m 5s` frozen).
     * @param {Number}  ms
     * @param {Boolean} [isLive=false]
     * @returns {String}
     * @protected
     */
    formatDuration(ms, isLive=false) {
        let clamped = Math.max(0, Math.round(ms));
        if (!isLive && clamped < 1000)  return `${clamped}ms`;
        if (!isLive && clamped < 60000) return `${(clamped / 1000).toFixed(1).replace(/\.0$/, '')}s`;
        let seconds = isLive ? Math.floor(clamped / 1000) : Math.round(clamped / 1000);
        return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`
    }

    /**
     * @summary Formats a non-streaming value into readable text without throwing on cycles.
     * @param {*} value
     * @returns {String}
     * @protected
     */
    formatValue(value) {
        if (value === null) return 'null';
        if (value === undefined) return '';
        if (typeof value === 'string') return value;
        if (typeof value === 'object') {
            try { return JSON.stringify(value, null, 2) } catch {}
        }
        return String(value)
    }

    /**
     * @summary Computes the collision-free `(recordId, partId)` JSON key for auto-open tracking.
     * @param {Object|null} part
     * @returns {String}
     * @protected
     */
    getAutoOpenKey(part) {
        return JSON.stringify([String(this.record?.id ?? ''), String(part?.id ?? part?.toolCallId ?? part?.name ?? '')])
    }

    /**
     * @summary Builds a stable per-message/part composite identity key shared across pooled row swaps.
     * Uses the record's `[internalId]` symbol (falling back to `record.id`) so announcement identity
     * survives canonical key changes emitted by `Store#updateKey`.
     * @param {Object|null} part
     * @returns {String|null}
     * @protected
     */
    getIdentityKey(part) {
        if (!part) return null;

        let me       = this,
            recordId = me.record?.[internalId] ?? me.record?.id ?? null,
            partId   = part.id ?? part.toolCallId ?? null;

        if (recordId === null && partId === null) {
            return JSON.stringify([me.id, part.name ?? null, part.startedAt ?? null])
        }

        return JSON.stringify([recordId, partId])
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
     * @summary Parses completed `part.args` JSON at most once per part; never parses while `streaming`.
     * @param {Object|null} part
     * @returns {*}
     * @protected
     */
    getParsedArgs(part) {
        let me = this;
        if (!part || part.status === 'streaming') return null;
        if (part.parsedArgs !== null && part.parsedArgs !== undefined) return part.parsedArgs;
        if (me.#parsedArgsCache.has(part)) return me.#parsedArgsCache.get(part);

        let parsed = null;
        if (typeof part.args === 'string' && part.args.trim()) {
            try { parsed = JSON.parse(part.args) } catch {}
        }

        me.#parsedArgsCache.set(part, parsed);
        return parsed
    }

    /**
     * @summary Resolves an optional custom result component config from {@link #renderers}; override in subclasses to customize.
     * @param {Object|null} part
     * @returns {Object|null}
     * @protected
     */
    getResultConfig(part) {
        let me        = this,
            name      = typeof part?.name === 'string' ? part.name : '',
            renderers = me.renderers,
            entry     = name && renderers && Object.hasOwn(renderers, name) ? renderers[name] : null,
            config, rawConfig, targetClass;

        if (!entry) return null;

        if (typeof entry === 'function') {
            if (!entry.isClass) {
                rawConfig = entry(part, me);
                if (!Neo.isObject(rawConfig)) return null;
                config = {...rawConfig};
                delete config.id;
                delete config.reference;
                return config
            }
            config      = {module: entry};
            targetClass = entry
        } else if (Neo.isObject(entry)) {
            config      = Neo.clone(entry, true, true);
            targetClass = config.module?.isClass ? config.module : (config.className ? Neo.ns(config.className) : null)
        } else {
            return null
        }

        if (targetClass?.config) {
            if ('part'   in targetClass.config && config.part   === undefined) config.part   = part;
            if ('record' in targetClass.config && config.record === undefined) config.record = me.record
        }

        delete config.id;
        delete config.reference;
        return config
    }

    /**
     * @summary Computes the single-line header summary via {@link #summarize} or the first string argument.
     * @param {Object|null} part
     * @returns {String}
     * @protected
     */
    getSummary(part) {
        let me = this;
        if (!part) return '';

        if (me.summarize) {
            let {fn, scope} = typeof me.summarize === 'function' ? {fn: me.summarize, scope: me} : resolveCallback(me.summarize, me),
                candidate   = typeof fn === 'function' ? fn.call(scope, part, me) : null;
            if (typeof candidate === 'string') return candidate
        }

        let parsed = me.getParsedArgs(part),
            values = typeof parsed === 'string' ? [parsed] : Array.isArray(parsed) ? parsed : Neo.isObject(parsed) ? Object.values(parsed) : [],
            text   = (values.find(v => typeof v === 'string' && v.trim()) ?? '').trim().replace(/\s+/g, ' ');

        return text.length > me.maxSummaryLength ? `${text.slice(0, me.maxSummaryLength - 1)}…` : text
    }

    /**
     * @summary Auto-opens a failed tool call at most once per `(recordId, partId)`.
     * @param {Object|null} part
     * @protected
     */
    maybeAutoOpenOnFailure(part) {
        let me = this;
        if (part?.status !== 'failed') return;

        let key  = me.getAutoOpenKey(part),
            seen = me.autoOpenedParts || me.#autoOpenedKeys;

        if (!seen.has(key)) {
            seen.add(key);
            if (!me.expanded) me.expanded = true
        }
    }

    /**
     * @summary Populates initial header chrome, timer, failure auto-open, and expanded state after construction.
     * @protected
     */
    onConstructed() {
        super.onConstructed();
        let me = this;
        me.syncHeader();
        me.syncElapsedTimer();
        me.maybeAutoOpenOnFailure(me.part);
        me.syncExpandedState()
    }

    /**
     * @summary Copies arguments to the clipboard and fires `copy`.
     * @returns {Promise<Boolean>}
     */
    onCopyArgsClick() {
        let me = this;
        return me.copyText({part: me.part, target: 'args', text: me.formatArgsForCopy(me.part)})
    }

    /**
     * @summary Copies the full untruncated result to the clipboard and fires `copy`.
     * @returns {Promise<Boolean>}
     */
    onCopyResultClick() {
        let me     = this,
            result = me.part?.result,
            text   = result === null || result === undefined ? '' : typeof result === 'string' ? result : me.formatValue(result);
        return me.copyText({part: me.part, target: 'result', text})
    }

    /**
     * @summary Re-resolves localized labels and notices on locale switches.
     * @param {Object} payload
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);
        let me = this;
        if (!me.isConstructed || me.isDestroying || me.isDestroyed) return;

        me.syncHeader(true);
        if (me.#bodyCreated) {
            me.syncSectionLabels();
            me.expanded ? me.syncBody(true) : (me.#bodyDirty = true)
        }
    }

    /**
     * @summary Toggles {@link #expanded} when the disclosure header button activates.
     * @protected
     */
    onToggleClick() {
        this.expanded = !this.expanded
    }

    /**
     * @summary Parses an epoch ms number, `Date`, or ISO string into finite epoch milliseconds.
     * @param {Number|String|Date|null|undefined} value
     * @returns {Number|null}
     * @protected
     */
    parseTimestamp(value) {
        if (value === null || value === undefined || value === '') return null;
        let ms = typeof value === 'number' ? value : value instanceof Date ? value.getTime() : Date.parse(String(value));
        return Number.isFinite(ms) ? ms : null
    }

    /**
     * @summary Records a part's announced lifecycle status into the bounded static ledger.
     * @param {String} key    Composite identity key
     * @param {String} status Lifecycle status
     * @protected
     */
    recordAnnouncement(key, status) {
        let {announcedStates} = this.constructor;

        announcedStates.delete(key);
        announcedStates.set(key, status);

        if (announcedStates.size > 500) {
            let oldest = announcedStates.keys().next().value;

            announcedStates.delete(oldest)
        }
    }

    /**
     * @summary Synchronizes arguments and result sections once the lazy body exists.
     * @param {Boolean} [forceResult=false]
     * @protected
     */
    syncBody(forceResult=false) {
        let me          = this,
            argsContent = me.getReference('args-content'),
            copyArgsBtn = me.getReference('copy-args-button'),
            {part}      = me;

        if (!me.#bodyCreated) return;
        me.#bodyDirty = false;

        if (argsContent) {
            argsContent.vdom.cn = me.buildArgsVdom(part);
            argsContent.update()
        }
        if (copyArgsBtn) copyArgsBtn.hidden = !me.formatArgsForCopy(part);

        me.syncResultSection(forceResult)
    }

    /**
     * @summary Updates the header elapsed duration readout from `startedAt`/`endedAt` and active `status`.
     * Keeps ticking seconds visually rendered while hiding them from the toggle button's accessible name.
     * @protected
     */
    syncDuration() {
        let me          = this,
            durationCmp = me.getReference('duration'),
            {part}      = me,
            startedMs   = part ? me.parseTimestamp(part.startedAt) : null,
            endedMs     = part ? me.parseTimestamp(part.endedAt)   : null,
            isLive      = Boolean(part && endedMs === null && ToolCall.activeStatuses.has(part.status)),
            endMs       = startedMs !== null ? (endedMs ?? (isLive ? me.getNow() : null)) : null;

        if (!durationCmp) return;

        let hidden      = endMs === null,
            text        = hidden ? '' : me.formatDuration(Math.max(0, endMs - startedMs), isLive),
            ariaHidden  = isLive ? 'true' : undefined,
            ariaChanged = durationCmp.vdom['aria-hidden'] !== ariaHidden;

        if (ariaChanged) {
            if (ariaHidden) {
                durationCmp.vdom['aria-hidden'] = ariaHidden
            } else {
                delete durationCmp.vdom['aria-hidden']
            }
        }

        if (durationCmp.hidden !== hidden || durationCmp.text !== text) {
            durationCmp.set({hidden, text})
        } else if (ariaChanged) {
            durationCmp.update()
        }
    }

    /**
     * @summary Starts or stops the 1s live elapsed interval while the call is active and `endedAt` is unset.
     * @protected
     */
    syncElapsedTimer() {
        let me         = this,
            {part}     = me,
            shouldTick = Boolean(
                part &&
                ToolCall.activeStatuses.has(part.status) &&
                me.parseTimestamp(part.startedAt) !== null &&
                me.parseTimestamp(part.endedAt) === null
            );

        me.syncDuration();

        if (!shouldTick) {
            if (me.#elapsedIntervalId !== null) {
                clearInterval(me.#elapsedIntervalId);
                me.#elapsedIntervalId = null
            }
            return
        }

        if (me.#elapsedIntervalId === null) {
            me.#elapsedIntervalId = setInterval(() => {
                if (me.isDestroying || me.isDestroyed) {
                    clearInterval(me.#elapsedIntervalId);
                    me.#elapsedIntervalId = null
                } else {
                    me.syncDuration()
                }
            }, 1000);
            me.#elapsedIntervalId?.unref?.()
        }
    }

    /**
     * @summary Applies disclosure ARIA attributes and reveals or hides the lazy body container.
     * @protected
     */
    syncExpandedState() {
        let me       = this,
            expanded = Boolean(me.expanded),
            header   = me.getReference('header'),
            body     = me.getReference('body');

        if (expanded) {
            me.ensureBodyItems();
            if (me.#bodyDirty || me.#lastRenderedResultPart !== me.part) me.syncBody()
        }

        if (body) body.hidden = !expanded;

        if (header) {
            header.vdom['aria-expanded'] = String(expanded);
            expanded && body ? (header.vdom['aria-controls'] = body.id) : delete header.vdom['aria-controls'];
            header.update()
        }
    }

    /**
     * @summary Synchronizes root status classes, header name, summary, status badge, and single-transition AT live region.
     * @param {Boolean} [skipAnnounce=false]
     * @protected
     */
    syncHeader(skipAnnounce=false) {
        let me          = this,
            {part}      = me,
            status      = part ? (part.status || 'streaming') : null,
            meta        = status ? (ToolCall.statusMeta[status] || ToolCall.statusMeta.streaming) : null,
            name        = typeof part?.name === 'string' && part.name.trim() ? part.name : me.t('neo.chat.part.toolCall.unnamed'),
            statusKey   = `neo.chat.part.toolCall.status.${status}`,
            statusLabel = Object.hasOwn(ToolCall.i18n, statusKey) ? me.t(statusKey) : (status ? Neo.capitalize(String(status)) : ''),
            rootDirty   = me.#currentStatus !== status;

        if (rootDirty) {
            if (me.#currentStatus) me.removeCls(`neo-chat-part-tool-call-status-${me.#currentStatus}`);
            if (status) {
                me.addCls(`neo-chat-part-tool-call-status-${status}`);
                me.vdom['data-status'] = status
            } else {
                delete me.vdom['data-status']
            }
            me.#currentStatus = status
        }

        me.toggleCls('neo-chat-part-tool-call-empty', !part);
        if (rootDirty) me.update();

        let nameCmp    = me.getReference('name'),
            summaryCmp = me.getReference('summary'),
            statusCmp  = me.getReference('status'),
            liveRegion = !skipAnnounce ? me.getReference('live-region') : null;

        if (nameCmp) nameCmp.text = name;
        if (summaryCmp) {
            let summary = me.getSummary(part);
            summaryCmp.set({hidden: !summary, text: summary})
        }
        if (statusCmp) {
            statusCmp.set(part && meta
                ? {hidden: false, iconCls: meta.iconCls, state: meta.badgeState, text: statusLabel}
                : {hidden: true,  text: ''}
            )
        }

        if (liveRegion) {
            let identity     = part ? me.getIdentityKey(part) : null,
                ledger       = me.constructor.announcedStates,
                prevRecorded = identity ? ledger.get(identity) : undefined,
                active       = Boolean(status && ToolCall.activeStatuses.has(status)),
                swapped      = me.#lastAnnouncedPartKey !== null && identity !== me.#lastAnnouncedPartKey;

            if (!part || !status) {
                me.#lastAnnouncedPartKey = null;
                me.#lastAnnouncedStatus  = null;
                liveRegion.text          = ''
            } else if (prevRecorded === status) {
                me.#lastAnnouncedPartKey = identity;
                me.#lastAnnouncedStatus  = status;
                if (swapped) liveRegion.text = ''
            } else if (prevRecorded !== undefined || active) {
                me.#lastAnnouncedPartKey = identity;
                me.#lastAnnouncedStatus  = status;
                me.recordAnnouncement(identity, status);
                liveRegion.text          = me.t('neo.chat.part.toolCall.announcement', {name, status: statusLabel})
            } else {
                me.#lastAnnouncedPartKey = identity;
                me.#lastAnnouncedStatus  = status;
                me.recordAnnouncement(identity, status);
                liveRegion.text          = ''
            }
        }
    }

    /**
     * @summary Synchronizes the result section using a custom per-tool renderer or the default bounded preview.
     * @param {Boolean} [force=false]
     * @protected
     */
    syncResultSection(force=false) {
        let me            = this,
            resultSection = me.getReference('result-section'),
            resultSlot    = me.getReference('result-slot'),
            copyResultBtn = me.getReference('copy-result-button'),
            {part}        = me,
            hasResult     = part !== null && part?.result !== null && part?.result !== undefined && part?.result !== '',
            hideSection   = !hasResult && (!part || ToolCall.activeStatuses.has(part.status) || part.status === 'waiting');

        if (!resultSection || !resultSlot) return;

        resultSection.hidden = hideSection;
        if (copyResultBtn) copyResultBtn.hidden = !hasResult;

        if (hideSection) {
            if (me.#renderedCustomRenderer) {
                resultSlot.removeAll(true, true);
                me.#renderedCustomRenderer = false
            }
            me.#lastRenderedResultPart = part;
            me.#lastRenderedRenderers  = me.renderers;
            return
        }

        if (!force && me.#lastRenderedResultPart === part && me.#lastRenderedRenderers === me.renderers) return;

        let customConfig = me.getResultConfig(part);

        if (customConfig) {
            resultSlot.removeAll(true, true);
            resultSlot.add(customConfig, true);
            resultSlot.updateDepth = -1;
            resultSlot.update();
            me.#renderedCustomRenderer = true
        } else {
            if (me.#renderedCustomRenderer) {
                resultSlot.removeAll(true, true);
                me.#renderedCustomRenderer = false
            }

            let preview = resultSlot.items[0];
            if (!preview) {
                preview = resultSlot.add({module: Component, baseCls: ['neo-chat-part-tool-call-result-preview'], vdom: {cn: []}}, true);
                resultSlot.updateDepth = -1;
                resultSlot.update()
            }

            preview.vdom.cn = me.buildDefaultResultVdom(part);
            preview.update()
        }

        me.#lastRenderedResultPart = part;
        me.#lastRenderedRenderers  = me.renderers
    }

    /**
     * @summary Updates localized section headings and copy button labels inside the lazy body.
     * @protected
     */
    syncSectionLabels() {
        let me            = this,
            copyArgsLbl   = me.t('neo.chat.part.toolCall.action.copyArgs'),
            copyResultLbl = me.t('neo.chat.part.toolCall.action.copyResult'),
            argsTitle     = me.getReference('args-title'),
            resultTitle   = me.getReference('result-title'),
            copyArgsBtn   = me.getReference('copy-args-button'),
            copyResultBtn = me.getReference('copy-result-button');

        if (argsTitle)     argsTitle.text = me.t('neo.chat.part.toolCall.section.arguments');
        if (resultTitle)   resultTitle.text = me.t('neo.chat.part.toolCall.section.result');
        if (copyArgsBtn)   copyArgsBtn.set({ariaLabel: copyArgsLbl, text: copyArgsLbl});
        if (copyResultBtn) copyResultBtn.set({ariaLabel: copyResultLbl, text: copyResultLbl})
    }

    /**
     * @summary Forward `indexOf('\n')` scan up to `maxLines` and `maxChars` without `.split('\n')`.
     * @param {String} text
     * @param {Object} [options={}]
     * @param {Number} [options.maxChars]
     * @param {Number} [options.maxLines]
     * @returns {Object} `{charCapped, remainingBytes, remainingLines, scanCapped, shownChars, shownLines, text, truncated}`
     * @protected
     */
    truncateText(text, options={}) {
        let me         = this,
            maxLines   = options.maxLines ?? me.maxResultLines,
            maxChars   = options.maxChars ?? me.maxResultChars,
            len        = text.length,
            limit      = Math.min(len, maxChars),
            lines      = 0,
            pos        = 0,
            cutoff     = len,
            truncated  = false,
            charCapped = false,
            nl;

        while (pos < limit) {
            nl = text.indexOf('\n', pos);

            if (nl === -1 || nl >= limit) {
                if (len > limit) {
                    cutoff     = limit;
                    truncated  = true;
                    charCapped = true
                }
                break
            }

            if (++lines >= maxLines) {
                cutoff    = nl;
                truncated = nl + 1 < len;
                break
            }

            pos = nl + 1
        }

        if (!truncated) {
            return {charCapped: false, remainingBytes: 0, remainingLines: 0, scanCapped: false, shownChars: len, shownLines: lines + (len > 0 ? 1 : 0), text, truncated: false}
        }

        let remainingLines = 0,
            scanCapped     = false,
            scanPos        = cutoff < len && text.charCodeAt(cutoff) === 10 ? cutoff + 1 : cutoff;

        while (scanPos < len) {
            if (++remainingLines > 200000) {
                remainingLines = 200000;
                scanCapped     = true;
                break
            }

            nl = text.indexOf('\n', scanPos);
            if (nl === -1) break;
            scanPos = nl + 1
        }

        return {
            charCapped,
            remainingBytes: me.countResultBytes(text.slice(cutoff)),
            remainingLines,
            scanCapped,
            shownChars    : cutoff,
            shownLines    : lines || 1,
            text          : text.slice(0, cutoff),
            truncated     : true
        }
    }
}

/**
 * @event copy
 * @param {Object}                 data
 * @param {Neo.chat.part.ToolCall} data.component
 * @param {Boolean}                data.copied
 * @param {Object|null}            data.part
 * @param {Object|null}            data.record
 * @param {String}                 data.target
 * @param {String}                 data.text
 */

/**
 * @event expandedChange
 * @param {Object}                 data
 * @param {Neo.chat.part.ToolCall} data.component
 * @param {Boolean}                data.expanded
 * @param {Object|null}            data.part
 * @param {Object|null}            data.record
 */

Catalog.registerDefaults(ToolCall.i18n, 'Neo.chat.part.ToolCall');
export default Neo.setupClass(ToolCall);
