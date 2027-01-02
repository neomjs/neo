import Component from '../../component/Base.mjs';
import DateUtil  from '../../util/Date.mjs';
import NeoArray  from '../../util/Array.mjs';

const todayDate = new Date();

const today = {
    day  : todayDate.getDate(),
    month: todayDate.getMonth(),
    year : todayDate.getFullYear()
};

/**
 * @summary Shows a whole year as twelve month grids, with today marked and the days that have events shaded.
 *
 * A click on a day, or Enter or Space on the focused one, opens it: the calendar's date moves to it, and a calendar
 * with a day view shows that day. The grid holds one tab stop, on the calendar's date until the arrow keys move it.
 *
 * @class Neo.calendar.view.YearComponent
 * @extends Neo.component.Base
 */
class YearComponent extends Component {
    /**
     * The `KeyboardEvent.key` values whose browser default the day holding the tab stop cancels: an arrow key would
     * scroll the months while it moves the focus, and Space would scroll them a page while it opens a day.
     * The values are the four arrow keys and a space.
     * @member {String[]} preventDefaultKeys
     * @protected
     * @static
     */
    static preventDefaultKeys = ['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', ' ']

    static config = {
        /**
         * @member {String} className='Neo.calendar.view.YearComponent'
         * @protected
         */
        className: 'Neo.calendar.view.YearComponent',
        /**
         * @member {String[]} baseCls=['neo-calendar-yearcomponent']
         */
        baseCls: ['neo-calendar-yearcomponent'],
        /**
         * @member {Object} bind
         */
        bind: {
            calendarStore       : 'stores.calendars',
            currentDate         : data => data.currentDate,
            eventStore          : 'stores.events',
            locale              : data => data.locale,
            scrollNewYearFromTop: data => data.scrollNewYearFromTop,
            showWeekends        : data => data.showWeekends,
            weekStartDay        : data => data.weekStartDay
        },
        /**
         * Stores the last date change which got triggered while a year transition was running
         * @member {Date|null} cachedUpdate=null
         * @protected
         */
        cachedUpdate: null,
        /**
         * Bound to the state provider.
         * @member {Neo.calendar.store.Calendars|null} calendarStore_=null
         * @reactive
         */
        calendarStore_: null,
        /**
         * Will get passed from the MainContainer
         * @member {Date|null} currentDate_=null
         * @protected
         * @reactive
         */
        currentDate_: null,
        /**
         * The format of the column headers.
         * Valid values are: narrow, short & long
         * @member {String} dayNameFormat_='narrow'
         * @reactive
         */
        dayNameFormat_: 'narrow',
        /**
         * @member {Number} eventIndicatorHigh_=3
         * @reactive
         */
        eventIndicatorHigh_: 3,
        /**
         * @member {Number} eventIndicatorLow_=1
         * @reactive
         */
        eventIndicatorLow_: 1,
        /**
         * @member {Number} eventIndicatorMedium_=2
         * @reactive
         */
        eventIndicatorMedium_: 2,
        /**
         * Bound to the state provider.
         * @member {Neo.calendar.store.Events|null} eventStore_=null
         * @reactive
         */
        eventStore_: null,
        /**
         * @member {Intl.DateTimeFormat|null} intlFormat_day=null
         * @protected
         */
        intlFormat_day: null,
        /**
         * @member {Intl.DateTimeFormat|null} intlFormat_month=null
         * @protected
         */
        intlFormat_month: null,
        /**
         * Internal flag to prevent changing the date while change animations are still running
         * @member {Boolean} isUpdating_=false
         * @protected
         * @reactive
         */
        isUpdating_: false,
        /**
         * The arrow keys move the focus between the days, and Enter or Space opens the focused one
         * @member {Object} keys
         * @reactive
         */
        keys: {
            Down : 'onKeyDownDown',
            Enter: 'onDayKeyDown',
            Left : 'onKeyDownLeft',
            Right: 'onKeyDownRight',
            Space: 'onDayKeyDown',
            Up   : 'onKeyDownUp'
        },
        /**
         * Bound to the state provider.
         * @member {String} locale_=Neo.config.locale
         * @reactive
         */
        locale_: Neo.config.locale,
        /**
         * The format of the month header names.
         * Valid values are: narrow, short & long
         * @member {String} monthNameFormat_='long'
         * @reactive
         */
        monthNameFormat_: 'long',
        /**
         * Internal flag to store if createMonths() got called while not being mounted
         * @member {Boolean} needsEventUpdate=false
         * @protected
         */
        needsEventUpdate: false,
        /**
         * @member {Neo.calendar.view.MainContainer|null} owner=null
         * @protected
         */
        owner: null,
        /**
         * True to scroll new years in from the top
         * @member {Boolean} scrollNewYearFromTop=false
         */
        scrollNewYearFromTop: false,
        /**
         * True to show borders for the calendar month cells
         * @member {Boolean} showCellBorders_=false
         * @reactive
         */
        showCellBorders_: false,
        /**
         * True to show the days of the previous or next month (not selectable)
         * @member {Boolean} showDisabledDays_=true
         * @reactive
         */
        showDisabledDays_: true,
        /**
         * Bound to the state provider.
         * @member {Boolean} showWeekends_=true
         * @reactive
         */
        showWeekends_: true,
        /**
         * True to show the week number as the first column of each month
         * @member {Boolean} showWeekNumbers_=true
         * @reactive
         */
        showWeekNumbers_: true,
        /**
         * True to show 6 weeks for each month, so that all months have the same height
         * @member {Boolean} sixWeeksPerMonth_=false
         * @reactive
         */
        sixWeeksPerMonth_: false,
        /**
         * True to use sliding animations
         * @member {Boolean} useAnimations=true
         */
        useAnimations: true,
        /**
         * @member {Object} vdom
         */
        vdom:
        {cn: [
            {cls: ['neo-content-wrapper'], cn: [
                {cls: ['neo-year-header'], cn: [
                    {},
                    {cls: ['neo-nav-button', 'neo-prev-button']},
                    {cls: ['neo-nav-button', 'neo-next-button']}
                ]},
                {cls: ['neo-months-container']}
            ]}
        ]},
        /**
         * 0-6 => Sun-Sat
         * Bound to the state provider.
         * @member {Number} weekStartDay_=0
         * @reactive
         */
        weekStartDay_: 0
    }

