import BaseButton from '../../button/Base.mjs';
import NeoArray   from '../../util/Array.mjs';
import TextField  from '../../form/field/Text.mjs';

/**
 * @summary Column header button for `Neo.grid.header.Toolbar` managing sorting, alignment, locking, inline filters, and column menus.
 *
 * @class Neo.grid.header.Button
 * @extends Neo.button.Base
 */
class Button extends BaseButton {
    /**
     * Valid values for cellAlign
     * @member {String[]} cellAlignValues=['left','center','right']
     * @protected
     * @static
     */
    static cellAlignValues = ['left', 'center', 'right']

    /**
     * Valid values for headerAlign
     * @member {String[]} headerAlignValues=['auto','left','center','right']
     * @protected
     * @static
     */
    static headerAlignValues = ['auto', 'left', 'center', 'right']

    static config = {
        /**
         * @member {String} className='Neo.grid.header.Button'
         * @protected
         */
        className: 'Neo.grid.header.Button',
        /**
         * @member {String} ntype='grid-header-button'
         * @protected
         */
        ntype: 'grid-header-button',
        /**
         * @member {String[]} baseCls=['neo-grid-header-button','neo-button']
         */
        baseCls: ['neo-grid-header-button', 'neo-button'],
        /**
         * Alignment of the matching grid cells. Valid values are left, center, right
         * @member {String} cellAlign_='left'
         * @reactive
         */
        cellAlign_: 'left',
        /**
         * Enables the optional value-filter surface on this header.
         * @member {Boolean} columnMenu_=false
         * @reactive
         */
        columnMenu_: false,
        /**
         * The Store field addressed by this header's sort and filter projections.
         * @member {String|null} dataField_=null
         * @reactive
         */
        dataField_: null,
        /**
         * Sort direction when clicking on an unsorted button
         * @member {String} defaultSortDirection='ASC'
         */
        defaultSortDirection: 'ASC',
        /**
         * @member {Object} editorConfig=null
         */
        editorConfig: null,
        /**
         * @member {Object} filterConfig=null
         */
        filterConfig: null,
        /**
         * @member {Neo.form.field.Base|null} filterField=null
         * @protected
         */
        filterField: null,
        /**
         * @member {Number|String|null} flex='none'
         */
        flex: 'none',
        /**
         * Alignment of this header's label. Valid values are auto, left, center, right.
         * auto takes the value of cellAlign, so a right-aligned numeric column's header label
         * sits over its digits without repeating the column's alignment config.
         * @member {String} headerAlign_='left'
         * @reactive
         */
        headerAlign_: 'left',
        /**
         * Defaults to `'fa fa-arrow-circle-up'`.
         * @member {String} iconCls
         * @reactive
         */
        iconCls: 'fa fa-arrow-circle-up',
        /**
         * @member {String} iconPosition='end'
         * @reactive
         */
        iconPosition: 'end',
        /**
         * True while the Store holds an effective header-owned filter (inline or picker) for this column.
         * The grid container derives it from the Store, so the header shows the state with or without a menu.
         * @member {Boolean} isFiltered_=false
         * @protected
         * @reactive
         */
        isFiltered_: false,
        /**
         * 'ASC', 'DESC' or null
         * @member {String|null} isSorted_=null
         * @protected
         * @reactive
         */
        isSorted_: null,
        /**
         * Use 'start' to pin the column to the start of the row.
         * Use 'end' to pin the column to the end of the row.
         * Use null for standard, scrollable columns.
         * @member {String|null} locked_=null
         * @reactive
         */
        locked_: null,
        /**
         * @member {Boolean} resizable_=true
         * @reactive
         */
        resizable_: true,
        /**
         * @member {String} role='columnheader'
         * @reactive
         */
        role: 'columnheader',
        /**
         * @member {Boolean} showHeaderFilter_=false
         * @reactive
         */
        showHeaderFilter_: false,
        /**
         * @member {Boolean} sortable_=true
         * @reactive
         */
        sortable_: true,
        /**
         * True enables restoring the initial sort state (ASC, DESC, null)
         * @member {Boolean} useTriStateSorting_=false
         * @reactive
         */
        useTriStateSorting_: false
    }

