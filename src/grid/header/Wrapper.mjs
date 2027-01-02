import BaseContainer   from '../../container/Base.mjs';
import ClassSystemUtil from '../../util/ClassSystem.mjs';
import GroupRow        from './GroupRow.mjs';
import Toolbar         from './Toolbar.mjs';
import VDomUpdate      from '../../manager/VDomUpdate.mjs';
import VNodeUtil       from '../../util/VNode.mjs';

/**
 * @summary The dedicated orchestrator for a grid's header region within the multi-body architecture.
 *
 * `Neo.grid.header.Wrapper` is the header-side counterpart to {@link Neo.grid.View} (which owns the bodies).
 * It creates and owns all up-to-three header toolbars of a multi-body grid from {@link Neo.grid.Container#headerToolbar}:
 *
 * 1. `headerStart` — the locked-start toolbar (created on demand, owned here).
 * 2. `headerToolbar` — the scrollable centre toolbar (created and owned here).
 * 3. `headerEnd` — the locked-end toolbar (created on demand, owned here).
 *
 * Extracting this responsibility out of `grid.Container` removes header instantiation and column-button
 * orchestration from the macro layout layer, so header concerns no longer thrash unrelated domains (body
 * rendering, selection models) during column mutations. This mirrors `grid.View` owning the body lifecycle.
 *
 * @class Neo.grid.header.Wrapper
 * @extends Neo.container.Base
 */
class Wrapper extends BaseContainer {
    static config = {
        /**
         * @member {String} className='Neo.grid.header.Wrapper'
         * @protected
         */
        className: 'Neo.grid.header.Wrapper',
        /**
         * @member {String} ntype='grid-header-wrapper'
         * @protected
         */
        ntype: 'grid-header-wrapper',
        /**
         * @member {String[]} baseCls=['neo-grid-header-wrapper','neo-header-wrapper']
         * @protected
         */
        baseCls: ['neo-grid-header-wrapper', 'neo-header-wrapper'],
        /**
         * @member {String} flex='none'
         */
        flex: 'none',
        /**
         * Back-reference to the owning grid.Container (the macro layer). The Wrapper reaches up to the
         * container for the column distribution and raw `headerToolbar` config.
         * @member {Neo.grid.Container|null} gridContainer=null
         */
        gridContainer: null,
        /**
         * The row of header groups above the leaf headers. Created while a column carries a `headerGroup`, destroyed
         * once none does. Owned by this Wrapper, which is its first item.
         * @member {Neo.grid.header.GroupRow|null} groupRow=null
         * @protected
         */
        groupRow: null,
        /**
         * The locked-end header toolbar. Created on demand when end-locked columns exist; destroyed once
         * they no longer do. Owned by this Wrapper.
         * @member {Neo.grid.header.Toolbar|null} headerEnd=null
         * @protected
         */
        headerEnd: null,
        /**
         * The locked-start header toolbar. Created on demand when start-locked columns exist; destroyed
         * once they no longer do. Owned by this Wrapper.
         * @member {Neo.grid.header.Toolbar|null} headerStart=null
         * @protected
         */
        headerStart: null,
        /**
         * The scrollable center header toolbar. Created from the grid's `headerToolbar` config and owned by this Wrapper.
         * @member {Neo.grid.header.Toolbar|null} headerToolbar=null
         * @protected
         */
        headerToolbar: null,
        /**
         * @member {Object} layout={ntype:'hbox',align:'stretch'}
         * @protected
         */
        layout: {ntype: 'hbox', align: 'stretch'}
    }

    /**
     * Emptied locked-region toolbars finishing an in-flight VDOM batch before final destruction.
     * @member {Set<Neo.grid.header.Toolbar>} #retiringToolbars
     */
    #retiringToolbars = new Set()
    /**
     * @member {Boolean} syncingColumnMenuState=false
     * @protected
     */
    syncingColumnMenuState = false

