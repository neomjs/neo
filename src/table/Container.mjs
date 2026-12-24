import BaseContainer   from '../container/Base.mjs';
import ClassSystemUtil from '../util/ClassSystem.mjs';
import CssUtil         from '../util/Css.mjs';
import NeoArray        from '../util/Array.mjs';
import Store           from '../data/Store.mjs';
import TableBody       from './Body.mjs';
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
         * @member {Boolean} scrollbarsCssApplied=false
         * @protected
         */
        scrollbarsCssApplied: false,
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
     * Triggered after the cellEditing config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetCellEditing(value, oldValue) {
        if (value) {
            import('./plugin/CellEditing.mjs').then(module => {
                let me        = this,
                    {appName} = me,
                    plugins   = me.plugins || [];

                plugins.push({
                    module: module.default,
                    appName
                });

                me.plugins = plugins
            })
        }
    }

    /**
     * Triggered after the columns config got changed
     * @param {Object[]|null} value
     * @param {Object[]|null} oldValue
     * @protected
     */
    afterSetColumns(value, oldValue) {
        if (Array.isArray(oldValue) && oldValue.length > 0) {
            let me              = this,
                {headerToolbar} = me;

            if (headerToolbar) {
                headerToolbar.items = value;
                headerToolbar.createItems()
            }

            me.body?.createViewData()
        }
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
     * Triggered after the store config got changed
     * @param {Number} value
     * @param {Number} oldValue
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
    }

    /**
     * Triggered after the useCustomScrollbars config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetUseCustomScrollbars(value, oldValue) {
        if (value === true) {
            this.vdom.cls = NeoArray.union(this.vdom.cls, ['neo-use-custom-scrollbar'])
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
     * @protected
     */
    applyCustomScrollbarsCss() {
        let me       = this,
            id       = me.getWrapperId(),
            cssRules = [];

        if (me.dockLeftMargin) {
            cssRules.push('#' + id + '::-webkit-scrollbar-track:horizontal {margin-left: ' + me.dockLeftMargin + 'px;}')
        }

        if (me.dockRightMargin) {
            cssRules.push('#' + id + '::-webkit-scrollbar-track:horizontal {margin-right: ' + me.dockRightMargin + 'px;}')
        }

        if (cssRules.length > 0) {
            CssUtil.insertRules(me.windowId, cssRules)
        }

        me.scrollbarsCssApplied = true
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
     * Triggered before the store config gets changed.
     * @param {Object|Neo.data.Store|null} value
     * @param {Neo.data.Store}             oldValue
     * @protected
     */
    beforeSetStore(value, oldValue) {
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

        columns.forEach(column => {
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

        me.items[0].items = columns;

        return columns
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
        let me = this;

        if (me.useCustomScrollbars && me.scrollbarsCssApplied === false) {
            me.applyCustomScrollbarsCss()
        }

        if (me.store.sorters?.length < 1) {
            me.removeSortingCss()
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