    /**
     * True once {@link #createMonths} has populated the 12 month subtrees on the main container node.
     * Provider bindings fire during `super.construct` before `mounted` and store-gated month creation.
     * @member {Boolean} #monthsRendered=false
     */
    #monthsRendered = false
    /**
     * The id of the day cell holding the grid's only tab stop, see {@link #setTabStop}
     * @member {String|null} tabStopId=null
     * @protected
     */
    tabStopId = null

    /**
     * @param config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([
            {click: me.onDayClick,       delegate: '.neo-cell',       scope: me},
            {click: me.onNavButtonClick, delegate: '.neo-nav-button', scope: me},
            {
                scope: me,
                wheel: {
                    bubble : false,
                    fn     : me.onWheel,
                    local  : true,
                    passive: false
                }
            }
        ]);

        // The months do not depend on the stores, only the marks on their days do
        me.createMonths(true); // silent update

        me.updateHeaderYear()
    }

    /**
     * Triggered after the calendarStore config got changed
     * @param {Neo.calendar.store.Calendars|null} value
     * @param {Neo.calendar.store.Calendars|null} oldValue
     * @protected
     */
    afterSetCalendarStore(value, oldValue) {
        let me = this,

        listeners = {
            load        : me.onCalendarStoreLoad,
            recordChange: me.onCalendarStoreRecordChange,
            scope       : me
        };

        oldValue?.un(listeners);
        value   ?.on(listeners)
    }

