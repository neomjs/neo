import Column         from '../../grid/column/Base.mjs';
import TimeAxisHeader from '../../timeline/TimeAxisHeader.mjs';

/**
 * @summary Read-only Gantt task-deadline column, formatted in the timeline axis's wall clock.
 * @class Neo.gantt.column.Deadline
 * @extends Neo.grid.column.Base
 */
class Deadline extends Column {
    static config = {
        /**
         * @member {String} className='Neo.gantt.column.Deadline'
         * @protected
         */
        className: 'Neo.gantt.column.Deadline',
        /**
         * @member {String} dataField='deadlineDate'
         */
        dataField: 'deadlineDate',
        /**
         * @member {String} type='deadline'
         * @protected
         */
        type: 'deadline'
    }

    /**
     * @summary Formats a task deadline and marks its cell when the task ends after it.
     * @param {Object} data Renderer data for one task row.
     * @returns {Object|String} Formatted deadline cell VDOM, or an empty string without a valid date.
     */
    cellRenderer({record, value}) {
        const date = value == null || value === '' ? null : new Date(value);

        if (!date || isNaN(date)) {
            return ''
        }

        const gantt = this.parent?.gridContainer,
            endDate = record?.endDate ?? record?.get?.(gantt?.endDateField || 'endDate'),
            late    = endDate && endDate > date,
            axis    = gantt?.timelineColumn?.timeAxis;

        return {
            ...(late ? {cls: ['neo-gantt-deadline-late']} : null),
            text: axis
                ? TimeAxisHeader.formatWall(gantt.locale, {day: 'numeric', month: 'short', year: 'numeric'}, axis.wallTime(date))
                : date.toLocaleDateString()
        }
    }
}

export default Neo.setupClass(Deadline);
