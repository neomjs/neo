import Base            from '../core/Base.mjs';
import TimeAxisHeader  from '../timeline/TimeAxisHeader.mjs';
import AddColumnButton from './AddColumnButton.mjs';

/**
 * @summary Gives a Gantt container an opt-in header cell that adds task columns while the chart runs.
 *
 * With {@link #addColumnControl} on, a last task header ({@link Neo.gantt.AddColumnButton}) lists the
 * {@link #addableColumns} the chart does not show. A pick appends that column to `taskColumns` through
 * {@link #addTaskColumn}, keeping the displayed order and the widths the user dragged.
 * @class Neo.gantt.AddColumn
 * @extends Neo.core.Base
 */
class AddColumn extends Base {
    /**
     * The `dataField` of the add-column cell, which no task record carries.
     * @member {String} addColumnField='neoAddColumn'
     * @static
     */
    static addColumnField = 'neoAddColumn'
    /**
     * The columns the control offers unless {@link #addableColumns} rewords or drops them.
     * @member {Object} defaultColumns
     * @static
     */
    static defaultColumns = {
        startDate  : {dataField: 'startDate',   text: 'Start',    width: 110, renderer: 'renderTaskDate'},
        endDate    : {dataField: 'endDate',     text: 'End',      width: 110, renderer: 'renderTaskDate'},
        percentDone: {dataField: 'percentDone', text: 'Progress', width: 90,  cellAlign: 'right'}
    }
    /**
     * @member {Object} defaultLabels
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
         * Adds a last header cell after the task columns. Its menu lists the {@link #addableColumns} the chart
         * does not show yet.
         * @member {Boolean} addColumnControl_=false
         * @reactive
         */
        addColumnControl_: false
    }

    /**
     * @summary Appends one of the {@link #addableColumns} to `taskColumns`, keeping what the user changed.
     * @description The new array lists the task columns in their displayed order, so a header drag survives, and
     * carries the width a header resize left on its button, which the descriptor does not hold. The add-column
     * header takes focus again once the columns are rebuilt.
     * @param {String} key A key of {@link #addableColumns}
     * @returns {Boolean} false for an unknown key or a column already shown
     */
    addTaskColumn(key) {
        const
            me              = this,
            column          = me.getAddableColumns()[key],
            {headerWrapper} = me,
            taskColumns     = me.taskColumns || [],
            byField         = new Map(taskColumns.map(col => [col.dataField, col])),
            shown           = (me.columns?.items || []).map(col => byField.get(col.dataField)).filter(Boolean),
            ordered         = [...shown, ...taskColumns.filter(col => !shown.includes(col))];

        if (!column) return false;

        me.taskColumns = [...ordered.map(col => {
            const button = col.dataField && headerWrapper?.getButton(col.dataField);

            if (button?.flex === 'none' && Neo.isNumber(button.width)) {
                const {flex, ...rest} = col;
                return {...rest, width: button.width}
            }

            return col
        }), {...column}];

        me.timeout(50).then(() => headerWrapper?.getButton(AddColumn.addColumnField)?.focus());

        return true
    }

    /**
     * @summary Rebuilds the columns to add or drop the add-column cell.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetAddColumnControl(value, oldValue) {
        if (oldValue !== undefined && this.configsApplied && this._columns) this.createColumns(null, this._columns)
    }

    /**
     * @summary Returns the offered columns, {@link #defaultColumns} changed by {@link #addableColumns}, that the
     * chart does not show: no shown column has their `dataField`.
     * @returns {Object} The descriptors by key
     */
    getAddableColumns() {
        const shown = new Set((this.columns?.items || []).map(col => col.dataField));

        return Object.fromEntries(Object.entries({...AddColumn.defaultColumns, ...this.addableColumns})
            .filter(([, column]) => column && !shown.has(column.dataField)))
    }

    /**
     * @summary Appends the add-column cell to the given task columns while {@link #addColumnControl} is on.
     * @param {Object[]} columns
     * @returns {Object[]}
     */
    withAddColumn(columns) {
        if (!this.addColumnControl) return columns;

        return [...columns || [], {
            ariaLabel : this.labels.addColumn,
            columnMenu: false,
            dataField : AddColumn.addColumnField,
            ntype     : AddColumnButton.prototype.ntype,
            renderer  : () => '',
            resizable : false,
            sortable  : false,
            width     : 40
        }]
    }

    /**
     * @summary Renders a task date as its day, short month and year in the axis wall clock, for the date columns of
     * {@link #addableColumns}.
     * @param {Object} data
     * @param {Date|Number|String|null} data.value
     * @returns {String} e.g. `17 May 2027`, or an empty string without a date
     */
    renderTaskDate({value}) {
        const date = value == null || value === '' ? null : new Date(value);

        return date && !isNaN(date) && this.timeAxis
            ? TimeAxisHeader.formatWall(this.locale, {day: 'numeric', month: 'short', year: 'numeric'}, this.timeAxis.wallTime(date))
            : ''
    }
}

export default Neo.setupClass(AddColumn);
