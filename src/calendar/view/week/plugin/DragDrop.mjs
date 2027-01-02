import Base          from '../../../../plugin/Base.mjs';
import DateUtil      from '../../../../util/Date.mjs';
import EventDragZone from '../EventDragZone.mjs';
import VDomUtil      from '../../../../util/VDom.mjs';

const newRecordSymbol = Symbol.for('newRecordSymbol');

/**
 * @summary Plugin of the week and day views which moves, resizes and creates events by dragging.
 *
 * {@link Neo.calendar.view.week.Component} adds it. A drag over an empty part of a column creates an event in the
 * selected calendar, or in the first one if none is selected, as long as that calendar is checked. Parts of an event
 * which runs over midnight cannot be dragged.
 * @class Neo.calendar.view.week.plugin.DragDrop
 * @extends Neo.plugin.Base
 */
class DragDrop extends Base {
    static config = {
        /**
         * @member {String} className='Neo.calendar.view.week.plugin.DragDrop'
         * @protected
         */
        className: 'Neo.calendar.view.week.plugin.DragDrop',
        /**
         * @member {String} ntype='plugin-calendar-week-dragdrop'
         * @protected
         */
        ntype: 'plugin-calendar-week-dragdrop',
        /**
         * @member {Boolean} isBarDragging=false
         * @protected
         */
        isBarDragging: false,
        /**
         * @member {Boolean} isDragging=false
         * @protected
         */
        isDragging: false,
        /**
         * @member {Boolean} isEventResizing=false
         * @protected
         */
        isEventResizing: false,
        /**
         * @member {String} resizablePluginType='plugin-calendar-week-dragdrop'
         */
        resizablePluginType: 'calendar-week-eventresizable'
    }

    /**
     * Stored DOM listener configs registered on `owner`, removed in `destroy()`.
     * @member {Object[]|null} #domListeners=null
     * @private
     */
    #domListeners = null

    /**
     * @summary Registers delegated DOM drag listeners for all-day bars, columns, and timed events on the owner.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me         = this,
            barOpts    = {scope: me, delegate: '.neo-allday-event'},
            columnOpts = {scope: me, delegate: '.neo-c-w-column'},
            eventOpts  = {scope: me, delegate: '.neo-event'};

        me.#domListeners = [
            {'drag:cancel': me.onEventBarDragCancel,    ...barOpts},
            {'drag:cancel': me.onColumnDragCancel, ...columnOpts},
            {'drag:cancel': me.onEventDragCancel,  ...eventOpts},
            {'drag:end'   : me.onEventBarDragEnd,       ...barOpts},
            {'drag:end'   : me.onColumnDragEnd,    ...columnOpts},
            {'drag:end'   : me.onEventDragEnd,     ...eventOpts},
            {'drag:move'  : me.onEventBarDragMove,      ...barOpts},
            {'drag:move'  : me.onColumnDragMove,   ...columnOpts},
            {'drag:move'  : me.onEventDragMove,    ...eventOpts},
            {'drag:start' : me.onEventBarDragStart,     ...barOpts},
            {'drag:start' : me.onColumnDragStart,  ...columnOpts},
            {'drag:start' : me.onEventDragStart,   ...eventOpts}
        ];

        me.owner.addDomListeners(me.#domListeners)
    }

    /**
     * Adjusts drag events which start on an event resize handle
     * @param {Object} data
     * @returns {Object}
     */
    adjustResizeEvent(data) {
        data.path.shift();
        data.targetPath.shift();
        data.target = data.path[0];

        return data;
    }