    /**
     * Triggered after the currentDate config got changed
     * @param {Date} value
     * @param {Date} oldValue
     * @protected
     */
    afterSetCurrentDate(value, oldValue) {
        let me = this;

        if (me.isConstructed) {
            let oldYear = oldValue.getFullYear(),
                year    = value   .getFullYear();

            if (year !== oldYear) {
                me.changeYear(year - oldYear)
            } else if (me.#monthsRendered) {
                let oldId = me.getCellId(oldYear, oldValue.getMonth() + 1, oldValue.getDate()),
                    id    = me.getCellId(year, value.getMonth() + 1, value.getDate()),
                    node;

                if (oldId !== id) {
                    node = me.getVdomChild(oldId);
                    node && NeoArray.toggle(node.cls, 'neo-selected', false);

                    node = me.getVdomChild(id);
                    node && NeoArray.toggle(node.cls, 'neo-selected', true)
                }

                // A click, Enter or another view moved the date: the tab stop follows it
                me.setTabStop(value)
            }
        }
    }

    /**
     * Triggered after the dayNameFormat config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetDayNameFormat(value, oldValue) {
        this.updateDayNamesRows(value, oldValue)
    }

    /**
     * Triggered after the eventIndicatorHigh config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetEventIndicatorHigh(value, oldValue) {
        oldValue !== undefined && this.createMonths()
    }

    /**
     * Triggered after the eventIndicatorLow config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetEventIndicatorLow(value, oldValue) {
        oldValue !== undefined && this.createMonths()
    }

    /**
     * Triggered after the eventIndicatorMedium config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetEventIndicatorMedium(value, oldValue) {
        oldValue !== undefined && this.createMonths()
    }

    /**
     * Triggered after the eventStore config got changed
     * @param {Neo.calendar.store.Events|null} value
     * @param {Neo.calendar.store.Events|null} oldValue
     * @protected
     */
    afterSetEventStore(value, oldValue) {
        let me = this,

        listeners = {
            load        : me.onEventStoreLoad,
            recordChange: me.onEventStoreRecordChange,
            scope       : me
        };

        oldValue?.un(listeners);
        value   ?.on(listeners)
    }

