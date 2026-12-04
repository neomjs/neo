import BaseContainer       from '../container/Base.mjs';
import ClassSystemUtil     from '../util/ClassSystem.mjs';
import Collection          from '../collection/Base.mjs';
import ScrollManager       from './ScrollManager.mjs';
import Store               from '../data/Store.mjs';
import FooterToolbar       from './footer/Toolbar.mjs';
import SearchToolbar       from './SearchToolbar.mjs';
import HorizontalScrollbar from './HorizontalScrollbar.mjs';
import VerticalScrollbar   from './VerticalScrollbar.mjs';
import View                from './View.mjs';
import * as column         from './column/_export.mjs';
import * as header         from './header/_export.mjs';
import {isDescriptor}      from '../core/ConfigSymbols.mjs';

const
    BODY_OWNED_KEYS   = new Set(['appName', 'flex', 'gridContainer', 'id', 'module', 'parentId', 'reference', 'region', 'rowHeight', 'store', 'stripedRows', 'theme', 'useInternalId', 'windowId']),
    HEADER_OWNED_KEYS = new Set(['appName', 'flex', 'gridContainer', 'id', 'items', 'layoutLock', 'module', 'parentId', 'reference', 'theme', 'windowId']);

/**
 * @summary The main entry point for creating Data Grids in Neo.mjs.
 *
 * `Neo.grid.Container` orchestrates the entire Grid component. It uses a composite architecture consisting of:
 * 1.  `headerToolbar` ({@link Neo.grid.header.Toolbar}): Manages column headers, sorting, and filtering UI.
 * 2.  `body` ({@link Neo.grid.Body}): The scrollable area containing the data rows.
 *
 * Key features include:
 * -   **Virtual Scrolling:** Only renders visible rows and columns (plus a small buffer) for high performance with large datasets.
 * -   **Store Integration:** Binds directly to a {@link Neo.data.Store} for data management, sorting, and filtering.
 * -   **Column Management:** Supports various column types (text, component, widget) via the `columns` config.
 * -   **Multi-Threaded:** Logic runs in the App Worker, ensuring the UI stays responsive.
 *
 * @class Neo.grid.Container
 * @extends Neo.container.Base
 * @see Neo.grid.Body
 * @see Neo.grid.Row
 * @see Neo.data.Store
 */
class GridContainer extends BaseContainer {
    /**
     * Built-in column `type` map; external column classes can be passed via a column config's `module`.
     * @member {Object} columnTypes
     * @protected
     * @static
     */
    static columnTypes = {
        animatedChange  : column.AnimatedChange,
        animatedCurrency: column.AnimatedCurrency,
        column          : column.Base,
        component       : column.Component,
        countryFlag     : column.CountryFlag,
        currency        : column.Currency,
        githubOrgs      : column.GitHubOrgs,
        githubUser      : column.GitHubUser,
        icon            : column.Icon,
        iconLink        : column.IconLink,
        index           : column.Index,
        linkedin        : column.LinkedIn,
        progress        : column.Progress,
        sparkline       : column.Sparkline,
        tree            : column.Tree
    }
    /**
     * @member {Object} delayable
     * @protected
     * @static
     */
    static delayable = {
        onResize: {type: 'buffer', timer: 300}
    }

    static config = {
        /**
         * @member {String} className='Neo.grid.Container'
         * @protected
         */
        className: 'Neo.grid.Container',
        /**
         * @member {String} ntype='grid-container'
         * @protected
         */
        ntype: 'grid-container',
        /**
         * The inner container that owns the ARIA `grid` (or `treegrid`) role and wraps {@link #headerWrapper}
         * and {@link #view}, keeping optional chrome such as {@link #searchToolbar} outside the ARIA grid.
         * @member {Neo.container.Base|null} ariaWrapper=null
         * @protected
         */
        ariaWrapper: null,
        /**
         * @member {String[]} baseCls=['neo-grid-container']
         * @protected
         */
        baseCls: ['neo-grid-container'],
        /**
         * Config object (or Body class shorthand) for every {@link Neo.grid.Body} region created by {@link #view}.
         * Reading `grid.body` returns the live center body; writing an object on a live grid merges into all bodies.
         * @member {Object|Function|null} [body_={[isDescriptor]: true, merge: 'deep', value: null}]
         * @reactive
         */
        body_: {
            [isDescriptor]: true,
            merge         : (defaultValue, instanceValue) => GridContainer.mergeModuleConfig(defaultValue, instanceValue),
            value         : null
        },
        /**
         * true uses grid.plugin.CellEditing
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
         * Enables value-filter menus for columns without their own override.
         * @member {Boolean} columnMenu_=false
         * @reactive
         */
        columnMenu_: false,
        /**
         * Column configs choosing their class by `module` (any `Neo.grid.column.Base` subclass) or `type` (from `columnTypes`).
         *
         * An entry with its own `columns` array is a header group, e.g.
         * `{text: 'Q1', columns: [{dataField: 'jan'}, {dataField: 'feb'}, {dataField: 'mar'}]}`: its columns join the
         * grid in place, in order, under one header cell that reads `text`. A group's `locked` applies to all of its
         * columns, so a group never spans two regions. One group level renders: a group inside a group adds its
         * columns to the outer one.
         * @member {Object[]} columns_=[]
         * @reactive
         */
        columns_: [],
        /**
         * Opt-in content-sized rows: each row gets its own height, and the view positions rows through one
         * {@link Neo.grid.RowGeometry} instead of `index × rowHeight`. `rowHeight` becomes the estimate for rows
         * whose height is not known yet. Off by default: a fixed-height grid is unchanged.
         * @member {Boolean} contentSizedRows_=false
         * @reactive
         */
        contentSizedRows_: false,
        /**
         * Configs for Neo.toolbar.Base
         * @member {Object|null} [footerToolbar_={[isDescriptor]:true,merge:'deep',value:null}]
         * @reactive
         */
        footerToolbar_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Optional record search and filter summary above the headers. Null preserves the ordinary grid.
         * A replacement toolbar module must implement syncFromStore().
         * @member {Object|Neo.toolbar.Base|null} searchToolbar_=null
         * @reactive
         */
        searchToolbar_: {[isDescriptor]: true, merge: 'deep', value: null},
        /**
         * Config object (or Toolbar class shorthand) for every {@link Neo.grid.header.Toolbar} region created by
         * {@link #headerWrapper}. Reading `grid.headerToolbar` returns the live center toolbar; writing an object
         * on a live grid merges into all header toolbars.
         * @member {Object|Function|null} [headerToolbar_={[isDescriptor]:true,merge:'deep',value:null}]
         * @reactive
         */
        headerToolbar_: {
            [isDescriptor]: true,
            merge         : (defaultValue, instanceValue) => GridContainer.mergeModuleConfig(defaultValue, instanceValue),
            value         : null
        },
        /**
         * @member {Neo.grid.header.Wrapper|null} headerWrapper=null
         * @protected
         */
        headerWrapper: null,
        /**
         * @member {Neo.grid.HorizontalScrollbar|null} horizontalScrollbar=null
         * @protected
         */
        horizontalScrollbar: null,
        /**
         * True enables hierarchical TreeGrid rendering and WAI-ARIA roles
         * @member {Boolean} isTreeGrid_=false
         * @reactive
         */
        isTreeGrid_: false,
        /**
         * @member {Object} layout={ntype: 'vbox', align: 'stretch'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * The outer container carries no WAI-ARIA role of its own; the `grid` (or `treegrid`) role lives on
         * {@link #getAriaRoot} so optional chrome such as {@link #searchToolbar} remains outside the ARIA grid.
         * @member {String|null} role=null
         * @reactive
         */
        role: null,
        /**
         * Declarative width breakpoints for moving columns between locked regions.
         * Breakpoint `columns` keys match a column `dataField` or `id`; values are
         * `'start'`, `'end'`, `null`, or `false`.
         * @member {Object|null} responsiveLockPolicy_=null
         * @reactive
         */
        responsiveLockPolicy_: null,
        /**
         * Number in px
         * @member {Number} rowHeight_=32
         * @reactive
         */
        rowHeight_: 32,
        /**
         * @member {Boolean} showHeaderFilters_=false
         * @reactive
         */
        showHeaderFilters_: false,
        /**
         * @member {Boolean} sortable_=true
         * @reactive
         */
        sortable_: true,
        /**
         * The data source for the grid. This is the structural foundation for both flat Data Grids and hierarchical TreeGrids.
         * The grid will automatically infer its `isTreeGrid` state based on whether this store is an instance of `Neo.data.TreeStore`.
         * @member {Neo.data.Store|Neo.data.TreeStore|null} store_=null
         * @reactive
         */
        store_: null,
        /**
         * @member {Boolean} useInternalId_=true
         * @reactive
         */
        useInternalId_: true,
        /**
         * Enable/disable the high-performance GridRowScrollPinning addon.
         * @member {Boolean} useRowScrollPinning_=true
         * @reactive
         */
        useRowScrollPinning_: true,
        /**
         * True enables restoring the initial sort state (ASC, DESC, null)
         * @member {Boolean} useTriStateSorting_=false
         * @reactive
         */
        useTriStateSorting_: false,
        /**
         * @member {Neo.grid.VerticalScrollbar|null} verticalScrollbar=null
         * @protected
         */
        verticalScrollbar: null,
        /**
         * The grid.View that holds the bodies, and the place for what the View owns: `{selectionModel: null}` selects
         * nothing, `{selectionModel: {module: CellModel}}` names the model, `{stripedRows: false}` stripes no body.
         * A View class is the shorthand for `{module: ViewClass}`, so a subclass's value and an instance's merge deep in
         * either form. On a live grid, an object merges into the existing View, except for {@link #getOwnedViewConfig}.
         * @member {Object|Function|Neo.grid.View|null} view_=null
         * @reactive
         */
        view_: {
            [isDescriptor]: true,
            merge         : (defaultValue, instanceValue) => GridContainer.mergeModuleConfig(defaultValue, instanceValue),
            value         : null
        }
    }

