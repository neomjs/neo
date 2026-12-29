import BaseContainer       from '../container/Base.mjs';
import ClassSystemUtil     from '../util/ClassSystem.mjs';
import Columns             from './Columns.mjs';
import FooterToolbar       from './footer/Toolbar.mjs';
import HorizontalScrollbar from './HorizontalScrollbar.mjs';
import ScrollManager       from './ScrollManager.mjs';
import SearchToolbar       from './SearchToolbar.mjs';
import Store               from '../data/Store.mjs';
import VerticalScrollbar   from './VerticalScrollbar.mjs';
import View                from './View.mjs';
import * as header         from './header/_export.mjs';
import {isDescriptor}      from '../core/ConfigSymbols.mjs';

const
    BODY_OWNED_KEYS   = new Set([
        'animatedRowSorting', 'appName', 'availableHeight', 'availableRows', 'bufferRowRange', 'flex',
        'gridContainer', 'id', 'module', 'mountedRows', 'parentId', 'pluginAnimateRowsConfig', 'reference',
        'region', 'rowHeight', 'scrollTop', 'startIndex', 'store', 'stripedRows', 'theme', 'useInternalId',
        'visibleRows', 'windowId'
    ]),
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
     * Built-in column `type` map, owned by {@link Neo.grid.Columns}. A subclass that declares its own map adds
     * types for its grids ({@link Neo.grid.Columns#resolveColumnClass}).
     * @member {Object} columnTypes
     * @protected
     * @static
     */
    static columnTypes = Columns.columnTypes
    /**
     * @member {Object} delayable
     * @protected
     * @static
     */
    static delayable = {
        onColumnDataFieldChange: {type: 'buffer', timer: 1},
        onResize               : {type: 'buffer', timer: 300}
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
         * Allow the last hideable column to be hidden when the application provides an independent restore control.
         * @member {Boolean} allowHideLastColumn=false
         */
        allowHideLastColumn: false,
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
         * @member {Object|Function|null} body_=null
         * @reactive
         */
        body_: {
            [isDescriptor]: true,
            merge         : (defaultValue, instanceValue) => GridContainer.mergeModuleConfig(defaultValue, instanceValue),
            value         : null
        },
        /**
         * `true` lets users edit cells in place, in the columns which are `editable`. See {@link Neo.grid.plugin.CellEditing}.
         * @member {Boolean} cellEditing_=false
         * @reactive
         */
        cellEditing_: false,
        /**
         * Configs which every column gets, unless it sets them itself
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
         * An entry also configures the header of its column: `text`, `width`, `flex`, `cellAlign` and `sortable` are
         * described with {@link Neo.grid.header.Button}.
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
         * Configs of the toolbar below the rows, a {@link Neo.grid.footer.Toolbar}. It gets the grid's store.
         * @member {Object|null} [footerToolbar_={[isDescriptor]:true,merge:'deep',value:null}]
         * @reactive
         */
        footerToolbar_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Enables a shared header command menu and a persistent Columns button. Pass true for defaults or
         * {module, actions, ...menuConfig} to customize {@link Neo.grid.header.Menu}.
         * @member {Boolean|Function|Object} headerMenu_=false
         * @reactive
         */
        headerMenu_: false,
        /**
         * Config object (or Toolbar class shorthand) for every {@link Neo.grid.header.Toolbar} region created by
         * {@link #headerWrapper}. Reading `grid.headerToolbar` returns the live center toolbar; writing an object
         * on a live grid merges into all header toolbars.
         * @member {Object|Function|null} headerToolbar_=null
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
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * Declarative width breakpoints for moving columns between locked regions.
         * Breakpoint `columns` keys match a column `dataField` or `id`; values are
         * `'start'`, `'end'`, `null`, or `false`.
         * @member {Object|null} responsiveLockPolicy_=null
         * @reactive
         */
        responsiveLockPolicy_: null,
        /**
         * The outer container carries no WAI-ARIA role of its own; the `grid` (or `treegrid`) role lives on
         * {@link #getAriaRoot} so optional chrome such as {@link #searchToolbar} remains outside the ARIA grid.
         * @member {String|null} role=null
         * @reactive
         */
        role: null,
        /**
         * The height of each row in px. With `contentSizedRows` it is the estimate for rows whose height is not known yet.
         * @member {Number} rowHeight_=32
         * @reactive
         */
        rowHeight_: 32,
        /**
         * Optional record search and filter summary above the headers. Null preserves the ordinary grid.
         * A replacement toolbar module must implement syncFromStore().
         * @member {Object|Neo.toolbar.Base|null} searchToolbar_=null
         * @reactive
         */
        searchToolbar_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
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
         * A store the grid builds from a config or class is its own: the grid destroys it with itself or when another
         * store replaces it. A store instance it is given, such as one bound from a state provider, stays alive.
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
     * True from beforeSetStore() to afterSetStore() when the incoming store is one this grid builds.
     * @member {Boolean} #buildsStore=false
     * @private
     */
    #buildsStore = false
    /**
     * The store this grid built from a config or class: destroyed with the grid or when another store replaces it.
     * @member {Neo.data.Store|null} #ownedStore=null
     * @private
     */
    #ownedStore = null
    /**
     * Deduplicates concurrent lazy imports of {@link Neo.grid.plugin.ResponsiveLockPolicy}.
     * @member {Promise<Neo.grid.plugin.ResponsiveLockPolicy|null>|null} #responsiveLockPolicyFlight=null
     * @private
     */
    #responsiveLockPolicyFlight = null
    /**
     * Settles with the plugin `cellEditing` creates behind an import. Null when the plugin was declared
     * in `plugins` or editing was never enabled: `getPlugin('grid-cell-editing')` then answers at once.
     * @member {Promise<Neo.grid.plugin.CellEditing>|null} cellEditingReady=null
     */
    cellEditingReady = null
    /**
     * The Grid-owned command menu, when enabled.
     * @member {Neo.grid.header.Menu|null} headerMenuInstance=null
     */
    headerMenuInstance = null
    /**
     * Configuration installed on the current instance, excluding its reactive actions.
     * @member {Object|null} headerMenuOptions=null
     * @protected
     */
    headerMenuOptions = null
    /**
     * Settles after the current configuration is installed.
     * @member {Promise<Neo.grid.header.Menu|null>|null} headerMenuReady=null
     */
    headerMenuReady = null
    /**
     * Settles with the plugin `responsiveLockPolicy` creates behind an import. Null when the plugin was
     * declared in `plugins` or `responsiveLockPolicy` was never enabled.
     * @member {Promise<Neo.grid.plugin.ResponsiveLockPolicy>|null} responsiveLockPolicyReady=null
     */
    responsiveLockPolicyReady = null
    /**
     * @member {Neo.grid.ScrollManager|null} scrollManager=null
     * @protected
     */
    scrollManager = null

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
     * @summary Unpinned (center-region) columns owned by {@link #columns}.
     * @member {Neo.grid.column.Base[]} centerColumns
     * @protected
     * @readonly
     */
    get centerColumns() {
        return this._columns?.centerColumns || []
    }

    /**
     * @summary The `dataField` of every column that has one, in display order: locked start, center, locked end.
     * {@link #getCellValues} reads these columns by default, so `values[row][column]` maps back to a column.
     * @member {String[]} dataFields
     * @readonly
     */
    get dataFields() {
        return this._columns?.dataFields || []
    }

    /**
     * @summary The active cell-editing session owned by {@link Neo.grid.plugin.CellEditing}, or `null` when idle or absent.
     * @member {Object|null} editSession
     * @readonly
     */
    get editSession() {
        return this.getPlugin('grid-cell-editing')?.session ?? null
    }

    /**
     * @member {Boolean} hasLockedColumns
     * @readonly
     */
    get hasLockedColumns() {
        return this._columns?.hasLockedColumns || false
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
     * @summary End-locked columns owned by {@link #columns}.
     * @member {Neo.grid.column.Base[]} lockedEndColumns
     * @protected
     * @readonly
     */
    get lockedEndColumns() {
        return this._columns?.lockedEndColumns || []
    }

    /**
     * @summary Start-locked columns owned by {@link #columns}.
     * @member {Neo.grid.column.Base[]} lockedStartColumns
     * @protected
     * @readonly
     */
    get lockedStartColumns() {
        return this._columns?.lockedStartColumns || []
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

        me.set({
            horizontalScrollbar: Neo.create(HorizontalScrollbar, {
                appName,
                flex    : 'none',
                parentId: me.id,
                theme   : me.theme,
                windowId
            }),
            verticalScrollbar: Neo.create({
                module         : VerticalScrollbar,
                appName,
                maxScrollHeight: me.view.maxScrollHeight,
                parentId       : me.id,
                rowGeometry    : me.view.rowGeometry,
                rowHeight,
                store,
                theme          : me.theme,
                windowId
            })
        });

        me.items = [me.ariaWrapper, me.horizontalScrollbar];

        if (me.searchToolbar) {
            me.items.unshift(me.searchToolbar)
        }

        if (me.footerToolbar) {
            me.items.push(me.footerToolbar)
        }

        me.items.push(me.verticalScrollbar);

        me.createOrUpdateSubGrids(...me.columns.getRegionHeaderButtons());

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

        if (mounted && me.isDestroyed) {
            return
        }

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
            me.cellEditingReady = me.importCellEditing().then(module => {
                let {appName} = me,
                    // Enabling twice before the first import settles queues a continuation each. A lookup made
                    // before the import cannot reserve the slot, so admission is decided here: the first
                    // continuation to arrive creates the plugin and every later one only carries the config onto it.
                    settled = me.getPlugin('grid-cell-editing'),
                    plugin;

                if (settled) {
                    settled.disabled = !me.cellEditing;
                    return settled
                }

                plugin = me.installPlugin({
                    module  : module.default,
                    appName,
                    // The config can have changed again while the import was in flight
                    disabled: !me.cellEditing
                });

                // The plugin arrives after an import, so rows may have rendered without it
                me.repaintCells();

                return plugin
            })
        }
    }

    /**
     * @summary Updates inherited menu opt-ins while preserving explicit per-column choices.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     */
    afterSetColumnMenu(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.headerWrapper) {
            let wrapper = me.headerWrapper;

            wrapper.syncingColumnMenuState = true;

            try {
                me.columns?.items?.forEach(column => {
                    if (column.columnMenu === null) {
                        let button = me.getButton(column.dataField);

                        if (button) {
                            button.columnMenu = value
                        }
                    }
                })
            } finally {
                wrapper.syncingColumnMenuState = false
            }

            wrapper.syncColumnMenuState();
            me.headerMenuInstance?.refresh()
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
        me.headerMenuInstance?.refresh();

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

            me.view.syncColumnWindows(true)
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

        if (view) {
            view.contentSizedRows = value
        }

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
     * @summary Reconfigures the optional command menu on a constructed Grid.
     * @param {Boolean|Object} value
     */
    afterSetHeaderMenu(value) {
        let me = this;

        if (me.isConstructed) {
            me.headerMenuReady = me.syncHeaderMenu(value)
        }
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
            view.isLoading = value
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
     * Triggered after the mounted config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        let me = this;

        super.afterSetMounted(value, oldValue);

        if (oldValue !== undefined) {
            me.addResizeObserver(value);
            me.getPlugin('grid-cell-editing')?.onOwnerMountedChange(value);

            if (!value && me.headerMenuInstance?.invocation) {
                me.headerMenuInstance.unmount()
            }
        }

        let {scrollManager} = me;

        if (scrollManager) {
            scrollManager.mounted = value
        }
    }

    /**
     * Triggered after the responsiveLockPolicy config got changed. Defers initial lazy plugin import until
     * {@link #onConstructed} so a plugin declared directly in `plugins` attaches synchronously without starting
     * a redundant import.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetResponsiveLockPolicy(value, oldValue) {
        this.isConstructed && this.syncResponsiveLockPolicyPlugin(value, oldValue)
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
            // changes first, so the extent updates below read it.
            if (rowGeometry) {
                rowGeometry.estimate = value
            }

            // rowHeight is also the floor of measured rows. Deriving them again refreshes the geometry if one changed.
            if (rowGeometry) {
                if (!view.refreshMeasuredHeights()) {
                    view.mounted && view.refreshRowGeometry()
                }
            } else if (view?.mounted) {
                view.refreshRowGeometry(true, value < oldValue)
            } else {
                view?.updateScrollHeight()
            }
        }
    }

    /**
     * @summary Replaces optional search chrome without changing the Store-owned search intent.
     * @param {Neo.toolbar.Base|null} value
     * @param {Neo.toolbar.Base|null} oldValue
     */
    afterSetSearchToolbar(value, oldValue) {
        let me = this;

        me.headerMenuInstance?.placeControl(value || me);

        if (oldValue && me.items?.includes(oldValue)) {
            me.remove(oldValue)
        }

        if (value) {
            value.gridContainer = me;
            value.store         = me.store;

            if (me.isConstructed && !me.items.includes(value)) {
                me.insert(0, value)
            }
        }

        me.syncSearchToolbar()
    }

    /**
     * Triggered after the showHeaderFilters config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowHeaderFilters(value, oldValue) {
        if (oldValue !== undefined) {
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
            this.headerWrapper?.getToolbars().forEach(toolbar => {toolbar.sortable = value})
        }
    }

    /**
     * @summary Rebinds data consumers and updates the accessible row count, including on store detach.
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

        // the vertical scrollbar and View follow the store (bodies read it via gridContainer)
        if (me.verticalScrollbar) {
            me.verticalScrollbar.store = value
        }

        me.view?.bindStore(value, oldValue);
        me.ariaWrapper && !me.isDestroying && me.updateRowCount();

        if (me.footerToolbar && me.footerToolbar.store !== value) {
            me.footerToolbar.store = value
        }

        if (me.searchToolbar && me.searchToolbar.store !== value) {
            me.searchToolbar.store = value
        }

        // columns that declare a store config (animatedChange) follow it; any other must not gain a property
        me.columns?.items?.forEach(column => {
            if (column.isConfig('store')) {
                column.store = value
            }
        });

        me.syncValueBandingFields();
        me.syncFilteredHeaders();

        // nothing of the grid follows a replaced store any more, so one it built goes now
        oldValue && oldValue === me.#ownedStore && oldValue.destroy();
        me.#ownedStore = me.#buildsStore ? value : null
    }

    /**
     * @summary Keeps the detached command popup in the Grid's theme.
     * @param {String} value
     * @param {String} oldValue
     */
    afterSetTheme(value, oldValue) {
        let me = this;

        super.afterSetTheme(value, oldValue);

        if (me.headerMenuInstance) {
            me.headerMenuInstance.theme = me.getTheme()
        }
    }

    /**
     * Triggered after the useInternalId config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetUseInternalId(value, oldValue) {
        if (oldValue !== undefined) {
            this.view?.applyUseInternalId(value)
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
     * Triggered after the useTriStateSorting config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetUseTriStateSorting(value, oldValue) {
        if (oldValue !== undefined) {
            this.headerWrapper?.getToolbars().forEach(toolbar => {toolbar.useTriStateSorting = value})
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
        let me              = this,
            {scrollManager} = me;

        super.afterSetWindowId(value, oldValue);

        me._columns?.items?.forEach(column => {column.windowId = value});

        if (me.headerMenuInstance) {
            if (me.headerMenuInstance.invocation) {
                me.headerMenuInstance.unmount()
            }

            me.headerMenuInstance.windowId = value
        }

        if (scrollManager) {
            scrollManager.windowId = value
        }

        me.getPlugin('grid-cell-editing')?.onOwnerWindowIdChange(value, oldValue)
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
        let me = this;

        return me.mergeSubGridConfig({configName: 'body', oldValue, owned: BODY_OWNED_KEYS, targets: me.view ? cfg => me.view.applyBodyConfig(cfg) : null, value})
    }

    /**
     * Triggered before the columns config gets changed.
     * @param {Object[]} value
     * @param {Object[]} oldValue
     * @returns {Neo.grid.Columns|Object[]}
     * @protected
     */
    beforeSetColumns(value, oldValue) {
        if (this.configsApplied) {
            return this.createColumns(value, oldValue)
        }

        return value
    }

    /**
     * Triggered before the footerToolbar config gets changed.
     * @param {Object|Neo.toolbar.Base|null} value
     * @param {Object|Neo.toolbar.Base|null} oldValue
     * @returns {Neo.toolbar.Base|null}
     * @protected
     */
    beforeSetFooterToolbar(value, oldValue) {
        if (!value) {
            return null
        }

        let me = this;

        return ClassSystemUtil.beforeSetInstance(value, FooterToolbar, {
            flex    : 'none',
            parentId: me.id,
            theme   : me.theme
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
        let me = this;

        return me.mergeSubGridConfig({configName: 'headerToolbar', oldValue, owned: HEADER_OWNED_KEYS, targets: me.headerWrapper?.getToolbars(), value})
    }

    /**
     * @summary Creates optional native search chrome with this grid's column and Store context.
     * @param {Object|Neo.toolbar.Base|null} value
     * @param {Neo.toolbar.Base|null}        oldValue
     * @returns {Neo.toolbar.Base|null}
     */
    beforeSetSearchToolbar(value, oldValue) {
        if (!value) {
            return null
        }

        let me = this;

        return ClassSystemUtil.beforeSetInstance(value, SearchToolbar, {
            flex         : 'none',
            gridContainer: me,
            parentId     : me.id,
            store        : me.store,
            theme        : me.theme
        })
    }

    /**
     * Triggered before the store config gets changed.
     * @param {Object|Neo.data.Store|null} value
     * @param {Neo.data.Store}             oldValue
     * @returns {Neo.data.Store|Neo.data.TreeStore|null}
     * @protected
     */
    beforeSetStore(value, oldValue) {
        this.#buildsStore = !!value && Neo.typeOf(value) !== 'NeoInstance';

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
     * @summary Updates existing rows through one store batch, leaving Turbo Mode rows unhydrated.
     * Body updates follow the store's `rowsChange` event. Key, undeclared and calculated fields are ignored.
     * @param {Object[]} records
     */
    bulkUpdateRecords(records) {
        this.store.updateRecords(records)
    }

    /**
     * @summary Creates or updates the grid's {@link Neo.grid.Columns} model and synchronizes sub-grids on runtime replacement.
     *
     * Kept as an override point for subclasses (e.g. {@link Neo.scheduler.Container#createColumns}) that enrich or
     * filter raw column configs before handing them to {@link Neo.grid.Columns#replaceColumns}.
     *
     * @param {Object[]} columns
     * @param {Neo.grid.Columns|Object[]} [oldColumns=this._columns]
     * @returns {Neo.grid.Columns}
     */
    createColumns(columns, oldColumns=this._columns) {
        let me                 = this,
            existingCollection = Neo.typeOf(oldColumns) === 'NeoInstance'
                ? oldColumns
                : Neo.typeOf(me._columns) === 'NeoInstance'
                    ? me._columns
                    : null,
            oldCount           = existingCollection?.count || 0;

        if (existingCollection) {
            existingCollection.replaceColumns(columns);
            me._columns = existingCollection;

            me.createOrUpdateSubGrids(...existingCollection.getRegionHeaderButtons());
            me.afterSetColumns(existingCollection, {count: oldCount});

            return existingCollection
        }

        let collection = Neo.create(Columns, {
            gridContainer: me,
            listeners    : {mutate: me.onColumnsMutate, scope: me}
        });

        collection.replaceColumns(columns);

        return collection
    }

    /**
     * @summary Synchronizes header and body sub-grids by delegating to their respective tier orchestrators
     * ({@link Neo.grid.header.Wrapper#updateHeaders} and {@link Neo.grid.View#updateBodies}).
     * @param {Object[]} [lockedStartButtons]
     * @param {Object[]} [centerButtons]
     * @param {Object[]} [lockedEndButtons]
     * @returns {Boolean} Whether a locked region was added or removed.
     * @protected
     */
    createOrUpdateSubGrids(lockedStartButtons, centerButtons, lockedEndButtons) {
        let me           = this,
            {view}       = me,
            startChanged = Boolean(view.bodyStart) !== (me.lockedStartColumns.length > 0),
            endChanged   = Boolean(view.bodyEnd) !== (me.lockedEndColumns.length > 0);

        if (startChanged) {
            view.body?.invalidateRowProjection()
        }

        me.headerWrapper.updateHeaders(lockedStartButtons, centerButtons, lockedEndButtons);
        view.updateBodies();
        return startChanged || endChanged
    }

    /**
     * @summary Instantiates the grid's {@link Neo.grid.View} once from the merged `view` config.
     *
     * A 14.0 body config's row-owned keys (`animatedRowSorting`, `bufferRowRange`, `pluginAnimateRowsConfig`,
     * `stripedRows`) seed the View's, the configured View wins over the seed, and {@link #getOwnedViewConfig}
     * wins over both.
     * @param {Object|Function|null} viewConfig
     * @returns {Neo.grid.View}
     * @protected
     */
    createView(viewConfig) {
        let me         = this,
            bodyConfig = me.getBodyConfig();

        return ClassSystemUtil.beforeSetInstance({
            ...Object.hasOwn(bodyConfig || {}, 'animatedRowSorting')      && {animatedRowSorting     : bodyConfig.animatedRowSorting},
            ...Object.hasOwn(bodyConfig || {}, 'bufferRowRange')          && {bufferRowRange         : bodyConfig.bufferRowRange},
            ...Object.hasOwn(bodyConfig || {}, 'pluginAnimateRowsConfig') && {pluginAnimateRowsConfig: bodyConfig.pluginAnimateRowsConfig},
            ...Object.hasOwn(bodyConfig || {}, 'stripedRows')             && {stripedRows            : bodyConfig.stripedRows},
            ...me.constructor.toViewConfig(viewConfig),
            ...me.getOwnedViewConfig()
        }, View)
    }

    /**
     * @param {...*} args
     */
    destroy(...args) {
        let me    = this,
            store = me.#ownedStore;

        // the store this grid built goes last, once nothing of the grid follows it
        me.#ownedStore = null;

        me.headerMenuInstance?.destroy(true, false);
        me.headerMenuInstance = null;
        me.store              = null; // remove the listeners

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

        super.destroy(...args);

        store?.destroy()
    }

    /**
     * @summary Downloads `toCsv()` as a file. A worker cannot start a download, so the main thread's
     * `Neo.main.addon.FileDownload` does it, loaded on demand: an app that never exports never loads it.
     * With `records` omitted, an incomplete population resolves to `{refused: true, reason: 'incomplete-population'}`.
     * Pass `records: grid.store.items` to download the rows the store currently holds.
     * @param {Object} [options={}] The `toCsv()` options, plus `fileName`
     * @param {String} [options.fileName='export.csv'] Name of the downloaded file
     * @returns {Promise<Boolean|Object>} True once the browser has the download, or the refusal without a download
     */
    async exportCsv({fileName='export.csv', ...options}={}) {
        let me      = this,
            content = me.toCsv(options);

        if (typeof content !== 'string') {
            return content
        }

        let addon = await Neo.currentWorker.getAddon('FileDownload', me.windowId);

        return addon.saveText({content, fileName, mimeType: 'text/csv', windowId: me.windowId})
    }

    /**
     * @summary Delegates WAI-ARIA region column offset calculation to {@link Neo.grid.Columns#getAriaColumnOffset}.
     * @param {'start'|'center'|'end'} region
     * @returns {Number}
     */
    getAriaColumnOffset(region) {
        return this._columns?.getAriaColumnOffset(region) || 0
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
     * @summary Returns the raw merged `body` config object without passing through {@link #beforeGetBody}.
     * @returns {Object|null}
     * @protected
     */
    getBodyConfig() {
        return this._body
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
     * @param {Neo.data.Record[]|Object[]} [options.records=this.store.items] Rows in order. Pass `grid.store.items` to read resident rows.
     * @returns {Array[]|Object} `values[rowIndex][columnIndex]` or `{refused: true, reason: 'incomplete-population'}`
     *     when `records` is omitted and the population is incomplete
     */
    getCellValues({dataFields, mode='export', records}={}) {
        if (mode !== 'export' && mode !== 'raw') {
            throw new Error(`Neo.grid.Container#getCellValues: unknown mode '${mode}'`)
        }

        let me = this;

        if (dataFields === undefined) {
            dataFields = me.dataFields
        }

        if (records === undefined) {
            if (me.store.isPopulationIncomplete()) {
                return {refused: true, reason: 'incomplete-population'}
            }

            records = me.store.items
        }

        // Export sees the full inventory, including a configured column hidden on screen.
        let columns = dataFields.map(dataField => me.columns.get(dataField));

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
     * @summary The id of a region's part of the header group row. It is stable for the grid's lifetime, so the
     * horizontal scroll sync can follow the centre part while group rows come and go.
     * @param {String} region 'start', 'center' or 'end'
     * @returns {String}
     */
    getGroupHeaderPartId(region) {
        return `${this.id}__header-group-${region}`
    }

    /**
     * @summary Returns the raw merged `headerToolbar` config object without passing through {@link #beforeGetHeaderToolbar}.
     * @returns {Object|null}
     * @protected
     */
    getHeaderToolbarConfig() {
        return this._headerToolbar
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
            appName         : me.appName,
            contentSizedRows: me.contentSizedRows,
            flex            : 1,
            gridContainer   : me,
            isLoading       : me.isLoading,
            theme           : me.theme,
            windowId        : me.windowId
        }
    }

    /**
     * @summary Resolves a record id in the identity mode that produced it.
     *
     * A logical cell id and an edit session both carry the record id {@link Neo.grid.Body#getRecordId} wrote:
     * the store's internal id while {@link #useInternalId} is on, the business key otherwise. The Store's general
     * lookup checks the business key first, so a record whose key happens to equal a live internal id would be
     * answered instead of the record the id names. Each mode resolves STRICTLY in its own map: internal mode
     * consults only the internal id maps, hydrating a Turbo Mode row it finds; key mode consults only the business
     * key map via {@link Neo.data.Store#getRow}, never the internal id map an absent key would otherwise bleed
     * into, and keeps the integer-key retry a DOM dataset's string id needs.
     * @param {String|Number} id
     * @returns {Neo.data.Model|null}
     * @protected
     */
    getRecordById(id) {
        let {store} = this;

        if (!store) {
            return null
        }

        let row;

        if (this.useInternalId) {
            row = store.getByInternalId(id) ?? store.allItems?.getByInternalId(id) ?? null
        } else {
            row = store.getRow(id) ??
                (store.getKeyType()?.startsWith('int') && /^-?\d+$/.test(id) ? store.getRow(Number(id)) : null)
        }

        return row ? store.hydrateRecord(row) : null
    }

    /**
     * @summary Adds the columns, whose sheets style the cells.
     * @returns {Neo.core.Base[]}
     * @protected
     */
    getThemedParts() {
        return [...super.getThemedParts(), ...this.columns?.items || []]
    }

    /**
     * @summary Loads the plugin `cellEditing` creates. A grid whose edits write elsewhere loads a subclass of
     * {@link Neo.grid.plugin.CellEditing} here, which keeps its ntype.
     * @returns {Promise<Object>} the plugin's module
     * @protected
     */
    importCellEditing() {
        return import('./plugin/CellEditing.mjs')
    }

    /**
     * @summary True while the Store holds an effective header-owned contribution, inline or picker, for the field.
     * A cleared inline field keeps its filter with an empty value, which is not effective; application filters
     * and the record search are not a column's own state.
     * @param {String|null} dataField
     * @returns {Boolean}
     */
    isColumnFiltered(dataField) {
        let {store} = this;

        return !!store && !!dataField && ['header-inline', 'header-picker'].some(role => store.getFilter(dataField, role)?.effective)
    }

    /**
     * @summary Loads the default command-menu class used when {@link #headerMenu} omits `module`.
     * @returns {Promise<Function>}
     * @protected
     */
    async loadHeaderMenuModule() {
        return (await import('./header/Menu.mjs')).default
    }

    /**
     * @summary Sizes newly created region bodies before their View computes mounted columns and repaints.
     * @returns {Promise<void>}
     * @protected
     */
    async measureColumnRegions() {
        let me = this;

        await me.passSizeToBody();

        if (!me.isDestroyed) {
            me.view.syncColumnWindows(true)
        }
    }

    /**
     * @summary Normalizes a sub-grid config (`body` or `headerToolbar`), rejecting pre-created instances and
     * merging live object writes into all mounted regions while keeping grid/orchestrator-owned keys untouched.
     * @param {Object}                      data
     * @param {String}                      [data.backingKey] Private backing field key (defaults to `_${configName}`)
     * @param {String}                      data.configName   Public config name used in error diagnostics
     * @param {Object|null}                 data.oldValue     Previously stored normalized config
     * @param {Set<String>}                 data.owned        Config keys reserved by the grid or orchestrator
     * @param {Object[]|Function|undefined} data.targets      Live targets array or applier callback receiving filtered config keys
     * @param {Object|Function|null}        data.value        Incoming config object, class shorthand, or null
     * @returns {Object|null}
     * @protected
     */
    mergeSubGridConfig({backingKey, configName, oldValue, owned, targets, value}) {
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

            this[backingKey ?? `_${configName}`] = merged;
            typeof targets === 'function' ? targets(filtered) : targets.forEach(target => target.set(filtered));
            return merged
        }

        return oldValue
    }

    /**
     * @summary Buffered handler for `grid.column.Base#afterSetDataField`: re-syncs value-banding fields and repaints all bodies once after synchronous property updates settle.
     */
    onColumnDataFieldChange() {
        this.syncValueBandingFields();
        this.repaintCells()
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
     * @summary Triggered by `grid.column.Base#afterSetLocked`. Holds an active cell edit while
     * {@link Neo.grid.Columns} syncs header-group siblings and commits the new region order, then
     * refreshes header sizes and body rows.
     * @param {Neo.grid.column.Base} column
     */
    async onColumnLockChange(column) {
        let me = this;

        // A sibling taking its group's region re-enters here through its own afterSetLocked: the first call re-sorts
        if (me.columns?.syncingGroupLock) {
            return
        }

        let cellEditing = me.getPlugin('grid-cell-editing'),
            holds       = !!cellEditing?.session;

        me.columns.syncHeaderGroupLock(column);

        // An open edit leaves its cell before the bodies swap columns, and returns once they have, or failed to
        holds && await cellEditing.holdEdit();

        try {
            me.columns.commitLockOrder();

            await Promise.all(me.headerWrapper.getToolbars().map(toolbar => toolbar.passSizeToBody()));

            if (me.isDestroyed) {
                return
            }

            // Force a full row re-render across all bodies in one View flush
            me.view.createViewData(false, true)
        } finally {
            holds && cellEditing.releaseEdit()
        }
    }

    /**
     * @summary Reprojects the shown headers and cells, preserving resized widths and unrelated selection.
     * @param {Neo.grid.column.Base} column
     */
    onColumnVisibilityChange(column) {
        let me              = this,
            {columns, view} = me,
            {dataField}     = column;

        if (column.hidden) {
            let button = me.getButton(dataField),
                editor = me.getPlugin('grid-cell-editing'),
                model  = view.selectionModel;

            if (button?.flex === 'none' && Neo.isNumber(button.width)) {
                column.width = button.width;
                column.flex  = 'none'
            }

            let editing = editor?.session?.dataField === dataField,
                refocus = button?.containsFocus || (editing && editor.session.editor.containsFocus);

            if (editing) {
                editor.cancelEdit('columnHidden')
            }

            if (refocus) {
                view.focus()
            }

            for (let id of [...view.selectedCells]) {
                if (view.getDataField(id) === dataField) {
                    model.deselect(id)
                }
            }

            if (model?.selectedColumns?.includes(dataField)) {
                model.setSelectedColumns(model.selectedColumns.filter(field => field !== dataField))
            }
        }

        columns.refreshRegions();

        let regionsChanged = me.createOrUpdateSubGrids(...columns.getRegionHeaderButtons(true));

        if (regionsChanged && me.scrollManager?.mounted) {
            me.scrollManager.syncRowRegionAddons()
        }

        if (column.wrapText) {
            view.resetRowHeights()
        }

        me.syncFilteredHeaders();
        me.measureColumnRegions()
    }

    /**
     * @param {Object} data
     */
    onColumnsMutate(data) {
        let me = this;

        // An add or a remove on the collection: its move, lock commit and column replacement refresh themselves
        me.columns.refreshRegions();

        me.createOrUpdateSubGrids();

        me.headerWrapper.applyColumnButtonOrder(me.lockedStartColumns, me.centerColumns, me.lockedEndColumns);
        me.measureColumnRegions();

        me.updateColCount();
        me.syncSearchToolbar();
        me.headerMenuInstance?.refresh()
    }

    /**
     *
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.scrollManager = Neo.create({
            module          : ScrollManager,
            gridBody        : me.body,
            gridContainer   : me,
            rowScrollPinning: me.useRowScrollPinning,
            windowId        : me.windowId
        });

        me.responsiveLockPolicy && me.syncResponsiveLockPolicyPlugin(me.responsiveLockPolicy);

        if (me.headerMenu) {
            me.headerMenuReady = me.syncHeaderMenu(me.headerMenu)
        }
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

        if (me.responsiveLockPolicy) {
            let plugin = me.getPlugin('grid-responsive-lock-policy') || await me.responsiveLockPolicyReady?.catch(() => null);

            if (me.isDestroyed) {
                return
            }

            plugin?.apply(data)
        }

        await me.passSizeToBody(true);

        // The delivery is buffered, so the grid can be gone by now
        if (me.isDestroyed) {
            return
        }

        me.view.syncColumnWindows(false);

        await me.headerToolbar.passSizeToBody(false, false);

        if (me.isDestroyed) {
            return
        }

        me.view.createViewData();

        // Showing a previously hidden grid at its original widths skips refreshColumns(true), so resume
        // any pending content-sized row measurement (e.g. a font refresh deferred while 0x0) directly.
        me.view.rowGeometry && me.view.fire('rowMeasureRequest');

        await me.restoreLostScroll()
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
            totalCount = data.total ? data.total : me.store.count;

        me.updateRowCount(totalCount);
        me.syncFilteredHeaders()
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
     * @summary Measures the view and the container and passes the body size downstream.
     *
     * Reads LAYOUT-box metrics (`getLayoutRect()`), never `getBoundingClientRect()`: this async
     * measurement races presentation windows (a committed dock resize triggers it while DockFlip
     * still scale-transforms the pane), and visual rects sampled mid-motion would persist as
     * poisoned `containerWidth`/`availableHeight` until an unrelated resize.
     * @param {Boolean} [silent=false]
     * @returns {Promise<void>}
     */
    async passSizeToBody(silent=false) {
        let me                    = this,
            generation            = me.passSizeToBodyGeneration = (me.passSizeToBodyGeneration || 0) + 1,
            {headerToolbar, view} = me,
            containerRect, headerRect, scrollbar, viewRect;

        // `view` resolves nothing once the grid is gone, as a late (buffered) resize delivery can find it
        for (let attempt = 0; attempt < 20; attempt++) {
            if (!view || me.isDestroyed || generation !== me.passSizeToBodyGeneration) {
                return
            }

            [containerRect, headerRect, viewRect] = await me.getLayoutRect([me.id, headerToolbar.id, view.id]);

            if (me.isDestroyed || generation !== me.passSizeToBodyGeneration || !containerRect || (containerRect.height === 0 && containerRect.width === 0)) {
                return
            }

            if (containerRect.height !== headerRect.height) {
                break
            }

            if (attempt === 19) {
                return
            }

            await me.timeout(100).catch(err => {
                if (err !== Neo.isDestroyed) {
                    throw err
                }
            })
        }

        // The view and scrollbar share the positioned grid as their offset parent. Layout coordinates
        // also stay valid while an ancestor presents a transformed dock transition.
        scrollbar = me.verticalScrollbar;
        scrollbar && (scrollbar.style = {...scrollbar.style, bottom: 'auto', height: `${viewRect.height}px`, top: `${viewRect.top}px`});

        // Horizontal width belongs to each body; vertical height belongs to the View once.
        view.applyContainerSize({availableHeight: viewRect.height, containerWidth: containerRect.width, silent})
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
     * @summary Re-renders every mounted row of every body in one View flush, including rows whose record and index did not change.
     *
     * The single public repaint entry for state a cell derives from the grid rather than from its record.
     */
    repaintCells() {
        this.view?.createViewData(false, true)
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

        if (!view || !(scrollManager.scrollLeft !== 0 || view.scrollTop > 0)) {
            return
        }

        let [bar, viewport] = await Neo.main.DomAccess.getAttributes({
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
            scrollTop    = view.scrollTop - view.pageOffset;

        scrollLeft !== 0 && bar?.scrollLeft === 0 && Neo.main.DomAccess.scrollTo({
            direction: 'left', id: horizontalScrollbar.id, value: scrollLeft, windowId
        });

        scrollTop > 0 && viewport?.scrollTop === 0 && Neo.main.DomAccess.scrollTo({
            direction: 'top', id: view.id, value: scrollTop, windowId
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
     * @summary Projects each header's filtered state from the Store, in every header region, whichever surface or
     * caller changed the filters.
     * @protected
     */
    syncFilteredHeaders() {
        let me      = this,
            sorters = me.store?.sorters,
            first   = sorters?.[0];

        me.headerWrapper?.getToolbars().forEach(toolbar => {
            toolbar.items.forEach(button => {
                button.isFiltered = me.isColumnFiltered(button.dataField);
                button.sortable && button.syncSorting?.(first && button.dataField === first.property ? first.direction : null)
            })
        });

        me.headerMenuInstance?.refresh()
    }

    /**
     * @summary Loads the command menu only for opted-in grids. A superseded import cannot install a retired configuration.
     * @param {Boolean|Object} value
     * @returns {Promise<Neo.grid.header.Menu|null>}
     * @protected
     */
    async syncHeaderMenu(value) {
        let me                            = this,
            {actions, module, ...options} = Neo.typeOf(value) === 'NeoClass' ? {module: value} : value || {};

        if (value) {
            let Menu = module || await me.loadHeaderMenuModule();

            if (me.isDestroyed || me.isDestroying || me.headerMenu !== value) {
                return null
            }

            let previous = me.headerMenuInstance,
                open     = previous?.invocation;

            if (previous?.constructor === Menu && Neo.isEqual(me.headerMenuOptions, options)) {
                previous.actions = actions ?? null;
                return previous
            }

            previous?.destroy(true, false);
            me.headerMenuOptions = options;

            let menu = me.headerMenuInstance = Neo.create(Menu, {
                ...options,
                actions        : actions ?? null,
                appName        : me.appName,
                parentComponent: me,
                parentId       : 'document.body',
                theme          : me.getTheme(),
                windowId       : me.windowId
            });

            menu.placeControl(me.searchToolbar || me);

            if (open) {
                menu.openFor(open.button)
            }
        } else {
            let menu = me.headerMenuInstance;

            me.headerMenuInstance = null;
            me.headerMenuOptions  = null;
            menu?.destroy(true, false);

            if (menu && !me.allowHideLastColumn && !me.columns.items.some(col => col.hideable && !col.hidden)) {
                let first = me.columns.items.find(col => col.hideable);

                if (first) {
                    first.hidden = false
                }
            }
        }

        me.headerWrapper.syncColumnMenuState();
        return me.headerMenuInstance
    }

    /**
     * @summary Lazily imports and syncs {@link Neo.grid.plugin.ResponsiveLockPolicy} when `responsiveLockPolicy` is set.
     *
     * Deduplicates concurrent imports, leaves a destroyed container untouched, and skips importing when the plugin
     * was already declared directly in `plugins`.
     * @param {Object|null} value
     * @param {Object|null} [oldValue]
     * @protected
     */
    syncResponsiveLockPolicyPlugin(value, oldValue) {
        let me     = this,
            plugin = me.getPlugin('grid-responsive-lock-policy');

        if (plugin) {
            if (oldValue !== undefined || value) {
                plugin.set({disabled: !value, policy: value})
            }
        } else if (value) {
            me.responsiveLockPolicyReady = me.#responsiveLockPolicyFlight ??= import('./plugin/ResponsiveLockPolicy.mjs')
                .then(module => {
                    if (me.isDestroyed) {
                        return null
                    }

                    let settled = me.getPlugin('grid-responsive-lock-policy');

                    if (settled) {
                        settled.set({disabled: !me.responsiveLockPolicy, policy: me.responsiveLockPolicy});
                        return settled
                    }

                    let plugins = me.plugins || [];

                    plugins.push({
                        module  : module.default,
                        appName : me.appName,
                        disabled: !me.responsiveLockPolicy,
                        policy  : me.responsiveLockPolicy
                    });

                    me.plugins = plugins;

                    return me.getPlugin('grid-responsive-lock-policy')
                })
                .finally(() => {
                    me.#responsiveLockPolicyFlight = null
                })
        }
    }

    /**
     * @summary Refreshes search chrome only after its descriptor has become a constructed toolbar.
     * @protected
     */
    syncSearchToolbar() {
        let toolbar = this.searchToolbar;

        if (toolbar?.isConstructed) {
            toolbar.syncFromStore()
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
     * @param {Object}                     [options={}]
     * @param {String}                     [options.delimiter=',']            Field separator
     * @param {Boolean}                    [options.escapeFormulas=true]      False writes formula-like strings unchanged
     * @param {Boolean}                    [options.header=true]              False omits the header line
     * @param {Neo.data.Record[]|Object[]} [options.records=this.store.items] Rows in order. Pass `grid.store.items` to serialize resident rows.
     * @returns {String|Object} CSV text or `{refused: true, reason: 'incomplete-population'}`
     *     when `records` is omitted and the population is incomplete
     */
    toCsv({delimiter=',', escapeFormulas=true, header=true, records}={}) {
        let me           = this,
            {dataFields} = me,
            lines        = [],
            field        = value => {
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
            lines.push(dataFields.map(dataField => field(me.getButton(dataField)?.text ?? me.columns.get(dataField)?.text ?? dataField)).join(delimiter))
        }

        let rows = me.getCellValues({dataFields, records});

        if (!Array.isArray(rows)) {
            return rows
        }

        rows.forEach(row => {
            lines.push(row.map(field).join(delimiter))
        });

        return lines.join('\r\n')
    }

    /**
     * Serializes the instance into a JSON-compatible object for the Neural Link.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            body              : me.body?.toJSON(),
            cellEditing       : me.cellEditing,
            columnMenu        : me.columnMenu,
            columns           : me.columns?.items.map(item => item.toJSON()),
            footerToolbar     : me.footerToolbar?.toJSON(),
            headerToolbar     : me.headerToolbar?.toJSON(),
            rowHeight         : me.rowHeight,
            scrollManager     : me.scrollManager?.toJSON(),
            searchToolbar     : me.searchToolbar?.toJSON(),
            showHeaderFilters : me.showHeaderFilters,
            sortable          : me.sortable,
            store             : me.store?.toJSON(),
            useTriStateSorting: me.useTriStateSorting
        }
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
     * @param {Boolean} [silent=false]
     */
    updateColCount(silent=false) {
        let me = this;

        me.getAriaRoot()['aria-colcount'] = me.columns.count;

        me.scrollManager?.syncRowRegionAddons();

        !silent && me.ariaWrapper.update()
    }

    /**
     * @summary Counts header rows even when no store is attached.
     * @param {Number} [count] The total number of records. Defaults to the bound store's count.
     * @param {Boolean} [silent=false]
     */
    updateRowCount(count, silent=false) {
        let me = this;

        me.getAriaRoot()['aria-rowcount'] = (count ?? me.store?.count ?? 0) + me.headerRowCount;
        !silent && me.ariaWrapper.update()
    }
}

/**
 * Fires when the grid gains or loses a body, because columns got locked or unlocked.
 * @event bodiesChange
 * @param {Object}             data
 * @param {Neo.grid.Body[]}    data.bodies    All bodies, from left to right
 * @param {Neo.grid.Body}      data.body      The one in the middle
 * @param {Neo.grid.Body|null} data.bodyEnd   The one of the columns locked at the end
 * @param {Neo.grid.Body|null} data.bodyStart The one of the columns locked at the start
 * @protected
 */

/**
 * Fires when a cell gets clicked. A click inside an open cell editor does not count.
 * @event cellClick
 * @param {Object}          data
 * @param {Neo.grid.Body}   data.body      The body that drew the cell
 * @param {Object}          data.data      The data of the DOM event
 * @param {String}          data.dataField The `dataField` of the column
 * @param {Neo.data.Record} data.record    The record of the row
 */

/**
 * Fires when a cell gets double-clicked. A click inside an open cell editor does not count.
 * @event cellDoubleClick
 * @param {Object}          data
 * @param {Neo.grid.Body}   data.body      The body that drew the cell
 * @param {Object}          data.data      The data of the DOM event
 * @param {String}          data.dataField The `dataField` of the column
 * @param {Neo.data.Record} data.record    The record of the row
 */

/**
 * Fires when a cell edit ends without saving. Needs {@link Neo.grid.plugin.CellEditing}.
 * @event cellEditCancel
 * @param {Object}               data
 * @param {String}               data.dataField The `dataField` of the column
 * @param {String}               data.reason    `'escape'`, `'notEditable'`, `'columnHidden'`, `'disabled'`,
 * `'destroy'`, `'projectionLoss'` or `'api'`; see {@link Neo.grid.plugin.CellEditing#cancelEdit}
 * @param {Neo.data.Record|null} data.record    Null when the store no longer has it
 */

/**
 * Fires after a row of a tree grid was collapsed by its icon, a key or `toggleTreeNode()`.
 * @event collapse
 * @param {Object}          data
 * @param {Neo.data.Record} data.record
 */

/**
 * Fires when a row of a tree grid gets expanded by its icon, a key or `toggleTreeNode()`. Children that load later may
 * still be on their way.
 * @event expand
 * @param {Object}          data
 * @param {Neo.data.Record} data.record
 */

/**
 * Fires when a row gets clicked. A click inside an open cell editor does not count.
 * @event rowClick
 * @param {Object}          data
 * @param {Neo.grid.Body}   data.body      The body that drew the row
 * @param {Object}          data.data      The data of the DOM event
 * @param {Neo.data.Record} data.record    The record of the row
 */

/**
 * Fires when a row gets right-clicked. A click inside an open cell editor does not count.
 * @event rowContextMenu
 * @param {Object}          data
 * @param {Neo.grid.Body}   data.body      The body that drew the row
 * @param {Object}          data.data      The data of the DOM event
 * @param {Neo.data.Record} data.record    The record of the row
 */

/**
 * Fires when a row gets double-clicked. A click inside an open cell editor does not count.
 * @event rowDoubleClick
 * @param {Object}          data
 * @param {Neo.grid.Body}   data.body      The body that drew the row
 * @param {Object}          data.data      The data of the DOM event
 * @param {Neo.data.Record} data.record    The record of the row
 */

export default Neo.setupClass(GridContainer);