    /**
     * Triggered after the locale config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetLocale(value, oldValue) {
        if (oldValue !== undefined) {
            let me = this;

            me.updateDayNamesRows(me.dayNameFormat, '', true);
            me.updateMonthNameFormat(me.monthNameFormat, '')
        }
    }

    /**
     * Triggered after the monthNameFormat config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetMonthNameFormat(value, oldValue) {
        this.updateMonthNameFormat(value, oldValue)
    }

    /**
     * Triggered after the mounted config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        let me = this;

        if (value && me.needsEventUpdate) {
            me.createMonths();
            me.needsEventUpdate = false
        }
    }

    /**
     * Triggered after the showCellBorders config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowCellBorders(value, oldValue) {
        let cls = this.cls;

        NeoArray[value ? 'add' : 'remove'](cls, 'neo-show-cell-borders');
        this.cls = cls
    }

    /**
     * Triggered after the showDisabledDays config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowDisabledDays(value, oldValue) {
        // Provider bindings can fire before mounted/store-gated `createMonths` builds the 12 month subtrees
        if (oldValue !== undefined && this.#monthsRendered) {
            let me   = this,
                year = me.currentDate.getFullYear(),
                i    = 0,
                cell, date, itemCn, j, k, len;

            for (; i < 12; i++) { // months
                itemCn = me.vdom.cn[0].cn[1].cn[i].cn;
                len    = itemCn.length;
                // The date of the first day cell, the same way createMonthContent() starts the grid
                date   = new Date(year, i, 1 - DateUtil.getFirstDayOffset(new Date(year, i, 1), me.weekStartDay));

                for (j=2; j < len; j++) { // weeks, after the month name and the day names row
                    for (k=1; k < 8; k++) { // days
                        cell = itemCn[j].cn[k];

                        // Only the neighbouring months' days change: no day of the month and no tab stop is touched
                        if (cell.cls.includes('neo-disabled')) {
                            cell.cn[0].text = value ? date.getDate() : ''
                        }

                        date.setDate(date.getDate() + 1)
                    }
                }
            }

            me.update()
        }
    }

    /**
     * Triggered after the showWeekends config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowWeekends(value, oldValue) {
        // Provider bindings can fire before mounted/store-gated `createMonths` builds the 12 month subtrees
        if (oldValue !== undefined && this.#monthsRendered) {
            let me     = this,
                {vdom} = me,
                i      = 0,
                item, itemCn, j, k, len;

            for (; i < 12; i++) { // months
                itemCn = vdom.cn[0].cn[1].cn[i].cn;
                len    = itemCn.length;

                for (j=1; j < len; j++) { // weeks
                    for (k=1; k < 8; k++) { // days
                        item = itemCn[j].cn[k];

                        if (item.cls.includes('neo-weekend')) {
                            if (value) {
                                delete item.removeDom
                            } else {
                                item.removeDom = true
                            }
                        }
                    }
                }
            }

            // A weekend holding the tab stop leaves the grid
            me.setTabStop(me.getTabStopDate(), true);

            // triggers the vdom update
            me.updateDayNamesRows(me.dayNameFormat, '')
        }
    }

    /**
     * Triggered after the showWeekNumbers config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowWeekNumbers(value, oldValue) {
        if (oldValue !== undefined && this.#monthsRendered) {
            let me = this,
                i  = 0,
                itemCn, j, len;

            for (; i < 12; i++) {
                itemCn = me.vdom.cn[0].cn[1].cn[i].cn;
                len    = itemCn.length;

                for (j = 1; j < len; j++) {
                    itemCn[j].cn[0].removeDom = !value
                }
            }

            me.update()
        }
    }

    /**
     * Triggered after the sixWeeksPerMonth config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetSixWeeksPerMonth(value, oldValue) {
        if (oldValue !== undefined && this.#monthsRendered) {
            let me   = this,
                date = me.currentDate, // cloned
                i    = 0;

            date.setMonth(0);
            date.setDate(1);

            for (; i < 12; i++) {
                me.vdom.cn[0].cn[1].cn[i].cn[7].removeDom = DateUtil.getWeeksOfMonth(date, me.weekStartDay) === 5 && !value;
                date.setMonth(date.getMonth() + 1)
            }

            me.update()
        }
    }

    /**
     * Triggered after the weekStartDay config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetWeekStartDay(value, oldValue) {
        oldValue !== undefined && this.createMonths()
    }

    /**
     * Triggered after the windowId config got changed
     * @summary Moves the tab stop's key registration (see {@link #registerTabStopKeys}) into the window the
     * component moved to.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        let me          = this,
            {tabStopId} = me;

        if (tabStopId) {
            oldValue && me.registerTabStopKeys(tabStopId, oldValue, false);
            value    && me.registerTabStopKeys(tabStopId, value,    true)
        }
    }

    /**
     * Triggered before the dayNameFormat config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetDayNameFormat(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'dayNameFormat', DateUtil.prototype.dayNameFormats)
    }

    /**
     * Triggered before the monthNameFormat config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetMonthNameFormat(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'monthNameFormat', DateUtil.prototype.monthNameFormats)
    }

    /**
     * Stores the last date change which could not get applied while a transition was running
     * @param {Date} [date=this.currentDate]
     * @protected
     */
    cacheUpdate(date=this.currentDate) {
        this.cachedUpdate = date
    }

    /**
     * @summary Switches the displayed year, sliding to the new month grids or rebuilding them in place when
     * animations are off.
     * @param {Number} increment
     */
    changeYear(increment) {
        let me = this,
            scrollFromTop, vdom, y;

        if (!me.useAnimations) {
            me.updateHeaderYear();
            me.createMonths()
        } else {
            if (!me.isUpdating) {
                me.isUpdating = true;

                me.getDomRect().then(data => {
                    scrollFromTop = me.scrollNewYearFromTop && increment < 0 || !me.scrollNewYearFromTop && increment > 0;
                    vdom          = me.vdom;
                    y             = scrollFromTop ? 0 : -data.height;

                    vdom.cn.push(
                        {cls: ['neo-relative'], cn: [
                            {cls: ['neo-animation-wrapper'], cn: [
                                {cls: ['neo-content-wrapper'], cn: [
                                    {cls: ['neo-year-header'], cn: [
                                        {text: me.currentDate.getFullYear()},
                                        {cls: ['neo-nav-button', 'neo-prev-button']},
                                        {cls: ['neo-nav-button', 'neo-next-button']}
                                    ]},
                                    {cls: ['neo-months-container']}
                                ]}
                            ],
                            style: {
                                height   : `${2 * data.height}px`,
                                transform: `translateY(${y}px)`,
                                width    : `${data.width}px`
                            }}
                        ]}
                    );

                    me.createMonths(true, vdom.cn[1].cn[0].cn[0].cn[1]);
                    vdom.cn[1].cn[0].cn[scrollFromTop ? 'unshift' : 'push'](vdom.cn[0]);
                    vdom.cn.splice(0, 1);

                    me.promiseUpdate().then(() => {
                        y = scrollFromTop ? -data.height : 0;
                        vdom.cn[0].cn[0].style.transform = `translateY(${y}px)`;
                        me.update();

                        me.timeout(300).then(() => {
                            vdom.cn[0] = vdom.cn[0].cn[0].cn[scrollFromTop ? 1 : 0];
                            me.triggerVdomUpdate()
                        })
                    })
                })
            }
        }
    }

