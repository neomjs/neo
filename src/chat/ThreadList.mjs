import Buffered       from '../list/Buffered.mjs';
import Catalog        from '../localization/Catalog.mjs';
import Format         from '../util/Format.mjs';
import ListModel      from '../selection/ListModel.mjs';
import MenuList       from '../menu/List.mjs';
import NeoArray       from '../util/Array.mjs';
import SearchFilter   from '../collection/SearchFilter.mjs';
import SwipeActions   from '../list/plugin/SwipeActions.mjs';
import ThreadRow      from './ThreadRow.mjs';
import Threads        from './store/Threads.mjs';
import ToastManager   from '../manager/Toast.mjs';
import TreeBuilder    from '../util/vdom/TreeBuilder.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';
import '../component/Toast.mjs';

const
    actionMethodMap = Object.freeze({delete: 'deleteThread', pin: 'togglePin', rename: 'startRename'}),
    defaultActions  = Object.freeze({delete: true, pin: true, rename: true}),
    relativeUnits   = Object.freeze([
        [3600,     60,       'minute'],
        [86400,    3600,     'hour'],
        [2592000,  86400,    'day'],
        [31536000, 2592000,  'month'],
        [Infinity, 31536000, 'year']
    ]),
    searchOwnerRole  = 'chat-thread-search',
    validActionNames = Object.freeze(['delete', 'pin', 'rename']);

/**
 * @summary Virtualized, keyboard- and touch-accessible chat thread switcher built on {@link Neo.list.Buffered}.
 *
 * Renders {@link Neo.chat.model.Thread} records using pooled {@link Neo.chat.ThreadRow} instances via the
 * {@link #getRowConfig} subclass seam, coalesces rapid concurrent store updates to at most one list refresh
 * per animation frame, keeps relative timestamps accurate with a single shared list timer, and routes
 * rename, pin/unpin, and undoable delete uniformly across keyboard shortcuts, overflow/context menus, and
 * touch swipe actions.
 *
 * @class Neo.chat.ThreadList
 * @extends Neo.list.Buffered
 */
class ThreadList extends Buffered {
    /**
     * @member {Object} i18n English defaults and translator context for thread list actions, menus, and undo toasts.
     */
    static i18n = {
        'neo.chat.threadList.action.delete': {
            context: 'Menu item label to delete a chat thread',
            default: 'Delete'
        },
        'neo.chat.threadList.action.pin': {
            context: 'Menu item label to pin a chat thread to the top of the list',
            default: 'Pin'
        },
        'neo.chat.threadList.action.rename': {
            context: 'Menu item label to rename a chat thread inline',
            default: 'Rename'
        },
        'neo.chat.threadList.action.undo': {
            context: 'Action button label inside the toast shown after deleting a chat thread',
            default: 'Undo'
        },
        'neo.chat.threadList.action.unpin': {
            context: 'Menu item label to unpin a currently pinned chat thread',
            default: 'Unpin'
        },
        'neo.chat.threadList.label': {
            context: 'Accessible label for the chat thread listbox',
            default: 'Threads'
        },
        'neo.chat.threadList.menu.label': {
            context: 'Accessible label for the floating per-thread actions menu',
            default: 'Thread actions'
        },
        'neo.chat.threadList.toast.deleted': {
            context: 'Toast notification message shown after a chat thread is deleted; {title} is the thread display title',
            default: 'Deleted "{title}"',
            params : ['title']
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.chat.ThreadList'
         * @protected
         */
        className: 'Neo.chat.ThreadList',
        /**
         * @member {String} ntype='chat-thread-list'
         * @protected
         */
        ntype: 'chat-thread-list',
        /**
         * Controls which built-in thread actions are enabled (`{delete, pin, rename}`, `String[]`, or `false`/`null`).
         * @member {Object|String[]|Boolean|null} actions_={delete:true,pin:true,rename:true}
         * @reactive
         */
        actions_: {delete: true, pin: true, rename: true},
        /**
         * @member {String[]} baseCls=['neo-chat-thread-list','neo-buffered-list','neo-list']
         */
        baseCls: ['neo-chat-thread-list', 'neo-buffered-list', 'neo-list'],
        /**
         * @member {String} displayField='title'
         */
        displayField: 'title',
        /**
         * Fallback coalesce delay in ms when `requestAnimationFrame` is unavailable.
         * @member {Number} frameCoalesceMs=16
         */
        frameCoalesceMs: 16,
        /**
         * Pooled row factory delegating to {@link #getRowConfig}.
         * @member {Function} itemConfig=ThreadList.resolveItemConfig
         */
        itemConfig: ThreadList.resolveItemConfig,
        /**
         * Fixed height in CSS pixels for each pooled thread row.
         * @member {Number} itemHeight=64
         * @reactive
         */
        itemHeight: 64,
        /**
         * Optional clock function returning epoch ms, injectable for deterministic relative-time tests.
         * @member {Function|null} nowFn={[isDescriptor]: true, clone: 'none', value: null}
         */
        nowFn: {[isDescriptor]: true, clone: 'none', value: null},
        /**
         * Interval in ms for the single list-wide relative-time refresh timer (`0` or `null` disables).
         * @member {Number|null} relativeTimeInterval_=30000
         * @reactive
         */
        relativeTimeInterval_: 30000,
        /**
         * @member {String} role='listbox'
         */
        role: 'listbox',
        /**
         * Live filter query matched against thread title (or preview fallback when untitled).
         * @member {String} search_=''
         * @reactive
         */
        search_: '',
        /**
         * @member {Neo.selection.ListModel} selectionModel=ListModel
         * @reactive
         */
        selectionModel: ListModel,
        /**
         * @member {Neo.chat.store.Threads} store=Threads
         * @reactive
         */
        store: Threads,
        /**
         * Keys rows by the Thread model's stable `id` key so undo/restore preserves record identity.
         * @member {Boolean} useInternalId=false
         */
        useInternalId: false
    }

    /**
     * Record key currently open for inline renaming, or `null` when idle.
     * @member {String|Number|null} editingRecordId=null
     * @protected
     */
    editingRecordId = null
    /**
     * @member {String} itemRole='option'
     */
    itemRole = 'option'

    /**
     * @member {Neo.menu.List|null} #actionMenu=null
     * @private
     */
    #actionMenu = null
    /**
     * @member {WeakSet<Neo.component.Base>} #boundRows=new WeakSet()
     * @private
     */
    #boundRows = new WeakSet()
    /**
     * @member {Set<Object>} #dirtyRecords=new Set()
     * @private
     */
    #dirtyRecords = new Set()
    /**
     * @member {Number|null} #frameHandle=null
     * @private
     */
    #frameHandle = null
    /**
     * @member {Boolean} #frameUsesRaf=false
     * @private
     */
    #frameUsesRaf = false
    /**
     * @member {Number} #menuTargetIndex=-1
     * @private
     */
    #menuTargetIndex = -1
    /**
     * @member {String|Number|null} #menuTargetRecordId=null
     * @private
     */
    #menuTargetRecordId = null
    /**
     * @member {Boolean} #navigatorPaused=false
     * @private
     */
    #navigatorPaused = false
    /**
     * @member {String|Number|null} #pendingFocusRecordId=null
     * @private
     */
    #pendingFocusRecordId = null
    /**
     * @member {Boolean} #pendingRefresh=false
     * @private
     */
    #pendingRefresh = false
    /**
     * @member {Boolean} #pendingRestoreAnchor=false
     * @private
     */
    #pendingRestoreAnchor = false
    /**
     * @member {Number|null} #relativeTimeTimer=null
     * @private
     */
    #relativeTimeTimer = null
    /**
     * @member {Function|null} #unobserveMenuMounted=null
     * @private
     */
    #unobserveMenuMounted = null
    /**
     * @member {Function|null} #unobserveSwipeDistance=null
     * @private
     */
    #unobserveSwipeDistance = null
    /**
     * @member {Function|null} #unobserveSwipeSlot=null
     * @private
     */
    #unobserveSwipeSlot = null

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.vdom['aria-label'] ??= me.t('neo.chat.threadList.label');

        me.addDomListeners([
            {bubble: false, click: me.onSwipeDeleteButtonClick, delegate: '.neo-chat-thread-swipe-delete', scope: me},
            {contextmenu: me.onRowContextMenu, delegate: `.${me.itemCls}`, scope: me},
            {keydown: me.onKeyDown, scope: me}
        ])
    }

