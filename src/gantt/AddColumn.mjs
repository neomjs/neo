import AddColumnButton from './AddColumnButton.mjs';
import Base            from '../core/Base.mjs';
import TimeAxisHeader  from '../timeline/TimeAxisHeader.mjs';
import Toolbar         from '../toolbar/Base.mjs';

/**
 * @summary Gives a Gantt container an opt-in chrome toolbar and API to add task columns while the chart runs.
 *
 * With {@link #addColumnControl} on, a compact toolbar outside `ariaWrapper` hosts a labelled
 * {@link Neo.gantt.AddColumnButton} listing the {@link #addableColumns} the chart does not show yet, without
 * adding any synthetic body column. Applications that already have a toolbar can leave {@link #addColumnControl}
 * off and place {@link Neo.gantt.AddColumnButton} directly in their own toolbar bound via `gantt`.
 *
 * @class Neo.gantt.AddColumn
 * @extends Neo.core.Base
 */
class AddColumn extends Base {
    /**
     * The columns the control offers unless {@link #addableColumns} rewords or drops them.
     * @member {Object} defaultColumns
     * @static
     */
    static defaultColumns = {
        startDate  : {dataField: 'startDate',   renderer: 'renderTaskDate', text: 'Start',    width: 110},
        endDate    : {dataField: 'endDate',     renderer: 'renderTaskDate', text: 'End',      width: 110},
        percentDone: {cellAlign: 'right',       dataField: 'percentDone',   text: 'Progress', width: 90}
    }
    /**
     * @member {Object} defaultLabels
     * @static
     */
    static defaultLabels = {
        addColumn      : 'Add column',
        allColumnsShown: 'All columns shown'
    }

    static config = {
        /**
         * @member {String} className='Neo.gantt.AddColumn'
         * @protected
         */
        className: 'Neo.gantt.AddColumn',
        /**
         * Changes to the columns the add-column control offers, keyed by name over {@link #defaultColumns}: an
         * entry adds or rewords a column, `null` drops one. Each value is a task column descriptor; the control
         * hides an entry while a column with its `dataField` is shown.
         * @member {Object|null} addableColumns_=null
         * @reactive
         */
        addableColumns_: null,
        /**
         * Mounts an opt-in chrome toolbar outside `ariaWrapper` with a labelled {@link Neo.gantt.AddColumnButton}.
         * Toggling it adds or removes only that toolbar without touching `columns`, `aria-colcount`, or body cells.
         * @member {Boolean} addColumnControl_=false
         * @reactive
         */
        addColumnControl_: false,
        /**
         * Standalone chrome toolbar managed by {@link #addColumnControl}, mounted outside `ariaWrapper`.
         * @member {Neo.toolbar.Base|null} addColumnToolbar=null
         * @protected
         */
        addColumnToolbar: null
    }

    /**
     * @summary Appends one of the {@link #addableColumns} to `taskColumns`, keeping what the user changed.
     * The new array lists the task columns in their displayed order, so a header drag survives, and
     * carries the width a header resize left on its button, which the descriptor does not hold.
     * @param {String} key A key of {@link #addableColumns}
     * @returns {Boolean} false for an unknown key or a column already shown
     */
    addTaskColumn(key) {
        let me          = this,
            addable     = me.getAddableColumns(),
            column      = Object.hasOwn(addable, key) ? addable[key] : null,
            taskColumns = me.taskColumns || [],
            lockPolicy;

        if (!column) {
            return false
        }

        me.taskColumns = [...me.getRetainedTaskColumns(taskColumns), {...column}];
        lockPolicy     = me.getPlugin?.('grid-responsive-lock-policy');

        if (Number.isFinite(lockPolicy?.activeMaxWidth)) {
            lockPolicy.apply(lockPolicy.activeMaxWidth)
        }

        return true
    }

