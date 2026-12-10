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
         * @reactive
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
     * @param {Object}              data               Renderer data for one task row.
     * @param {Neo.gantt.Container} data.gridContainer Owning Gantt container.
     * @param {Object}              data.record        Task record for the row.
     * @param {Date|null}           data.value         Deadline field value.
     * @returns {Object|null} Formatted deadline cell VDOM, or `null` without a valid date.
     */
    cellRenderer({gridContainer, record, value}) {
        let date     = value instanceof Date ? value : value ? new Date(value) : null,
            gantt    = gridContainer || this.parent,
            timeline = gantt?.timelineColumn,
            axis     = timeline?.timeAxis,
            locale   = gantt?.locale || timeline?.locale || Neo.config.locale,
            endDate, late;

        if (!date || isNaN(date)) {
            return null
        }

        endDate = record?.endDate ?? record?.get?.(gantt?.endDateField || 'endDate');
        late    = endDate && endDate > date;

        return {
            ...(late ? {cls: ['neo-gantt-deadline-late']} : null),
            text: axis
                ? TimeAxisHeader.formatWall(locale, {day: 'numeric', month: 'short', year: 'numeric'}, axis.wallTime(date))
                : date.toLocaleDateString()
        }
    }
}

export default Neo.setupClass(Deadline);
