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
 * external instances).
 *
 * @class Neo.dialog.CommandPalette
 * @extends Neo.dialog.Base
 */
class CommandPalette extends Dialog {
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
         * Automatically defaults to `false` if a caller supplies an external {@link Neo.data.Store} instance.
         * @member {Boolean} autoDestroyStore=true
         */
        autoDestroyStore: true,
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
         * @member {Object} containerConfig
         */
        containerConfig: {cls: ['neo-command-palette-body'], layout: {ntype: 'vbox', align: 'stretch'}},
        /**
         * @member {Boolean} draggable=false
         * @reactive
         */
        draggable: false,
        /**
         * @member {String} emptyCommandsDescription
         */
        emptyCommandsDescription: 'No commands are registered for this view yet.',
        /**
         * @member {String} emptyCommandsTitle
         */
        emptyCommandsTitle: 'No commands available',
        /**
         * @member {String} emptyResultsDescription
         */
        emptyResultsDescription: 'Try a different command name, group, or keyword.',
        /**
         * @member {String} emptyResultsTitle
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
                actionList: {[mergeFrom]: 'listConfig', weight: 20},
                emptyState: {[mergeFrom]: 'emptyStateConfig', weight: 30}
            }
        },
        /**
         * @member {String} legendText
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
     * @member {String|null} activeFallbackFocusId=null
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
     * @member {Boolean} appNameDerivedFromOwner=false
     * @protected
     */
    appNameDerivedFromOwner = false
    /**
     * @member {Neo.component.Base|null} emptyState=null
     */
    emptyState = null
    /**
     * @member {Neo.component.Base|null} errorNotice=null
     */
    errorNotice = null
    /**
     * @member {Number} errorNoticeGeneration=0
     * @protected
     */
    errorNoticeGeneration = 0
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
     * @member {Number} openGeneration=0
     * @protected
     */
    openGeneration = 0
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
     * @member {String|null} refusalRecordId=null
     * @protected
     */
    refusalRecordId = null
    /**
     * @member {Boolean} refreshingCommands=false
     * @protected
     */
    refreshingCommands = false
    /**
     * @member {Boolean} returnFocusExplicit=false
     * @protected
     */
    returnFocusExplicit = false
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
     * @member {Boolean} suppressHideFocusReturn=false
     * @protected
     */
    suppressHideFocusReturn = false
    /**
     * @member {Boolean} syncingOwnerWindow=false
     * @protected
     */
    syncingOwnerWindow = false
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
     * @member {Boolean} themeDerivedFromOwner=false
     * @protected
     */
    themeDerivedFromOwner = false
    /**
     * @member {Number} totalCommandCount=0
     */
    totalCommandCount = 0
    /**
     * @member {Boolean} windowDerivedFromOwner=false
     * @protected
     */
    windowDerivedFromOwner = false

    /**
     * @member {Neo.collection.SearchFilter|null} searchMatcher=null
     * @protected
     * @static
     */
    static searchMatcher = null

    /**
     * @summary Checks whether a serialized Neo keyboard event matches `Ctrl+K`, `Meta+K`, or `F1`.
     * @param {Object} data Normalized keyboard event payload
     * @returns {Boolean}
     */
    static isOpenShortcut(data) {
        if (!data || data.altKey || data.shiftKey) return false;
        const key = data.key;
        if ((data.ctrlKey || data.metaKey) && typeof key === 'string' && key.toLowerCase() === 'k') return true;
        return !data.ctrlKey && !data.metaKey && key === 'F1'
    }

    /**
     * @summary Evaluates multi-token command search via {@link Neo.collection.SearchFilter}.
     * @param {Neo.dialog.model.CommandAction|Object} record Candidate command record
     * @param {String}                               query  Current query string
     * @returns {Boolean}
     */
    static matchesQuery(record, query) {
        const matcher = this.searchMatcher ??= Neo.create(SearchFilter, {fields: SEARCH_FIELDS, fieldText: SEARCH_FIELD_TEXT});
        matcher.value = String(query ?? '');
        return !matcher.isFiltered(record)
    }

    /**
     * @summary Initializes modal dialog ARIA attributes and attaches the root keydown listener.
     * @param {Object} config Configuration object passed to `Neo.dialog.Base`
     */
    construct(config) {
        super.construct(config);

        const me = this;
        me.vdom['aria-label'] = me.title;
        me.vdom['aria-modal'] = 'true';
        me.addDomListeners({keydown: me.onDialogKeyDown, scope: me})
    }

    /**
     * @summary Resolves child component references from the declarative keyed tree and binds cross-child
     * keyboard/ARIA/Navigator contracts.
     */
    onConstructed() {
        super.onConstructed();

        const me = this;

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
        return !this.isDestroyed && !this.hidden && (this.mounted || Boolean(this.mountFlight))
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
        return {
            filter: this.onStoreChange,
            load  : this.onStoreChange,
            mutate: this.onStoreChange,
            scope : this,
            sort  : this.onStoreChange
        }
    }