    /**
     * @member {Number} columnMenuSerial=0
     * @protected
     */
    columnMenuSerial = 0
    /**
     * @member {Promise|null} headerFilterReady=null
     * @protected
     */
    headerFilterReady = null
    /**
     * @member {Boolean} menuRootWrapped=false
     * @protected
     */
    menuRootWrapped = false

    /**
     * Triggered after the cellAlign config got changed.
     * When headerAlign is 'auto', the header label follows the new cellAlign.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetCellAlign(value, oldValue) {
        if (oldValue !== undefined && this.headerAlign === 'auto') {
            this.updateHeaderAlignCls()
        }
    }

    /**
     * @summary Lazily enables the menu while keeping its default free of trigger and handler registration.
     * @param {Boolean} value
     * @param {Boolean} [oldValue]
     * @protected
     */
    afterSetColumnMenu(value, oldValue) {
        let me     = this,
            serial = me.columnMenuSerial = (me.columnMenuSerial || 0) + 1;

        if (!value) {
            me.getPlugin('plugin-grid-header-menu')?.destroy();

            if (oldValue !== undefined) {
                me.up('grid-header-wrapper')?.syncColumnMenuState()
            }

            return
        }

        if (me.isConstructed) {
            me.prepareColumnMenuWrapper()
        }

        if (oldValue !== undefined) {
            me.up('grid-header-wrapper')?.syncColumnMenuState()
        }

        import('./plugin/Menu.mjs').then(({default: module}) => {
            if (!me.isDestroyed && !me.isDestroying && me.columnMenu && me.columnMenuSerial === serial &&
                !me.getPlugin('plugin-grid-header-menu')) {
                me.plugins = [...(me.plugins || []), {module}]
            }
        })
    }

