import Button        from '../../button/Base.mjs';
import CalendarStore from '../store/Calendars.mjs';
import CheckBox      from '../../form/field/CheckBox.mjs';
import ColorField    from '../../form/field/Color.mjs';
import DateUtil      from '../../util/Date.mjs';
import FormContainer from '../../form/Container.mjs';
import TextField     from '../../form/field/Text.mjs';
import TimeField     from '../../form/field/Time.mjs';

/**
 * @summary Inline floating editor form for calendar event title, calendar, all-day flag, and start/end times.
 * @class Neo.calendar.view.EditEventContainer
 * @extends Neo.form.Container
 */
class EditEventContainer extends FormContainer {
    static config = {
        /**
         * @member {String} className='Neo.calendar.view.EditEventContainer'
         * @protected
         */
        className: 'Neo.calendar.view.EditEventContainer',
        /**
         * @member {String[]} baseCls=['neo-calendar-edit-event-container']
         */
        baseCls: ['neo-calendar-edit-event-container'],
        /**
         * @member {Object} bind
         */
        bind: {
            endTime             : data => data.endTime,
            intlFormat_time     : data => data.timeFormatter,
            minimumEventDuration: data => data.minimumEventDuration,
            startTime           : data => data.startTime
        },
        /**
         * @member {Object|null} allDayFieldConfig=null
         */
        allDayFieldConfig: null,
        /**
         * @member {Object|null} calendarFieldConfig=null
         */
        calendarFieldConfig: null,
        /**
         * Only full hours are valid for now
         * format: 'hh:mm'
         * @member {String} endTime_='24:00'
         * @reactive
         */
        endTime_: '24:00',
        /**
         * @member {Object|null} endTimeFieldConfig=null
         */
        endTimeFieldConfig: null,
        /**
         * Bound to the state provider.
         * @member {Intl.DateTimeFormat|null} intlFormat_time=null
         * @protected
         */
        intlFormat_time: null,
        /**
         * @member {Object} keys={Escape:'closeByKey'}
         */
        keys: {Escape: 'closeByKey'},
        /**
         * @member {Neo.calendar.view.week.Component|null} owner=null
         */
        owner: null,
        /**
         * @member {Neo.calendar.model.Event|null} record_=null
         * @reactive
         */
        record_: null,
        /**
         * Only full hours are valid for now
         * format: 'hh:mm'
         * @member {String} startTime_='00:00'
         * @reactive
         */
        startTime_: '00:00',
        /**
         * @member {Object|null} startTimeFieldConfig=null
         */
        startTimeFieldConfig: null,
        /**
         * @member {Object|null} titleFieldConfig=null
         */
        titleFieldConfig: null
    }

