import BaseComponent from '../../../component/Base.mjs';
import DateUtil      from '../../../util/Date.mjs';
import NeoArray      from '../../../util/Array.mjs';
import VDomUtil      from '../../../util/VDom.mjs';

/**
 * @class Neo.calendar.view.month.Component
 * @extends Neo.component.Base
 */
class Component extends BaseComponent {
    static config = {
        /**
         * @member {String} className='Neo.calendar.view.month.Component'
         * @protected
         */
        className: 'Neo.calendar.view.month.Component',
        /**
         * @member {String[]} baseCls=['neo-calendar-monthcomponent']
         */
        baseCls: ['neo-calendar-monthcomponent'],
        /**
         * @member {Object} bind
         */
        bind: {
            calendarStore: 'stores.calendars',
            currentDate  : data => data.currentDate,
            enableDrag   : data => data.events.enableDrag,
            eventBorder  : data => data.events.border,
            eventStore   : 'stores.events',
            locale       : data => data.locale,
            showWeekends : data => data.showWeekends,
            weekStartDay : data => data.weekStartDay
        },
        /**
         * Bound to the state provider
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
         * @member {String} dayNameFormat_='short'
         * @reactive
         */
        dayNameFormat_: 'short',
        /**
         * Bound to the state provider.
         * @member {Boolean} enableDrag_=true
         * @protected
         * @reactive
         */
        enableDrag_: true,
        /**
         * Bound to the state provider
         * @member {String|null} eventBorder_=null
         * @reactive
         */
        eventBorder_: null,
        /**
         * @member {Neo.calendar.view.month.EventDragZone|null} eventDragZone=null
         */
        eventDragZone: null,
        /**
         * Bound to the state provider.
         * @member {Neo.calendar.store.Events|null} eventStore_=null
         * @reactive
         */
        eventStore_: null,
        /**
         * Internal flag to store the header height in px after getting mounted.
         * Needed for the infinite scrolling
         * @member {Number|null} headerHeight=null
         * @protected
         */
        headerHeight: null,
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
         * @member {Intl.DateTimeFormat|null} intlFormat_time=null
         * @protected
         */
        intlFormat_time: null,
        /**
         * @member {Boolean} isScrolling=false
         * @protected
         */
        isScrolling: false,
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
        monthNameFormat_: 'short',
        /**
         * Internal flag to store if createContent() got called while not being mounted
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
         * Config values for Neo.calendar.view.month.plugin.DragDrop
         * @member {Object|null} pluginDragDropConfig=null
         */
        pluginDragDropConfig: null,
        /**
         * @member {String|null} scrollTask=null
         * @protected
         */
        scrollTaskId: null,
        /**
         * Bound to the state provider.
         * @member {Boolean} showWeekends_=true
         * @reactive
         */
        showWeekends_: true,
        /**
         * @member {Object} timeFormat_={hour:'2-digit',minute:'2-digit'}
         * @reactive
         */
        timeFormat_: {hour: '2-digit', minute: '2-digit'},
        /**
         * True to use box shadows for the months while scrolling
         * @member {Boolean} useScrollBoxShadows_=true
         * @reactive
         */
        useScrollBoxShadows_: true,
        /**
         * @member {Object} vdom
         */
        vdom:
        {cn: [
            {cls: ['neo-days-header'], cn: [
                {cls: ['neo-static-header'], style: {}, cn: [
                    {tag: 'span', cls: ['neo-month-name'], flag: 'month-name'},
                    {vtype: 'text'}
                ]}
            ]},
            {cls: ['neo-c-m-scrollcontainer'], flag: 'neo-c-m-scrollcontainer'}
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
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([
            {dblclick: me.onEventDoubleClick, delegate: 'neo-event', scope: me},
            {wheel   : me.onWheel, scope: me}
        ]);

        // The days are the grid's frame, so they do not wait on data: a month with no calendars and
        // no events still renders its weeks. Events are read per day cell inside `createWeek`, which
        // skips a record whose calendar is missing.
        me.createContent(true);

        me.updateHeader(true)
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
            me.createContent(true);
            me.updateHeader();
            me.updateHeaderHeight(true)
        }
    }

    /**
     * Triggered after the dayNameFormat config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetDayNameFormat(value, oldValue) {
        let me = this;

        me.intlFormat_day = new Intl.DateTimeFormat(me.locale, {weekday: value});

        if (oldValue !== undefined) {
            me.updateHeader()
        }
    }

    /**
     * @summary Lazily imports and registers the month DragDrop plugin when `enableDrag` is enabled.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetEnableDrag(value, oldValue) {
        if (value && !this.getPlugin('calendar-month-dragdrop')) {
            import('./plugin/DragDrop.mjs').then(module => {
                let me = this;

                if (!me.isDestroyed && !me.getPlugin('calendar-month-dragdrop')) {
                    let {appName} = me,
                        plugins   = me.plugins || [];

                    plugins.push({
                        module: module.default,
                        appName,
                        ...me.pluginDragDropConfig
                    });

                    me.plugins = plugins
                }
            })
        }
    }

    /**
     * Triggered after the eventBorder config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetEventBorder(value, oldValue) {
        let me  = this,
            cls = me.cls;

        oldValue && NeoArray.remove(cls, `neo-event-border-${oldValue}`);
        value    && NeoArray.add(   cls, `neo-event-border-${value}`);

        me.cls = cls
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
        if (oldValue) {
            let me = this;

            Object.assign(me, {
                intlFormat_day  : new Intl.DateTimeFormat(value, {weekday: me.dayNameFormat}),
                intlFormat_month: new Intl.DateTimeFormat(value, {month  : me.monthNameFormat}),
                intlFormat_time : new Intl.DateTimeFormat(value, me.timeFormat)
            });

            me.updateMonthNames(true);
            me.updateHeader()
        }
    }

    /**
     * Triggered after the monthNameFormat config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetMonthNameFormat(value, oldValue) {
        let me = this;

        me.intlFormat_month = new Intl.DateTimeFormat(me.locale, {month: value});

        if (oldValue !== undefined) {
            me.updateMonthNames()
        }
    }

    /**
     * Triggered after the mounted config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        let me = this;

        if (value) {
            if (me.needsEventUpdate) {
                me.createContent();
                me.needsEventUpdate = false
            }

            me.updateHeaderHeight(true)
        }
    }

    /**
     * Triggered after the showWeekends config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowWeekends(value, oldValue) {
        // Provider bindings run during `super.construct` before `createContent` populates the week rows
        if (oldValue !== undefined && this.isConstructed) {
            let me     = this,
                {vdom} = me,
                i, item;

            vdom.cn[1].cn.forEach(row => {
                if (row.flag) {
                    for (i=0; i < 7; i++) {
                        item = row.cn[i];

                        if (item.cls.includes('neo-weekend')) {
                            if (value) {
                                delete item.removeDom
                            } else {
                                item.removeDom = true
                            }
                        }
                    }
                }
            });

            // triggers the vdom update
            me.updateHeader()
        }
    }

    /**
     * Triggered after the timeFormat config got changed
     * @param {Object} value
     * @param {Object} oldValue
     * @protected
     */
    afterSetTimeFormat(value, oldValue) {
        this.intlFormat_time = new Intl.DateTimeFormat(this.locale, value)
    }

    /**
     * Triggered after the useScrollBoxShadows config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetUseScrollBoxShadows(value, oldValue) {
        NeoArray[value ? 'add' : 'remove'](this.vdom.cn[1].cls, 'neo-scroll-shadows');
        this.update()
    }

    /**
     * Triggered after the weekStartDay config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetWeekStartDay(value, oldValue) {
        if (oldValue !== undefined) {
            this.createContent(true);
            this.updateHeader()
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
     * @param {Boolean} [silent=false]
     */
    createContent(silent=false) {
        let me = this;

        if (!me.mounted) {
            me.needsEventUpdate = true;
        } else {
            let date   = me.currentDate, // cloned
                {vdom} = me,
                i      = 0,
                firstDayOffset, row;

            vdom.cn[1].cn = [];

            firstDayOffset = DateUtil.getFirstDayOffset(date, me.weekStartDay);

            date.setDate(1 - firstDayOffset);

            date.setDate(date.getDate() - 6 * 7);

            for (; i < 18; i++) {
                row = me.createWeek(DateUtil.clone(date));

                if (row.header) {
                    vdom.cn[1].cn.push(row.header)
                }

                vdom.cn[1].cn.push(row.row);

                date.setDate(date.getDate() + 7)
            }

            me.update()
        }
    }

    /**
     * @param {Date} date
     * @returns {Object}
     */
    createWeek(date) {
        let me                          = this,
            i                           = 0,
            {calendarStore, eventStore} = me,
            header                      = null,
            today                       = DateUtil.convertToyyyymmdd(new Date()),
            ymdDate                     = DateUtil.convertToyyyymmdd(date),
            calendarRecord, day, dayConfig, dayRecords, recordKey, row, weekDay;

        row = {
            flag: ymdDate,
            cls : ['neo-week'],
            cn  : [],
            id  : `${me.id}__week__${ymdDate}`
        };

        for (; i < 7; i++) {
            day     = date.getDate();
            ymdDate = DateUtil.convertToyyyymmdd(date);

            if (day === 1) {
                row.flag = ymdDate; // the first day of a month wins

                header = {
                    cls: ['neo-month-header'],
                    cn : [{
                        cls: ['neo-month-header-content'],
                        cn : [{
                            tag : 'span',
                            cls : ['neo-month-name'],
                            flag: 'month-name',
                            text: me.intlFormat_month.format(date)
                        }, {
                            vtype: 'text',
                            text : ` ${date.getFullYear()}`
                        }]
                    }]
                };
            }

            dayConfig = {
                cls : ['neo-day'],
                flag: ymdDate,
                id  : `${me.id}__day__${ymdDate}`,
                cn  : [{
                    cls : ['neo-day-number'],
                    id  : `${me.id}__day_number__${ymdDate}`,
                    text: day
                }]
            };

            weekDay = date.getDay();

            if (ymdDate === today) {
                dayConfig.cn[0]['aria-current'] = 'date'
            }

            if (weekDay === 0 || weekDay === 6) {
                dayConfig.cls.push('neo-weekend');

                if (!me.showWeekends) {
                    dayConfig.removeDom = true;
                }
            }

            if (!dayConfig.removeDom) {
                dayRecords = eventStore.getDayRecords(date);

                dayRecords.forEach(record => {
                    recordKey      = record[eventStore.keyProperty];
                    calendarRecord = calendarStore.get(record.calendarId);

                    // An event whose calendar is not in the store has nothing to give it a color, and
                    // `get()` answers `null` for it. The day is still drawn; the event is not.
                    if (calendarRecord?.active) {
                        dayConfig.cn.push({
                            cls     : ['neo-event', 'neo-draggable', `neo-${calendarRecord.color}`],
                            flag    : recordKey,
                            id      : me.id + '__' + recordKey,
                            tabIndex: -1,

                            cn: [{
                                cls : ['neo-event-title'],
                                id  : me.id + '__title__' + recordKey,
                                text: record.title
                            }, {
                                cls : ['neo-event-time'],
                                id  : me.id + '__time__' + recordKey,
                                text: me.intlFormat_time.format(record.startDate)
                            }]
                        });
                    }
                })
            }

            row.cn.push(dayConfig);

            date.setDate(date.getDate() + 1)
        }

        return {header, row}
    }

    /**
     * @summary Returns the VDOM node for `.neo-c-m-scrollcontainer`.
     * @returns {Object}
     */
    getScrollContainer() {
        return VDomUtil.getByFlag(this.vdom, 'neo-c-m-scrollcontainer')
    }

    /**
     * @param {Object[]} data
     */
    onCalendarStoreLoad(data) {
        this.eventStore.getCount() > 0 && this.createContent()
    }

    /**
     * @param {Object} data
     */
    onCalendarStoreRecordChange(data) {
        this.createContent()
    }

    /**
     * @param {Object} data
     */
    onEventDoubleClick(data) {
        if (this.data.events.enableEdit) {
            let me                   = this,
                {editEventContainer} = me.owner,
                {path}               = data,
                eventNode           = path[0],
                weekNode            = path[2],
                scrollContainerNode = path[3],
                eventVdom           = VDomUtil.find(me.vdom, eventNode.id).vdom,
                record              = me.eventStore.get(eventVdom.flag),
                style               = editEventContainer.style;

            Object.assign(style, {
                left: `${eventNode.rect.right - weekNode.rect.left + 15}px`,
                top : `${eventNode.rect.top - scrollContainerNode.rect.top + scrollContainerNode.scrollTop - 12}px`,
            });

            editEventContainer.setSilent({
                parentId: path[1].id,
                record,
                style
            });

            editEventContainer.initVnode(true)
        }
    }

    /**
     * @param {Object[]} data
     */
    onEventStoreLoad(data) {
        this.calendarStore.getCount() > 0 && this.createContent()
    }

    /**
     * @param {Object[]} data
     */
    onEventStoreRecordChange(data) {
        this.createContent()
    }

    /**
     * @param {Object} data
     * @param {Object[]} data.oldPath
     * @param {Object[]} data.path
     */
    onFocusChange(data) {
        let {windowId}      = this,
            {oldPath, path} = data;

        if (oldPath?.[0]?.cls.includes('neo-event')) {
            Neo.applyDeltas(windowId, {id: oldPath[0].id, cls: {remove: ['neo-focus']}})
        }

        if (path?.[0]?.cls.includes('neo-event')) {
            Neo.applyDeltas(windowId, {id: path[0].id, cls: {add: ['neo-focus']}})
        }
    }

    /**
     * @summary Shifts the 18-week window by 6 weeks on boundary wheel scroll and compensates scrollTop.
     * @param {Object} data
     */
    onWheel(data) {
        if (Math.abs(data.deltaY) > Math.abs(data.deltaX)) {
            let me        = this,
                container = me.vdom.cn[1],
                wheelData = {clientHeight: data.clientHeight, scrollTop: data.scrollTop},
                i         = 0,
                date, len, week;

            // console.log(data.scrollTop, Math.round(data.scrollTop / (data.clientHeight - me.headerHeight) * 6));

            if (data.deltaY > 0 && Math.round(data.scrollTop / (data.clientHeight - me.headerHeight) * 6) > 11) {
                let weeks       = container.cn.filter(item => item.cls.includes('neo-week')),
                    rectPromise = Neo.main.DomAccess.getBoundingClientRect?.({
                        id      : [weeks[0].id, weeks[6].id],
                        windowId: me.windowId
                    });

                date = DateUtil.convertFromyyyymmdd(container.cn[container.cn.length - 1].flag);

                // back to the start of the flag's week: a row flag can be the first of a month on any weekday
                date.setDate(date.getDate() - (date.getDay() - me.weekStartDay + 7) % 7);

                for (; i < 6; i++) {
                    if (container.cn[1].cls.includes('neo-month-header')) {
                        container.cn.splice(1, 1)
                    }

                    container.cn.shift();

                    date.setDate(date.getDate() + 7);

                    week = me.createWeek(DateUtil.clone(date));

                    week.header && container.cn.push(week.header);

                    container.cn.push(week.row)
                }

                Promise.all([me.promiseUpdate(), rectPromise]).then(([, rects]) => {
                    let removedHeight = rects?.[1]?.top > rects?.[0]?.top
                        ? rects[1].top - rects[0].top
                        : data.clientHeight - me.headerHeight;

                    wheelData.scrollTop = data.scrollTop - removedHeight;

                    Neo.main.DomAccess.scrollTo({
                        direction: 'top',
                        id       : me.vdom.cn[1].id,
                        value    : wheelData.scrollTop,
                        windowId : me.windowId
                    })
                })
            }

            else if (data.deltaY < 0 && Math.round(data.scrollTop / (data.clientHeight - me.headerHeight) * 6) < 1) {
                if (container.cn[0].flag) {
                    date = DateUtil.convertFromyyyymmdd(container.cn[0].flag)
                } else {
                    date = DateUtil.convertFromyyyymmdd(container.cn[1].flag)
                }

                date.setDate(date.getDate() - (date.getDay() - me.weekStartDay + 7) % 7);

                for (; i < 6; i++) {
                    len = container.cn.length;

                    if (container.cn[len - 2].cls.includes('neo-month-header')) {
                        container.cn.splice(len - 2, 1)
                    }

                    container.cn.pop();

                    date.setDate(date.getDate() - 7);

                    week = me.createWeek(DateUtil.clone(date));

                    container.cn.unshift(week.row);

                    week.header && container.cn.unshift(week.header)
                }

                me.promiseUpdate().then(() => {
                    wheelData.scrollTop = data.clientHeight - me.headerHeight;

                    Neo.main.DomAccess.scrollTo({
                        direction: 'top',
                        id       : me.vdom.cn[1].id,
                        value    : wheelData.scrollTop,
                        windowId : me.windowId
                    })
                })
            }

            if (!me.isScrolling) {
                me.isScrolling = true;
                NeoArray.add(me.vdom.cn[1].cls, 'neo-is-scrolling');
                me.vdom.cn[0].cn[0].style.opacity = 0;
                me.update()
            }

            me.scrollTaskId && clearTimeout(me.scrollTaskId);

            me.scrollTaskId = setTimeout(me.onWheelEnd.bind(me, wheelData), 300)
        }
    }

    /**
     * @summary Updates the static month header from the top visible week and smoothly snaps scroll to that row.
     * @param {Object} [data]
     * @param {Number} [data.clientHeight]
     * @param {Number} [data.scrollTop]
     * @returns {Promise<void>}
     */
    async onWheelEnd(data) {
        let me           = this,
            {vdom}       = me,
            container    = vdom.cn[1],
            header       = vdom.cn[0].cn[0],
            weeks        = container.cn.filter(item => item.cls.includes('neo-week')),
            maxRowIndex  = Math.max(0, weeks.length - 6),
            closestIndex = Math.min(6, maxRowIndex),
            date, distance, flag, i, minDistance, rects, rowHeight, targetScrollTop, visibleTop;

        if (me.scrollTaskId) {
            clearTimeout(me.scrollTaskId);
            me.scrollTaskId = null
        }

        rects = await Neo.main.DomAccess.getBoundingClientRect({
            id      : [container.id, ...weeks.map(week => week.id)],
            windowId: me.windowId
        });

        if (me.scrollTaskId || me.isDestroyed) {
            return
        }

        if (rects?.[2]?.top > rects?.[1]?.top) {
            visibleTop  = (rects[0].top ?? rects[0].y ?? 0) + (me.headerHeight || 0);
            minDistance = Infinity;

            for (i = 0; i <= maxRowIndex; i++) {
                distance = Math.abs(rects[i + 1].top - visibleTop);

                if (distance < minDistance) {
                    minDistance  = distance;
                    closestIndex = i
                }
            }

            targetScrollTop = Math.round(rects[closestIndex + 1].top - rects[1].top)
        } else if (data?.clientHeight > (me.headerHeight || 0)) {
            rowHeight       = (data.clientHeight - (me.headerHeight || 0)) / 6;
            closestIndex    = Math.min(maxRowIndex, Math.max(0, Math.round(data.scrollTop / rowHeight)));
            targetScrollTop = Math.round(closestIndex * rowHeight)
        }

        flag = weeks[closestIndex]?.flag;

        if (flag) {
            date              = new Date(`${flag}T12:00:00`);
            header.cn[0].text = me.intlFormat_month.format(date);
            header.cn[1].text = ` ${date.getFullYear()}`
        }

        me.isScrolling = false;
        NeoArray.remove(container.cls, 'neo-is-scrolling');
        header.style.opacity = 1;
        me.update();

        if (Neo.isNumber(targetScrollTop)) {
            Neo.main.DomAccess.scrollTo({
                behavior : 'smooth',
                direction: 'top',
                id       : container.id,
                value    : targetScrollTop,
                windowId : me.windowId
            })
        }
    }

    /**
     * @param {Boolean} [create=false]
     */
    updateHeader(create=false) {
        let me = this;

        // Provider bindings run during `super.construct` before `construct` invokes `updateHeader(true)`
        if (!create && !me.isConstructed) {
            return
        }

        let date = me.currentDate, // cloned
            {vdom} = me,
            header = vdom.cn[0].cn[0],
            i      = 1,
            day, node;

        header.cn[0].text = me.intlFormat_month.format(date);
        header.cn[1].text = ` ${date.getFullYear()}`;

        date.setDate(me.currentDate.getDate() - me.currentDate.getDay() + me.weekStartDay);

        for (; i < 8; i++) {
            day = date.getDay();

            if (create) {
                node = {
                    cls : ['neo-day-name'],
                    text: me.intlFormat_day.format(date)
                };

                if (!me.showWeekends && (day === 0 || day === 6)) {
                    node.removeDom = true;
                }

                vdom.cn[0].cn.push(node)
            } else {
                node = vdom.cn[0].cn[i];

                // the method could be called before the header content got created
                if (node) {
                    node.text = me.intlFormat_day.format(date);

                    if (!me.showWeekends && (day === 0 || day === 6)) {
                        node.removeDom = true
                    } else {
                        delete node.removeDom
                    }
                }
            }

            date.setDate(date.getDate() + 1)
        }

        me.update();
    }

    /**
     * @summary Re-measures the rendered days-header height in pixels and optionally centers the scroll container.
     *
     * Because `.neo-days-header` is sized in `em` (`3.75em`), its pixel height changes whenever
     * `MainContainer#baseFontSize` updates. `onWheel` uses `headerHeight` in pixels to compute the
     * visible month viewport height, so both mount/date changes (`scrollTo=true`) and font-size
     * updates (`scrollTo=false`) funnel through this measurement helper.
     * @param {Boolean} [scrollTo=false] True scrolls the month container to the active month offset
     * @returns {Promise<void>|undefined}
     */
    updateHeaderHeight(scrollTo=false) {
        let me = this;

        if (me.mounted) {
            return me.timeout(100).then(() => {
                if (me.mounted) {
                    return me.getDomRect([me.vdom.cn[1].id, me.vdom.cn[0].id]).then(data => {
                        me.headerHeight = data[1].height;

                        if (scrollTo) {
                            Neo.main.DomAccess.scrollTo({
                                direction: 'top',
                                id       : me.vdom.cn[1].id,
                                value    : data[0].height - data[1].height,
                                windowId : me.windowId
                            })
                        }
                    })
                }
            })
        }
    }

    /**
     * @param {Boolean} [silent=false]
     */
    updateMonthNames(silent=false) {
        let me     = this,
            date   = me.currentDate, // cloned
            months = VDomUtil.getFlags(me.vdom, 'month-name');

        months.forEach(month => {
            month.text = me.intlFormat_month.format(date);
            date.setMonth(date.getMonth() + 1);
        });

        me.update()
    }
}

export default Neo.setupClass(Component);
