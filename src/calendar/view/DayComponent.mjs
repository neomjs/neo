import WeekComponent from './week/Component.mjs';

/**
 * @summary The calendar's day view: a week view with one visible column, which shows the current date of the calendar.
 *
 * {@link Neo.calendar.view.MainContainer} loads it for the `day` entry of its
 * {@link Neo.calendar.view.MainContainer#views}. It takes its events, time axis and dragging from
 * {@link Neo.calendar.view.week.Component}.
 * @class Neo.calendar.view.DayComponent
 * @extends Neo.calendar.view.week.Component
 */
class DayComponent extends WeekComponent {
    static config = {
        /**
         * @member {String} className='Neo.calendar.view.DayComponent'
         * @protected
         */
        className: 'Neo.calendar.view.DayComponent',
        /**
         * @member {String[]} baseCls=['neo-calendar-daycomponent','neo-calendar-weekcomponent']
         */
        baseCls: ['neo-calendar-daycomponent', 'neo-calendar-weekcomponent'],
        /**
         * Amount of hidden columns on both sides each inside this view.
         * @member {Number} columnsBuffer=1
         * @reactive
         */
        columnsBuffer: 1,
        /**
         * Amount of visible columns inside this view.
         * @member {Number} columnsVisible=1
         * @reactive
         */
        columnsVisible: 1
    }

    /**
     * @param {Date} date
     */
    setFirstColumnDate(date) {
        date.setDate(date.getDate() - this.columnsBuffer);
    }
}

export default Neo.setupClass(DayComponent);
