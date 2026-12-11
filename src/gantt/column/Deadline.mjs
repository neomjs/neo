import Column         from '../../grid/column/Base.mjs';
import TimeAxis       from '../../timeline/TimeAxis.mjs';
import TimeAxisHeader from '../../timeline/TimeAxisHeader.mjs';

const
    dayMs      = 86_400_000,
    dayFormat  = {month: 'short', day: 'numeric'},
    timeFormat = {month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'};

/**
 * @summary Read-only Gantt task-deadline column, formatted on the timeline axis's wall clock.
 *
 * A deadline at midnight on the axis clock covers that whole calendar day: the cell formats as a day
 * label matching {@link Neo.gantt.column.EndDate}, the track marker sits at that day's end (the next
 * midnight on the axis clock), and the task is late only when its exclusive end passes that next
 * midnight. A deadline with a time resolves to that exact instant and shows hours and minutes. Late
 * cells add both `.neo-gantt-deadline-late` and a configurable text prefix ({@link #overduePrefix})
 * so overdue status does not rely on colour alone.
 *
 * @class Neo.gantt.column.Deadline
 * @extends Neo.grid.column.Base
 * @see Neo.gantt.column.EndDate
 */
class Deadline extends Column {
    /**
     * @summary Single late predicate shared by the Gantt bar, track marker and Deadline column.
     * A task is late only when its exclusive end date is strictly after the resolved deadline boundary
     * (the next midnight on the axis clock for a midnight deadline; the exact instant otherwise).
     * @param {Neo.data.Model|Object}          record
     * @param {Object}                         [options={}]
     * @param {Neo.timeline.TimeAxis|Function} [options.axis=TimeAxis]
     * @param {Date|Number|String|null}        [options.deadlineDate]
     * @param {String}                         [options.deadlineField='deadlineDate']
     * @param {Date|Number|String|null}        [options.endDate]
     * @param {String}                         [options.endDateField='endDate']
     * @returns {Boolean}
     */
    static isTaskLate(record, {axis=TimeAxis, deadlineDate, deadlineField='deadlineDate', endDate, endDateField='endDate'}={}) {
        let targetAxis = axis || TimeAxis,
            rawDl      = deadlineDate !== undefined ? deadlineDate : record?.[deadlineField] ?? record?.get?.(deadlineField),
            resolved   = this.resolveDeadline(rawDl, targetAxis),
            rawEnd, parsedEnd;

        if (!resolved) {
            return false
        }

        rawEnd    = endDate !== undefined ? endDate : record?.[endDateField] ?? record?.get?.(endDateField);
        parsedEnd = rawEnd == null || rawEnd === '' ? null : targetAxis.toDate(rawEnd);

        return Boolean(parsedEnd && !Number.isNaN(+parsedEnd) && +parsedEnd > +resolved.boundary)
    }

    /**
     * @summary Resolves a deadline value on the axis clock: midnight covers that whole day (boundary at the
     * next midnight on the axis clock); a deadline with a time resolves to that exact instant.
     * @param {Date|Number|String|null}        value           Deadline field value
     * @param {Neo.timeline.TimeAxis|Function} [axis=TimeAxis] Active time axis, or the TimeAxis class
     * @returns {{allDay: Boolean, boundary: Date, date: Date, wall: Date}|null}
     */
    static resolveDeadline(value, axis=TimeAxis) {
        let targetAxis, date, wall, allDay, nextWall, boundary;

        if (value == null || value === '') {
            return null
        }

        targetAxis = axis || TimeAxis;
        date       = targetAxis.toDate(value);

        if (Number.isNaN(+date)) {
            return null
        }

        wall   = targetAxis.wallTime(date);
        allDay = +wall % dayMs === 0;

        if (allDay) {
            nextWall = new Date(+wall + dayMs);
            boundary = typeof targetAxis.fromWallTime === 'function'
                ? targetAxis.fromWallTime(nextWall)
                : TimeAxis.fromWallTimeInZone(nextWall, null)
        } else {
            boundary = date
        }

        return {allDay, boundary, date, wall}
    }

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
         * The date's locale. `null` takes the chart's ({@link Neo.timeline.Column#locale}), matching
         * {@link Neo.gantt.column.StartDate}.
         * @member {String|null} locale=null
         */
        locale: null,
        /**
         * Non-colour text prefix prepended to a late deadline cell (`Overdue · Dec 9`).
         * Set to `false` or `''` to omit the prefix.
         * @member {String|Boolean} overduePrefix='Overdue'
         */
        overduePrefix: 'Overdue',
        /**
         * @member {String} type='deadline'
         * @protected
         */
        type: 'deadline'
    }

    /**
     * @summary Formats a task deadline on the axis clock and flags overdue cells with text and styling.
     * @param {Object}              data               Renderer data for one task row.
     * @param {Neo.gantt.Container} data.gridContainer Owning Gantt container.
     * @param {Object}              data.record        Task record for the row.
     * @param {Date|null}           data.value         Deadline field value.
     * @returns {Object|null} Formatted deadline cell VDOM, or `null` without a valid date.
     */
    cellRenderer({gridContainer, record, value}) {
        let me       = this,
            gantt    = gridContainer || me.parent,
            timeline = gantt?.timelineColumn,
            axis     = timeline?.timeAxis || TimeAxis,
            locale   = me.locale || gantt?.locale || timeline?.locale || Neo.config.locale,
            resolved = Deadline.resolveDeadline(value, axis),
            formatted, late, text;

        if (!resolved) {
            return null
        }

        formatted = TimeAxisHeader.formatWall(locale, resolved.allDay ? dayFormat : timeFormat, resolved.wall);
        late      = Deadline.isTaskLate(record, {
            axis,
            deadlineDate: resolved.date,
            endDateField: gantt?.endDateField || 'endDate'
        });
        text      = late && me.overduePrefix ? `${me.overduePrefix} · ${formatted}` : formatted;

        return {
            ...(late ? {cls: ['neo-gantt-deadline-late']} : null),
            text
        }
    }

    /**
     * Serializes the instance into a JSON-compatible object for the Neural Link.
     * @returns {Object}
     */
    toJSON() {
        return {
            ...super.toJSON(),
            locale       : this.locale,
            overduePrefix: this.overduePrefix
        }
    }
}

export default Neo.setupClass(Deadline);
