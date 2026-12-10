import StartDate from './StartDate.mjs';

/**
 * @summary A Gantt task's end date, shown as the bar's label shows it.
 * @description A task's `endDate` is exclusive: a task that ends at midnight on the axis clock shows the last day it
 * covers, the day before its end. A task that ends at any other time shows its end with hours and minutes.
 * @class Neo.gantt.column.EndDate
 * @extends Neo.gantt.column.StartDate
 */
class EndDate extends StartDate {
    static config = {
        /**
         * @member {String} className='Neo.gantt.column.EndDate'
         * @protected
         */
        className: 'Neo.gantt.column.EndDate',
        /**
         * @member {String} dataField='endDate'
         */
        dataField: 'endDate',
        /**
         * @member {String} edge='end'
         * @protected
         */
        edge: 'end',
        /**
         * @member {String} type='enddate'
         * @protected
         */
        type: 'enddate'
    }
}

export default Neo.setupClass(EndDate);