    /**
     * Settles with the plugin `cellEditing` creates behind an import. Null when the plugin was declared
     * in `plugins` or editing was never enabled: `getPlugin('grid-cell-editing')` then answers at once.
     * @member {Promise<Neo.grid.plugin.CellEditing>|null} cellEditingReady=null
     */
    cellEditingReady = null
    /**
     * @member {Object[]|Neo.grid.column.Base[]} centerColumns=[]
     * @protected
     */
    centerColumns = []
    /**
     * @member {Object[]|Neo.grid.column.Base[]} lockedEndColumns=[]
     * @protected
     */
    lockedEndColumns = []
    /**
     * @member {Object[]|Neo.grid.column.Base[]} lockedStartColumns=[]
     * @protected
     */
    lockedStartColumns = []
    /**
     * @member {Neo.grid.ScrollManager|null} scrollManager=null
     * @protected
     */
    scrollManager = null
    /**
     * @member {Number|null} responsiveLockPolicyActiveMaxWidth=null
     * @protected
     */
    responsiveLockPolicyActiveMaxWidth = null
    /**
     * Header button configs staged while {@link #construct} builds columns before {@link #headerWrapper} exists.
     * @member {Array[]|null} #initialHeaderButtons=null
     * @private
     */
    #initialHeaderButtons = null

    /**
     * Convenience accessor delegating to {@link Neo.grid.View#bodyEnd}, which owns the locked-end body lifecycle.
     * @member {Neo.grid.Body|null} bodyEnd
     * @protected
     * @readonly
     */
    get bodyEnd() {
        return this.view?.bodyEnd || null
    }

    /**
     * Convenience accessor delegating to {@link Neo.grid.View#bodyStart}, which owns the locked-start body lifecycle.
     * @member {Neo.grid.Body|null} bodyStart
     * @protected
     * @readonly
     */
    get bodyStart() {
        return this.view?.bodyStart || null
    }

    /**
     * @summary The `dataField` of every column that has one, in display order: locked start, center, locked end.
     * {@link #getCellValues} reads these columns by default, so `values[row][column]` maps back to a column.
     * @member {String[]} dataFields
     * @readonly
     */
    get dataFields() {
        let me = this;

        return [...me.lockedStartColumns, ...me.centerColumns, ...me.lockedEndColumns].map(column => column.dataField).filter(Boolean)
    }

    /**
     * @member {Boolean} hasLockedColumns=false
     * @readonly
     */
    get hasLockedColumns() {
        return this.columns?.items.some(col => col.locked === 'start' || col.locked === 'end') || false
    }

    /**
     * @summary The number of ARIA header rows: 2 while a header group row exists above the leaf headers, else 1.
     *
     * The one source for every row index the grid writes: the leaf header row's `aria-rowindex`, the body rows'
     * (which start right after the header rows) and `aria-rowcount`.
     * @member {Number} headerRowCount
     * @readonly
     */
    get headerRowCount() {
        return this.headerWrapper?.groupRow ? 2 : 1
    }

    /**
     * The View's configs moved to {@link #view}. The setter is the migration guard: a leftover `viewConfig` fails
     * loudly here.
     * @param {*} value
     */
    set viewConfig(value) {
        throw new Error('grid.Container has no viewConfig: configure the View through view — {view: {selectionModel}}, or grid.view = {…} on a live grid')
    }

    /**
     * @summary The id of a region's part of the header group row. It is stable for the grid's lifetime, so the
     * horizontal scroll sync can follow the centre part while group rows come and go.
     * @param {String} region 'start', 'center' or 'end'
     * @returns {String}
     */
    getGroupHeaderPartId(region) {
        return `${this.id}__header-group-${region}`
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me                                    = this,
            {appName, rowHeight, store, windowId} = me;

        me.items = me.items || [];

        // Top-down order: columns → headerWrapper → View → toolbars & bodies
        me._columns = me.createColumns(me.columns);

        me.headerWrapper = Neo.create(header.Wrapper, {
            appName,
            gridContainer: me,
            theme        : me.theme,
            windowId
        });

        me._view = me.createView(me._view);

        me.view.addDomListeners({resize: {fn: me.onViewResize, scope: me}});

        me.ariaWrapper = Neo.create(BaseContainer, {
            appName,
            baseCls : [],
            flex    : 1,
            items   : [me.headerWrapper, me.view],
            parentId: me.id,
            role    : me.isTreeGrid ? 'treegrid' : 'grid',
            style   : {minHeight: 0, minWidth: 0},
            theme   : me.theme,
            vdom    : {'aria-colcount': 0, 'aria-rowcount': 1, cn: []},
            windowId
        });

        me.horizontalScrollbar = Neo.create(HorizontalScrollbar, {
            appName,
            flex    : 'none',
            parentId: me.id,
            theme   : me.theme,
            windowId
        });

        me.verticalScrollbar = Neo.create({
            module         : VerticalScrollbar,
            appName,
            maxScrollHeight: me.view.maxScrollHeight,
            parentId       : me.id,
            rowGeometry    : me.view.rowGeometry,
            rowHeight,
            store,
            theme          : me.theme,
            windowId
        });

        me.items = [me.ariaWrapper, me.horizontalScrollbar];

        if (me.searchToolbar) me.items.unshift(me.searchToolbar);

        if (me.footerToolbar) {
            me.items.push(me.footerToolbar)
        }

        me.items.push(me.verticalScrollbar);

        let initialButtons = me.#initialHeaderButtons || [[], [], []];
        me.#initialHeaderButtons = null;
        me.createOrUpdateSubGrids(...initialButtons);

        me.updateColCount();

        // The View registers its selection model while it is created above, before this container has an
        // ariaWrapper to write on; the model states aria-multiselectable as soon as the root exists.
        me.view.selectionModel?.syncAriaMultiselectable();

        me.syncSearchToolbar();

        me.syncValueBandingFields();

        me.addDomListeners({
            resize: me.onResize,
            scope : me
        })
    }

    /**
     * @summary Observes, or stops observing, this grid's own box.
     *
     * `componentId` and `id` carry the same value here and are still both required: `id` is the DOM
     * target the addon observes, while `componentId` is the App-Worker holder it refcounts. The
     * addon unobserves a target only once its holder list is empty, and `unregister` removes exactly
     * `data.componentId` — so a payload naming only `id` asks to remove an anonymous holder, leaves
     * the real one in place, and releases nothing while looking like a teardown. `list.Buffered`
     * carries the same contract.
     *
     * Both ids are read before the await, so an unregister that resumes after destroy still names
     * both holders. A register that resumes after destroy returns: `destroy()` has already
     * unregistered synchronously, so a late holder would never be removed.
     *
     * @param {Boolean} mounted
     * @protected
     */
    async addResizeObserver(mounted) {
        let me             = this,
            {windowId}     = me,
            targets        = [me.id, me.view.id],
            ResizeObserver = await Neo.currentWorker.getAddon('ResizeObserver', windowId);

        if (mounted && me.isDestroyed) return;

        if (mounted) {
            targets.forEach(id => ResizeObserver.register({componentId: id, id, windowId}));
            await me.passSizeToBody()
        } else {
            targets.forEach(id => ResizeObserver.unregister({componentId: id, id, windowId}))
        }
    }