    /**
     * @summary Registers main-thread context-menu prevention when a detached grid is attached or moved to a window.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        if (value && (this.hasColumnMenus() || this.gridContainer?.headerMenuInstance)) {
            Neo.main.DomEvents.registerPreventDefaultTargets({
                cls: ['neo-grid-menu-hint', 'neo-grid-command-entry', 'neo-grid-header-commands'], name: 'contextmenu', windowId: value
            })
        }
    }

    /**
     * Re-homes and re-orders the column header buttons across the locked-start, centre and locked-end
     * toolbars to match the current column-collection order. Invoked by
     * {@link Neo.grid.Container#onColumnsMutate} after a column mutation.
     *
     * Cross-toolbar moves delegate to {@link Neo.container.Base#insert}, whose cross-parent handling
     * silently detaches the button from its old toolbar (keepMounted) and flushes a single update at
     * the lowest common ancestor (this Wrapper). The vdom diff then sees the move as a move and keeps
     * the DOM node alive — an uncoordinated remove + add pair diffs the two toolbars independently,
     * which destroys the node on the source side before the target side can adopt it.
     *
     * Each button takes its column's `locked` as it is placed, so its region class follows a runtime lock change.
     * @param {Object[]} lockedStartColumns
     * @param {Object[]} centerColumns
     * @param {Object[]} lockedEndColumns
     */
    applyColumnButtonOrder(lockedStartColumns, centerColumns, lockedEndColumns) {
        let me          = this,
            applyRegion = (columns, toolbar) => {
                columns.forEach((col, targetIndex) => {
                    let btn = me.getButton(col.dataField);

                    if (btn) {
                        btn.locked = col.locked;

                        if (btn.parentId !== toolbar.id) {
                            toolbar.insert(targetIndex, btn)
                        } else {
                            let currentIndex = toolbar.indexOf(btn);

                            if (currentIndex !== targetIndex) {
                                toolbar.moveTo(currentIndex, targetIndex)
                            }
                        }
                    }
                })
            };

        applyRegion(lockedStartColumns, me.headerStart);
        applyRegion(centerColumns,      me.headerToolbar);
        applyRegion(lockedEndColumns,   me.headerEnd);

        // Re-homed and shifted buttons, and every button after a region count changes, re-sync
        me.getToolbars().forEach(toolbar => {
            toolbar.syncAriaColumnIndexes() && toolbar.update()
        });

        me.syncAriaRows()
    }

    /**
     * @summary Creates one header toolbar from the grid's `headerToolbar` config for the given region.
     *
     * An `id` or `reference` in the grid's `headerToolbar` config names the center toolbar only; locked
     * toolbars receive fresh ids and no reference.
     * @param {Object[]} items
     * @param {'start'|'end'|null} [layoutLock=null]
     * @returns {Neo.grid.header.Toolbar}
     * @protected
     */
    createToolbar(items, layoutLock=null) {
        let me              = this,
            {gridContainer} = me,
            center          = me.headerToolbar,
            rawConfig       = gridContainer.getHeaderToolbarConfig(),
            toolbarConfig   = rawConfig ? Neo.clone(rawConfig, true, true) : {},
            headerWide      = source => ({
                showHeaderFilters : source.showHeaderFilters,
                sortable          : source.sortable,
                useTriStateSorting: source.useTriStateSorting
            });

        if (layoutLock) {
            delete toolbarConfig.id;
            toolbarConfig.reference = null
        }

        // The center toolbar starts from the grid's values under its config. A toolbar created later takes the
        // center's current values, so the header stays uniform whatever changed in between.
        return ClassSystemUtil.beforeSetInstance({
            ...headerWide(gridContainer),
            ...toolbarConfig,
            ...center && headerWide(center),
            appName: gridContainer.appName,
            flex   : layoutLock ? 'none' : 1,
            gridContainer,
            items,
            ...layoutLock ? {layoutLock} : {},
            parentId: me.id,
            theme   : gridContainer.theme,
            windowId: gridContainer.windowId
        }, Toolbar)
    }

    /**
     * @summary Destroys any retired locked-region toolbars still finishing their final VDOM flight before teardown.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        for (let toolbar of me.#retiringToolbars) {
            !toolbar.isDestroyed && toolbar.destroy()
        }

        me.#retiringToolbars.clear();
        super.destroy(...args)
    }

    /**
     * Returns the header.Button matching a given dataField, searching the locked-start, centre and
     * locked-end toolbars in order.
     * @param {String} dataField
     * @returns {Neo.grid.header.Button|null}
     */
    getButton(dataField) {
        let me = this;

        return me.headerStart?.getColumn(dataField) ||
               me.headerToolbar?.getColumn(dataField) ||
               me.headerEnd?.getColumn(dataField) ||
               null
    }

