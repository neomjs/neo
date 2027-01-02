import BaseContainer   from '../container/Base.mjs';
import ClassSystemUtil from '../util/ClassSystem.mjs';
import CssUtil         from '../util/Css.mjs';
import NeoArray        from '../util/Array.mjs';
import Store           from '../data/Store.mjs';
import TableBody       from './Body.mjs';
import VNodeUtil       from '../util/VNode.mjs';
import * as header     from './header/_export.mjs';

/**
 * @summary Coordinates a table's columns, body and store updates.
 *
 * Whole-record bulk edits are forwarded to the store as one row batch.
 * @class Neo.table.Container
 * @extends Neo.container.Base
 */
class Container extends BaseContainer {
    static config = {
        /**
         * @member {String} className='Neo.table.Container'
         * @protected
         */
        className: 'Neo.table.Container',
        /**
         * @member {String} ntype='table-container'
         * @protected
         */
        ntype: 'table-container',
        /**
         * @member {String[]} baseCls=['neo-table-container']
         */
        baseCls: ['neo-table-container'],
        /**
         * Configs for Neo.table.Body
         * @member {Object|null} [bodyConfig=null]
         */
        bodyConfig: null,
        /**
         * @member {String|null} bodyId_=null
         * @protected
         * @reactive
         */
        bodyId_: null,
        /**
         * true uses table.plugin.CellEditing
         * @member {Boolean} cellEditing_=false
         * @reactive
         */
        cellEditing_: false,
        /**
         * Default configs for each column
         * @member {Object} columnDefaults=null
         */
        columnDefaults: null,
        /**
         * One entry for each column, with the configs of its {@link Neo.table.header.Button}: `dataField`, `text`,
         * `width`, `cellAlign`, `renderer` and more.
         * @member {Object[]} columns_=[]
         * @reactive
         */
        columns_: [],
        /**
         * Width in px of the left docked columns, set by {@link Neo.table.Body#createRow} with the first row
         * @member {Number|null} dockLeftMargin_=null
         * @protected
         * @reactive
         */
        dockLeftMargin_: null,
        /**
         * Width in px of the right docked columns, set by {@link Neo.table.Body#createRow} with the first row
         * @member {Number|null} dockRightMargin_=null
         * @protected
         * @reactive
         */
        dockRightMargin_: null,
        /**
         * Configs for Neo.table.header.Toolbar
         * @member {Object|null} [headerToolbarConfig=null]
         */
        headerToolbarConfig: null,
        /**
         * @member {String|null} headerToolbarId_=null
         * @reactive
         */
        headerToolbarId_: null,
        /**
         * @member {Array|null} items=null
         * @protected
         * @reactive
         */
        items: null,
        /**
         * @member {String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * True shows an input in each column header, which filters the rows by that column
         * @member {Boolean} showHeaderFilters_=false
         * @reactive
         */
        showHeaderFilters_: false,
        /**
         * True lets a click on a column header sort the rows by that column
         * @member {Boolean} sortable_=true
         * @reactive
         */
        sortable_: true,
        /**
         * @member {Neo.data.Store} store_=null
         * @reactive
         */
        store_: null,
        /**
         * todo: only works for chrome & safari -> add a check
         * @member {Boolean} useCustomScrollbars_=true
         * @reactive
         */
        useCustomScrollbars_: true,
        /**
         * @member {Boolean} useInternalId_=true
         * @reactive
         */
        useInternalId_: true,
        /**
         * @member {Object} _vdom={cls:['neo-table-wrapper'],cn:[{tag:'table',cn:[]}]}
         */
        _vdom:
        {cls: ['neo-table-wrapper'], cn: [
            {tag: 'table', cn: []}
        ]}
    }

    /**
     * True from beforeSetStore() to afterSetStore() when the incoming store is one this table builds.
     * @member {Boolean} #buildsStore=false
     * @private
     */
    #buildsStore = false
    /**
     * The full rule text last inserted by {@link #applyCustomScrollbarsCss}, so unchanged margins skip the stylesheet.
     * @member {String|null} #customScrollbarCss=null
     * @private
     */
    #customScrollbarCss = null
    /**
     * Selector texts inserted into the dynamic stylesheet by {@link #applyCustomScrollbarsCss}, tracked for teardown.
     * @member {String[]|null} #customScrollbarRules=null
     * @private
     */
    #customScrollbarRules = null
    /**
     * The store this table built from a config or class: destroyed with the table or when another store replaces it.
     * @member {Neo.data.Store|null} #ownedStore=null
     * @private
     */
    #ownedStore = null