    /**
     *
     */
    createDayNamesRow() {
        let me   = this,
            date = me.currentDate, // cloned
            i    = 0,
            row  = {cls: ['neo-calendar-week'], cn: [{cls: ['neo-cell', 'neo-top-left-spacer']}]},
            day, node;

        date.setDate(me.currentDate.getDate() - me.currentDate.getDay() + me.weekStartDay);

        for (; i < 7; i++) {
            node = {
                cls : ['neo-cell', 'neo-weekday-cell'],
                text: me.intlFormat_day.format(date)
            };

            day = date.getDay();

            if (!me.showWeekends && (day === 0 || day === 6)) {
                node.removeDom = true
            }

            row.cn.push(node);

            date.setDate(date.getDate() + 1)
        }

        return row
    }

    /**
     * @summary Adds the day rows of one month to its vdom, marking the currentDate day as selected.
     * @param {Object} containerEl
     * @param {Date} currentDate
     * @returns {Object} vdom
     */
    createMonthContent(containerEl, currentDate) {
        let me                          = this,
            {calendarStore, eventStore} = me,
            currentMonth                = currentDate.getMonth(),
            currentYear                 = currentDate.getFullYear(),
            date                        = DateUtil.clone(currentDate),
            valueDate                   = me.currentDate, // cloned
            valueDay                    = valueDate.getDate(),
            valueMonth                  = valueDate.getMonth(),
            valueYear                   = valueDate.getFullYear(),
            daysInMonth                 = DateUtil.getDaysInMonth(currentDate),
            firstDayOffset              = DateUtil.getFirstDayOffset(currentDate, me.weekStartDay),
            columns                     = 7,
            i                           = 0,
            weekDate                    = DateUtil.clone(currentDate),
            cellId, config, configCls, dateDay, day, dayRecords, hasContent, j, row, rows;

        rows = (daysInMonth + firstDayOffset) / 7 > 5 ? 6 : 5;
        day  = 1 - firstDayOffset;

        date.setDate(day);
        // The fourth day of a row is in the ISO week that holds most of its days, whatever the weekStartDay
        weekDate.setDate(day + 3);

        for (; i < 6; i++) {
            row = {
                cls      : ['neo-calendar-week'],
                removeDom: i === rows && !me.sixWeeksPerMonth,

                cn: [{
                    cls      : ['neo-cell', 'neo-weeknumber-cell'],
                    removeDom: !me.showWeekNumbers,
                    text     : DateUtil.getWeekOfYear(weekDate)
                }]
            };

            weekDate.setDate(weekDate.getDate() + 7);

            for (j=0; j < columns; j++) {
                hasContent = day > 0 && day <= daysInMonth;
                cellId     = me.getCellId(currentYear, currentMonth + 1, day);
                dateDay    = date.getDay();

                config = {
                    id      : cellId,
                    cls     : hasContent ? ['neo-cell'] : ['neo-cell', 'neo-disabled'],
                    tabIndex: hasContent ? -1 : null,

                    cn: [{
                        cls : ['neo-cell-content'],
                        text: hasContent ? day : me.showDisabledDays ? date.getDate() : ''
                    }]
                };

                configCls = config.cls;

                if (dateDay === 0 || dateDay === 6) {
                    configCls.push('neo-weekend');

                    if (!me.showWeekends) {
                        config.removeDom = true
                    }
                }


                if (today.year === currentYear && today.month === currentMonth && today.day === day) {
                    config.cn[0].cls.push('neo-today')
                }

                if (valueYear === currentYear && valueMonth === currentMonth && day === valueDay) {
                    configCls.push('neo-selected')
                }

                if (!config.removeDom) {
                    // getDayRecords() holds the day's own events and those running over midnight, so the bars across the
                    // day join them: a vacation marks each of its days. A single-day all-day event counts once.
                    dayRecords = [...new Set([...eventStore.getDayRecords(date), ...eventStore.getAllDayRecords(date, date)])];
                    dayRecords = dayRecords.filter(record => calendarStore.get(record.calendarId)?.active);

                         if (dayRecords.length >= me.eventIndicatorHigh)   {configCls.push('neo-events-high');}
                    else if (dayRecords.length >= me.eventIndicatorMedium) {configCls.push('neo-events-medium');}
                    else if (dayRecords.length >= me.eventIndicatorLow)    {configCls.push('neo-events-low');}
                }

                row.cn.push(config);

                date.setDate(date.getDate() + 1);

                day++
            }

            containerEl.cn.push(row)
        }

        return containerEl
    }

