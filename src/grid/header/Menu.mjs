import Button   from '../../button/Base.mjs';
import Catalog  from '../../localization/Catalog.mjs';
import MenuList from '../../menu/List.mjs';

/**
 * @summary One Grid's floating command menu and its persistent Columns button.
 * The invoking header supplies field context; the toolbar button opens the chooser directly.
 * Each write to {@link #actions} overlays the subclass's defaults afresh.
 * @example
 *     headerMenu: {actions: {
 *         columns: {weight: 5}, sortDesc: null,
 *         exportRows: {text: 'Export rows', weight: 60, handler: 'onExportRows'}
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
        sortAsc     : {weight: 10, columnOnly: true, handler: 'sortAscending'},
        sortDesc    : {weight: 20, columnOnly: true, handler: 'sortDescending'},
        filterValues: {weight: 30, columnOnly: true, handler: 'openValuePicker'},
        columns     : {weight: 40},
        clearFilters: {weight: 50}
    }

    /**
     * @member {Object} i18n English labels and translator context for Grid commands.
     * @static
     */
    static i18n = {
        'neo.grid.headerMenu.clearFilter' : {default: 'Clear {column} filter', params: ['column'], context: 'Remove a hidden column’s header filters'},
        'neo.grid.headerMenu.columns'     : {default: 'Columns', context: 'Show or hide fields in this grid'},
        'neo.grid.headerMenu.filterValues': {default: 'Filter values…', context: 'Open the existing value picker for this field'},
        'neo.grid.headerMenu.sortAsc'     : {default: 'Sort ascending', context: 'Sort this column in ascending order'},
        'neo.grid.headerMenu.sortDesc'    : {default: 'Sort descending', context: 'Sort this column in descending order'}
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
         */
        cls: ['neo-grid-header-commands'],
        /** @member {String} displayField='text' */
        displayField: 'text',
        /** @member {Boolean} floating=true */
        floating: true,
        /** @member {Boolean} hidden=true */
        hidden: true,
        /** @member {Boolean} keepFocusIndex=true */
        keepFocusIndex: true,
        /** @member {Boolean} localized=true */
        localized: true,
        /** @member {Boolean} useInternalId=false */
        useInternalId: false
    }

    /** @member {Neo.button.Base|null} control Persistent view-level trigger. */
    control = null
    /**
     * @member {Object|null} invocation The live column, button and Store for this opening.
     * @protected
     */
    invocation = null
    /**
     * @member {Number} opening Distinguishes DOM rows from earlier invocations.
     * @protected
     */
    opening = 0

    /** @summary Reprojects the open menu when a direct write or a provider binding replaces its overrides. */
    afterSetActions() {
        this.refresh()
    }

    /**
     * @summary Syncs the view-level trigger with the actual floating lifecycle.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);
        if (!value) this.invocation = null;
        this.control?.changeVdomRootKey('aria-expanded', String(Boolean(value && !this.invocation?.button)))
    }

    /**
     * @summary Whether the current header still belongs to the same field and opts into this menu.
     * @param {Object} ctx
     * @returns {Boolean}
     */
    isCurrent(ctx) {
        const grid = this.parent, {button, column} = ctx;
        return this.invocation === ctx && grid.store === ctx.store && (!button ||
            !button.isDestroyed && button.dataField === ctx.field && column.headerMenu !== false && grid.columns.get(ctx.field) === column &&
            grid.getButton(button.dataField) === button)
    }

    /**
     * @summary Shows the same chooser beside search chrome, or above the Grid when search is absent.
     * @param {Neo.container.Base} host
     */
    placeControl(host) {
        const me    = this, grid = me.parent,
              index = host === grid ? host.items.indexOf(grid.ariaWrapper) : host.items.length;
        if (!me.control) {
            me.control = host.insert(index, {
                module : Button, cls: ['neo-grid-columns-control'], flex: 'none', iconCls: 'fa-solid fa-table-columns',
                text   : me.t('neo.grid.headerMenu.columns'), ui: 'ghost',
                handler: () => me.invocation && !me.invocation.button && !me.hidden ? me.unmount() : me.openFor(),
                vdom   : {'aria-haspopup': 'menu', 'aria-expanded': 'false'}
            })
        } else if (me.control.parent !== host) {
            host.insert(index, me.control)
        }
    }

    /**
     * @summary Opens on a header, or directly on the persistent Columns control.
     * @param {Neo.grid.header.Button|null} [button=null]
     */
    openFor(button=null) {
        const me     = this, grid = me.parent, column = button && grid.columns.get(button.dataField),
              anchor = button || me.control;
        if (!anchor || anchor.isDestroyed || button && (!column || column.headerMenu === false)) return;
        if (!me.hidden && me.invocation?.button === button) return;
        for (const toolbar of grid.headerWrapper.getToolbars()) {
            for (const item of toolbar.items) item.getPlugin('plugin-grid-header-menu')?.close(false)
        }
        me.destroySubMenus();
        me.opening++;
        me.invocation = {button, column, field: column?.dataField, store: grid.store};
        const rtl = (grid.dir || me.getLocaleProvider()?.getEffectiveDir()) === 'rtl';
        me.set({
            theme: grid.getTheme(),
            dir  : grid.dir,
            align: {edgeAlign: (button ? rtl : !rtl) ? 't100-b100' : 't0-b0', axisLock: true,
                constrainTo: 'document.body', target: anchor.id}
        });
        me.control?.changeVdomRootKey('aria-expanded', String(!button));
        me.changeVdomRootKey('aria-label', button?.text || me.t('neo.grid.headerMenu.columns'));
        me.refresh();
        if (me.hidden) me.hidden = false;
        else me.alignTo()
    }

    /**
     * @summary Builds the checked inventory using the Grid's retained column instances.
     * @param {Object} ctx
     * @returns {Object[]}
     */
    getColumnItems(ctx) {
        const me = this, {columns} = me.parent;
        return columns.items.map(column => ({
            id     : `${me.opening}-field-${column.id}`, text: column.text || column.dataField,
            checked: !column.hidden, disabled: !column.hideable || !column.hidden && !columns.canHide(column),
            handler(record) {
                const level = ctx.button ? me.activeSubMenu : me;
                if (level?.store.get(record.id) === record && me.isCurrent(ctx) && columns.get(column.dataField) === column) {
                    column.hidden = !record.checked
                }
            }
        }))
    }

    /**
     * @summary Lists active header filters that have lost their own header. Application filters keep their owner.
     * @param {Object} ctx
     * @returns {Object[]}
     */
    getClearItems(ctx) {
        const me = this, {store} = ctx;
        return me.parent.columns.items.filter(col => col.hidden && me.parent.isColumnFiltered(col.dataField)).map(column => {
            const filters = ['header-inline', 'header-picker'].map(role => store.getFilter(column.dataField, role)).filter(f => f?.effective);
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
     * @summary Resolves keyed class defaults and the current set of overrides into ordered menu records.
     * @param {Object} ctx
     * @returns {Object[]}
     */
    getActionItems(ctx) {
        const me   = this, defaults = me.constructor.defaultActions, overrides = me.actions || {},
              keys = new Set([...Object.keys(defaults), ...Object.keys(overrides)]);
        const commands = [...keys].filter(key => overrides[key] === undefined ? defaults[key] : overrides[key])
            .map(key => ({...defaults[key], ...overrides[key], key}))
            .sort((a, b) => (a.weight ?? 0) - (b.weight ?? 0))
            .flatMap(action => me.createActionItems(action, ctx));
        return ctx.button ? commands : [...me.getColumnItems(ctx), ...commands]
    }

    /**
     * @summary Projects one action for this invocation. A subclass can supply child records for a domain-specific submenu.
     * @param {Object} action The merged definition, including its key
     * @param {Object} ctx The live invocation, accepted by {@link #isCurrent}
     * @returns {Object[]}
     */
    createActionItems({key, text, iconCls, columnOnly, handler, disabled}, ctx) {
        const me = this, {button, column} = ctx, id = `${me.opening}-action-${key}`;
        if (columnOnly && !column || key === 'columns' && !button) return [];
        if ((key === 'sortAsc' || key === 'sortDesc') && !button?.sortable) return [];
        if (key === 'filterValues' && !button?.getPlugin('plugin-grid-header-menu')) return [];
        if (key === 'clearFilters') return me.getClearItems(ctx);

        const row = {id, iconCls, text: text ?? me.t('neo.grid.headerMenu.' + key),
            disabled: typeof disabled === 'function' ? disabled({grid: me.parent, column, button}) : disabled};
        if (key === 'columns') row.items = me.getColumnItems(ctx);
        else row.handler = record => {
            if (me.isCurrent(ctx) && me.store.get(id) === record) {
                me.callback(handler, me, [{grid: me.parent, menu: me, button, column, record}])
            }
        };
        return [row]
    }

    /**
     * @summary Returns keyboard focus to the invoking header or the surviving Columns control.
     * @returns {Neo.button.Base|null}
     */
    getFocusReturnTarget() {
        const ctx = this.invocation;
        return ctx?.button && this.isCurrent(ctx) ? ctx.button : this.control
    }

    /** @summary Reuses visible row IDs when open settings change and retires a vanished invoking header. */
    refresh() {
        const me = this, ctx = me.invocation;
        if (!ctx) return;
        if (!me.isCurrent(ctx)) {
            const focused = me.activeSubMenu?.containsFocus ? me.activeSubMenu : me.containsFocus ? me : null;
            me.unmount();
            if (focused) me.control?.focus({preventScroll: true, restoreFrom: focused.id});
            return
        }
        const rows    = me.getActionItems(ctx), sub = me.activeSubMenu,
              openKey = sub && me.getItemRecordId(sub.align.target);
        me.store.data = rows;
        if (sub) {
            const parent = me.store.get(openKey);
            if (parent?.items?.length) sub.store.data = parent.items;
            else {
                const focused = sub.containsFocus;
                me.hideSubMenu(false);
                if (focused) me.focus()
            }
        }
    }

    /**
     * @summary Opens checked rows using stable IDs and a scrollable viewport even for a wide Grid.
     * @param {Object} record
     * @returns {Object}
     */
    getSubMenuData(record) {
        const rtl = (this.dir || this.getLocaleProvider()?.getEffectiveDir()) === 'rtl';
        return {...super.getSubMenuData(record), cls: ['neo-grid-column-choices'], keepFocusIndex: true, useInternalId: false,
            ...(rtl && {dir: 'rtl', align: {target: this.getItemId(this.getRecordId(record)), edgeAlign: 'r0-l0',
                axisLock: true, targetMargin: this.subMenuGap}})}
    }

    /**
     * @summary Refreshes a cached chooser before reopening it.
     * @param {String} nodeId
     * @param {Object} record
     * @param {Boolean} [focus=true]
     */
    showSubMenu(nodeId, record, focus=true) {
        const sub = this.getSubMenu(record);
        if (sub && sub !== this.activeSubMenu) sub.store.data = record.items;
        super.showSubMenu(nodeId, record, focus)
    }

    /**
     * @summary Delegates filtering to this header's existing picker.
     * @param {Object} ctx
     */
    openValuePicker({button}) {
        button.getPlugin('plugin-grid-header-menu')?.open()
    }

    /**
     * @summary Sorts through the current header and Store.
     * @param {Object} ctx
     */
    sortAscending({button}) {
        button.isSorted = 'ASC'
    }

    /**
     * @summary Sorts through the current header and Store.
     * @param {Object} ctx
     */
    sortDescending({button}) {
        button.isSorted = 'DESC'
    }

    /**
     * @summary Refreshes translated rows and the persistent label in place.
     * @param {Object} payload
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);
        if (this.control) this.control.text = this.t('neo.grid.headerMenu.columns');
        this.refresh()
    }

    /**
     * @summary Releases the persistent trigger together with the menu.
     * @param {...*} args
     */
    destroy(...args) {
        this.invocation = null;
        this.control?.parent?.remove(this.control);
        this.control = null;
        super.destroy(...args)
    }
}

Catalog.registerDefaults(HeaderMenu.i18n, 'Neo.grid.header.Menu');
export default Neo.setupClass(HeaderMenu);
