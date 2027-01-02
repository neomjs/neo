import BaseComponent from '../../component/Base.mjs';
import Catalog       from '../../localization/Catalog.mjs';

/**
 * @summary The keyboard access to the appointments of the day, week and month views, and their way into the editor.
 *
 * One visible appointment holds the group's only tab stop. Left and Up move to the previous visible one, Right and Down
 * to the next, ordered by start time and then by record key. Enter and Space open it like a double click does.
 *
 * These views render more columns or week rows than they show and recycle them while scrolling, so the keys only reach
 * the slots (a column or a week row) measured inside the scroll container.
 * @class Neo.calendar.view.EventView
 * @extends Neo.component.Base
 */
class EventView extends BaseComponent {
    /** @member {Object} i18n English defaults and translator context for the names of the appointments. */
    static i18n = {
        'neo.calendar.event.allDay': {default: 'All day', context: 'Stands for the time in the accessible name of an all-day appointment'},
        'neo.calendar.event.name'  : {default: '{title}, {date}, {time}, {calendar}', context: 'Accessible name of an appointment: its title, its date or dates, its time or "All day", and the name of its calendar', params: ['title', 'date', 'time', 'calendar']}
    }

    /**
     * The classes of the nodes which stand for an appointment.
     * @member {String[]} appointmentCls=['neo-allday-event','neo-event','neo-month-bar']
     * @protected
     * @static
     */
    static appointmentCls = ['neo-allday-event', 'neo-event', 'neo-month-bar']

    /**
     * Keys which would scroll the view, cancelled on the appointment holding the tab stop.
     * @member {String[]} preventDefaultKeys=['ArrowDown','ArrowLeft','ArrowRight','ArrowUp',' ']
     * @protected
     * @static
     */
    static preventDefaultKeys = ['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', ' ']

    static config = {
        /**
         * @member {String} className='Neo.calendar.view.EventView'
         * @protected
         */
        className: 'Neo.calendar.view.EventView',
        /**
         * @member {Object} keys
         */
        keys: {
            Down : 'onAppointmentNavKey',
            Enter: 'onAppointmentOpenKey',
            Left : 'onAppointmentNavKey',
            Right: 'onAppointmentNavKey',
            Space: 'onAppointmentOpenKey',
            Up   : 'onAppointmentNavKey'
        }
    }

    /**
     * True while an appointment of this view holds the focus.
     * @member {Boolean} appointmentHasFocus=false
     * @protected
     */
    appointmentHasFocus = false
    /**
     * Record key of the appointment holding the tab stop: an edit can draw the same record as another node.
     * @member {Number|String|null} tabStopKey=null
     * @protected
     */
    tabStopKey = null
    /**
     * The id of the appointment holding the group's only tab stop, see {@link #setTabStop}
     * @member {String|null} tabStopId=null
     * @protected
     */
    tabStopId = null
    /**
     * The ids of the slots on the screen. `null` until the first measurement, which stands for the middle third.
     * @member {Set<String>|null} visibleSlotIds=null
     * @protected
     */
    visibleSlotIds = null

    /**
     * Dates of the accessible names in the current locale.
     * @member {Intl.DateTimeFormat|null} #dateFormat=null
     */
    #dateFormat = null
    /**
     * The latest `measureSlots()` request. Only the latest one counts.
     * @member {Number} #measureRequest=0
     */
    #measureRequest = 0

    /**
     * @summary Measures visible slots on mount, and cancels or closes this view's open event editor on unmount.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        if (value) {
            this.measureSlots()
        } else {
            let me     = this,
                editor = me.owner?._editEventContainer;

            me.appointmentHasFocus = false;

            if (editor?.eventView === me) {
                editor.cancelInitVnode?.();
                editor.mounted && editor.unmount?.()
            }
        }
    }

    /**
     * @summary Moves the tab stop's key registration (see {@link #registerTabStopKeys}) into the window the view moved
     * to, since the registrations of the old window stay there.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        let me              = this,
            {tabStopId: id} = me;

        if (id) {
            oldValue && me.registerTabStopKeys({id, register: false, windowId: oldValue});
            value    && me.registerTabStopKeys({id, register: true,  windowId: value})
        }
    }

    /**
     * @param {...*} args
     */
    destroy(...args) {
        let {tabStopId, windowId} = this;

        tabStopId && windowId && this.registerTabStopKeys({id: tabStopId, register: false, windowId});

        super.destroy(...args)
    }

