import Collection  from '../collection/Base.mjs';
import * as column from './column/_export.mjs';

/**
 * @summary Column collection and region model for {@link Neo.grid.Container}.
 *
 * Owns column instantiation from raw config descriptors, header-group flattening, region ordering
 * (`start`, `center`, `end`), header-button descriptor preparation, ARIA column offsets, and atomic
 * single- or multi-column lock transitions.
 *
 * Extends {@link Neo.collection.Base} keyed by `dataField`, so `grid.columns` retains the full
 * collection contract (`get`, `items`, `count`, `move`, `mutate`) without an extra wrapper layer.
 *
 * @class Neo.grid.Columns
 * @extends Neo.collection.Base
 * @see Neo.grid.Container
 */
class Columns extends Collection {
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

    static config = {
        /**
         * @member {String} className='Neo.grid.Columns'
         * @protected
         */
        className: 'Neo.grid.Columns',
        /**
         * @member {String} ntype='grid-columns'
         * @protected
         */
        ntype: 'grid-columns',
        /**
         * Owning grid container. Used to bind `parent`, `windowId`, string renderers, sort/filter state,
         * and lock-change coordination.
         * @member {Neo.grid.Container|null} gridContainer=null
         * @protected
         */
        gridContainer: null,
        /**
         * Unique lookup key for every column in the collection.
         * @member {String} keyProperty='dataField'
         */
        keyProperty: 'dataField'
    }

    /**
     * Unpinned (center-region) columns in display order.
     * @member {Neo.grid.column.Base[]} centerColumns=[]
     * @protected
     */
    centerColumns = []
    /**
     * Columns pinned to the end region in display order.
     * @member {Neo.grid.column.Base[]} lockedEndColumns=[]
     * @protected
     */
    lockedEndColumns = []
    /**
     * Columns pinned to the start region in display order.
     * @member {Neo.grid.column.Base[]} lockedStartColumns=[]
     * @protected
     */
    lockedStartColumns = []
    /**
     * True while a multi-column lock batch ({@link #syncHeaderGroupLock} or {@link #applyLockChanges})
     * updates `locked` setters before a single rebuild.
     * @member {Boolean} syncingGroupLock=false
     * @protected
     */
    syncingGroupLock = false
    /**
     * Prepared header-button config descriptors keyed by column instance, used by {@link #getRegionHeaderButtons}
     * for initial header construction and full column replacement without parking state on `grid.Container`.
     * @member {WeakMap<Neo.grid.column.Base, Object>} #headerButtonConfigs
     * @private
     */
    #headerButtonConfigs = new WeakMap()

    /**
     * @summary The `dataField` of every column that has one, in display order: locked start, center, locked end.
     * @member {String[]} dataFields
     * @readonly
     */
    get dataFields() {
        let me = this;

        return [...me.lockedStartColumns, ...me.centerColumns, ...me.lockedEndColumns]
            .map(col => col.dataField)
            .filter(Boolean)
    }

    /**
     * @summary True while at least one column is pinned to the `'start'` or `'end'` region.
     * @member {Boolean} hasLockedColumns
     * @readonly
     */
    get hasLockedColumns() {
        return this.lockedStartColumns.length > 0 || this.lockedEndColumns.length > 0
    }

    /**
     * @summary Applies a batch of `{column, locked}` updates (expanding header-group siblings atomically)
     * and triggers a single rebuild through {@link Neo.grid.Container#onColumnLockChange}.
     * @param {Object[]} updates
     * @param {Neo.grid.column.Base} updates[].column
     * @param {'start'|'end'|null}   updates[].locked
     * @returns {Boolean} True when at least one column lock state changed
     */
    applyLockChanges(updates) {
        let me         = this,
            lastColumn = null;

        me.syncingGroupLock = true;

        try {
            for (let i = 0, len = updates.length; i < len; i++) {
                let {column: col, locked} = updates[i];

                if (col && locked !== undefined && col.locked !== locked) {
                    col.locked = locked;
                    lastColumn = col;
                    me.syncHeaderGroupLock(col)
                }
            }
        } finally {
            me.syncingGroupLock = false
        }

        if (lastColumn) {
            me.gridContainer?.onColumnLockChange(lastColumn);
            return true
        }

        return false
    }