    /**
     * @param {Boolean} [silent=false] true to update the vdom silently
     * @param {Object} [containerEl]
     */
    createMonths(silent=false, containerEl) {
        let me = this;

        if (!me.mounted) {
            me.needsEventUpdate = true
        } else {
            let currentDate = me.currentDate, // cloned
                {vdom}         = me,
                monthContainer = containerEl || vdom.cn[0].cn[1],
                i              = 0,
                monthVdom;

            monthContainer.cn = [];

            for (; i < 12; i++) {
                currentDate.setMonth(i);
                currentDate.setDate(1);

                monthVdom =
                {cls: ['neo-month'], cn: [
                    {cls: ['neo-month-name'], text: me.intlFormat_month.format(currentDate)},
                    me.createDayNamesRow()
                ]};

                monthVdom = me.createMonthContent(monthVdom, DateUtil.clone(currentDate));

                monthContainer.cn.push(monthVdom)
            }

            if (!containerEl) {
                me.#monthsRendered = true
            }

            me.setTabStop(me.getTabStopDate(), true);

            !silent && me.update()
        }
    }

    /**
     * @param {...*} args
     */
    destroy(...args) {
        let me                    = this,
            {tabStopId, windowId} = me;

        tabStopId && windowId && me.registerTabStopKeys(tabStopId, windowId, false);

        super.destroy(...args)
    }

