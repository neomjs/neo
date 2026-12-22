import DateUtil       from '../../util/Date.mjs';
import Event          from '../model/Event.mjs';
import Store          from '../../../src/data/Store.mjs';
import TimelineEvents from '../../timeline/store/Events.mjs';

const dayInMs = 86400000;

/**
 * @summary Event store for calendar views, with lookups for the events of a day and the bars of a range of days.
 * @class Neo.calendar.store.Events
 * @extends Neo.data.Store
 */
class Events extends Store {
    static config = {
        /**
         * @member {String} className='Neo.calendar.store.Events'
         * @protected
         */
        className: 'Neo.calendar.store.Events',
        /**
         * @member {String} keyProperty='id'
         */
        keyProperty: 'id',
        /**
         * @member {Neo.data.Model} model=Event
         * @reactive
         */
        model: Event,
        /**
         * The event related algorithms rely on the startDate based sorting
         * @member {Object[]} sorters
         */
        sorters: [{
            property             : 'startDate',
            direction            : 'ASC',
            reapplyOnRecordChange: true
        }]
    }

    /**
     * @summary Returns the bar records overlapping the inclusive `[startDate, endDate]` day range, sorted by `startDate`
     * ascending. The query bounds and each record's span of days are compared as inclusive `yyyy-mm-dd` calendar days.
     * @param {Date} startDate Inclusive range start day
     * @param {Date} endDate Inclusive range end day
     * @returns {Neo.calendar.model.Event[]}
     */
    getAllDayRecords(startDate, endDate) {
        if (!startDate || !endDate) {
            return []
        }

        let me         = this,
            rangeStart = DateUtil.convertToyyyymmdd(startDate),
            rangeEnd   = DateUtil.convertToyyyymmdd(endDate),
            records    = [],
            i          = 0,
            len        = me.getCount(),
            eventEnd, eventStart, record, span;

        if (rangeEnd < rangeStart) {
            return records
        }

        for (; i < len; i++) {
            record = me.getAt(i);

            if (record.startDate && record.endDate && me.isBarRecord(record)) {
                span       = me.getBarSpan(record);
                eventStart = DateUtil.convertToyyyymmdd(span.startDate);
                eventEnd   = DateUtil.convertToyyyymmdd(span.endDate);

                if (eventStart <= rangeEnd && eventEnd >= rangeStart) {
                    records.push(record)
                }
            }
        }

        return records.sort((a, b) => a.startDate - b.startDate)
    }

    /**
     * @summary Returns the first and the last day of a bar record, in the shape `Neo.util.Date.clipDaySpan()` takes.
     * An all-day record ends on the day of its `endDate`. A timed one ends on the day of its last millisecond, so an end
     * at midnight does not reach the day which begins then.
     * @param {Neo.calendar.model.Event} record
     * @returns {{endDate: Date, startDate: Date}}
     */
    getBarSpan(record) {
        let {allDay, endDate, startDate} = record;

        return {endDate: allDay ? endDate : new Date(endDate - 1), startDate}
    }

    /**
     * @summary Returns the records of a day in store order: the ones which start and end on it, and the timed records
     * which are no bar and whose `[startDate, endDate)` meets it from another day. A record without both dates is skipped.
     * @param {Date} date
     * @returns {Neo.calendar.model.Event[]}
     */
    getDayRecords(date) {
        let me         = this,
            dayEnd     = DateUtil.clone(date),
            dayStart   = DateUtil.clone(date),
            dayRecords = [],
            i          = 0,
            len        = me.getCount(),
            endDate, record, startDate;

        dayStart.setHours( 0, 0, 0, 0);
        dayEnd  .setHours(24, 0, 0, 0);

        for (; i < len; i++) {
            record               = me.getAt(i);
            ({endDate, startDate} = record);

            if (startDate && endDate && (
                DateUtil.matchDate(date, startDate) && DateUtil.matchDate(date, endDate) ||
                !me.isBarRecord(record) && TimelineEvents.intersectsRange(+startDate, +endDate, +dayStart, +dayEnd)
            )) {
                dayRecords.push(record)
            }
        }

        return dayRecords
    }

    /**
     * @summary Returns a bar record's dates moved by the calendar days from one rendered day to another. Counting days
     * rather than minutes keeps both clock times and the number of days across a daylight-saving change.
     * @param {Neo.calendar.model.Event} record The dragged bar record
     * @param {Object} days The rendered day endpoints of the move
     * @param {String} days.fromDay The yyyy-mm-dd day on which the bar got grabbed
     * @param {String} days.toDay The yyyy-mm-dd day which received the drop
     * @returns {{endDate: Date, startDate: Date}} Clones of the record's dates, unchanged for a drop on the grabbed day
     * @protected
     */
    getMovedBarDates(record, {fromDay, toDay}) {
        // rounded, since a day with a daylight-saving change has 23 or 25 hours
        let deltaDays = Math.round((DateUtil.convertFromyyyymmdd(toDay) - DateUtil.convertFromyyyymmdd(fromDay)) / dayInMs),
            endDate   = DateUtil.clone(record.endDate),
            startDate = DateUtil.clone(record.startDate);

        if (deltaDays) {
            endDate  .setDate(endDate  .getDate() + deltaDays);
            startDate.setDate(startDate.getDate() + deltaDays)
        }

        return {endDate, startDate}
    }

    /**
     * @summary True when the views draw the record as a bar across days and not in a time column: an all-day record, or
     * a timed one which ends at its start time on the next calendar day or later. A record without both dates is none.
     * @param {Neo.calendar.model.Event} record
     * @returns {Boolean}
     */
    isBarRecord(record) {
        let {allDay, endDate, startDate} = record,
            nextDay;

        if (!startDate || !endDate) {
            return false
        }

        nextDay = DateUtil.clone(startDate);
        nextDay.setDate(nextDay.getDate() + 1);

        return Boolean(allDay) || endDate >= nextDay
    }
}

export default Neo.setupClass(Events);