    /**
     * @summary Re-sorts the collection into region order (`start` → center → `end`), updates the three
     * region arrays, and emits a single `mutate` event so subscribers rebuild sub-grids once.
     */
    commitLockOrder() {
        let me     = this,
            sorted = me.sortColumns([...me.items]);

        me.clearSilent();
        me.refreshRegions(sorted);
        me.add(sorted)
    }

    /**
     * @summary Normalizes one raw column config, records its prepared header-button descriptor,
     * and instantiates the resolved {@link Neo.grid.column.Base} class.
     * @param {Object} columnConfig
     * @returns {Neo.grid.column.Base}
     * @protected
     */
    createColumn(columnConfig) {
        let me              = this,
            {gridContainer} = me,
            col             = {...columnConfig},
            {renderer}      = col,
            sorters         = gridContainer?.store?.sorters,
            buttonConfig, columnClass, instance;

        if (renderer && Neo.isString(renderer) && gridContainer?.[renderer]) {
            col.renderer = gridContainer[renderer]
        }

        if (sorters?.[0] && col.dataField === sorters[0].property) {
            col.isSorted = sorters[0].direction
        }

        col.isFiltered = gridContainer?.isColumnFiltered(col.dataField) || false;

        col.listeners = {
            sort : gridContainer?.onSortColumn,
            scope: gridContainer
        };

        buttonConfig = {...col, columnMenu: col.columnMenu ?? gridContainer?.columnMenu};

        // An id or module the app gave the column names the column, not its header button
        delete buttonConfig.id;
        delete buttonConfig.module;

        columnClass = me.resolveColumnClass(col);
        delete col.module;
        delete col.type;

        instance = Neo.create(columnClass, {
            parent  : gridContainer,
            windowId: gridContainer?.windowId,
            ...col
        });

        me.#headerButtonConfigs.set(instance, buttonConfig);

        return instance
    }

    /**
     * @summary Destroys all owned column instances before destroying the collection itself.
     * @param {...*} args
     */
    destroy(...args) {
        this.items?.forEach(col => col.destroy());
        super.destroy(...args)
    }

    /**
     * @summary Replaces each `{text, columns: [...]}` header group with its columns, in order, each carrying the
     * group as `headerGroup`.
     *
     * The group's `locked` replaces its columns' own, so the group stays in one region. Grouped columns are copies:
     * the group entry the app declared stays intact, so setting the same `columns` again rebuilds the same groups.
     * An entry without `columns` passes through as a shallow copy.
     * @param {Object[]} columns
     * @returns {Object[]} The column configs, groups resolved
     * @protected
     */
    flattenColumns(columns) {
        let me       = this,
            idPrefix = me.gridContainer?.id || me.id,
            result   = [];

        columns.forEach((entry, index) => {
            if (!Array.isArray(entry?.columns)) {
                result.push(entry ? {...entry} : entry);
                return
            }

            let group = {id: entry.id || `${idPrefix}__header-group-${index}`, text: entry.text ?? ''};

            me.flattenColumns(entry.columns).forEach(child => {
                let col = {...child, headerGroup: group};

                if (entry.locked) {
                    col.locked = entry.locked
                } else {
                    delete col.locked
                }

                result.push(col)
            })
        });

        return result
    }

