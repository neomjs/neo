import Button                    from '../button/Base.mjs';
import Catalog                   from '../localization/Catalog.mjs';
import ClassSystemUtil           from '../util/ClassSystem.mjs';
import Component                 from '../component/Base.mjs';
import Composer                  from './Composer.mjs';
import Container                 from '../container/Base.mjs';
import ContainerController       from './ContainerController.mjs';
import EmptyState                from '../component/EmptyState.mjs';
import MessageList               from './MessageList.mjs';
import MessageView               from './MessageView.mjs';
import Session                   from './Session.mjs';
import {isDescriptor, mergeFrom} from '../core/ConfigSymbols.mjs';

/**
 * @summary Complete conversational container wiring {@link Neo.chat.Session}, {@link Neo.component.EmptyState},
 * prompt suggestions, {@link Neo.chat.MessageList}, {@link Neo.chat.MessageView}, and {@link Neo.chat.Composer}
 * through {@link Neo.chat.ContainerController}.
 *
 * All conversation children (`empty`, `suggestions`, `list`, `error`, `status`, `composer`) sit inside a single keyed
 * `body` container so multi-window popout mechanics can move the live conversation as one piece while preserving
 * scroll position, drafts, and open part disclosures. Applications customize the empty screen, message list, and
 * composer declaratively via {@link #emptyConfig}, {@link #listConfig}, and {@link #composerConfig} (`[mergeFrom]`)
 * without overriding `createItems()`, and subclasses customize state sentences via {@link #getStateText}.
 *
 * Multiple `Neo.chat.Container` instances can share the same {@link Neo.chat.Session} across windows: sessions
 * instantiated from a config object are owned and destroyed with the container, whereas supplied `Session` instances
 * stay alive when any single container closes.
 *
 * @class Neo.chat.Container
 * @extends Neo.container.Base
 */
