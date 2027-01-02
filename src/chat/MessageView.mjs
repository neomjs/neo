import BranchSwitcher            from './BranchSwitcher.mjs';
import Button                    from '../button/Base.mjs';
import Catalog                   from '../localization/Catalog.mjs';
import Component                 from '../component/Base.mjs';
import Container                 from '../container/Base.mjs';
import FilePart                  from './part/File.mjs';
import InterruptPart             from './part/Interrupt.mjs';
import {isDescriptor, mergeFrom} from '../core/ConfigSymbols.mjs';
import ReasoningPart             from './part/Reasoning.mjs';
import TextPart                  from './part/Text.mjs';
import ToolCallPart              from './part/ToolCall.mjs';
import UnknownPart               from './part/Unknown.mjs';

/**
 * @summary Renders a single chat message record and its ordered parts with extensible part modules.
 *
 * Composes a keyed `header`, `parts`, and `footer` layout using `[mergeFrom]` slots so applications can
 * customize chrome or register new part types declaratively through {@link #partModules} without subclassing.
 * Reconciles part children slot-by-slot so streaming appends update only the modified part, pooled row
 * recycling reuses matching part components in place, and {@link #expandedParts} preserves collapsible
 * part state across swaps.
 *
 * @class Neo.chat.MessageView
 * @extends Neo.container.Base
 */
