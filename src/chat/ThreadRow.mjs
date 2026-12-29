import Catalog        from '../localization/Catalog.mjs';
import Component      from '../component/Base.mjs';
import NeoArray       from '../util/Array.mjs';
import Threads        from './store/Threads.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

const statusIcons = Object.freeze({
    failed : 'fa-solid fa-triangle-exclamation',
    idle   : 'fa-regular fa-circle',
    running: 'fa-solid fa-spinner',
    waiting: 'fa-solid fa-hand'
});

/**
 * @summary Pooled row component rendered inside {@link Neo.chat.ThreadList} for a single chat thread.
 *
 * Receives projected primitive configs (`recordId`, `title`, `preview`, `status`, `updatedAt`,
 * `relativeTime`, `unread`, `pinned`, `editing`, `actions`) so in-place record mutations always
 * propagate through Neo's reactive config setters without same-reference equality drops.
 * Renders titles exclusively via VDOM `text` (never `html`), pairs every status with a distinct icon
 * and localized label for monochrome legibility, and flushes active inline renames on `Enter`, `blur`,
 * or pooled record replacement.
 *
 * @class Neo.chat.ThreadRow
 * @extends Neo.component.Base
 */
class ThreadRow extends Component {
    /**
     * @member {Object} i18n English defaults and translator context for thread row chrome and states.
     */
    static i18n = {
        'neo.chat.threadRow.action.more': {
            context: 'Accessible label for the per-row overflow actions button in the chat thread list',
            default: 'Thread actions'
        },
        'neo.chat.threadRow.pinned': {
            context: 'Accessible label for the pinned thread indicator icon',
            default: 'Pinned'
        },
        'neo.chat.threadRow.rename.label': {
            context: 'Accessible label for the inline rename input inside a chat thread row',
            default: 'Rename thread'
        },
        'neo.chat.threadRow.status.failed': {
            context: 'Visible non-color status badge label when a chat thread run failed',
            default: 'Failed'
        },
        'neo.chat.threadRow.status.idle': {
            context: 'Visible non-color status badge label when a chat thread is idle',
            default: 'Idle'
        },
        'neo.chat.threadRow.status.running': {
            context: 'Visible non-color status badge label while an agent run is active in a chat thread',
            default: 'Running'
        },
        'neo.chat.threadRow.status.waiting': {
            context: 'Visible non-color status badge label when a chat thread is waiting for user input or approval',
            default: 'Waiting'
        },
        'neo.chat.threadRow.unread': {
            context: 'Accessible label for the unread indicator on a chat thread row',
            default: 'Unread'
        },
        'neo.chat.threadRow.untitled': {
            context: 'Fallback title when a chat thread has neither a title nor a preview excerpt',
            default: 'Untitled'
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.chat.ThreadRow'
         * @protected
         */
        className: 'Neo.chat.ThreadRow',
        /**
         * @member {String} ntype='chat-thread-row'
         * @protected
         */
        ntype: 'chat-thread-row',
        /**
         * Enabled row action flags projected from the owning {@link Neo.chat.ThreadList}.
         * @member {Object} actions_={delete:true,pin:true,rename:true}
         * @reactive
         */
        actions_: {
            delete: true,
            pin   : true,
            rename: true
        },
        /**
         * @member {String[]} baseCls=['neo-chat-thread-row']
         */
        baseCls: ['neo-chat-thread-row'],
        /**
         * True replaces the row title with an inline rename `<input>`.
         * @member {Boolean} editing_={[isDescriptor]: true, blueprint: false, value: false}
         * @reactive
         */
        editing_: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : false
        },
        /**
         * True renders the pinned indicator on the row.
         * @member {Boolean} pinned_={[isDescriptor]: true, blueprint: false, value: false}
         * @reactive
         */
        pinned_: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : false
        },
        /**
         * First-words preview shown when {@link #title} is empty.
         * @member {String} preview_={[isDescriptor]: true, blueprint: false, value: ''}
         * @reactive
         */
        preview_: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : ''
        },
        /**
         * Owning record reference assigned by {@link Neo.list.Buffered#getPooledComponent}.
         * @member {Object|null} record_={[isDescriptor]: true, blueprint: false, clone: 'none', value: null}
         * @reactive
         */
        record_: {
            [isDescriptor]: true,
            blueprint     : false,
            clone         : 'none',
            value         : null
        },
        /**
         * Primitive key identifying the currently bound thread record.
         * @member {String|Number|null} recordId_={[isDescriptor]: true, blueprint: false, value: null}
         * @reactive
         */
        recordId_: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : null
        },
        /**
         * Pre-formatted localized relative timestamp string computed by {@link Neo.chat.ThreadList}.
         * @member {String} relativeTime_={[isDescriptor]: true, blueprint: false, value: ''}
         * @reactive
         */
        relativeTime_: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : ''
        },
        /**
         * Thread execution status: `'idle'`, `'running'`, `'waiting'`, or `'failed'`.
         * @member {String} status_={[isDescriptor]: true, blueprint: false, value: 'idle'}
         * @reactive
         */
        status_: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : 'idle'
        },
        /**
         * Thread display title, always rendered via VDOM `text` (never `html`).
         * @member {String} title_={[isDescriptor]: true, blueprint: false, value: ''}
         * @reactive
         */
        title_: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : ''
        },
        /**
         * True renders the unread indicator and high-emphasis title styling.
         * @member {Boolean} unread_={[isDescriptor]: true, blueprint: false, value: false}
         * @reactive
         */
        unread_: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : false
        },
        /**
         * Timestamp backing the `<time datetime>` attribute.
         * @member {Date|Number|String|null} updatedAt_={[isDescriptor]: true, blueprint: false, value: null}
         * @reactive
         */
        updatedAt_: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : null
        },
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cn: [
            {cls: ['neo-chat-thread-top'], cn: [
                {tag: 'span', cls: ['neo-chat-thread-unread'], removeDom: true, role: 'img'},
                {tag: 'span', cls: ['neo-chat-thread-pin', 'fa-solid', 'fa-thumbtack'], removeDom: true, role: 'img'},
                {tag: 'span', cls: ['neo-chat-thread-title'], text: ''},
                {tag: 'input', cls: ['neo-chat-thread-rename-input'], removeDom: true, type: 'text', value: ''},
                {tag: 'button', 'aria-haspopup': 'menu', cls: ['neo-chat-thread-actions-btn'], tabIndex: -1, type: 'button', cn: [
                    {tag: 'span', 'aria-hidden': 'true', cls: ['fa-solid', 'fa-ellipsis']}
                ]}
            ]},
            {cls: ['neo-chat-thread-meta'], cn: [
                {tag: 'span', cls: ['neo-chat-thread-status'], cn: [
                    {tag: 'span', 'aria-hidden': 'true', cls: ['neo-chat-thread-status-icon']},
                    {tag: 'span', cls: ['neo-chat-thread-status-label'], text: ''}
                ]},
                {tag: 'time', cls: ['neo-chat-thread-time'], text: ''}
            ]}
        ]}
    }

    /**
     * Current live text value while inline rename is open.
     * @member {String|null} draftTitle=null
     * @protected
     */
    draftTitle = null
    /**
     * Record key that currently owns an active inline rename session on this pooled row.
     * @member {String|Number|null} #editingRecordId=null
     * @private
     */
    #editingRecordId = null
    /**
     * Previously applied status modifier CSS class suffix.
     * @member {String|null} #statusCls=null
     * @private
     */
    #statusCls = null

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([{
            bubble  : false,
            click   : me.onActionsButtonClick,
            delegate: '.neo-chat-thread-actions-btn',
            scope   : me
        }, {
            bubble  : false,
            click   : me.onRenameInputClick,
            dblclick: me.onRenameInputClick,
            delegate: '.neo-chat-thread-rename-input',
            focusout: me.onRenameInputBlur,
            input   : me.onRenameInputChange,
            keydown : me.onRenameInputKeyDown,
            scope   : me
        }])
    }

    /**
     * @summary Updates overflow button visibility when enabled actions change.
     * @param {Object} value    New action map
     * @param {Object} oldValue Previous action map
     * @protected
     */
    afterSetActions(value, oldValue) {
        this.isConstructed && this.syncVdom()
    }

    /**
     * @summary Opens or closes inline rename, flushing any uncommitted edit when leaving edit mode.
     * @param {Boolean} value    New editing flag
     * @param {Boolean} oldValue Previous editing flag
     * @protected
     */
    afterSetEditing(value, oldValue) {
        let me = this;

        if (oldValue === true && !value && me.#editingRecordId !== null) {
            me.flushPendingRename(true)
        }

        if (value) {
            me.#editingRecordId = me.recordId;
            me.draftTitle       = typeof me.title === 'string' ? me.title : ''
        } else {
            me.#editingRecordId = null;
            me.draftTitle       = null
        }

        if (me.isConstructed) {
            me.toggleCls('neo-editing', Boolean(value));
            me.syncVdom();

            if (value && oldValue !== true && !me.silentVdomUpdate) {
                me.focusRenameInput()
            }
        }
    }

    /**
     * @summary Updates pinned class and badge when {@link #pinned} changes.
     * @param {Boolean} value    New pinned state
     * @param {Boolean} oldValue Previous pinned state
     * @protected
     */
    afterSetPinned(value, oldValue) {
        this.isConstructed && this.syncVdom()
    }

    /**
     * @summary Updates title fallback when {@link #preview} changes.
     * @param {String} value    New preview text
     * @param {String} oldValue Previous preview text
     * @protected
     */
    afterSetPreview(value, oldValue) {
        this.isConstructed && this.syncVdom()
    }

    /**
     * @summary Syncs the bound record identifier attribute and re-seeds draft title if still editing.
     * @param {String|Number|null} value    New record id
     * @param {String|Number|null} oldValue Previous record id
     * @protected
     */
    afterSetRecordId(value, oldValue) {
        let me = this;

        if (me.editing && value !== oldValue) {
            me.#editingRecordId = value;
            me.draftTitle       = typeof me.title === 'string' ? me.title : ''
        }

        me.isConstructed && me.syncVdom()
    }

    /**
     * @summary Updates the rendered relative time label.
     * @param {String} value    Formatted relative time string
     * @param {String} oldValue Previous relative time string
     * @protected
     */
    afterSetRelativeTime(value, oldValue) {
        this.isConstructed && this.syncVdom()
    }

    /**
     * @summary Updates the non-color status indicator and status modifier class.
     * @param {String} value    New status string
     * @param {String} oldValue Previous status string
     * @protected
     */
    afterSetStatus(value, oldValue) {
        this.isConstructed && this.syncVdom()
    }

    /**
     * @summary Updates the displayed thread title.
     * @param {String} value    New title string
     * @param {String} oldValue Previous title string
     * @protected
     */
    afterSetTitle(value, oldValue) {
        this.isConstructed && this.syncVdom()
    }

    /**
     * @summary Updates the unread indicator and emphasis class.
     * @param {Boolean} value    New unread flag
     * @param {Boolean} oldValue Previous unread flag
     * @protected
     */
    afterSetUnread(value, oldValue) {
        this.isConstructed && this.syncVdom()
    }

    /**
     * @summary Updates the `<time datetime>` attribute.
     * @param {Date|Number|String|null} value    New timestamp
     * @param {Date|Number|String|null} oldValue Previous timestamp
     * @protected
     */
    afterSetUpdatedAt(value, oldValue) {
        this.isConstructed && this.syncVdom()
    }

    /**
     * @summary Flushes any open inline rename onto the previous record before a pooled row switches records.
     * @param {String|Number|null} value    Incoming record id
     * @param {String|Number|null} oldValue Previous record id
     * @returns {String|Number|null}
     * @protected
     */
    beforeSetRecordId(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && oldValue !== null && value !== oldValue && me.#editingRecordId !== null) {
            me.flushPendingRename(true)
        }

        return value
    }

    /**
     * @summary Cancels the active inline rename without modifying the thread record.
     */
    cancelRename() {
        let me       = this,
            recordId = me.#editingRecordId ?? me.recordId;

        if (me.#editingRecordId === null && !me.editing) {
            return
        }

        me.#editingRecordId = null;
        me.draftTitle       = null;

        me.fire('renameCancel', {
            component: me,
            recordId
        })
    }

    /**
     * @summary Commits the active inline rename draft to the bound thread record.
     */
    commitRename() {
        this.flushPendingRename(false)
    }

    /**
     * @summary Emits `renameCommit` once for the active editing record and closes local edit tracking.
     * @param {Boolean} swapped True when triggered by pooled record replacement or external edit exit
     * @protected
     */
    flushPendingRename(swapped) {
        let me       = this,
            recordId = me.#editingRecordId;

        if (recordId === null || recordId === undefined) {
            return
        }

        let title = typeof me.draftTitle === 'string' ? me.draftTitle : '';

        me.#editingRecordId = null;
        me.draftTitle       = null;

        me.fire('renameCommit', {
            component: me,
            recordId,
            swapped,
            title
        })
    }

    /**
     * @summary Focuses and selects text inside the inline rename `<input>` once painted.
     * @param {Boolean} [immediate=false] True when the owning list already completed its paint cycle
     * @protected
     */
    focusRenameInput(immediate=false) {
        let me      = this,
            inputId = me.getRenameInputId();

        if (!me.windowId || !Neo.main?.DomAccess) {
            return
        }

        let applyFocus = () => {
            if (!me.isDestroyed && me.editing) {
                Neo.main.DomAccess.focus({id: inputId, windowId: me.windowId});
                Neo.main.DomAccess.selectNode?.({id: inputId, windowId: me.windowId})
            }
        };

        if (immediate) {
            applyFocus();
            return
        }

        me.promiseUpdate().then(applyFocus).catch(() => {})
    }

    /**
     * @summary Returns the deterministic VDOM id for the overflow actions button.
     * @returns {String}
     */
    getActionsButtonId() {
        return `${this.id}__actions-btn`
    }

    /**
     * @summary Resolves the display title with untitled fallback (`title || preview || localized untitled`).
     * @returns {{isFallback: Boolean, text: String}}
     */
    getDisplayTitle() {
        let me      = this,
            title   = typeof me.title === 'string' ? me.title.trim() : '',
            preview = typeof me.preview === 'string' ? me.preview.trim() : '';

        if (title) {
            return {isFallback: false, text: title}
        }

        if (preview) {
            return {isFallback: false, text: preview}
        }

        return {
            isFallback: true,
            text      : me.t('neo.chat.threadRow.untitled')
        }
    }

    /**
     * @summary Returns the deterministic VDOM id for the inline rename `<input>`.
     * @returns {String}
     */
    getRenameInputId() {
        return `${this.id}__rename-input`
    }

    /**
     * @summary Resolves the localized label for a thread status value.
     * @param {String} status Thread status string
     * @returns {String}
     * @protected
     */
    getStatusLabel(status) {
        let key = `neo.chat.threadRow.status.${status}`;

        if (Object.hasOwn(ThreadRow.i18n, key)) {
            return this.t(key)
        }

        return status ? Neo.capitalize(String(status)) : this.t('neo.chat.threadRow.status.idle')
    }

    /**
     * @summary True when at least one row action (`rename`, `pin`, or `delete`) is enabled.
     * @returns {Boolean}
     */
    hasAnyAction() {
        let {actions} = this;

        return Boolean(actions && (actions.rename || actions.pin || actions.delete))
    }

    /**
     * @summary Fires `actionsClick` when the row overflow button is activated.
     * @param {Object} data DOM click payload
     * @protected
     */
    onActionsButtonClick(data) {
        let me = this;

        me.fire('actionsClick', {
            component: me,
            record   : me.record,
            recordId : me.recordId,
            targetId : me.getActionsButtonId()
        })
    }

    /**
     * @summary Initializes row VDOM content once construction configs settle.
     * @protected
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.toggleCls('neo-editing', Boolean(me.editing));
        me.syncVdom()
    }

    /**
     * @summary Re-resolves localized status, untitled, and aria labels when locale changes.
     * @param {Object} payload Locale change payload
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);

        let me = this;

        if (me.isConstructed && !me.isDestroying && !me.isDestroyed) {
            me.syncVdom()
        }
    }

    /**
     * @summary Commits an active inline rename when focus leaves the `<input>`.
     * @protected
     */
    onRenameInputBlur() {
        this.commitRename()
    }

    /**
     * @summary Records live edits typed into the inline rename `<input>`.
     * @param {Object} data DOM input payload
     * @protected
     */
    onRenameInputChange(data) {
        let me        = this,
            value     = data?.value ?? data?.target?.value ?? '',
            inputNode = me.getVdomRoot().cn[0].cn[3];

        me.draftTitle   = value;
        inputNode.value = value
    }

    /**
     * @summary Swallows clicks inside the rename `<input>` so caret placement does not bubble to list selection.
     * @protected
     */
    onRenameInputClick() {}

    /**
     * @summary Handles `Enter` (commit) and `Escape` (cancel) inside the inline rename `<input>`.
     * @param {Object} data DOM keydown payload
     * @protected
     */
    onRenameInputKeyDown(data) {
        let key = data?.key;

        if (key === 'Enter') {
            this.commitRename()
        } else if (key === 'Escape') {
            this.cancelRename()
        }
    }

    /**
     * @summary Synchronizes row VDOM nodes, modifier classes, and accessible labels from projected configs.
     * @protected
     */
    syncVdom() {
        let me          = this,
            root        = me.getVdomRoot(),
            topRow      = root.cn[0],
            metaRow     = root.cn[1],
            unreadNode  = topRow.cn[0],
            pinNode     = topRow.cn[1],
            titleNode   = topRow.cn[2],
            inputNode   = topRow.cn[3],
            actionsBtn  = topRow.cn[4],
            statusNode  = metaRow.cn[0],
            statusIcon  = statusNode.cn[0],
            statusLabel = statusNode.cn[1],
            timeNode    = metaRow.cn[1],
            status      = me.status || 'idle',
            display     = me.getDisplayTitle(),
            timestamp   = Threads.toTimestamp(me.updatedAt),
            nextCls     = `neo-chat-thread-status-${status}`,
            cls         = me.cls,
            iconCls     = statusIcons[status] || statusIcons.idle;

        if (me.#statusCls && me.#statusCls !== nextCls) {
            NeoArray.remove(cls, me.#statusCls)
        }

        NeoArray.add(cls, nextCls);
        NeoArray.toggle(cls, 'neo-pinned', Boolean(me.pinned));
        NeoArray.toggle(cls, 'neo-unread', Boolean(me.unread));
        NeoArray.toggle(cls, 'neo-editing', Boolean(me.editing));
        me.#statusCls = nextCls;

        root['data-pinned'] = String(Boolean(me.pinned));
        root['data-status'] = status;
        root['data-unread'] = String(Boolean(me.unread));

        unreadNode.removeDom    = !me.unread;
        unreadNode['aria-label'] = me.t('neo.chat.threadRow.unread');

        pinNode.removeDom    = !me.pinned;
        pinNode['aria-label'] = me.t('neo.chat.threadRow.pinned');

        titleNode.removeDom = Boolean(me.editing);
        titleNode.text      = display.text;
        titleNode.cls       = display.isFallback
            ? ['neo-chat-thread-title', 'neo-chat-thread-title-untitled']
            : ['neo-chat-thread-title'];

        inputNode.id           = me.getRenameInputId();
        inputNode.removeDom    = !me.editing;
        inputNode['aria-label'] = me.t('neo.chat.threadRow.rename.label');
        inputNode.value        = me.editing
            ? (me.draftTitle ?? (typeof me.title === 'string' ? me.title : ''))
            : '';

        actionsBtn.id           = me.getActionsButtonId();
        actionsBtn.removeDom    = !me.hasAnyAction() || Boolean(me.editing);
        actionsBtn['aria-label'] = me.t('neo.chat.threadRow.action.more');

        statusNode['data-status'] = status;
        statusIcon.cls            = ['neo-chat-thread-status-icon', ...iconCls.split(' ')];
        statusLabel.text          = me.getStatusLabel(status);

        timeNode.text = me.relativeTime || '';

        if (timestamp !== null) {
            timeNode.datetime = new Date(timestamp).toISOString()
        } else {
            delete timeNode.datetime
        }

        me.update()
    }
}

/**
 * Fires when the row overflow actions button is clicked.
 * @event actionsClick
 * @param {Object}             data
 * @param {Neo.chat.ThreadRow} data.component
 * @param {Object|null}        data.record
 * @param {String|Number|null} data.recordId
 * @param {String}             data.targetId
 */

/**
 * Fires when an inline rename is cancelled via `Escape`.
 * @event renameCancel
 * @param {Object}             data
 * @param {Neo.chat.ThreadRow} data.component
 * @param {String|Number|null} data.recordId
 */

/**
 * Fires when an inline rename commits on `Enter`, `blur`, or pooled record swap.
 * @event renameCommit
 * @param {Object}             data
 * @param {Neo.chat.ThreadRow} data.component
 * @param {String|Number|null} data.recordId
 * @param {Boolean}            data.swapped
 * @param {String}             data.title
 */

Catalog.registerDefaults(ThreadRow.i18n, 'Neo.chat.ThreadRow');
export default Neo.setupClass(ThreadRow);