    /**
     * @summary Returns the first active column-menu plugin in this header wrapper, if any.
     * @returns {Neo.grid.header.plugin.Menu|null}
     */
    getMenuPlugin() {
        for (let toolbar of this.getToolbars()) {
            for (let item of toolbar.items || []) {
                let plugin = item.getPlugin('plugin-grid-header-menu');

                if (plugin) {
                    return plugin
                }
            }
        }

        return null
    }

    /**
     * @summary The header toolbars from left to right: locked start, centre, locked end. Absent regions are skipped.
     * Header-wide state (sort, header settings) walks these, so a locked column never misses it.
     * @returns {Neo.grid.header.Toolbar[]}
     */
    getToolbars() {
        let me = this;

        return [me.headerStart, me.headerToolbar, me.headerEnd].filter(Boolean)
    }

    /**
     * @summary True while at least one header button in this grid enables its value menu.
     * @returns {Boolean}
     */
    hasColumnMenus() {
        return this.getToolbars().some(toolbar => (toolbar.items || []).some(item => item.columnMenu === true))
    }

    /**
     * @summary Installs delegated header context-menu and keyboard listeners for menu-disabled column hints.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.addDomListeners([
            {contextmenu: me.onHeaderContextMenu, scope: me},
            {keydown: {fn: me.onHeaderKeyDown, scope: me, bubble: true}}
        ])
    }

    /**
     * @summary Shows the disabled-column hint on right-click of a menu-disabled header in a menu-enabled grid.
     * @param {Object} data
     */
    onHeaderContextMenu(data) {
        let me     = this,
            button = me.resolveHeaderButton(data);

        if (me.openHeaderCommands(button, data)) {
            return
        }

        let menu = me.getMenuPlugin();

        if (!menu || !button || button.columnMenu || !me.hasColumnMenus()) {
            menu?.closeHint();
            return
        }

        if (!menu.isFilterFieldEvent(data, button)) {
            menu.openHint(button)
        }
    }

    /**
     * @summary Supports keyboard context-menu invocation and Escape dismissal on menu-disabled headers.
     * @param {Object} data
     */
    onHeaderKeyDown(data) {
        let me     = this,
            button = me.resolveHeaderButton(data),
            invoke = data.key === 'ContextMenu' || data.key === 'F10' && data.shiftKey;

        if (invoke && me.openHeaderCommands(button, data)) {
            return
        }

        let menu = me.getMenuPlugin();

        if (!menu) {
            return
        }

        if (data.key === 'Escape') {
            menu.closeHint(true);
            return
        }

        if (menu.hintTarget && button && button !== menu.hintTarget) {
            menu.closeHint()
        }

        if (invoke && button && !button.columnMenu && me.hasColumnMenus() && !menu.isFilterFieldEvent(data, button)) {
            menu.openHint(button)
        }
    }

    /**
     * @summary Routes a header gesture to the opted-in Grid, leaving inline editors to their native controls.
     * @param {Neo.grid.header.Button|null} button
     * @param {Object} data
     * @returns {Boolean}
     */
    openHeaderCommands(button, data) {
        if (!button?.cls?.includes('neo-grid-command-entry') || data.path?.some(node =>
            node.cls?.includes('neo-grid-menu-trigger') || button.filterField && node.id === button.filterField.id)) {
            return false
        }

        this.gridContainer.headerMenuInstance.openFor(button);
        return true
    }

    /**
     * @summary Resolves the column header button from a delegated DOM event path.
     * @param {Object} data
     * @returns {Neo.grid.header.Button|null}
     */
    resolveHeaderButton(data) {
        for (let node of data?.path || []) {
            let component = Neo.getComponent(node.id);

            if (component?.hasNtype('grid-header-button')) {
                return component
            }
        }

        return null
    }