    /**
     * Monotonic counter cancelling stale {@link #onFocusLeave} delayed unmount callbacks when the editor re-opens.
     * @member {Number} #focusLeaveGeneration=0
     * @private
     */
    #focusLeaveGeneration = 0
    /**
     * Suppresses record writes from field `change` listeners while {@link #syncRecordFields} populates a new record.
     * @member {Boolean} #isSyncingRecord=false
     * @private
     */
    #isSyncingRecord = false
    /**
     * The view which opened the editor. It gets the focus back when a key or the delete button closes the editor.
     * @member {Neo.calendar.view.EventView|null} eventView=null
     */
    eventView = null
    /**
     * The appointment DOM id that must still hold focus for the editor to take focus on mount.
     * @member {String|null} expectedFocusId=null
     */
    expectedFocusId = null

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        // focus trap, see: https://github.com/neomjs/neo/issues/2306
        this.vdom.tabIndex = -1
    }

    /**
     * @summary Focuses the title field on mount while the opening appointment still holds focus, closing the editor if focus moved elsewhere.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    async afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        if (value) {
            let me                = this,
                {expectedFocusId} = me,
                generation        = ++me.#focusLeaveGeneration,
                titleField        = me.down({name: 'title'});

            me.expectedFocusId = null;

            if (titleField) {
                try {
                    let result = await titleField.focus(expectedFocusId ? {expectedFocusId} : {});

                    if (result?.focused === false && !me.isDestroyed && me.mounted && !me.containsFocus && me.#focusLeaveGeneration === generation) {
                        me.unmount()
                    }
                } catch (e) {
                    if (e !== Neo.isDestroyed && !Neo.currentWorker?.isDeparture?.(e, me.windowId)) {
                        throw e
                    }
                }
            }
        }
    }

    /**
     * @summary Creates event form items on first record assignment or reuses and syncs them on subsequent records.
     * @param {Neo.calendar.model.Event|null} value
     * @param {Neo.calendar.model.Event|null} oldValue
     * @protected
     */
    afterSetRecord(value, oldValue) {
        let me = this;

        if (value && oldValue !== undefined) {
            me.#focusLeaveGeneration++;

            if (me.items?.length > 0) {
                me.syncRecordFields(value)
            } else {
                me.createItems()
            }
        }
    }

    /**
     * @summary Closes the editor and gives the focus back to the view, where the appointment holds the tab stop.
     */
    closeByKey() {
        this.unmount();
        this.eventView?.focusTabStop()
    }

    /**
     * @summary Synchronously populates form fields from `record` without clobbering `CheckBox#value` or mutating `record` via `change` listeners.
     * @param {Neo.calendar.model.Event} record
     * @protected
     */
    syncRecordFields(record) {
        let me            = this,
            allDay        = Boolean(record.allDay),
            timeFormat    = me.intlFormat_time,
            allDayField   = me.down({name: 'allDay'}),
            calendarField = me.down({name: 'calendarId'}),
            endField      = me.down({name: 'endTime'}),
            limits        = me.getTimeFieldLimits(record),
            startField    = me.down({name: 'startTime'}),
            titleField    = me.down({name: 'title'});

        me.#isSyncingRecord = true;

        try {
            if (titleField) {
                titleField.reset(record.title)
            }

            if (calendarField) {
                calendarField.reset(record.calendarId)
            }

            if (allDayField) {
                allDayField.checked = allDay
            }

            if (startField) {
                startField.set({hidden: allDay, maxValue: limits.startMax, minValue: limits.startMin});
                startField.reset(timeFormat.format(record.startDate))
            }

            if (endField) {
                endField.set({hidden: allDay, maxValue: limits.endMax, minValue: limits.endMin});
                endField.reset(timeFormat.format(record.endDate))
            }
        } finally {
            me.#isSyncingRecord = false
        }
    }

    /**
     *
     */
    createItems() {
        let me                = this,
            {record}          = me,
            timeFormat        = me.intlFormat_time,
            limits            = record ? me.getTimeFieldLimits(record) : null,
            timeFieldDefaults = {
                module              : TimeField,
                clearToOriginalValue: true,
                flex                : 'none',
                labelPosition       : 'inline',
                listeners           : {change: me.onTimeFieldChange, scope: me},
                stepSize            : 15 * 60,
                width               : '9em'
            };

        if (record) {
            me._items = [{
                module              : TextField,
                clearToOriginalValue: true,
                flex                : 'none',
                labelPosition       : 'inline',
                labelText           : 'Title',
                listeners           : {change: me.onTitleFieldChange, scope: me},
                name                : 'title',
                required            : true,
                value               : record.title,
                ...me.titleFieldConfig
            }, {
                module              : ColorField,
                clearToOriginalValue: true,
                colorField          : 'color',
                displayField        : 'name',
                flex                : 'none',
                forceSelection      : true,
                labelPosition       : 'inline',
                labelText           : 'Calendar',
                listeners           : {change: me.onCalendarFieldChange, scope: me},
                name                : 'calendarId',
                required            : true,
                triggerAction       : 'all',
                value               : record.calendarId,

                colorFormatter: (scope,data) => {
                    let value = data[scope.colorField];

                    if (value === 'yellow') {
                        return 'var(--neo-event-yellow-border-color)';
                    }

                    return `var(--neo-event-${value}-color)`
                },

                store: {
                    module  : CalendarStore,
                    sourceId: me.stateProvider.getStore('calendars').id
                },

                ...me.calendarFieldConfig
            }, {
                module    : CheckBox,
                checked   : Boolean(record.allDay),
                flex      : 'none',
                hideLabel : true,
                listeners : {change: me.onAllDayFieldChange, scope: me},
                name      : 'allDay',
                style     : {marginBottom: '.5em'},
                valueLabel: 'All day',
                ...me.allDayFieldConfig
            }, {
                hidden   : Boolean(record.allDay),
                labelText: 'Start Time',
                maxValue : limits.startMax,
                minValue : limits.startMin,
                name     : 'startTime',
                value    : timeFormat.format(record.startDate),
                ...timeFieldDefaults,
                ...me.startTimeFieldConfig
            }, {
                hidden   : Boolean(record.allDay),
                labelText: 'End Time',
                maxValue : limits.endMax,
                minValue : limits.endMin,
                name     : 'endTime',
                value    : timeFormat.format(record.endDate),
                ...timeFieldDefaults,
                ...me.endTimeFieldConfig
            }, {
                module : Button,
                cls    : ['neo-button', 'neo-red'],
                handler: me.onDeleteButtonClick.bind(me),
                iconCls: 'fas fa-trash-alt',
                style  : {marginTop: '3em'},
                text   : 'Delete'
            }];

            super.createItems()
        }
    }

    /**
     * @summary The lowest value of the end time field: the minimum duration after the start, or the start of the day
     * for an event which ends on a later one.
     * @param {Neo.calendar.model.Event} record
     * @returns {String}
     */
    getEndTimeMinValue(record) {
        return this.getTimeFieldLimits(record).endMin
    }

    /**
     * @summary The highest value of the start time field: the minimum duration before the end, or the end of the day for
     * an event which ends on a later one.
     * @param {Neo.calendar.model.Event} record
     * @returns {String}
     */
    getStartTimeMaxValue(record) {
        return this.getTimeFieldLimits(record).startMax
    }

    /**
     * @summary The four time field limits for a record, in 'hh:mm': derived from the calendar's visible hours when the
     * event lies inside them, and from the whole day (00:00 to 24:00) when its start or end lies outside. The minimum
     * duration between the event's start and end always applies.
     * @param {Neo.calendar.model.Event} record
     * @returns {Object} `{endMax, endMin, startMax, startMin}`
     * @protected
     */
    getTimeFieldLimits(record) {
        let me       = this,
            outside  = me.isEventOutsideVisibleHours(record),
            startMin = outside ? '00:00' : me.startTime,
            endMax   = outside ? '24:00' : me.endTime,
            startMax, endMin;

        if (!DateUtil.matchDate(record.startDate, record.endDate)) {
            startMax = endMax;
            endMin   = startMin
        } else {
            let endDate   = new Date(record.endDate.valueOf()),
                startDate = new Date(record.startDate.valueOf());

            endDate.setMinutes(endDate.getMinutes() - me.minimumEventDuration);
            startDate.setMinutes(startDate.getMinutes() + me.minimumEventDuration);

            startMax = me.intlFormat_time.format(endDate);
            endMin   = me.intlFormat_time.format(startDate)
        }

        return {endMax, endMin, startMax, startMin}
    }

    /**
     * @summary True when the event's start or end time of day lies outside the calendar's visible hours.
     * @param {Neo.calendar.model.Event} record
     * @returns {Boolean}
     * @protected
     */
    isEventOutsideVisibleHours(record) {
        let me = this,
            // The times of day are compared as minutes, so the locale's time format plays no part.
            minutes = date => date.getHours() * 60 + date.getMinutes(),
            toMinutes = time => time.split(':').reduce((sum, part) => sum * 60 + Number(part), 0),
            end          = minutes(record.endDate),
            start        = minutes(record.startDate),
            visibleEnd   = toMinutes(me.endTime),
            visibleStart = toMinutes(me.startTime);

        return start < visibleStart || start > visibleEnd || end < visibleStart || end > visibleEnd
    }

    /**
     * @summary Toggles the record's `allDay` flag and shows or hides time inputs.
     * @param {Object} data
     */
    onAllDayFieldChange(data) {
        let me = this;

        if (me.#isSyncingRecord) {
            return
        }

        let allDay = Boolean(data.value);

        if (me.record) {
            me.record.allDay = allDay
        }

        me.syncTimeFieldsVisibility(allDay)
    }

    /**
     * @summary Shows or hides start/end time fields based on whether the event is marked all-day.
     * @param {Boolean} allDay
     * @protected
     */
    syncTimeFieldsVisibility(allDay) {
        let hidden     = Boolean(allDay),
            startField = this.down({name: 'startTime'}),
            endField   = this.down({name: 'endTime'});

        if (startField) startField.hidden = hidden;
        if (endField)   endField.hidden   = hidden
    }

    /**
     * @param {Object} data
     */
    onCalendarFieldChange(data) {
        if (!this.#isSyncingRecord && !Neo.isEmpty(data.value)) {
            this.record.calendarId = data.value[data.component.store.keyProperty]
        }
    }

    /**
     * todo: we could add a confirm dialog
     * @param {Object} data
     */
    onDeleteButtonClick(data) {
        let me = this;

        me.getStateProvider().getStore('events').remove(me.record);
        me.closeByKey()
    }

    /**
     * @param {Object} data
     */
    async onFocusLeave(data) {
        let me         = this,
            generation = ++me.#focusLeaveGeneration;

        // we need a short delay, since a TimeField picker could be open
        await me.timeout(100);

        if (me.#focusLeaveGeneration === generation && me.mounted && !me.containsFocus) {
            me.unmount()
        }
    }

    /**
     * @summary Parses `hh:mm` time field edits, updates the bound event's start or end date, and refreshes time limits.
     * @param {Object} data
     */
    onTimeFieldChange(data) {
        let me = this;

        if (me.#isSyncingRecord || !me.record || typeof data?.value !== 'string') {
            return
        }

        let name   = data.component?.name,
            field  = name === 'endTime' ? 'endDate' : 'startDate',
            record = me.record,
            source = record[field],
            parts  = data.value.split(':');

        if (!source || parts.length < 2 || parts[0].trim() === '' || parts[1].trim() === '') {
            return
        }

        let hours   = Number(parts[0]),
            minutes = Number(parts[1]);

        if (!Number.isFinite(hours) || !Number.isFinite(minutes)) {
            return
        }

        let date = DateUtil.clone(source);

        date.setHours(hours);
        date.setMinutes(minutes);

        record[field] = date;

        let limits = me.getTimeFieldLimits(record);

        me.getField('startTime').then(startField => {!me.isDestroyed && startField?.set({maxValue: limits.startMax, minValue: limits.startMin})});
        me.getField('endTime')  .then(endField   => {!me.isDestroyed && endField?.set({maxValue: limits.endMax, minValue: limits.endMin})})
    }

    /**
     * @param {Object} data
     */
    onTitleFieldChange(data) {
        if (!this.#isSyncingRecord && !Neo.isEmpty(data.value)) {
            this.record.title = data.value
        }
    }
}

export default Neo.setupClass(EditEventContainer);