class MessageView extends Container {
    /**
     * Associates each shared {@link #expandedParts} Set with a companion Set of `(recordId, partId)`
     * keys that have already auto-opened on failure so collapsed failed tool calls stay collapsed across
     * pooled row swaps and surplus child recreation without leaking memory.
     * @member {WeakMap<Set<String>, Set<String>>} autoOpenedByExpandedParts
     * @protected
     * @static
     */
    static autoOpenedByExpandedParts = new WeakMap()
    /**
     * Associates each shared {@link #expandedParts} Set with a companion `Map<String, Object>` of
     * half-typed {@link Neo.chat.part.Interrupt} form values so unsent answers survive pooled row recycling.
     * @member {WeakMap<Set<String>, Map<String, Object>>} interruptDraftsByExpandedParts
     * @protected
     * @static
     */
    static interruptDraftsByExpandedParts = new WeakMap()
    /**
     * @member {Object} i18n English defaults and translator context for chat message chrome and actions.
     */
    static i18n = {
        'neo.chat.messageView.action.copy': {
            context: 'Label and accessible name of the button that copies a chat message text to the clipboard',
            default: 'Copy'
        },
        'neo.chat.messageView.action.retry': {
            context: 'Label and accessible name of the button that retries generating a chat message',
            default: 'Try again'
        },
        'neo.chat.messageView.role.assistant': {
            context: 'Visible sender label on a chat message authored by the AI assistant',
            default: 'Assistant'
        },
        'neo.chat.messageView.role.system': {
            context: 'Visible sender label on a system chat message',
            default: 'System'
        },
        'neo.chat.messageView.role.tool': {
            context: 'Visible sender label on a tool output chat message',
            default: 'Tool'
        },
        'neo.chat.messageView.role.user': {
            context: 'Visible sender label on a chat message authored by the current human user',
            default: 'You'
        },
        'neo.chat.messageView.status.complete': {
            context: 'Status text when a chat message has finished generating',
            default: 'Complete'
        },
        'neo.chat.messageView.status.failed': {
            context: 'Status badge shown on a chat message whose generation failed',
            default: 'Failed'
        },
        'neo.chat.messageView.status.stopped': {
            context: 'Status badge shown on a chat message whose generation was stopped before completion',
            default: 'Stopped'
        },
        'neo.chat.messageView.status.streaming': {
            context: 'Status badge shown on a chat message while content is still streaming in',
            default: 'Streaming'
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.chat.MessageView'
         * @protected
         */
        className: 'Neo.chat.MessageView',
        /**
         * @member {String} ntype='chat-message-view'
         * @protected
         */
        ntype: 'chat-message-view',
        /**
         * @member {String[]} baseCls=['neo-chat-message-view','neo-container']
         */
        baseCls: ['neo-chat-message-view', 'neo-container'],
        /**
         * Optional {@link Neo.chat.Branches} instance wired into the footer {@link Neo.chat.BranchSwitcher}.
         * @member {Neo.chat.Branches|null} branches_={[isDescriptor]: true, clone: 'none', cloneOnGet: 'none', isEqual: (a, b) => a === b, value: null}
         * @reactive
         */
        branches_: {
            [isDescriptor]: true,
            clone         : 'none',
            cloneOnGet    : 'none',
            isEqual       : (a, b) => a === b,
            value         : null
        },
        /**
         * Deep-merged configuration overrides applied to the footer `branch-switcher` slot via `[mergeFrom]`.
         * @member {Object|null} branchSwitcherConfig={[isDescriptor]: true, merge: 'deep', value: null}
         */
        branchSwitcherConfig: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Shared set of expanded part keys encoded by {@link #getPartKey} as
         * `JSON.stringify([String(record.id), partId])` (with `partId` as `String(part.id ?? part.toolCallId)`
         * when non-empty or the numeric slot `index` otherwise), allowing pooled rows to preserve collapsible
         * part state across swaps without separator collisions. Governs `expanded` identically at part creation
         * and reuse. Initialized per instance inside {@link #construct} when omitted.
         * @member {Set<String>|null} expandedParts=null
         */
        expandedParts: null,
        /**
         * Deep-merged configuration overrides applied to the `footer` container slot via `[mergeFrom]`.
         * @member {Object|null} footerConfig={[isDescriptor]: true, merge: 'deep', value: null}
         */
        footerConfig: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Deep-merged configuration overrides applied to the `header` container slot via `[mergeFrom]`.
         * @member {Object|null} headerConfig={[isDescriptor]: true, merge: 'deep', value: null}
         */
        headerConfig: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Keyed composite layout (`header`, `parts`, `footer`) merged via `[mergeFrom]`.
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
                    baseCls    : ['neo-chat-message-header', 'neo-container'],
                    layout     : {ntype: 'hbox', align: 'center'},
                    tag        : 'header',
                    weight     : 10,

                    items: {
                        role: {
                            module : Component,
                            baseCls: ['neo-chat-message-role'],
                            tag    : 'span'
                        },
                        status: {
                            module : Component,
                            baseCls: ['neo-chat-message-status'],
                            hidden : true,
                            tag    : 'span'
                        },
                        timestamp: {
                            module : Component,
                            baseCls: ['neo-chat-message-timestamp'],
                            hidden : true,
                            tag    : 'time'
                        }
                    }
                },
                parts: {
                    module     : Container,
                    [mergeFrom]: 'partsConfig',
                    baseCls    : ['neo-chat-message-parts', 'neo-container'],
                    layout     : 'base',
                    weight     : 20
                },
                footer: {
                    module     : Container,
                    [mergeFrom]: 'footerConfig',
                    baseCls    : ['neo-chat-message-footer', 'neo-container'],
                    layout     : {ntype: 'hbox', align: 'center'},
                    tag        : 'footer',
                    weight     : 30,

                    items: {
                        'branch-switcher': {
                            module     : BranchSwitcher,
                            [mergeFrom]: 'branchSwitcherConfig',
                            hidden     : true,
                            weight     : 5
                        },
                        'copy-button': {
                            module : Button,
                            cls    : ['neo-chat-message-action', 'neo-chat-message-copy'],
                            handler: 'up.onCopyButtonClick',
                            iconCls: 'fa fa-copy',
                            ui     : 'ghost',
                            weight : 10
                        },
                        'retry-button': {
                            module : Button,
                            cls    : ['neo-chat-message-action', 'neo-chat-message-retry'],
                            handler: 'up.onRetryButtonClick',
                            iconCls: 'fa fa-rotate-right',
                            ui     : 'ghost',
                            weight : 20
                        }
                    }
                }
            }
        },
        /**
         * Uses base layout so `header`, `parts`, and `footer` size intrinsically via CSS flexbox without
         * forcing `flex: 1 1 0%` onto variable-height message sections.
         * @member {Object|String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * Maps message part `type` strings to part component configs (`{module, ...}`). Deep-merged so
         * apps can register custom part types alongside the built-in `file`, `interrupt`, `reasoning`, `text`,
         * and `toolCall` renderers; unregistered types fall back to {@link Neo.chat.part.Unknown}.
         * @member {Object} partModules_={[isDescriptor]: true, merge: 'deep', value: {file: {module: FilePart}, interrupt: {module: InterruptPart}, reasoning: {module: ReasoningPart}, text: {module: TextPart}, toolCall: {module: ToolCallPart}}}
         * @reactive
         */
        partModules_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                file     : {module: FilePart},
                interrupt: {module: InterruptPart},
                reasoning: {module: ReasoningPart},
                text     : {module: TextPart},
                toolCall : {module: ToolCallPart}
            }
        },
        /**
         * Deep-merged configuration overrides applied to the `parts` sub-container via `[mergeFrom]`.
         * @member {Object|null} partsConfig={[isDescriptor]: true, merge: 'deep', value: null}
         */
        partsConfig: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Chat message record rendered by this view. Uses `isEqual: () => false` so re-assigning an
         * updated record instance still reconciles chrome and parts.
         * @member {Object|null} record_={[isDescriptor]: true, clone: 'none', isEqual: () => false, value: null}
         * @reactive
         */
        record_: {
            [isDescriptor]: true,
            clone         : 'none',
            isEqual       : () => false,
            value         : null
        },
        /**
         * True shows the built-in Copy action button in the message footer.
         * @member {Boolean} showCopyAction_=true
         * @reactive
         */
        showCopyAction_: true,
        /**
         * True shows the built-in Try again action button in the message footer.
         * @member {Boolean} showRetryAction_=true
         * @reactive
         */
        showRetryAction_: true,
        /**
         * @member {Object} _vdom={tag:'article',cn:[]}
         */
        _vdom:
        {tag: 'article', cn: []}
    }

    /**
     * Last localized labels applied to the built-in footer buttons, preserving explicit app overrides.
     * @member {Object} #actionLabels={}
     * @private
     */
    #actionLabels = {}
    /**
     * Currently applied role modifier suffix (`'user'`, `'assistant'`, `'system'`, `'tool'`).
     * @member {String|null} #currentRole=null
     * @private
     */
    #currentRole = null
    /**
     * Currently applied status modifier suffix (`'streaming'`, `'complete'`, `'stopped'`, `'failed'`).
     * @member {String|null} #currentStatus=null
     * @private
     */
    #currentStatus = null
    /**
     * Tracks the last applied `{config, index, part, partKey, record}` per child component so untouched parts
     * incur zero setter calls or redraws during streaming updates.
     * @member {WeakMap<Neo.component.Base, Object>} #slotState=new WeakMap()
     * @private
     */
    #slotState = new WeakMap()
    /**
     * Guards against feeding programmatic `expanded` syncs back into {@link #expandedParts}.
     * @member {Boolean} #syncingExpanded=false
     * @private
     */
    #syncingExpanded = false

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);
        this.expandedParts ??= new Set()
    }

    /**
     * @summary Re-binds the footer {@link Neo.chat.BranchSwitcher} whenever {@link #branches} changes.
     * @param {Neo.chat.Branches|null} value    Incoming branches manager
     * @param {Neo.chat.Branches|null} oldValue Previous branches manager
     * @protected
     */
    afterSetBranches(value, oldValue) {
        let me = this;

        if (me.isConstructed) {
            me.syncBranchSwitcher();
            me.syncFooterVisibility()
        }
    }

    /**
     * @summary Re-reconciles rendered parts when {@link #partModules} changes at runtime.
     * @param {Object} value    New part-module map
     * @param {Object} oldValue Previous part-module map
     * @protected
     */
    afterSetPartModules(value, oldValue) {
        if (oldValue !== undefined && this.isConstructed) {
            this.reconcileParts(true)
        }
    }

    /**
     * @summary Reconciles message chrome and parts whenever {@link #record} is assigned.
     * @param {Object|null} value    Incoming message record
     * @param {Object|null} oldValue Previous message record
     * @protected
     */
    afterSetRecord(value, oldValue) {
        let me = this;

        if (me.isConstructed) {
            me.syncChrome();
            me.syncBranchSwitcher();
            me.syncActionButtons();
            me.reconcileParts()
        }
    }

    /**
     * @summary Updates Copy action visibility when {@link #showCopyAction} changes.
     * @param {Boolean} value    New visibility flag
     * @param {Boolean} oldValue Previous visibility flag
     * @protected
     */
    afterSetShowCopyAction(value, oldValue) {
        if (oldValue !== undefined && this.isConstructed) {
            this.syncActionButtons()
        }
    }

    /**
     * @summary Updates Retry action visibility when {@link #showRetryAction} changes.
     * @param {Boolean} value    New visibility flag
     * @param {Boolean} oldValue Previous visibility flag
     * @protected
     */
    afterSetShowRetryAction(value, oldValue) {
        if (oldValue !== undefined && this.isConstructed) {
            this.syncActionButtons()
        }
    }

    /**
     * @summary Attaches disclosure tracking listeners to a newly mounted part component.
     * @param {Neo.component.Base} child Part component instance
     * @protected
     */
    bindPartChild(child) {
        child?.on?.('expandedChange', this.onPartExpandedChange, this)
    }

    /**
     * @summary Unbinds part disclosure listeners before destroying the message view.
     * @param {...*} args Arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        let me             = this,
            partsContainer = me.getPartsContainer();

        if (partsContainer && !partsContainer.isDestroyed) {
            partsContainer.items?.forEach(child => {
                me.unbindPartChild(child)
            })
        }

        super.destroy(...args)
    }

    /**
     * @summary Formats a message timestamp string for display using the active locale.
     * @param {String|Number|Date|null|undefined} value Raw `record.createdAt` timestamp
     * @returns {String}
     * @protected
     */
    formatTimestamp(value) {
        if (value === null || value === undefined || value === '') {
            return ''
        }

        let date = value instanceof Date ? value : new Date(value);

        if (Number.isNaN(date.getTime())) {
            return String(value)
        }

        let locale = this.getLocaleProvider?.()?.getLocale?.() || undefined;

        try {
            return new Intl.DateTimeFormat(locale, {
                hour  : '2-digit',
                minute: '2-digit'
            }).format(date)
        } catch {
            return date.toISOString()
        }
    }

    /**
     * @summary Returns the shared auto-opened-on-failure Set associated with {@link #expandedParts}.
     * @returns {Set<String>|null}
     * @protected
     */
    getAutoOpenedParts() {
        let {expandedParts} = this;

        if (!expandedParts) {
            return null
        }

        let map  = MessageView.autoOpenedByExpandedParts,
            seen = map.get(expandedParts);

        if (!seen) {
            seen = new Set();
            map.set(expandedParts, seen)
        }

        return seen
    }

    /**
     * @summary Extracts the combined Markdown source from all text parts on a message record.
     * @param {Object|null} [record=this.record] Message record whose text parts are concatenated
     * @returns {String}
     * @protected
     */
    getCopyText(record=this.record) {
        let parts = record?.parts;

        if (!Array.isArray(parts)) {
            return ''
        }

        return parts
            .filter(part => part?.type === 'text' && typeof part.text === 'string' && part.text.length > 0)
            .map(part => part.text)
            .join('\n\n')
    }

    /**
     * @summary Returns the shared interrupt-draft `Map` associated with {@link #expandedParts}.
     * @returns {Map<String, Object>|null}
     * @protected
     */
    getInterruptDrafts() {
        let {expandedParts} = this;

        if (!expandedParts) {
            return null
        }

        let map    = MessageView.interruptDraftsByExpandedParts,
            drafts = map.get(expandedParts);

        if (!drafts) {
            drafts = new Map();
            map.set(expandedParts, drafts)
        }

        return drafts
    }

    /**
     * @summary Resolves the component config for a message part from {@link #partModules}, falling back to
     * {@link Neo.chat.part.Unknown} and stripping any message-derived `id` or `reference`.
     * @param {Object|null} part Message part object
     * @returns {Object}
     * @protected
     */
    getPartConfig(part) {
        let type  = part?.type,
            entry = type ? this.partModules?.[type] : null,
            config;

        if (Neo.typeOf(entry) === 'NeoClass') {
            config = {module: entry}
        } else if (Neo.isObject(entry)) {
            config = {...entry}
        } else {
            config = {module: UnknownPart}
        }

        if (!config.module && !config.className && !config.ntype) {
            config.module = UnknownPart
        }

        delete config.id;
        delete config.reference;

        return config
    }

    /**
     * @summary Computes the collision-free key used inside {@link #expandedParts} for a part slot.
     *
     * Encodes `[String(record.id), partToken]` as a JSON tuple where `partToken` is `String(part.id ?? part.toolCallId)`
     * when present and non-empty, or the numeric slot `index` otherwise. Because JSON escapes delimiters and
     * distinguishes strings from numbers, pairs such as `('m:1', 'p')` vs `('m', '1:p')` or explicit id `'0'`
     * vs fallback index `0` never collide.
     * @param {Object}      data        Part identity payload
     * @param {Number}      data.index  Slot index inside `record.parts`
     * @param {Object|null} data.part   Message part object
     * @param {Object|null} data.record Owning message record
     * @returns {String|null}
     * @protected
     */
    getPartKey({index, part, record}) {
        let recordId = record?.id;

        if (recordId === null || recordId === undefined) {
            return null
        }

        let rawPartId = part?.id ?? part?.toolCallId,
            partToken = rawPartId !== null && rawPartId !== undefined && rawPartId !== ''
                ? String(rawPartId)
                : index;

        return JSON.stringify([String(recordId), partToken])
    }

    /**
     * @summary Returns the sub-container holding rendered part components.
     * @returns {Neo.container.Base|null}
     * @protected
     */
    getPartsContainer() {
        return this.getReference('parts')
    }

    /**
     * @summary Resolves the localized sender label for a message role.
     * @param {String} role Message role (`'user'`, `'assistant'`, `'system'`, `'tool'`, or custom)
     * @returns {String}
     * @protected
     */
    getRoleLabel(role) {
        let key = `neo.chat.messageView.role.${role}`;

        if (Object.hasOwn(MessageView.i18n, key)) {
            return this.t(key)
        }

        return role ? Neo.capitalize(String(role)) : ''
    }

    /**
     * @summary Resolves the localized status label for a message lifecycle state.
     * @param {String} status Message status (`'streaming'`, `'complete'`, `'stopped'`, `'failed'`)
     * @returns {String}
     * @protected
     */
    getStatusLabel(status) {
        let key = `neo.chat.messageView.status.${status}`;

        if (Object.hasOwn(MessageView.i18n, key)) {
            return this.t(key)
        }

        return status ? Neo.capitalize(String(status)) : ''
    }

    /**
     * @summary Returns true when a resolved part component class declares a reactive `expanded` config.
     * @param {Function|null} targetClass Resolved Neo part class constructor
     * @returns {Boolean}
     * @protected
     */
    hasExpandedConfig(targetClass) {
        return Boolean(
            targetClass?.prototype &&
            Neo.hasPropertySetter(targetClass.prototype, 'expanded') &&
            'expanded' in targetClass.config
        )
    }

    /**
     * @summary Synchronizes action labels, header chrome, and initial parts after construction.
     * @protected
     */
    onConstructed() {
        super.onConstructed();

        let me       = this,
            switcher = me.getReference('branch-switcher');

        if (switcher && !switcher.isDestroyed) {
            me.observeConfig(switcher, 'hidden', () => {
                !me.isDestroyed && me.syncFooterVisibility()
            })
        }

        me.branches && me.syncBranchSwitcher();
        me.syncActionButtons();
        me.syncChrome();
        me.reconcileParts()
    }

    /**
     * @summary Copies the initiating message record's Markdown text to the active window's clipboard and fires `copy`.
     * @returns {Promise<Boolean>} True when the clipboard accepted the text write
     */
    async onCopyButtonClick() {
        let me     = this,
            record = me.record,
            text   = me.getCopyText(record),
            copied = false;

        if (!record || !text) {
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

        me.fire('copy', {
            component: me,
            copied,
            record,
            text
        });

        return copied
    }

    /**
     * @summary Re-resolves localized role, status, timestamp, and action labels when locale changes.
     * @param {Object} payload Locale change payload
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);

        let me = this;

        if (me.isConstructed && !me.isDestroying && !me.isDestroyed) {
            me.syncActionButtons();
            me.syncChrome()
        }
    }

    /**
     * @summary Mirrors part disclosure toggles into {@link #expandedParts}.
     * @param {Object} data Event payload emitted by a collapsible part child
     * @protected
     */
    onPartExpandedChange(data) {
        let me = this;

        if (me.#syncingExpanded || !me.expandedParts) {
            return
        }

        let slot    = me.#slotState.get(data.component),
            partKey = me.getPartKey({
                index : slot?.index ?? me.getPartsContainer()?.indexOf(data.component) ?? 0,
                part  : data.part ?? slot?.part,
                record: data.record ?? me.record
            }) ?? slot?.partKey;

        if (partKey) {
            if (slot) {
                slot.partKey = partKey
            }

            if (data.expanded) {
                me.expandedParts.add(partKey)
            } else {
                me.expandedParts.delete(partKey)
            }
        }
    }

    /**
     * @summary Fires the `retry` event for the currently displayed message record.
     */
    onRetryButtonClick() {
        let me = this;

        if (!me.record) {
            return
        }

        me.fire('retry', {
            component: me,
            record   : me.record
        })
    }

    /**
     * @summary Reconciles child components in the `parts` container slot-by-slot against `record.parts`.
     *
     * Same-class reusable children at slot `i` stay in place: when the effective registry config changes,
     * `container.Base#updateItemInPlace` reapplies the new config and resets omitted keys back to defaults;
     * when the effective config is unchanged, untouched `(record, part)` pairs incur zero writes or redraws
     * and live updates batch through `child.set({...})`. Mismatched slots are replaced and trailing surplus
     * children are destroyed. Shared {@link #expandedParts} state is applied identically at creation and reuse.
     * @param {Boolean} [forceReplace=false] True replaces existing part children so updated `partModules` configs apply cleanly
     * @protected
     */
    reconcileParts(forceReplace=false) {
        let me                = this,
            partsContainer    = me.getPartsContainer(),
            {record}          = me,
            nextParts         = Array.isArray(record?.parts) ? record.parts : [],
            nextLen           = nextParts.length,
            autoOpenedParts   = me.getAutoOpenedParts(),
            interruptDrafts   = me.getInterruptDrafts(),
            explicitInstances = new Set(),
            kept              = new Set(),
            structureDirty    = false,
            canReuse, child, config, configChanged, hasAutoOpened, hasDrafts, hasExpanded, i, insertConfig,
            isExpanded, nextConfig, part, partKey, patch, prevEntry, recordSwitched,
            targetClass, targetClassName, tracksDisclosure;

        if (!partsContainer || partsContainer.isDestroying || partsContainer.isDestroyed) {
            return
        }

        while (partsContainer.items.length > nextLen) {
            child = partsContainer.items[partsContainer.items.length - 1];
            me.unbindPartChild(child);
            partsContainer.removeAt(partsContainer.items.length - 1, true, true);
            structureDirty = true
        }

        for (i = 0; i < nextLen; i++) {
            part             = nextParts[i];
            config           = me.getPartConfig(part);
            targetClassName  = partsContainer.resolveItemClassName(config);
            targetClass      = config.module?.isClass ? config.module : (targetClassName ? Neo.ns(targetClassName) : null);
            child            = partsContainer.items[i];
            partKey          = me.getPartKey({index: i, part, record});
            hasAutoOpened    = Boolean(autoOpenedParts && targetClass?.config && 'autoOpenedParts' in targetClass.config);
            hasDrafts        = Boolean(interruptDrafts && targetClass?.config && 'drafts' in targetClass.config);
            hasExpanded      = me.hasExpandedConfig(targetClass);
            tracksDisclosure = Boolean(hasExpanded && partKey && me.expandedParts);
            isExpanded       = tracksDisclosure && me.expandedParts.has(partKey);
            canReuse         = !forceReplace && partsContainer.canReuseChild({
                child,
                config,
                explicitInstances,
                kept
            });

            if (canReuse) {
                kept.add(child);
                prevEntry      = me.#slotState.get(child);
                configChanged  = !prevEntry || !Neo.isEqual(prevEntry.config, config);
                recordSwitched = prevEntry?.record !== record
                    && (prevEntry?.record?.id ?? prevEntry?.record) !== (record?.id ?? record);

                me.#slotState.set(child, {config, index: i, part, partKey, record});

                if (configChanged) {
                    nextConfig        = Neo.clone(config, true, true);
                    nextConfig.record = record;
                    nextConfig.part   = part;

                    if (hasAutoOpened && nextConfig.autoOpenedParts === undefined) {
                        nextConfig.autoOpenedParts = autoOpenedParts
                    }

                    if (hasDrafts && nextConfig.drafts === undefined) {
                        nextConfig.drafts = interruptDrafts
                    }

                    if (tracksDisclosure) {
                        nextConfig.expanded = isExpanded
                    }

                    me.#syncingExpanded = true;

                    try {
                        partsContainer.updateItemInPlace({
                            child,
                            config: nextConfig,
                            index : i
                        })
                    } finally {
                        me.#syncingExpanded = false
                    }

                    if (tracksDisclosure && child.expanded !== isExpanded) {
                        if (child.expanded) {
                            me.expandedParts.add(partKey)
                        } else {
                            me.expandedParts.delete(partKey)
                        }
                    }

                    structureDirty = true
                } else {
                    if (tracksDisclosure && child.expanded !== isExpanded) {
                        me.#syncingExpanded = true;

                        try {
                            child.expanded = isExpanded
                        } finally {
                            me.#syncingExpanded = false
                        }
                    }

                    patch = {};

                    if (prevEntry.record !== record) {
                        patch.record = record
                    }

                    if (prevEntry.part !== part || recordSwitched) {
                        patch.part = part
                    }

                    if (Object.keys(patch).length > 0) {
                        child.set(patch)
                    }
                }
            } else {
                if (child) {
                    me.unbindPartChild(child);
                    partsContainer.removeAt(i, true, true)
                }

                insertConfig        = Neo.clone(config, true, true);
                insertConfig.part   = part;
                insertConfig.record = record;

                if (hasAutoOpened && insertConfig.autoOpenedParts === undefined) {
                    insertConfig.autoOpenedParts = autoOpenedParts
                }

                if (hasDrafts && insertConfig.drafts === undefined) {
                    insertConfig.drafts = interruptDrafts
                }

                if (tracksDisclosure) {
                    insertConfig.expanded = isExpanded
                }

                child = partsContainer.insert(i, insertConfig, true);
                kept.add(child);
                me.bindPartChild(child);
                me.#slotState.set(child, {config, index: i, part, partKey, record});

                if (tracksDisclosure && child.expanded && !isExpanded) {
                    me.expandedParts.add(partKey)
                }

                structureDirty = true
            }
        }

        if (structureDirty) {
            partsContainer.updateDepth = -1;
            partsContainer.update()
        }
    }

    /**
     * @summary Synchronizes built-in footer button labels, visibility, and footer collapse state.
     * @protected
     */
    syncActionButtons() {
        let me          = this,
            copyButton  = me.getReference('copy-button'),
            retryButton = me.getReference('retry-button'),
            copyLabel   = me.t('neo.chat.messageView.action.copy'),
            retryLabel  = me.t('neo.chat.messageView.action.retry'),
            copyConfig, retryConfig;

        if (copyButton) {
            copyConfig = {hidden: !me.showCopyAction};

            if (!copyButton.text || copyButton.text === me.#actionLabels.copy) {
                copyConfig.ariaLabel  = copyLabel;
                copyConfig.text       = copyLabel;
                me.#actionLabels.copy = copyLabel
            }

            copyButton.set(copyConfig)
        }

        if (retryButton) {
            retryConfig = {hidden: !me.showRetryAction};

            if (!retryButton.text || retryButton.text === me.#actionLabels.retry) {
                retryConfig.ariaLabel  = retryLabel;
                retryConfig.text       = retryLabel;
                me.#actionLabels.retry = retryLabel
            }

            retryButton.set(retryConfig)
        }

        me.syncFooterVisibility()
    }

    /**
     * @summary Synchronizes the footer {@link Neo.chat.BranchSwitcher} with {@link #branches} and the active {@link #record}.
     * @protected
     */
    syncBranchSwitcher() {
        let me       = this,
            switcher = me.getReference('branch-switcher');

        if (switcher && !switcher.isDestroyed) {
            let {branches} = me;

            if (!branches && !switcher.branches) {
                return
            }

            let messageId = branches ? (me.record?.id ?? null) : null;

            if (switcher.branches === branches && switcher.messageId === messageId) {
                return
            }

            switcher.set({branches, messageId})
        }
    }

    /**
     * @summary Synchronizes root role/status modifiers and header role, status, and timestamp indicators.
     * @protected
     */
    syncChrome() {
        let me           = this,
            {record}     = me,
            hasRecord    = Boolean(record),
            role         = hasRecord ? (record.role || 'assistant') : null,
            status       = hasRecord ? (record.status || 'complete') : null,
            createdAt    = hasRecord ? (record.createdAt ?? null) : null,
            header       = me.getReference('header'),
            roleCmp      = me.getReference('role'),
            statusCmp    = me.getReference('status'),
            timestampCmp = me.getReference('timestamp'),
            rootDirty    = false,
            formattedTime;

        if (me.#currentRole !== role) {
            if (me.#currentRole) {
                me.removeCls(`neo-chat-role-${me.#currentRole}`)
            }

            if (role) {
                me.addCls(`neo-chat-role-${role}`);
                me.vdom['data-role'] = role
            } else {
                delete me.vdom['data-role']
            }

            me.#currentRole = role;
            rootDirty       = true
        }

        if (me.#currentStatus !== status) {
            if (me.#currentStatus) {
                me.removeCls(`neo-chat-status-${me.#currentStatus}`)
            }

            if (status) {
                me.addCls(`neo-chat-status-${status}`);
                me.vdom['data-status'] = status
            } else {
                delete me.vdom['data-status']
            }

            me.#currentStatus = status;
            rootDirty         = true
        }

        me.toggleCls('neo-chat-empty', !hasRecord);

        if (rootDirty) {
            me.update()
        }

        if (header && me.headerConfig?.hidden === undefined) {
            header.hidden = !hasRecord
        }

        if (roleCmp) {
            roleCmp.text = role ? me.getRoleLabel(role) : ''
        }

        if (statusCmp) {
            let showStatus = hasRecord && status !== 'complete';

            statusCmp.set({
                hidden: !showStatus,
                text  : showStatus ? me.getStatusLabel(status) : ''
            })
        }

        if (timestampCmp) {
            formattedTime = me.formatTimestamp(createdAt);

            if (formattedTime) {
                timestampCmp.vdom.datetime = String(createdAt)
            } else {
                delete timestampCmp.vdom.datetime
            }

            timestampCmp.set({
                hidden: !formattedTime,
                text  : formattedTime
            })
        }
    }

    /**
     * @summary Hides the footer whenever no record is bound or every footer child (including {@link Neo.chat.BranchSwitcher}) is hidden.
     * @protected
     */
    syncFooterVisibility() {
        let me     = this,
            footer = me.getReference('footer');

        if (footer && !footer.isDestroyed && me.footerConfig?.hidden === undefined) {
            footer.hidden = !me.record || (footer.items.length > 0 && footer.items.every(item => item.hidden))
        }
    }

    /**
     * @summary Detaches disclosure listeners from a part child prior to removal or destruction.
     * @param {Neo.component.Base} child Part component instance
     * @protected
     */
    unbindPartChild(child) {
        child?.un?.('expandedChange', this.onPartExpandedChange, this)
    }
}

/**
 * Fires after the Copy action finishes attempting to copy the initiating message record's Markdown source.
 * @event copy
 * @param {Object}               data
 * @param {Neo.chat.MessageView} data.component
 * @param {Boolean}              data.copied
 * @param {Object|null}          data.record
 * @param {String}               data.text
 */

/**
 * Fires when the Try again action is activated for the current message.
 * @event retry
 * @param {Object}               data
 * @param {Neo.chat.MessageView} data.component
 * @param {Object|null}          data.record
 */

Catalog.registerDefaults(MessageView.i18n, 'Neo.chat.MessageView');
export default Neo.setupClass(MessageView);