    /**
     * @summary Retires an emptied locked-region toolbar immediately when idle, or defers teardown until its active
     * VDOM batch settles so moved live header buttons never inherit a canceled-batch rejection.
     * @param {Neo.grid.header.Toolbar} toolbar
     * @param {Object}                  retired
     * @protected
     */
    retireToolbar(toolbar, retired) {
        let me = this;

        if (!toolbar.isVdomUpdating) {
            retired[toolbar.id] = toolbar.vnode;
            toolbar.destroy();
            return
        }

        let finish = () => {
            me.#retiringToolbars.delete(toolbar);

            if (toolbar.isDestroyed) {
                return
            }

            let retiredRef = {[toolbar.id]: toolbar.vnode};

            toolbar.destroy();
            !me.isDestroyed && me.vnode && VNodeUtil.unlinkRetiredReferences(me.vnode, retiredRef)
        };

        me.#retiringToolbars.add(toolbar);

        toolbar.retireAfterFlight(() => {
            if (toolbar.isDestroyed) {
                me.#retiringToolbars.delete(toolbar);
                return
            }

            if (VDomUpdate.mergedCallbackMap.get(toolbar.id)?.children?.size > 0 && !me.isDestroyed) {
                me.promiseUpdate().then(finish, err => {
                    finish();

                    if (!toolbar.isUpdateCancellation(err)) {
                        throw err
                    }
                });
                return
            }

            finish()
        })
    }

    /**
     * @summary Keeps one ARIA header row across the regions: the first toolbar keeps `role="row"` and owns the
     * others, which take `role="none"`, so every region's column headers read as one row, like the body rows
     * ({@link Neo.grid.View#getAriaRowOwns}). Below a {@link #groupRow}, that row is the second.
     */
    syncAriaRows() {
        let me              = this,
            [lead, ...rest] = me.getToolbars();

        if (!lead) {
            return
        }

        lead.role = 'row';
        lead.changeVdomRootKey('aria-rowindex', me.gridContainer.headerRowCount);
        lead.changeVdomRootKey('aria-owns', rest.length > 0 ? rest.map(toolbar => toolbar.id).join(' ') : null);

        rest.forEach(toolbar => {
            toolbar.role = 'none';
            toolbar.changeVdomRootKey('aria-owns', null);
            toolbar.changeVdomRootKey('aria-rowindex', null)
        })
    }

    /**
     * @summary Toggles `neo-grid-menu-hint` on menu-disabled header buttons while the grid has at least one
     * menu-enabled column, registers context-menu prevention for that class, and dismisses any stale hint.
     */
    syncColumnMenuState() {
        let me = this;

        if (me.syncingColumnMenuState) {
            return
        }

        let active   = me.hasColumnMenus(),
            commands = me.gridContainer?.headerMenuInstance;

        for (let toolbar of me.getToolbars()) {
            for (let item of toolbar.items || []) {
                let enabled = !!commands && item.hasNtype('grid-header-button') &&
                    me.gridContainer.columns.get(item.dataField)?.headerMenu !== false;

                item.toggleCls('neo-grid-menu-hint', active && !item.columnMenu && !enabled);

                if (enabled || item.cls.includes('neo-grid-command-entry')) {
                    item.syncCommandEntry(enabled)
                }
            }
        }

        if ((active || commands) && me.windowId) {
            Neo.main.DomEvents.registerPreventDefaultTargets({
                cls: ['neo-grid-menu-hint', 'neo-grid-command-entry', 'neo-grid-header-commands'], name: 'contextmenu', windowId: me.windowId
            })
        }

        let menu = me.getMenuPlugin();

        if (!active || menu?.hintTarget?.columnMenu || menu?.hintTarget?.isDestroyed) {
            menu?.closeHint()
        }
    }

    /**
     * @summary Creates the {@link #groupRow} while a column carries a `headerGroup` and destroys it once none does.
     *
     * While it exists, this Wrapper lays itself out as a CSS grid with one column per region toolbar, in the toolbars'
     * order: `auto` for a locked region, `minmax(0, 1fr)` for the centre. The toolbars fill the second row and the
     * group row spans the first as a subgrid. Without groups it keeps its hbox and today's DOM.
     * @protected
     */
    syncGroupRow() {
        let me                                                    = this,
            {gridContainer}                                       = me,
            {centerColumns, lockedEndColumns, lockedStartColumns} = gridContainer,
            grouped                                               = [...lockedStartColumns, ...centerColumns, ...lockedEndColumns].some(column => column.headerGroup),
            hadGroupRow                                           = !!me.groupRow,
            style                                                 = me.style;

        if (grouped && !me.groupRow) {
            me.groupRow = Neo.create(GroupRow, {
                appName : gridContainer.appName,
                gridContainer,
                parentId: me.id,
                windowId: gridContainer.windowId
            })
        } else if (!grouped && me.groupRow) {
            // Unlinked after destroy(): only a component that has left the registry is unlinked
            let retired = {[me.groupRow.id]: me.groupRow.vnode};

            me.groupRow.destroy();
            me.groupRow = null;
            me.vnode && VNodeUtil.unlinkRetiredReferences(me.vnode, retired)
        }

        me.toggleCls('neo-grid-header-grouped', grouped);

        style.gridTemplateColumns = grouped
            ? me.getToolbars().map(toolbar => toolbar.layoutLock ? 'auto' : 'minmax(0, 1fr)').join(' ')
            : null;

        me.style = style;

        // The header row count moved: aria-rowcount follows it. Body rows take it on their next render. A grid that
        // has no store yet counts its rows when the store arrives.
        if (hadGroupRow !== grouped && gridContainer.store) {
            gridContainer.updateRowCount()
        }
    }

