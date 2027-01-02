import Button                    from '../button/Base.mjs';
import Catalog                   from '../localization/Catalog.mjs';
import ClassSystemUtil           from '../util/ClassSystem.mjs';
import Component                 from '../component/Base.mjs';
import Container                 from '../container/Base.mjs';
import MessageRows               from './MessageRows.mjs';
import MessageView               from './MessageView.mjs';
import Store                     from '../data/Store.mjs';
import {isDescriptor, mergeFrom} from '../core/ConfigSymbols.mjs';

/**
 * @summary Virtualized conversation message list combining a variable-height {@link Neo.chat.MessageRows}
 * transcript, a localized "Jump to latest" overlay button with unseen count, and a polite screen-reader
 * announcer that speaks finished messages without announcing every streaming token.
 *
 * Uses keyed `items` (`list`, `jumpToLatest`, `announcer`) with `[mergeFrom]` child descriptors
 * (`listConfig`, `jumpToLatestConfig`) so subclasses and applications customize children declaratively without
 * overriding `createItems()`. User-facing copy lives in {@link #i18n}.
 *
 * @class Neo.chat.MessageList
 * @extends Neo.container.Base
 */
class MessageList extends Container {
    /**
     * Fires when the user scrolls near the top of the message list so older history can be loaded above.
     * @event reachStart
     * @param {Object}               data
     * @param {Neo.chat.MessageList} data.component
     */

