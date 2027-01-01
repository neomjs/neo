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
 * All conversation children (`empty`, `suggestions`, `list`, `status`, `composer`) sit inside a single keyed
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
        'neo.chat.container.emptyTitle': {
            context: 'Primary heading shown on the empty chat screen before any messages are sent',
            default: 'Start a conversation'
        },
        'neo.chat.container.errorFallback': {
            context: 'Fallback one-sentence error description shown when an agent run fails without a specific error message',
            default: 'The agent could not finish the response. Please try again.'
        },
        'neo.chat.container.errorTitle': {
            context: 'Heading shown on the chat failure banner or empty-state error view',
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
        'neo.chat.container.state.failed': {
            context: 'Default state sentence when the most recent agent run failed',
            default: 'Something went wrong. Try again.'
        },
        'neo.chat.container.state.running': {
            context: 'Live status sentence while the agent is streaming tokens',
            default: 'Responding…'
        },
        'neo.chat.container.state.waiting': {
            context: 'Live status sentence while the agent is paused awaiting user approval or input',
            default: 'Waiting for your response…'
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
         * @member {Object|null} composerConfig={[isDescriptor]: true, merge: 'deep', value: null}
         */
        composerConfig: {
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
         * @member {Object|null} emptyConfig={[isDescriptor]: true, merge: 'deep', value: null}
         */
        emptyConfig: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Keyed composite layout wrapping `empty`, `suggestions`, `list`, `status`, and `composer` inside one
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
                            [mergeFrom]  : 'emptyConfig',
                            actionHandler: 'retry',
                            baseCls      : ['neo-chat-container-empty', 'neo-empty-state'],
                            module       : EmptyState,
                            reference    : 'empty',
                            weight       : 10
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
                            itemConfig : {
                                module: MessageView
                            },
                            listConfig : {
                                itemDefaults: {
                                    listeners  : {retry: 'retry'},
                                    partModules: {
                                        interrupt: {
                                            listeners: {resolve: 'resolve'}
                                        }
                                    }
                                }
                            },
                            module   : MessageList,
                            reference: 'list',
                            weight   : 30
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
         * Construction-time config read when the child is created.
         * @member {Object|null} listConfig={[isDescriptor]: true, merge: 'deep', value: null}
         */
        listConfig: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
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
     * Store assistant-output signature captured when the active run started; cleared once the first new token/part arrives.
     * @member {String|null} #runBaselineOutput=null
     * @private
     */
    #runBaselineOutput = null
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
            if (me.#runBaselineOutput === null) {
                return me.hasStreamingAssistantOutput(store) ? 'running' : 'waitingFirstToken'
            }

            if (me.getAssistantOutputSignature(store) !== me.#runBaselineOutput && me.hasAssistantTurnOutput(store)) {
                me.#runBaselineOutput = null;
                return 'running'
            }

            return 'waitingFirstToken'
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
     * @summary Builds a compact signature of the trailing assistant output to detect the first new token or part after a run starts.
     * @param {Neo.data.Store|null} store
     * @returns {String}
     * @protected
     */
    getAssistantOutputSignature(store) {
        if (!store || store.count === 0) {
            return '0:'
        }

        let lastAssistant = null;

        for (let i = store.count - 1; i >= 0; i--) {
            let rec = store.getAt(i);

            if (rec?.role === 'assistant') {
                lastAssistant = rec;
                break
            }
        }

        if (!lastAssistant) {
            return `${store.count}:none`
        }

        let parts = Array.isArray(lastAssistant.parts) ? lastAssistant.parts : [],
            sig   = parts.map(part => {
                if (!part) {
                    return ''
                }

                if (part.type === 'text' || part.type === 'reasoning') {
                    return `${part.type}:${typeof part.text === 'string' ? part.text.length : 0}`
                }

                if (part.type === 'toolCall') {
                    return `toolCall:${part.id ?? ''}:${part.status ?? ''}:${part.args?.length ?? 0}:${part.result != null ? 1 : 0}`
                }

                return `${part.type}:${part.id ?? ''}:${part.resolution ? 1 : 0}`
            }).join('|');

        return `${store.count}:${lastAssistant.id}:${lastAssistant.status}:${sig}`
    }

    /**
     * @summary Returns the inner conversation container holding `empty`, `suggestions`, `list`, `status`, and `composer`.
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
            sentence   = singleLine.match(/^[^.!?]+[.!?]/)?.[0] || singleLine;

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
     * @summary Returns true when the trailing record is an assistant message currently streaming visible content.
     * @param {Neo.data.Store|null} store
     * @returns {Boolean}
     * @protected
     */
    hasStreamingAssistantOutput(store) {
        if (!store || store.count === 0) {
            return false
        }

        let last = store.getAt(store.count - 1);

        return Boolean(last?.role === 'assistant' && last.status === 'streaming' && this.hasAssistantTurnOutput(store))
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

        let hasSession = Boolean(session),
            isRunning  = session?.status === 'running',
            field      = composer.getField?.(),
            filesCmp   = composer.getFilesComponent?.(),
            sendBtn    = composer.getSendButton?.();

        composer.set({
            disabled: !hasSession,
            running : isRunning
        });

        field    && (field.disabled    = !hasSession);
        filesCmp && (filesCmp.disabled = !hasSession);

        if (!hasSession) {
            sendBtn && (sendBtn.disabled = true)
        } else {
            composer.syncSendButton?.()
        }
    }

    /**
     * @summary Updates the `empty` ({@link Neo.component.EmptyState}), `suggestions`, and live `status` slots for the current state.
     * @protected
     */
    syncEmptyAndStatus() {
        let me             = this,
            empty          = me.getEmptyState(),
            suggestionsCmp = me.getSuggestionsContainer(),
            statusCmp      = me.getStatusIndicator(),
            hasSession     = Boolean(me.session),
            hasMessages    = (me.session?.store?.count || 0) > 0,
            {state}        = me,
            isFailed       = state === 'failed',
            isEmpty        = state === 'empty',
            showStatus     = state === 'waitingFirstToken' || state === 'running' || state === 'waiting';

        if (empty && !empty.isDestroyed) {
            empty.toggleCls('neo-chat-container-error-banner', isFailed && hasMessages);

            if (isFailed) {
                empty.set({
                    actionText  : me.t('neo.chat.container.retry'),
                    contentAlign: hasMessages ? 'start' : 'center',
                    description : me.getStateText('failed'),
                    hidden      : false,
                    text        : me.t('neo.chat.container.errorTitle'),
                    ui          : hasMessages ? null : 'plain'
                })
            } else if (isEmpty) {
                let defaultTitle = me.emptyConfig?.text ?? me.getStateText('empty'),
                    defaultDesc  = me.emptyConfig?.description !== undefined
                        ? me.emptyConfig.description
                        : me.t('neo.chat.container.emptyDescription');

                empty.set({
                    actionText  : me.emptyConfig?.actionText ?? null,
                    contentAlign: me.emptyConfig?.contentAlign ?? 'center',
                    description : defaultDesc,
                    hidden      : false,
                    text        : defaultTitle,
                    ui          : me.emptyConfig?.ui ?? 'plain'
                })
            } else {
                empty.hidden = true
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
     * @summary Captures the pre-output store signature whenever the session enters `'running'` so retries and resumes show `waitingFirstToken` until new output arrives.
     * @param {Boolean} [isAttach=false] True when attaching to a session that may already be mid-stream
     * @protected
     */
    syncRunStartState(isAttach=false) {
        let me     = this,
            status = me.session?.status ?? null,
            store  = me.session?.store ?? null;

        if (status !== 'running') {
            me.#observedStatus    = status;
            me.#runBaselineOutput = null;
            return
        }

        if (me.#observedStatus !== 'running') {
            me.#observedStatus    = 'running';
            me.#runBaselineOutput = isAttach && me.hasStreamingAssistantOutput(store)
                ? null
                : me.getAssistantOutputSignature(store)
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

        me.#sessionObservers  = [];
        me.#observedStatus    = null;
        me.#runBaselineOutput = null;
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
