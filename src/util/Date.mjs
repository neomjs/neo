import Base from '../core/Base.mjs';

const formats = new Map();

/**
 * @summary Static calendar and wall-clock date utilities.
 * @class Neo.util.Date
 * @extends Neo.core.Base
 */
class DateUtil extends Base {
    static config = {
        /**
         * @member {String} className='Neo.util.Date'
         * @protected
         */
        className: 'Neo.util.Date',
        /**
         * Valid values for dayNameFormat
         * @member {String[]} dayNameFormats=['narrow', 'short', 'long']
         * @protected
         * @static
         */
        dayNameFormats: ['narrow', 'short', 'long'],
        /**
         * Valid values for monthNameFormat
         * @member {String[]} monthNameFormats=['narrow', 'short', 'long']
         * @protected
         * @static
         */
        monthNameFormats: ['narrow', 'short', 'long'],
        /**
         * Valid values for dayNameFormat
         * @member {Number[]} weekStartDays=[0, 1, 2, 3, 4, 5, 6]
         * @protected
         * @static
         */
        weekStartDays: [0, 1, 2, 3, 4, 5, 6]
    }

    /**
     * @summary Clips a span of days to the rendered days of a view.
     * @param {String[]} days           The rendered days as yyyy-mm-dd values, ascending
     * @param {Object}   span
     * @param {Date}     span.startDate The first day of the span
     * @param {Date}     span.endDate   The last day of the span, inclusive
     * @returns {{startIndex: Number, endIndex: Number, continuesBefore: Boolean, continuesAfter: Boolean}|null}
     * The first and the last index of `days` inside the span, and whether the span reaches beyond them.
     * Null when no rendered day is inside the span.
     */
    static clipDaySpan(days, {startDate, endDate}) {
        let start      = DateUtil.convertToyyyymmdd(startDate),
            end        = DateUtil.convertToyyyymmdd(endDate),
            isInside   = day => day >= start && day <= end,
            startIndex = days.findIndex(isInside),
            endIndex   = days.findLastIndex(isInside);

        return startIndex < 0 ? null : {
            continuesAfter : end > days[endIndex],
            continuesBefore: start < days[startIndex],
            endIndex,
            startIndex
        }
    }

    /**
     * Clones a Date instance using the same value
     * @param {Date|null} date
     * @returns {Date|null} the cloned date object
     */
    static clone(date) {
        return date && new Date(date.valueOf()) || null
    }

    /**
     * Returns the local midnight of a yyyy-mm-dd value, the inverse of {@link #convertToyyyymmdd}.
     * `new Date('yyyy-mm-dd')` would read the value as UTC, which is the previous day west of UTC, while a date-time
     * without an offset is local. Parsing the ISO string keeps years 0-99 and signed years, which `new Date(y, m, d)`
     * would not. In a zone that skips midnight, the result is the first valid time of that day.
     * @param {String} value the yyyy-mm-dd formatted date
     * @returns {Date}
     */
    static convertFromyyyymmdd(value) {
        return new Date(`${value}T00:00:00`)
    }

    /**
     * @summary Formats the Date's local calendar day in ISO date form.
     * Reading its calendar fields preserves historical offsets that include seconds.
     * @param {Date} date
     * @returns {String} the yyyy-mm-dd formatted date
     */
    static convertToyyyymmdd(date) {
        const day = new Date(0);

        day.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate());