    /**
     * Triggered after the cellEditing config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetCellEditing(value, oldValue) {
        let me     = this,
            plugin = me.getPlugin('grid-cell-editing');

        // The plugin is created once and afterwards follows this config, so turning editing off ends an open edit
        // and refuses new ones, and turning it on again reuses the instance instead of adding a second one.
        // A plugin declared directly inside `plugins` is its own enablement: this config only governs it once it
        // actually changes, so the default value cannot disable a plugin the app asked for by hand.
        if (plugin) {
            oldValue !== undefined && (plugin.disabled = !value)
        } else if (value) {
            me.cellEditingReady = import('./plugin/CellEditing.mjs').then(module => {
                let {appName} = me,
                    plugins   = me.plugins || [],
                    // Enabling twice before the first import settles queues a continuation each. A lookup made
                    // before the import cannot reserve the slot, so admission is decided here: the first
                    // continuation to arrive creates the plugin and every later one only carries the config onto it.
                    settled   = me.getPlugin('grid-cell-editing');

                if (settled) {
                    settled.disabled = !me.cellEditing;
                    return settled
                }

                plugins.push({
                    module  : module.default,
                    appName,
                    // The config can have changed again while the import was in flight
                    disabled: !me.cellEditing
                });

                me.plugins = plugins;

                // The plugin arrives after an import, so rows may have rendered without it
                me.repaintCells();

                return me.getPlugin('grid-cell-editing')
            })
        }
    }

    /**
     * @summary Updates inherited menu opt-ins while preserving explicit per-column choices.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     */
    afterSetColumnMenu(value, oldValue) {
        if (oldValue !== undefined && this.headerWrapper) {
            const wrapper = this.headerWrapper;
            wrapper.syncingColumnMenuState = true;
            try {
                this.columns?.items?.forEach(column => {
                    if (column.columnMenu === null) {
                        const button = this.getButton(column.dataField);
                        if (button) button.columnMenu = value
                    }
                })
            } finally {
                wrapper.syncingColumnMenuState = false
            }
            wrapper.syncColumnMenuState()
        }
    }

    /**
     * Triggered after the columns config got changed.
     * @param {Neo.collection.Base|null} value
     * @param {Object[]|Neo.collection.Base|null} oldValue
     * @protected
     */
    async afterSetColumns(value, oldValue) {
        let me            = this,
            headerToolbar = me.headerWrapper?.headerToolbar;

        me.syncValueBandingFields();
        me.configsApplied && me.updateColCount();
        me.syncSearchToolbar();

        // - If columns changed at run-time OR
        // - In case the `header.Toolbar#createItems()` method has run before columns where available
        if (oldValue?.count || (value?.count && headerToolbar?.isConstructed)) {
            await me.timeout(50);

            if (me.isDestroyed) {
                return
            }

            await me.passSizeToBody();

            if (me.isDestroyed) {
                return
            }

            me.view.bodies.forEach(body => body.updateMountedAndVisibleColumns());
            me.view.bodies.forEach(body => body.createViewData())
        }
    }

    /**
     * Triggered after the contentSizedRows config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetContentSizedRows(value, oldValue) {
        let {scrollManager, view} = this;

        if (view) view.contentSizedRows = value;

        // The scroll corrections of content-sized rows need the row scroll addon, also with pinning off
        scrollManager?.mounted && scrollManager.updateRowScrollPinningAddon(scrollManager.usesRowScrollAddon)
    }

    /**
     * Triggered after the footerToolbar config got changed
     * @param {Neo.toolbar.Base} value
     * @param {Neo.toolbar.Base} oldValue
     * @protected
     */
    afterSetFooterToolbar(value, oldValue) {
        let me = this;

        if (value && me.store && value.store !== me.store) {
            value.store = me.store
        }
    }

    /**
     * @summary Replaces optional search chrome without changing the Store-owned search intent.
     * @param {Neo.toolbar.Base|null} value
     * @param {Neo.toolbar.Base|null} oldValue
     */
    afterSetSearchToolbar(value, oldValue) {
        const me = this;
        if (oldValue && me.items?.includes(oldValue)) me.remove(oldValue);
        if (value) {
            value.gridContainer = me;
            value.store = me.store;
            if (me.isConstructed && !me.items.includes(value)) me.insert(0, value)
        }
        me.syncSearchToolbar()
    }

    /**
     * Triggered after the isLoading config got changed
     * @param {Boolean|String} value
     * @param {Boolean|String} oldValue
     * @protected
     */
    afterSetIsLoading(value, oldValue) {
        let {view} = this;

        if (view) {
            view.isLoading = value;
        }
    }

    /**
     * Triggered after the isTreeGrid config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetIsTreeGrid(value, oldValue) {
        if (this.ariaWrapper) {
            this.ariaWrapper.role = value ? 'treegrid' : 'grid'
        }
    }

    /**
     * @summary The VDOM root of the inner ARIA `grid` (or `treegrid`) container ({@link #ariaWrapper}) that
     * holds only the header and body rows, keeping optional chrome such as {@link #searchToolbar} outside the
     * grid's accessibility subtree.
     * @returns {Object}
     */
    getAriaRoot() {
        return this.ariaWrapper.getVdomRoot()
    }

    /**
     * Triggered after the mounted config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        if (oldValue !== undefined) {
            this.addResizeObserver(value);
            this.getPlugin('grid-cell-editing')?.onOwnerMountedChange(value)
        }

        let {scrollManager} = this;

        if (scrollManager) {
            scrollManager.mounted = value
        }
    }

    /**
     * Triggered after the responsiveLockPolicy config got changed.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetResponsiveLockPolicy(value, oldValue) {
        if (oldValue !== undefined) {
            this.responsiveLockPolicyActiveMaxWidth = null
        }
    }

    /**
     * Triggered after the rowHeight config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetRowHeight(value, oldValue) {
        if (value > 0) {
            let {view}      = this,
                rowGeometry = view?.rowGeometry;

            // Content-sized rows: rowHeight is the estimate for every row whose height is not known yet. It
            // changes first, so the bodies' extent updates below read it.
            if (rowGeometry) rowGeometry.estimate = value;

            view?.bodies.forEach(item => {item.rowHeight = value});

            // rowHeight is also the floor of measured rows. Deriving them again refreshes the geometry if one changed.
            if (rowGeometry) {
                if (!view.refreshMeasuredHeights()) {
                    view.mounted && view.refreshRowGeometry()
                }
            } else if (view?.mounted) {
                view.refreshRowGeometry(true, value < oldValue)
            }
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
            Neo.isObject(this._headerToolbar) && delete this._headerToolbar.showHeaderFilters;
            this.headerWrapper?.getToolbars().forEach(toolbar => {toolbar.showHeaderFilters = value})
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
            Neo.isObject(this._headerToolbar) && delete this._headerToolbar.sortable;
            this.headerWrapper?.getToolbars().forEach(toolbar => {toolbar.sortable = value})
        }
    }

    /**
     * Triggered after the useTriStateSorting config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetUseTriStateSorting(value, oldValue) {
        if (oldValue !== undefined) {
            Neo.isObject(this._headerToolbar) && delete this._headerToolbar.useTriStateSorting;
            this.headerWrapper?.getToolbars().forEach(toolbar => {toolbar.useTriStateSorting = value})
        }
    }

    /**
     * Triggered after the store config got changed.
     * Automatically infers the `isTreeGrid` state based on the store's type, and hands the store to the bodies,
     * scrollbar, view, toolbars and the columns that declare a `store` config.
     * @param {Neo.data.Store|Neo.data.TreeStore|null} value
     * @param {Neo.data.Store|Neo.data.TreeStore|null} oldValue
     * @protected
     */
    afterSetStore(value, oldValue) {
        let me        = this,
            listeners = {
                filter: me.onStoreFilter,
                load  : me.onStoreLoad,
                scope : me
            };

        me.isTreeGrid = value?.isTreeStore === true;

        // on() and un() both consume (delete) keys like `scope` from the passed object,
        // so each call needs its own copy — a shared object breaks the second call silently.
        value   ?.on({...listeners});
        oldValue?.un({...listeners});

        // in case we dynamically change the store (incl. a state.Provider store binding resolving
        // after construction), grid.Body + the scrollbar need to get the new reference
        me.view?.bodies.forEach(body => {body.store = value});
        if (me.verticalScrollbar) me.verticalScrollbar.store = value

        // the View follows the store for the one selection field it owns
        me.view?.bindStore(value, oldValue);

        if (me.footerToolbar && me.footerToolbar.store !== value) {
            me.footerToolbar.store = value
        }

        if (me.searchToolbar && me.searchToolbar.store !== value) me.searchToolbar.store = value;

        // columns that declare a store config (animatedChange) follow it; any other must not gain a property
        me.columns?.items?.forEach(column => {if (column.isConfig('store')) column.store = value});

        me.syncValueBandingFields();
        me.syncFilteredHeaders()
    }

    /**
     * Triggered after the useInternalId config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetUseInternalId(value, oldValue) {
        if (oldValue !== undefined) {
            this.view?.bodies.forEach(body => {body.useInternalId = value})
        }
    }

    /**
     * Scans all columns for useValueBanding:true and applies the mapped fields to the store
     * @protected
     */
    syncValueBandingFields() {
        let me      = this,
            columns = me.columns?.items,
            store   = me.store,
            fields  = [];

        if (columns && store) {
            columns.forEach(column => {
                if (column.useValueBanding) {
                    fields.push(column.dataField)
                }
            });

            store.valueBandingFields = fields
        }
    }