    /**
     * @summary Executes an available command, refuses unavailable or unresolved handlers, and catches
     * sync/async command failures so focus restoration and handled UI notifications complete cleanly.
     * @param {Neo.dialog.model.CommandAction|null} record     Command record to activate
     * @param {Object}                              [meta={}]  Activation metadata (`event`, `source`)
     * @returns {Promise<Object>}
     */
    async activateRecord(record, {event = null, source = 'keyboard'} = {}) {
        const me = this;
        if (!record) return {executed: false, reason: 'no-selection', record: null, result: undefined};

        if (record.available === false) {
            const reason = record.unavailableReason || 'Unavailable in the current state';
            me.refusalRecordId = String(record.id);
            me.setStatusText(`${record.label} is unavailable: ${reason}.`);
            me.fire('unavailableCommand', {
                context      : me.activeContext, event, palette: me, reason, record,
                triggerSource: source, windowId: me.windowId
            });
            return {executed: false, reason, record, result: undefined}
        }

        const context  = me.activeContext,
              windowId = me.windowId,
              resolved = me.resolveCommandHandler(record.handler);

        if (!Neo.isFunction(resolved.fn)) {
            const error   = new Error(`Command "${record.id}" handler could not be resolved`),
                  message = `${record.label} failed: command handler could not be resolved.`;
            me.reportCommandFailure(record, error, 'unresolved-handler', message, {context, event, source, windowId});
            return {error, executed: false, reason: 'unresolved-handler', record, result: undefined}
        }

        const fallbackFocusId = me.activeFallbackFocusId ?? me.fallbackFocusId,
              managesFocus    = Boolean(record.managesFocus),
              returnFocusId   = me.returnFocusId;

        me.suppressHideFocusReturn = true;
        try {
            const closing = me.closeOrHide(false);
            if (closing?.then) await closing
        } finally {
            me.suppressHideFocusReturn = false
        }

        const closedGeneration = me.openGeneration;
        let result;

        try {
            result = await resolved.fn.call(resolved.scope, {context, event, palette: me, record, source, windowId})
        } catch (error) {
            const detail  = error?.message ? String(error.message) : String(error || 'Command failed'),
                  message = `${record.label} failed: ${detail}`;
            me.reportCommandFailure(record, error, 'handler-error', message, {context, event, source, windowId});

            if (!managesFocus && !me.isDestroyed && !me.isOpen && me.openGeneration === closedGeneration) {
                await me.restoreOriginFocus(returnFocusId, fallbackFocusId, windowId, closedGeneration)
            }
            return {error, executed: false, reason: 'handler-error', record, result: undefined}
        }

        if (!me.isDestroyed) {
            me.fire('select', {context, event, palette: me, record, result, triggerSource: source, windowId})
        }
        if (!managesFocus && !me.isDestroyed && !me.isOpen && me.openGeneration === closedGeneration) {
            await me.restoreOriginFocus(returnFocusId, fallbackFocusId, windowId, closedGeneration)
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
        if (oldValue !== undefined && !this.commandProvider && this.store) {
            this.refreshCommands({preserveQuery: this.isOpen})
        }
    }

    /**
     * @summary Registers or clears mount-scoped shortcut hooks on {@link #owner} when {@link #enableShortcuts} toggles.
     * @param {Boolean} value    New shortcut-enable flag
     * @param {Boolean} oldValue Previous shortcut-enable flag
     * @protected
     */
    afterSetEnableShortcuts(value, oldValue) {
        if (oldValue === undefined) return;
        value && this.owner
            ? this.registerShortcutHost(this.owner, Boolean(this.owner.mounted))
            : !value && this.clearAllShortcutHosts()
    }

    /**
     * @summary Binds owner lifecycle observers, theme/window/appName inheritance, and shortcut registration.
     * @param {Neo.component.Base|null} value    New owner component
     * @param {Neo.component.Base|null} oldValue Previous owner component
     * @protected
     */
    afterSetOwner(value, oldValue) {
        const me        = this,
              isInitial = oldValue === undefined;

        me.detachOwner(oldValue);

        if (oldValue && me.parentComponent === oldValue && (!value || value.isDestroyed)) {
            me.parentComponent = null
        }
        if (!value || value.isDestroyed || value.isDestroying) return;

        const explicitAppName = isInitial && me.originalConfig?.appName != null,
              explicitParent  = isInitial && me.originalConfig?.parentComponent != null,
              explicitTheme   = isInitial && me.originalConfig?.theme != null,
              explicitWindow  = isInitial && me.originalConfig?.windowId != null;

        if (!explicitAppName && value.appName && (!me.appName || me.appNameDerivedFromOwner || me.appName === oldValue?.appName)) {
            me.appNameDerivedFromOwner = true;
            me.appName                 = value.appName
        }
        if (!explicitParent && (!me.parentComponent || me.parentComponent === oldValue)) {
            me.parentComponent = value
        }
        if (!explicitWindow && value.windowId != null && (me.windowId == null || me.windowDerivedFromOwner)) {
            me.windowDerivedFromOwner = true;
            me.syncOwnerWindowId(value.windowId)
        }

        const ownerTheme = value.getTheme?.();
        if (!explicitTheme && ownerTheme && (!me.theme || me.themeDerivedFromOwner || me.theme === oldValue?.getTheme?.())) {
            me.themeDerivedFromOwner = true;
            me.theme                 = ownerTheme
        }

        if (value instanceof Neo.core.Base) {
            const observe = (key, fn) => value.isConfig?.(key) && me.ownerCleanups.push(me.observeConfig(value, key, fn));

            observe('isDestroying', destroying => {
                if (destroying && me.owner === value && !me.isDestroyed) me.handleOwnerDestroy(value)
            });

            observe('mounted', mounted => {
                if (me.isDestroyed || me.owner !== value) return;
                me.registerShortcutHost(value, Boolean(mounted) && me.enableShortcuts);

                if (!mounted && me.isOpen && (!me.windowId || !value.windowId || me.windowId === value.windowId)) {
                    me.suppressHideFocusReturn = true;
                    try {
                        me.hide(false)
                    } finally {
                        me.suppressHideFocusReturn = false
                    }
                }
            });

            observe('theme', newTheme => {
                if (newTheme && !me.isDestroyed && me.owner === value && newTheme !== me.theme) {
                    me.themeDerivedFromOwner = true;
                    me.theme                 = newTheme
                }
            });

            observe('windowId', newWindowId => {
                if (me.isDestroyed || me.owner !== value || newWindowId == null) return;
                if (me.windowId == null || me.windowDerivedFromOwner) {
                    me.windowDerivedFromOwner = true;
                    me.syncOwnerWindowId(newWindowId)
                }
                me.enableShortcuts && value.mounted && me.registerShortcutHost(value, true)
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
        if (this.queryField) this.queryField.placeholderText = value
    }

    /**
     * @summary Reacts to {@link #query} updates by syncing the search field, filtering {@link #store},
     * selecting the top match, and firing `filter`.
     * @param {String} value    New query string
     * @param {String} oldValue Previous query string
     * @protected
     */
    afterSetQuery(value, oldValue) {
        if (oldValue === undefined || this.syncingQuery) return;

        const me          = this,
              queryFilter = me.getSearchFilter();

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
            if (queryFilter) queryFilter.value = value
        } finally {
            me.filteringByQuery = false
        }

        me.refusalRecordId = null;
        const nextIndex = me.findDefaultActiveIndex();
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
        const me = this;

        oldValue?.un?.(me.storeListeners);

        if (value) {
            me.ensureSearchFilter(value);
            value.on?.(me.storeListeners);
            if (me.actionList && me.actionList.store !== value) me.actionList.store = value;
            if (oldValue !== undefined && me.isConstructed) me.syncFromStore({preserveActiveId: true})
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
        const me = this;
        if (!value) return;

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
     * @summary Propagates {@link #windowId} updates to owned child components, headers, and error alerts.
     * @param {Number|null} value    New target window id
     * @param {Number|null} oldValue Previous window id
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);
        if (value == null) return;

        for (const cmp of [this.headerToolbar, ...(this.headers || []), this.queryField, this.actionList, this.emptyState, this.statusComponent, this.legendComponent, this.errorNotice]) {
            if (cmp instanceof Neo.core.Base && !cmp.isDestroyed && cmp.windowId !== value) {
                cmp.windowId = value
            }
        }

        if (this.actionList?.navigator) {
            this.actionList.navigator.windowId = value
        }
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
        const me         = this,
              isExternal = value instanceof Store;

        if (oldValue && oldValue !== value && oldValue === me.ownedStore && me.autoDestroyStore) {
            oldValue.destroy?.()
        }

        if (isExternal && me.originalConfig?.autoDestroyStore === undefined) {
            me.autoDestroyStore = false
        }

        const instance = ClassSystemUtil.beforeSetInstance(value, Store, {
            autoInitRecords: true,
            filters        : [{module: SearchFilter, fields: SEARCH_FIELDS, fieldText: SEARCH_FIELD_TEXT, ownerRole: SEARCH_OWNER_ROLE, value: ''}],
            keyProperty    : 'id',
            model          : CommandActionModel,
            sorters        : [{direction: 'DESC', property: 'available'}]
        });

        me.ownedStore = isExternal ? null : instance;
        return instance
    }

    /**
     * @summary Tracks whether explicit {@link #windowId} overrides supersede owner-derived window inheritance.
     * @param {Number|null} value    New window id
     * @param {Number|null} oldValue Previous window id
     * @returns {Number|null}
     * @protected
     */
    beforeSetWindowId(value, oldValue) {
        if (!this.syncingOwnerWindow && oldValue !== undefined) this.windowDerivedFromOwner = value == null;
        return value
    }

    /**
     * @summary Clears all active shortcut host registrations owned by this palette.
     * @protected
     */
    clearAllShortcutHosts() {
        for (const host of [...this.shortcutHosts.keys()]) this.registerShortcutHost(host, false)
    }

    /**
     * @summary Runs {@link #closeAction} (`'hide'` or `'close'`) and returns its completion value.
     * @param {Boolean} [animate=!!this.animateTargetId] True to animate the close or hide transition
     * @returns {Promise<void>|void}
     */
    closeOrHide(animate = !!this.animateTargetId) {
        return this[this.closeAction](animate)
    }

    /**
     * @summary Computes the polite status announcement for the current filter and record counts.
     * @returns {String}
     * @protected
     */
    computeDefaultStatusText() {
        const me    = this,
              count = me.store?.getCount() ?? 0,
              query = me.query.trim();

        if (me.totalCommandCount === 0) return me.emptyCommandsTitle;
        if (count === 0) return query ? `No commands matching "${query}".` : me.emptyResultsTitle;

        let availableCount = 0;
        for (let i = 0; i < count; i++) {
            if (me.store.getAt(i)?.available) availableCount++
        }

        const noun         = count === 1 ? 'command' : 'commands',
              unavailable  = count - availableCount,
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
        const me = this;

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
            const footer = Neo.clone(me.footerConfig, true);
            footer.reference ??= 'footer';
            me.parseItemConfigs([footer]);
            me.headers = [...(me.headers || []), footer]
        }
    }

    /**
     * @summary Tears down owner observers, shortcut registrations, error alert, and owned command store.
     * @param {...*} args Destroy arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        const me    = this,
              owner = me.owner;

        ++me.openGeneration;
        me.detachOwner(owner);
        me.clearAllShortcutHosts();

        if (owner && me.parentComponent === owner) me.parentComponent = null;
        me._owner        = null;
        me.returnFocusId = null;

        if (me.errorNotice && !me.errorNotice.isDestroyed) {
            me.errorNotice.destroy();
            me.errorNotice = null
        }

        if (me.autoDestroyStore && me.ownedStore && me.store === me.ownedStore) {
            me.store?.destroy?.()
        } else {
            me.store?.un?.(me.storeListeners)
        }
        me.ownedStore = null;
        me._store     = null;

        super.destroy(...args)
    }

    /**
     * @summary Unregisters owner config observers and shortcut hooks for `owner`.
     * @param {Neo.component.Base|null} owner Owner component to detach
     * @protected
     */
    detachOwner(owner) {
        if (this.ownerCleanups.length > 0) this.ownerCleanups.splice(0).forEach(cleanup => cleanup());
        owner && this.registerShortcutHost(owner, false)
    }

    /**
     * @summary Hides any active non-focus-stealing error alert owned by this palette.
     * @protected
     */
    dismissErrorNotice() {
        const notice = this.errorNotice;
        ++this.errorNoticeGeneration;
        if (notice && !notice.isDestroyed && !notice.hidden) {
            notice.hide()
        }
    }

    /**
     * @summary Ensures `store` carries the command-palette {@link Neo.collection.SearchFilter} instance.
     * @param {Neo.data.Store} store Command store to equip with the palette search filter
     * @protected
     */
    ensureSearchFilter(store) {
        if (!store || this.getSearchFilter(store)) return;

        const filter = Neo.create(SearchFilter, {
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
        const store = this.store,
              count = store?.getCount() ?? 0;
        if (count === 0) return -1;
        for (let i = 0; i < count; i++) {
            if (store.getAt(i)?.available) return i
        }
        return 0
    }

    /**
     * @summary Optional override hook returning a component to focus when origin restoration falls back.
     * @returns {Neo.component.Base|null}
     */
    getFocusReturnTarget() {
        return null
    }

    /**
     * @summary Returns the {@link Neo.collection.SearchFilter} owned by this palette on `store`.
     * @param {Neo.data.Store} [store=this.store] Store whose search filter should be looked up
     * @returns {Neo.collection.SearchFilter|null}
     */
    getSearchFilter(store = this.store) {
        return store?.getFilter(null, SEARCH_OWNER_ROLE) || null
    }

    /**
     * @summary Tears down this palette when its {@link #owner} begins destroying.
     * @param {Neo.component.Base} destroyedOwner Owner component currently destroying
     * @protected
     */
    handleOwnerDestroy(destroyedOwner) {
        const me = this;
        me.detachOwner(destroyedOwner);
        me._owner = null;
        if (me.parentComponent === destroyedOwner) me.parentComponent = null;
        if (!me.isDestroyed) {
            me.suppressHideFocusReturn = true;
            me.destroy(true)
        }
    }

    /**
     * @summary Hides the palette via `Neo.dialog.Base#hide` and restores keyboard focus unless suppressed.
     * @param {Boolean} [animate=!!this.animateTargetId] True to animate the hide transition
     * @returns {Promise<String|null>|undefined}
     */
    hide(animate = !!this.animateTargetId) {
        const me = this;
        if (me.hidden && !me.mounted && !me.mountFlight) return;

        const generation      = ++me.openGeneration,
              fallbackFocusId = me.activeFallbackFocusId ?? me.fallbackFocusId,
              inFlight        = [me, me.queryField, me.actionList, me.emptyState, me.statusComponent].filter(cmp => cmp?.isVdomUpdating),
              returnFocusId   = me.returnFocusId,
              suppressFocus   = me.suppressHideFocusReturn,
              windowId        = me.windowId,
              finishHide      = () => {
                  super.hide(animate);
                  if (!suppressFocus && !me.isDestroyed && !me.isOpen && me.openGeneration === generation) {
                      return me.restoreOriginFocus(returnFocusId, fallbackFocusId, windowId, generation)
                  }
              };

        me.activeContext         = null;
        me.activeFallbackFocusId = null;
        me.returnFocusId         = null;
        me.returnFocusExplicit   = false;

        return inFlight.length > 0
            ? Promise.all(inFlight.map(cmp => cmp.promiseUpdate().catch(() => {}))).then(finishHide)
            : finishHide()
    }

    /**
     * @summary Checks whether DOM element `id` belongs to this palette or one of its descendants.
     * @param {String} id Candidate DOM element or component id
     * @returns {Boolean}
     * @protected
     */
    isOwnElementId(id) {
        if (!id) return false;
        if (id === this.id || id === this.inputId || id === this.closeButtonId || id === this.listboxId || id === this.errorNotice?.id) return true;
        const cmp = Neo.getComponent(id);
        return Boolean(cmp && (cmp === this || cmp.up?.({id: this.id})))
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
     * @summary Handles opt-in open-shortcut toggle-hide (ignoring auto-repeat) and `Enter` activation.
     * @param {Object} data Normalized keydown event payload
     * @returns {Promise<Object>|void}
     * @protected
     */
    onDialogKeyDown(data) {
        const me = this;
        if (!me.isOpen) return;

        if (me.enableShortcuts && CommandPalette.isOpenShortcut(data)) {
            data.cancelBubble = true;
            return !data.repeat ? me.closeOrHide(false) : undefined
        }

        if (data.key === 'Enter' && data.target?.id === me.inputId) {
            data.cancelBubble = true;
            const record = me.activeIndex >= 0 ? me.store?.getAt(me.activeIndex) : null;
            return me.activateRecord(record, {event: data, source: 'keyboard'})
        }
    }

    /**
     * @summary Captures external `relatedTarget` focus origin when focus enters the dialog without an explicit return id.
     * @param {Object} data Focus-enter event payload
     * @protected
     */
    onFocusEnter(data) {
        super.onFocusEnter(data);
        const relatedId = data?.relatedTarget?.id;
        if (!this.returnFocusExplicit && relatedId && relatedId !== 'document.body' && !this.isOwnElementId(relatedId)) {
            this.returnFocusId = relatedId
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
        if (!this.enableShortcuts || !CommandPalette.isOpenShortcut(data) || !host || host.isDestroyed) return;

        data.cancelBubble = true;
        if (data.repeat) return;

        const windowId = host.windowId ?? this.windowId,
              originId = data.target?.id && data.target.id !== 'document.body' ? data.target.id : null;

        return this.toggle({
            context      : {host, windowId},
            returnFocusId: originId,
            theme        : host.getTheme?.() ?? this.owner?.getTheme?.() ?? this.theme,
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
     * @param {Object} [data={}]          List `itemClick` event payload
     * @param {Object} [data.record]      Clicked command record
     * @returns {Promise<Object>}
     * @protected
     */
    onListItemClick({record} = {}) {
        if (!record) return Promise.resolve({executed: false, reason: 'no-selection', record: null, result: undefined});

        const index = this.store.indexOf(record);
        if (index >= 0) {
            this.setActiveIndex(index);
            this.actionList?.syncActiveSelection(index)
        }
        return this.activateRecord(record, {source: 'pointer'})
    }

    /**
     * @summary Updates {@link #activeIndex}, `aria-selected`, and unavailable-reason announcements on navigation.
     * @param {Object} data List `itemNavigate` event payload
     * @protected
     */
    onListItemNavigate(data) {
        const me     = this,
              record = data?.record || (Neo.isNumber(data?.activeIndex) ? me.store?.getAt(data.activeIndex) : null);
        if (!record) return;

        const nextIndex = me.store.indexOf(record);
        me.actionList?.syncActiveSelection(nextIndex);

        if (me.refusalRecordId && String(record.id) === me.refusalRecordId && nextIndex === me.activeIndex) return;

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
        if (!this.syncingQueryField) this.query = value ?? ''
    }

    /**
     * @summary Synchronizes active record identity and presentation when {@link #store} mutates externally.
     * @protected
     */
    onStoreChange() {
        if (this.refreshingCommands || this.filteringByQuery || this.isDestroyed) return;
        this.syncFromStore({preserveActiveId: true})
    }

    /**
     * @summary Opens the command palette in the target window using `Neo.dialog.Base#show`, refreshes
     * commands, and resolves once mounted and focused.
     * @param {Object} [options={}] Open options (`context`, `fallbackFocusId`, `returnFocusId`, `theme`, `windowId`)
     * @returns {Promise<Neo.dialog.CommandPalette>}
     */
    async open(options = {}) {
        const me             = this,
              ownerWindowId  = me.owner && !me.owner.isDestroyed ? me.owner.windowId : null,
              targetWindowId = me.resolveTargetWindowId(options.windowId);

        if (me.mounted && targetWindowId != null && me.windowId != null && targetWindowId !== me.windowId) {
            await me.unmount()
        }

        me.activeContext = options.context ?? null;

        if (options.returnFocusId !== undefined) {
            me.returnFocusId       = options.returnFocusId ?? null;
            me.returnFocusExplicit = Boolean(me.returnFocusId)
        } else if (!me.isOpen) {
            me.returnFocusId       = me.resolveCurrentFocusedId(targetWindowId);
            me.returnFocusExplicit = false
        }

        me.activeFallbackFocusId = options.fallbackFocusId !== undefined
            ? options.fallbackFocusId
            : (me.isOpen ? me.activeFallbackFocusId : null);

        if (targetWindowId !== null && targetWindowId !== me.windowId) {
            options.windowId === undefined && ownerWindowId != null && targetWindowId === ownerWindowId
                ? me.syncOwnerWindowId(targetWindowId)
                : (me.windowId = targetWindowId)
        }

        const resolvedTheme = options.theme ?? me.owner?.getTheme?.() ?? me.parentComponent?.getTheme?.() ?? me.getTheme?.() ?? null;
        if (resolvedTheme && resolvedTheme !== me.theme) me.theme = resolvedTheme;

        me.showFromOpen = true;
        try {
            me.show(false)
        } finally {
            me.showFromOpen = false
        }

        if (me.mountFlight) await me.mountFlight;
        if (me.actionList?.isVdomUpdating) await me.actionList.promiseUpdate().catch(() => {});

        me.syncNavigatorHighlight();
        me.queryField?.focus(undefined, false, true, 'keyboard');
        return me
    }

    /**
     * @summary Pulls fresh command descriptors from {@link #commandProvider} (or {@link #commands}) into {@link #store}.
     * @param {Object}  [options={}]                Refresh behavior options
     * @param {Boolean} [options.preserveQuery=true] True to keep the current search query and active item identity
     * @returns {Number} Filtered record count.
     */
    refreshCommands({preserveQuery = true} = {}) {
        const me            = this,
              silentTargets = !me.mounted
                  ? [me, me.queryField, me.actionList, me.emptyState, me.statusComponent].filter(Boolean)
                  : [];

        silentTargets.forEach(cmp => {
            cmp.silentVdomUpdate = true
        });
        me.refreshingCommands = true;

        try {
            const rawItems = Neo.isFunction(me.commandProvider)
                      ? (me.commandProvider({context: me.activeContext, palette: me, windowId: me.windowId}) || [])
                      : (me.commands || []),
                  items       = me.normalizeCommands(Array.isArray(rawItems) ? rawItems : []),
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

            if (queryFilter) queryFilter.value = me.query;
            me.store.clear();
            items.length > 0 ? me.store.add(items) : me.actionList?.createItems(!me.mounted);
            me.syncFromStore({preserveActiveId: preserveQuery, totalCount: items.length});

            return me.store.getCount()
        } finally {
            me.refreshingCommands = false;
            silentTargets.forEach(cmp => {
                cmp.silentVdomUpdate = false;
                cmp.needsVdomUpdate  = false
            })
        }
    }

    /**
     * @summary Attaches or detaches opt-in `Ctrl+K` / `Meta+K` / `F1` shortcut listeners and scoped chords on `host`.
     * @param {Neo.component.Base} host                           Host component owning the shortcut scope
     * @param {Boolean}            [active=Boolean(host?.mounted)] True to register listeners, false to detach
     */
    registerShortcutHost(host, active = Boolean(host?.mounted)) {
        const me = this;
        if (!host) return;

        const existing = me.shortcutHosts.get(host),
              chords   = [{key: 'F1'}, {ctrlOrMeta: true, key: 'k'}],
              scopeId  = existing?.scopeId || `${me.id}:${host.id}`;

        if (active && me.enableShortcuts && !host.isDestroyed) {
            if (!existing) {
                const listener = {keydown: data => me.onHostKeyDown(host, data), scope: me, vnodeId: 'document.body'};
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
     * @summary Surfaces a command execution error in status text and as a non-focus-stealing alert.
     * @param {Neo.dialog.model.CommandAction} record   Command record whose execution failed
     * @param {Error|*}                        error    Thrown or synthesized error object
     * @param {String}                         reason   Machine-readable failure reason
     * @param {String}                         message  Human-readable error summary
     * @param {Object}                         meta     Invocation context (`context`, `event`, `source`, `windowId`)
     * @protected
     */
    reportCommandFailure(record, error, reason, message, {context, event, source, windowId}) {
        const me = this;
        if (me.isDestroyed) return;
        me.refusalRecordId = String(record.id);
        me.setStatusText(message, true);
        !me.isOpen && me.showErrorNotice(message, windowId);
        me.fire('commandError', {context, error, event, message, palette: me, reason, record, triggerSource: source, windowId})
    }

    /**
     * @summary Resolves a function or controller/ancestor method name handler against {@link #owner} or `this`.
     * @param {Function|String} handler Callback function or controller/ancestor method name
     * @returns {{fn: Function|null, scope: Object|null}}
     * @protected
     */
    resolveCommandHandler(handler) {
        const baseScope = this.owner || this;
        if (Neo.isFunction(handler)) return {fn: handler, scope: baseScope};

        if (Neo.isString(handler) && handler.length > 0) {
            let fnName = handler,
                scope  = baseScope;

            if (!scope?.[fnName] && fnName.startsWith('up.')) {
                fnName = fnName.slice(3);
                while (scope && !scope[fnName]) scope = scope.parent
            } else {
                scope = scope?.getController?.()?.getHandlerScope?.(fnName, null) || scope
            }
            if (Neo.isFunction(scope?.[fnName])) return {fn: scope[fnName], scope}
        }

        return {fn: null, scope: null}
    }

    /**
     * @summary Resolves the active focused component/element id outside this palette from `Neo.manager.Focus`.
     * @param {Number|String|null} [windowId=this.windowId] Target browser window id
     * @returns {String|null}
     * @protected
     */
    resolveCurrentFocusedId(windowId = this.windowId) {
        const focusManager = Neo.manager?.Focus,
              latest       = windowId != null ? focusManager?.history?.[windowId]?.[0] : null;
        if (!latest || focusManager?.leftHistoryEntries?.has?.(latest)) return null;
        if (Array.isArray(latest.componentPath) && latest.componentPath.includes(this.id)) return null;

        const leafId = latest.data?.path?.[0]?.id || latest.data?.target?.id || latest.componentPath?.[0] || null;
        return leafId && leafId !== 'document.body' && !this.isOwnElementId(leafId) ? leafId : null
    }

    /**
     * @summary Resolves the target window id for opening or toggling, respecting explicit overrides vs owner.
     * @param {Number|String|null} explicitWindowId Explicit window override passed by caller
     * @returns {Number|String|null}
     * @protected
     */
    resolveTargetWindowId(explicitWindowId) {
        const ownerWindowId = this.owner && !this.owner.isDestroyed ? this.owner.windowId : null;
        return explicitWindowId
            ?? (this.windowDerivedFromOwner && ownerWindowId != null ? ownerWindowId : null)
            ?? this.windowId ?? ownerWindowId ?? this.parentComponent?.windowId ?? null
    }

    /**
     * @summary Restores keyboard focus to `returnId` when still mounted and visible, else `fallbackId`.
     * @param {String|null}          returnId                               Original focused element id
     * @param {Function|String|null} fallbackId                             Fallback element id or resolver
     * @param {Number|String|null}   windowId                               Target browser window id
     * @param {Number}               [expectedGeneration=this.openGeneration] Open/hide generation token
     * @returns {Promise<String|null>}
     */
    async restoreOriginFocus(returnId, fallbackId, windowId, expectedGeneration = this.openGeneration) {
        const me = this;
        if (me.isDestroyed || me.isOpen || me.openGeneration !== expectedGeneration) return null;

        const resolveFallback = () => Neo.isFunction(fallbackId) ? fallbackId({palette: me, windowId}) : fallbackId;
        let   targetId        = returnId || resolveFallback() || null,
              targetWindowId  = windowId;
        if (!targetId) return null;

        if (returnId) {
            const originCmp      = Neo.getComponent(returnId),
                  cmpUnavailable = Boolean(originCmp && (originCmp.isDestroyed || originCmp.hidden));
            let domUnavailable = false;

            if (!cmpUnavailable && Neo.main?.DomAccess?.getBoundingClientRect) {
                const rect = await Neo.main.DomAccess.getBoundingClientRect({id: returnId, windowId: targetWindowId}).catch(() => null);
                if (me.isDestroyed || me.isOpen || me.openGeneration !== expectedGeneration) return null;
                domUnavailable = !rect || (rect.width <= 0 && rect.height <= 0)
            }

            if (cmpUnavailable || domUnavailable) {
                const fallback = resolveFallback();
                if (!fallback) return null;
                targetId       = fallback;
                targetWindowId = Neo.getComponent(fallback)?.windowId || targetWindowId
            }
        }

        const targetCmp = Neo.getComponent(targetId);
        targetCmp && !targetCmp.isDestroyed && !targetCmp.hidden
            ? targetCmp.focus(targetId)
            : Neo.main?.DomAccess?.focus?.({id: targetId, windowId: targetWindowId});

        return targetId
    }

    /**
     * @summary Updates {@link #activeIndex} and records {@link #activeRecordId} for identity preservation.
     * @param {Number} index Zero-based store index, or `-1` when cleared
     * @protected
     */
    setActiveIndex(index) {
        this.activeIndex    = index;
        this.activeRecordId = index >= 0 ? (this.store?.getAt(index)?.id ?? null) : null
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
     * @param {String}  text           Status announcement text
     * @param {Boolean} [isError=false] True to apply the error style class
     * @protected
     */
    setStatusText(text, isError = false) {
        this.statusComponent?.toggleCls('neo-is-error', Boolean(isError));
        this.statusText = text
    }

    /**
     * @summary Refreshes commands, adopts {@link #owner}'s window and theme, mounts via `Dialog#show`, and syncs `Navigator`.
     * @param {Boolean} [animate=!!this.animateTargetId] True to animate the show transition
     */
    show(animate = !!this.animateTargetId) {
        const me            = this,
              wasOpen       = me.isOpen,
              owner         = me.owner && !me.owner.isDestroyed ? me.owner : null,
              ownerTheme    = owner?.getTheme?.(),
              ownerWindowId = owner?.windowId ?? null;

        me.dismissErrorNotice();
        if (!me.showFromOpen && ownerWindowId != null && (me.windowId == null || me.windowDerivedFromOwner)) {
            me.syncOwnerWindowId(ownerWindowId)
        }

        if (!wasOpen) {
            ++me.openGeneration;
            if (!me.showFromOpen) {
                me.activeContext         = null;
                me.activeFallbackFocusId = null;
                me.returnFocusId         = me.resolveCurrentFocusedId(me.windowId);
                me.returnFocusExplicit   = false
            }
        }

        if (ownerTheme && ownerTheme !== me.theme) me.theme = ownerTheme;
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
        } else if (me.mounted) {
            me.syncNavigatorHighlight();
            me.queryField?.focus(undefined, false, true, 'keyboard')
        }
    }

    /**
     * @summary Shows a dismissible `role="alert"` notification when a command fails after closing.
     * @param {String}             message  Error alert text to display
     * @param {Number|String|null} windowId Target browser window id
     * @protected
     */
    showErrorNotice(message, windowId) {
        const me         = this,
              generation = ++me.errorNoticeGeneration,
              targetWin  = windowId ?? me.windowId;

        if (!me.errorNotice || me.errorNotice.isDestroyed) {
            me.errorNotice = Neo.create(Component, {
                appName      : me.appName,
                autoInitVnode: false,
                autoMount    : false,
                cls          : ['neo-command-palette-alert'],
                floating     : true,
                hidden       : true,
                listeners    : {click: () => me.dismissErrorNotice(), scope: me},
                parentId     : 'document.body',
                role         : 'alert',
                text         : message,
                theme        : me.theme,
                vdom         : {'aria-live': 'assertive'},
                windowId     : targetWin
            })
        } else {
            if (me.errorNotice.mounted && targetWin != null && me.errorNotice.windowId !== targetWin) me.errorNotice.unmount();
            if (me.appName && me.errorNotice.appName !== me.appName) me.errorNotice.appName = me.appName;
            if (me.theme && me.errorNotice.theme !== me.theme) me.errorNotice.theme = me.theme;
            if (targetWin != null && me.errorNotice.windowId !== targetWin) me.errorNotice.windowId = targetWin;
            me.errorNotice.text = message
        }

        me.errorNotice.show();

        if (me.errorDismissDelay > 0 && !Neo.config?.unitTestMode) {
            me.trap(me.timeout(me.errorDismissDelay)).then(() => {
                if (!me.isDestroyed && me.errorNoticeGeneration === generation) me.dismissErrorNotice()
            }).catch(() => {})
        }
    }

    /**
     * @summary Synchronizes {@link #activeIndex}, active selection, and presentation from the current {@link #store}.
     * @param {Object}      [options={}]                      Synchronization options
     * @param {Boolean}     [options.preserveActiveId=true]   True to retain {@link #activeRecordId} when still present
     * @param {Number|null} [options.totalCount=null]         Unfiltered total command count override
     * @protected
     */
    syncFromStore({preserveActiveId = true, totalCount = null} = {}) {
        const me         = this,
              store      = me.store,
              previousId = preserveActiveId ? me.activeRecordId : null;

        me.totalCommandCount = totalCount ?? (store?.allItems ? store.allItems.getCount() : (store?.getCount() ?? 0));

        const preserved = previousId != null ? store?.get(previousId) : null,
              nextIndex = preserved ? store.indexOf(preserved) : me.findDefaultActiveIndex();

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
        const me = this;
        me.actionList?.syncActiveSelection(me.activeIndex, !me.mounted);
        if (!me.mounted || !me.actionList) return;

        const applyHighlight = () => {
            if (me.isDestroyed || !me.mounted || !me.actionList) return;
            if ((me.store?.getCount() ?? 0) === 0 || me.activeIndex < 0) {
                me.inputId && Neo.applyDeltas?.(me.windowId, {attributes: {'aria-activedescendant': null}, id: me.inputId});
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
     * @summary Updates `windowId` cleanly on owner window transitions.
     * @param {Number|String|null} nextWindowId Target owner window id
     * @protected
     */
    syncOwnerWindowId(nextWindowId) {
        const me = this;
        if (nextWindowId == null || nextWindowId === me.windowId) return;
        if (me.mounted) {
            me.unmount()
        }
        me.syncingOwnerWindow = true;
        try {
            me.windowId = nextWindowId
        } finally {
            me.syncingOwnerWindow = false
        }
    }

    /**
     * @summary Synchronizes status text, empty-list visibility, and empty-state copy with {@link #store}.
     * @protected
     */
    syncPresentation() {
        const me    = this,
              count = me.store?.getCount() ?? 0;

        me.setStatusText(me.computeDefaultStatusText());
        me.actionList?.toggleCls('neo-is-empty', count === 0);

        if (me.emptyState) {
            const [titleNode, descNode] = me.emptyState.vdom.cn;
            titleNode.text = me.totalCommandCount === 0 ? me.emptyCommandsTitle : me.emptyResultsTitle;
            descNode.text  = me.totalCommandCount === 0 ? me.emptyCommandsDescription : me.emptyResultsDescription;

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
    async toggle(options = {}) {
        const me             = this,
              targetWindowId = me.resolveTargetWindowId(options.windowId);

        return me.isOpen && (!targetWindowId || !me.windowId || targetWindowId === me.windowId)
            ? me.closeOrHide(false)
            : me.open(options)
    }
}

export default Neo.setupClass(CommandPalette);
