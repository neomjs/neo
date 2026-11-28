import {isDescriptor, mergeFrom} from '../core/ConfigSymbols.mjs';
import ClassSystemUtil           from '../util/ClassSystem.mjs';
import CommandActionModel        from './model/CommandAction.mjs';
import CommandPaletteList        from './CommandPaletteList.mjs';
import Component                 from '../component/Base.mjs';
import Container                 from '../container/Base.mjs';
import Dialog                    from './Base.mjs';
import SearchFilter              from '../collection/SearchFilter.mjs';
import Store                     from '../data/Store.mjs';
import TextField                 from '../form/field/Text.mjs';
import Toast                     from '../component/Toast.mjs';

const SEARCH_FIELDS     = ['label', 'group', 'description', 'shortcut', 'unavailableReason', 'keywords'],
      SEARCH_FIELD_TEXT = {keywords: v => Array.isArray(v) ? v.join(' ') : SearchFilter.getDefaultText(v)},
      SEARCH_OWNER_ROLE = 'command-palette-search';

/**
 * @summary Reusable modal command palette composed from `Neo.dialog.Base`, `Neo.form.field.Text`,
 * `Neo.dialog.CommandPaletteList` (`Neo.list.Base`), and `Neo.main.addon.Navigator`.
 *
 * Applications import `Neo.dialog.CommandPalette` (`ntype: 'command-palette'`), supply a static
 * {@link #commands} array, a dynamic {@link #commandProvider} callback, or an external {@link #store},
 * and call {@link #show}, {@link #open}, or {@link #toggle} (optionally setting `enableShortcuts: true`
 * with {@link #owner} for mount-scoped `Ctrl+K` / `Meta+K` / `F1` shortcut binding).
 *
 * Child presentation (`searchBar`, `queryField`, `actionList`, `emptyState`, `footer`) is declared via
 * keyed {@link #items} and `[mergeFrom]` config descriptors (`queryFieldConfig`, `listConfig`,
 * `emptyStateConfig`, `footerConfig`) so applications and subclasses can specialize children through
 * normal config merging. {@link Neo.dialog.CommandPalette} owns and destroys the internal default
 * {@link Neo.data.Store} created when no external `Store` instance is supplied (`autoDestroyStore: true`);
 * callers passing an existing `Store` retain ownership (`autoDestroyStore` defaults to `false` for
 * external instances). Command execution failures after dismissal surface through `Neo.toast`
 * ({@link Neo.component.Toast}).
 *
 * @class Neo.dialog.CommandPalette
 * @extends Neo.dialog.Base
 */
class CommandPalette extends Dialog {
    /**
     * @member {Neo.collection.SearchFilter|null} searchMatcher=null
     * @protected
     * @static
     */
    static searchMatcher = null