    /**
     * Creates, updates or destroys the center, locked-start and locked-end header toolbars to match the current
     * column state, refreshes their buttons, and (re)assembles all toolbars into this Wrapper in left-to-right
     * order. Invoked by {@link Neo.grid.Container#createOrUpdateSubGrids}.
     * @param {Object[]} [lockedStartButtons]
     * @param {Object[]} [centerButtons]
     * @param {Object[]} [lockedEndButtons]
     */
    updateHeaders(lockedStartButtons, centerButtons, lockedEndButtons) {
        let me                                                    = this,
            {gridContainer}                                       = me,
            {centerColumns, lockedEndColumns, lockedStartColumns} = gridContainer,
            destroyReplacedButtons                                = (toolbar, nextButtons) => {
                if (toolbar?.items) {
                    let retired = {};

                    for (let item of toolbar.items) {
                        if (item?.destroy && !nextButtons?.includes(item)) {
                            retired[item.id] = item.vnode;
                            item.destroy()
                        }
                    }

                    toolbar.vnode && VNodeUtil.unlinkRetiredReferences(toolbar.vnode, retired)
                }
            };

        // --- Center (Default) ---
        if (!me.headerToolbar) {
            me.headerToolbar = me.createToolbar(centerButtons || [])
        } else if (centerButtons) {
            destroyReplacedButtons(me.headerToolbar, centerButtons);
            me.headerToolbar._items = centerButtons;
            me.headerToolbar.createItems()
        }

        // --- Start (Left) ---
        if (lockedStartColumns.length > 0) {
            if (!me.headerStart) {
                me.headerStart = me.createToolbar(lockedStartButtons || [], 'start')
            } else if (lockedStartButtons) {
                destroyReplacedButtons(me.headerStart, lockedStartButtons);
                me.headerStart._items = lockedStartButtons;
                me.headerStart.createItems()
            }
        }

        // --- End (Right) ---
        if (lockedEndColumns.length > 0) {
            if (!me.headerEnd) {
                me.headerEnd = me.createToolbar(lockedEndButtons || [], 'end')
            } else if (lockedEndButtons) {
                destroyReplacedButtons(me.headerEnd, lockedEndButtons);
                me.headerEnd._items = lockedEndButtons;
                me.headerEnd.createItems()
            }
        }

        // A region that emptied at runtime still holds the button of the column that just left it, and destroying
        // the toolbar would take the button along: the column kept its instance and lost its header and every
        // cell. So the buttons move first, while every toolbar they may go to exists, and the emptied one goes after.
        let startEmptied = me.headerStart && lockedStartColumns.length === 0,
            endEmptied   = me.headerEnd   && lockedEndColumns.length   === 0;

        if (startEmptied || endEmptied) {
            if (!centerButtons) {
                me.applyColumnButtonOrder(lockedStartColumns, centerColumns, lockedEndColumns)
            }

            let retired = {};

            if (startEmptied) {
                me.retireToolbar(me.headerStart, retired);
                me.headerStart = null
            }

            if (endEmptied) {
                me.retireToolbar(me.headerEnd, retired);
                me.headerEnd = null
            }

            Object.keys(retired).length > 0 && me.vnode && VNodeUtil.unlinkRetiredReferences(me.vnode, retired)
        }

        me.syncGroupRow();

        me._items = [me.groupRow, ...me.getToolbars()].filter(Boolean);
        me.createItems();
        me.syncColumnMenuState();
        me.syncAriaRows();
        me.groupRow?.project()
    }
}

export default Neo.setupClass(Wrapper);