    /**
     * Convenience method to access the Neo.table.Body
     * @returns {Neo.table.Body|null}
     */
    get body() {
        return Neo.getComponent(this.bodyId) || Neo.get(this.bodyId)
    }

    /**
     * Convenience method to access the Neo.table.header.Toolbar
     * @returns {Neo.table.header.Toolbar|null}
     */
    get headerToolbar() {
        return Neo.getComponent(this.headerToolbarId) || Neo.get(this.headerToolbarId)
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.bodyId          = Neo.getId('table-body');
        me.headerToolbarId = Neo.getId('table-header-toolbar');

        me.items = [{
            module           : header.Toolbar,
            id               : me.headerToolbarId,
            showHeaderFilters: me.showHeaderFilters,
            sortable         : me.sortable,
            ...me.headerToolbarConfig
        }, {
            module       : TableBody,
            containerId  : me.id,
            id           : me.bodyId,
            store        : me.store,
            useInternalId: me.useInternalId,
            ...me.bodyConfig
        }];

        me.vdom.id = me.getWrapperId();

        me.createColumns(me.columns)
    }

    /**
     * @summary Lazily attaches `table.plugin.CellEditing` when enabled, guarding post-destroy or stale toggles, and destroys it when disabled.
     * @param {Boolean} value    The new cellEditing state
     * @param {Boolean} oldValue The previous cellEditing state
     * @protected
     */
    afterSetCellEditing(value, oldValue) {
        let me     = this,
            plugin = me.getPlugin('plugin-table-cell-editing');

        if (value) {
            if (!plugin) {
                import('./plugin/CellEditing.mjs').then(module => {
                    if (me.isDestroying || me.isDestroyed || !me.cellEditing || me.getPlugin('plugin-table-cell-editing')) {
                        return
                    }

                    let plugins = me.plugins || [];

                    plugins.push({
                        module  : module.default,
                        appName : me.appName,
                        windowId: me.windowId
                    });

                    me.plugins = plugins
                })
            }
        } else if (oldValue && plugin) {
            plugin.destroy()
        }
    }

    /**
     * @summary Rebuilds the header toolbar and body rows on runtime column updates, destroying replaced header items first.
     * @param {Object[]|null} value    The new column definitions
     * @param {Object[]|null} oldValue The previous column definitions
     * @protected
     */
    afterSetColumns(value, oldValue) {
        if (oldValue !== undefined) {
            let me              = this,
                {headerToolbar} = me,
                nextColumns     = value || [];

            if (headerToolbar) {
                let retired = {};

                for (let item of headerToolbar.items || []) {
                    if (item instanceof Neo.core.Base && !nextColumns.includes(item)) {
                        retired[item.id] = item.vnode;
                        item.destroy(false, true)
                    }
                }

                headerToolbar.vnode && VNodeUtil.unlinkRetiredReferences(headerToolbar.vnode, retired);
                headerToolbar._items = nextColumns;
                headerToolbar.createItems()
            }

            me.body?.store && me.body.createViewData()
        }
    }

    /**
     * @summary Re-syncs the custom scrollbar track rule once the body reports a new left dock width.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetDockLeftMargin(value, oldValue) {
        oldValue !== undefined && this.applyCustomScrollbarsCss()
    }

    /**
     * @summary Re-syncs the custom scrollbar track rule once the body reports a new right dock width.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetDockRightMargin(value, oldValue) {
        oldValue !== undefined && this.applyCustomScrollbarsCss()
    }

    /**
     * Triggered after the showHeaderFilters config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowHeaderFilters(value, oldValue) {
        if (oldValue !== undefined) {
            this.headerToolbar.showHeaderFilters = value
        }
    }

    /**
     * Triggered after the sortable config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetSortable(value, oldValue) {
        if (oldValue !== undefined) {
            this.headerToolbar.sortable = value
        }
    }

    /**
     * @summary Rebinds container and body store listeners and destroys any previously table-owned store that was replaced.
     * @param {Neo.data.Store|null} value    The new store instance
     * @param {Neo.data.Store|null} oldValue The previous store instance
     * @protected
     */
    afterSetStore(value, oldValue) {
        let me        = this,
            listeners = {
                filter: me.onStoreFilter,
                load  : me.onStoreLoad,
                scope : me
            };

        value   ?.on({...listeners});
        oldValue?.un({...listeners});

        // in case we dynamically change the store, the body needs to get the new reference
        if (me.body) {
            me.body.store = value
        }

        if (oldValue && oldValue === me.#ownedStore && oldValue !== value && !oldValue.isDestroyed) {
            oldValue.destroy()
        }

        me.#ownedStore  = me.#buildsStore ? value : null;
        me.#buildsStore = false
    }