    /**
     * @summary Focuses the tab stop after the pending vdom update, or the view itself when it shows no appointment.
     * @param {Boolean} [preventScroll=false]
     * @returns {Promise<void>}
     */
    async focusTabStop(preventScroll=false) {
        let me = this;

        if (!me.tabStopId) {
            me.vdom.tabIndex = -1
        }

        await me.promiseUpdate();

        me.mounted && !me.isDestroyed && me.focus({id: me.tabStopId || me.id, preventScroll})
    }

    /**
     * @summary The role, accessible name and tab index of a record's node.
     * @param {Neo.calendar.model.Event} record
     * @param {String}                   id     The id of the node
     * @returns {Object}
     * @protected
     */
    getAppointmentAttributes(record, id) {
        return {
            'aria-label': this.getAppointmentName(record),
            role        : 'button',
            tabIndex    : id === this.tabStopId ? 0 : -1
        }
    }

    /**
     * @param {Neo.calendar.model.Event} record
     * @returns {String} the accessible name: title, date, time and calendar
     * @protected
     */
    getAppointmentName(record) {
        let me                           = this,
            {allDay, endDate, startDate} = record,
            span                         = me.eventStore.getBarSpan(record),
            time                         = me.intlFormat_time;

        me.#dateFormat ||= new Intl.DateTimeFormat(me.locale === 'default' ? undefined : me.locale, {dateStyle: 'medium'});

        return me.t('neo.calendar.event.name', {
            calendar: me.calendarStore.get(record.calendarId).name,
            date    : me.#dateFormat.formatRange(span.startDate, span.endDate),
            time    : allDay ? me.t('neo.calendar.event.allDay') : `${time.format(startDate)} – ${time.format(endDate)}`,
            title   : record.title
        })
    }

    /**
     * @param {Object[]} slots The slots to read
     * @returns {Object[]} the vdom nodes of the appointments inside the slots
     * @protected
     */
    getAppointments(slots) {
        return []
    }

    /**
     * @returns {Object[]} the vdom nodes of all rendered columns or week rows
     * @protected
     */
    getSlots() {
        return []
    }

    /**
     * @returns {Object[]} the vdom nodes of the visible appointments, by start time and then by record key
     * @protected
     */
    getVisibleAppointments() {
        let me                           = this,
            {eventStore, visibleSlotIds} = me,
            slots                        = me.getSlots(),
            third                        = slots.length / 3;

        slots = slots.filter(({id}, index) => visibleSlotIds ? visibleSlotIds.has(id) : index >= third && index < 2 * third);

        return me.getAppointments(slots).sort((a, b) =>
            eventStore.get(a.flag).startDate - eventStore.get(b.flag).startDate ||
            String(a.flag).localeCompare(String(b.flag), 'en', {numeric: true})
        )
    }

    /**
     * @summary The part of the scroll container which no sticky header or time axis covers.
     * @param {Object} rect The rect of the scroll container
     * @returns {Object} `{bottom, left, right, top}`
     * @protected
     */
    getVisibleArea({bottom, left, right, top}) {
        return {bottom, left, right, top}
    }

    /**
     * @param {Object} [node] A node of a DOM event path
     * @returns {Boolean}
     * @protected
     */
    isAppointment(node) {
        return Boolean(node?.cls?.some(cls => this.constructor.appointmentCls.includes(cls)))
    }