        return day.toISOString().split('T')[0]
    }

    /**
     * @summary Formats wall-clock fields carried by a Date's UTC getters, or the range up to an inclusive end.
     * @param {String} locale
     * @param {Object} options `Intl.DateTimeFormat` options; the zone is UTC because the date already holds wall time
     * @param {Date} wall
     * @param {Date} [wallEnd]
     * @returns {String}
     */
    static formatWall(locale, options, wall, wallEnd) {
        const key    = `${locale}|${JSON.stringify(options)}`;
        let   format = formats.get(key);

        if (!format) {
            format = new Intl.DateTimeFormat(locale, {...options, timeZone: 'UTC'});
            formats.set(key, format)
        }

        return wallEnd ? format.formatRange(wall, wallEnd) : format.format(wall)
    }

    /**
     * Returns the amount of days inside the month of a passed date object
     * @param {Date} date
     * @returns {Number} days inside the month
     */
    static getDaysInMonth(date) {
        // The Date constructor reads the years 0-99 as 1900-1999, setUTCFullYear() keeps the full year
        let day = new Date(0);

        day.setUTCFullYear(date.getFullYear(), date.getMonth() + 1, 0);

        return day.getUTCDate()
    }

    /**
     * @param {Date} date
     * @param {Number} weekStartDay 0-6
     * @returns {Number}
     */
    static getFirstDayOffset(date, weekStartDay) {
        let firstDayInMonth = DateUtil.getFirstDayOfMonth(date),
            firstDayOffset  = firstDayInMonth - weekStartDay;

        return firstDayOffset < 0 ? firstDayOffset + 7 : firstDayOffset
    }

    /**
     * Returns the day number of the first day of a passed date object
     * @param {Date} date
     * @returns {Number} 0-6 (Sun-Sat)
     */
    static getFirstDayOfMonth(date) {
        // The Date constructor reads the years 0-99 as 1900-1999, setUTCFullYear() keeps the full year
        let day = new Date(0);

        day.setUTCFullYear(date.getFullYear(), date.getMonth(), 1);

        return day.getUTCDay()
    }

    /**
     * Returns the ISO 8601 week number of the passed date.
     * https://en.wikipedia.org/wiki/ISO_8601
     * The week is the one of the local calendar day of the date (year, month and day in the local time zone),
     * so neither the time zone nor the time of day changes the result.
     * @param {Date} targetDate
     * @returns {Number}
     */
    static getWeekOfYear(targetDate) {
        // Date.UTC(year, ...) reads the years 0-99 as 1900-1999, setUTCFullYear() keeps the full year
        let date = new Date(0),
            dayNumber, firstDay;

        date.setUTCFullYear(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate());
        dayNumber = (date.getUTCDay() + 6) % 7;

        // The Thursday of the ISO week decides which ISO year the week belongs to
        date.setUTCDate(date.getUTCDate() - dayNumber + 3);

        firstDay = new Date(date.valueOf());
        firstDay.setUTCMonth(0, 1);

        return Math.floor((date.valueOf() - firstDay.valueOf()) / (7 * 24 * 3600 * 1000)) + 1
    }

    /**
     * @param {Date} date
     * @param {Number} weekStartDay 0-6
     * @returns {Number} 5-6
     */
    static getWeeksOfMonth(date, weekStartDay) {
        let daysInMonth    = DateUtil.getDaysInMonth(date),
            firstDayOffset = DateUtil.getFirstDayOffset(date, weekStartDay);

        return (daysInMonth + firstDayOffset) / 7 > 5 ? 6 : 5
    }

    /**
     * Returns true in case the day, month & year of 2 given Date objects are the same
     * @param {Date} date1
     * @param {Date} date2
     * @returns {Boolean}
     */
    static matchDate(date1, date2) {
        return date1.getFullYear() === date2.getFullYear() &&
               date1.getMonth()    === date2.getMonth()    &&
               date1.getDate()     === date2.getDate()
    }

    /**
     * @summary Moves a date by whole months. A day which the target month does not have becomes its last day, so one
     * month after January 31 is the end of February. The time of day stays, unless the clocks skip it on the new day.
     * @param {Object} data
     * @param {Date}   data.date                 The date to start from, which stays as it is
     * @param {Number} [data.day=date.getDate()] The day to land on, in place of the date's own
     * @param {Number} data.step                 Signed amount of months, 12 for a year
     * @returns {Date}
     */
    static shiftMonth({date, day=date.getDate(), step}) {
        let lastDay = new Date(0),
            month   = date.getMonth() + step,
            target  = DateUtil.clone(date);

        // Moving in one step: a day in between can lack the time of day, when the clocks go forward
        lastDay.setUTCFullYear(date.getFullYear(), month + 1, 0);
        target.setMonth(month, Math.min(day, lastDay.getUTCDate()));

        return target
    }

    /**
     * @summary Normalizes a `Date`, ISO `yyyy-mm-dd` date string, or timestamp into local noon (`12:00:00`) of its
     * calendar day, avoiding UTC midnight rollover, time-of-day skew in day-bound comparisons, and DST midnight gaps
     * across date selectors, calendars, schedulers, and Gantt charts.
     * @param {Date|Number|String} value
     * @returns {Date}
     */
    static toLocalNoon(value) {
        if (Neo.isString(value)) {
            if (/^[+-]?\d{4,}-\d{2}-\d{2}$/.test(value)) {
                return new Date(`${value}T12:00:00`)
            }

            if (/^\d{1,4}-\d{1,2}-\d{1,2}$/.test(value)) {
                let [year, month, day] = value.split('-').map(Number),
                    date               = new Date(year, month - 1, day, 12);

                date.setFullYear(year);

                return date
            }
        }

        let source = Neo.typeOf(value) === 'Date' ? value : new Date(value);

        if (Number.isNaN(source.getTime())) {
            return new Date(NaN)
        }

        let year = source.getFullYear(),
            date = new Date(year, source.getMonth(), source.getDate(), 12);

        date.setFullYear(year);

        return date
    }
}

export default Neo.setupClass(DateUtil);
