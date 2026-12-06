import Component from '../../../src/component/Base.mjs';

/**
 * @summary A day as it is said: the weekday, the date and the year in long form, in the words of the voice the page
 * is set to. The same day is kept as `YYYY-MM-DD`, UTC, and this component says it in the voice's language only.
 *
 * @class Neo.examples.theme.daybook.Day
 * @extends Neo.component.Base
 */
class Day extends Component {
    /**
     * How the day is said, `Intl.DateTimeFormat` options.
     * @member {Object} formatOptions
     * @static
     */
    static formatOptions = {day: 'numeric', month: 'long', timeZone: 'UTC', weekday: 'long', year: 'numeric'}

    static config = {
        /**
         * @member {String} className='Neo.examples.theme.daybook.Day'
         * @protected
         */
        className: 'Neo.examples.theme.daybook.Day',
        /**
         * The day as it is kept: `YYYY-MM-DD`, UTC.
         * @member {String|null} day_=null
         * @reactive
         */
        day_: null,
        /**
         * @member {Boolean} localized=true
         */
        localized: true,
        /**
         * @member {String} tag='span'
         */
        tag: 'span'
    }

    /**
     * @summary Says the new day.
     * @param {String|null} value    The new day
     * @param {String|null} oldValue The day it replaces
     * @protected
     */
    afterSetDay(value, oldValue) {
        this.isConstructed && this.sayDay()
    }

    /**
     * @summary Says the day for the first time, once the voice is known.
     */
    onConstructed() {
        super.onConstructed();
        this.sayDay()
    }

    /**
     * @summary Says the day in the new voice.
     * @param {Object} payload What the provider says about the change
     * @protected
     */
    onLocaleChange(payload) {
        this.sayDay()
    }

    /**
     * @summary Writes the day in the words of the current voice.
     */
    sayDay() {
        let me     = this,
            {day}  = me,
            locale = me.getLocaleProvider()?.getLocale();

        me.text = day ? new Intl.DateTimeFormat(locale, Day.formatOptions).format(new Date(day)) : null
    }
}

export default Neo.setupClass(Day);