    /**
     * Triggered after the useRowScrollPinning config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetUseRowScrollPinning(value, oldValue) {
        if (oldValue !== undefined && this.scrollManager) {
            this.scrollManager.rowScrollPinning = value
        }
    }

    /**
     * @summary Keeps the ScrollManager realm and the columns aligned on initial attachment and later window transfers.
     *
     * Grids can be constructed while detached, so their first real `windowId` transition is
     * `null` → id. Forwarding only when `oldValue` was truthy left the ScrollManager permanently
     * windowless and routed its main-thread addon registrations through the first-port fallback.
     * Columns are not components, so no container cascade reaches them; each loads its theme files when its id arrives.
     * Triggered after the windowId config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        let {scrollManager} = this;

        this._columns?.items?.forEach(column => {column.windowId = value});

        if (scrollManager) {
            scrollManager.windowId = value
        }

        this.getPlugin('grid-cell-editing')?.onOwnerWindowIdChange(value, oldValue)
    }

    /**
     * @summary Returns the live center body owned by {@link #view}, or `null` before the View creates it.
     * @returns {Neo.grid.Body|null}
     * @protected
     */
    beforeGetBody() {
        return this.view?.body || null
    }

    /**
     * @summary Returns the live center header toolbar owned by {@link #headerWrapper}, or `null` before it exists.
     * @returns {Neo.grid.header.Toolbar|null}
     * @protected
     */
    beforeGetHeaderToolbar() {
        return this.headerWrapper?.headerToolbar || null
    }

    /**
     * @summary Returns the live {@link Neo.grid.View} instance once constructed, or `null` while the raw config is staged.
     * @param {Neo.grid.View|Object|Function|null} value
     * @returns {Neo.grid.View|null}
     * @protected
     */
    beforeGetView(value) {
        return Neo.typeOf(value) === 'NeoInstance' ? value : null
    }

    /**
     * @summary Keeps `body` as a config object and merges live writes into every mounted body.
     *
     * Accepts config objects (or a Body class shorthand), never a pre-created {@link Neo.grid.Body} instance:
     * {@link Neo.grid.View} creates and owns every body so no body can exist before its View. On a live grid,
     * an object merges into the stored config (for future locked regions) and into every existing body, excluding
     * keys owned by the grid or View.
     * @param {Object|Function|null} value
     * @param {Object|null}          oldValue
     * @returns {Object|null}
     * @protected
     */
    beforeSetBody(value, oldValue) {
        return this.mergeSubGridConfig(value, oldValue, BODY_OWNED_KEYS, this.view?.bodies, '_body', 'body')
    }

    /**
     * Triggered before the columns config gets changed.
     * @param {Object[]} value
     * @param {Object[]} oldValue
     * @protected
     */
    beforeSetColumns(value, oldValue) {
        if (this.configsApplied) {
            return this.createColumns(value, oldValue)
        }

        return value
    }

    /**
     * Triggered before.footerToolbar config gets changed.
     * @param {Object|Neo.toolbar.Base|null} value
     * @param {Object|Neo.toolbar.Base|null} oldValue
     * @returns {Neo.toolbar.Base|null}
     * @protected
     */
    beforeSetFooterToolbar(value, oldValue) {
        if (!value) return null;

        const me = this;

        return ClassSystemUtil.beforeSetInstance(value, FooterToolbar, {
            flex    : 'none',
            parentId: me.id,
            theme   : me.theme
        })
    }

    /**
     * @summary Creates optional native search chrome with this grid's column and Store context.
     * @param {Object|Neo.toolbar.Base|null} value
     * @param {Neo.toolbar.Base|null} oldValue
     * @returns {Neo.toolbar.Base|null}
     */
    beforeSetSearchToolbar(value, oldValue) {
        if (!value) return null;
        return ClassSystemUtil.beforeSetInstance(value, SearchToolbar, {
            flex: 'none', gridContainer: this, parentId: this.id, store: this.store, theme: this.theme
        })
    }

    /**
     * @summary Keeps `headerToolbar` as a config object and merges live writes into every header toolbar.
     *
     * Accepts config objects (or a Toolbar class shorthand), never a pre-created {@link Neo.grid.header.Toolbar}
     * instance: {@link Neo.grid.header.Wrapper} creates and owns every toolbar. On a live grid, an object merges
     * into the stored config (for future locked regions) and into every existing toolbar, excluding keys owned by
     * the grid or Wrapper.
     * @param {Object|Function|null} value
     * @param {Object|null}          oldValue
     * @returns {Object|null}
     * @protected
     */
    beforeSetHeaderToolbar(value, oldValue) {
        return this.mergeSubGridConfig(value, oldValue, HEADER_OWNED_KEYS, this.headerWrapper?.getToolbars(), '_headerToolbar', 'headerToolbar')
    }