    /**
     * Canonical English defaults and translator context owned by `Neo.chat.MessageList`.
     * @member {Object.<String, {context: String, default: String|Object, params?: String[]}>} i18n
     * @static
     */
    static i18n = {
        'neo.chat.messageList.ariaLabel': {
            context: 'Accessible label for the conversation message log',
            default: 'Conversation messages'
        },
        'neo.chat.messageList.jumpToLatest': {
            context: 'Button label that scrolls the message list back to the newest message when no new messages arrived while scrolled up',
            default: 'Jump to latest'
        },
        'neo.chat.messageList.jumpToLatestCount': {
            context: 'Button label showing how many new messages arrived while the reader was scrolled up',
            default: {
                one  : 'Jump to latest ({count} new)',
                other: 'Jump to latest ({count} new)'
            },
            params : ['count']
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.chat.MessageList'
         * @protected
         */
        className: 'Neo.chat.MessageList',
        /**
         * @member {String} ntype='chat-message-list'
         * @protected
         */
        ntype: 'chat-message-list',
        /**
         * @member {String[]} baseCls=['neo-chat-message-list']
         */
        baseCls: ['neo-chat-message-list'],
        /**
         * Optional {@link Neo.chat.Branches} instance forwarded to the inner {@link Neo.chat.MessageRows}.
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
         * Shared `Set` of expanded part ids passed to all pooled rows so expanded cards survive recycling.
         * @member {Set<String>|null} expandedParts=null
         */
        expandedParts: null,
        /**
         * Read-only reactive mirror of the inner list's follow-end state. True while the view sits at the end
         * and follows a growing message; turns false on a real scroll upward and true again at the end.
         * @member {Boolean} followEnd_=true
         * @reactive
         */
        followEnd_: true,
        /**
         * Component config or factory for one pooled message row. Not reactive: applied when the inner list is created.
         * Falls back to a plain-text message row when null.
         * @member {Object|Function|null} itemConfig=null
         */
        itemConfig: null,
        /**
         * Keyed child items supporting declarative customization via {@link #listConfig} and {@link #jumpToLatestConfig}.
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                list: {
                    [mergeFrom]: 'listConfig',
                    flex       : 1,
                    module     : MessageRows,
                    reference  : 'list',
                    weight     : 10
                },
                jumpToLatest: {
                    [mergeFrom]    : 'jumpToLatestConfig',
                    hidden         : true,
                    iconCls        : 'fa-solid fa-arrow-down',
                    module         : Button,
                    reference      : 'jumpToLatest',
                    ui             : 'secondary',
                    useRippleEffect: false,
                    weight         : 20
                },
                announcer: {
                    cls      : ['neo-chat-message-list-announcer'],
                    module   : Component,
                    reference: 'announcer',
                    role     : 'status',
                    text     : '',
                    vdom     : {
                        'aria-atomic': true,
                        'aria-live'  : 'polite'
                    },
                    weight: 30
                }
            }
        },
        /**
         * Config overrides merged into the "Jump to latest" button child via `[mergeFrom]`.
         * @member {Object|null} jumpToLatestConfig=null
         */
        jumpToLatestConfig: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * @member {Object} layout={align:'stretch',ntype:'vbox'}
         */
        layout: {
            align: 'stretch',
            ntype: 'vbox'
        },
        /**
         * Config overrides merged into the inner {@link Neo.chat.MessageRows} child via `[mergeFrom]`.
         * @member {Object|null} listConfig=null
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
         * Message store backing the conversation transcript; swapping replaces the displayed session cleanly.
         * @member {Neo.data.Store|null} store_=null
         * @reactive
         */
        store_: null
    }

    /**
     * Message ids already announced to assistive technology so each finished message speaks once.
     * @member {Set<String>} #announcedIds
     * @private
     */
    #announcedIds = new Set()
    /**
     * Invalidates an in-flight repeat when another message arrives or the conversation changes.
     * @member {Number} #announcementSequence=0
     * @private
     */
    #announcementSequence = 0
    /**
     * True from {@link #beforeSetStore} to {@link #afterSetStore} when this list instantiated the incoming store.
     * @member {Boolean} #buildsStore=false
     * @private
     */
    #buildsStore = false
    /**
     * Cleanup callbacks returned by `observeConfig` subscriptions on the inner list.
     * @member {Function[]} #configObservers=[]
     * @private
     */
    #configObservers = []
    /**
     * Store instance created by this list from a config object or class; destroyed on replacement or teardown.
     * @member {Neo.data.Store|null} #ownedStore=null
     * @private
     */
    #ownedStore = null
    /**
     * Store listeners tracking newly finished messages for polite screen-reader announcement.
     * @member {Object|null} #storeListeners=null
     * @private
     */
    #storeListeners = null

    /**
     * @summary Initializes the shared {@link #expandedParts} `Set` before child construction.
     * @param {Object} config
     */
    construct(config) {
        let me = this;

        if (!config?.expandedParts) {
            me.expandedParts = new Set()
        }

        super.construct(config)
    }

    /**
     * @summary Forwards {@link #branches} swaps to the inner {@link Neo.chat.MessageRows}.
     * @param {Neo.chat.Branches|null} value
     * @param {Neo.chat.Branches|null} oldValue
     * @protected
     */
    afterSetBranches(value, oldValue) {
        let list = this.isConstructed ? this.getList() : null;

        if (list && !list.isDestroyed) {
            list.branches = value
        }
    }

    /**
     * @summary Updates "Jump to latest" button visibility when {@link #followEnd_} changes.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetFollowEnd(value, oldValue) {
        this.isConstructed && this.syncJumpToLatest()
    }

    /**
     * @summary Forwards Store swaps to the inner {@link Neo.chat.MessageRows} and rebinds announcement listeners.
     * @param {Neo.data.Store|null} value
     * @param {Neo.data.Store|null} oldValue
     * @protected
     */
    afterSetStore(value, oldValue) {
        let me        = this,
            list      = me.getList(),
            announcer = me.isConstructed && me.getReference('announcer');

        me.#announcementSequence++;

        if (announcer && !announcer.isDestroyed) {
            announcer.text = ''
        }

        if (oldValue && me.#storeListeners) {
            oldValue.un(me.#storeListeners);
            me.#storeListeners = null
        }

        me.#announcedIds.clear();

        if (value) {
            me.seedAnnouncedIds(value);

            me.#storeListeners = {
                load        : me.onStoreLoad,
                mutate      : me.onStoreMutate,
                recordChange: me.onStoreRecordChange,
                scope       : me,
                updateKey   : me.onStoreUpdateKey
            };
            value.on(me.#storeListeners)
        }

        if (me.isConstructed && list) {
            list.store = value
        }

        if (oldValue && oldValue === me.#ownedStore && !oldValue.isDestroyed) {
            oldValue.destroy()
        }

        me.#ownedStore = me.#buildsStore ? value : null;
        me.#buildsStore = false
    }

    /**
     * @summary Announces a finished message through the polite live region, never announcing streaming tokens.
     * @param {Object|null} record Message whose status changed or which arrived complete
     * @returns {Promise<void>}
     * @protected
     */
    async announceFinishedMessage(record) {
        let me   = this,
            list = me.getList();

        if (!record || record.status === 'streaming' || me.isDestroyed) {
            return
        }

        let key = me.store?.getKey?.(record) ?? record.id,
            id  = key === undefined || key === null ? null : String(key);

        if (id && me.#announcedIds.has(id)) {
            return
        }

        let text = list ? list.extractRecordText(record) : '';

        if (!text) {
            return
        }

        id && me.#announcedIds.add(id);

        let announcer = me.getReference('announcer');

        if (announcer && !announcer.isDestroyed) {
            let roleLabel = me.getRoleLabel(record.role),
                nextText  = roleLabel ? `${roleLabel}: ${text}` : text,
                sequence  = ++me.#announcementSequence;

            // An identical assignment produces no DOM mutation. Let the empty state render first.
            if (announcer.mounted && announcer.vnodeInitialized && announcer.text === nextText) {
                try {
                    await announcer.set({text: ''})
                } catch {
                    // A failed render or teardown cancels the pending announcement.
                    return
                }

                if (sequence !== me.#announcementSequence || me.isDestroyed ||
                    announcer.isDestroyed || me.getReference('announcer') !== announcer) {
                    return
                }
            }

            announcer.text = nextText
        }
    }

    /**
     * @summary Instantiates a Store config object or class via `ClassSystemUtil`, tracking ownership for teardown.
     * @param {Neo.data.Store|Object|Function|null} value
     * @param {Neo.data.Store|null}                 oldValue
     * @returns {Neo.data.Store|null}
     * @protected
     */
    beforeSetStore(value, oldValue) {
        this.#buildsStore = Boolean(value) && Neo.typeOf(value) !== 'NeoInstance';

        if (value) {
            value = ClassSystemUtil.beforeSetInstance(value, Store)
        }

        return value
    }

    /**
     * @summary Cleans up config observers, Store announcement listeners, and any owned Store before teardown.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        for (const cleanup of me.#configObservers) {
            cleanup?.()
        }

        me.#configObservers = [];

        if (me.store && me.#storeListeners) {
            me.store.un(me.#storeListeners);
            me.#storeListeners = null
        }

        me.#announcedIds.clear();
        me.#announcementSequence++;

        if (me.#ownedStore && !me.#ownedStore.isDestroyed) {
            me.#ownedStore.destroy()
        }

        me.#ownedStore = null;

        super.destroy(...args)
    }

    /**
     * @summary Returns the inner {@link Neo.chat.MessageRows} child without colliding when a parent container keys this component as `list`.
     * @returns {Neo.chat.MessageRows|null}
     */
    getList() {
        return this.items?.find(item => item.reference === 'list') || null
    }

    /**
     * @summary Resolves the localized sender label for a message role using {@link Neo.chat.MessageView} defaults.
     * @param {String} role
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
     * @summary Wires keyed children (`list`, `jumpToLatest`, `announcer`) after `Container#onConstructed` creates them.
     */
    onConstructed() {
        super.onConstructed();
        this.wireChildren()
    }

    /**
     * @summary Click/keyboard handler for the "Jump to latest" button; scrolls to the end and focuses the last message
     * so hiding the button never strands keyboard focus on `document.body`.
     * @returns {Promise<void>}
     * @protected
     */
    async onJumpToLatestClick() {
        let list = this.getList();

        if (!list) {
            return
        }

        await list.scrollToEnd();
        await list.focusLastMessage()
    }

    /**
     * @summary Re-forwards `reachStart` from the inner {@link Neo.chat.MessageRows} with this container as `component`.
     * @protected
     */
    onListReachStart() {
        this.fire('reachStart', {component: this})
    }

    /**
     * @summary Refreshes localized copy in place on live locale or catalog switches.
     * @param {Object} payload
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);
        this.syncLocalizedCopy()
    }

    /**
     * @summary Resets polite announcement tracking when a borrowed pathStore switches to another backing session store.
     * @param {Object} [data] Store load payload
     * @protected
     */
    onStoreLoad(data) {
        let me = this;

        if (!data?.sourceChanged) {
            return
        }

        let announcer = me.isConstructed && me.getReference('announcer');

        me.#announcementSequence++;

        if (announcer && !announcer.isDestroyed) {
            announcer.text = ''
        }

        me.#announcedIds.clear();
        me.store && me.seedAnnouncedIds(me.store)
    }

    /**
     * @summary Announces newly added finished messages (skipping streaming messages and older prepends).
     * @param {Object}   data
     * @param {Object[]} [data.addedItems]
     * @protected
     */
    onStoreMutate(data) {
        let me         = this,
            addedItems = data?.addedItems,
            store      = me.store;

        if (!Array.isArray(addedItems) || !addedItems.length || !store) {
            return
        }

        // Only announce single/tail arrivals; bulk older history prepends above index 0 stay silent.
        let tailStart = Math.max(0, store.count - addedItems.length);

        for (const record of addedItems) {
            if (record && record.status !== 'streaming' && store.indexOf(record) >= tailStart) {
                me.announceFinishedMessage(record)
            }
        }
    }

    /**
     * @summary Announces a message once its lifecycle transitions out of `'streaming'` into a finished state.
     * @param {Object}   data
     * @param {Object[]} [data.fields]
     * @param {Object}   data.record
     * @protected
     */
    onStoreRecordChange({fields, record}) {
        if (!record) {
            return
        }

        let me = this;

        if (record.status === 'streaming') {
            let key = me.store?.getKey?.(record) ?? record.id;

            key !== undefined && key !== null && me.#announcedIds.delete(String(key));
            return
        }

        let statusField = fields?.find(field => field.name === 'status');

        if (statusField && statusField.oldValue === 'streaming' && statusField.value !== 'streaming') {
            me.announceFinishedMessage(record)
        }
    }

    /**
     * @summary Follows a message's canonical key change across announcement tracking and shared card state,
     * including offscreen rows whose DOM slot is not currently mounted.
     * @param {Object}        data
     * @param {Number|String} data.newKey
     * @param {Number|String} data.oldKey
     * @protected
     */
    onStoreUpdateKey({newKey, oldKey}) {
        let me = this;

        if (oldKey === newKey) return;

        let oldId = String(oldKey),
            newId = String(newKey);

        if (me.#announcedIds.delete(oldId)) {
            me.#announcedIds.add(newId)
        }

        let {expandedParts} = me;

        if (!expandedParts) return;

        let rekeySet = set => {
            if (!set?.size) return;

            let updates = [];

            for (const entry of set) {
                try {
                    let parsed = JSON.parse(entry);

                    if (Array.isArray(parsed) && parsed[0] === oldId) {
                        parsed[0] = newId;
                        updates.push([entry, JSON.stringify(parsed)])
                    }
                } catch {
                    // Ignore non-tuple keys added by custom part renderers.
                }
            }

            for (const [prev, next] of updates) {
                set.delete(prev);
                set.add(next)
            }
        };

        rekeySet(expandedParts);
        rekeySet(MessageView.autoOpenedByExpandedParts.get(expandedParts))
    }

    /**
     * @summary Scrolls to the newest message (even if unmounted) and re-enables {@link #followEnd_}.
     * @returns {Promise<void>}
     */
    scrollToEnd() {
        let list = this.getList();

        return list ? list.scrollToEnd() : Promise.resolve()
    }

    /**
     * @summary Scrolls to a message by its record id, even when that message is not currently mounted.
     * @param {String|Number} id
     * @returns {Promise<Boolean>}
     */
    scrollToMessage(id) {
        let list = this.getList();

        return list ? list.scrollToMessage(id) : Promise.resolve(false)
    }

    /**
     * @summary Marks existing non-streaming records in `store` as already known so initial loads stay silent.
     * @param {Neo.data.Store} store Message store to seed from
     * @protected
     */
    seedAnnouncedIds(store) {
        let me = this;

        for (const item of store.items || []) {
            if (item && item.status !== 'streaming') {
                let key = store.getKey?.(item) ?? item.id;

                key !== undefined && key !== null && me.#announcedIds.add(String(key))
            }
        }
    }

    /**
     * @summary Synchronizes the "Jump to latest" button visibility and localized unseen-count text.
     * @protected
     */
    syncJumpToLatest() {
        let me     = this,
            button = me.getReference('jumpToLatest'),
            list   = me.getList();

        if (!button || button.isDestroyed) {
            return
        }

        let count = list?.unseenCount || 0,
            text  = count > 0
                ? me.t('neo.chat.messageList.jumpToLatestCount', {count})
                : me.t('neo.chat.messageList.jumpToLatest');

        button.set({
            hidden: Boolean(me.followEnd),
            text
        })
    }

    /**
     * @summary Applies localized ARIA label and "Jump to latest" copy.
     * @protected
     */
    syncLocalizedCopy() {
        let me   = this,
            list = me.getList();

        if (list && !list.isDestroyed) {
            list.vdom['aria-label'] = me.t('neo.chat.messageList.ariaLabel');
            list.update()
        }

        me.syncJumpToLatest()
    }

    /**
     * @summary Binds inner `list` and `jumpToLatest` children after keyed-item construction.
     * @protected
     */
    wireChildren() {
        let me     = this,
            list   = me.getList(),
            button = me.getReference('jumpToLatest');

        if (list) {
            list.expandedParts = me.expandedParts;

            if (me.branches !== null) {
                list.branches = me.branches
            }

            if (me.itemConfig !== null && list.itemConfig === null) {
                list.itemConfig = me.itemConfig
            }

            if (me.store && list.store !== me.store) {
                list.store = me.store
            }

            list.on('reachStart', me.onListReachStart, me);

            me.#configObservers.push(
                me.observeConfig(list, 'followEnd', value => {
                    if (!me.isDestroyed) {
                        me.followEnd = Boolean(value);
                        me.syncJumpToLatest()
                    }
                }),
                me.observeConfig(list, 'unseenCount', () => {
                    if (!me.isDestroyed) {
                        me.syncJumpToLatest()
                    }
                })
            )
        }

        if (button) {
            button.addCls('neo-chat-jump-to-latest');

            if (!button.handler) {
                button.set({
                    handler     : 'onJumpToLatestClick',
                    handlerScope: me
                })
            }
        }

        me.syncLocalizedCopy()
    }
}

Catalog.registerDefaults(MessageList.i18n, 'Neo.chat.MessageList');

export default Neo.setupClass(MessageList);