    /**
     * @summary Finds the slots on the screen once scrolling pauses, and keeps the tab stop inside them.
     * @returns {Promise<void>}
     * @protected
     */
    async measureSlots() {
        let me        = this,
            request   = ++me.#measureRequest,
            isCurrent = () => me.mounted && !me.isDestroyed && request === me.#measureRequest,
            area, rects, slots;

        await me.timeout(100);

        if (!isCurrent()) {
            return
        }

        slots = me.getSlots();
        rects = await me.getDomRect([me.getScrollContainer().id, ...slots.map(slot => slot.id)]);

        if (isCurrent() && rects[0]?.width > 0) {
            area = me.getVisibleArea(rects.shift());

            me.visibleSlotIds = new Set(slots.filter((slot, index) => {
                let rect = rects[index];

                return rect?.right - 1 > area.left && rect.left + 1 < area.right && rect.bottom - 1 > area.top && rect.top + 1 < area.bottom
            }).map(slot => slot.id));

            me.refreshTabStop()
        }
    }

    /**
     * @summary Moves to the previous or the next visible appointment. At both ends the focus stays where it is.
     * @param {Object} data
     * @protected
     */
    onAppointmentNavKey(data) {
        let me   = this,
            node = data.path[0],
            appointments, index, next;

        // A key inside the editor bubbles through this view
        if (me.isAppointment(node) || node.id === me.id) {
            appointments = me.getVisibleAppointments();
            index        = appointments.findIndex(({id}) => id === node.id);
            next         = appointments[index < 0 ? 0 : index + (['ArrowLeft', 'ArrowUp'].includes(data.key) ? -1 : 1)];

            data.cancelBubble = true;

            if (next) {
                me.setTabStop(next.id);
                me.focus(next.id)
            }
        }
    }

    /**
     * @summary Opens the focused appointment. A repeated key does nothing while the editor is on its way.
     * @param {Object} data
     * @protected
     */
    onAppointmentOpenKey(data) {
        let me     = this,
            editor = me.owner._editEventContainer;

        if (me.isAppointment(data.path[0])) {
            data.cancelBubble = true;
            editor?.isVnodeInitializing || editor?.mounted || me.openAppointment(data.path)
        }
    }

    /**
     * @param {Object} data
     */
    onEventDoubleClick({path}) {
        let index = path.findIndex(node => this.isAppointment(node));

        index > -1 && this.openAppointment(path.slice(index))
    }

    /**
     * @param {Object}   data
     * @param {Object[]} data.oldPath
     * @param {Object[]} data.path
     */
    onFocusChange({oldPath, path}) {
        let me         = this,
            {windowId} = me;

        me.isAppointment(oldPath?.[0]) && Neo.applyDeltas(windowId, {id: oldPath[0].id, cls: {remove: ['neo-focus']}});

        me.appointmentHasFocus = me.isAppointment(path?.[0]);

        if (me.appointmentHasFocus) {
            Neo.applyDeltas(windowId, {id: path[0].id, cls: {add: ['neo-focus']}});
            me.setTabStop(path[0].id)
        }
    }

    /**
     * @summary Names the appointments again in the new language.
     * @param {Object} payload
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);
        this.updateNames()
    }

    /**
     * @summary Call this after slots got new dates in place, which scrolls nothing. The middle third stands for the
     * visible slots until they are measured.
     * @protected
     */
    onSlotsReplaced() {
        this.visibleSlotIds = null;
        this.measureSlots()
    }

    /**
     * @summary Opens the appointment of a DOM path, unless `events.enableEdit` is off.
     * @param {Object[]} path The path of a double click or a key, starting at the appointment
     * @protected
     */
    openAppointment(path) {
        let me   = this,
            {id} = path[0];

        if (me.data.events.enableEdit) {
            me.setTabStop(id);
            me.openEvent({eventKey: me.getVdomChild(id).flag, path})
        }
    }