    /**
     * @summary Normalizes a sub-grid config (`body` or `headerToolbar`), rejecting pre-created instances and
     * merging live object writes into all mounted regions while keeping grid/orchestrator-owned keys untouched.
     * @param {Object|Function|null} value
     * @param {Object|null}          oldValue
     * @param {Set<String>}          owned
     * @param {Object[]|undefined}   targets
     * @param {String}               backingKey
     * @param {String}               configName
     * @returns {Object|null}
     * @protected
     */
    mergeSubGridConfig(value, oldValue, owned, targets, backingKey, configName) {
        if (Neo.typeOf(value) === 'NeoInstance') {
            throw new Error(`grid.Container#${configName} accepts a config object (or class), not a pre-created instance`)
        }

        let config = this.constructor.toViewConfig(value);

        if (!targets) {
            return config
        }

        if (Neo.typeOf(config) === 'Object') {
            let filtered = Object.fromEntries(Object.entries(config).filter(([key]) => !owned.has(key))),
                merged   = Neo.mergeConfig(oldValue, filtered, 'deep');

            this[backingKey] = merged;
            targets.forEach(target => target.set(filtered));
            return merged
        }

        return oldValue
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
     * Triggered before the view config gets changed. During initial config application the merged value is retained
     * in the backing slot for {@link #createView} (called once by {@link #construct} after columns and the header
     * wrapper exist). On a live grid, an object merges into the existing View, which keeps its identity, and the
     * keys the grid or View owns are left out.
     * @param {Object|Function|null} value    A config object or a View class
     * @param {Neo.grid.View|null}   oldValue The live View, or undefined before it exists
     * @returns {Neo.grid.View|Object|Function|null}
     * @protected
     */
    beforeSetView(value, oldValue) {
        let me = this;

        if (Neo.typeOf(oldValue) === 'NeoInstance') {
            let owned = me.getOwnedViewConfig();

            // The setter parks the incoming object in the backing field, and the bodies the merge renders read the View
            me._view = oldValue;
            Neo.typeOf(value) === 'Object' && oldValue.set(Object.fromEntries(
                Object.entries(value).filter(([key]) => !(key in owned) && key !== 'items' && key !== 'body' && key !== 'bodyStart' && key !== 'bodyEnd')
            ));
            return oldValue
        }

        return value
    }

    /**
     * @summary Instantiates the grid's {@link Neo.grid.View} once from the merged `view` config.
     *
     * A 14.0 body config's `stripedRows` seeds the View's, the configured View wins over the seed, and
     * {@link #getOwnedViewConfig} wins over both.
     * @param {Object|Function|null} viewConfig
     * @returns {Neo.grid.View}
     * @protected
     */
    createView(viewConfig) {
        let me         = this,
            bodyConfig = me.getBodyConfig();

        return ClassSystemUtil.beforeSetInstance({
            ...Object.hasOwn(bodyConfig || {}, 'stripedRows') && {stripedRows: bodyConfig.stripedRows},
            ...me.constructor.toViewConfig(viewConfig),
            ...me.getOwnedViewConfig()
        }, View)
    }

    /**
     * @summary Returns the raw merged `body` config object without passing through {@link #beforeGetBody}.
     * @returns {Object|null}
     * @protected
     */
    getBodyConfig() {
        void this.body;
        return this._body
    }

    /**
     * @summary Returns the raw merged `headerToolbar` config object without passing through {@link #beforeGetHeaderToolbar}.
     * @returns {Object|null}
     * @protected
     */
    getHeaderToolbarConfig() {
        void this.headerToolbar;
        return this._headerToolbar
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
     * @summary Builds or updates the grid's column collection and synchronizes header and body sub-grids.
     *
     * At runtime (when an existing {@link Neo.collection.Base} is present), reuses the collection in place
     * via `clearSilent()` and a silent `splice()`, destroys replaced {@link Neo.grid.column.Base} instances,
     * fires no intermediate `mutate` event, and delegates the post-swap container measurement and view-data
     * refresh to {@link #afterSetColumns} (which the config setter's reference-equality check would otherwise skip).
     *
     * @param {Object[]} columns
     * @param {Neo.collection.Base|Object[]} [oldColumns=this._columns]
     * @returns {Neo.collection.Base}
     */
    createColumns(columns, oldColumns=this._columns) {
        let me                 = this,
            {columnDefaults}   = me,
            centerButtons      = [],
            lockedEndButtons   = [],
            lockedStartButtons = [],
            sorters            = me.store?.sorters,
            existingCollection = Neo.typeOf(oldColumns) === 'NeoInstance'
                ? oldColumns
                : Neo.typeOf(me._columns) === 'NeoInstance'
                    ? me._columns
                    : null,
            oldCount           = existingCollection?.count || 0,
            buttonConfig, columnClass, renderer;

        if (columns) {
            columns = me.flattenColumns(columns);

            if (columnDefaults) {
                columns.forEach(column => Neo.assignDefaults(column, columnDefaults))
            }

            columns = me.sortColumns(columns);

            for (let index = 0, len = columns.length; index < len; index++) {
                let column = columns[index];
                renderer = column.renderer;

                if (renderer && Neo.isString(renderer) && me[renderer]) {
                    column.renderer = me[renderer]
                }

                if (sorters?.[0] && column.dataField === sorters[0].property) {
                    column.isSorted = sorters[0].direction
                }

                column.isFiltered = me.isColumnFiltered(column.dataField);

                column.listeners = {
                    sort : me.onSortColumn,
                    scope: me
                };

                buttonConfig = {...column, columnMenu: column.columnMenu ?? me.columnMenu};

                // An id or module the app gave the column names the column, not its header button
                delete buttonConfig.id;
                delete buttonConfig.module;

                if (column.locked === 'start') {
                    lockedStartButtons.push(buttonConfig);
                } else if (column.locked === 'end') {
                    lockedEndButtons.push(buttonConfig);
                } else {
                    centerButtons.push(buttonConfig);
                }

                if (column.component && !column.type) {
                    column.type = 'component'
                }

                columnClass = column.module || me.constructor.columnTypes[column.type || 'column'];
                delete column.module;
                delete column.type;

                columns[index] = Neo.create(columnClass, {
                    parent  : me,
                    windowId: me.windowId,
                    ...column
                })
            }
        }

        me.lockedStartColumns = columns.filter(c => c.locked === 'start');
        me.centerColumns      = columns.filter(c => !c.locked);
        me.lockedEndColumns   = columns.filter(c => c.locked === 'end');

        if (existingCollection) {
            for (const oldColumn of existingCollection.items) {
                if (!columns?.includes(oldColumn)) {
                    oldColumn.destroy()
                }
            }

            existingCollection.clearSilent();
            existingCollection.splice(null, null, columns, true);

            me._columns = existingCollection;

            me.createOrUpdateSubGrids(lockedStartButtons, centerButtons, lockedEndButtons);
            me.afterSetColumns(existingCollection, {count: oldCount});

            return existingCollection
        }

        if (me.headerWrapper && me.view) {
            me.createOrUpdateSubGrids(lockedStartButtons, centerButtons, lockedEndButtons)
        } else {
            me.#initialHeaderButtons = [lockedStartButtons, centerButtons, lockedEndButtons]
        }

        return Neo.create(Collection, {
            keyProperty: 'dataField',
            items      : columns,
            listeners  : {mutate: me.onColumnsMutate, scope: me}
        })
    }

    /**
     * @summary Replaces each `{text, columns: [...]}` header group with its columns, in order, each carrying the
     * group as `headerGroup`.
     *
     * The group's `locked` replaces its columns' own, so the group stays in one region. Grouped columns are copies:
     * the group entry the app declared stays intact, so setting the same `columns` again rebuilds the same groups.
     * An entry without `columns` passes through as it is.
     * @param {Object[]} columns
     * @returns {Object[]} The column configs, groups resolved
     * @protected
     */
    flattenColumns(columns) {
        let me     = this,
            result = [];

        columns.forEach((entry, index) => {
            if (!Array.isArray(entry?.columns)) {
                result.push(entry);
                return
            }

            let group = {id: entry.id || `${me.id}__header-group-${index}`, text: entry.text ?? ''};

            me.flattenColumns(entry.columns).forEach(child => {
                let column = {...child, headerGroup: group};

                if (entry.locked) {
                    column.locked = entry.locked
                } else {
                    delete column.locked
                }

                result.push(column)
            })
        });

        return result
    }

    /**
     * @summary Synchronizes header and body sub-grids by delegating to their respective tier orchestrators
     * ({@link Neo.grid.header.Wrapper#updateHeaders} and {@link Neo.grid.View#updateBodies}).
     * @param {Object[]} [lockedStartButtons]
     * @param {Object[]} [centerButtons]
     * @param {Object[]} [lockedEndButtons]
     * @protected
     */
    createOrUpdateSubGrids(lockedStartButtons, centerButtons, lockedEndButtons) {
        this.headerWrapper.updateHeaders(lockedStartButtons, centerButtons, lockedEndButtons);
        this.view.updateBodies()
    }

    /**
     * @summary Applies the first matching responsive locked-column breakpoint, coalescing multi-column transitions
     * into one rebuild.
     * @param {Object|Number} data Resize payload or measured width
     * @returns {Boolean} true when at least one column lock state changed
     */
    applyResponsiveLockPolicy(data) {
        let me          = this,
            policy      = me.responsiveLockPolicy,
            width       = me.resolveResponsiveLockPolicyWidth(data),
            breakpoints = me.getResponsiveLockPolicyBreakpoints(policy),
            lastColumn  = null;

        if (!width || breakpoints.length === 0) {
            return false
        }

        let hysteresis = Math.max(0, Number(policy.hysteresis) || 0),
            breakpoint = me.getResponsiveLockPolicyBreakpoint(width, breakpoints, hysteresis),
            columns    = breakpoint?.columns;

        me.responsiveLockPolicyActiveMaxWidth = breakpoint?.maxWidth ?? null;

        if (!columns) {
            return false
        }

        me.syncingGroupLock = true;

        try {
            for (let key in columns) {
                let column = me.getResponsiveLockPolicyColumn(key),
                    locked = me.normalizeResponsiveLockValue(columns[key]);

                if (column && locked !== undefined && column.locked !== locked) {
                    column.locked = locked;
                    lastColumn    = column;
                    me.syncHeaderGroupLock(column)
                }
            }
        } finally {
            me.syncingGroupLock = false
        }

        if (lastColumn) {
            me.onColumnLockChange(lastColumn);
            return true
        }

        return false
    }

    /**
     * @param {Object|null} policy
     * @returns {Object[]}
     * @protected
     */
    getResponsiveLockPolicyBreakpoints(policy) {
        let breakpoints = policy?.breakpoints;

        if (!Array.isArray(breakpoints)) {
            return []
        }

        return breakpoints
            .map(breakpoint => {
                let maxWidth = Number(breakpoint?.maxWidth);

                return {
                    ...breakpoint,
                    maxWidth
                }
            })
            .filter(breakpoint =>
                Number.isFinite(breakpoint.maxWidth) &&
                breakpoint.maxWidth > 0 &&
                breakpoint.columns &&
                Neo.typeOf(breakpoint.columns) === 'Object'
            )
            .sort((a, b) => a.maxWidth - b.maxWidth)
    }

    /**
     * @param {Number} width
     * @param {Object[]} breakpoints
     * @param {Number} hysteresis
     * @returns {Object|null}
     * @protected
     */
    getResponsiveLockPolicyBreakpoint(width, breakpoints, hysteresis) {
        let me             = this,
            activeMaxWidth = me.responsiveLockPolicyActiveMaxWidth,
            active         = breakpoints.find(breakpoint => breakpoint.maxWidth === activeMaxWidth),
            candidate      = breakpoints.find(breakpoint => width <= breakpoint.maxWidth) || null;

        if (active && (!candidate || candidate.maxWidth > active.maxWidth) && width <= active.maxWidth + hysteresis) {
            return active
        }

        return candidate
    }

    /**
     * @param {String} key
     * @returns {Neo.grid.column.Base|null}
     * @protected
     */
    getResponsiveLockPolicyColumn(key) {
        let {columns} = this;

        return columns?.get(key) || columns?.items.find(column => column.id === key || column.dataField === key) || null
    }

    /**
     * @param args
     */
    destroy(...args) {
        let me = this;

        me.store = null; // remove the listeners

        me._columns?.items?.forEach(column => column.destroy());
        me._columns?.destroy?.();

        me.verticalScrollbar?.destroy();
        me.scrollManager.destroy();

        // `componentId` names the holder to drop; without it the addon removes nothing and the
        // native observer outlives this grid. See addResizeObserver().
        if (me.mounted) {
            [me.id, me.view.id].forEach(id => Neo.main.addon.ResizeObserver.unregister({
                componentId: id, id, windowId: me.windowId
            }))
        }

        super.destroy(...args)
    }

    /**
     * Triggered by `grid.column.Base#afterSetEditable`. The cell editing plugin, when present, ends an edit its
     * column no longer allows, and the cells repaint their `aria-readonly`.
     * @param {Neo.grid.column.Base} column
     */
    onColumnEditableChange(column) {
        this.getPlugin('grid-cell-editing')?.onColumnEditableChange(column);
        this.repaintCells()
    }

    /**
     * @summary True while a multi-column lock batch ({@link #onColumnLockChange} group sync or
     * {@link #applyResponsiveLockPolicy}) updates `locked` setters before a single rebuild.
     * @member {Boolean} syncingGroupLock=false
     * @protected
     */
    syncingGroupLock = false

    /**
     * @summary Propagates `column.locked` to every sibling sharing `column.headerGroup.id`.
     * @param {Neo.grid.column.Base} column
     * @protected
     */
    syncHeaderGroupLock(column) {
        let {headerGroup, locked} = column;

        if (headerGroup) {
            this.columns.items.forEach(sibling => {
                if (sibling.headerGroup?.id === headerGroup.id && sibling.locked !== locked) {
                    sibling.locked = locked
                }
            })
        }
    }

    /**
     * @summary Triggered by `grid.column.Base#afterSetLocked`. Re-sorts the internal columns collection, the header
     * items, and triggers a layout refresh.
     *
     * A header group stays in one region: a column under a `headerGroup` takes every sibling of its group along to
     * its new `locked`, and the whole group is re-sorted once.
     * @param {Neo.grid.column.Base} column
     */
    async onColumnLockChange(column) {
        let me = this;

        // A sibling taking its group's region re-enters here through its own afterSetLocked: the first call re-sorts
        if (me.syncingGroupLock) {
            return
        }

        let cellEditing = me.getPlugin('grid-cell-editing'),
            holds       = !!cellEditing?.session,
            sortedColumns;

        if (column.headerGroup) {
            me.syncingGroupLock = true;

            try {
                me.syncHeaderGroupLock(column)
            } finally {
                me.syncingGroupLock = false
            }
        }

        // An open edit leaves its cell before the bodies swap columns, and returns once they have, or failed to
        holds && await cellEditing.holdEdit();

        try {
            sortedColumns = me.sortColumns([...me.columns.items]);

            // Sync the Collection
            // clearSilent() and add() is the safest way to reset internal indices.
            // add() is NON-silent: it fires the collection's mutate event, which IS this container's
            // registered onColumnsMutate listener — the sub-grid layout sync runs exactly once through
            // that path. An additional explicit onColumnsMutate() call here would run the rebuild
            // twice in the same tick: two racing `view.items` assignments diff against a stale vnode
            // and insert duplicate region-body DOM nodes (the second copy renders the same columns
            // beside the first — "duplicated columns" after a cross-region drop).
            me.columns.clearSilent();
            me.columns.add(sortedColumns);

            // onColumnsMutate re-homed the header buttons across the region toolbars; each region's
            // body still holds the columnPositions / availableWidth of its OLD membership. Rebuild
            // them from the new toolbar memberships before re-rendering the rows, or the gaining
            // region renders without the column and the losing region keeps a hidden ghost position.
            await Promise.all(me.headerWrapper.getToolbars().map(toolbar => toolbar.passSizeToBody()));

            if (me.isDestroyed) {
                return
            }

            // Force a full row re-render to apply the new column order and styles
            me.view.bodies.forEach(body => body.createViewData())
        } finally {
            holds && cellEditing.releaseEdit()
        }
    }

    /**
     * @param {Object[]|Neo.grid.column.Base[]} columns
     * @returns {Object[]|Neo.grid.column.Base[]}
     */
    sortColumns(columns) {
        let lockedEnd   = [],
            lockedStart = [],
            unlocked    = [];

        for (let i = 0, len = columns.length; i < len; i++) {
            let column = columns[i];

            if (column.locked === 'start') {
                lockedStart.push(column)
            } else if (column.locked === 'end') {
                lockedEnd.push(column)
            } else {
                unlocked.push(column)
            }
        }

        return [...lockedStart, ...unlocked, ...lockedEnd]
    }

    /**
     * @summary The count of columns rendered before a region, which turns a region-local column index into the
     * grid-wide `aria-colindex` WAI-ARIA requires.
     *
     * `aria-colindex` positions a cell "with respect to the total number of columns", which `aria-colcount` sets
     * from `columns.count`. A region body or header toolbar indexes only its own columns, so it adds this offset:
     * 0 for `start`, the locked-start count for `center`, and the locked-start plus center counts for `end`.
     * @param {'start'|'center'|'end'} region
     * @returns {Number}
     */
    getAriaColumnOffset(region) {
        let me = this;

        if (region === 'start') {
            return 0
        }

        return region === 'end' ? me.lockedStartColumns.length + me.centerColumns.length : me.lockedStartColumns.length
    }

    /**
     * @param {String} dataField
     * @returns {Neo.grid.header.Button|null}
     * @protected
     */
    getButton(dataField) {
        return this.headerWrapper.getButton(dataField)
    }

    /**
     * @summary Reads cells as values: one array per record, one value per column.
     *
     * The grid's one value walk: `toCsv()` serializes it, and a reader outside the grid (a clipboard, a spreadsheet
     * writer, an agent) calls it for the records and columns it needs, so every reader gets the same value for the
     * same cell. A reader that needs another value extends the walk, and never walks the records itself.
     *
     * `mode: 'export'` yields the column's `exportRenderer({record, value})` when it has one, else the record's
     * value. `undefined` becomes `null`, and an object or array that is not a `Date` becomes its JSON text, so a
     * serializer formats only strings, numbers, booleans, dates and `null`. `mode: 'raw'` skips export formatting;
     * for a raw Turbo Mode row, the Store resolves the requested model fields on a copy (`Neo.data.Store#resolveRow()`),
     * so the column reads what the row's record holds.
     *
     * @example
     *     grid.getCellValues();                                          // every record × every column
     *     grid.getCellValues({dataFields: ['name'], records: [record]}); // [['Ada']]
     *
     * @param {Object}                     [options={}]
     * @param {String[]}                   [options.dataFields=this.dataFields] The columns to read, in the order given.
     *     A dataField no column carries yields `undefined` in `raw` mode and `null` in `export` mode
     * @param {String}                     [options.mode='export'] 'export' or 'raw'
     * @param {Neo.data.Record[]|Object[]} [options.records=this.store.items] The rows to read, in the order given
     * @returns {Array[]} `values[rowIndex][columnIndex]`
     */
    getCellValues({dataFields=this.dataFields, mode='export', records=this.store.items}={}) {
        if (mode !== 'export' && mode !== 'raw') {
            throw new Error(`Neo.grid.Container#getCellValues: unknown mode '${mode}'`)
        }

        // Resolved against the region arrays: they hold the live columns, also one whose `dataField` changed at runtime
        let me      = this,
            all     = [...me.lockedStartColumns, ...me.centerColumns, ...me.lockedEndColumns],
            columns = dataFields.map(dataField => all.find(column => column.dataField === dataField));

        return records.map(record => {
            let resolvedRow = me.store.resolveRow(record, dataFields);

            return columns.map(column => {
                let value = column?.getRecordValue(resolvedRow);

                if (mode === 'raw') {
                    return value
                }

                if (column?.exportRenderer) {
                    value = column.exportRenderer({record, value})
                }

                if (value && typeof value === 'object' && !(value instanceof Date)) {
                    value = JSON.stringify(value)
                }

                return value ?? null
            })
        })
    }

    /**
     * Recomputes the region-grouped column arrays from the global `columns` collection. These
     * arrays are the engine's region+index oracle — they must refresh on EVERY column-order
     * mutation, including within-region drag reorders, which mutate the collection via
     * `columns.move()` (event-silent: no `mutate` fires, so `onColumnsMutate` alone cannot
     * keep them fresh).
     * @protected
     */
    refreshRegionColumns() {
        let me = this;

        me.lockedStartColumns = me._columns.items.filter(c => c.locked === 'start');
        me.centerColumns      = me._columns.items.filter(c => !c.locked);
        me.lockedEndColumns   = me._columns.items.filter(c => c.locked === 'end')
    }

    /**
     * @summary Re-renders every mounted row of every body, including rows whose record and index did not change.
     *
     * For state a cell derives from the grid rather than from its record, such as whether it can be edited:
     * an unforced pass skips every row whose record and index are unchanged.
     * @protected
     */
    repaintCells() {
        this.view.bodies.forEach(body => body.createViewData(false, true))
    }

    /**
     * @summary The View configs the grid owns. It passes them when it creates the View, and a `view` object set on a
     * live grid cannot change them: the View's place, its bodies and its owner stay the grid's.
     * @returns {Object}
     * @protected
     */
    getOwnedViewConfig() {
        let me = this;

        return {
            appName  : me.appName, contentSizedRows: me.contentSizedRows, flex: 1, gridContainer: me,
            isLoading: me.isLoading, theme: me.theme, windowId: me.windowId
        }
    }

    /**
     * @param {Object} data
     */
    onColumnsMutate(data) {
        let me = this;

        me.refreshRegionColumns();

        me.createOrUpdateSubGrids();

        // Split bodies created here (bodyStart/bodyEnd) aren't covered by the resize-driven
        // measurement, so without this their containerWidth/columnPositions stay unset and
        // Body.createViewData short-circuits to an empty body. Mirror the onResize sequence:
        // measure the container, then (once the width is known) re-derive each body's mounted
        // and visible columns so createViewData can render their rows.
        me.passSizeToBody().then(() => {
            me.view.bodies.forEach(body => body.updateMountedAndVisibleColumns())
        });

        me.headerWrapper.applyColumnButtonOrder(me.lockedStartColumns, me.centerColumns, me.lockedEndColumns);

        me.updateColCount();
        me.syncSearchToolbar()
    }

    /**
     * @summary Expands a collapsed parent row or collapses an expanded one, and fires the matching event.
     *
     * The single home of the tree toggle: the toggle icon of {@link Neo.grid.column.component.Tree} and the
     * `Left` / `Right` keys of {@link Neo.selection.grid.RowModel} both end up here, so the store call and the
     * `expand` / `collapse` event cannot drift apart. Does nothing in a grid without a tree store, on a leaf, or
     * when `expand` is passed and the record is already expanded (and vice versa).
     * @param {Neo.data.Record|Object} record
     * @param {Boolean} [expand] Pass `true` to only expand, `false` to only collapse; omit to toggle.
     * @returns {Boolean} `true` if the record changed its expansion state
     */
    toggleTreeNode(record, expand) {
        let me      = this,
            {store} = me;

        if (!me.isTreeGrid || !store || !record || record.isLeaf) {
            return false
        }

        if (expand === undefined) {
            expand = record.collapsed
        }

        if (expand !== record.collapsed) {
            return false
        }

        if (expand) {
            store.expand(record);
            me.fire('expand', {record})
        } else {
            store.collapse(record);
            me.fire('collapse', {record})
        }

        return true
    }

    /**
     *
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.scrollManager = Neo.create({
            gridBody        : me.body,
            module          : ScrollManager,
            gridContainer   : me,
            rowScrollPinning: me.useRowScrollPinning,
            windowId        : me.windowId
        })
    }

    /**
     * @summary Re-derives worker grid geometry from every ResizeObserver delivery.
     *
     * Deliberately NO first-delivery skip: a skip flag assumes the register-time echo after a
     * (re)mount always arrives, but that echo can lose its routing race — the flag then consumes
     * the first REAL resize (a committed dock re-layout can land before the echo), freezing
     * `containerWidth` at the stale mount-time value until an unrelated resize repairs it.
     * Size-equivalence classification is no safer: any tolerance swallows a real sub-tolerance
     * resize. Re-processing the echo is idempotent (a silent set of identical values), so
     * correctness costs one redundant measurement per mount.
     * @param {Object} data
     * @param {Object} [data.borderBoxSize]
     * @returns {Promise<void>}
     */
    async onResize(data) {
        let me = this;

        me.applyResponsiveLockPolicy(data);

        await me.passSizeToBody(true);

        // The delivery is buffered, so the grid can be gone by now
        if (me.isDestroyed) {
            return
        }

        me.view.bodies.forEach(body => body.updateMountedAndVisibleColumns());

        await me.headerToolbar.passSizeToBody(false, false);

        if (me.isDestroyed) {
            return
        }

        // Showing a previously hidden grid at its original widths skips refreshColumns(true), so resume
        // any pending content-sized row measurement (e.g. a font refresh deferred while 0x0) directly.
        me.view.rowGeometry && me.view.fire('rowMeasureRequest');

        await me.restoreLostScroll()
    }

    /**
     * @summary Header, footer and search chrome can resize the body viewport without resizing the grid itself.
     * Keep body sizing and the scrollbar overlay on that viewport's actual layout bounds.
     * @returns {Promise<void>}
     */
    onViewResize() {
        return this.passSizeToBody()
    }

    /**
     * @param {*} value
     * @returns {String|null|undefined}
     * @protected
     */
    normalizeResponsiveLockValue(value) {
        if (value === false || value === null) {
            return null
        }

        return value === 'start' || value === 'end' ? value : undefined
    }

    /**
     * @param {Object} data
     */
    onScrollCapture(data) {
        super.onScrollCapture(data);
        this.scrollManager.onContainerScroll(data)
    }

    /**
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
        this.updateRowCount();
        this.syncFilteredHeaders()
    }

    /**
     * @param {Object}   data
     * @param {Object[]} data.items
     * @param {Number}   [data.total]
     * @protected
     */
    onStoreLoad(data) {
        let me         = this,
            totalCount = data.total ? data.total : this.store.count;

        me.updateRowCount(totalCount);
        me.syncFilteredHeaders();

        if (me.store.sorters?.length < 1) {
            me.removeSortingCss()
        }
    }

    /**
     * @summary Measures the view and the container and passes the body size downstream.
     *
     * Reads LAYOUT-box metrics (`getLayoutRect()`), never `getBoundingClientRect()`: this async
     * measurement races presentation windows (a committed dock resize triggers it while DockFlip
     * still scale-transforms the pane), and visual rects sampled mid-motion would persist as
     * poisoned `containerWidth`/`availableHeight` until an unrelated resize.
     * @param {Boolean} silent=false
     * @returns {Promise<void>}
     */
    async passSizeToBody(silent=false) {
        let me                    = this,
            generation            = me.passSizeToBodyGeneration = (me.passSizeToBodyGeneration || 0) + 1,
            {headerToolbar, view} = me,
            containerRect, headerRect, scrollbar, viewRect;

        // `view` resolves nothing once the grid is gone, as a late (buffered) resize delivery can find it
        for (let attempt = 0; attempt < 20; attempt++) {
            if (!view || me.isDestroyed || generation !== me.passSizeToBodyGeneration) return;

            [containerRect, headerRect, viewRect] = await me.getLayoutRect([me.id, headerToolbar.id, view.id]);

            if (me.isDestroyed || generation !== me.passSizeToBodyGeneration || !containerRect || (containerRect.height === 0 && containerRect.width === 0)) return;
            if (containerRect.height !== headerRect.height) break;
            if (attempt === 19) return;

            await me.timeout(100).catch(err => {
                if (err !== Neo.isDestroyed) throw err
            })
        }

        // The view and scrollbar share the positioned grid as their offset parent. Layout coordinates
        // also stay valid while an ancestor presents a transformed dock transition.
        scrollbar = me.verticalScrollbar;
        scrollbar && (scrollbar.style = {...scrollbar.style, top: `${viewRect.top}px`, height: `${viewRect.height}px`, bottom: 'auto'});

        // The view's own height: the container's also holds its borders, the header, the footer and the
        // horizontal scrollbar below the view
        me.view.bodies.forEach(body => body[silent ? 'setSilent' : 'set']({
            availableHeight: viewRect.height,
            containerWidth : containerRect.width
        }))
    }

    /**
     * @param {Object|Number} data
     * @returns {Number|null}
     * @protected
     */
    resolveResponsiveLockPolicyWidth(data) {
        let width = Neo.typeOf(data) === 'Number' ? data :
            data?.width ??
            data?.contentRect?.width ??
            data?.rect?.width ??
            data?.containerWidth ??
            data?.borderBoxSize?.inlineSize ??
            data?.contentBoxSize?.inlineSize;

        width = Number(width);

        return Number.isFinite(width) && width > 0 ? width : null
    }

    /**
     * @summary Puts the engine's scroll position back on a DOM that lost it.
     *
     * A browser resets the offsets of a scroll container that stops being laid out (an inactive card) or moves in
     * the DOM, and fires no scroll event. The engine keeps the position the user left, so the bodies render that
     * position's rows and columns into a viewport showing the origin, and the grid reads as empty. Each resize
     * delivery reads both offsets: an axis the DOM holds at the origin while the engine does not gets the engine's
     * position back, and the scroll that answers keeps the header and the bodies in step. A DOM away from the
     * origin is a live scroll the engine has not echoed yet, and stays untouched.
     * @returns {Promise<void>}
     * @protected
     */
    async restoreLostScroll() {
        let me                                                   = this,
            {horizontalScrollbar, scrollManager, view, windowId} = me;

        if (!view || !(scrollManager.scrollLeft !== 0 || scrollManager.scrollTop > 0)) {
            return
        }

        const [bar, viewport] = await Neo.main.DomAccess.getAttributes({
            attributes: ['scrollLeft', 'scrollTop'],
            id        : [horizontalScrollbar.id, view.id],
            windowId
        });

        // The read is a round trip, so the grid can be gone by now, and the engine has the latest word
        if (me.isDestroyed) {
            return
        }

        let {scrollLeft} = scrollManager,
            // The main thread's offset: the logical one less the page offset
            scrollTop    = scrollManager.scrollTop - view.pageOffset;

        scrollLeft !== 0 && bar?.scrollLeft === 0 && Neo.main.DomAccess.scrollTo({
            direction: 'left', id: horizontalScrollbar.id, value: scrollLeft, windowId
        });

        scrollTop > 0 && viewport?.scrollTop === 0 && Neo.main.DomAccess.scrollTo({
            direction: 'top', id: view.id, value: scrollTop, windowId
        })
    }

    /**
     * @summary True while the Store holds an effective header-owned contribution, inline or picker, for the field.
     * A cleared inline field keeps its filter with an empty value, which is not effective; application filters
     * and the record search are not a column's own state.
     * @param {String|null} dataField
     * @returns {Boolean}
     */
    isColumnFiltered(dataField) {
        const {store} = this;
        return !!store && !!dataField && ['header-inline', 'header-picker'].some(role => store.getFilter(dataField, role)?.effective)
    }

    /**
     * @summary Projects each header's filtered state from the Store, in every header region, whichever surface or
     * caller changed the filters.
     * @protected
     */
    syncFilteredHeaders() {
        this.headerWrapper?.getToolbars().forEach(toolbar => {
            toolbar.items.forEach(button => {
                button.isFiltered = this.isColumnFiltered(button.dataField)
            })
        })
    }

    /** @summary Refreshes search chrome only after its descriptor has become a constructed toolbar. @protected */
    syncSearchToolbar() {
        const toolbar = this.searchToolbar;
        if (toolbar?.isConstructed) toolbar.syncFromStore()
    }

    /**
     * @summary Clears the sort state of every header except `dataField`'s, in every region: the Store keeps one sorter.
     * @param {String} [dataField]
     * @protected
     */
    removeSortingCss(dataField) {
        this.headerWrapper?.getToolbars().forEach(toolbar => {
            toolbar.items.forEach(button => {
                button.dataField !== dataField && button.removeSortingCss()
            })
        })
    }

    /**
     * Keyboard navigation scrolls the column `step` along from `index` into sight, when it is out of it. Both count
     * in {@link #columns}, the order the selection models walk; past either end the walk wraps.
     *
     * A locked column is always in sight. A center column is, while it lies inside what the center body shows:
     * the container's width less the two locked regions, which the horizontal scrollbar carries as its insets. The
     * scroll position itself belongs to that scrollbar — the bodies follow it, and the container's node does not
     * scroll.
     * @param {Number} index
     * @param {Number} step
     */
    scrollByColumns(index, step) {
        let me                          = this,
            {body, horizontalScrollbar} = me,
            {scrollLeft}                = body,
            countColumns                = me.columns.getCount(),
            column                      = me.columns.getAt(((index + step) % countColumns + countColumns) % countColumns),
            position                    = !column.locked && body.columnPositions.get(column.dataField),
            value, visibleWidth;

        if (position) {
            visibleWidth = body.containerWidth - horizontalScrollbar.startWidth - horizontalScrollbar.endWidth;

            if (position.x < scrollLeft) {
                value = position.x
            } else if (position.x + position.width > scrollLeft + visibleWidth) {
                value = position.x + position.width - visibleWidth
            }

            Neo.isNumber(value) && Neo.main.DomAccess.scrollTo({
                direction: 'left',
                id       : horizontalScrollbar.id,
                value,
                windowId : me.windowId
            })
        }
    }

    /**
     * Delegates body scroll-synchronization to grid.View, which owns body orchestration.
     * @param {Number} scrollTop
     */
    syncBodies(scrollTop) {
        this.view.syncBodies(scrollTop)
    }

    /**
     * @summary The store's current records as CSV, over the grid's columns in display order.
     *
     * Rows follow the store's current filter and sort, rows a buffered grid has not rendered included: the store
     * holds the data, and the rendered rows are only a window onto it. A cell is its {@link #getCellValues} `export`
     * value: `record.get(dataField)`, the value a grid row reads, or the return value of the column's
     * `exportRenderer({record, value})`. The header line holds each column's header text.
     *
     * Quoting follows RFC 4180: a field containing the delimiter, a double quote, CR or LF is quoted with its inner
     * quotes doubled, and lines end in CRLF. A string cell starting with `=`, `+`, `-`, `@`, a tab or CR gets a
     * leading `'`, so a spreadsheet does not execute it; numbers are never prefixed. Dates are ISO 8601, and `null`
     * or `undefined` is an empty field.
     *
     * @example
     *     grid.toCsv();                   // 'Name,Revenue\r\nAda,10\r\n…'
     *     grid.toCsv({delimiter: ';'});
     *
     * @param {Object}  [options={}]
     * @param {String}  [options.delimiter=',']
     * @param {Boolean} [options.escapeFormulas=true] False writes formula-like strings unchanged
     * @param {Boolean} [options.header=true]         False omits the header line
     * @returns {String}
     */
    toCsv({delimiter=',', escapeFormulas=true, header=true}={}) {
        let me           = this,
            {dataFields} = me,
            lines        = [];

        const field = value => {
            if (value === null) {
                return ''
            }

            if (value instanceof Date) {
                value = value.toISOString()
            } else if (escapeFormulas && typeof value === 'string' && /^[=+\-@\t\r]/.test(value)) {
                value = `'${value}`
            }

            value = String(value);

            return value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
        };

        if (header) {
            lines.push(dataFields.map(dataField => field(me.headerWrapper?.getButton(dataField)?.text ?? dataField)).join(delimiter))
        }

        me.getCellValues({dataFields}).forEach(row => {
            lines.push(row.map(field).join(delimiter))
        });

        return lines.join('\r\n')
    }

    /**
     * @summary Downloads `toCsv()` as a file. A worker cannot start a download, so the main thread's
     * `Neo.main.addon.FileDownload` does it, loaded on demand: an app that never exports never loads it.
     * @param {Object} [options={}] The `toCsv()` options, plus `fileName`
     * @param {String} [options.fileName='export.csv']
     * @returns {Promise<Boolean>} true once the browser has the download
     */
    async exportCsv({fileName='export.csv', ...options}={}) {
        let me    = this,
            addon = await Neo.currentWorker.getAddon('FileDownload', me.windowId);

        return addon.saveText({content: me.toCsv(options), fileName, mimeType: 'text/csv', windowId: me.windowId})
    }

    /**
     * Serializes the instance into a JSON-compatible object for the Neural Link.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            body         : me.body?.toJSON(),
            cellEditing  : me.cellEditing,
            columnMenu   : me.columnMenu,
            columns      : me.columns?.items.map(item => item.toJSON()),
            footerToolbar: me.footerToolbar?.toJSON(),
            searchToolbar: me.searchToolbar?.toJSON(),
            headerToolbar: me.headerToolbar?.toJSON(),
            rowHeight    : me.rowHeight,

            scrollManager     : me.scrollManager?.toJSON(),
            showHeaderFilters : me.showHeaderFilters,
            sortable          : me.sortable,
            store             : me.store?.toJSON(),
            useTriStateSorting: me.useTriStateSorting
        }
    }

    /**
     * @summary Deep-merges two class-or-config descriptor values (`body`, `headerToolbar`, or `view`) after
     * normalizing class shorthands via {@link #toViewConfig}.
     * @param {Object|Function|null} defaultValue
     * @param {Object|Function|null} instanceValue
     * @returns {Object|null}
     */
    static mergeModuleConfig(defaultValue, instanceValue) {
        return Neo.mergeConfig(
            GridContainer.toViewConfig(defaultValue), GridContainer.toViewConfig(instanceValue), 'deep'
        )
    }

    /**
     * @summary A View class is the shorthand for `{module: ViewClass}`. The `view` descriptor's merge normalizes both
     * sides, so a subclass's class and an instance's object, or the reverse, merge deep instead of replacing.
     * @param {Object|Function|null} value A View config, a View class or null
     * @returns {Object|null}
     */
    static toViewConfig(value) {
        return Neo.typeOf(value) === 'NeoClass' ? {module: value} : value
    }

    /**
     * @param {Boolean} [silent=false]
     */
    updateColCount(silent=false) {
        let me = this;

        me.getAriaRoot()['aria-colcount'] = me.columns.count;

        if (me.scrollManager) {
            me.scrollManager.usesRowScrollAddon && me.scrollManager.updateRowScrollPinningAddon(true);
            me.scrollManager.rowHoverSync       && me.scrollManager.updateGridRowHoverSyncAddon(me.hasLockedColumns)
        }

        !silent && me.ariaWrapper.update()
    }

    /**
     * @param {Number} [count] The total number of rows in the store. Optional, will use store.count if not provided.
     * @param {Boolean} [silent=false]
     */
    updateRowCount(count, silent=false) {
        let me         = this,
            finalCount = count ? count : me.store.count;

        me.getAriaRoot()['aria-rowcount'] = finalCount + me.headerRowCount;
        !silent && me.ariaWrapper.update()
    }
}

export default Neo.setupClass(GridContainer);
