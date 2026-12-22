import Calendar from '../model/Calendar.mjs';
import Store    from '../../../src/data/Store.mjs';

/**
 * @summary Holds the calendars which group the events, sorted by name.
 *
 * {@link Neo.calendar.view.MainContainerStateProvider} creates it as `stores.calendars`. Configure it, records
 * included, with {@link Neo.calendar.view.MainContainer#calendarStoreConfig}.
 * @class Neo.calendar.store.Calendars
 * @extends Neo.data.Store
 */
class Calendars extends Store {
    static config = {
        /**
         * @member {String} className='Neo.calendar.store.Calendars'
         * @protected
         */
        className: 'Neo.calendar.store.Calendars',
        /**
         * @member {String} keyProperty='id'
         */
        keyProperty: 'id',
        /**
         * @member {Neo.data.Model} model=Calendar
         * @reactive
         */
        model: Calendar,
        /**
         * @member {Object[]} sorters
         */
        sorters: [{
            property : 'name',
            direction: 'ASC'
        }]
    }
}

export default Neo.setupClass(Calendars);
