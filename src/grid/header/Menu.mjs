import Button   from '../../button/Base.mjs';
import Catalog  from '../../localization/Catalog.mjs';
import MenuList from '../../menu/List.mjs';

/**
 * @summary One Grid's floating command menu and its persistent Columns button.
 *
 * The invoking header supplies field context; the toolbar button opens the chooser directly.
 * Each write to {@link #actions} overlays the subclass's defaults afresh.
 *
 * @example
 *     headerMenu: {actions: {
 *         columns   : {weight: 5},
 *         exportRows: {handler: 'onExportRows', text: 'Export rows', weight: 60},
 *         sortDesc  : null
 *     }}
 * @class Neo.grid.header.Menu
 * @extends Neo.menu.List
 */
class HeaderMenu extends MenuList {
    /**
     * Commands ordered by weight. A subclass can extend this map; an instance changes individual entries.
     * @member {Object} defaultActions
     * @static
     */
    static defaultActions = {
        clearFilters: {weight: 50},
        columns     : {weight: 40},
        filterValues: {columnOnly: true, handler: 'openValuePicker', weight: 30},
        sortAsc     : {columnOnly: true, handler: 'sortAscending',   weight: 10},
        sortDesc    : {columnOnly: true, handler: 'sortDescending',  weight: 20}
    }
    /**
     * English labels and translator context for Grid commands.
     * @member {Object} i18n
     * @static
     */
    static i18n = {
        'neo.grid.headerMenu.clearFilter' : {context: 'Remove a hidden column’s header filters', default: 'Clear {column} filter', params: ['column']},
        'neo.grid.headerMenu.columns'     : {context: 'Show or hide fields in this grid', default: 'Columns'},
        'neo.grid.headerMenu.filterValues': {context: 'Open the existing value picker for this field', default: 'Filter values…'},
        'neo.grid.headerMenu.sortAsc'     : {context: 'Sort this column in ascending order', default: 'Sort ascending'},
        'neo.grid.headerMenu.sortDesc'    : {context: 'Sort this column in descending order', default: 'Sort descending'}
    }

    static config = {
        /**
         * @member {String} className='Neo.grid.header.Menu'
         * @protected
         */
        className: 'Neo.grid.header.Menu',
        /**
         * @member {String} ntype='grid-header-menu'
         * @protected
         */
        ntype: 'grid-header-menu',
        /**
         * Keyed overrides to {@link #defaultActions}. A null entry removes a command. A custom command
         * accepts text, weight, iconCls, columnOnly, disabled (boolean or predicate), and a handler called with
         * {grid, column, button, menu, record}. The separate Columns control always exposes the configured fields.
         * @member {Object|null} actions_=null
         * @reactive
         */
        actions_: null,
        /**
         * @member {String[]} cls=['neo-grid-header-commands']
         * @reactive
         */
        cls: ['neo-grid-header-commands'],
        /**
         * @member {String} displayField='text'
         */
        displayField: 'text',
        /**
         * @member {Boolean} floating=true
         * @reactive
         */
        floating: true,
        /**
         * @member {Boolean} hidden=true
         * @reactive
         */
        hidden: true,
        /**
         * @member {Boolean} keepFocusIndex=true
         */
        keepFocusIndex: true,
        /**
         * @member {Boolean} localized=true
         * @reactive
         */
        localized: true,
        /**
         * @member {Boolean} useInternalId=false
         */
        useInternalId: false
    }

    /**
     * Persistent view-level trigger.
     * @member {Neo.button.Base|null} control=null
     */
    control = null
    /**
     * The live column, button and Store for this opening.
     * @member {Object|null} invocation=null
     * @protected
     */
    invocation = null
    /**
     * Distinguishes DOM rows from earlier invocations.
     * @member {Number} opening=0
     * @protected
     */
    opening = 0

    /**
     * @summary Reprojects the open menu when a direct write or a provider binding replaces its overrides.
     * @protected
     */
    afterSetActions() {
        this.refresh()
    }

    /**
     * @summary Syncs the view-level trigger with the actual floating lifecycle.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        let me = this;

        if (!value) {
            me.invocation = null
        }

        me.control?.changeVdomRootKey('aria-expanded', String(Boolean(value && !me.invocation?.button)))
    }

    /**
     * @summary Projects one action for this invocation. A subclass can supply child records for a domain-specific submenu.
     * @param {Object} action The merged definition, including its key
     * @param {Object} ctx    The live invocation, accepted by {@link #isCurrent}
     * @returns {Object[]}
     */
    createActionItems({columnOnly, disabled, handler, iconCls, key, text}, ctx) {
        let me               = this,
            {button, column} = ctx,
            id               = `${me.opening}-action-${key}`,
            row;

        if (columnOnly && !column || key === 'columns' && !button) {
            return []
        }

        if ((key === 'sortAsc' || key === 'sortDesc') && !button?.sortable) {
            return []
        }

        if (key === 'filterValues' && !button?.getPlugin('plugin-grid-header-menu')) {
            return []
        }

        if (key === 'clearFilters') {
            return me.getClearItems(ctx)
        }

        row = {
            disabled: typeof disabled === 'function' ? disabled({button, column, grid: me.parent}) : disabled,
            iconCls,
            id,
            text    : text ?? me.t('neo.grid.headerMenu.' + key)
        };

        if (key === 'columns') {
            row.items = me.getColumnItems(ctx)
        } else {
            row.handler = record => {
                if (me.isCurrent(ctx) && me.store.get(id) === record) {
                    me.callback(handler, me, [{button, column, grid: me.parent, menu: me, record}])
                }
            }
        }

        return [row]
    }