    /**
     * @summary Toggles the custom scrollbar wrapper class symmetrically, removing or restoring inserted CSS rules.
     * @param {Boolean} value    The new useCustomScrollbars flag
     * @param {Boolean} oldValue The previous useCustomScrollbars flag
     * @protected
     */
    afterSetUseCustomScrollbars(value, oldValue) {
        let me = this;

        me.vdom.cls = NeoArray.toggle(me.vdom.cls || [], 'neo-use-custom-scrollbar', value === true);

        if (oldValue !== undefined) {
            me.applyCustomScrollbarsCss();
            me.update()
        }
    }

    /**
     * Triggered after the useInternalId config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetUseInternalId(value, oldValue) {
        if (oldValue !== undefined && this.body) {
            this.body.useInternalId = value
        }
    }

    /**
     * @summary Syncs the wrapper-scoped horizontal scrollbar track margin rule with the docked column widths and
     * `useCustomScrollbars`, replacing a changed rule and tracking its selector for teardown.
     * @protected
     */
    applyCustomScrollbarsCss() {
        let me                                = this,
            {dockLeftMargin, dockRightMargin} = me,
            selector                          = `#${me.getWrapperId()}::-webkit-scrollbar-track:horizontal`,
            declarations                      = [],
            css                               = null;

        if (me.useCustomScrollbars) {
            dockLeftMargin  && declarations.push(`margin-left: ${dockLeftMargin}px;`);
            dockRightMargin && declarations.push(`margin-right: ${dockRightMargin}px;`)
        }

        if (declarations.length > 0) {
            css = `${selector} {${declarations.join(' ')}}`
        }

        if (css === me.#customScrollbarCss) {
            return
        }

        if (me.#customScrollbarRules) {
            CssUtil.deleteRules(me.windowId, me.#customScrollbarRules);
            me.#customScrollbarRules = null
        }

        if (css) {
            CssUtil.insertRules(me.windowId, [css]);
            me.#customScrollbarRules = [selector]
        }

        me.#customScrollbarCss = css
    }

    /**
     * Triggered before the bodyId config gets changed.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetBodyId(value, oldValue) {
        return value || oldValue
    }

    /**
     * Triggered before the columns config gets changed.
     * @param {Object[]} value
     * @param {Object[]} oldValue
     * @protected
     */
    beforeSetColumns(value, oldValue) {
        if (this.configsApplied) {
            return this.createColumns(value)
        }

        return value
    }

    /**
     * Triggered before the headerToolbarId config gets changed.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetHeaderToolbarId(value, oldValue) {
        return value || oldValue
    }

    /**
     * @summary Normalizes store configs/classes into `Neo.data.Store` instances and records ownership when built by this table.
     * @param {Object|Neo.data.Store|null} value    Incoming store config, class, instance, or null
     * @param {Neo.data.Store|null}        oldValue Previously bound store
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
     * @summary Updates existing rows through one store batch, leaving Turbo Mode rows unhydrated.
     * Body updates follow the store's `rowsChange` event. Key, undeclared and calculated fields are ignored.
     * @param {Object[]} records
     */
    bulkUpdateRecords(records) {
        this.store.updateRecords(records)
    }

    /**
     * @param {Object[]} columns
     * @returns {*}
     */
    createColumns(columns) {
        let me               = this,
            {columnDefaults} = me,
            sorters          = me.store?.sorters,
            renderer;

        if (!columns || !columns.length) {
            Neo.logError('Attempting to create a table.Container without defined columns', me.id);
        }

        columns?.forEach(column => {
            renderer = column.renderer;

            columnDefaults && Neo.assignDefaults(column, columnDefaults);

            if (column.dock && !column.width) {
                Neo.logError('Attempting to create a docked column without a defined width', column, me.id);
            }

            if (renderer && Neo.isString(renderer) && me[renderer]) {
                column.renderer = me[renderer]
            }

            if (sorters?.[0]) {
                if (column.dataField === sorters[0].property) {
                    column.isSorted = sorters[0].direction
                }
            }

            column.listeners = {
                sort : me.onSortColumn,
                scope: me
            }
        });

        if (me.items?.[0] && !(me.items[0] instanceof Neo.core.Base)) {
            me.items[0].items = columns
        }

        return columns
    }

    /**
     * @summary Detaches store listeners, removes inserted custom scrollbar CSS rules, destroys child items, and tears down any table-owned store.
     * @param {...*} args Arguments forwarded to `super.destroy`
     */
    destroy(...args) {
        let me         = this,
            ownedStore = me.#ownedStore;

        me.#ownedStore = null;

        me.store?.un({
            filter: me.onStoreFilter,
            load  : me.onStoreLoad,
            scope : me
        });

        if (me.#customScrollbarRules?.length > 0) {
            CssUtil.deleteRules(me.windowId, me.#customScrollbarRules);
            me.#customScrollbarRules = null
        }

        super.destroy(...args);

        if (ownedStore && !ownedStore.isDestroyed) {
            ownedStore.destroy()
        }
    }

    /**
     * @returns {Object[]} The new vdom items root
     */
    getVdomItemsRoot() {
        return this.vdom.cn[0]
    }

    /**
     * @override
     * @returns {*}
     */
    getVdomRoot() {
        return this.vdom.cn[0]
    }

    /**
     * @override
     * @returns {Neo.vdom.VNode}
     */
    getVnodeRoot() {
        return this.vnode.childNodes[0]
    }

    /**
     * @returns {String}
     */
    getWrapperId() {
        return `${this.id}__wrapper`
    }

    /**
     * @summary Sorts the store. The body re-renders off the store's own `load` event, not from here.
     *
     * `me.store.sort()` runs synchronously into {@link Neo.data.Store#onCollectionSort}, which re-fires the
     * sort as a `load` — and `table.Body` binds that event itself (`Body#afterSetStore`). So the body has
     * already re-rendered by the time this method returns. Calling `me.body.onStoreLoad()` here as well ran
     * the full row rebuild a second time on every column-header sort. `grid.Container#onSortColumn` never
     * made that call, which is what showed the event path is sufficient on its own.
     *
     * @param {Object} opts
     * @param {String} opts.direction
     * @param {String} opts.property
     * @protected
     */
    onSortColumn(opts) {
        let me = this;

        me.store.sort(opts);
        me.removeSortingCss(opts.property)
    }

    /**
     *
     */
    onStoreFilter() {
        this.onStoreLoad()
    }

    /**
     * @protected
     */
    onStoreLoad() {
        if (this.store.sorters?.length < 1) {
            this.removeSortingCss()
        }
    }

    /**
     * @param {String} dataField
     * @protected
     */
    removeSortingCss(dataField) {
        this.headerToolbar.items.forEach(column => {
            if (column.dataField !== dataField) {
                column.removeSortingCss()
            }
        })
    }
}

/**
 * Fires when a cell gets clicked.
 * @event cellClick
 * @param {Object}          data
 * @param {Neo.table.Body}  data.body      The body that drew the cell
 * @param {Object}          data.data      The data of the DOM event
 * @param {String}          data.dataField The `dataField` of the column
 * @param {Neo.data.Record} data.record    The record of the row
 */

/**
 * Fires when a cell gets double-clicked.
 * @event cellDoubleClick
 * @param {Object}          data
 * @param {Neo.table.Body}  data.body      The body that drew the cell
 * @param {Object}          data.data      The data of the DOM event
 * @param {String}          data.dataField The `dataField` of the column
 * @param {Neo.data.Record} data.record    The record of the row
 */

/**
 * Fires when a row gets clicked.
 * @event rowClick
 * @param {Object}          data
 * @param {Neo.table.Body}  data.body      The body that drew the row
 * @param {Object}          data.data      The data of the DOM event
 * @param {Neo.data.Record} data.record    The record of the row
 */

/**
 * Fires when a row gets double-clicked.
 * @event rowDoubleClick
 * @param {Object}          data
 * @param {Neo.table.Body}  data.body      The body that drew the row
 * @param {Object}          data.data      The data of the DOM event
 * @param {Neo.data.Record} data.record    The record of the row
 */

/**
 * Fires for each selected row the table draws, so again with every new drawing. To hear a selection once, listen to
 * {@link Neo.selection.Model} and its `selectionChange` instead.
 * @event select
 * @param {Object}          data
 * @param {Neo.data.Record} data.record
 */

export default Neo.setupClass(Container);
