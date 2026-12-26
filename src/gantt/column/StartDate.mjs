import Column         from '../../grid/column/Base.mjs';
import TimeAxis       from '../../timeline/TimeAxis.mjs';
import TimeAxisHeader from '../../timeline/TimeAxisHeader.mjs';

const
    dayMs      = 86_400_000,
    dayFormat  = {month: 'short', day: 'numeric'},
    timeFormat = {month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'};

/**
 * @summary A Gantt task's start date, read on the chart's time axis clock and in the bar label's format.
 * @description The cell shows what the bar's label shows for the same edge ({@link Neo.timeline.Column#formatBarDates}):
 * the axis zone's calendar day for a task that starts and ends at midnight there, and the day with its hours and
 * minutes for any other task. The grid's {@link Neo.gantt.plugin.CellEditing} writes an edit of the cell through the
 * Gantt's scheduling cascade, so the column takes edits once the Gantt has `cellEditing` on and the column `editable`.
 * @class Neo.gantt.column.StartDate
 * @extends Neo.grid.column.Base
 * @see Neo.gantt.column.EndDate
 */
class StartDate extends Column {
    static config = {
        /**
         * @member {String} className='Neo.gantt.column.StartDate'
         * @protected
         */
        className: 'Neo.gantt.column.StartDate',
        /**
         * @member {String} dataField='startDate'
         */
        dataField: 'startDate',
        /**
         * Which edge of the task the cell shows: `'start'` or `'end'`.
         * @member {String} edge='start'
         * @protected
         */
        edge: 'start',
        /**
         * The date's locale. `null` takes the chart's ({@link Neo.timeline.Column#locale}), as the bar's label does.
         * @member {String|null} locale=null
         */
        locale: null,
        /**
         * @member {String} type='startdate'
         * @protected
         */
        type: 'startdate'
    }

    /**
     * @param {Object}             data
     * @param {Neo.grid.Container} data.gridContainer
     * @param {Object}             data.record
     * @returns {String|null}
     */
    cellRenderer({gridContainer, record}) {
        return this.formatTaskDate(record, gridContainer || this.parent)
    }

    /**
     * @summary Formats the task's edge on the chart's axis clock: an exclusive end that falls on midnight names the day
     * before it, the last day the bar covers.
     * @param {Neo.data.Record|Object} record The task
     * @param {Neo.gantt.Container}    [gantt] The owning chart
     * @returns {String|null} e.g. `Apr 26`, or `null` for a task without a valid date on this edge
     */
    formatTaskDate(record, gantt) {
        let me        = this,
            timeline  = gantt?.timelineColumn,
            axis      = timeline?.timeAxis || TimeAxis,
            locale    = me.locale || timeline?.locale || Neo.config.locale,
            startDate = me.toTaskDate(axis, me.getRecordValue(record, gantt?.startDateField || 'startDate')),
            endDate   = me.toTaskDate(axis, me.getRecordValue(record, gantt?.endDateField   || 'endDate')),
            isEnd     = me.edge === 'end',
            date      = isEnd ? endDate : startDate,
            wall, wallEnd, allDay;

        if (!date) {
            return null
        }

        // A missing or invalid other edge reads as this one, so a half-cleared task keeps its day format
        startDate ??= date;
        endDate   ??= date;
        wall      = axis.wallTime(startDate);
        wallEnd   = axis.wallTime(endDate);
        allDay    = +wall % dayMs === 0 && +wallEnd % dayMs === 0;

        if (!isEnd) {
            return TimeAxisHeader.formatWall(locale, allDay ? dayFormat : timeFormat, wall)
        }

        if (allDay && +endDate > +startDate) {
            wallEnd = TimeAxisHeader.lastWallMoment(axis, {endDate})
        }

        return TimeAxisHeader.formatWall(locale, allDay ? dayFormat : timeFormat, wallEnd)
    }

    /**
     * Serializes the instance into a JSON-compatible object for the Neural Link.
     * @returns {Object}
     */
    toJSON() {
        return {
            ...super.toJSON(),
            locale: this.locale
        }
    }

    /**
     * @summary Reads a record's date value on the axis calendar.
     * @param {Neo.timeline.TimeAxis|Function} axis  The chart's axis, or the TimeAxis class
     * @param {Date|Number|String|null}         value The record's value
     * @returns {Date|null} `null` for a missing, empty or unparseable value
     * @protected
     */
    toTaskDate(axis, value) {
        if (value == null || value === '') {
            return null
        }

        let date = axis.toDate(value);

        return Number.isNaN(+date) ? null : date
    }
}

export default Neo.setupClass(StartDate);