    /**
     * @summary Syncs row overflow buttons and swipe availability when {@link #actions} changes.
     * @param {Object} value    Normalized action flags
     * @param {Object} oldValue Previous action flags
     * @protected
     */
    afterSetActions(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.isConstructed) {
            !value.rename && me.editingRecordId !== null && me.cancelRename(me.editingRecordId);

            let plugin = me.getPlugin('plugin-list-swipe-actions');

            if (plugin) {
                plugin.action = value.delete ? me.onSwipeDelete.bind(me) : null;
                !value.delete && plugin.clearPreview()
            }

            me.createItems()
        }
    }

    /**
     * @summary Starts or stops the single list-wide relative-time interval timer as mounted state changes.
     * @param {Boolean} value    New mounted state
     * @param {Boolean} oldValue Previous mounted state
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        let me = this;

        if (value) {
            me.startRelativeTimeTimer()
        } else {
            me.stopRelativeTimeTimer();
            me.cancelFrameFlush();
            me.#navigatorPaused = false
        }
    }

    /**
     * @summary Restarts the shared relative-time interval when {@link #relativeTimeInterval} changes.
     * @param {Number|null} value    New interval in ms
     * @param {Number|null} oldValue Previous interval in ms
     * @protected
     */
    afterSetRelativeTimeInterval(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.mounted) {
            me.stopRelativeTimeTimer();
            me.startRelativeTimeTimer()
        }
    }

    /**
     * @summary Applies or clears the title/preview {@link Neo.collection.SearchFilter} when {@link #search} changes.
     * @param {String} value    New search query
     * @param {String} oldValue Previous search query
     * @protected
     */
    afterSetSearch(value, oldValue) {
        oldValue !== undefined && this.syncSearchFilter()
    }

    /**
     * @summary Transfers the active search filter and resets edit state when the bound store changes.
     * @param {Neo.data.Store|null} value    New store
     * @param {Neo.data.Store|null} oldValue Previous store
     * @protected
     */
    afterSetStore(value, oldValue) {
        let me = this;

        oldValue && !oldValue.isDestroyed && oldValue.removeFilter({ownerRole: searchOwnerRole, property: null});
        me.cancelFrameFlush();
        me.editingRecordId = null;

        super.afterSetStore(value, oldValue);
        value && me.search && me.syncSearchFilter()
    }

    /**
     * @summary Normalizes {@link #actions} into `{delete, pin, rename}` boolean flags.
     * @param {Object|String[]|Boolean|null} value    Incoming actions config
     * @param {Object}                       oldValue Previous actions map
     * @returns {Object}
     * @protected
     */
    beforeSetActions(value, oldValue) {
        if (value === false || value === null) return {delete: false, pin: false, rename: false};

        if (Array.isArray(value)) {
            let allowed = new Set(value);
            return {delete: allowed.has('delete'), pin: allowed.has('pin'), rename: allowed.has('rename')}
        }

        if (Neo.isObject(value)) {
            return {
                delete: value.delete !== undefined ? Boolean(value.delete) : defaultActions.delete,
                pin   : value.pin    !== undefined ? Boolean(value.pin)    : defaultActions.pin,
                rename: value.rename !== undefined ? Boolean(value.rename) : defaultActions.rename
            }
        }

        return {...defaultActions}
    }

    /**
     * @summary Coerces {@link #search} to a plain string.
     * @param {*} value Incoming search value
     * @returns {String}
     * @protected
     */
    beforeSetSearch(value) {
        return value === null || value === undefined ? '' : String(value)
    }

    /**
     * @summary Defaults plain object store configs to {@link Neo.chat.store.Threads}.
     * @param {Object|Neo.data.Store|null} value    Incoming store config or instance
     * @param {Neo.data.Store|null}        oldValue Previous store
     * @returns {Neo.data.Store}
     * @protected
     */
    beforeSetStore(value, oldValue) {
        if (Neo.typeOf(value) === 'Object' && !value.module && !value.className && !value.ntype) {
            value = {module: Threads, ...value}
        }

        return super.beforeSetStore(value, oldValue)
    }

    /**
     * @summary Cancels any pending frame-coalesced refresh callback.
     * @protected
     */
    cancelFrameFlush() {
        let me = this;

        if (me.#frameHandle !== null) {
            if (me.#frameUsesRaf && typeof cancelAnimationFrame === 'function') {
                cancelAnimationFrame(me.#frameHandle)
            } else {
                clearTimeout(me.#frameHandle)
            }

            me.#frameHandle  = null;
            me.#frameUsesRaf = false
        }

        me.#dirtyRecords.clear();
        me.#pendingRefresh       = false;
        me.#pendingRestoreAnchor = false
    }

    /**
     * @summary Cancels inline renaming for a thread without altering its title.
     * @param {String|Number|null} [recordId=this.editingRecordId] Thread record key
     */
    cancelRename(recordId=this.editingRecordId) {
        let me = this;

        if (recordId === null || recordId === undefined) return;

        if (me.editingRecordId !== null && me.toRecordMapKey(me.editingRecordId) === me.toRecordMapKey(recordId)) {
            me.editingRecordId = null;
            me.finishInlineEdit(me.resolveRecord(recordId))
        }
    }

    /**
     * @summary Preserves an active swipe-reveal Delete button across pooled slot refreshes.
     * @param {Object} item `{record, logicalIndex, poolIndex}`
     * @returns {Object}
     * @protected
     */
    createPooledItem(item) {
        let me       = this,
            node     = super.createPooledItem(item),
            plugin   = me.getPlugin('plugin-list-swipe-actions'),
            distance = plugin?.slotId === node.id ? (plugin.distance || 0) : 0;

        if (distance > 0) {
            NeoArray.add(node.cls, 'neo-swiping');
            node.style = {...(node.style || {}), '--neo-chat-thread-swipe-distance': `${distance}px`};
            me.syncSwipeRevealButton(node, true)
        }

        return node
    }

    /**
     * @summary Deletes a thread from the store and offers a single-use Undo restoration toast.
     *
     * Shared across keyboard `Delete`/`Backspace`, overflow/context menu, and touch swipe-left so all
     * delete entry points restore the exact removed record back into place through one code path.
     * @param {Object|String|Number} recordOrId                Thread record or key to delete
     * @param {Object}               [options]                 Delete options
     * @param {Boolean}              [options.restoreFocus=false] True focuses the neighbor row after deletion
     * @param {Boolean}              [options.showToast=true]  True creates the Undo toast immediately
     * @returns {Object|null} Receipt `{message, record, undo, undoText}`, or `null` if disabled/missing
     */
    deleteThread(recordOrId, {restoreFocus=false, showToast=true}={}) {
        let me     = this,
            record = me.isActionEnabled('delete') && me.store ? me.resolveRecord(recordOrId) : null;

        if (!record) return null;

        let {store}            = me,
            recordId           = me.getRecordId(record),
            storeIndex         = store.indexOf(record),
            wasSelected        = Boolean(me.selectionModel?.isSelected(me.getItemId(recordId))),
            shouldRestoreFocus = restoreFocus || (me.focusedRecordId != null && me.toRecordMapKey(me.focusedRecordId) === me.toRecordMapKey(recordId)),
            displayTitle       = me.getRecordDisplayTitle(record),
            undone             = false;

        if (me.editingRecordId !== null && me.toRecordMapKey(me.editingRecordId) === me.toRecordMapKey(recordId)) {
            me.editingRecordId = null;
            me.resumeNavigator()
        }

        store.remove(record);

        if (shouldRestoreFocus && me.mounted && store.getCount() > 0) {
            let nextRecord = store.getAt(Math.min(storeIndex, store.getCount() - 1));
            me.#pendingFocusRecordId = nextRecord ? me.getRecordId(nextRecord) : null
        }

        me.fire('threadDelete', {component: me, record});

        let undo = () => {
                if (undone || me.isDestroyed || store.isDestroyed) return;
                undone = true;
                store.insert(Math.min(Math.max(0, storeIndex), store.getCount()), record);
                wasSelected && me.store === store && me.selectItem(record);
                me.fire('threadRestore', {component: me, record})
            },
            message  = me.t('neo.chat.threadList.toast.deleted', {title: displayTitle}),
            undoText = me.t('neo.chat.threadList.action.undo'),
            receipt  = {message, record, undo, undoText};

        if (showToast && me.appName) {
            ToastManager.createToast({
                action  : {handler: undo, text: undoText},
                appName : me.appName,
                msg     : message,
                position: 'bottom-center',
                windowId: me.windowId
            })
        }

        return receipt
    }

    /**
     * @summary Cleans up the shared relative-time timer, frame flush, search filter, and floating action menu.
     * @param {...*} args Arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        let me = this;

        me.stopRelativeTimeTimer();
        me.cancelFrameFlush();
        me.#unobserveMenuMounted?.();
        me.#unobserveSwipeDistance?.();
        me.#unobserveSwipeSlot?.();
        me.#unobserveMenuMounted   = null;
        me.#unobserveSwipeDistance = null;
        me.#unobserveSwipeSlot     = null;
        me.#pendingFocusRecordId   = null;
        me.#actionMenu && !me.#actionMenu.isDestroyed && me.#actionMenu.destroy();
        me.#actionMenu = null;
        me.store && !me.store.isDestroyed && me.store.removeFilter({ownerRole: searchOwnerRole, property: null});

        super.destroy(...args)
    }

    /**
     * @summary Re-renders after exiting inline rename, resumes Navigator, and returns focus to the thread row.
     * @param {Object|null} record Record to re-focus
     * @protected
     */
    finishInlineEdit(record) {
        let me = this;

        me.cancelFrameFlush();
        me.createItems().then(() => {
            if (me.isDestroyed) return;
            me.resumeNavigator();
            record && me.store?.indexOf(record) > -1 && me.updateItemFocus(record)
        }).catch(() => {})
    }

    /**
     * @summary Flushes any coalesced store updates as at most one list update for the current frame.
     */
    flushPendingUpdates() {
        let me             = this,
            needsRefresh   = me.#pendingRefresh,
            restoreAnchor  = me.#pendingRestoreAnchor,
            pendingFocusId = me.#pendingFocusRecordId,
            dirtyRecords   = [...me.#dirtyRecords];

        me.#frameHandle          = null;
        me.#frameUsesRaf         = false;
        me.#pendingRefresh       = false;
        me.#pendingRestoreAnchor = false;
        me.#pendingFocusRecordId = null;
        me.#dirtyRecords.clear();

        if (me.isDestroyed || !me.store) return;

        if (needsRefresh) {
            let restored = restoreAnchor && me.restoreScrollAnchor();

            me.createItems().then(() => {
                if (me.isDestroyed) return;
                restored && me.syncDomScrollTop();

                if (pendingFocusId !== null && me.editingRecordId === null) {
                    let focusRecord = me.resolveRecord(pendingFocusId);
                    focusRecord && me.updateItemFocus(focusRecord)
                }
            });
            return
        }

        let updated = false;

        for (const record of dirtyRecords) {
            let index     = me.store.indexOf(record),
                poolIndex = me.recordSlotMap.get(me.toRecordMapKey(me.getRecordId(record)));

            if (poolIndex !== undefined && index >= me.mountedRange[0] && index < me.mountedRange[1]) {
                me.vdom.cn[index - me.mountedRange[0] + 1] = me.createPooledItem({logicalIndex: index, poolIndex, record});
                updated = true
            }
        }

        if (updated) {
            me.selectionModel?.restoreSelection(true);
            me.update()
        }

        if (pendingFocusId !== null && me.editingRecordId === null) {
            let focusRecord = me.resolveRecord(pendingFocusId);
            focusRecord && me.updateItemFocus(focusRecord)
        }
    }

    /**
     * @summary Formats a thread timestamp as a localized short relative time via {@link Neo.util.Format}.
     * @param {Date|Number|String|null|undefined} updatedAt Thread `updatedAt` value
     * @param {Number}                            [now]     Reference epoch ms (defaults to {@link #getNow})
     * @returns {String}
     */
    formatRelativeTime(updatedAt, now=this.getNow()) {
        let timestamp = Threads.toTimestamp(updatedAt);

        if (timestamp === null) return '';

        let diffSeconds = Math.round((timestamp - now) / 1000),
            absSeconds  = Math.abs(diffSeconds),
            sign        = diffSeconds < 0 ? -1 : 1,
            unit        = 'second',
            value       = 0;

        if (absSeconds >= 45) {
            let [, divisor, matchedUnit] = relativeUnits.find(([limit]) => absSeconds < limit);

            unit  = matchedUnit;
            value = sign * Math.max(1, Math.round(absSeconds / divisor))
        }

        return Format.format({args: [unit, {numeric: 'auto', style: 'short'}], component: this, name: 'relativeTime', value})
    }

    /**
     * @summary Resolves the active thread record for keyboard shortcuts from an event path, focus, or selection.
     * @param {Object[]} [path] Optional DOM event path
     * @returns {{record: Object, targetId: String|null}|null}
     * @protected
     */
    getActiveTarget(path) {
        let me       = this,
            itemNode = Array.isArray(path) ? path.find(node => node?.cls?.includes(me.itemCls)) : null,
            record   = null,
            targetId = null;

        if (itemNode?.id) {
            let id = me.getItemRecordId(itemNode.id);

            if (id !== null) {
                record   = me.resolveRecord(id);
                targetId = itemNode.id
            }
        }

        if (!record && me.focusedRecordId != null) record = me.resolveRecord(me.focusedRecordId);
        if (!record && Neo.isNumber(me.focusIndex)) record = me.store?.getAt(me.focusIndex) || null;

        if (!record && me.selectionModel?.items?.length > 0) {
            let selectedId = me.getItemRecordId(me.selectionModel.items[0]);
            record = selectedId !== null ? me.resolveRecord(selectedId) : null
        }

        if (!record) return null;

        if (!targetId) {
            let slot = me.recordSlotMap.get(me.toRecordMapKey(me.getRecordId(record)));
            targetId = slot !== undefined ? me.getSlotId(slot) : null
        }

        return {record, targetId}
    }

    /**
     * @summary Returns the pooled row component currently open for inline renaming, if mounted.
     * @returns {Neo.chat.ThreadRow|null}
     * @protected
     */
    getEditingRow() {
        let me   = this,
            slot = me.editingRecordId != null ? me.recordSlotMap.get(me.toRecordMapKey(me.editingRecordId)) : undefined;

        return slot !== undefined ? (me.items?.[slot] || null) : null
    }

    /**
     * @summary Returns current epoch milliseconds from {@link #nowFn} or `Date.now()`.
     * @returns {Number}
     */
    getNow() {
        return typeof this.nowFn === 'function' ? this.nowFn() : Date.now()
    }

    /**
     * @summary Attaches row rename and overflow listeners once per pooled {@link Neo.chat.ThreadRow} instance.
     * @param {...*} args Arguments forwarded to `Neo.list.Buffered#getPooledComponent`
     * @returns {Neo.component.Base|null}
     * @protected
     */
    getPooledComponent(...args) {
        let me        = this,
            component = super.getPooledComponent(...args);

        if (component && !me.#boundRows.has(component)) {
            me.#boundRows.add(component);
            component.on({
                actionsClick: me.onRowActionsClick,
                renameCancel: me.onRowRenameCancel,
                renameCommit: me.onRowRenameCommit,
                scope       : me
            })
        }

        return component
    }

    /**
     * @summary Resolves the display title for a thread record (`title || preview || localized untitled`).
     * @param {Object} record Thread record
     * @returns {String}
     * @protected
     */
    getRecordDisplayTitle(record) {
        let title   = typeof record?.title === 'string' ? record.title.trim() : '',
            preview = typeof record?.preview === 'string' ? record.preview.trim() : '';

        return title || preview || this.t('neo.chat.threadRow.untitled')
    }

    /**
     * @summary Subclass hook producing the projected primitive row config for a thread record.
     * @param {Object} record Thread record
     * @returns {Object}
     */
    getRowConfig(record) {
        let me       = this,
            recordId = me.getRecordId(record);

        return {
            actions: me.actions,
            editing: me.editingRecordId !== null
                && me.toRecordMapKey(me.editingRecordId) === me.toRecordMapKey(recordId),
            module      : ThreadRow,
            pinned      : Boolean(record.pinned),
            preview     : typeof record.preview === 'string' ? record.preview : '',
            recordId,
            relativeTime: me.formatRelativeTime(record.updatedAt),
            status      : record.status || 'idle',
            title       : typeof record.title === 'string' ? record.title : '',
            unread      : Boolean(record.unread),
            updatedAt   : record.updatedAt ?? null
        }
    }

    /**
     * @summary Returns true when the named thread action (`'delete'`, `'pin'`, or `'rename'`) is enabled.
     * @param {String} name Action name
     * @returns {Boolean}
     */
    isActionEnabled(name) {
        return validActionNames.includes(name) && Boolean(this.actions?.[name])
    }

    /**
     * @summary Restores keyboard focus to the opener row or its neighbor when the floating actions menu closes.
     * @protected
     */
    onActionMenuClose() {
        let me             = this,
            recordId       = me.#menuTargetRecordId,
            targetIndex    = me.#menuTargetIndex,
            pendingFocusId = me.#pendingFocusRecordId;

        me.#menuTargetRecordId = null;
        me.#menuTargetIndex    = -1;

        if (me.isDestroyed || !me.mounted || me.editingRecordId !== null || !me.store) return;

        if (pendingFocusId !== null) {
            if (me.#frameHandle !== null) return;
            me.#pendingFocusRecordId = null;
            let focusRecord = me.resolveRecord(pendingFocusId);
            focusRecord && me.updateItemFocus(focusRecord);
            return
        }

        if (recordId === null) return;

        let record = me.resolveRecord(recordId)
            || (me.store.getCount() > 0 && targetIndex >= 0
                ? me.store.getAt(Math.min(targetIndex, me.store.getCount() - 1))
                : null);

        record && me.updateItemFocus(record)
    }

    /**
     * @summary Dispatches a chosen command from the floating row actions menu across both mouse and keyboard activation.
     * @param {String} actionId Menu action key (`'rename'`, `'pin'`, or `'delete'`)
     * @protected
     */
    onActionMenuCommand(actionId) {
        let me       = this,
            method   = actionMethodMap[actionId],
            recordId = me.#menuTargetRecordId,
            record   = recordId !== null ? me.resolveRecord(recordId) : null;

        me.#menuTargetRecordId = null;
        me.#menuTargetIndex    = -1;

        if (!record || !method) return;

        if (actionId === 'rename') {
            me.startRename(record)
        } else if (actionId === 'delete') {
            me.deleteThread(record, {restoreFocus: true})
        } else if (actionId === 'pin') {
            me.togglePin(record);
            if (me.mounted) {
                me.#pendingFocusRecordId = me.getRecordId(record)
            }
        }
    }

    /**
     * @summary Installs touch {@link Neo.list.plugin.SwipeActions} and applies initial search filters.
     * @protected
     */
    onConstructed() {
        super.onConstructed();

        let me     = this,
            plugin = me.getPlugin('plugin-list-swipe-actions');

        if (!plugin) {
            let plugins = me.plugins || [];

            plugins.push({
                action: me.isActionEnabled('delete') ? me.onSwipeDelete.bind(me) : null,
                module: SwipeActions
            });

            me.plugins = plugins;
            plugin     = me.getPlugin('plugin-list-swipe-actions')
        }

        if (plugin) {
            me.#unobserveSwipeSlot     = me.observeConfig(plugin, 'slotId',   () => me.onSwipePreviewChange());
            me.#unobserveSwipeDistance = me.observeConfig(plugin, 'distance', () => me.onSwipePreviewChange())
        }

        me.search && me.syncSearchFilter()
    }

    /**
     * @summary Handles keyboard shortcuts (`F2`, `P`, `Delete`/`Backspace`, `Shift+F10`, `ContextMenu`).
     * @param {Object} data DOM keydown payload
     * @protected
     */
    onKeyDown(data) {
        let me  = this,
            key = data?.key;

        if (me.editingRecordId !== null || !key) return;

        if (key === 'ContextMenu' || (key === 'F10' && data.shiftKey)) {
            let target = me.getActiveTarget(data.path);
            target && me.openActionMenu(target);
            return
        }

        if (data.ctrlKey || data.metaKey || data.altKey || data.shiftKey) return;

        let target = me.getActiveTarget(data.path);

        if (!target) return;

        if (key === 'F2') {
            me.startRename(target.record)
        } else if (key === 'p' || key === 'P') {
            me.togglePin(target.record)
        } else if (key === 'Delete' || key === 'Backspace') {
            me.deleteThread(target.record, {restoreFocus: true})
        }
    }

    /**
     * @summary Refreshes listbox accessible label, row status labels, and relative times on locale switch.
     * @param {Object} payload Locale change payload
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);

        let me = this;

        if (me.isConstructed && !me.isDestroying && !me.isDestroyed) {
            me.vdom['aria-label'] = me.t('neo.chat.threadList.label');
            me.createItems()
        }
    }

    /**
     * @summary Opens the floating row actions menu when a row's overflow button is clicked.
     * @param {Object} data Row `actionsClick` payload
     * @protected
     */
    onRowActionsClick(data) {
        let record = data?.record ?? this.resolveRecord(data?.recordId);
        record && this.openActionMenu({record, targetId: data.targetId})
    }

    /**
     * @summary Opens the floating row actions menu on contextmenu (right-click) over a thread row.
     * @param {Object} data DOM contextmenu payload
     * @protected
     */
    onRowContextMenu(data) {
        let target = this.getActiveTarget(data?.path);
        target && this.openActionMenu(target)
    }

    /**
     * @summary Handles Escape cancellation emitted by a pooled {@link Neo.chat.ThreadRow}.
     * @param {Object} data Row `renameCancel` payload
     * @protected
     */
    onRowRenameCancel(data) {
        this.cancelRename(data?.recordId)
    }

    /**
     * @summary Commits a renamed title emitted by a pooled {@link Neo.chat.ThreadRow}.
     * @param {Object} data Row `renameCommit` payload
     * @protected
     */
    onRowRenameCommit(data) {
        let me       = this,
            recordId = data?.recordId,
            record   = me.resolveRecord(recordId),
            next     = typeof data?.title === 'string' ? data.title.trim() : '';

        if (record && record.title !== next) {
            let oldTitle = record.title;
            record.title = next;
            me.fire('threadRename', {component: me, oldTitle, record, title: next})
        }

        if (me.editingRecordId !== null && me.toRecordMapKey(me.editingRecordId) === me.toRecordMapKey(recordId)) {
            me.editingRecordId = null;
            data?.swapped ? me.resumeNavigator() : me.finishInlineEdit(record)
        }
    }

    /**
     * @summary Coalesces store filter refreshes onto the single per-frame update budget when mounted.
     */
    onStoreFilter() {
        let me = this;

        if (!me.mounted) return super.onStoreFilter();

        me.#pendingRefresh       = true;
        me.#pendingRestoreAnchor = true;
        me.scheduleFrameFlush()
    }

    /**
     * @summary Coalesces store load/sort refreshes onto the single per-frame update budget when mounted.
     */
    onStoreLoad() {
        let me = this;

        if (!me.mounted) return super.onStoreLoad();

        me.#pendingRefresh       = true;
        me.#pendingRestoreAnchor = true;
        me.scheduleFrameFlush()
    }

    /**
     * @summary Coalesces rapid in-place record mutations onto at most one list update per animation frame.
     * @param {Object} data Store `recordChange` payload
     */
    onStoreRecordChange(data) {
        let me = this;

        if (!me.mounted) return super.onStoreRecordChange(data);

        if (data?.record) {
            me.#dirtyRecords.add(data.record);
            me.scheduleFrameFlush()
        }
    }

    /**
     * @summary SwipeActions plugin callback delegating to {@link #deleteThread} without duplicating undo logic.
     * @param {Object} data Swipe payload `{key, record, store}`
     * @returns {Object|null}
     * @protected
     */
    onSwipeDelete({record}) {
        return this.isActionEnabled('delete') ? this.deleteThread(record, {showToast: false}) : null
    }

    /**
     * @summary Commits the revealed trailing swipe Delete button through {@link Neo.list.plugin.SwipeActions#commit}.
     * @param {Object} data DOM click payload
     * @protected
     */
    onSwipeDeleteButtonClick(data) {
        let plugin = this.getPlugin('plugin-list-swipe-actions');
        plugin?.commit(plugin.getBinding(data))
    }

    /**
     * @summary Projects the active swipe reveal distance and trailing Delete button onto the swiped slot node.
     * @protected
     */
    onSwipePreviewChange() {
        let me       = this,
            plugin   = me.getPlugin('plugin-list-swipe-actions'),
            slotId   = plugin?.slotId,
            distance = plugin?.distance || 0,
            changed  = false;

        for (const node of me.vdom.cn) {
            if (!node?.cls?.includes(me.itemCls)) continue;

            if (slotId && node.id === slotId && distance > 0) {
                NeoArray.add(node.cls, 'neo-swiping');
                node.style = {...(node.style || {}), '--neo-chat-thread-swipe-distance': `${distance}px`};
                me.syncSwipeRevealButton(node, true);
                changed    = true
            } else if (node.cls.includes('neo-swiping') || me.syncSwipeRevealButton(node, false)) {
                NeoArray.remove(node.cls, 'neo-swiping');
                node.style && delete node.style['--neo-chat-thread-swipe-distance'];
                me.syncSwipeRevealButton(node, false);
                changed = true
            }
        }

        changed && me.update()
    }

    /**
     * @summary Opens the floating {@link Neo.menu.List} of enabled actions for a thread record.
     * @param {Object}      data          Menu target payload
     * @param {Object}      data.record   Target thread record
     * @param {String|null} data.targetId DOM node id to align against
     * @returns {Neo.menu.List|null}
     */
    openActionMenu({record, targetId}={}) {
        if (!record) return null;

        let me   = this,
            defs = [
                ['rename', 'fa-solid fa-pen',       'neo.chat.threadList.action.rename'],
                ['pin',    'fa-solid fa-thumbtack', record.pinned ? 'neo.chat.threadList.action.unpin' : 'neo.chat.threadList.action.pin'],
                ['delete', 'fa-solid fa-trash',     'neo.chat.threadList.action.delete']
            ],
            items = defs
                .filter(([id]) => me.isActionEnabled(id))
                .map(([id, iconCls, i18nKey]) => ({
                    handler: () => me.onActionMenuCommand(id),
                    iconCls,
                    id,
                    text   : me.t(i18nKey)
                }));

        if (!items.length) return null;

        let menu = me.#actionMenu;

        if (!menu || menu.isDestroyed) {
            me.#unobserveMenuMounted?.();
            menu = me.#actionMenu = Neo.create(MenuList, {
                appName        : me.appName,
                displayField   : 'text',
                floating       : true,
                hidden         : true,
                parentComponent: me,
                theme          : me.getTheme?.() ?? me.theme,
                useInternalId  : false,
                windowId       : me.windowId
            });
            me.#unobserveMenuMounted = me.observeConfig(menu, 'mounted', mounted => !mounted && me.onActionMenuClose())
        }

        me.#menuTargetRecordId   = me.getRecordId(record);
        me.#menuTargetIndex      = me.store ? me.store.indexOf(record) : -1;
        me.#pendingFocusRecordId = null;

        menu.set({
            align   : {axisLock: true, constrainTo: 'document.body', edgeAlign: 't0-b0', target: targetId || me.id},
            appName : me.appName,
            dir     : me.dir,
            items,
            theme   : me.getTheme?.() ?? me.theme,
            windowId: me.windowId
        });

        menu.vdom['aria-label'] = me.t('neo.chat.threadList.menu.label');
        menu.hidden             = false;
        return menu
    }

    /**
     * @summary Recomputes relative timestamps across mounted pooled rows on the shared list tick.
     * @returns {Number} Number of mounted rows whose formatted relative time changed
     */
    refreshRelativeTimes() {
        let me      = this,
            {store} = me,
            now     = me.getNow(),
            changed = 0;

        if (me.isDestroyed || !store || !me.items) return 0;

        me.slotRecordIds.forEach((recordId, poolIndex) => {
            let row    = recordId != null ? me.items[poolIndex] : null,
                record = row && !row.isDestroyed ? me.resolveRecord(recordId) : null;

            if (!record) return;

            let nextText = me.formatRelativeTime(record.updatedAt, now);

            if (row.relativeTime !== nextText) {
                row.setSilent({relativeTime: nextText});
                me.updateDepth = Math.max(me.updateDepth, 1 + TreeBuilder.getComponentDepth(row));
                changed++
            }
        });

        if (changed > 0) {
            me.denseUpdate = true;
            me.update()
        }

        return changed
    }

    /**
     * @summary Resolves a record or thread key against the bound store.
     * @param {Object|String|Number|null|undefined} recordOrId Thread record or key
     * @returns {Object|null}
     * @protected
     */
    resolveRecord(recordOrId) {
        let me      = this,
            {store} = me;

        if (!store || recordOrId === null || recordOrId === undefined) return null;

        if (Neo.isObject(recordOrId) || recordOrId?.isRecord) {
            return store.indexOf(recordOrId) > -1 ? recordOrId : store.get(me.getRecordId(recordOrId))
        }

        return store.get(recordOrId) || store.get(store.getCanonicalKey(recordOrId)) || null
    }

    /**
     * @summary Re-subscribes the main-thread Navigator addon after inline rename ends.
     * @protected
     */
    resumeNavigator() {
        let me = this;

        if (me.#navigatorPaused) {
            me.#navigatorPaused = false;
            me.hasNavigator && me.mounted && Neo.main.addon.Navigator.subscribe(me.navigator)
        }
    }

    /**
     * @summary Schedules a single frame-coalesced flush via `requestAnimationFrame` or `setTimeout`.
     *
     * Holds store-driven refreshes while inline rename is active; {@link #finishInlineEdit} catches up once
     * the edit commits or cancels so typing is never interrupted by background thread reordering.
     * @protected
     */
    scheduleFrameFlush() {
        let me = this;

        if (me.#frameHandle !== null || me.editingRecordId !== null || me.isDestroyed) return;

        if (typeof requestAnimationFrame === 'function') {
            me.#frameUsesRaf = true;
            me.#frameHandle  = requestAnimationFrame(() => me.flushPendingUpdates())
        } else {
            me.#frameUsesRaf = false;
            me.#frameHandle  = setTimeout(() => me.flushPendingUpdates(), me.frameCoalesceMs)
        }
    }

    /**
     * @summary Starts the single list-wide relative-time interval timer.
     * @protected
     */
    startRelativeTimeTimer() {
        let me       = this,
            interval = me.relativeTimeInterval;

        if (me.#relativeTimeTimer !== null || !Number.isFinite(interval) || interval <= 0) return;

        me.#relativeTimeTimer = setInterval(() => me.refreshRelativeTimes(), interval)
    }

    /**
     * @summary Opens inline rename on the given thread record or key.
     * @param {Object|String|Number} recordOrId Target thread record or key
     * @returns {Boolean} True when inline rename started
     */
    startRename(recordOrId) {
        let me     = this,
            record = me.isActionEnabled('rename') && me.store ? me.resolveRecord(recordOrId) : null;

        if (!record) return false;

        let recordId = me.getRecordId(record);

        if (me.editingRecordId !== null && me.toRecordMapKey(me.editingRecordId) === me.toRecordMapKey(recordId)) {
            return true
        }

        me.editingRecordId !== null && me.getEditingRow()?.commitRename();
        me.scrollToIndex(me.store.indexOf(record));
        me.editingRecordId = recordId;

        if (me.hasNavigator && me.mounted && !me.#navigatorPaused) {
            Neo.main.addon.Navigator.unsubscribe(me.navigator);
            me.#navigatorPaused = true
        }

        me.cancelFrameFlush();
        me.createItems().then(() => {
            if (!me.isDestroyed && me.editingRecordId !== null &&
                me.toRecordMapKey(me.editingRecordId) === me.toRecordMapKey(recordId)) {
                me.getEditingRow()?.focusRenameInput(true)
            }
        }).catch(() => {});

        return true
    }

    /**
     * @summary Stops and clears the single list-wide relative-time interval timer.
     * @protected
     */
    stopRelativeTimeTimer() {
        let me = this;

        if (me.#relativeTimeTimer !== null) {
            clearInterval(me.#relativeTimeTimer);
            me.#relativeTimeTimer = null
        }
    }

    /**
     * @summary Synchronizes the store's title/preview {@link Neo.collection.SearchFilter} with {@link #search}.
     * @protected
     */
    syncSearchFilter() {
        let me      = this,
            {store} = me,
            query   = typeof me.search === 'string' ? me.search.trim() : '';

        if (!store || store.isDestroyed) return;

        if (!query) {
            store.removeFilter({ownerRole: searchOwnerRole, property: null});
            return
        }

        store.setFilter({
            fields               : ['title'],
            fieldText            : {title: ThreadList.getSearchableTitle},
            module               : SearchFilter,
            ownerRole            : searchOwnerRole,
            reapplyOnRecordChange: true,
            value                : query
        })
    }

    /**
     * @summary Adds or removes the revealed trailing Delete button inside a swiped list-item slot node.
     * @param {Object}  node     Slot VDOM node
     * @param {Boolean} revealed True keeps the trailing Delete button mounted on the slot
     * @returns {Boolean} True when the slot's button child changed
     * @protected
     */
    syncSwipeRevealButton(node, revealed) {
        if (!Array.isArray(node?.cn)) return false;

        let me    = this,
            btnId = `${node.id}__swipe-delete`,
            index = node.cn.findIndex(child => child?.id === btnId);

        if (revealed) {
            let label = me.t('neo.chat.threadList.action.delete');

            if (index === -1) {
                node.cn.push({
                    cls : ['neo-chat-thread-swipe-delete'],
                    id  : btnId,
                    tag : 'button',
                    text: label,
                    type: 'button'
                });
                return true
            }

            if (node.cn[index].text !== label) {
                node.cn[index].text = label;
                return true
            }

            return false
        }

        if (index !== -1) {
            node.cn.splice(index, 1);
            return true
        }

        return false
    }

    /**
     * @summary Toggles the `pinned` flag on a thread record and emits `threadPin`.
     * @param {Object|String|Number} recordOrId Target thread record or key
     * @returns {Boolean|null} New pinned state, or `null` if disabled/missing
     */
    togglePin(recordOrId) {
        let me     = this,
            record = me.isActionEnabled('pin') && me.store ? me.resolveRecord(recordOrId) : null;

        if (!record) return null;

        let pinned = !record.pinned;

        record.pinned = pinned;
        me.fire('threadPin', {component: me, pinned, record});
        return pinned
    }

    /**
     * @summary SearchFilter field hook matching `title`, falling back to `preview` when untitled.
     * @param {String} value Thread `title` value
     * @param {Object} item  Thread record
     * @returns {String}
     * @static
     */
    static getSearchableTitle(value, item) {
        return typeof value === 'string' && value.trim()
            ? value
            : (typeof item?.preview === 'string' ? item.preview : '')
    }

    /**
     * @summary Default `itemConfig` factory delegating to the list's {@link #getRowConfig} subclass seam.
     * @param {Object} data Pooled item factory context
     * @returns {Object}
     * @static
     */
    static resolveItemConfig({list, record}) {
        return list.getRowConfig(record)
    }
}

/**
 * Fires after a thread is deleted from the list.
 * @event threadDelete
 * @param {Object}              data
 * @param {Neo.chat.ThreadList} data.component
 * @param {Object}              data.record
 */

/**
 * Fires after a thread's pinned state is toggled.
 * @event threadPin
 * @param {Object}              data
 * @param {Neo.chat.ThreadList} data.component
 * @param {Boolean}             data.pinned
 * @param {Object}              data.record
 */

/**
 * Fires after a thread's title is renamed inline.
 * @event threadRename
 * @param {Object}              data
 * @param {Neo.chat.ThreadList} data.component
 * @param {String}              data.oldTitle
 * @param {Object}              data.record
 * @param {String}              data.title
 */

/**
 * Fires after a deleted thread is restored via the Undo toast action.
 * @event threadRestore
 * @param {Object}              data
 * @param {Neo.chat.ThreadList} data.component
 * @param {Object}              data.record
 */

Catalog.registerDefaults(ThreadList.i18n, 'Neo.chat.ThreadList');
export default Neo.setupClass(ThreadList);
