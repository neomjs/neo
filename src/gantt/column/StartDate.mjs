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
     * @returns {String}
     */
    cellRenderer({gridContainer, record}) {
        return this.formatTaskDate(record, gridContainer || this.parent)
    }

    /**
     * @summary Formats the task's edge on the chart's axis clock: an exclusive end that falls on midnight names the day
     * before it, the last day the bar covers.
     * @param {Neo.data.Record|Object} record The task
     * @param {Neo.gantt.Container}    [gantt] The owning chart
     * @returns {String} e.g. `Apr 26`, or `''` for a task without the date
     */
    formatTaskDate(record, gantt) {
        let me         = this,
            timeline   = gantt?.timelineColumn,
            axis       = timeline?.timeAxis || TimeAxis,
            locale     = me.locale || timeline?.locale || Neo.config.locale,
            startValue = me.getRecordValue(record, gantt?.startDateField || 'startDate'),
            endValue   = me.getRecordValue(record, gantt?.endDateField   || 'endDate'),
            isEnd      = me.edge === 'end',
            value      = isEnd ? endValue : startValue,
            startDate, endDate, wall, wallEnd, allDay;

        if (value == null || value === '') {
            return ''
        }

        startDate = axis.toDate(startValue ?? value);
        endDate   = axis.toDate(endValue   ?? value);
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
}

export default Neo.setupClass(StartDate);
