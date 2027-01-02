import DateUtil          from '../../../util/Date.mjs';
import EventView         from '../EventView.mjs';
import IntervalPacker    from '../../../timeline/util/IntervalPacker.mjs';
import NeoArray          from '../../../util/Array.mjs';
import TimeAxisComponent from './TimeAxisComponent.mjs';
import VDomUtil          from '../../../util/VDom.mjs';

const dayInMs            = 86400000,
      eventHeadingHeight = 34,
      minuteInMs         = 60000,
      todayDate          = new Date();

const today = {
    day  : todayDate.getDate(),
    month: todayDate.getMonth(),
    year : todayDate.getFullYear()
};

/**
 * @summary Multi-day scroll container for calendar week and day views, rendering both timed events and an all-day lane row.
 * @class Neo.calendar.view.week.Component
 * @extends Neo.calendar.view.EventView
 */
class Component extends EventView {
    /**
     * Valid values for timeAxisPosition
     * @member {String[]} timeAxisPositions=['end','start']
     * @protected
     * @static
     */
    static timeAxisPositions = ['end', 'start']

    static config = {
        /**
         * @member {String} className='Neo.calendar.view.week.Component'
         * @protected
         */
        className: 'Neo.calendar.view.week.Component',
        /**
         * @member {String[]} baseCls=['neo-calendar-weekcomponent']
         */
        baseCls: ['neo-calendar-weekcomponent'],
        /**
         * @member {Object} bind
         */
        bind: {
            calendarStore       : 'stores.calendars',
            currentDate         : data => data.currentDate,
            enableDrag          : data => data.events.enableDrag,
            endTime             : data => data.endTime,
            eventBorder         : data => data.events.border,
            eventStore          : 'stores.events',
            intlFormat_time     : data => data.timeFormatter,
            locale              : data => data.locale,
            minimumEventDuration: data => data.minimumEventDuration,
            showWeekends        : data => data.showWeekends,
            startTime           : data => data.startTime,
            weekStartDay        : data => data.weekStartDay
        },
        /**
         * Bound to the state provider
         * @member {Neo.calendar.store.Calendars|null} calendarStore_=null
         * @reactive
         */
        calendarStore_: null,
        /**
         * Amount of hidden columns on both sides each inside this view.
         * @member {Number} columnsBuffer_=7
         * @reactive
         */
        columnsBuffer_: 7,
        /**
         * Amount of visible columns inside this view.
         * @member {Number} columnsVisible_=7
         * @reactive
         */
        columnsVisible_: 7,
        /**
         * Bound to the state provider.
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
         * @member {Neo.calendar.view.week.EventDragZone|null} eventDragZone=null
         */
        eventDragZone: null,
        /**
         * Bound to the state provider
         * @member {Neo.calendar.store.Events|null} eventStore_=null
         * @reactive
         */
        eventStore_: null,
        /**
         * Will get passed from updateHeader()
         * @member {Date|null} firstColumnDate=null
         * @protected
         */
        firstColumnDate: null,
        /**
         * Internal flag to check if updateHeader() has already created the columns
         * @member {Boolean} headerCreated=false
         * @protected
         */
        headerCreated: false,
        /**
         * @member {Intl.DateTimeFormat|null} intlFormat_day=null
         * @protected
         */
        intlFormat_day: null,
        /**
         * Bound to the state provider.
         * @member {Intl.DateTimeFormat|null} intlFormat_time_=null
         * @protected
         * @reactive
         */
        intlFormat_time_: null,
        /**
         * @member {Boolean} isUpdating=false
         * @protected
         */
        isUpdating: false,
        /**
         * Bound to the state provider.
         * @member {String} locale_=Neo.config.locale
         * @reactive
         */
        locale_: Neo.config.locale,
        /**
         * Time in minutes. Bound to the state provider.
         * @member {Number} minimumEventDuration=30
         * @protected
         */
        minimumEventDuration: 30,
        /**
         * Internal flag to store if updateEvents() got called while not being mounted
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
         * config values for Neo.calendar.view.week.plugin.DragDrop
         * @member {Object} pluginDragDropConfig=null
         */
        pluginDragDropConfig: null,
        /**
         * config values for Neo.calendar.view.week.plugin.EventResizable
         * @member {Object} pluginResizableConfig=null
         */
        pluginEventResizableConfig: null,
        /**
         * @member {Boolean} showEventEndTime_=false
         * @reactive
         */
        showEventEndTime_: false,
        /**
         * Bound to the state provider.
         * @member {Boolean} showWeekends_=true
         * @reactive
         */
        showWeekends_: true,
        /**
         * @member {Object} timeAxis=null
         */
        timeAxis: null,
        /**
         * @member {Object} timeAxisConfig=null
         */
        timeAxisConfig: null,
        /**
         * Position the timeAxis at the left or right side.
         * Valid values are start & end.
         * start => left, end => right in LTR mode.
         * @member {String} timeAxisPosition_='start'
         * @reactive
         */
        timeAxisPosition_: 'start',
        /**
         * Internal flag to store the total amount of rendered columns.
         * Changing columnsBuffer or columnsVisible will update this value.
         * @member {Number|null} totalColumns=null
         * @protected
         */
        totalColumns: null,
        updateDepth : -1,
        /**
         * @member {Object} vdom
         */
        vdom:
        {cn: [
            {cls: ['neo-scroll-overlay']},
            {cls: ['neo-c-w-scrollcontainer'], flag: 'neo-c-w-scrollcontainer', cn: [
                {cls: ['neo-header-row'], flag: 'neo-header-row', cn: []},
                {cls: ['neo-allday-row'], flag: 'neo-allday-row', removeDom: true, cn: [
                    {cls: ['neo-allday-spacer']},
                    {cls: ['neo-allday-lanes'], flag: 'neo-allday-lanes', style: {}, cn: []}
                ]},
                {cls: ['neo-c-w-column-timeaxis-container'], flag: 'neo-c-w-column-timeaxis-container', cn: [
                    {cls: ['neo-c-w-column-container'], flag: 'neo-c-w-column-container', style: {}, cn: []}
                ]}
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
     * Last-seen horizontal scroll offset of `.neo-c-w-scrollcontainer`, used by `onScroll`
     * to ignore vertical-only scroll events (`deltaX === 0`). A programmatic scroll sets it to its target first, so
     * `onScroll` sees no delta and pages nothing.
     * @member {Number} lastScrollLeft=0
     * @protected
     */
    lastScrollLeft = 0

    /**
     * Last-seen width of this view, used by `onDomResize` to re-center only when the width changes.
     * `null` until the resize listener reports the first width.
     * @member {Number|null} lastWidth=null
     * @protected
     */
    lastWidth = null

    /**
     * True once the first mount added the resize listener, which a card layout's remounts must not add again.
     * @member {Boolean} listensToResize=false
     * @protected
     */
    listensToResize = false

    /**
     * The latest `centerColumns()` request. Each one measures the columns asynchronously, so only the latest scrolls:
     * an older one measured a width the view may no longer have.
     * @member {Number} #centerRequest=0
     */
    #centerRequest = 0

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([
            {dblclick: me.onEventDoubleClick, scope: me, delegate: '.neo-event'},
            {dblclick: me.onEventDoubleClick, scope: me, delegate: '.neo-allday-event'},
            {scroll  : me.onScroll,           scope: me},
            {wheel   : me.onWheel,            scope: me}
        ]);

        me.timeAxis = Neo.create({
            module   : TimeAxisComponent,
            appName  : me.appName,
            parentId : me.id,
            listeners: {change: me.onTimeAxisChange, scope : me},
            windowId : me.windowId,
            ...me.timeAxisConfig
        });

        me.getColumnTimeAxisContainer().cn[me.timeAxisPosition === 'start' ? 'unshift' : 'push'](me.timeAxis.createVdomReference());

        if (me.calendarStore.getCount() > 0 && me.eventStore.getCount() > 0) {
            me.needsEventUpdate = true
        }

        me.updateHeader(me.needsEventUpdate);

        me.needsEventUpdate && me.updateEvents(false)
    }

    /**
     * @param {Object} data
     * @param {Neo.component.Base} data.component
     * @param {Number} data.rowHeight
     * @param {Number} data.rowsPerItem
     * @param {Number} data.totalHeight
     * @param {Boolean} [silent=false]
     */
    adjustTotalHeight(data, silent=false) {
        let me                       = this,
            {rowHeight, rowsPerItem} = data,
            height                   = data.totalHeight - rowHeight,
            i                        = 0,
            gradient                 = [];

        for (; i < rowsPerItem; i++) {
            gradient.push(
                `var(--neo-calendar-week-background-color) ${i * rowHeight + i}px`,
                `var(--neo-calendar-week-background-color) ${(i + 1) * rowHeight + i}px`,
                'var(--neo-calendar-week-border-color) 0'
            )
        }

        Object.assign(me.getColumnContainer().style, {
            backgroundImage: `linear-gradient(${gradient.join(',')})`,
            backgroundSize : `1px ${rowsPerItem * rowHeight + rowsPerItem}px`,
            height         : `${height}px`,
            maxHeight      : `${height}px`
        });

        !silent && me.update()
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
     * Triggered after the columnsBuffer config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetColumnsBuffer(value, oldValue) {
        this.totalColumns = this.columnsVisible + 2 * value;
        oldValue !== undefined && this.rebuildColumns()
    }

    /**
     * Triggered after the columnsVisible config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetColumnsVisible(value, oldValue) {
        this.totalColumns = 2 * this.columnsBuffer + value;
        oldValue !== undefined && this.rebuildColumns()
    }

    /**
     * Triggered after the currentDate config got changed
     * @param {Date} value
     * @param {Date} oldValue
     * @protected
     */
    afterSetCurrentDate(value, oldValue) {
        let me = this;

        if (value && me.isConstructed) {
            me.updateHeader(true);
            me.updateEvents()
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
        oldValue && me.updateHeader()
    }

    /**
     * Triggered after the enableDrag config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetEnableDrag(value, oldValue) {
        let me = this;

        if (value && !me.getPlugin('calendar-week-dragdrop')) {
            Promise.all([
                import('./plugin/DragDrop.mjs'),
                import('./plugin/EventResizable.mjs')
            ]).then(modules => {
                let me        = this,
                    {appName} = me,
                    plugins   = me.plugins || [];

                plugins.push({
                    module : modules[0].default,
                    appName,
                    ...me.pluginDragDropConfig
                }, {
                    module       : modules[1].default,
                    appName,
                    delegationCls: 'neo-event',
                    directions   : ['b', 't'],
                    ...me.pluginEventResizableConfig
                });

                me.plugins = plugins
            })
        }

        oldValue !== undefined && me.updateEvents()
    }

    /**
     * Triggered after the eventBorder config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetEventBorder(value, oldValue) {
        let me    = this,
            {cls} = me;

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
     * @summary Re-renders week events when the bound timeFormatter changes.
     * @param {Intl.DateTimeFormat|null} value
     * @param {Intl.DateTimeFormat|null} oldValue
     * @protected
     */
    afterSetIntlFormat_time(value, oldValue) {
        if (oldValue && this.isConstructed) {
            this.updateEvents()
        }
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

            me.intlFormat_day  = new Intl.DateTimeFormat(value, {weekday: me.dayNameFormat});
            me.updateHeader();
            me.updateNames()
        }
    }

    /**
     * @summary Runs mount setup for the active week view and cancels a pending edit-form mount when the view unmounts.
     * Triggered after the mounted config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    async afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        let me = this;

        if (value) {
            if (me.needsEventUpdate) {
                me.updateEvents();
                me.needsEventUpdate = false
            }

            if (!me.listensToResize) {
                me.listensToResize = true;
                me.addDomListeners([{resize: me.onDomResize, scope: me}])
            }

            let request = me.#centerRequest;

            await me.timeout(100);
            me.mounted && request === me.#centerRequest && await me.centerColumns()
        } else {
            // Cancel a pending edit-form mount when this view is no longer the active card.
            // Read the stored instance to avoid creating the container via the getter.
            me.owner?._editEventContainer?.cancelInitVnode()
        }
    }

    /**
     * @summary Scrolls the middle third of the buffered columns into view: the active week, or the active day in the
     * day view. Only the latest request scrolls, and its scroll never pages the buffered columns.
     * @returns {Promise<void>}
     */
    async centerColumns() {
        let me                = this,
            request           = ++me.#centerRequest,
            rect              = await me.getDomRect(me.getColumnContainer().id),
            scrollContainerId = me.getScrollContainer().id,
            value;

        if (request === me.#centerRequest && scrollContainerId) {
            value             = Math.round(rect.width * me.columnsBuffer / me.columnsVisible / 3);
            me.lastScrollLeft = value;

            await Neo.main.DomAccess.scrollTo({
                appName  : me.appName,
                direction: 'left',
                id       : scrollContainerId,
                value,
                windowId : me.windowId
            });

            me.measureSlots()
        }
    }

    /**
     * Triggered after the showEventEndTime config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowEventEndTime(value, oldValue) {
        oldValue !== undefined && this.updateEvents()
    }

    /**
     * Triggered after the showWeekends config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowWeekends(value, oldValue) {
        let me    = this,
            {cls} = me;

        NeoArray[value ? 'add' : 'remove'](cls, 'neo-show-weekends');

        me.setSilent({cls});

        if (oldValue !== undefined) {
            me.updateHeader(true);
            me.updateEvents()
        }
    }

    /**
     * Triggered after the timeAxisPosition config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetTimeAxisPosition(value, oldValue) {
        let me                = this,
            {cls}             = me,
            timeAxisContainer = me.getColumnTimeAxisContainer();

        NeoArray[value === 'end' ? 'add' : 'remove'](cls, 'neo-timeaxis-end');

        if (oldValue !== undefined) {
            timeAxisContainer.cn.unshift(timeAxisContainer.cn.pop()) // switch the order of the 2 items
        }

        me.cls = cls; // silent update
        me.update()
    }

    /**
     * Triggered after the weekStartDay config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetWeekStartDay(value, oldValue) {
        if (oldValue !== undefined) {
            this.updateHeader(true);
            this.updateEvents()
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
     * Triggered before the timeAxisPosition config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetTimeAxisPosition(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'timeAxisPosition')
    }

    /**
     * Triggered before the weekStartDay config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetWeekStartDay(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'weekStartDay', DateUtil.prototype.weekStartDays)
    }

    /**
     * @summary Builds column and header VDOM descriptors with deterministic date-scoped IDs so `EventDragZone#dragMove` resolves the right drop day from `targetPath` after mid-drag column paging.
     * @param {Date} date
     * @returns {Object}
     */
    createColumnAndHeader(date) {
        let me          = this,
            columnCls   = ['neo-c-w-column', 'neo-draggable'],
            currentDate = date.getDate(),
            currentDay  = date.getDay(),
            dateCls     = ['neo-date'],
            headerId    = me.getColumnHeaderId(date),
            removeDom   = false,
            column, header;

        if (currentDay === 0 || currentDay === 6) {
            columnCls.push('neo-weekend');
            !me.showWeekends && (removeDom = true)
        }

        if (currentDate === today.day && date.getMonth() === today.month && date.getFullYear() === today.year) {
            dateCls.push('neo-today')
        }

        column = {cls: columnCls, flag: DateUtil.convertToyyyymmdd(date), id: me.getColumnId(date), removeDom};

        header =
        {cls: ['neo-header-row-item'], id: headerId, removeDom: removeDom, cn: [
            {cls: ['neo-day'], id: `${headerId}_day`,  text: me.intlFormat_day.format(date)},
            {cls: dateCls,     id: `${headerId}_date`, text: currentDate}
        ]};

        return {column, header}
    }

    /**
     * @summary Releases the eagerly created timeAxis component before clearing its reference.
     * @param {Array} args
     */
    destroy(...args) {
        let {timeAxis} = this;

        if (timeAxis && !timeAxis.isDestroyed) {
            timeAxis.destroy()
        }

        this.timeAxis = null;

        super.destroy(...args)
    }

    /**
     * @summary Returns the sticky all-day row container VDOM node.
     * @returns {Object}
     */
    getAllDayContainer() {
        return VDomUtil.getByFlag(this.vdom, 'neo-allday-row')
    }

    /**
     * @summary Returns the deterministic DOM id for an all-day event bar.
     * @param {Number|String} recordId
     * @returns {String}
     */
    getAllDayEventId(recordId) {
        return `${this.id}__allday__${recordId}`
    }

    /**
     * @summary Returns the lanes track VDOM node holding positioned all-day bars.
     * @returns {Object}
     */
    getAllDayLanesContainer() {
        return VDomUtil.getByFlag(this.vdom, 'neo-allday-lanes')
    }

    /**
     * @param {Object[]} slots The columns to read
     * @returns {Object[]} the vdom nodes of their timed events, and of the all-day bars which cross them
     * @protected
     */
    getAppointments(slots) {
        let me           = this,
            {eventStore} = me,
            days         = slots.map(slot => slot.flag);

        return [
            ...slots.flatMap(slot => slot.cn || []).filter(node => me.isAppointment(node)),
            ...me.getAllDayLanesContainer().cn.filter(({flag}) => DateUtil.clipDaySpan(days, eventStore.getBarSpan(eventStore.get(flag))))
        ]
    }

    /**
     *
     */
    getColumnContainer() {
        return VDomUtil.getByFlag(this.vdom, 'neo-c-w-column-container')
    }

    /**
     * @param {Date} date
     * @returns {String}
     */
    getColumnId(date) {
        return `${this.id}_col_${DateUtil.convertToyyyymmdd(date)}`
    }

    /**
     * @param {Date} date
     * @returns {String}
     */
    getColumnHeaderId(date) {
        return `${this.id}_ch_${DateUtil.convertToyyyymmdd(date)}`
    }

    /**
     *
     */
    getColumnTimeAxisContainer() {
        return VDomUtil.getByFlag(this.vdom, 'neo-c-w-column-timeaxis-container')
    }

    /**
     * @param {Number|String} recordId
     * @returns {String}
     */
    getEventId(recordId) {
        return `${this.id}__${recordId}`
    }

    /**
     *
     */
    getHeaderContainer() {
        return VDomUtil.getByFlag(this.vdom, 'neo-header-row')
    }

    /**
     * Used inside createId() as the default value passed to the IdGenerator.
     * @returns {String}
     */
    getIdKey() {
        return 'c-w'
    }

    /**
     *
     */
    getScrollContainer() {
        return VDomUtil.getByFlag(this.vdom, 'neo-c-w-scrollcontainer')
    }

    /**
     * @returns {Object[]} the vdom nodes of the rendered columns, without hidden weekends
     * @protected
     */
    getSlots() {
        return this.getColumnContainer().cn.filter(column => !column.removeDom)
    }

    /**
     * @summary The scroll container without the time axis, which stays at its edge.
     * @param {Object} rect The rect of the scroll container
     * @returns {Object} `{bottom, left, right, top}`
     * @protected
     */
    getVisibleArea(rect) {
        let area = super.getVisibleArea(rect);

        if (this.timeAxisPosition === 'start') {
            area.left += 50
        } else {
            area.right -= 50
        }

        return area
    }

    /**
     * @summary Packs connected timed overlaps and allows an isolated pair with vertically separated headings to use wide cards.
     * @param {Object[]} events Intervals on the displayed time axis with their event VDOM nodes
     * @returns {Object[]} Event VDOM nodes in paint order
     * @protected
     */
    layoutTimedEvents(events) {
        let {interval, rowHeight} = this.timeAxis;

        events.sort((a, b) => (a.start - b.start) || (b.end - a.end) ||
            String(a.node.flag).localeCompare(String(b.node.flag)));

        for (let first = 0; first < events.length;) {
            let end  = events[first].end,
                next = first + 1;

            while (next < events.length && events[next].start < end) {
                end = Math.max(end, events[next].end);
                next++
            }

            if (next - first > 1) {
                let cluster   = events.slice(first, next),
                    startGap  = (cluster[1].start - cluster[0].start) / minuteInMs,
                    staggered = cluster.length === 2 && startGap / interval * (rowHeight + 1) >= eventHeadingHeight;

                for (let {item, lane, laneCount} of IntervalPacker.pack(cluster, {endField: 'end', startField: 'start'})) {
                    let width = 100 / laneCount,
                        left  = `${lane * width}%`;

                    item.node.style.left  = staggered && lane ? `var(--neo-calendar-staggered-inset, ${left})` : left;
                    item.node.style.width = staggered ?
                        `var(--neo-calendar-staggered-width, calc(${width}% - 1px))` : `calc(${width}% - 1px)`
                }
            }

            first = next
        }

        return events.map(({node}) => node)
    }

    /**
     * @param {Object[]} data
     */
    onCalendarStoreLoad(data) {
        this.eventStore.getCount() > 0 && this.updateEvents()
    }

    /**
     * @param {Object} data
     */
    onCalendarStoreRecordChange(data) {
        this.updateEvents()
    }

    /**
     * @param {Object[]} data
     */
    onEventStoreLoad(data) {
        this.calendarStore.getCount() > 0 && this.updateEvents()
    }

    /**
     * @param {Object[]} data
     */
    onEventStoreRecordChange(data) {
        this.updateEvents()
    }

    /**
     * @summary The columns follow this view's width, its scroll position does not: a folded side panel or a rotated phone
     * would leave the view between two weeks or days. Every width report of a mounted view re-centers the middle third.
     * @param {Object} data The resize event of this view's root
     */
    onDomResize(data) {
        let me    = this,
            width = Math.round(data.borderBoxSize.inlineSize);

        if (data.id === me.id && width !== me.lastWidth) {
            me.mounted && me.centerColumns();
            me.lastWidth = width
        }
    }

    /**
     * @summary Forwards horizontal scroll events on the week scroll container into the infinite-scroll column paging handler while ignoring vertical-only scroll events.
     * @param {Object} data
     */
    onScroll(data) {
        let me = this;

        if (!data.target || data.target.cls?.includes('neo-c-w-scrollcontainer') || data.target.id === me.getScrollContainer().id) {
            let deltaX = data.scrollLeft - me.lastScrollLeft;

            me.lastScrollLeft = data.scrollLeft;

            if (deltaX !== 0) {
                me.measureSlots();

                me.onWheel({
                    ...data,
                    deltaX,
                    deltaY: 0
                })
            }
        }
    }

    /**
     * @param {Object} data
     * @param {Neo.component.Base} data.component
     * @param {Number} data.rowHeight
     * @param {Number} data.rowsPerItem
     * @param {Number} data.totalHeight
     */
    onTimeAxisChange(data) {
        let me = this;

        me.adjustTotalHeight(data, me.headerCreated);
        me.headerCreated && me.updateEvents()
    }

    /**
     * @summary Pages buffered day columns in and out at the horizontal scroll edges and compensates scrollLeft.
     * @param {Object} data
     */
    onWheel(data) {
        if (!this.isUpdating && Math.abs(data.deltaX) > Math.abs(data.deltaY)) {
            let me                                               = this,
                columns                                          = me.getColumnContainer(),
                {columnsBuffer, columnsVisible, firstColumnDate} = me,
                header                                           = me.getHeaderContainer(),
                i                                                = 0,
                timeAxisWidth                                    = 50,
                width                                            = data.clientWidth - timeAxisWidth,
                config, date, scrollValue;

            // console.log(data.scrollLeft, Math.round(data.scrollLeft / (data.clientWidth - timeAxisWidth) * 7));

            if (data.deltaX > 0 && Math.round(data.scrollLeft / width * columnsBuffer) > columnsBuffer + columnsVisible - 1) {
                date = DateUtil.convertFromyyyymmdd(columns.cn[columns.cn.length - 1].flag);

                columns.cn.splice(0, columnsBuffer);
                header .cn.splice(0, columnsBuffer);

                for (; i < columnsBuffer; i++) {
                    date.setDate(date.getDate() + 1);

                    config = me.createColumnAndHeader(date);

                    columns.cn.push(config.column);
                    header .cn.push(config.header)
                }

                firstColumnDate.setDate(firstColumnDate.getDate() + columnsBuffer);

                // we need a short delay to move the event rendering into the next animation frame.
                // Details: https://github.com/neomjs/neo/issues/2216
                me.timeout(50).then(() => {me.updateEvents(false, columnsBuffer + columnsVisible, me.totalColumns)});

                scrollValue = -width
            }

            else if (data.deltaX < 0 && Math.round(data.scrollLeft / width * columnsBuffer) < 1) {
                date = DateUtil.convertFromyyyymmdd(columns.cn[0].flag);

                columns.cn.length = columnsBuffer + columnsVisible;
                header .cn.length = columnsBuffer + columnsVisible;

                for (; i < columnsBuffer; i++) {
                    date.setDate(date.getDate() - 1);

                    config = me.createColumnAndHeader(date);

                    columns.cn.unshift(config.column);
                    header .cn.unshift(config.header)
                }

                firstColumnDate.setDate(firstColumnDate.getDate() - columnsBuffer);

                // we need a short delay to move the event rendering into the next animation frame.
                // Details: https://github.com/neomjs/neo/issues/2216
                me.timeout(50).then(() => {me.updateEvents(false, 0, columnsBuffer)});

                scrollValue = width
            }

            if (scrollValue) {
                me.isUpdating     = true;
                me.lastScrollLeft = data.scrollLeft + scrollValue;

                me.updateAllDayEvents();

                me.promiseUpdate().then(() => {
                    Neo.main.DomAccess.scrollBy({
                        direction: 'left',
                        id       : me.getScrollContainer().id,
                        value    : scrollValue,
                        windowId : me.windowId
                    }).then(() => {
                        me.isUpdating = false;
                        me.measureSlots()
                    })
                })
            }
        }
    }

    /**
     * @summary Opens the editor beside a timed event, or below an all-day bar.
     * @param {Object}        data
     * @param {Number|String} data.eventKey The key of the record
     * @param {Object[]}      data.path     The DOM path of the input event, starting at the appointment as the anchor
     */
    openEvent({eventKey, path}) {
        let me                          = this,
            [eventNode, {id: parentId}] = path,
            {style}                     = me.getVdomChild(eventNode.id),
            {editEventContainer}        = me.owner,
            position;

        if (eventNode.cls.includes('neo-allday-event')) {
            position = {left: style.left, top: `${(parseFloat(style.top) || 0) + 26}px`}
        } else {
            position = {left: `${eventNode.offsetLeft + eventNode.rect.width + 15}px`, top: style.top}
        }

        editEventContainer.mounted && editEventContainer.unmount();

        me.showEditor({parentId, record: me.eventStore.get(eventKey), style: {...editEventContainer.style, ...position}})
    }

    /**
     * @summary Re-creates all columns, headers and events after totalColumns changed.
     * updateHeader() only creates columns once and afterwards updates them in place,
     * so a different column count requires empty containers.
     * @protected
     */
    rebuildColumns() {
        let me = this;

        me.getColumnContainer().cn = [];
        me.getHeaderContainer().cn = [];
        me.headerCreated           = false;

        me.updateHeader(true);
        me.updateEvents()
    }

    /**
     * @summary Anchors the date to the first column of its week. The week-start offset is wrapped into 0..6, so a day before weekStartDay (e.g. Sunday with weekStartDay 1) anchors to the previous week instead of jumping 7 days ahead.
     * @param {Date} date
     */
    setFirstColumnDate(date) {
        date.setDate(date.getDate() - ((date.getDay() - this.weekStartDay + 7) % 7) - this.columnsBuffer)
    }

    /**
     * @summary Packs and positions the active bar records into the sticky all-day row across rendered columns.
     * @protected
     */
    updateAllDayEvents() {
        let me                          = this,
            allDayRow                   = me.getAllDayContainer(),
            lanesContainer              = me.getAllDayLanesContainer(),
            {calendarStore, eventStore} = me,
            columns                     = me.getColumnContainer()?.cn.filter(col => !col.removeDom) || [],
            colCount                    = columns.length;

        if (!colCount || !calendarStore || !eventStore) {
            allDayRow.removeDom = true;
            lanesContainer.cn   = [];
            delete lanesContainer.style.height;
            return
        }

        let [startY, startM, startD] = columns[0].flag.split('-').map(Number),
            [endY,   endM,   endD]   = columns[colCount - 1].flag.split('-').map(Number),
            records                  = eventStore.getAllDayRecords(new Date(startY, startM - 1, startD), new Date(endY, endM - 1, endD)),
            days                     = columns.map(column => column.flag),
            spans                    = [];

        records.forEach(record => {
            let calendarRecord = calendarStore.get(record.calendarId),
                span           = calendarRecord?.active && DateUtil.clipDaySpan(days, eventStore.getBarSpan(record));

            span && spans.push({
                ...span,
                calendarRecord,
                end  : new Date((span.endIndex + 1) * dayInMs),
                record,
                start: new Date(span.startIndex * dayInMs)
            })
        });

        if (!spans.length) {
            allDayRow.removeDom = true;
            lanesContainer.cn   = [];
            delete lanesContainer.style.height;
            return
        }

        let packed   = IntervalPacker.pack(spans, {endField: 'end', startField: 'start'}),
            maxLanes = 1;

        lanesContainer.cn = packed.map(({item, lane}) => {
            maxLanes = Math.max(maxLanes, lane + 1);

            let {calendarRecord, endIndex, record, startIndex} = item,
                recordKey                                      = record[eventStore.keyProperty],
                barId                                          = me.getAllDayEventId(recordKey),
                leftPct                                        = (startIndex / colCount * 100).toFixed(4),
                widthPct                                       = ((endIndex - startIndex + 1) / colCount * 100).toFixed(4);

            return {
                cls     : ['neo-allday-event', ...(me.enableDrag ? ['neo-draggable'] : []), `neo-${calendarRecord.color}`],
                flag    : recordKey,
                id      : barId,
                ...me.getAppointmentAttributes(record, barId),
                style   : {
                    height: '22px',
                    left  : `calc(${leftPct}% + 1px)`,
                    top   : `${lane * 26 + 2}px`,
                    width : `calc(${widthPct}% - 3px)`
                },
                cn: [{
                    cls : ['neo-event-title'],
                    id  : `${barId}__title`,
                    text: record.title
                }]
            }
        });

        allDayRow.removeDom         = false;
        lanesContainer.style.height = `${maxLanes * 26 + 4}px`;

        // Focus scrolls a timed event to below the row, see its scroll-margin
        me.getColumnContainer().style['--neo-calendar-week-allday-row-height'] = lanesContainer.style.height
    }

    /**
     * @summary Projects visible timed events into each day column, one clipped part per day for an event over midnight,
     * and refreshes the all-day row.
     * @param {Boolean} [silent=false]
     * @param {Number} [startIndex=0]
     * @param {Number} [endIndex=this.totalColumns]
     */
    updateEvents(silent=false, startIndex=0, endIndex=this.totalColumns) {
        let me = this;

        if (!me.currentDate) return;

        if (!me.mounted) {
            me.needsEventUpdate = true
        } else {
            let {calendarStore, eventStore, showEventEndTime, timeAxis, vdom} = me,
                endTime                                                       = timeAxis.getTime(me.endTime),
                startTime                                                     = timeAxis.getTime(me.startTime),
                totalTime                                                     = endTime - startTime,
                date                                                          = DateUtil.clone(me.firstColumnDate),
                content                                                       = me.getColumnContainer(),
                j                                                             = startIndex,
                calendarRecord, column, continuesAfter, continuesBefore, dayRecords, duration, endDate, eventCls,
                eventIntervals, hasOverflow, height, i, idSuffix, len, record, recordKey, showEndTime, startDate,
                startMinutes, top;

            date.setDate(date.getDate() + startIndex);

            for (; j < endIndex; j++) {
                let events       = [],
                    dayStart     = DateUtil.clone(date),
                    dayEnd       = DateUtil.clone(date),
                    visibleStart = DateUtil.clone(date),
                    visibleEnd   = DateUtil.clone(date);

                dayStart.setHours(0, 0, 0, 0);
                dayEnd.setHours(24, 0, 0, 0);
                visibleStart.setHours(startTime, 0, 0, 0);
                visibleEnd.setHours(endTime, 0, 0, 0);

                column     = content.cn[j];
                dayRecords = eventStore.getDayRecords(date);
                len        = dayRecords.length;

                for (i = 0; i < len; i++) {
                    record         = dayRecords[i];
                    calendarRecord = calendarStore.get(record.calendarId);

                    if (calendarRecord?.active && !eventStore.isBarRecord(record)) {
                        if (record.startDate >= visibleEnd || record.endDate <= visibleStart) {
                            continue
                        }

                        endDate   = record.endDate > visibleEnd ? visibleEnd : record.endDate;
                        startDate = record.startDate < visibleStart ? visibleStart : record.startDate;

                        continuesAfter  = record.endDate > dayEnd;
                        continuesBefore = record.startDate < dayStart;
                        // The part on the start day keeps the event's ids
                        idSuffix        = continuesBefore ? `__${column.flag}` : '';

                        duration       = (endDate - startDate) / minuteInMs / 60; // duration in hours
                        eventCls       = ['neo-event', 'neo-draggable', `neo-${calendarRecord.color}`];
                        eventIntervals = duration * 60 / timeAxis.interval;
                        hasOverflow    = false;
                        height         = Math.round(duration / totalTime * 100 * 1000) / 1000;
                        recordKey      = record[eventStore.keyProperty];
                        startMinutes   = startDate.getHours() * 60 + startDate.getMinutes();
                        top            = Math.round((startMinutes / 60 - startTime) / totalTime * 100 * 1000) / 1000;

                        if (continuesAfter || continuesBefore) {
                            // A drag or a resize keeps an event inside one day, so a part of a split one takes neither
                            NeoArray.remove(eventCls, 'neo-draggable');

                            continuesAfter  && eventCls.push('neo-continues-after');
                            continuesBefore && eventCls.push('neo-continues-before')
                        }

                        if (eventIntervals <= 2) {
                            hasOverflow = timeAxis.rowHeight * eventIntervals < (showEventEndTime ? 50 : eventHeadingHeight);

                            if (hasOverflow && !(showEventEndTime && (timeAxis.rowHeight / eventIntervals >= eventHeadingHeight))) {
                                eventCls.push('neo-overflow')
                            }
                        }

                        showEndTime = showEventEndTime && !(hasOverflow && eventIntervals === 1);

                        showEndTime && eventCls.push('neo-show-end-time');

                        let node = {
                            cls     : eventCls,
                            flag    : recordKey,
                            id      : me.getEventId(recordKey) + idSuffix,
                            ...me.getAppointmentAttributes(record, me.getEventId(recordKey) + idSuffix),

                            cn: [{
                                cls : ['neo-event-time'],
                                id  : `${me.id}__time__${recordKey}${idSuffix}`,
                                text: me.intlFormat_time.format(record.startDate)
                            }, {
                                cls : ['neo-event-title'],
                                id  : `${me.id}__title__${recordKey}${idSuffix}`,
                                text: record.title
                            }, {
                                cls      : ['neo-event-time', 'neo-event-end-time'],
                                id       : `${me.id}__enddate__${recordKey}${idSuffix}`,
                                removeDom: !showEndTime,
                                text     : me.intlFormat_time.format(record.endDate)
                            }],

                            style: {
                                height: `calc(${height}% - 2px)`,
                                top   : `calc(${top}% + 1px)`,
                                width : 'calc(100% - 1px)'
                            }
                        };

                        // Repeated local times share a slot on the displayed axis, even when their timestamps differ.
                        let start = startMinutes * minuteInMs;
                        events.push({end: start + (endDate - startDate), node, start})
                    }
                }

                column.cn = me.layoutTimedEvents(events);
                date.setDate(date.getDate() + 1)
            }

            me.updateAllDayEvents();
            me.refreshTabStop(true);

            !silent && me.update()
        }
    }

    /**
     * @summary Creates the header and the columns once there is a currentDate, and updates them from then on.
     * @param {Boolean} [silent=false]
     */
    updateHeader(silent=false) {
        let me             = this,
            {showWeekends} = me,
            date           = me.currentDate, // cloned
            content        = me.getColumnContainer(),
            header         = me.getHeaderContainer(),
            i              = 0,
            firstDay       = content.cn[0]?.flag,
            columnCls, currentDate, currentDay, dateCls, headerId, removeDom;

        if (!date) return;

        me.setFirstColumnDate(date);

        me.firstColumnDate = DateUtil.clone(date);

        for (; i < me.totalColumns; i++) {
            columnCls   = ['neo-c-w-column', 'neo-draggable'];
            currentDate = date.getDate();
            currentDay  = date.getDay();
            dateCls     = ['neo-date'];
            removeDom   = false;

            if (currentDay === 0 || currentDay === 6) {
                columnCls.push('neo-weekend');
                !showWeekends && (removeDom = true)
            }

            if (currentDate === today.day && date.getMonth() === today.month && date.getFullYear() === today.year) {
                dateCls.push('neo-today')
            }

            headerId = me.getColumnHeaderId(date);

            if (!me.headerCreated) {
                content.cn.push({cls: columnCls, flag: DateUtil.convertToyyyymmdd(date), id: me.getColumnId(date), removeDom});

                header.cn.push(
                {cls: ['neo-header-row-item'], id: headerId, removeDom, cn: [
                    {cls: ['neo-day'], id: `${headerId}_day`,  text: me.intlFormat_day.format(date)},
                    {cls : dateCls,    id: `${headerId}_date`, text: currentDate}
                ]})
            } else {
                Object.assign(content.cn[i], {
                    cls : columnCls,
                    flag: DateUtil.convertToyyyymmdd(date),
                    id  : me.getColumnId(date),
                    removeDom
                });

                Object.assign(header.cn[i],       {id: headerId, removeDom});
                Object.assign(header.cn[i].cn[0], {id: `${headerId}_day`, text: me.intlFormat_day.format(date)});
                Object.assign(header.cn[i].cn[1], {cls: dateCls, id: `${headerId}_date`, text: currentDate})
            }

            date.setDate(date.getDate() + 1)
        }

        me.headerCreated = true;

        if (firstDay !== content.cn[0].flag) {
            me.onSlotsReplaced()
        } else {
            me.measureSlots()
        }

        !silent && me.update()
    }
}

export default Neo.setupClass(Component);