    /**
     * @summary Returns the date a day cell's id ends in, the inverse of {@link #getCellId}.
     * @param {String} id
     * @returns {Date}
     * @protected
     */
    getCellDate(id) {
        let [year, month, day] = id.substring(this.id.length + 2).split('-').map(Number);

        return new Date(year, month - 1, day)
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
     * @summary Returns the day of a month an event path hits, or null. A week-number cell and the neighbouring
     * months' days a grid shows (`neo-disabled`) are no day.
     * @param {Object[]} path
     * @returns {Date|null}
     * @protected
     */
    getDayFromPath(path) {
        let me   = this,
            cell = path.find(node => node.cls?.includes('neo-cell'));

        return cell?.id?.startsWith(me.id + '__') && !cell.cls.includes('neo-disabled') ? me.getCellDate(cell.id) : null
    }

    /**
     * @summary Returns the day the tab stop rests on: the day the arrow keys last moved it to, or the calendar's date
     * once the displayed year no longer holds that day.
     * @returns {Date}
     * @protected
     */
    getTabStopDate() {
        let me          = this,
            currentDate = me.currentDate, // cloned
            date        = me.tabStopId && me.getCellDate(me.tabStopId);

        return date?.getFullYear() === currentDate.getFullYear() ? date : currentDate
    }

    /**
     * @summary Returns true for a day the grid does not render: a weekend while {@link #showWeekends} is false.
     * @param {Date} date
     * @returns {Boolean}
     * @protected
     */
    isHiddenDay(date) {
        let day = date.getDay();

        return !this.showWeekends && (day === 0 || day === 6)
    }

    /**
     * @param {Object[]} data
     */
    onCalendarStoreLoad(data) {
        this.eventStore.getCount() > 0 && this.createMonths()
    }

    /**
     * @param {Object} data
     */
    onCalendarStoreRecordChange(data) {
        this.createMonths()
    }

    /**
     * @summary Opens a clicked day: the calendar's date moves to it, and a calendar that offers a day view shows it.
     * Only a day of a month opens (see {@link #getDayFromPath}); the other cells stay inert.
     * @param {Object} data
     */
    onDayClick(data) {
        let me      = this,
            {owner} = me,
            date    = me.getDayFromPath(data.path);

        if (date) {
            me.getStateProvider().setData({currentDate: date});

            if (owner?.views.includes('day')) {
                owner.activeView = 'day'
            }
        }
    }

    /**
     * @summary Opens the focused day on Enter or Space, the way a click on it does.
     * @param {Object} data
     */
    onDayKeyDown(data) {
        if (this.getDayFromPath(data.path)) {
            data.cancelBubble = true;
            this.onDayClick(data)
        }
    }

    /**
     * @param {Object[]} data
     */
    onEventStoreLoad(data) {
        this.calendarStore.getCount() > 0 && this.createMonths()
    }

    /**
     * @param {Object[]} data
     */
    onEventStoreRecordChange(data) {
        this.createMonths()
    }

    /**
     * @param {Object} data
     */
    onKeyDownDown(data) {
        this.onNavKey(data, 7)
    }

    /**
     * @param {Object} data
     */
    onKeyDownLeft(data) {
        this.onNavKey(data, -1)
    }

    /**
     * @param {Object} data
     */
    onKeyDownRight(data) {
        this.onNavKey(data, 1)
    }

    /**
     * @param {Object} data
     */
    onKeyDownUp(data) {
        this.onNavKey(data, -7)
    }

    /**
     * @param {Object} data
     */
    onNavButtonClick(data) {
        let me   = this,
            step = data.path[0].cls.includes('neo-next-button') ? 12 : -12;

        me.getStateProvider().setData({currentDate: DateUtil.shiftMonth({date: me.currentDate, step})})
    }

    /**
     * @summary Moves the focus and the tab stop `step` days from the focused day: ±1 is the next day, ±7 the same
     * weekday a row away, across the month boundaries. Hidden weekends are skipped inside the displayed year only: a
     * week step from a hidden weekend whose cell still has the focus finds no day and stays put. A move out of the
     * displayed year stays put too: the calendar's header turns the year.
     * @param {Object} data
     * @param {Number} step
     * @protected
     */
    onNavKey(data, step) {
        let me   = this,
            date = me.getDayFromPath(data.path),
            year = me.currentDate.getFullYear();

        if (date?.getFullYear() === year) {
            data.cancelBubble = true;

            do {
                date.setDate(date.getDate() + step)
            } while (date.getFullYear() === year && me.isHiddenDay(date));

            date.getFullYear() === year && me.focus(me.setTabStop(date))
        }
    }

    /**
     * @param {Object} data
     */
    onWheel(data) {
        if (Math.abs(data.deltaY) > Math.abs(data.deltaX)) {
            let me   = this,
                step = data.deltaY > 0 ? 12 : -12;

            me.getStateProvider().setData({currentDate: DateUtil.shiftMonth({date: me.currentDate, step})})
        }
    }

    /**
     * @summary Cancels the browser's default for {@link #preventDefaultKeys} on the cell `id` in the window `windowId`,
     * or restores it when `register` is false.
     * @param {String}  id
     * @param {Number}  windowId
     * @param {Boolean} register
     * @protected
     */
    registerTabStopKeys(id, windowId, register) {
        Neo.main.DomEvents[register ? 'registerPreventDefaultKeys' : 'unregisterPreventDefaultKeys']({
            id,
            keys: this.constructor.preventDefaultKeys,
            windowId
        })
    }

    /**
     * @summary Makes `date`'s cell the grid's only tab stop. With the weekends hidden, a weekend hands it to the
     * following weekday, or to the weekday before it at the end of the year. The cell holding the stop also cancels
     * the browser's default for {@link #preventDefaultKeys} (see {@link #registerTabStopKeys}).
     * @param {Date}    date
     * @param {Boolean} [silent=false] true to skip the vdom update
     * @returns {String} the id of the cell holding the tab stop
     * @protected
     */
    setTabStop(date, silent=false) {
        let me                    = this,
            {tabStopId, windowId} = me,
            year                  = date.getFullYear(),
            id, node;

        date = DateUtil.clone(date);

        if (me.isHiddenDay(date)) {
            date.setDate(date.getDate() + (date.getDay() === 6 ? 2 : 1)); // the next Monday

            if (date.getFullYear() !== year) {
                date.setDate(date.getDate() - 3) // the Friday before
            }
        }

        id = me.getCellId(date.getFullYear(), date.getMonth() + 1, date.getDate());

        if (tabStopId && tabStopId !== id) {
            node = me.getVdomChild(tabStopId);

            if (node) {
                node.tabIndex = -1
            }
        }

        node = me.getVdomChild(id);

        if (node) {
            node.tabIndex = 0
        }

        if (tabStopId !== id) {
            me.tabStopId = id;

            if (windowId) {
                tabStopId && me.registerTabStopKeys(tabStopId, windowId, false);
                me.registerTabStopKeys(id, windowId, true)
            }
        }

        !silent && me.update();

        return id
    }

    /**
     * Triggers a vdom update & sets isUpdating
     * @param {Boolean} [silent=false]
     * @protected
     */
    triggerVdomUpdate(silent=false) {
        if (!silent) {
            let me = this;

            me.isUpdating = true;

            me.promiseUpdate().then(() => {
                me.isUpdating = false
            })
        }
    }

    /**
     * Dynamically update the weekday rows inside each month
     * @param {String} value
     * @param {String} oldValue
     * @param {Boolean} [silent=false]
     */
    updateDayNamesRows(value, oldValue, silent=false) {
        let me = this;

        me.intlFormat_day = new Intl.DateTimeFormat(me.locale, {weekday: value});

        if (oldValue !== undefined && this.#monthsRendered) {
            let date = me.currentDate, // cloned
                {vdom} = me,
                i      = 1,
                day, j, node;

            date.setDate(me.currentDate.getDate() - me.currentDate.getDay() + me.weekStartDay);

            for (; i < 8; i++) {
                for (j=0; j < 12; j++) {
                    day  = date.getDay();
                    node = vdom.cn[0].cn[1].cn[j].cn[1].cn[i];

                    node.text = me.intlFormat_day.format(date);

                    if (!me.showWeekends && (day === 0 || day === 6)) {
                        node.removeDom = true
                    } else {
                        delete node.removeDom
                    }
                }

                date.setDate(date.getDate() + 1)
            }

            !silent && me.update()
        }
    }

    /**
     *
     */
    updateHeaderYear() {
        this.vdom.cn[0].cn[0].cn[0].text = this.currentDate.getFullYear()
    }

    /**
     * Dynamically update the monthNameFormat
     * @param {String} value
     * @param {String} oldValue
     * @param {Boolean} [silent=false]
     * @protected
     */
    updateMonthNameFormat(value, oldValue, silent=false) {
        let me = this;

        me.intlFormat_month = new Intl.DateTimeFormat(me.locale, {month: value});

        if (oldValue !== undefined && this.#monthsRendered) {
            let {currentDate, vdom} = me,
                i                   = 0;

            for (; i < 12; i++) {
                currentDate.setMonth(i);
                currentDate.setDate(1);

                vdom.cn[0].cn[1].cn[i].cn[0].text = me.intlFormat_month.format(currentDate)
            }

            !silent && me.update()
        }
    }
}

export default Neo.setupClass(YearComponent);