    static config = {
        /**
         * @member {String} className='Neo.dialog.CommandPalette'
         * @protected
         */
        className: 'Neo.dialog.CommandPalette',
        /**
         * @member {String} ntype='command-palette'
         * @protected
         */
        ntype: 'command-palette',
        /**
         * Destroys the bound {@link #store} on dialog teardown when owned by this palette.
         * Automatically resolves to `true` for internally created stores and `false` for external
         * {@link Neo.data.Store} instances unless specified explicitly.
         * @member {Boolean|null} autoDestroyStore=null
         */
        autoDestroyStore: null,
        /**
         * @member {Boolean} autoInitVnode=false
         */
        autoInitVnode: false,
        /**
         * @member {Boolean} autoMount=false
         */
        autoMount: false,
        /**
         * @member {Boolean} autoShow=false
         */
        autoShow: false,
        /**
         * @member {String} closeAction='hide'
         */
        closeAction: 'hide',
        /**
         * @member {String} closeButtonText='Esc'
         */
        closeButtonText: 'Esc',
        /**
         * @member {String[]} cls=['neo-command-palette','neo-command-palette-surface']
         * @reactive
         */
        cls: ['neo-command-palette', 'neo-command-palette-surface'],
        /**
         * @member {Function|null} commandProvider=null
         */
        commandProvider: null,
        /**
         * @member {Object[]} commands_=[]
         * @reactive
         */
        commands_: [],
        /**
         * @member {Object} containerConfig={cls:['neo-command-palette-body'],layout:{ntype:'vbox',align:'stretch'}}
         */
        containerConfig: {cls: ['neo-command-palette-body'], layout: {ntype: 'vbox', align: 'stretch'}},
        /**
         * @member {Boolean} draggable=false
         * @reactive
         */
        draggable: false,
        /**
         * @member {String} emptyCommandsDescription
         * @default 'No commands are registered for this view yet.'
         */
        emptyCommandsDescription: 'No commands are registered for this view yet.',
        /**
         * @member {String} emptyCommandsTitle
         * @default 'No commands available'
         */
        emptyCommandsTitle: 'No commands available',
        /**
         * @member {String} emptyResultsDescription
         * @default 'Try a different command name, group, or keyword.'
         */
        emptyResultsDescription: 'Try a different command name, group, or keyword.',
        /**
         * @member {String} emptyResultsTitle
         * @default 'No matching commands'
         */
        emptyResultsTitle: 'No matching commands',
        /**
         * Configuration merged deep into the keyed `emptyState` child item.
         * @member {Object} emptyStateConfig_
         * @reactive
         */
        emptyStateConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module: Component, cls: ['neo-command-palette-empty'], flex: 'none', hidden: true,
                vdom  : {
                    cn: [
                        {tag: 'p', cls: ['neo-command-palette-empty-title'],       text: ''},
                        {tag: 'p', cls: ['neo-command-palette-empty-description'], text: ''}
                    ]
                }
            }
        },
        /**
         * @member {Boolean} enableShortcuts_=false
         * @reactive
         */
        enableShortcuts_: false,
        /**
         * @member {Number|null} errorDismissDelay=5000
         */
        errorDismissDelay: 5000,
        /**
         * @member {Function|String|null} fallbackFocusId=null
         */
        fallbackFocusId: null,
        /**
         * Configuration merged deep into the bottom-docked footer bar (`status` and `legend` children).
         * @member {Object} footerConfig_
         * @reactive
         */
        footerConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module: Container, cls: ['neo-command-palette-footer'], dock: 'bottom', flex: 'none',
                layout: {ntype: 'hbox', align: 'center'},
                items : {
                    status: {
                        module: Component, cls: ['neo-command-palette-status'], flex: 1, role: 'status',
                        tag   : 'p', text: '@config:statusText', vdom: {tag: 'p', 'aria-live': 'polite'}, weight: 10
                    },
                    legend: {
                        module: Component, cls: ['neo-command-palette-legend'], flex: 'none',
                        tag   : 'span', text: '@config:legendText', vdom: {tag: 'span', 'aria-hidden': 'true'}, weight: 20
                    }
                }
            }
        },
        /**
         * @member {Object} headerConfig
         */
        headerConfig: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {actions: ['close'], cls: ['neo-header-toolbar', 'neo-toolbar', 'neo-command-palette-titlebar']}
        },
        /**
         * @member {Boolean} hidden=true
         * @reactive
         */
        hidden: true,
        /**
         * Keyed declarative child tree merged deep for subclasses and consumers.
         * @member {Object} items
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                searchBar: {
                    module: Container, cls: ['neo-command-palette-header'], flex: 'none',
                    layout: {ntype: 'hbox', align: 'center'}, weight: 10,
                    items : {
                        searchIcon: {
                            module: Component, cls: ['neo-command-palette-search-icon', 'fa', 'fa-magnifying-glass'],
                            flex  : 'none', tag: 'span', vdom: {tag: 'span', 'aria-hidden': 'true'}, weight: 10
                        },
                        queryField: {[mergeFrom]: 'queryFieldConfig', weight: 20}
                    }
                },
                actionList: {[mergeFrom]: 'listConfig',       weight: 20},
                emptyState: {[mergeFrom]: 'emptyStateConfig', weight: 30}
            }
        },
        /**
         * @member {String} legendText
         * @default '↑↓ navigate · Enter run · Esc close'
         */
        legendText: '↑↓ navigate · Enter run · Esc close',
        /**
         * Configuration merged deep into the keyed `actionList` child item.
         * @member {Object} listConfig_
         * @reactive
         */
        listConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module   : CommandPaletteList, flex: 1,
                navigator: {clickSelector: '[data-command-enter]', wrap: true},
                store    : '@config:store'
            }
        },
        /**
         * @member {Boolean} modal=true
         * @reactive
         */
        modal: true,
        /**
         * @member {Neo.component.Base|null} owner_=null
         * @reactive
         */
        owner_: null,
        /**
         * @member {String} parentId='document.body'
         * @reactive
         */
        parentId: 'document.body',
        /**
         * @member {String} placeholder_
         * @default 'Type a command or search...'
         * @reactive
         */
        placeholder_: 'Type a command or search...',
        /**
         * Current search query string synced bidirectionally with the search field and store filter.
         * @member {String} query_=''
         * @reactive
         */
        query_: '',
        /**
         * Configuration merged deep into the keyed `queryField` child item inside `searchBar`.
         * @member {Object} queryFieldConfig_
         * @reactive
         */
        queryFieldConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                module: TextField, autoComplete: false, clearable: false,
                cls   : ['neo-command-palette-query-field'], emptyValue: '', flex: 1, hideLabel: true,
                keys  : null, placeholderText: '@config:placeholder', role: 'combobox', spellCheck: false,
                value : '@config:query'
            }
        },
        /**
         * @member {Boolean} resizable=false
         * @reactive
         */
        resizable: false,
        /**
         * @member {String} role='dialog'
         * @reactive
         */
        role: 'dialog',
        /**
         * @member {String} statusText_=''
         * @protected
         * @reactive
         */
        statusText_: '',
        /**
         * Command store owned by this palette when created internally; external {@link Neo.data.Store}
         * instances remain owned by the caller unless `autoDestroyStore: true` is passed explicitly.
         * @member {Neo.data.Store|Object|null} store_=null
         * @reactive
         */
        store_: null,
        /**
         * @member {String|null} title
         * @default 'Command Palette'
         * @reactive
         */
        title: 'Command Palette',
        /**
         * @member {Boolean} trapFocus=true
         * @reactive
         */
        trapFocus: true,
        /**
         * @member {Object} wrapperStyle
         */
        wrapperStyle: {left: '50%', top: 'clamp(1rem, 10vh, 6rem)', transform: 'translateX(-50%)'}
    }

    /**
     * @member {Neo.dialog.CommandPaletteList|null} actionList=null
     */
    actionList = null
    /**
     * @member {Object|null} activeContext=null
     */
    activeContext = null
    /**
     * @member {Function|String|null} activeFallbackFocusId=null
     * @protected
     */
    activeFallbackFocusId = null
    /**
     * @member {Number} activeIndex=-1
     */
    activeIndex = -1
    /**
     * Stable identity of the currently highlighted command record across store mutations.
     * @member {String|null} activeRecordId=null
     * @protected
     */
    activeRecordId = null
    /**
     * Instance id of the active failure notification toast owned by this palette.
     * @member {String|null} activeToastId=null
     * @protected
     */
    activeToastId = null
    /**
     * @member {Neo.component.Base|null} emptyState=null
     */
    emptyState = null
    /**
     * @member {Boolean} filteringByQuery=false
     * @protected
     */
    filteringByQuery = false
    /**
     * @member {Neo.component.Base|null} legendComponent=null
     */
    legendComponent = null
    /**
     * Monotonic counter fencing stale async command focus restoration after a newer opening.
     * @member {Number} openSession=0
     * @protected
     */
    openSession = 0
    /**
     * @member {Neo.data.Store|null} ownedStore=null
     * @protected
     */
    ownedStore = null
    /**
     * @member {Function[]} ownerCleanups=[]
     * @protected
     */
    ownerCleanups = []
    /**
     * @member {Neo.form.field.Text|null} queryField=null
     */
    queryField = null
    /**
     * @member {Boolean} refreshingCommands=false
     * @protected
     */
    refreshingCommands = false
    /**
     * @member {String|null} refusalRecordId=null
     * @protected
     */
    refusalRecordId = null
    /**
     * @member {String|null} returnFocusId=null
     */
    returnFocusId = null
    /**
     * @member {Map} shortcutHosts
     * @protected
     */
    shortcutHosts = new Map()
    /**
     * @member {Boolean} showFromOpen=false
     * @protected
     */
    showFromOpen = false
    /**
     * @member {Neo.component.Base|null} statusComponent=null
     */
    statusComponent = null
    /**
     * @member {Boolean} suppressFocusReturn=false
     * @protected
     */
    suppressFocusReturn = false
    /**
     * @member {Boolean} syncingQuery=false
     * @protected
     */
    syncingQuery = false
    /**
     * @member {Boolean} syncingQueryField=false
     * @protected
     */
    syncingQueryField = false
    /**
     * @member {Number} totalCommandCount=0
     */
    totalCommandCount = 0

    /**
     * @summary Checks whether a serialized Neo keyboard event matches `Ctrl+K`, `Meta+K`, or `F1`.
     * @param {Object} data Normalized keyboard event payload
     * @returns {Boolean}
     */
    static isOpenShortcut(data) {
        if (!data || data.altKey || data.shiftKey) {
            return false
        }

        let key = data.key;

        if ((data.ctrlKey || data.metaKey) && typeof key === 'string' && key.toLowerCase() === 'k') {
            return true
        }

        return !data.ctrlKey && !data.metaKey && key === 'F1'
    }

    /**
     * @summary Evaluates multi-token command search via {@link Neo.collection.SearchFilter}.
     * @param {Neo.dialog.model.CommandAction|Object} record Candidate command record
     * @param {String}                               query  Current query string
     * @returns {Boolean}
     */
    static matchesQuery(record, query) {
        let matcher = this.searchMatcher ??= Neo.create(SearchFilter, {
            fields   : SEARCH_FIELDS,
            fieldText: SEARCH_FIELD_TEXT
        });

        matcher.value = String(query ?? '');

        return !matcher.isFiltered(record)
    }

    /**
     * @summary Returns the DOM element id of the header close button, if present.
     * @returns {String|null}
     */
    get closeButtonId() {
        return this.headerToolbar?.getAction?.('close')?.id ?? null
    }

    /**
     * @summary Returns the DOM element id of the search combobox `<input>`.
     * @returns {String|null}
     */
    get inputId() {
        return this.queryField?.getInputElId() ?? null
    }

    /**
     * @summary Reports whether the palette is currently visible or mid-mount.
     * @returns {Boolean}
     */
    get isOpen() {
        let me = this;

        return !me.isDestroyed && !me.hidden && (me.mounted || Boolean(me.mountFlight))
    }

    /**
     * @summary Returns the DOM element id of the command results listbox.
     * @returns {String|null}
     */
    get listboxId() {
        return this.actionList?.id ?? null
    }

    /**
     * @summary Returns the DOM element id of the footer live-region status node.
     * @returns {String|null}
     */
    get statusId() {
        return this.statusComponent?.id ?? null
    }

    /**
     * @summary Returns the store listener descriptor map attached to {@link #store}.
     * @returns {Object}
     * @protected
     */
    get storeListeners() {
        let me = this;

        return {
            filter: me.onStoreChange,
            load  : me.onStoreChange,
            mutate: me.onStoreChange,
            scope : me,
            sort  : me.onStoreChange
        }
    }

    /**
     * @summary Initializes modal dialog ARIA attributes and attaches the root keydown listener.
     * @param {Object} config Configuration object passed to `Neo.dialog.Base`
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.vdom['aria-label'] = me.title;
        me.vdom['aria-modal'] = 'true';
        me.addDomListeners({keydown: me.onDialogKeyDown, scope: me})
    }

    /**
     * @summary Executes an available command, refuses unavailable or unresolved handlers, and catches
     * sync/async command failures so focus restoration and handled toast notifications complete cleanly.
     * @param {Neo.dialog.model.CommandAction|null} record    Command record to activate
     * @param {Object}                              [meta={}] Activation metadata (`event`, `source`)
     * @returns {Promise<Object>}
     */
    async activateRecord(record, {event=null, source='keyboard'}={}) {
        if (!record) {
            return {executed: false, reason: 'no-selection', record: null, result: undefined}
        }

        let me = this,
            closedSession, closing, context, detail, error, fallbackId, focusTarget, hadFocus,
            managesFocus, message, reason, resolved, result, windowId;

        if (record.available === false) {
            reason             = record.unavailableReason || 'Unavailable in the current state';
            me.refusalRecordId = String(record.id);
            me.setStatusText(`${record.label} is unavailable: ${reason}.`);
            me.fire('unavailableCommand', {
                context      : me.activeContext,
                event,
                palette      : me,
                reason,
                record,
                triggerSource: source,
                windowId     : me.windowId
            });

            return {executed: false, reason, record, result: undefined}
        }

        context  = me.activeContext;
        windowId = me.windowId;
        resolved = me.resolveCommandHandler(record.handler);

        if (!Neo.isFunction(resolved.fn)) {
            error   = new Error(`Command "${record.id}" handler could not be resolved`);
            message = `${record.label} failed: command handler could not be resolved.`;
            me.reportCommandFailure(record, error, 'unresolved-handler', message, {context, event, source, windowId});

            return {error, executed: false, reason: 'unresolved-handler', record, result: undefined}
        }

        managesFocus = Boolean(record.managesFocus);
        fallbackId   = me.activeFallbackFocusId ?? me.fallbackFocusId;
        hadFocus     = me.containsFocus || Boolean(me.returnFocusId);
        focusTarget  = !managesFocus
            ? (me.resolveLiveFocusComponent(me.returnFocusId) || super.getFocusReturnTarget())
            : null;

        me.suppressFocusReturn = true;

        try {
            closing = me.closeOrHide(false);
            closing?.then && await closing
        } finally {
            me.suppressFocusReturn = false
        }

        closedSession = me.openSession;

        try {
            result = await resolved.fn.call(resolved.scope, {context, event, palette: me, record, source, windowId})
        } catch (err) {
            detail  = err?.message ? String(err.message) : String(err || 'Command failed');
            message = `${record.label} failed: ${detail}`;
            me.reportCommandFailure(record, err, 'handler-error', message, {context, event, source, windowId});

            if (!managesFocus && hadFocus && !me.isDestroyed && !me.isOpen && me.openSession === closedSession) {
                me.restoreActivationFocus(focusTarget, fallbackId, windowId)
            }

            return {error: err, executed: false, reason: 'handler-error', record, result: undefined}
        }

        !me.isDestroyed && me.fire('select', {context, event, palette: me, record, result, triggerSource: source, windowId});

        if (!managesFocus && hadFocus && !me.isDestroyed && !me.isOpen && me.openSession === closedSession) {
            me.restoreActivationFocus(focusTarget, fallbackId, windowId)
        }

        return {executed: true, reason: null, record, result}
    }

    /**
     * @summary Refreshes {@link #store} when static {@link #commands} change without an active {@link #commandProvider}.
     * @param {Object[]} value    New command descriptor array
     * @param {Object[]} oldValue Previous command descriptor array
     * @protected
     */
    afterSetCommands(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && !me.commandProvider && me.store) {
            me.refreshCommands({preserveQuery: me.isOpen})
        }
    }

    /**
     * @summary Registers or clears mount-scoped shortcut hooks on {@link #owner} when {@link #enableShortcuts} toggles.
     * @param {Boolean} value    New shortcut-enable flag
     * @param {Boolean} oldValue Previous shortcut-enable flag
     * @protected
     */
    afterSetEnableShortcuts(value, oldValue) {
        if (oldValue === undefined) {
            return
        }

        let me = this;

        value && me.owner
            ? me.registerShortcutHost(me.owner, Boolean(me.owner.mounted))
            : !value && me.clearAllShortcutHosts()
    }

    /**
     * @summary Binds owner lifecycle observers, seeds unset ordinary configs, and registers shortcuts.
     * @param {Neo.component.Base|null} value    New owner component
     * @param {Neo.component.Base|null} oldValue Previous owner component
     * @protected
     */
    afterSetOwner(value, oldValue) {
        let me = this,
            observe, ownerTheme;

        me.detachOwner(oldValue);

        if (oldValue && me.parentComponent === oldValue) {
            me.parentComponent = null
        }

        if (!value || value.isDestroyed || value.isDestroying) {
            return
        }

        if (!me.appName && value.appName) {
            me.appName = value.appName
        }

        if (!me.parentComponent) {
            me.parentComponent = value
        }

        if (me.windowId == null && value.windowId != null) {
            me.windowId = value.windowId
        }

        ownerTheme = value.getTheme?.();

        if (!me.theme && ownerTheme) {
            me.theme = ownerTheme
        }

        if (value instanceof Neo.core.Base) {
            observe = (key, fn) => value.isConfig?.(key) && me.ownerCleanups.push(me.observeConfig(value, key, fn));

            observe('isDestroying', destroying => {
                if (destroying && me.owner === value && !me.isDestroyed) {
                    me.handleOwnerDestroy(value)
                }
            });

            observe('mounted', mounted => {
                if (me.isDestroyed || me.owner !== value) {
                    return
                }

                me.registerShortcutHost(value, Boolean(mounted) && me.enableShortcuts);

                if (!mounted && me.isOpen && (!me.windowId || !value.windowId || me.windowId === value.windowId)) {
                    me.suppressFocusReturn = true;

                    try {
                        me.hide(false)
                    } finally {
                        me.suppressFocusReturn = false
                    }
                }
            });

            observe('theme', newTheme => {
                if (newTheme && !me.isDestroyed && me.owner === value) {
                    me.theme = newTheme
                }
            });

            observe('windowId', newWindowId => {
                if (!me.isDestroyed && me.owner === value && newWindowId != null) {
                    me.windowId = newWindowId;
                    me.enableShortcuts && value.mounted && me.registerShortcutHost(value, true)
                }
            })
        }

        me.enableShortcuts && value.mounted && me.registerShortcutHost(value, true)
    }

    /**
     * @summary Synchronizes the search field's `placeholderText` when {@link #placeholder} updates.
     * @param {String} value New placeholder string
     * @protected
     */
    afterSetPlaceholder(value) {
        if (this.queryField) {
            this.queryField.placeholderText = value
        }
    }

    /**
     * @summary Reacts to {@link #query} updates by syncing the search field, filtering {@link #store},
     * selecting the top match, and firing `filter`.
     * @param {String} value    New query string
     * @param {String} oldValue Previous query string
     * @protected
     */
    afterSetQuery(value, oldValue) {
        if (oldValue === undefined || this.syncingQuery) {
            return
        }

        let me          = this,
            queryFilter = me.getSearchFilter(),
            nextIndex;

        if (me.queryField && me.queryField.value !== value) {
            me.syncingQueryField = true;

            try {
                me.queryField.value = value
            } finally {
                me.syncingQueryField = false
            }
        }

        me.filteringByQuery = true;

        try {
            queryFilter && (queryFilter.value = value)
        } finally {
            me.filteringByQuery = false
        }

        me.refusalRecordId = null;
        nextIndex          = me.findDefaultActiveIndex();
        me.setActiveIndex(nextIndex);
        me.actionList?.syncActiveSelection(nextIndex, !me.mounted);
        me.syncPresentation();
        me.mounted && me.syncNavigatorHighlight();
        me.fire('filter', {count: me.store?.getCount() ?? 0, palette: me, query: value})
    }

    /**
     * @summary Updates the footer live-region status component text when {@link #statusText} changes.
     * @param {String} value    New status text
     * @param {String} oldValue Previous status text
     * @protected
     */
    afterSetStatusText(value, oldValue) {
        if (oldValue !== undefined && this.statusComponent) {
            this.statusComponent.text = value
        }
    }

    /**
     * @summary Attaches command-store mutation listeners and keeps {@link #actionList} and active command
     * identity synchronized when {@link #store} is replaced.
     * @param {Neo.data.Store|null} value    New bound command store
     * @param {Neo.data.Store|null} oldValue Previous bound command store
     * @protected
     */
    afterSetStore(value, oldValue) {
        let me = this;

        oldValue?.un?.(me.storeListeners);

        if (value) {
            me.ensureSearchFilter(value);
            value.on?.(me.storeListeners);
            me.actionList && me.actionList.store !== value && (me.actionList.store = value);
            oldValue !== undefined && me.isConstructed && me.syncFromStore({preserveActiveId: true})
        }
    }

    /**
     * @summary Propagates {@link #title} changes to dialog, combobox, and listbox ARIA labels.
     * @param {String|null} value    New palette title
     * @param {String|null} oldValue Previous palette title
     * @protected
     */
    afterSetTitle(value, oldValue) {
        super.afterSetTitle(value, oldValue);

        if (!value) {
            return
        }

        let me = this;

        me.vdom['aria-label'] = value;

        if (me.queryField) {
            me.queryField.getInputEl()['aria-label'] = value;
            me.queryField.update()
        }

        if (me.actionList) {
            me.actionList.vdom['aria-label'] = value;
            me.actionList.update()
        }

        me.update()
    }

    /**
     * @summary Coerces incoming {@link #query} values to strings.
     * @param {String} value Candidate query value
     * @returns {String}
     * @protected
     */
    beforeSetQuery(value) {
        return String(value ?? '')
    }

    /**
     * @summary Normalizes {@link #store} to a `Neo.data.Store` instance, preserving external ownership defaults.
     * @param {Neo.data.Store|Object|null} value    Store instance, config object, or null
     * @param {Neo.data.Store|null}        oldValue Previous store instance
     * @returns {Neo.data.Store}
     * @protected
     */
    beforeSetStore(value, oldValue) {
        let me         = this,
            isExternal = value instanceof Store,
            instance;

        oldValue && oldValue !== value && oldValue === me.ownedStore && me.autoDestroyStore && oldValue.destroy?.();
        oldValue === undefined && me.autoDestroyStore == null && (me.autoDestroyStore = !isExternal);

        instance = ClassSystemUtil.beforeSetInstance(value, Store, {
            autoInitRecords: true,
            filters        : [{
                module   : SearchFilter,
                fields   : SEARCH_FIELDS,
                fieldText: SEARCH_FIELD_TEXT,
                ownerRole: SEARCH_OWNER_ROLE,
                value    : ''
            }],
            keyProperty    : 'id',
            model          : CommandActionModel,
            sorters        : [{direction: 'DESC', property: 'available'}]
        });

        me.ownedStore = isExternal ? null : instance;

        return instance
    }

    /**
     * @summary Clears all active shortcut host registrations owned by this palette.
     * @protected
     */
    clearAllShortcutHosts() {
        let host;

        for (host of [...this.shortcutHosts.keys()]) {
            this.registerShortcutHost(host, false)
        }
    }

    /**
     * @summary Runs {@link #closeAction} (`'hide'` or `'close'`) and returns its completion value.
     * @param {Boolean} [animate=!!this.animateTargetId] True to animate the close or hide transition
     * @returns {Promise<void>|void}
     */
    closeOrHide(animate=!!this.animateTargetId) {
        let me = this;

        return me[me.closeAction](animate)
    }

    /**
     * @summary Computes the polite status announcement for the current filter and record counts.
     * @returns {String}
     * @protected
     */
    computeDefaultStatusText() {
        let me             = this,
            availableCount = 0,
            count          = me.store?.getCount() ?? 0,
            query          = me.query.trim(),
            availability, i, noun, unavailable;

        if (me.totalCommandCount === 0) {
            return me.emptyCommandsTitle
        }

        if (count === 0) {
            return query ? `No commands matching "${query}".` : me.emptyResultsTitle
        }

        for (i = 0; i < count; i++) {
            if (me.store.getAt(i)?.available) {
                availableCount++
            }
        }

        noun         = count === 1 ? 'command' : 'commands';
        unavailable  = count - availableCount;
        availability = unavailable > 0 ? ` (${availableCount} available, ${unavailable} unavailable)` : '';

        return query
            ? `${count} ${noun} matching "${query}"${availability}.`
            : `${count} ${noun}${availability}.`
    }

    /**
     * @summary Configures the `Neo.dialog.Base` header toolbar with the close button and appends the
     * declarative bottom-docked {@link #footerConfig} container to `headers`.
     */
    createHeader() {
        let me = this,
            footer;

        me.headerConfig = Neo.mergeConfig({
            actionMap: {
                close: () => ({
                    action: 'close',
                    cls   : ['neo-command-palette-close'],
                    text  : me.closeButtonText,
                    vdom  : {'aria-label': 'Close command palette'}
                })
            }
        }, me.headerConfig || {}, 'deep');

        super.createHeader();

        if (me.footerConfig && !me.headers?.some(header => header.reference === 'footer')) {
            footer            = Neo.clone(me.footerConfig, true);
            footer.reference ??= 'footer';
            me.parseItemConfigs([footer]);
            me.headers        = [...(me.headers || []), footer]
        }
    }

    /**
     * @summary Tears down owner observers, shortcut registrations, active error toast, and owned command store.
     * @param {...*} args Destroy arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        let me = this;

        ++me.openSession;
        me.clearAllShortcutHosts();
        me.dismissActiveToast(true);
        me.owner         = null;
        me.returnFocusId = null;

        if (me.autoDestroyStore && me.ownedStore && me.store === me.ownedStore) {
            me.store.destroy?.()
        } else {
            me.store?.un?.(me.storeListeners)
        }

        me.ownedStore = null;

        super.destroy(...args)
    }

    /**
     * @summary Unregisters owner config observers and shortcut hooks for `owner`.
     * @param {Neo.component.Base|null} owner Owner component to detach
     * @protected
     */
    detachOwner(owner) {
        let me = this;

        if (me.ownerCleanups.length > 0) {
            me.ownerCleanups.splice(0).forEach(cleanup => cleanup())
        }

        owner && me.registerShortcutHost(owner, false)
    }

    /**
     * @summary Dismisses any active command-failure toast owned by this palette.
     * @param {Boolean} [immediate=Boolean(Neo.config?.unitTestMode)] True to remove without fade-out animation
     * @protected
     */
    dismissActiveToast(immediate=Boolean(Neo.config?.unitTestMode)) {
        let me    = this,
            toast = me.activeToastId ? Neo.getComponent(me.activeToastId) : null;

        me.activeToastId = null;

        toast && !toast.isDestroyed && toast.destroy(true, false, immediate || !toast.mounted)
    }

    /**
     * @summary Ensures `store` carries the command-palette {@link Neo.collection.SearchFilter} instance.
     * @param {Neo.data.Store} store Command store to equip with the palette search filter
     * @protected
     */
    ensureSearchFilter(store) {
        if (!store || this.getSearchFilter(store)) {
            return
        }

        let filter = Neo.create(SearchFilter, {
            fields   : SEARCH_FIELDS,
            fieldText: SEARCH_FIELD_TEXT,
            ownerRole: SEARCH_OWNER_ROLE,
            value    : this.query
        });

        store.filters = [...(store.filters || []), filter]
    }

    /**
     * @summary Chooses the initial active index after opening or filtering.
     * @returns {Number}
     * @protected
     */
    findDefaultActiveIndex() {
        let store = this.store,
            count = store?.getCount() ?? 0,
            i;

        if (count === 0) {
            return -1
        }

        for (i = 0; i < count; i++) {
            if (store.getAt(i)?.available) {
                return i
            }
        }

        return 0
    }

    /**
     * @summary Focuses {@link #queryField} with keyboard modality when the palette mounts.
     * @protected
     */
    focusOnArrival() {
        this.queryField
            ? this.queryField.focus(undefined, false, true, 'keyboard')
            : super.focusOnArrival()
    }

    /**
     * @summary Resolves the live component to focus when the palette hides or closes.
     * @returns {Neo.component.Base|null}
     */
    getFocusReturnTarget() {
        let me = this,
            fallback, target;

        if (me.suppressFocusReturn) {
            return null
        }

        target = me.resolveLiveFocusComponent(me.returnFocusId) || super.getFocusReturnTarget();

        if (target) {
            return target
        }

        fallback = me.activeFallbackFocusId ?? me.fallbackFocusId;

        if (Neo.isFunction(fallback)) {
            fallback = fallback({palette: me, windowId: me.windowId})
        }

        return me.resolveLiveFocusComponent(fallback)
    }

    /**
     * @summary Returns the {@link Neo.collection.SearchFilter} owned by this palette on `store`.
     * @param {Neo.data.Store} [store=this.store] Store whose search filter should be looked up
     * @returns {Neo.collection.SearchFilter|null}
     */
    getSearchFilter(store=this.store) {
        return store?.getFilter(null, SEARCH_OWNER_ROLE) || null
    }

    /**
     * @summary Tears down this palette when its {@link #owner} begins destroying.
     * @param {Neo.component.Base} destroyedOwner Owner component currently destroying
     * @protected
     */
    handleOwnerDestroy(destroyedOwner) {
        let me = this;

        me.detachOwner(destroyedOwner);
        me.owner = null;

        if (me.parentComponent === destroyedOwner) {
            me.parentComponent = null
        }

        if (!me.isDestroyed) {
            me.suppressFocusReturn = true;
            me.destroy(true)
        }
    }

    /**
     * @summary Hides the palette via `Neo.dialog.Base#hide` and clears per-opening context.
     * @param {Boolean} [animate=!!this.animateTargetId] True to animate the hide transition
     * @returns {Promise<void>|undefined}
     */
    hide(animate=!!this.animateTargetId) {
        let me = this,
            isAnimated, result, session;

        if (me.hidden && !me.mounted && !me.mountFlight) {
            return
        }

        session    = ++me.openSession;
        isAnimated = Boolean(animate && me.presentation !== 'sheet' && me.mounted && !me.mountFlight);
        result     = super.hide(animate);

        if (!isAnimated) {
            me.activeContext         = null;
            me.activeFallbackFocusId = null;
            me.returnFocusId         = null;

            return
        }

        return Promise.resolve(result).then(() => {
            if (!me.isDestroyed && me.openSession === session) {
                me.activeContext         = null;
                me.activeFallbackFocusId = null;
                me.returnFocusId         = null
            }
        })
    }

    /**
     * @summary Ensures every command descriptor carries a stable string `id` before store loading.
     * @param {Object[]} items Raw command descriptor array
     * @returns {Object[]}
     * @protected
     */
    normalizeCommands(items) {
        return items.map((item, index) => item ? {
            ...item,
            id: item.id != null ? String(item.id) : (item.label ? String(item.label) : `command-${index}`)
        } : item)
    }

    /**
     * @summary Resolves child component references from the declarative keyed tree and binds cross-child
     * keyboard/ARIA/Navigator contracts.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.queryField      = me.down({reference: 'queryField'});
        me.actionList      = me.down({reference: 'actionList'});
        me.emptyState      = me.down({reference: 'emptyState'});
        me.statusComponent = me.down({reference: 'status'});
        me.legendComponent = me.down({reference: 'legend'});

        me.queryField?.on('change', me.onQueryFieldChange, me);

        if (me.actionList) {
            me.actionList.on({
                createItems : me.onListCreateItems,
                itemClick   : me.onListItemClick,
                itemNavigate: me.onListItemNavigate,
                scope       : me
            });

            me.actionList.navigator = {
                clickSelector: '[data-command-enter]',
                wrap         : true,
                ...me.actionList.navigator,
                eventSource: me.queryField?.getInputElId(),
                windowId   : me.windowId
            };

            me.actionList.vdom['aria-label'] = me.title
        }

        if (me.queryField && me.actionList) {
            Object.assign(me.queryField.getInputEl(), {
                'aria-autocomplete': 'list',
                'aria-controls'    : me.actionList.id,
                'aria-expanded'    : 'true',
                'aria-label'       : me.title
            })
        }

        if (me.commands?.length > 0 && me.totalCommandCount === 0) {
            me.refreshCommands({preserveQuery: false})
        } else if ((me.store?.getCount() ?? 0) > 0) {
            me.syncFromStore({preserveActiveId: false})
        } else {
            me.syncPresentation()
        }
    }

    /**
     * @summary Handles opt-in open-shortcut toggle-hide (ignoring auto-repeat) and `Enter` activation.
     * @param {Object} data Normalized keydown event payload
     * @returns {Promise<Object>|void}
     * @protected
     */
    onDialogKeyDown(data) {
        let me = this,
            record;

        if (!me.isOpen) {
            return
        }

        if (me.enableShortcuts && CommandPalette.isOpenShortcut(data)) {
            data.cancelBubble = true;

            return !data.repeat ? me.closeOrHide(false) : undefined
        }

        if (data.key === 'Enter' && data.target?.id === me.inputId) {
            data.cancelBubble = true;
            record            = me.activeIndex >= 0 ? me.store?.getAt(me.activeIndex) : null;

            return me.activateRecord(record, {event: data, source: 'keyboard'})
        }
    }

    /**
     * @summary Toggles the palette when a non-repeated `Ctrl+K`, `Meta+K`, or `F1` fires on `host`.
     * @param {Neo.component.Base} host Registered shortcut host component
     * @param {Object}             data Normalized keydown event payload
     * @returns {Promise<Neo.dialog.CommandPalette|void>|void}
     * @protected
     */
    onHostKeyDown(host, data) {
        let me = this,
            originId, windowId;

        if (!me.enableShortcuts || !CommandPalette.isOpenShortcut(data) || !host || host.isDestroyed) {
            return
        }

        data.cancelBubble = true;

        if (data.repeat) {
            return
        }

        windowId = host.windowId ?? me.windowId;
        originId = data.target?.id && data.target.id !== 'document.body' ? data.target.id : null;

        return me.toggle({
            context      : {host, windowId},
            returnFocusId: originId,
            theme        : host.getTheme?.() ?? me.owner?.getTheme?.() ?? me.theme,
            windowId
        })
    }

    /**
     * @summary Re-applies active `Navigator` highlighting after {@link #actionList} rebuilds list items.
     * @protected
     */
    onListCreateItems() {
        this.syncNavigatorHighlight()
    }

    /**
     * @summary Activates or refuses the pointer-clicked option record and returns its outcome promise.
     * @param {Object} [data={}]     List `itemClick` event payload
     * @param {Object} [data.record] Clicked command record
     * @returns {Promise<Object>}
     * @protected
     */
    onListItemClick({record}={}) {
        if (!record) {
            return Promise.resolve({executed: false, reason: 'no-selection', record: null, result: undefined})
        }

        let me    = this,
            index = me.store.indexOf(record);

        if (index >= 0) {
            me.setActiveIndex(index);
            me.actionList?.syncActiveSelection(index)
        }

        return me.activateRecord(record, {source: 'pointer'})
    }

    /**
     * @summary Updates {@link #activeIndex}, `aria-selected`, and unavailable-reason announcements on navigation.
     * @param {Object} data List `itemNavigate` event payload
     * @protected
     */
    onListItemNavigate(data) {
        let me     = this,
            record = data?.record || (Neo.isNumber(data?.activeIndex) ? me.store?.getAt(data.activeIndex) : null),
            nextIndex;

        if (!record) {
            return
        }

        nextIndex = me.store.indexOf(record);
        me.actionList?.syncActiveSelection(nextIndex);

        if (me.refusalRecordId && String(record.id) === me.refusalRecordId && nextIndex === me.activeIndex) {
            return
        }

        me.refusalRecordId = null;
        me.setActiveIndex(nextIndex);
        me.setStatusText(!record.available && record.unavailableReason
            ? `${record.label} — unavailable: ${record.unavailableReason}.`
            : me.computeDefaultStatusText()
        )
    }

    /**
     * @summary Propagates user edits in the search field into reactive {@link #query}.
     * @param {Object} data       Field `change` event payload
     * @param {String} data.value Current search input value
     * @protected
     */
    onQueryFieldChange({value}) {
        if (!this.syncingQueryField) {
            this.query = value ?? ''
        }
    }

    /**
     * @summary Synchronizes active record identity and presentation when {@link #store} mutates externally.
     * @protected
     */
    onStoreChange() {
        let me = this;

        if (me.refreshingCommands || me.filteringByQuery || me.isDestroyed) {
            return
        }

        me.syncFromStore({preserveActiveId: true})
    }

    /**
     * @summary Opens the command palette in the target window using `Neo.dialog.Base#show`, refreshes
     * commands, and resolves once mounted and focused.
     * @param {Object} [options={}] Open options (`context`, `fallbackFocusId`, `returnFocusId`, `theme`, `windowId`)
     * @returns {Promise<Neo.dialog.CommandPalette>}
     */
    async open(options={}) {
        let me             = this,
            targetWindowId = me.resolveTargetWindowId(options.windowId),
            resolvedTheme;

        me.activeContext = options.context ?? null;

        if (options.returnFocusId !== undefined) {
            me.returnFocusId = options.returnFocusId ?? null
        } else if (!me.isOpen) {
            me.returnFocusId = null
        }

        me.activeFallbackFocusId = options.fallbackFocusId !== undefined
            ? options.fallbackFocusId
            : (me.isOpen ? me.activeFallbackFocusId : null);

        if (targetWindowId != null && targetWindowId !== me.windowId) {
            me.windowId = targetWindowId
        }

        resolvedTheme = options.theme ?? me.owner?.getTheme?.() ?? me.parentComponent?.getTheme?.() ?? me.getTheme?.() ?? null;

        if (resolvedTheme && resolvedTheme !== me.theme) {
            me.theme = resolvedTheme
        }

        me.showFromOpen = true;

        try {
            me.show(false)
        } finally {
            me.showFromOpen = false
        }

        me.mountFlight && await me.mountFlight;
        me.actionList?.isVdomUpdating && await me.actionList.promiseUpdate().catch(() => {});

        me.syncNavigatorHighlight();
        me.focusOnArrival();

        return me
    }

    /**
     * @summary Pulls fresh command descriptors from {@link #commandProvider} (or {@link #commands}) into {@link #store}.
     * @param {Object}  [options={}]                 Refresh behavior options
     * @param {Boolean} [options.preserveQuery=true] True to keep the current search query and active item identity
     * @returns {Number} Filtered record count.
     */
    refreshCommands({preserveQuery=true}={}) {
        let me = this,
            items, queryFilter, rawItems;

        me.refreshingCommands = true;

        try {
            rawItems = Neo.isFunction(me.commandProvider)
                ? (me.commandProvider({context: me.activeContext, palette: me, windowId: me.windowId}) || [])
                : (me.commands || []);
            items       = me.normalizeCommands(Array.isArray(rawItems) ? rawItems : []);
            queryFilter = me.getSearchFilter();

            if (!preserveQuery) {
                me.syncingQuery = true;

                try {
                    me.query = ''
                } finally {
                    me.syncingQuery = false
                }

                if (me.queryField) {
                    me.syncingQueryField             = true;
                    me.queryField.reportedInputValue = null;
                    me.queryField.value              = '';
                    me.syncingQueryField             = false
                }
            }

            if (queryFilter) {
                queryFilter.value = me.query
            }

            me.store.clear();
            items.length > 0 ? me.store.add(items) : me.actionList?.createItems(!me.mounted);
            me.syncFromStore({preserveActiveId: preserveQuery, totalCount: items.length});

            return me.store.getCount()
        } finally {
            me.refreshingCommands = false
        }
    }

    /**
     * @summary Attaches or detaches opt-in `Ctrl+K` / `Meta+K` / `F1` shortcut listeners and scoped chords on `host`.
     * @param {Neo.component.Base} host                            Host component owning the shortcut scope
     * @param {Boolean}            [active=Boolean(host?.mounted)] True to register listeners, false to detach
     */
    registerShortcutHost(host, active=Boolean(host?.mounted)) {
        if (!host) {
            return
        }

        let me       = this,
            chords   = [{key: 'F1'}, {ctrlOrMeta: true, key: 'k'}],
            existing = me.shortcutHosts.get(host),
            scopeId  = existing?.scopeId || `${me.id}:${host.id}`,
            listener;

        if (active && me.enableShortcuts && !host.isDestroyed) {
            if (!existing) {
                listener = {keydown: data => me.onHostKeyDown(host, data), scope: me, vnodeId: 'document.body'};
                host.addDomListeners?.(listener);
                host.windowId && Neo.main?.DomEvents?.registerPreventDefaultChords?.({chords, scopeId, windowId: host.windowId});
                me.shortcutHosts.set(host, {listener, scopeId, windowId: host.windowId ?? null})
            } else if (host.windowId && existing.windowId !== host.windowId) {
                existing.windowId && Neo.main?.DomEvents?.unregisterPreventDefaultChords?.({scopeId, windowId: existing.windowId});
                Neo.main?.DomEvents?.registerPreventDefaultChords?.({chords, scopeId, windowId: host.windowId});
                existing.windowId = host.windowId
            }
        } else if (existing) {
            !host.isDestroyed && host.removeDomListeners?.(existing.listener);
            existing.windowId && Neo.main?.DomEvents?.unregisterPreventDefaultChords?.({scopeId: existing.scopeId, windowId: existing.windowId});
            me.shortcutHosts.delete(host)
        }
    }

    /**
     * @summary Surfaces a command execution error in status text and as a non-focus-stealing `Neo.toast` alert.
     * @param {Neo.dialog.model.CommandAction} record   Command record whose execution failed
     * @param {Error|*}                        error    Thrown or synthesized error object
     * @param {String}                         reason   Machine-readable failure reason
     * @param {String}                         message  Human-readable error summary
     * @param {Object}                         meta     Invocation context (`context`, `event`, `source`, `windowId`)
     * @protected
     */
    reportCommandFailure(record, error, reason, message, {context, event, source, windowId}) {
        let me = this;

        if (me.isDestroyed) {
            return
        }

        me.refusalRecordId = String(record.id);
        me.setStatusText(message, true);

        if (!me.isOpen) {
            me.dismissActiveToast(true);
            me.activeToastId = Neo.toast({
                appName    : me.appName || me.owner?.appName || 'CommandPalette',
                closable   : true,
                msg        : message,
                removeDelay: Neo.config?.unitTestMode ? 0 : me.errorDismissDelay,
                role       : 'alert',
                theme      : me.theme,
                windowId   : windowId ?? me.windowId
            })
        }

        me.fire('commandError', {context, error, event, message, palette: me, reason, record, triggerSource: source, windowId})
    }

    /**
     * @summary Resolves a function or controller/ancestor method name handler against {@link #owner} or `this`.
     * @param {Function|String} handler Callback function or controller/ancestor method name
     * @returns {{fn: Function|null, scope: Object|null}}
     * @protected
     */
    resolveCommandHandler(handler) {
        let baseScope = this.owner || this,
            fnName, scope;

        if (Neo.isFunction(handler)) {
            return {fn: handler, scope: baseScope}
        }

        if (Neo.isString(handler) && handler.length > 0) {
            fnName = handler;
            scope  = baseScope;

            if (!scope?.[fnName] && fnName.startsWith('up.')) {
                fnName = fnName.slice(3);

                while (scope && !scope[fnName]) {
                    scope = scope.parent
                }
            } else {
                scope = scope?.getController?.()?.getHandlerScope?.(fnName, null) || scope
            }

            if (Neo.isFunction(scope?.[fnName])) {
                return {fn: scope[fnName], scope}
            }
        }

        return {fn: null, scope: null}
    }

    /**
     * @summary Resolves a live, visible, mounted component from a component or inner DOM element id.
     * @param {String|null} id Component or inner DOM element id
     * @returns {Neo.component.Base|null}
     * @protected
     */
    resolveLiveFocusComponent(id) {
        let target = id && id !== 'document.body'
            ? Neo.getComponent(id) || (id.includes('__') ? Neo.getComponent(id.split('__')[0]) : null)
            : null;

        return this.isFocusTargetLive(target) ? target : null
    }

    /**
     * @summary Resolves the target window id for opening or toggling, respecting explicit overrides.
     * @param {Number|String|null} explicitWindowId Explicit window override passed by caller
     * @returns {Number|String|null}
     * @protected
     */
    resolveTargetWindowId(explicitWindowId) {
        let me = this;

        return explicitWindowId
            ?? me.windowId
            ?? (me.owner && !me.owner.isDestroyed ? me.owner.windowId : null)
            ?? me.parentComponent?.windowId
            ?? null
    }

    /**
     * @summary Restores keyboard focus after an async command settles, falling back when the origin disappeared.
     * @param {Neo.component.Base|null} focusTarget Captured origin component
     * @param {Function|String|null}    fallbackId  Fallback component id or resolver
     * @param {Number|String|null}      windowId    Target browser window id
     * @protected
     */
    restoreActivationFocus(focusTarget, fallbackId, windowId) {
        let me       = this,
            target   = me.isFocusTargetLive(focusTarget) ? focusTarget : null,
            resolved = target ? null : (Neo.isFunction(fallbackId) ? fallbackId({palette: me, windowId}) : fallbackId);

        target ||= me.resolveLiveFocusComponent(resolved);
        target?.focus(undefined, false, undefined, undefined, me.id)
    }

    /**
     * @summary Updates {@link #activeIndex} and records {@link #activeRecordId} for identity preservation.
     * @param {Number} index Zero-based store index, or `-1` when cleared
     * @protected
     */
    setActiveIndex(index) {
        let me = this;

        me.activeIndex    = index;
        me.activeRecordId = index >= 0 ? (me.store?.getAt(index)?.id ?? null) : null
    }

    /**
     * @summary Filters {@link #store} via the reactive {@link #query} config.
     * @param {String} query Search string to apply
     */
    setQuery(query) {
        this.query = query
    }

    /**
     * @summary Updates the footer live-region status message and toggles error styling.
     * @param {String}  text            Status announcement text
     * @param {Boolean} [isError=false] True to apply the error style class
     * @protected
     */
    setStatusText(text, isError=false) {
        this.statusComponent?.toggleCls('neo-is-error', Boolean(isError));
        this.statusText = text
    }

    /**
     * @summary Refreshes commands, adopts {@link #owner}'s theme, mounts via `Dialog#show`, and syncs `Navigator`.
     * @param {Boolean} [animate=!!this.animateTargetId] True to animate the show transition
     */
    show(animate=!!this.animateTargetId) {
        let me         = this,
            owner      = me.owner && !me.owner.isDestroyed ? me.owner : null,
            ownerTheme = owner?.getTheme?.(),
            wasMounted = me.mounted,
            wasOpen    = me.isOpen;

        me.dismissActiveToast();

        if (!wasOpen) {
            ++me.openSession;

            if (!me.showFromOpen) {
                me.activeContext         = null;
                me.activeFallbackFocusId = null;
                me.returnFocusId         = null
            }
        }

        if (ownerTheme && ownerTheme !== me.theme) {
            me.theme = ownerTheme
        }

        if (me.commandProvider || me.commands?.length > 0) {
            me.refreshCommands({preserveQuery: false})
        } else {
            me.syncFromStore({preserveActiveId: false})
        }

        super.show(animate);

        if (me.mountFlight) {
            me.mountFlight.then(() => {
                !me.isDestroyed && !me.hidden && me.syncNavigatorHighlight()
            })
        } else if (wasMounted && me.mounted) {
            me.syncNavigatorHighlight();
            me.focusOnArrival()
        }
    }

    /**
     * @summary Synchronizes {@link #activeIndex}, active selection, and presentation from the current {@link #store}.
     * @param {Object}      [options={}]                    Synchronization options
     * @param {Boolean}     [options.preserveActiveId=true] True to retain {@link #activeRecordId} when still present
     * @param {Number|null} [options.totalCount=null]       Unfiltered total command count override
     * @protected
     */
    syncFromStore({preserveActiveId=true, totalCount=null}={}) {
        let me         = this,
            previousId = preserveActiveId ? me.activeRecordId : null,
            store      = me.store,
            nextIndex, preserved;

        me.totalCommandCount = totalCount ?? (store?.allItems ? store.allItems.getCount() : (store?.getCount() ?? 0));
        preserved            = previousId != null ? store?.get(previousId) : null;
        nextIndex            = preserved ? store.indexOf(preserved) : me.findDefaultActiveIndex();

        me.refusalRecordId = null;
        me.setActiveIndex(nextIndex);
        me.actionList?.syncActiveSelection(nextIndex, !me.mounted);
        me.syncPresentation();
        me.mounted && me.syncNavigatorHighlight()
    }

    /**
     * @summary Synchronizes `aria-selected` and `Navigator` active-item focus for {@link #activeIndex}.
     * @protected
     */
    syncNavigatorHighlight() {
        let me = this,
            applyHighlight;

        me.actionList?.syncActiveSelection(me.activeIndex, !me.mounted);

        if (!me.mounted || !me.actionList) {
            return
        }

        applyHighlight = () => {
            let inputEl;

            if (me.isDestroyed || !me.mounted || !me.actionList) {
                return
            }

            if ((me.store?.getCount() ?? 0) === 0 || me.activeIndex < 0) {
                inputEl = me.queryField?.getInputEl();

                if (inputEl && inputEl['aria-activedescendant']) {
                    delete inputEl['aria-activedescendant'];
                    me.queryField.update()
                }

                return
            }

            me.actionList.focusIndex === me.activeIndex
                ? me.actionList.updateItemFocus(me.activeIndex)
                : (me.actionList.focusIndex = me.activeIndex)
        };

        me.actionList.isVdomUpdating
            ? me.actionList.promiseUpdate().then(applyHighlight).catch(() => {})
            : applyHighlight()
    }

    /**
     * @summary Synchronizes status text, empty-list visibility, and empty-state copy with {@link #store}.
     * @protected
     */
    syncPresentation() {
        let me    = this,
            count = me.store?.getCount() ?? 0,
            descNode, titleNode;

        me.setStatusText(me.computeDefaultStatusText());
        me.actionList?.toggleCls('neo-is-empty', count === 0);

        if (me.emptyState) {
            [titleNode, descNode] = me.emptyState.vdom.cn;
            titleNode.text        = me.totalCommandCount === 0 ? me.emptyCommandsTitle : me.emptyResultsTitle;
            descNode.text         = me.totalCommandCount === 0 ? me.emptyCommandsDescription : me.emptyResultsDescription;

            if (count === 0) {
                me.emptyState.hidden ? (me.emptyState.hidden = false) : me.emptyState.update()
            } else if (!me.emptyState.hidden) {
                me.emptyState.hidden = true
            }
        }
    }

    /**
     * @summary Hides the palette via {@link #closeOrHide} when already open in the target window, otherwise opens it.
     * @param {Object} [options={}] Open options forwarded when toggling open
     * @returns {Promise<Neo.dialog.CommandPalette|void>}
     */
    async toggle(options={}) {
        let me             = this,
            targetWindowId = me.resolveTargetWindowId(options.windowId);

        return me.isOpen && (!targetWindowId || !me.windowId || targetWindowId === me.windowId)
            ? me.closeOrHide(false)
            : me.open(options)
    }
}

export default Neo.setupClass(CommandPalette);
