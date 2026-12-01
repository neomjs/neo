import Calendar from '../../../../src/calendar/view/MainContainer.mjs';
import Card     from './Base.mjs';

const today = new Date(),
      year  = today.getFullYear(),
      month = today.getMonth();

const CALENDAR_EVENTS = [
    {id: 1,  allDay: true,  calendarId: 2, startDate: new Date(year, month, 1),         endDate: new Date(year, month, 1, 23, 59),  title: 'v14.2 Kickoff'},
    {id: 2,  allDay: false, calendarId: 1, startDate: new Date(year, month, 2, 9, 30),  endDate: new Date(year, month, 2, 10, 30),  title: 'Architecture Sync'},
    {id: 3,  allDay: false, calendarId: 3, startDate: new Date(year, month, 3, 14),     endDate: new Date(year, month, 3, 15, 30),  title: 'Theme Token Audit'},
    {id: 4,  allDay: true,  calendarId: 2, startDate: new Date(year, month, 5),         endDate: new Date(year, month, 5, 23, 59),  title: 'Design Freeze'},
    {id: 5,  allDay: false, calendarId: 1, startDate: new Date(year, month, 8, 10),     endDate: new Date(year, month, 8, 11, 30),  title: 'Grid Perf Review'},
    {id: 6,  allDay: false, calendarId: 3, startDate: new Date(year, month, 9, 13),     endDate: new Date(year, month, 9, 14, 30),  title: 'Density QA Pass'},
    {id: 7,  allDay: true,  calendarId: 2, startDate: new Date(year, month, 11),        endDate: new Date(year, month, 12, 23, 59), title: 'Beta Cut Window'},
    {id: 8,  allDay: false, calendarId: 1, startDate: new Date(year, month, 15, 9),     endDate: new Date(year, month, 15, 10, 30), title: 'Sprint Demo'},
    {id: 9,  allDay: false, calendarId: 3, startDate: new Date(year, month, 17, 15),    endDate: new Date(year, month, 17, 16, 30), title: 'A11y Contrast Check'},
    {id: 10, allDay: true,  calendarId: 2, startDate: new Date(year, month, 19),        endDate: new Date(year, month, 19, 23, 59), title: 'RC1 Published'},
    {id: 11, allDay: false, calendarId: 1, startDate: new Date(year, month, 22, 11),    endDate: new Date(year, month, 22, 12, 30), title: 'Docs & Guides Sync'},
    {id: 12, allDay: true,  calendarId: 2, startDate: new Date(year, month, 26),        endDate: new Date(year, month, 26, 23, 59), title: 'GA Release'}
];

/**
 * @summary A calendar opening on month view with three color-coded calendars and events across the month.
 * @class Neo.examples.theme.kitchenSink.card.Calendar
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class CalendarCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Calendar'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Calendar',
        /**
         * @member {String} category='Scheduling'
         * @reactive
         */
        category: 'Scheduling',
        /**
         * @member {String} docsClass='Neo.calendar.view.MainContainer'
         * @reactive
         */
        docsClass: 'Neo.calendar.view.MainContainer',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Calendar'},
            purpose: {text: 'Places events in time: views, calendars, all-day and timed events.'},
            body   : {items: [{
                module             : Calendar,
                activeView         : 'month',
                height             : 520,
                sideBarWidth       : 204,
                calendarStoreConfig: {data: [
                    {id: 1, active: true, color: 'blue',   name: 'Engineering'},
                    {id: 2, active: true, color: 'green',  name: 'Releases'},
                    {id: 3, active: true, color: 'orange', name: 'Design'}
                ]},
                eventStoreConfig: {data: CALENDAR_EVENTS}
            }]}
        },
        /**
         * @member {Boolean} lazy=true
         * @reactive
         */
        lazy: true,
        /**
         * @member {Number} lazyHeight=520
         * @reactive
         */
        lazyHeight: 520,
        /**
         * @member {String} span='2x2'
         * @reactive
         */
        span: '2x2',
        /**
         * @member {String} workbenchUrl='../../calendar/basic/index.html'
         * @reactive
         */
        workbenchUrl: '../../calendar/basic/index.html'
    }
}

export default Neo.setupClass(CalendarCard);