    /**
     * @summary Opens the editor for an event. Override it to open a dialog of your own.
     * @param {Object}        data
     * @param {Number|String} data.eventKey The key of the record
     * @param {Object[]}      data.path     The DOM path of the input event, starting at the appointment as the anchor
     */
    openEvent({eventKey, path}) {}

    /**
     * @summary Gives the tab stop a valid place after the appointments or the visible slots changed. It stays with its
     * record while that is visible or focused, and goes to the first visible appointment otherwise. Focus which a
     * redraw took away follows it.
     * @param {Boolean} [redrawn=false] true after the appointments got new nodes, before the vdom update of that redraw
     * @protected
     */
    refreshTabStop(redrawn=false) {
        let me                                           = this,
            {appointmentHasFocus, tabStopId, tabStopKey} = me,
            appointments                                 = me.getVisibleAppointments(),
            isFocused                                    = appointmentHasFocus && me.getVdomChild(tabStopId);

        if (!isFocused) {
            me.setTabStop((
                appointments.find(({id})   => id   === tabStopId)  ||
                appointments.find(({flag}) => flag === tabStopKey) ||
                appointments[0]
            )?.id, redrawn)
        }

        appointmentHasFocus && (redrawn || !isFocused) && me.focusTabStop(true)
    }

    /**
     * @summary Cancels the browser's default for {@link #preventDefaultKeys} on the appointment `id` in the window
     * `windowId`, or restores it when `register` is false.
     * @param {Object}  data
     * @param {String}  data.id
     * @param {Boolean} data.register
     * @param {Number}  data.windowId
     * @protected
     */
    registerTabStopKeys({id, register, windowId}) {
        Neo.main.DomEvents[register ? 'registerPreventDefaultKeys' : 'unregisterPreventDefaultKeys']({
            id,
            keys: this.constructor.preventDefaultKeys,
            windowId
        })
    }

    /**
     * @summary Makes an appointment the group's only tab stop.
     * @param {String|null} [id=null]      `null` for a view without a visible appointment
     * @param {Boolean}     [silent=false] true to skip the vdom update
     * @protected
     */
    setTabStop(id=null, silent=false) {
        let me                    = this,
            {tabStopId, windowId} = me,
            node                  = id && me.getVdomChild(id),
            oldNode               = tabStopId && me.getVdomChild(tabStopId);

        if (tabStopId !== id) {
            me.tabStopId = id;

            if (oldNode) {
                oldNode.tabIndex = -1
            }

            if (windowId) {
                tabStopId && me.registerTabStopKeys({id: tabStopId, register: false, windowId});
                id        && me.registerTabStopKeys({id, register: true, windowId})
            }
        }

        if (node) {
            me.tabStopKey = node.flag;
            node.tabIndex = 0
        }

        silent || tabStopId === id || me.update()
    }

    /**
     * @summary Shows the calendar's one editor for a record. Closing it by key gives the focus back to this view.
     * @param {Object}                   data
     * @param {String}                   [data.expectedFocusId=this.tabStopId] Appointment DOM id that must still hold focus for the editor to take it
     * @param {String}                   data.parentId
     * @param {Neo.calendar.model.Event} data.record
     * @param {Object}                   data.style
     * @protected
     */
    showEditor({expectedFocusId, parentId, record, style}) {
        let me                   = this,
            {editEventContainer} = me.owner;

        editEventContainer.setSilent({
            _hidden        : false,
            eventView      : me,
            expectedFocusId: expectedFocusId ?? me.tabStopId,
            parentId,
            record,
            style
        });
        editEventContainer.initVnode(true)
    }

    /**
     * @summary Draws the appointments of a live view again, since their names follow the locale.
     * @protected
     */
    updateNames() {
        let me = this;

        me.#dateFormat = null;
        me.isConstructed && !me.isDestroying && me.updateEvents()
    }
}

Catalog.registerDefaults(EventView.i18n, 'Neo.calendar.view.EventView');

export default Neo.setupClass(EventView);