    /**
     * @summary Tears down active drag state, provisional records, `owner.eventDragZone`, and DOM listeners when the plugin destroys.
     * @param {...*} args
     */
    destroy(...args) {
        let me              = this,
            {owner}         = me,
            ownerAlive      = Boolean(owner && !owner.isDestroying && !owner.isDestroyed),
            record          = me[newRecordSymbol],
            resizablePlugin = ownerAlive ? owner.getPlugin(me.resizablePluginType) : null,
            wasResizing     = me.isEventResizing;

        if (record) {
            delete me[newRecordSymbol];

            if (ownerAlive) {
                owner.eventStore?.remove(record)
            }
        }

        if (ownerAlive && resizablePlugin && (record || wasResizing || resizablePlugin.isDragging)) {
            resizablePlugin.onDragEnd()
        }

        owner?.eventDragZone?.un('dragCancel', me.onZoneDragCancel, me);
        owner?.eventDragZone?.destroy();

        if (owner) {
            owner.eventDragZone = null
        }

        if (ownerAlive && me.#domListeners) {
            owner.removeDomListeners(me.#domListeners)
        }

        me.#domListeners = null;

        super.destroy(...args)
    }

    /**
     * @param {Object} opts
     * @summary Lazily creates or reconfigures the week view's EventDragZone with the active scroll container ID.
     * @param {Object} opts
     * @param {Object} opts.dragElement
     * @param {Boolean} opts.enableResizingAcrossOppositeEdge
     * @param {Object} opts.eventRecord
     * @param {String} opts.proxyParentId
     * @returns {Neo.calendar.view.week.EventDragZone}
     */
    getEventDragZone(opts) {
        let me                         = this,
            {appName, owner, windowId} = me,
            {eventDragZone, timeAxis}  = owner,

            config = {
                axisEndTime                     : timeAxis.getTime(owner.endTime),
                axisStartTime                   : timeAxis.getTime(owner.startTime),
                dragElement                     : opts.dragElement,
                enableResizingAcrossOppositeEdge: opts.enableResizingAcrossOppositeEdge,
                eventRecord                     : opts.eventRecord,
                proxyParentId                   : opts.proxyParentId,
                scrollContainerId               : owner.getScrollContainer().id
            };

        if (!eventDragZone) {
            owner.eventDragZone = eventDragZone = Neo.create({
                module: EventDragZone,
                appName,
                owner,
                windowId,
                ...config,

                dragProxyConfig: {
                    style: {
                        transition: 'none',
                        willChange: 'height'
                    }
                }
            });
            eventDragZone.on('dragCancel', me.onZoneDragCancel, me)
        } else {
            eventDragZone.set(config)
        }

        return eventDragZone
    }

    /**
     * @summary Finds the calendar a new event belongs to: the selected one, or else the first one.
     * @returns {Object|undefined} Undefined without any calendar
     */
    getTargetCalendar() {
        let {calendarStore, data} = this.owner;

        return calendarStore.get(data.activeCalendarId) || calendarStore.getAt(0)
    }

    /**
     * @summary Tells whether a new event would be in sight.
     * @returns {Boolean}
     */
    isActiveCalendar() {
        return Boolean(this.getTargetCalendar()?.active)
    }

    /**
     * @summary True when the pressed node is a part of an event split over midnight. A drag of it would keep only one of
     * the event's days, so the event drag handlers ignore it.
     * @param {Object} [data] The drag data, whose `path[0]` is the pressed node
     * @returns {Boolean}
     */
    isSplitPart(data) {
        let cls = data?.path?.[0]?.cls;

        return Boolean(cls?.includes('neo-continues-after') || cls?.includes('neo-continues-before'))
    }

    /**
     * @param {Object} path
     * @returns {Boolean}
     */
    isTopLevelColumn(path) {
        return path[0].cls.includes('neo-c-w-column')
    }

    /**
     * @param {Object} eventData
     * @returns {Boolean}
     */
    isTopLevelEvent(eventData) {
        return eventData.path[0].cls.includes('neo-event')
    }

    /**
     * @summary Aborts a column drag-to-create gesture, removing the provisional record and resetting resize/drag state.
     * @param {Object} [data]
     */
    onColumnDragCancel(data) {
        let me      = this,
            {owner} = me,
            record  = me[newRecordSymbol];

        if (record) {
            me.isDragging = false;

            delete me[newRecordSymbol];

            owner.getPlugin(me.resizablePluginType)?.onDragEnd(data);

            if (owner.eventDragZone?.eventRecord === record && (!data?.dragZoneId || Neo.get(data.dragZoneId) !== owner.eventDragZone)) {
                owner.eventDragZone.dragEnd({...data, cancelled: true})
            }

            owner.eventStore.remove(record)
        }
    }

    /**
     * @summary Completes a column drag-to-create gesture, restoring event opacity and ending any active drag zone and resizable plugin.
     * @param {Object} data
     */
    onColumnDragEnd(data) {
        let me      = this,
            {owner} = me,
            record  = me[newRecordSymbol];

        if (record && me.isTopLevelColumn(data.path)) {
            me.isDragging = false;

            delete me[newRecordSymbol];

            Neo.applyDeltas(me.windowId, {
                id   : owner.getEventId(record.id),
                style: {opacity: 1}
            }).then(() => {
                if (me.isDestroyed || owner.isDestroyed) {
                    return
                }

                if (owner.eventDragZone?.eventRecord === record) {
                    owner.eventDragZone.dragEnd()
                }

                owner.getPlugin(me.resizablePluginType)?.onDragEnd(data)
            }).catch(e => {
                if (e !== Neo.isDestroyed) {
                    throw e
                }
            })
        }
    }

    /**
     * @param {Object} data
     */
    onColumnDragMove(data) {
        let me = this;

        if (me.isActiveCalendar() && me.isTopLevelColumn(data.path)) {
            me.owner.eventDragZone?.dragMove(data)
        }
    }

    /**
     * @summary Creates a provisional event at the dragged column slot and starts its resize-drag zone after mount.
     * @param {Object} data
     */
    async onColumnDragStart(data) {
        let me = this;

        if (me.isActiveCalendar() && me.isTopLevelColumn(data.targetPath)) {
            try {
                let {owner}    = me,
                    columnVdom = VDomUtil.find(owner.vdom, data.path[0].id)?.vdom;

                if (!columnVdom?.flag) {
                    return
                }

                let axisStartTime      = owner.timeAxis.getTime(owner.startTime),
                    {calendarStore}    = owner,
                    columnRect         = data.path[0].rect,
                    intervalSize       = 15,
                    intervals          = (owner.timeAxis.getTime(owner.endTime) - axisStartTime) * 60 / intervalSize,
                    intervalHeight     = columnRect.height / intervals,
                    position           = Math.min(columnRect.height, data.clientY - columnRect.top),
                    currentInterval    = Math.floor(position / intervalHeight),
                    [year, month, day] = columnVdom.flag.split('-').map(Number),
                    startDate          = new Date(year, month - 1, day),
                    dragElement, endDate, eventDragZone, eventId, record, visibleRecord;

                me.isDragging = true;

                startDate.setHours(axisStartTime);
                startDate.setMinutes(Math.min(currentInterval * intervalSize, intervals * intervalSize - owner.minimumEventDuration));

                endDate = DateUtil.clone(startDate);

                endDate.setMinutes(endDate.getMinutes() + owner.minimumEventDuration);

                // 24:00 fix
                endDate.getHours() === 0 && endDate.getMinutes() === 0 && endDate.setMinutes(endDate.getMinutes() - 1);

                record = owner.eventStore.createRecord({
                    calendarId: me.getTargetCalendar()[calendarStore.keyProperty],
                    endDate,
                    startDate,
                    title     : 'New Event'
                });
                visibleRecord = owner.eventStore.add(record, true)[0];

                if (visibleRecord !== record) {
                    if (owner.eventStore.getRow(owner.eventStore.getKey(record)) === record) {
                        owner.eventStore.remove(record)
                    }
                    me.isDragging = false;
                    return
                }

                // we need to cache a reference to make the record accessible for onColumnDragEnd()
                me[newRecordSymbol] = record;

                // wait until the new event got mounted
                await me.timeout(50);

                if (!me.isDragging || me[newRecordSymbol] !== record) {
                    return
                }

                eventId     = owner.getEventId(record.id);
                dragElement = VDomUtil.find(owner.vdom, eventId)?.vdom;

                if (!dragElement) {
                    me.onColumnDragCancel();
                    return
                }

                eventDragZone = me.getEventDragZone({
                    dragElement,
                    enableResizingAcrossOppositeEdge: true,
                    eventRecord                     : record,
                    proxyParentId                   : data.path[0].id
                });

                owner.getPlugin(me.resizablePluginType)?.onDragStart(data);
                await eventDragZone.dragStart(data);

                if (!me.isDragging || me[newRecordSymbol] !== record) {
                    return
                }

                await me.timeout(50);

                if (me.isDragging && me[newRecordSymbol] === record) {
                    await Neo.applyDeltas(me.windowId, {
                        id   : eventId,
                        style: {opacity: 0}
                    })
                }
            } catch (e) {
                if (e !== Neo.isDestroyed) {
                    throw e
                }
            }
        }
    }

    /**
     * @summary Cancels an active all-day bar drag without mutating its record and restores the unchanged week view.
     * @param {Object} [data]
     */
    onEventBarDragCancel(data) {
        let me              = this,
            {owner}         = me,
            {eventDragZone} = owner;

        if (me.isBarDragging) {
            me.isBarDragging = false;
            me.isDragging    = false;

            if (eventDragZone && (!data?.dragZoneId || Neo.get(data.dragZoneId) !== eventDragZone)) {
                eventDragZone.dragEnd({...data, cancelled: true})
            }
        }
    }

    /**
     * @summary Completes an all-day bar drag, commits its new dates and clears the shared drag state.
     * @param {Object} data
     */
    onEventBarDragEnd(data) {
        let me              = this,
            {owner}         = me,
            {eventDragZone} = owner;

        if (owner.enableDrag && eventDragZone && me.isBarDragging) {
            eventDragZone.dragEnd(data);
            eventDragZone.removeBodyCursorCls();
            me.isBarDragging = false;
            me.isDragging    = false
        }
    }

    /**
     * @summary Forwards pointer moves of an active all-day bar drag to the shared EventDragZone.
     * @param {Object} data
     */
    onEventBarDragMove(data) {
        let me = this;

        if (me.owner.enableDrag && me.isBarDragging) {
            me.owner.eventDragZone?.dragMove(data)
        }
    }

    /**
     * @summary Starts dragging an all-day bar inside its lanes container when dragging is enabled and its VDOM node exists.
     * @param {Object} data
     */
    onEventBarDragStart(data) {
        let me      = this,
            {owner} = me,
            dragElement, eventDragZone;

        if (owner.enableDrag) {
            dragElement = VDomUtil.find(owner.vdom, data.path[0].id)?.vdom;

            if (!dragElement) {
                return
            }

            eventDragZone = me.getEventDragZone({
                dragElement,
                eventRecord  : owner.eventStore.get(dragElement.flag),
                proxyParentId: data.path[1].id
            });

            me.isBarDragging = true;
            me.isDragging    = true;
            eventDragZone.addBodyCursorCls();
            return eventDragZone.dragStart(data)
        }
    }

    /**
     * @summary Cancels an active week event move or resize without mutating `eventRecord`, restoring resize handles, cursor classes, and `isDragging`.
     * @param {Object} [data]
     */
    onEventDragCancel(data) {
        let me              = this,
            {owner}         = me,
            {eventDragZone} = owner;

        if (me.isDragging && !me[newRecordSymbol] && !me.isSplitPart(data)) {
            me.isDragging = false;

            if (me.isEventResizing) {
                me.isEventResizing = false;
                data?.path && !me.isTopLevelEvent(data) && (data = me.adjustResizeEvent(data));
                owner.getPlugin(me.resizablePluginType)?.onDragEnd(data)
            }

            if (eventDragZone && (!data?.dragZoneId || Neo.get(data.dragZoneId) !== eventDragZone)) {
                eventDragZone.dragEnd({...data, cancelled: true})
            }
        }
    }

    /**
     * @summary Commits a move or a resize of an event when an active drag zone exists, ignoring parts of a split event.
     * @param {Object} data
     */
    onEventDragEnd(data) {
        let me              = this,
            {owner}         = me,
            {eventDragZone} = owner;

        if (owner.enableDrag && eventDragZone && me.isDragging && !me.isSplitPart(data)) {
            eventDragZone.dragEnd();

            if (!me.isTopLevelEvent(data)) {
                data = me.adjustResizeEvent(data);
                owner.getPlugin(me.resizablePluginType)?.onDragEnd(data)
            } else {
                eventDragZone.removeBodyCursorCls()
            }

            me.isEventResizing = false;
            me.isDragging      = false
        }
    }

    /**
     * @summary Forwards a move or a resize of an event to the drag zone, unless it comes from a part of a split event.
     * @param {Object} data
     */
    onEventDragMove(data) {
        let me      = this,
            {owner} = me;

        if (owner.enableDrag && me.isDragging && !me.isSplitPart(data)) {
            if (!me.isTopLevelEvent(data)) {
                data = me.adjustResizeEvent(data)
            }

            owner.eventDragZone?.dragMove(data)
        }
    }

    /**
     * @summary Starts a move or a resize of an event when its VDOM node exists, ignoring parts of a split event.
     * @param {Object} data
     */
    onEventDragStart(data) {
        let me        = this,
            {owner}   = me,
            modelData = owner.data;

        if (owner.enableDrag && !me.isSplitPart(data)) {
            let isTopLevelEvent = me.isTopLevelEvent(data),
                dragElement, eventDragZone;

            if (!isTopLevelEvent) {
                data = me.adjustResizeEvent(data)
            }

            dragElement = VDomUtil.find(owner.vdom, data.path[0].id)?.vdom;

            if (!dragElement) {
                return
            }

            me.isDragging      = true;
            me.isEventResizing = !isTopLevelEvent;

            eventDragZone = me.getEventDragZone({
                dragElement,
                enableResizingAcrossOppositeEdge: modelData.events.enableResizingAcrossOppositeEdge,
                eventRecord                     : owner.eventStore.get(dragElement.flag),
                proxyParentId                   : data.path[1].id
            });

            if (isTopLevelEvent) {
                eventDragZone.addBodyCursorCls()
            } else {
                owner.getPlugin(me.resizablePluginType)?.onDragStart(data)
            }

            eventDragZone.dragStart(data)
        }
    }

    /**
     * @summary Routes `EventDragZone#onDragCancel` (such as Escape outside `.neo-event`/`.neo-c-w-column`) into the active cancel handler.
     * @param {Object} [data]
     */
    onZoneDragCancel(data) {
        let me = this;

        if (me.isBarDragging) {
            me.onEventBarDragCancel(data)
        } else {
            me[me[newRecordSymbol] ? 'onColumnDragCancel' : 'onEventDragCancel'](data)
        }
    }
}

export default Neo.setupClass(DragDrop);