    /**
     * @summary A header rebound to another field takes that field's filtered state from the grid's Store.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetDataField(value, oldValue) {
        if (oldValue !== undefined) {
            let me        = this,
                container = me.getGridContainer();

            if (container) {
                me.isFiltered = container.isColumnFiltered(value)
            }
        }
    }

    /**
     * Triggered after the headerAlign config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetHeaderAlign(value, oldValue) {
        this.updateHeaderAlignCls()
    }

    /**
     * @summary Marks the header root and describes it as filtered. With a menu, the menu keeps its trigger shown;
     * without one, the header shows its own mark (Button.css).
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetIsFiltered(value, oldValue) {
        let header = this.vdom;

        if (value) {
            header['aria-description'] = 'Filtered'
        } else {
            delete header['aria-description']
        }

        // The class always changes with the state, so its update carries the description too
        this.toggleCls('neo-grid-column-filtered', value)
    }

    /**
     * Triggered after the isSorted config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetIsSorted(value, oldValue) {
        let me        = this,
            container = me.getGridContainer(),
            // WAI-ARIA 1.2 allows aria-sort on a columnheader only: the outer wrapper when this header has a
            // column menu, or the button itself otherwise. The arrow class below is invisible to a screen reader,
            // so the attribute is the announcement. A null direction has to remove it, or a header that clears
            // its sort keeps announcing the direction it no longer has.
            header    = me.vdom;

        if (value) {
            header['aria-sort'] = value === 'ASC' ? 'ascending' : 'descending'
        } else {
            delete header['aria-sort']
        }

        switch (value) {
            case null:
                me.addCls('neo-sort-hidden');
                break
            case 'ASC':
                me.removeAddCls(['neo-sort-desc', 'neo-sort-hidden'], 'neo-sort-asc');
                break
            case 'DESC':
                me.removeAddCls(['neo-sort-asc', 'neo-sort-hidden'], 'neo-sort-desc');
                break
        }

        // testing check until all example grids have a store
        if (!container || !container.store) {
            return
        }

        me.mounted && me.fire('sort', {
            direction: value,
            property : me.dataField
        })
    }

    /**
     * Triggered after the locked config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetLocked(value, oldValue) {
        let {cls} = this;

        NeoArray.remove(cls, 'neo-locked-start');
        NeoArray.remove(cls, 'neo-locked-end');

        if (value === 'start') {
            NeoArray.add(cls, 'neo-locked-start')
        } else if (value === 'end') {
            NeoArray.add(cls, 'neo-locked-end')
        }

        this.cls = cls
    }

    /**
     * Triggered after the resizable config got changed.
     * Guards the lazy `Resizable` plugin import against post-destroy or mid-flight `resizable` changes.
     * @summary Loads the resize plugin on demand and suspends it while the button is not resizable.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetResizable(value, oldValue) {
        let plugin = this.getPlugin('plugin-grid-header-resizable');

        if (plugin) {
            plugin.suspended = !value
        } else if (value) {
            import('./plugin/Resizable.mjs').then(module => {
                let me = this;

                if (!me.isDestroyed && !me.isDestroying && me.resizable && !me.getPlugin('plugin-grid-header-resizable')) {
                    let {appName} = me,
                        plugins   = me.plugins || [];

                    plugins.push({
                        module: module.default,
                        appName
                    });

                    me.plugins = plugins
                }
            })
        }
    }

    /**
     * Triggered after the showHeaderFilter config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowHeaderFilter(value, oldValue) {
        let me = this;

        if (value) {
            if (!me.filterField) {
                me.filterField = Neo.create({
                    module   : TextField,
                    appName  : me.appName,
                    flag     : 'filter-field',
                    hideLabel: true,
                    parentId : me.id,
                    style    : {marginLeft: '.5em', marginRight: '.5em'},
                    windowId : me.windowId,

                    listeners: {
                        change        : me.changeFilterValue,
                        operatorChange: me.changeFilterOperator,
                        scope         : me
                    },

                    ...me.editorConfig
                });

                me.vdom.cn.push(me.filterField.createVdomReference())
            } else {
                delete me.filterField.vdom.removeDom
            }

            me.ensureHeaderFilterProjection()
        } else if (me.filterField) {
            me.filterField.vdom.removeDom = true
        }

        me.updateDepth = 2;
        me.update()
    }

    /**
     * Triggered after the sortable config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetSortable(value, oldValue) {
        let me    = this,
            {cls} = me;

        NeoArray.toggle(cls, 'neo-sort-hidden', !value);

        me.cls = cls;
        me.update()
    }

    /**
     * @summary Sizes the whole composed header; its sort button continues to span that complete column.
     * @param {Number|String|null} value
     * @param {Number|String|null} oldValue
     * @protected
     */
    afterSetWidth(value, oldValue) {
        super.afterSetWidth(value, oldValue);

        let me = this;

        if (me.menuRootWrapped) {
            delete me.getVdomRoot().width;
            me.wrapperStyle = {width: typeof value === 'number' ? `${value}px` : value}
        }
    }