    /**
     * @summary Releases the persistent trigger together with the menu.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        let me = this;

        me.invocation = null;
        me.control?.parent?.remove(me.control);
        me.control = null;
        super.destroy(...args)
    }

    /**
     * @summary Resolves keyed class defaults and the current set of overrides into ordered menu records.
     * @param {Object} ctx Live invocation context
     * @returns {Object[]}
     */
    getActionItems(ctx) {
        let me        = this,
            defaults  = me.constructor.defaultActions,
            overrides = me.actions || {},
            keys      = new Set([...Object.keys(defaults), ...Object.keys(overrides)]),
            commands  = [...keys]
                .filter(key => overrides[key] === undefined ? defaults[key] : overrides[key])
                .map(key => ({...defaults[key], ...overrides[key], key}))
                .sort((a, b) => (a.weight ?? 0) - (b.weight ?? 0))
                .flatMap(action => me.createActionItems(action, ctx));

        return ctx.button ? commands : [...me.getColumnItems(ctx), ...commands]
    }

    /**
     * @summary Lists active header filters that have lost their own header. Application filters keep their owner.
     * @param {Object} ctx Live invocation context
     * @returns {Object[]}
     */
    getClearItems(ctx) {
        let me      = this,
            {store} = ctx;

        return me.parent.columns.items
            .filter(col => col.hidden && me.parent.isColumnFiltered(col.dataField))
            .map(column => {
                let filters = ['header-inline', 'header-picker']
                    .map(role => store.getFilter(column.dataField, role))
                    .filter(f => f?.effective);

                return {
                    id  : `${me.opening}-clear-${column.id}`,
                    text: me.t('neo.grid.headerMenu.clearFilter', {column: column.text || column.dataField}),
                    handler() {
                        if (me.isCurrent(ctx) && column.hidden && me.parent.columns.get(column.dataField) === column) {
                            store.filters = store.filters.filter(f => !filters.includes(f))
                        }
                    }
                }
            })
    }

    /**
     * @summary Builds the checked inventory using the Grid's retained column instances.
     * @param {Object} ctx Live invocation context
     * @returns {Object[]}
     */
    getColumnItems(ctx) {
        let me        = this,
            {columns} = me.parent;

        return columns.items.map(column => ({
            checked : !column.hidden,
            disabled: !column.hideable || !column.hidden && !columns.canHide(column),
            id      : `${me.opening}-field-${column.id}`,
            text    : column.text || column.dataField,
            handler(record) {
                let level = ctx.button ? me.activeSubMenu : me;

                if (level?.store.get(record.id) === record && me.isCurrent(ctx) && columns.get(column.dataField) === column) {
                    column.hidden = !record.checked
                }
            }
        }))
    }

    /**
     * @summary Returns keyboard focus to the invoking header or the surviving Columns control.
     * @returns {Neo.button.Base|null}
     */
    getFocusReturnTarget() {
        let me  = this,
            ctx = me.invocation;

        return ctx?.button && me.isCurrent(ctx) ? ctx.button : me.control
    }

    /**
     * @summary Opens checked rows using stable IDs and a scrollable viewport even for a wide Grid.
     * @param {Object} record Menu item record opening a submenu
     * @returns {Object}
     */
    getSubMenuData(record) {
        let me  = this,
            rtl = (me.dir || me.getLocaleProvider()?.getEffectiveDir()) === 'rtl';

        return {
            ...super.getSubMenuData(record),
            cls           : ['neo-grid-column-choices'],
            keepFocusIndex: true,
            useInternalId : false,
            ...(rtl && {
                align: {
                    axisLock    : true,
                    edgeAlign   : 'r0-l0',
                    target      : me.getItemId(me.getRecordId(record)),
                    targetMargin: me.subMenuGap
                },
                dir: 'rtl'
            })
        }
    }

    /**
     * @summary Whether the current header still belongs to the same field and opts into this menu.
     * @param {Object} ctx Live invocation context
     * @returns {Boolean}
     */
    isCurrent(ctx) {
        let me               = this,
            grid             = me.parent,
            {button, column} = ctx;

        return me.invocation === ctx && grid.store === ctx.store && (!button ||
            !button.isDestroyed && button.dataField === ctx.field && column.headerMenu !== false &&
            grid.columns.get(ctx.field) === column && grid.getButton(button.dataField) === button)
    }

