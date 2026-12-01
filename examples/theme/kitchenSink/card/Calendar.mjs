import Calendar from '../../../../src/calendar/view/MainContainer.mjs';
import Card     from './Base.mjs';

const today = new Date();

/**
 * @summary A calendar's week view with two calendars and events on today, one of them all day.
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
                activeView         : 'week',
                height             : 520,
                calendarStoreConfig: {data: [
                    {id: 1, active: true, color: 'blue', name: 'Team'},
                    {id: 2, active: true, color: 'green', name: 'Releases'}
                ]},
                eventStoreConfig: {data: [{
                    id        : 1,
                    allDay    : true,
                    calendarId: 2,
                    endDate   : new Date(today.getFullYear(), today.getMonth(), today.getDate(), 23, 59),
                    startDate : new Date(today.getFullYear(), today.getMonth(), today.getDate()),
                    title     : 'Release day'
                }, {
                    id        : 2,
                    allDay    : false,
                    calendarId: 1,
                    endDate   : new Date(today.getFullYear(), today.getMonth(), today.getDate(), 10),
                    startDate : new Date(today.getFullYear(), today.getMonth(), today.getDate(), 9),
                    title     : 'Stand-up'
                }, {
                    id        : 3,
                    allDay    : false,
                    calendarId: 1,
                    endDate   : new Date(today.getFullYear(), today.getMonth(), today.getDate(), 16),
                    startDate : new Date(today.getFullYear(), today.getMonth(), today.getDate(), 14),
                    title     : 'Theme review'
                }]}
            }]}
        },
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