    /**
     * Triggered before the cellAlign config got changed
     * @param {String} value
     * @param {String} oldValue
     * @returns {String}
     * @protected
     */
    beforeSetCellAlign(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'cellAlign', 'cellAlignValues')
    }

    /**
     * Triggered before the headerAlign config got changed
     * @param {String} value
     * @param {String} oldValue
     * @returns {String}
     * @protected
     */
    beforeSetHeaderAlign(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'headerAlign', 'headerAlignValues')
    }

    /**
     * @summary Updates this Store/field's shared inline contribution without touching picker or application filters.
     * @param {Object} data
     */
    changeFilterOperator(data) {
        let me            = this,
            gridContainer = me.getGridContainer(),
            store         = gridContainer?.store,
            operator      = data.value,
            filter;

        if (store) {
            filter = store.getFilter(me.dataField, 'header-inline');

            if (!filter) {
                store.filters = [...store.filters, {
                    ...me.filterConfig,
                    property : me.dataField,
                    operator,
                    value    : null,
                    ownerRole: 'header-inline'
                }]
            } else {
                filter.operator = operator
            }
        }
    }

    /**
     * @summary Writes input into the shared inline contribution; filterConfig supplies creation defaults only.
     * @param {Object} data
     */
    changeFilterValue(data) {
        let me            = this,
            gridContainer = me.getGridContainer(),
            store         = gridContainer?.store,
            {value}       = data,
            field, filter, model;

        if (store) {
            filter = store.getFilter(me.dataField, 'header-inline');
            model  = store.model;
            field  = model.getField(me.dataField);

            if (value && field?.type?.toLowerCase() === 'date') {
                value = new Date(value)
            }

            // A ComboBox's value is a record; rows hold its display value
            if (Neo.isRecord(value)) {
                value = value[me.filterField.displayField]
            }

            if (!filter) {
                store.filters = [...store.filters, {
                    operator: 'like',
                    ...me.filterConfig,
                    property : me.dataField,
                    value,
                    ownerRole: 'header-inline'
                }]
            } else {
                filter.value = value
            }
        }
    }

    /**
     * @param {...*} args
     */
    destroy(...args) {
        this.filterField?.destroy();
        super.destroy(...args)
    }

    /**
     * @summary Attaches the shared inline projection once; late imports cannot attach to a retired header.
     * @returns {Promise}
     */
    ensureHeaderFilterProjection() {
        let me = this;

        return me.headerFilterReady ||= import('../../plugin/HeaderFilter.mjs').then(({default: module}) => {
            if (!me.isDestroyed && !me.isDestroying) {
                let plugin = me.getPlugin('plugin-header-filter');

                if (!plugin) {
                    me.plugins = [...(me.plugins || []), {module}];
                    plugin = me.getPlugin('plugin-header-filter')
                }

                plugin.syncField()
            }
        })
    }

    /**
     * @summary Returns the grid this header belongs to: the one that set itself on this header's toolbar, which finds
     * a grid subclass with an ntype of its own (`scheduler`, `gantt`) too. A header placed under a bare
     * `grid-container` without a header toolbar is found by that ntype.
     * @returns {Neo.grid.Container|null}
     */
    getGridContainer() {
        return this.parent?.gridContainer || this.up('grid-container')
    }

    /**
     * @summary Returns the native sort-button vdom.
     * @returns {Object}
     */
    getVdomRoot() {
        return this.menuRootWrapped ? this.vdom.cn[0] : super.getVdomRoot()
    }

    /**
     * @summary Diffs only the unwrapped sort button when a pre-wrap child flight collects before the parent mounts the
     * wrapper, and re-arms the child so settlement hands the wrapper transition to the parent.
     * @param {Set<String>|null} mergedChildIds
     * @param {Number} [depth]
     * @param {Set<String>|null} [boundaryIds=null]
     * @returns {Object}
     */
    getVdomUpdatePayload(mergedChildIds, depth, boundaryIds=null) {
        let me = this;

        if (me.menuRootWrapped && me.vnode && me.vnode.id !== me.vdom.id) {
            let vdom = me._vdom;

            me._vdom = me.getVdomRoot();

            try {
                return super.getVdomUpdatePayload(mergedChildIds, depth, boundaryIds)
            } finally {
                me._vdom            = vdom;
                me._needsVdomUpdate = true;
                me._updateDepth     = -1
            }
        }

        return super.getVdomUpdatePayload(mergedChildIds, depth, boundaryIds)
    }

    /**
     * @summary Returns the native sort vnode, including the pending wrapper transition.
     * @returns {Object}
     */
    getVnodeRoot() {
        let me = this;

        return me.vnode?.id === `${me.id}__wrapper` ? me.vnode.childNodes[0] : super.getVnodeRoot()
    }

    /**
     * @summary Sorts header gestures without treating inline filter controls as sort actions.
     * @param {Object} data
     * @protected
     */
    onClick(data) {
        let me            = this,
            {filterField} = me,
            map;

        if (data.path.some(node => node.cls?.includes('neo-grid-menu-trigger') ||
                filterField && node.id === filterField.id) ||
            data.path[0].cls.includes('neo-resizable')) {
            return
        }

        if (me.defaultSortDirection === 'DESC') {
            map = {
                ASC : me.useTriStateSorting ? null : 'DESC',
                DESC: 'ASC',
                null: 'DESC'
            }
        } else {
            map = {
                ASC : 'DESC',
                DESC: me.useTriStateSorting ? null : 'ASC',
                null: 'ASC'
            }
        }

        // A non-sortable header keeps its click (the button handler), but never starts a sort
        if (me.sortable) {
            me.isSorted = map[me.isSorted + '']
        }

        super.onClick(data)
    }

    /**
     * @summary A header configured with `columnMenu` takes its wrapper shape before its first render.
     *
     * The lazily loaded menu plugin only installs the trigger then; a root swap from it could land while the grid's
     * first render is in flight.
     */
    onConstructed() {
        super.onConstructed();
        this.columnMenu && this.wrapColumnMenuRoot()
    }

    /**
     * @summary Wraps a header created without a menu, then re-measures its toolbar: the wrapper reserves the trigger's
     * space, which widens a content-sized column.
     */
    prepareColumnMenuWrapper() {
        let me = this;

        if (me.menuRootWrapped) {
            return
        }

        let {parent}  = me,
            reference = me.wrapColumnMenuRoot();

        me.updateDepth = -1;

        if (reference) {
            parent.updateDepth = -1;
            parent.measureAfterUpdate()
        } else {
            me.update()
        }
    }

    /**
     * @protected
     */
    removeSortingCss() {
        let me    = this,
            {cls} = me;

        // This path resets _isSorted directly, so it bypasses afterSetIsSorted() and owns the aria-sort clear.
        // It cannot lean on the class change below either: a header that was already hidden writes the same
        // cls array back and produces no update, which would leave the stale attribute in the DOM. The container
        // runs this on every other header on each sort, and only the one losing its sort carries the attribute.
        if ('aria-sort' in me.vdom) {
            delete me.vdom['aria-sort'];
            me.update()
        }

        NeoArray.add(cls, 'neo-sort-hidden');

        me.cls       = cls;
        me._isSorted = null
    }

    /**
     * @summary Reclaims the filter caret and its padding together at the measured column width.
     * @param {Boolean} compact
     */
    setCompactCommandEntry(compact) {
        if (this.cls.includes('neo-grid-command-compact') !== compact) {
            this.toggleCls('neo-grid-command-compact', compact)
        }
    }

    /**
     * @summary Marks a routable header, including the keyboard shortcut for its menu.
     * @param {Boolean} enabled
     */
    syncCommandEntry(enabled) {
        let me    = this,
            root  = me.getVdomRoot(),
            width = me.parent?.body?.columnPositions.get(me.dataField)?.width ?? me.width;

        if (enabled) {
            root['aria-keyshortcuts'] = 'Shift+F10 ContextMenu'
        } else {
            delete root['aria-keyshortcuts']
        }

        me.toggleCls('neo-grid-command-entry', enabled);
        me.setCompactCommandEntry(enabled && typeof width === 'number' && width < 80)
    }

    /**
     * @summary Reflects a sort direction that the Store applied onto this header without a user gesture.
     *
     * Like {@link #removeSortingCss}, this writes `_isSorted` directly, so the container can project the
     * live Store sorter onto mounted headers without `afterSetIsSorted()` firing the sort back at the
     * Store. Only a header whose direction actually changes writes anything: an idle header stays idle.
     * @param {String|null} direction 'ASC', 'DESC' or null to clear the marker
     * @protected
     */
    syncSorting(direction) {
        let me = this;

        if (me._isSorted === direction) {
            return
        }

        if (direction !== 'ASC' && direction !== 'DESC') {
            me.removeSortingCss();
            return
        }

        me._isSorted         = direction;
        me.vdom['aria-sort'] = direction === 'ASC' ? 'ascending' : 'descending';

        if (direction === 'ASC') {
            me.removeAddCls(['neo-sort-desc', 'neo-sort-hidden'], 'neo-sort-asc')
        } else {
            me.removeAddCls(['neo-sort-asc', 'neo-sort-hidden'], 'neo-sort-desc')
        }
    }

    /**
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            cellAlign           : me.cellAlign,
            columnMenu          : me.columnMenu,
            dataField           : me.dataField,
            defaultSortDirection: me.defaultSortDirection,
            editorConfig        : me.serializeConfig(me.editorConfig),
            filterConfig        : me.serializeConfig(me.filterConfig),
            headerAlign         : me.headerAlign,
            isFiltered          : me.isFiltered,
            isSorted            : me.isSorted,
            resizable           : me.resizable,
            showHeaderFilter    : me.showHeaderFilter,
            sortable            : me.sortable,
            useTriStateSorting  : me.useTriStateSorting
        }
    }

    /**
     * @summary Applies or removes the CSS classes that position the header label.
     * The effective alignment is cellAlign when headerAlign is 'auto', otherwise headerAlign.
     * 'left' sets no class (the button's default layout already places the label at the left edge).
     * @protected
     */
    updateHeaderAlignCls() {
        let me        = this,
            effective = me.headerAlign === 'auto' ? me.cellAlign : me.headerAlign,
            {cls}     = me;

        NeoArray.remove(cls, 'neo-header-align-center');
        NeoArray.remove(cls, 'neo-header-align-right');

        if (effective === 'center') {
            NeoArray.add(cls, 'neo-header-align-center')
        } else if (effective === 'right') {
            NeoArray.add(cls, 'neo-header-align-right')
        }

        me.cls = cls
    }

    /**
     * @summary Lets the parent own a root-shape transition; a child diff requires unchanged root identity.
     * @param {Function} [resolve]
     * @param {Function} [reject]
     */
    updateVdom(resolve, reject) {
        let me = this;

        if (me.menuRootWrapped && me.vnode && me.vnode.id !== me.vdom.id && me.parent?.vnode) {
            me._needsVdomUpdate   = false;
            me.parent.updateDepth = -1;

            if (resolve || reject) {
                me.parent.promiseUpdate().then(resolve, reject)
            } else {
                me.parent.update()
            }

            return
        }

        super.updateVdom(resolve, reject)
    }

    /**
     * @summary Creates a stable sibling-trigger wrapper while retaining the native sort button and its focus identity.
     * Moves the `columnheader` ARIA role and header-level ARIA attributes onto the wrapper so both the sort button and
     * the menu trigger sit inside one `columnheader`, and re-points the parent's reference without an update.
     * @returns {Object|undefined} The parent's reference node, when the parent already holds one
     */
    wrapColumnMenuRoot() {
        let me   = this,
            root = me.vdom;

        me.menuRootWrapped = true;
        me._vdom           = {'aria-labelledby': me.id, cls: ['neo-grid-menu-wrapper'], cn: [root]};

        for (let key of ['aria-colindex', 'aria-description', 'aria-sort', 'role']) {
            if (key in root) {
                me._vdom[key] = root[key];
                delete root[key]
            }
        }

        me.ensureStableIds();

        let reference = me.parent?.getVdomItemsRoot().cn.find(node => node.componentId === me.id);

        if (reference) {
            Object.assign(reference, me.createVdomReference())
        }

        me.wrapperCls = [...(me.wrapperCls || []), 'neo-grid-menu-wrapper'];
        me.afterSetWidth(me.width);

        return reference
    }
}

/**
 * Fires when the sorting by this column changes, by a click as well as by code.
 * @event sort
 * @param {Object}      data
 * @param {String|null} data.direction 'ASC', 'DESC', or null when the column is no longer sorted
 * @param {String}      data.property  The data field of the column
 */

export default Neo.setupClass(Button);