    /**
     * @summary The count of columns rendered before a region, turning a region-local column index into the
     * grid-wide `aria-colindex` WAI-ARIA requires.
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
     * @summary Returns cloned creation-time header-button config arrays for `[start, center, end]` in current region order.
     *
     * Each entry is the descriptor recorded when the column was instantiated (for initial header construction and full
     * column replacement); a later caller reads each column's creation-time `locked` state and width.
     * @returns {Array<Object[]>}
     */
    getRegionHeaderButtons() {
        let me       = this,
            toButton = col => ({...me.#headerButtonConfigs.get(col)});

        return [
            me.lockedStartColumns.map(toButton),
            me.centerColumns     .map(toButton),
            me.lockedEndColumns  .map(toButton)
        ]
    }

    /**
     * @summary Moves an item within the collection and keeps the derived region arrays in sync.
     * @param {Number} fromIndex
     * @param {Number} toIndex
     */
    move(fromIndex, toIndex) {
        super.move(fromIndex, toIndex);
        this.refreshRegions()
    }

    /**
     * @summary Recomputes the region-grouped column arrays (`lockedStartColumns`, `centerColumns`,
     * `lockedEndColumns`) from the collection's ordered items.
     * @param {Neo.grid.column.Base[]} [items=this.items]
     */
    refreshRegions(items=this.items) {
        let me = this;

        me.lockedStartColumns = items.filter(c => c.locked === 'start');
        me.centerColumns      = items.filter(c => !c.locked);
        me.lockedEndColumns   = items.filter(c => c.locked === 'end')
    }

    /**
     * @summary Replaces the collection's columns from raw configs silently, destroying replaced instances
     * and refreshing the three region arrays.
     * @param {Object[]|null} columns
     * @returns {Neo.grid.Columns}
     */
    replaceColumns(columns) {
        let me             = this,
            columnDefaults = me.gridContainer?.columnDefaults,
            instances      = [];

        if (columns) {
            let normalized = me.flattenColumns(columns);

            if (columnDefaults) {
                normalized.forEach(col => Neo.assignDefaults(col, columnDefaults))
            }

            normalized = me.sortColumns(normalized);

            for (let i = 0, len = normalized.length; i < len; i++) {
                instances.push(me.createColumn(normalized[i]))
            }
        }

        for (let oldColumn of me.items || []) {
            if (!instances.includes(oldColumn)) {
                oldColumn.destroy()
            }
        }

        me.clearSilent();
        me.splice(null, null, instances, true);
        me.refreshRegions();

        return me
    }

    /**
     * @summary Resolves the column class for a normalized column config from `module`, `component`, or `type`.
     *
     * A `type` is looked up in the owning grid class's `columnTypes`, so a grid subclass that declares its own
     * map adds types for its grids only.
     * @param {Object} columnConfig
     * @returns {Function}
     * @protected
     */
    resolveColumnClass(columnConfig) {
        let me          = this,
            columnTypes = me.gridContainer?.constructor.columnTypes || me.constructor.columnTypes;

        if (columnConfig.component && !columnConfig.type) {
            columnConfig.type = 'component'
        }

        return columnConfig.module || columnTypes[columnConfig.type || 'column']
    }

    /**
     * @summary Orders column configs or instances into `'start'` → unlocked center → `'end'`,
     * preserving relative order within each region.
     * @param {Object[]|Neo.grid.column.Base[]} columns
     * @returns {Object[]|Neo.grid.column.Base[]}
     */
    sortColumns(columns) {
        let lockedEnd   = [],
            lockedStart = [],
            unlocked    = [];

        for (let i = 0, len = columns.length; i < len; i++) {
            let col = columns[i];

            if (col.locked === 'start') {
                lockedStart.push(col)
            } else if (col.locked === 'end') {
                lockedEnd.push(col)
            } else {
                unlocked.push(col)
            }
        }

        return [...lockedStart, ...unlocked, ...lockedEnd]
    }

    /**
     * @summary Propagates `column.locked` to every sibling sharing `column.headerGroup.id` without
     * re-entering lock-change rebuilds.
     * @param {Neo.grid.column.Base} col
     * @protected
     */
    syncHeaderGroupLock(col) {
        let me                    = this,
            {headerGroup, locked} = col,
            wasSyncing            = me.syncingGroupLock;

        if (headerGroup) {
            me.syncingGroupLock = true;

            try {
                me.items.forEach(sibling => {
                    if (sibling.headerGroup?.id === headerGroup.id && sibling.locked !== locked) {
                        sibling.locked = locked
                    }
                })
            } finally {
                me.syncingGroupLock = wasSyncing
            }
        }
    }
}

export default Neo.setupClass(Columns);
