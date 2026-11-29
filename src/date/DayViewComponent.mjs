import Base     from '../component/Base.mjs';
import DateUtil from '../util/Date.mjs';
import NeoArray from '../util/Array.mjs';

/**
 * @summary Renders a month grid once its date and bound weekday formatter are available, marking the committed value,
 * disabled range bounds, and roving keyboard focus target.
 *
 * @class Neo.date.DayViewComponent
 * @extends Neo.component.Base
 */
class DayViewComponent extends Base {
    static config = {
        /**
         * @member {String} className='Neo.date.DayViewComponent'
         * @protected
         */
        className: 'Neo.date.DayViewComponent',
        /**
         * @member {String} ntype='day-view-component'
         * @protected
         */
        ntype: 'day-view-component',
        /**
         * @member {String[]} baseCls=['neo-day-view']
         * @protected
         */
        baseCls: ['neo-day-view'],
        /**
         * @member {Object} bind
         */
        bind: {
            intlFormatDay   : data => data.intlFormatDay,
            maxValue        : data => data.maxValue ?? null,
            minValue        : data => data.minValue ?? null,
            showDisabledDays: data => data.showDisabledDays ?? true,
            showWeekends    : data => data.showWeekends ?? true,
            value           : data => data.value ?? null,
            weekStartDay    : data => data.weekStartDay
        },
        /**
         * @member {Date|null} currentDate_=null
         * @protected
         * @reactive
         */
        currentDate_: null,
        /**
         * @member {Intl.DateTimeFormat|null} intlFormatDay_=null
         * @protected
         * @reactive
         */
        intlFormatDay_: null,
        /**
         * @member {String|null} maxValue_=null
         * @reactive
         */
        maxValue_: null,
        /**
         * @member {String|null} minValue_=null
         * @reactive
         */
        minValue_: null,
        /**
         * True shows day numbers for adjacent-month overflow cells.
         * @member {Boolean} showDisabledDays_=true
         * @reactive
         */
        showDisabledDays_: true,
        /**
         * @member {Boolean} showWeekends_=true
         * @reactive
         */
        showWeekends_: true,
        /**
         * @member {String|null} value_=null
         * @reactive
         */
        value_: null,
        /**
         * 0-6 => Sun-Sat
         * @member {Number} weekStartDay_=0
         * @reactive
         */
        weekStartDay_: 0,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cn: []}
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);
        this.createContent(true)
    }

    /**
     * Triggered after the currentDate config got changed
     * @param {Date|null} value
     * @param {Date|null} oldValue
     * @protected
     */
    afterSetCurrentDate(value, oldValue) {
        this.isConstructed && this.recreateContent(false)
    }

    /**
     * @summary Rebuilds the day view when its bound weekday formatter arrives or changes.
     * @param {Intl.DateTimeFormat|null} value    The new weekday formatter.
     * @param {Intl.DateTimeFormat|null} oldValue The previous weekday formatter.
     * @protected
     */
    afterSetIntlFormatDay(value, oldValue) {
        this.isConstructed && this.recreateContent(false)
    }

    /**
     * Triggered after the maxValue config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetMaxValue(value, oldValue) {
        this.isConstructed && this.recreateContent(false)
    }

    /**
     * Triggered after the minValue config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetMinValue(value, oldValue) {
        this.isConstructed && this.recreateContent(false)
    }

    /**
     * Triggered after the showDisabledDays config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowDisabledDays(value, oldValue) {
        this.isConstructed && this.recreateContent(false)
    }

    /**
     * Triggered after the showWeekends config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowWeekends(value, oldValue) {
        this.isConstructed && this.recreateContent(false)
    }

    /**
     * Triggered after the value config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetValue(value, oldValue) {
        this.isConstructed && this.recreateContent(false)
    }

    /**
     * Triggered after the weekStartDay config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetWeekStartDay(value, oldValue) {
        this.isConstructed && this.recreateContent(false)
    }

    /**
     * @summary Builds the month grid only after both rendering inputs are available.
     * @param {Boolean} silent=false  True to update the vdom silently.
     * @param {Object}  [containerEl] The target VDOM node, defaulting to this component's VDOM.
     */
    createContent(silent=false, containerEl) {
        let me            = this,
            {currentDate} = me;

        if (!currentDate || !me.intlFormatDay) {
            return
        }

        let currentMonth    = currentDate.getMonth(),
            currentYear     = currentDate.getFullYear(),
            date            = DateUtil.clone(currentDate),
            today           = new Date(),
            todayDay        = today.getDate(),
            isCurrentMonth  = today.getFullYear() === currentYear && today.getMonth() === currentMonth,
            maxDate         = me.maxValue && me.dateFromValue(me.maxValue),
            minDate         = me.minValue && me.dateFromValue(me.minValue),
            valueDate       = me.value ? me.dateFromValue(me.value) : null,
            valueDay        = valueDate?.getDate(),
            valueMonth      = valueDate?.getMonth(),
            valueYear       = valueDate?.getFullYear(),
            daysInMonth     = DateUtil.getDaysInMonth(currentDate),
            firstDayInMonth = DateUtil.getFirstDayOfMonth(currentDate),
            firstDayOffset  = firstDayInMonth - me.weekStartDay,
            centerEl        = containerEl || me.vdom,
            columns         = 7,
            i               = 0,
            activeCellConfig, cellId, config, dateDay, day, firstEnabledCellConfig, hasContent, j, row, rows;

        firstDayOffset = firstDayOffset < 0 ? firstDayOffset + 7 : firstDayOffset;
        rows           = (daysInMonth + firstDayOffset) / 7 > 5 ? 6 : 5;
        day            = 1 - firstDayOffset;

        date.setHours(12, 0, 0, 0);
        date.setDate(day);

        centerEl.cn.push(me.createDayNamesRow());

        for (; i < rows; i++) {
            row = {cls: ['neo-row'], role: 'row', cn: []};

            for (j = 0; j < columns; j++) {
                hasContent = day > 0 && day <= daysInMonth;
                cellId     = me.getCellId(currentYear, currentMonth + 1, day);

                dateDay = date.getDay();

                config = {
                    id      : cellId,
                    cls     : hasContent ? ['neo-cell'] : ['neo-cell', 'neo-disabled'],
                    role    : 'gridcell',
                    tabIndex: hasContent ? -1 : null,
                    cn      : [{
                        cls : ['neo-cell-content'],
                        text: hasContent ? day : me.showDisabledDays ? date.getDate() : ''
                    }]
                };

                if (dateDay === 0 || dateDay === 6) {
                    if (!me.showWeekends) {
                        config.removeDom = true
                    }

                    config.cls.push('neo-weekend')
                }

                if (maxDate && date > maxDate || minDate && date < minDate) {
                    NeoArray.add(config.cls, 'neo-disabled')
                }

                if (config.cls.includes('neo-disabled')) {
                    config['aria-disabled'] = true
                } else if (hasContent && !firstEnabledCellConfig) {
                    firstEnabledCellConfig = config
                }

                if (isCurrentMonth && day === todayDay) {
                    config['aria-current'] = 'date';
                    config.cn[0].cls.push('neo-today')
                }

                if (valueYear === currentYear && valueMonth === currentMonth && day === valueDay && !config.cls.includes('neo-disabled')) {
                    config['aria-selected'] = true;
                    config.cls.push('neo-selected');
                    activeCellConfig = config
                }

                row.cn.push(config);

                date.setDate(date.getDate() + 1);

                day++
            }

            centerEl.cn.push(row)
        }

        activeCellConfig = activeCellConfig || firstEnabledCellConfig;

        if (activeCellConfig) {
            activeCellConfig.tabIndex = 0
        }

        !silent && me.update()
    }

    /**
     * @returns {Object}
     */
    createDayNamesRow() {
        let me   = this,
            date = DateUtil.clone(me.currentDate),
            i    = 0,
            len  = 7,
            row  = {cls: ['neo-row', 'neo-header-row'], role: 'row', cn: []},
            config, day;

        date.setDate(me.currentDate.getDate() - me.currentDate.getDay() + me.weekStartDay);

        for (; i < len; i++) {
            config =
            {cls: ['neo-cell'], role: 'columnheader', cn: [
                {cls: ['neo-cell-content'], text: me.intlFormatDay.format(date)}
            ]};

            day = date.getDay();

            if (!me.showWeekends && (day === 0 || day === 6)) {
                config.removeDom = true
            }

            row.cn.push(config);

            date.setDate(date.getDate() + 1)
        }

        return row
    }

    /**
     * @summary Reads a date-only string or `Date` at local noon so calendar-day comparisons avoid UTC rollover.
     * @param {Date|String} value
     * @returns {Date}
     * @protected
     */
    dateFromValue(value) {
        if (Object.prototype.toString.call(value) === '[object Date]') {
            let year = value.getFullYear(),
                date = new Date(year, value.getMonth(), value.getDate(), 12);

            date.setFullYear(year);

            return date
        }

        let [year, month, day] = String(value).split('-').map(Number),
            date               = new Date(year, month - 1, day, 12);

        date.setFullYear(year);

        return date
    }

    /**
     * @param {Number|String} year
     * @param {Number|String} month
     * @param {Number|String} day
     * @returns {String} id
     */
    getCellId(year, month, day) {
        day = day.toString();

        if (day.length < 2) {
            day = '0' + day
        }

        month = month.toString();

        if (month.length < 2) {
            month = '0' + month
        }

        return this.id + '__' + year + '-' + month + '-' + day
    }

    /**
     * Recreates the current month view
     * @param {Boolean} [syncIds=true]
     * @protected
     */
    recreateContent(syncIds=true) {
        let me = this;

        me.vdom.cn = [];
        me.createContent(true);

        // we need to sync the new ids into the vdom
        syncIds && me.syncVdomState(me.vnode, me.vdom, true);

        me.update()
    }
}

export default Neo.setupClass(DayViewComponent);