class ChatContainer extends Container {
    /**
     * Valid derived container UI states exposed via {@link #state}.
     * @member {String[]} states=['empty','idle','waitingFirstToken','running','waiting','failed']
     * @protected
     * @static
     */
    static states = ['empty', 'idle', 'waitingFirstToken', 'running', 'waiting', 'failed']
    /**
     * Canonical English defaults and translator context owned by `Neo.chat.Container`.
     * @member {Object.<String, {context: String, default: String|Object, params?: String[]}>} i18n
     * @static
     */
    static i18n = {
        'neo.chat.container.emptyDescription': {
            context: 'Secondary guidance shown on the empty chat screen before any messages are sent',
            default: 'Send a message below or choose a suggestion to begin.'
        },
        'neo.chat.container.errorFallback': {
            context: 'Fallback one-sentence error description shown when an agent run fails without a specific error message',
            default: 'The agent could not finish the response. Please try again.'
        },
        'neo.chat.container.errorTitle': {
            context: 'Heading shown on the chat failure banner when an agent run fails',
            default: 'Something went wrong'
        },
        'neo.chat.container.retry': {
            context: 'Button label offering to retry a failed chat run',
            default: 'Try again'
        },
        'neo.chat.container.state.empty': {
            context: 'Default state sentence when the conversation has no messages yet',
            default: 'Start a conversation'
        },
        'neo.chat.container.state.running': {
            context: 'Live status sentence while the agent is streaming tokens',
            default: 'Responding…'
        },
        'neo.chat.container.state.waiting': {
            context: 'Live status sentence telling the user to answer the interrupt prompt rendered in the conversation above',
            default: 'Answer the question above to continue.'
        },
        'neo.chat.container.state.waitingFirstToken': {
            context: 'Immediate live status sentence shown between sending a message and receiving the first assistant token',
            default: 'Thinking…'
        },
        'neo.chat.container.suggestionsLabel': {
            context: 'Accessible group label for the starter prompt suggestion buttons on the empty chat screen',
            default: 'Suggested prompts'
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.chat.Container'
         * @protected
         */
        className: 'Neo.chat.Container',
        /**
         * @member {String} ntype='chat-container'
         * @protected
         */
        ntype: 'chat-container',
        /**
         * @member {String[]} baseCls=['neo-chat-container','neo-container']
         */
        baseCls: ['neo-chat-container', 'neo-container'],
        /**
         * Deep-merged configuration overrides applied to the `composer` slot ({@link Neo.chat.Composer}) via `[mergeFrom]`.
         * Construction-time config read when the child is created.
         * @member {Object|null} composerConfig_={[isDescriptor]: true, merge: 'deep', value: null}
         * @reactive
         */
        composerConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * View controller connecting composer, suggestion, retry, and interrupt actions to {@link #session}.
         * @member {Neo.chat.ContainerController} controller=ContainerController
         */
        controller: ContainerController,
        /**
         * Deep-merged configuration overrides applied to the `empty` slot ({@link Neo.component.EmptyState}) via `[mergeFrom]`.
         * Construction-time config read when the child is created.
         * @member {Object} emptyConfig_={[isDescriptor]: true, clone: 'deep', merge: 'deep', value: {contentAlign: 'center', ui: 'plain'}}
         * @reactive
         */
        emptyConfig_: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                contentAlign: 'center',
                ui          : 'plain'
            }
        },
        /**
         * Keyed composite layout wrapping `empty`, `suggestions`, `list`, `error`, `status`, and `composer` inside one
         * inner `body` container so popout mechanics can move the whole conversation as a single unit.
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                body: {
                    cls      : ['neo-chat-container-body'],
                    flex     : 1,
                    layout   : {align: 'stretch', ntype: 'vbox'},
                    module   : Container,
                    reference: 'body',
                    weight   : 20,
                    items    : {
                        empty: {
                            [mergeFrom]: 'emptyConfig',
                            baseCls    : ['neo-chat-container-empty', 'neo-empty-state'],
                            flex       : 1,
                            module     : EmptyState,
                            reference  : 'empty',
                            weight     : 10
                        },
                        suggestions: {
                            cls      : ['neo-chat-container-suggestions'],
                            flex     : 'none',
                            hidden   : true,
                            layout   : 'base',
                            module   : Container,
                            reference: 'suggestions',
                            vdom     : {role: 'group'},
                            weight   : 20
                        },
                        list: {
                            [mergeFrom]: 'listConfig',
                            flex       : 1,
                            hidden     : true,
                            module     : MessageList,
                            reference  : 'list',
                            weight     : 30
                        },
                        error: {
                            actionHandler: 'retry',
                            baseCls      : ['neo-chat-container-error', 'neo-empty-state'],
                            contentAlign : 'start',
                            flex         : 'none',
                            hidden       : true,
                            module       : EmptyState,
                            reference    : 'error',
                            weight       : 33
                        },
                        status: {
                            cls      : ['neo-chat-container-status'],
                            flex     : 'none',
                            hidden   : true,
                            module   : Component,
                            reference: 'status',
                            vdom     : {'aria-live': 'polite', role: 'status'},
                            weight   : 35
                        },
                        composer: {
                            [mergeFrom]: 'composerConfig',
                            flex       : 'none',
                            listeners  : {
                                send: 'send',
                                stop: 'stop'
                            },
                            module   : Composer,
                            reference: 'composer',
                            weight   : 40
                        }
                    }
                }
            }
        },
        /**
         * @member {Object} layout={align:'stretch',ntype:'vbox'}
         */
        layout: {
            align: 'stretch',
            ntype: 'vbox'
        },
        /**
         * Deep-merged configuration overrides applied to the `list` slot ({@link Neo.chat.MessageList}) via `[mergeFrom]`.
         * Defaults to {@link Neo.chat.MessageView} with controller `retry` and `resolve` bindings so applications can
         * supply `listConfig: {itemConfig: {module: CustomView}}` or partial overrides without losing defaults.
         * @member {Object} listConfig_={[isDescriptor]: true, clone: 'deep', merge: 'deep', value: Object}
         * @reactive
         */
        listConfig_: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                itemConfig: {
                    module: MessageView
                },
                listConfig: {
                    itemDefaults: {
                        listeners  : {retry: 'retry'},
                        partModules: {
                            interrupt: {
                                listeners: {resolve: 'resolve'}
                            }
                        }
                    }
                }
            }
        },
        /**
         * Participates in its owning locale provider's `Set<Component>` registry.
         * @member {Boolean} localized=true
         * @reactive
         */
        localized: true,
        /**
         * Active {@link Neo.chat.Session} instance or config object. Sessions built from a config object are
         * owned and destroyed on swap or teardown; supplied instances stay alive. When `null`, the composer is disabled.
         * @member {Neo.chat.Session|Object|null} session_={[isDescriptor]: true, clone: 'none', cloneOnGet: 'none', isEqual: (a, b) => a === b, value: null}
         * @reactive
         */
        session_: {
            [isDescriptor]: true,
            clone         : 'none',
            cloneOnGet    : 'none',
            isEqual       : (a, b) => a === b,
            value         : null
        },
        /**
         * Derived conversation presentation state (`'empty'`, `'idle'`, `'waitingFirstToken'`, `'running'`,
         * `'waiting'`, or `'failed'`).
         * @member {String} state_='empty'
         * @reactive
         */
        state_: 'empty',
        /**
         * Starter prompt buttons rendered on the empty screen, each `{label, text?}`. When `text` is omitted,
         * clicking the button sends `label`.
         * @member {Array<{label: String, text?: String}>} suggestions_=[]
         * @reactive
         */
        suggestions_: []
    }

    /**
     * Guards internal writes to {@link #state_} so external callers cannot desynchronize derived state.
     * @member {Boolean} #allowStateWrite=false
     * @private
     */
    #allowStateWrite = false
    /**
     * True between {@link #beforeSetSession} and {@link #afterSetSession} when this container created the session.
     * @member {Boolean} #buildsSession=false
     * @private
     */
    #buildsSession = false
    /**
     * Shared map of half-typed interrupt answers passed to pooled {@link Neo.chat.part.Interrupt} cards so
     * unsent responses survive row recycling across long conversations and swap cleanly with {@link #session_}.
     * @member {Map<String, Object>} #interruptDrafts=new Map()
     * @private
     */
    #interruptDrafts = new Map()
    /**
     * Last localized default title/description applied to the `empty` slot so app-supplied overrides survive locale switches.
     * @member {Object} #lastEmptyLabels={}
     * @private
     */
    #lastEmptyLabels = {}
    /**
     * Last observed `session.status` used to detect transitions into `'running'` for accurate first-token detection.
     * @member {String|null} #observedStatus=null
     * @private
     */
    #observedStatus = null
    /**
     * Currently bound {@link Neo.chat.store.Messages} whose `mutate` and `recordChange` listeners are registered.
     * @member {Neo.data.Store|null} #observedStore=null
     * @private
     */
    #observedStore = null
    /**
     * Session instance created by this container from a config object; destroyed on replacement or teardown.
     * @member {Neo.chat.Session|null} #ownedSession=null
     * @private
     */
    #ownedSession = null
    /**
     * Latches true once the active `'running'` turn has produced visible assistant output so intermediate tool calls
     * and message transitions stay in `'running'` until `session.status` changes.
     * @member {Boolean} #runHasOutput=false
     * @private
     */
    #runHasOutput = false
    /**
     * Trailing record id observed when the active run started so retries and interrupt resumes wait for fresh output.
     * @member {String|null} #runStartLastId=null
     * @private
     */
    #runStartLastId = null
    /**
     * Per-session unsent composer drafts preserved across session swaps without leaking destroyed sessions.
     * @member {WeakMap<Neo.chat.Session, Object>} #sessionDrafts=new WeakMap()
     * @private
     */
    #sessionDrafts = new WeakMap()
    /**
     * Per-session unsent interrupt-card drafts preserved across session swaps without leaking destroyed sessions.
     * @member {WeakMap<Neo.chat.Session, Map<String, Object>>} #sessionInterruptDrafts=new WeakMap()
     * @private
     */
    #sessionInterruptDrafts = new WeakMap()
    /**
     * Cleanup callbacks returned by `observeConfig` subscriptions on the active session.
     * @member {Function[]} #sessionObservers=[]
     * @private
     */
    #sessionObservers = []
    /**
     * Store listener descriptor bound to {@link #observedStore} for symmetric cleanup on swap or destroy.
     * @member {Object|null} #storeListeners=null
     * @private
     */
    #storeListeners = null

    /**
     * @summary Re-binds observers, store, composer draft/disabled state, and presentation when {@link #session_} changes.
     * @param {Neo.chat.Session|null} value    Incoming session instance
     * @param {Neo.chat.Session|null} oldValue Previous session instance
     * @protected
     */
    afterSetSession(value, oldValue) {
        let me       = this,
            composer = me.isConstructed ? me.getComposer() : null;

        if (oldValue !== undefined && oldValue) {
            if (composer && !composer.isDestroyed) {
                me.#sessionDrafts.set(oldValue, composer.draft)
            }

            me.#sessionInterruptDrafts.set(oldValue, new Map(me.#interruptDrafts))
        }

        me.unbindSession();

        if (oldValue && oldValue === me.#ownedSession && !oldValue.isDestroyed) {
            oldValue.destroy()
        }

        me.#ownedSession  = me.#buildsSession ? value : null;
        me.#buildsSession = false;

        if (me.isConstructed) {
            me.#interruptDrafts.clear();

            if (value) {
                let savedInterrupts = me.#sessionInterruptDrafts.get(value);

                if (savedInterrupts) {
                    for (const [key, entry] of savedInterrupts) {
                        me.#interruptDrafts.set(key, entry)
                    }
                }
            }

            if (oldValue !== undefined && composer && !composer.isDestroyed) {
                composer.draft = value ? (me.#sessionDrafts.get(value) || {files: [], text: ''}) : {files: [], text: ''}
            }

            me.bindSession(value, true);
            me.syncAll()
        }
    }

    /**
     * @summary Updates root state modifier classes and `data-state` attribute whenever {@link #state_} changes.
     * @param {String}      value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetState(value, oldValue) {
        let me = this;

        if (oldValue && oldValue !== value) {
            me.removeCls(`neo-chat-container-state-${oldValue}`)
        }

        if (value) {
            me.addCls(`neo-chat-container-state-${value}`);
            me.vdom['data-state'] = value
        } else {
            delete me.vdom['data-state']
        }

        me.isConstructed && me.update()
    }

    /**
     * @summary Rebuilds starter prompt buttons in the `suggestions` container when {@link #suggestions_} changes.
     * @param {Array<{label: String, text?: String}>} value
     * @param {Array<{label: String, text?: String}>} oldValue
     * @protected
     */
    afterSetSuggestions(value, oldValue) {
        let me = this;

        if (me.isConstructed) {
            me.syncSuggestions();
            me.syncEmptyAndStatus()
        }
    }

    /**
     * @summary Normalizes a config object, class, or instance into a {@link Neo.chat.Session} only when set, preserving `null`.
     * @param {Neo.chat.Session|Object|Function|null} value
     * @param {Neo.chat.Session|null}                 oldValue
     * @returns {Neo.chat.Session|null}
     * @protected
     */
    beforeSetSession(value, oldValue) {
        let me = this;

        if (!value) {
            me.#buildsSession = false;
            return null
        }

        if (Neo.typeOf(value) === 'NeoInstance') {
            me.#buildsSession = false;
            return value
        }

        let instance = ClassSystemUtil.beforeSetInstance(value, Session);

        me.#buildsSession = Boolean(instance && instance !== value);
        return instance
    }

    /**
     * @summary Guards {@link #state_} against external writes while allowing valid internal state transitions.
     * @param {String} value
     * @param {String} oldValue
     * @returns {String}
     * @protected
     */
    beforeSetState(value, oldValue) {
        if (oldValue === undefined) {
            return this.#allowStateWrite && ChatContainer.states.includes(value) ? value : 'empty'
        }

        return this.#allowStateWrite && ChatContainer.states.includes(value) ? value : oldValue
    }

    /**
     * @summary Normalizes {@link #suggestions_} into an array of `{label, text}` entries.
     * @param {Array<Object|String>|null} value
     * @returns {Array<{label: String, text: String}>}
     * @protected
     */
    beforeSetSuggestions(value) {
        if (!Array.isArray(value)) {
            return []
        }

        return value
            .map(entry => {
                if (Neo.isString(entry)) {
                    let trimmed = entry.trim();

                    return trimmed ? {label: trimmed, text: trimmed} : null
                }

                if (entry && typeof entry === 'object' && Neo.isString(entry.label) && entry.label.trim().length > 0) {
                    let label = entry.label.trim(),
                        text  = Neo.isString(entry.text) && entry.text.length > 0 ? entry.text : label;

                    return {label, text}
                }

                return null
            })
            .filter(Boolean)
    }

    /**
     * @summary Subscribes to `status` and `store` changes on `session` and binds its backing message store.
     * @param {Neo.chat.Session|null} session
     * @param {Boolean}               [isAttach=false] True when initially attaching to an existing session
     * @protected
     */
    bindSession(session, isAttach=false) {
        let me = this;

        me.unbindSession();

        if (!session || session.isDestroyed) {
            return
        }

        me.#sessionObservers.push(
            me.observeConfig(session, 'status', () => {
                !me.isDestroyed && me.syncAll()
            }),
            me.observeConfig(session, 'store', store => {
                if (!me.isDestroyed) {
                    me.bindStore(store);
                    me.syncAll()
                }
            })
        );

        me.bindStore(session.store);
        me.syncRunStartState(isAttach)
    }

    /**
     * @summary Subscribes to `mutate` and `recordChange` on the session's message store for streaming/empty state updates.
     * @param {Neo.data.Store|null} store
     * @protected
     */
    bindStore(store) {
        let me = this;

        me.unbindStore();

        if (!store || store.isDestroyed) {
            return
        }

        me.#observedStore  = store;
        me.#storeListeners = {
            mutate      : me.onStoreUpdate,
            recordChange: me.onStoreUpdate,
            scope       : me
        };
        store.on(me.#storeListeners)
    }

    /**
     * @summary Computes the current UI state from {@link #session} status and store contents.
     * @returns {'empty'|'idle'|'waitingFirstToken'|'running'|'waiting'|'failed'}
     * @protected
     */
    deriveState() {
        let me      = this,
            session = me.session,
            store   = session?.store,
            count   = store?.count || 0;

        if (!session) {
            return 'empty'
        }

        if (session.status === 'failed') {
            return 'failed'
        }

        if (session.status === 'waiting') {
            return 'waiting'
        }

        if (session.status === 'running') {
            if (!me.#runHasOutput && me.hasRunOutput(store)) {
                me.#runHasOutput = true
            }

            return me.#runHasOutput ? 'running' : 'waitingFirstToken'
        }

        return count === 0 ? 'empty' : 'idle'
    }

    /**
     * @summary Unbinds all session/store listeners and destroys only a session created by this container (never a shared instance).
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.unbindSession();
        me.#interruptDrafts.clear();

        if (me.#ownedSession && !me.#ownedSession.isDestroyed) {
            me.#ownedSession.destroy()
        }

        me.#ownedSession = null;

        super.destroy(...args)
    }

    /**
     * @summary Returns the inner conversation container holding `empty`, `suggestions`, `list`, `error`, `status`, and `composer`.
     * @returns {Neo.container.Base|null}
     */
    getBody() {
        return this.items?.find(item => item.reference === 'body') || null
    }

    /**
     * @summary Returns a direct keyed child of {@link #getBody} without descending into nested message or composer trees.
     * @param {String} reference Direct child reference key inside `body`
     * @returns {Neo.component.Base|null}
     * @protected
     */
    getBodySlot(reference) {
        return this.getBody()?.items?.find(item => item.reference === reference) || null
    }

    /**
     * @summary Returns the {@link Neo.chat.Composer} child in the `composer` slot.
     * @returns {Neo.chat.Composer|null}
     */
    getComposer() {
        return this.getBodySlot('composer')
    }

    /**
     * @summary Returns the {@link Neo.component.EmptyState} child in the `empty` slot.
     * @returns {Neo.component.EmptyState|null}
     */
    getEmptyState() {
        return this.getBodySlot('empty')
    }

    /**
     * @summary Returns the {@link Neo.component.EmptyState} child in the `error` slot.
     * @returns {Neo.component.EmptyState|null}
     */
    getErrorState() {
        return this.getBodySlot('error')
    }

    /**
     * @summary Formats an error message from the failed turn as one clean sentence, falling back to localized copy.
     * @returns {String}
     * @protected
     */
    getFailureDescription() {
        let me       = this,
            store    = me.session?.store,
            rawError = null,
            i, msg, rec;

        if (store) {
            for (i = store.count - 1; i >= 0; i--) {
                rec = store.getAt(i);
                msg = rec?.metadata?.error?.message ?? (Neo.isString(rec?.metadata?.error) ? rec.metadata.error : null);

                if (Neo.isString(msg) && msg.trim().length > 0) {
                    rawError = msg.trim();
                    break
                }
            }
        }

        if (!rawError) {
            return me.t('neo.chat.container.errorFallback')
        }

        let singleLine = rawError.replace(/\s+/g, ' '),
            sentence   = singleLine.match(/^.+?[.!?](?=\s|$)/)?.[0] || singleLine;

        return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`
    }

    /**
     * @summary Returns the {@link Neo.chat.MessageList} child in the `list` slot.
     * @returns {Neo.chat.MessageList|null}
     */
    getList() {
        return this.getBodySlot('list')
    }

    /**
     * @summary Resolves the message id targeted when the user triggers a container-level "Try again" action.
     * @returns {String|null}
     */
    getRetryMessageId() {
        let store = this.session?.store,
            i, rec;

        if (!store || store.count === 0) {
            return null
        }

        for (i = store.count - 1; i >= 0; i--) {
            rec = store.getAt(i);
            if (rec?.status === 'failed') {
                return rec.id
            }
        }

        for (i = store.count - 1; i >= 0; i--) {
            rec = store.getAt(i);
            if (rec?.role === 'user') {
                return rec.id
            }
        }

        return store.getAt(store.count - 1)?.id ?? null
    }

    /**
     * @summary Returns the user-facing sentence for a derived container state. Override in a subclass to customize state copy.
     * @param {'empty'|'idle'|'waitingFirstToken'|'running'|'waiting'|'failed'} state
     * @returns {String}
     */
    getStateText(state) {
        let me = this;

        if (state === 'failed') {
            return me.getFailureDescription()
        }

        let key = `neo.chat.container.state.${state}`;

        return Object.hasOwn(ChatContainer.i18n, key) ? me.t(key) : ''
    }

    /**
     * @summary Returns the live status indicator component in the `status` slot.
     * @returns {Neo.component.Base|null}
     */
    getStatusIndicator() {
        return this.getBodySlot('status')
    }

    /**
     * @summary Returns the prompt suggestions container in the `suggestions` slot.
     * @returns {Neo.container.Base|null}
     */
    getSuggestionsContainer() {
        return this.getBodySlot('suggestions')
    }

    /**
     * @summary Returns true once the trailing assistant message of the active run has produced visible part content.
     * @param {Neo.data.Store|null} store
     * @returns {Boolean}
     * @protected
     */
    hasAssistantTurnOutput(store) {
        if (!store || store.count === 0) {
            return false
        }

        let last = store.getAt(store.count - 1);

        if (!last || last.role !== 'assistant' || !Array.isArray(last.parts) || last.parts.length === 0) {
            return false
        }

        return last.parts.some(part => {
            if (!part) {
                return false
            }

            if (part.type === 'text' || part.type === 'reasoning') {
                return typeof part.text === 'string' && part.text.length > 0
            }

            return true
        })
    }

    /**
     * @summary Returns true once the active run has produced visible assistant output in `store`.
     * @param {Neo.data.Store|null} store
     * @returns {Boolean}
     * @protected
     */
    hasRunOutput(store) {
        if (!store || store.count === 0) {
            return false
        }

        let last = store.getAt(store.count - 1);

        if (!last || last.role !== 'assistant' || !this.hasAssistantTurnOutput(store)) {
            return false
        }

        return last.id !== this.#runStartLastId ||
            last.status === 'streaming' ||
            last.parts.some(part => part?.type === 'toolCall' && part.status === 'running')
    }

    /**
     * @summary Returns true when the trailing record is an assistant message currently streaming visible content or a running tool call.
     * @param {Neo.data.Store|null} store
     * @returns {Boolean}
     * @protected
     */
    hasStreamingAssistantOutput(store) {
        if (!store || store.count === 0) {
            return false
        }

        let last = store.getAt(store.count - 1);

        if (!last || last.role !== 'assistant' || !Array.isArray(last.parts) || last.parts.length === 0) {
            return false
        }

        let isStreaming = last.status === 'streaming' ||
            last.parts.some(part => part?.type === 'toolCall' && part.status === 'running');

        return isStreaming && this.hasAssistantTurnOutput(store)
    }

    /**
     * @summary Wires the initial session, shared interrupt-draft map, suggestions, and localized copy after child items are constructed.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.wireInterruptDrafts();
        me.syncSuggestions();
        me.bindSession(me.session, true);
        me.syncAll()
    }

    /**
     * @summary Refreshes localized empty-screen, error, suggestion-group, and live status copy on locale switches.
     * @param {Object} payload
     */
    onLocaleChange(payload) {
        let me = this;

        super.onLocaleChange(payload);

        if (me.isConstructed && !me.isDestroying && !me.isDestroyed) {
            me.syncAll()
        }
    }

    /**
     * @summary Re-evaluates derived state whenever the session's message store mutates or streams a token.
     * @protected
     */
    onStoreUpdate() {
        !this.isDestroyed && this.syncAll()
    }

    /**
     * @summary Internal setter wrapper for the guarded {@link #state_} config.
     * @param {String} value
     * @protected
     */
    setStateValue(value) {
        let me = this;

        if (me.isDestroyed || me.state === value) {
            return
        }

        me.#allowStateWrite = true;
        try {
            me.state = value
        } finally {
            me.#allowStateWrite = false
        }
    }

    /**
     * @summary Synchronizes derived state, message list store/visibility, empty/error screen, status indicator, and composer.
     * @protected
     */
    syncAll() {
        let me = this;

        me.syncRunStartState(false);

        let nextState = me.deriveState();

        me.setStateValue(nextState);
        me.syncList();
        me.syncEmptyAndStatus();
        me.syncComposer()
    }

    /**
     * @summary Synchronizes the composer's disabled state (when `session` is `null`) and Stop/Send `running` mode.
     * @protected
     */
    syncComposer() {
        let me       = this,
            composer = me.getComposer(),
            session  = me.session;

        if (!composer || composer.isDestroyed) {
            return
        }

        composer.set({
            disabled: !session,
            running : session?.status === 'running'
        })
    }

    /**
     * @summary Updates the `empty`, `error`, `suggestions`, and live `status` slots for the current state.
     * @protected
     */
    syncEmptyAndStatus() {
        let me             = this,
            empty          = me.getEmptyState(),
            errorCmp       = me.getErrorState(),
            suggestionsCmp = me.getSuggestionsContainer(),
            statusCmp      = me.getStatusIndicator(),
            hasSession     = Boolean(me.session),
            {state}        = me,
            isFailed       = state === 'failed',
            isEmpty        = state === 'empty',
            showStatus     = state === 'waitingFirstToken' || state === 'running' || state === 'waiting';

        if (empty && !empty.isDestroyed) {
            let patch = {hidden: !isEmpty};

            if (isEmpty) {
                let defaultTitle = me.getStateText('empty'),
                    defaultDesc  = me.t('neo.chat.container.emptyDescription');

                if (me.emptyConfig?.text === undefined && (!empty.text || empty.text === me.#lastEmptyLabels.text)) {
                    patch.text               = defaultTitle;
                    me.#lastEmptyLabels.text = defaultTitle
                }

                if (me.emptyConfig?.description === undefined && (!empty.description || empty.description === me.#lastEmptyLabels.description)) {
                    patch.description               = defaultDesc;
                    me.#lastEmptyLabels.description = defaultDesc
                }
            }

            empty.set(patch)
        }

        if (errorCmp && !errorCmp.isDestroyed) {
            if (isFailed) {
                errorCmp.set({
                    actionText : me.t('neo.chat.container.retry'),
                    description: me.getStateText('failed'),
                    hidden     : false,
                    text       : me.t('neo.chat.container.errorTitle')
                })
            } else {
                errorCmp.hidden = true
            }
        }

        if (suggestionsCmp && !suggestionsCmp.isDestroyed) {
            suggestionsCmp.vdom['aria-label'] = me.t('neo.chat.container.suggestionsLabel');
            suggestionsCmp.hidden             = !(isEmpty && hasSession && me.suggestions.length > 0);
            suggestionsCmp.update()
        }

        if (statusCmp && !statusCmp.isDestroyed) {
            let text = showStatus ? me.getStateText(state) : '';

            statusCmp.set({
                hidden: !showStatus || !text,
                text
            })
        }
    }

    /**
     * @summary Binds {@link #session}'s message store to the `list` slot and keeps messages visible whenever records exist.
     * @protected
     */
    syncList() {
        let me          = this,
            list        = me.getList(),
            store       = me.session?.store || null,
            hasMessages = Boolean(store && store.count > 0);

        if (!list || list.isDestroyed) {
            return
        }

        if (list.store !== store) {
            list.store = store
        }

        list.hidden = !hasMessages
    }

    /**
     * @summary Tracks transitions into `'running'` so fresh runs, retries, and resumes wait for new output before latching `'running'`.
     * @param {Boolean} [isAttach=false] True when attaching to a session that may already be mid-stream
     * @protected
     */
    syncRunStartState(isAttach=false) {
        let me     = this,
            status = me.session?.status ?? null,
            store  = me.session?.store ?? null;

        if (status !== 'running') {
            me.#observedStatus = status;
            me.#runHasOutput   = false;
            me.#runStartLastId = null;
            return
        }

        if (me.#observedStatus !== 'running') {
            me.#observedStatus = 'running';
            me.#runStartLastId = store?.count ? store.getAt(store.count - 1)?.id ?? null : null;
            me.#runHasOutput   = Boolean(isAttach && me.hasStreamingAssistantOutput(store))
        }
    }

    /**
     * @summary Renders starter prompt {@link Neo.button.Base} items into the `suggestions` container.
     * @protected
     */
    syncSuggestions() {
        let me        = this,
            container = me.getSuggestionsContainer();

        if (!container || container.isDestroyed) {
            return
        }

        container.removeAll(true, true);

        if (me.suggestions.length > 0) {
            container.add(me.suggestions.map(item => ({
                cls           : ['neo-chat-container-suggestion'],
                handler       : 'onSuggestionClick',
                module        : Button,
                suggestionText: item.text,
                text          : item.label,
                ui            : 'secondary'
            })), true)
        }

        container.update()
    }

    /**
     * @summary Removes all session config observers and message store listeners cleanly.
     * @protected
     */
    unbindSession() {
        let me = this;

        for (const cleanup of me.#sessionObservers) {
            cleanup?.()
        }

        me.#sessionObservers = [];
        me.#observedStatus   = null;
        me.#runHasOutput     = false;
        me.#runStartLastId   = null;
        me.unbindStore()
    }

    /**
     * @summary Detaches `mutate` and `recordChange` listeners from {@link #observedStore}.
     * @protected
     */
    unbindStore() {
        let me = this;

        if (me.#observedStore && me.#storeListeners) {
            me.#observedStore.un(me.#storeListeners)
        }

        me.#observedStore  = null;
        me.#storeListeners = null
    }

    /**
     * @summary Binds this container's shared interrupt-draft map to the message list's `expandedParts` identity.
     * @protected
     */
    wireInterruptDrafts() {
        let me            = this,
            expandedParts = me.getList()?.expandedParts;

        if (expandedParts) {
            MessageView.interruptDraftsByExpandedParts?.set(expandedParts, me.#interruptDrafts)
        }
    }
}

Catalog.registerDefaults(ChatContainer.i18n, 'Neo.chat.Container');

export default Neo.setupClass(ChatContainer);