    /**
     * @summary Mounts or removes the standalone add-column chrome toolbar without rebuilding columns.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetAddColumnControl(value, oldValue) {
        if (oldValue !== undefined && this.isConstructed) {
            this.syncAddColumnControl()
        }
    }

    /**
     * @summary Refreshes an open Gantt command menu when the addable-column catalog changes.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetAddableColumns(value, oldValue) {
        if (oldValue !== undefined) {
            this.headerMenuInstance?.refresh()
        }
    }

    /**
     * @summary Returns the offered columns, {@link #defaultColumns} changed by {@link #addableColumns}, that the
     * chart does not show: no shown column has their `dataField`.
     * @returns {Object} The descriptors by key
     */
    getAddableColumns() {
        let shown = new Set((this.columns?.items || []).map(col => col.dataField));

        return Object.fromEntries(Object.entries({...AddColumn.defaultColumns, ...this.addableColumns})
            .filter(([, column]) => column && !shown.has(column.dataField)))
    }

    /**
     * @summary Captures live order, visibility and resized widths at each level of the declared task header groups.
     * @param {Object[]} descriptors Current task column descriptors
     * @returns {Object[]}
     */
    getRetainedTaskColumns(descriptors) {
        let me      = this,
            order   = new Map(me.columns.items.map((col, i) => [col.dataField, i])),
            indexOf = col => col.columns?.length ? indexOf(col.columns[0]) : order.get(col.dataField) ?? Infinity,
            capture = items => items.map(col => {
                if (Array.isArray(col.columns)) {
                    return {...col, columns: capture(col.columns)}
                }

                let current = me.columns.get(col.dataField),
                    size    = me.headerWrapper.getButton(col.dataField) || current;

                if (current && current.hidden !== !!col.hidden) {
                    col = {...col, hidden: current.hidden}
                }

                if (size?.flex === 'none' && Neo.isNumber(size.width)) {
                    let {flex, ...rest} = col;

                    return {...rest, width: size.width}
                }

                return col
            }).sort((a, b) => indexOf(a) - indexOf(b));

        return capture(descriptors)
    }

    /**
     * @summary Loads the Gantt command menu when {@link #headerMenu} enables defaults without an explicit `module`.
     * @returns {Promise<Function>}
     * @protected
     */
    async loadHeaderMenuModule() {
        return (await import('./HeaderMenu.mjs')).default
    }

    /**
     * @summary Renders a task date as its day, short month and year in the axis wall clock, for the date columns of
     * {@link #addableColumns}.
     * @param {Object}                  data       Renderer payload
     * @param {Date|Number|String|null} data.value Field value from the task record
     * @returns {String|null} e.g. `17 May 2027`, or `null` without a valid date
     */
    renderTaskDate({value}) {
        let me   = this,
            date = value instanceof Date
                ? value
                : (value === null || value === undefined || value === '' ? null : new Date(value));

        return date && !isNaN(date) && me.timeAxis
            ? TimeAxisHeader.formatWall(me.locale, {day: 'numeric', month: 'short', year: 'numeric'}, me.timeAxis.wallTime(date))
            : null
    }

    /**
     * @summary Syncs the standalone add-column chrome toolbar outside `ariaWrapper` without altering grid columns.
     * @protected
     */
    syncAddColumnControl() {
        let me      = this,
            toolbar = me.addColumnToolbar,
            index;

        if (me.addColumnControl) {
            if (!toolbar || toolbar.isDestroyed) {
                toolbar = me.addColumnToolbar = Neo.create(Toolbar, {
                    appName: me.appName,
                    cls    : ['neo-gantt-add-column-toolbar'],
                    flex   : 'none',
                    items  : ['->', {
                        module   : AddColumnButton,
                        gantt    : me,
                        reference: 'add-column-button'
                    }],
                    parentId: me.id,
                    theme   : me.theme,
                    windowId: me.windowId
                });

                index = me.searchToolbar && me.items?.includes(me.searchToolbar) ? 1 : 0;

                if (me.isConstructed) {
                    me.insert(index, toolbar)
                } else {
                    me.items.splice(index, 0, toolbar)
                }
            }
        } else if (toolbar) {
            me.addColumnToolbar = null;

            if (me.items?.includes(toolbar)) {
                me.remove(toolbar, true)
            } else if (!toolbar.isDestroyed) {
                toolbar.destroy()
            }
        }
    }
}

export default Neo.setupClass(AddColumn);