    /**
     * @summary Refreshes translated rows and the persistent label in place.
     * @param {Object} payload Locale-provider notification
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);

        let me = this;

        if (me.control) {
            me.control.text = me.t('neo.grid.headerMenu.columns')
        }

        me.refresh()
    }

    /**
     * @summary Opens on a header, or directly on the persistent Columns control.
     * @param {Neo.grid.header.Button|null} [button=null] Invoking header button, or null for the Columns trigger
     */
    openFor(button=null) {
        let me     = this,
            grid   = me.parent,
            column = button && grid.columns.get(button.dataField),
            anchor = button || me.control,
            rtl;

        if (!anchor || anchor.isDestroyed || button && (!column || column.headerMenu === false)) {
            return
        }

        if (!me.hidden && me.invocation?.button === button) {
            return
        }

        for (let toolbar of grid.headerWrapper.getToolbars()) {
            for (let item of toolbar.items) {
                item.getPlugin('plugin-grid-header-menu')?.close(false)
            }
        }

        me.destroySubMenus();
        me.opening++;
        me.invocation = {button, column, field: column?.dataField, store: grid.store};
        rtl           = (grid.dir || me.getLocaleProvider()?.getEffectiveDir()) === 'rtl';

        me.set({
            align: {
                axisLock   : true,
                constrainTo: 'document.body',
                edgeAlign  : (button ? rtl : !rtl) ? 't100-b100' : 't0-b0',
                target     : anchor.id
            },
            dir  : grid.dir,
            theme: grid.getTheme()
        });

        me.control?.changeVdomRootKey('aria-expanded', String(!button));
        me.changeVdomRootKey('aria-label', button?.text || me.t('neo.grid.headerMenu.columns'));
        me.refresh();

        if (me.hidden) {
            me.hidden = false
        } else {
            me.alignTo()
        }
    }

    /**
     * @summary Delegates filtering to this header's existing picker.
     * @param {Object}                 ctx        Command invocation payload
     * @param {Neo.grid.header.Button} ctx.button Invoking header button
     */
    openValuePicker({button}) {
        button.getPlugin('plugin-grid-header-menu')?.open()
    }

    /**
     * @summary Shows the same chooser beside search chrome, or above the Grid when search is absent.
     * @param {Neo.container.Base} host Target toolbar or grid container hosting the trigger
     */
    placeControl(host) {
        let me    = this,
            grid  = me.parent,
            index = host === grid ? host.items.indexOf(grid.ariaWrapper) : host.items.length;

        if (!me.control) {
            me.control = host.insert(index, {
                module : Button,
                cls    : ['neo-grid-columns-control'],
                flex   : 'none',
                handler: () => me.invocation && !me.invocation.button && !me.hidden ? me.unmount() : me.openFor(),
                iconCls: 'fa-solid fa-table-columns',
                text   : me.t('neo.grid.headerMenu.columns'),
                ui     : 'ghost',
                vdom   : {'aria-expanded': 'false', 'aria-haspopup': 'menu'}
            })
        } else if (me.control.parent !== host) {
            host.insert(index, me.control)
        }
    }

    /**
     * @summary Reuses visible row IDs when open settings change and retires a vanished invoking header.
     */
    refresh() {
        let me  = this,
            ctx = me.invocation,
            focused, openKey, parent, rows, sub;

        if (!ctx) {
            return
        }

        if (!me.isCurrent(ctx)) {
            focused = me.activeSubMenu?.containsFocus ? me.activeSubMenu : me.containsFocus ? me : null;
            me.unmount();

            if (focused) {
                me.control?.focus({preventScroll: true, restoreFrom: focused.id})
            }

            return
        }

        rows          = me.getActionItems(ctx);
        sub           = me.activeSubMenu;
        openKey       = sub && me.getItemRecordId(sub.align.target);
        me.store.data = rows;

        if (sub) {
            parent = me.store.get(openKey);

            if (parent?.items?.length) {
                sub.store.data = parent.items
            } else {
                focused = sub.containsFocus;
                me.hideSubMenu(false);

                if (focused) {
                    me.focus()
                }
            }
        }
    }

    /**
     * @summary Refreshes a cached chooser before reopening it.
     * @param {String}  nodeId       Parent menu item DOM node id
     * @param {Object}  record       Parent menu item record
     * @param {Boolean} [focus=true] True to focus the opened submenu
     */
    showSubMenu(nodeId, record, focus=true) {
        let me  = this,
            sub = me.getSubMenu(record);

        if (sub && sub !== me.activeSubMenu) {
            sub.store.data = record.items
        }

        super.showSubMenu(nodeId, record, focus)
    }

    /**
     * @summary Sorts through the current header and Store.
     * @param {Object}                 ctx        Command invocation payload
     * @param {Neo.grid.header.Button} ctx.button Invoking header button
     */
    sortAscending({button}) {
        button.isSorted = 'ASC'
    }

    /**
     * @summary Sorts through the current header and Store.
     * @param {Object}                 ctx        Command invocation payload
     * @param {Neo.grid.header.Button} ctx.button Invoking header button
     */
    sortDescending({button}) {
        button.isSorted = 'DESC'
    }
}

Catalog.registerDefaults(HeaderMenu.i18n, 'Neo.grid.header.Menu');
export default Neo.setupClass(HeaderMenu);
