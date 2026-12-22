import DateUtil           from '../../../util/Date.mjs';
import DragProxyComponent from '../../../draggable/DragProxyComponent.mjs';
import DragZone           from '../../../draggable/DragZone.mjs';
import NeoArray           from '../../../util/Array.mjs';
import VDomUtil           from '../../../util/VDom.mjs';

const dayInMs = 86400000;

/**
 * @summary Moves a dragged event or bar of the month view to another day.
 *
 * An event keeps its start time and duration, a bar moves by whole days, and a cancelled drag changes nothing.
 * {@link Neo.calendar.view.month.plugin.DragDrop} creates it.
 * @class Neo.calendar.view.month.EventDragZone
 * @extends Neo.draggable.DragZone
 */
class EventDragZone extends DragZone {
    static config = {
        /**
         * @member {String} className='Neo.calendar.view.month.EventDragZone'
         * @protected
         */
        className: 'Neo.calendar.view.month.EventDragZone',
        /**
         * @member {Boolean} addDragProxyCls=false
         */
        addDragProxyCls: false,
        /**
         * The yyyy-mm-dd day on which the dragged bar got grabbed. Null for an event of a day cell and between drags.
         * @member {String|null} anchorDay=null
         * @protected
         */
        anchorDay: null,
        /**
         * Time in minutes
         * @member {Number} eventDuration=0
         */
        eventDuration: 0,
        /**
         * @member {Object|null} eventRecord=null
         */
        eventRecord: null,
        /**
         * @member {Boolean} moveHorizontal=false
         */
        moveHorizontal: false,
        /**
         * @member {Boolean} moveInMainThread=false
         */
        moveInMainThread: false,
        /**
         * @member {Boolean} moveVertical=false
         */
        moveVertical: false,
        /**
         * @member {Number} scrollFactorTop=3
         */
        scrollFactorTop: 3,
        /**
         * @member {Boolean} useProxyWrapper=false
         */
        useProxyWrapper: false
    }

    /**
     * @summary Adds the `neo-cursor-move` class to `document.body` when a month event drag starts.
     */
    addBodyCursorCls() {
        Neo.applyDeltas(this.windowId, {id: 'document.body', cls: {add: ['neo-cursor-move']}})
    }

    /**
     * @summary Moves the mounted drag proxy into the newly hovered `.neo-day` cell right below `.neo-day-number`.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetProxyParentId(value, oldValue) {
        if (value && oldValue !== undefined) {
            let me = this;

            if (me.dragProxy?.vdom.cn?.[0]?.id) {
                Neo.applyDeltas(me.windowId, {
                    action  : 'moveNode',
                    id      : me.dragProxy.id,
                    index   : 1,
                    parentId: value
                })
            }
        }
    }

    /**
     * @summary Clones the dragged month event node into a focused DragProxyComponent mounted inside the active `.neo-day` cell.
     * @param {Object} data
     * @param {Boolean} [createComponent=true]
     * @returns {Promise<Object|Neo.draggable.DragProxyComponent>}
     */
    async createDragProxy(data, createComponent=true) {
        let me        = this,
            component = Neo.getComponent(me.getDragElementRoot().id) || me.owner,
            vdom      = me.dragProxyConfig?.vdom,
            clone     = VDomUtil.clone(vdom ? vdom : me.dragElement);

        const config = {
            module          : DragProxyComponent,
            appName         : me.appName,
            moveInMainThread: me.moveInMainThread,
            parentId        : me.proxyParentId,
            windowId        : me.windowId,

            ...me.dragProxyConfig,

            vdom: me.useProxyWrapper ? {cn: [clone]} : clone
        };

        config.cls = config.cls || [];

        config.cls.push('neo-focus');

        if (component) {
            let theme = component.getTheme?.();

            theme && config.cls.push(theme)
        }

        if (clone.cls && !me.useProxyWrapper) {
            config.cls.push(...clone.cls)
        }

        if (me.addDragProxyCls) {
            NeoArray.add(config.cls, me.dragProxyCls)
        }

        if (createComponent) {
            return me.dragProxy = Neo.create(config)
        }

        return config
    }

    /**
     * @summary Commits the drop on the target `.neo-day` cell: an event of a day cell takes that day and keeps its start
     * time and duration, a bar record moves by the days between the grabbed day and that one. A `data.cancelled` drag
     * commits nothing and re-renders the month view from the unchanged record.
     * @param {Object} [data] The `drag:end` data, or `{cancelled: true}` for a cancelled drag
     */
    dragEnd(data) {
        let me              = this,
            {owner}         = me,
            proxyParentId   = me.proxyParentId,
            record          = me.eventRecord,
            targetDayResult = proxyParentId && owner?.vdom && VDomUtil.find(owner.vdom, proxyParentId),
            dayFlag         = targetDayResult?.vdom?.flag || (proxyParentId?.includes('__day__') ? proxyParentId.split('__day__')[1] : null),
            day, endDate, month, startDate, year;

        super.dragEnd(data);

        if (data?.cancelled) {
            me.removeBodyCursorCls();
            owner?.createContent()
        } else if (record && dayFlag) {
            if (owner.eventStore.isBarRecord(record)) {
                ({endDate, startDate} = me.getMovedBarDates(record, dayFlag))
            } else if (dayFlag === DateUtil.convertToyyyymmdd(owner.getEntryDay(record))) {
                // The entry can sit after a hidden start day: a drop on the entry's own day moves nothing
                ({endDate, startDate} = record)
            } else {
                [year, month, day] = dayFlag.split('-').map(Number);

                startDate = DateUtil.clone(record.startDate);
                startDate.setFullYear(year, month - 1, day);

                endDate = DateUtil.clone(startDate);
                endDate.setMinutes(endDate.getMinutes() + me.eventDuration);
            }

            // A drop back onto the starting day changes no field and fires no recordChange: the proxy teardown
            // still needs one restore pass. A moved drop re-renders through the store's recordChange listeners.
            if (+record.startDate === +startDate && +record.endDate === +endDate) owner?.createContent();

            record.set({endDate, startDate})
        }

        me.set({
            anchorDay    : null,
            eventDuration: 0,
            proxyParentId: null
        })
    }

    /**
     * @summary Updates `proxyParentId` when the pointer moves over a `.neo-day` cell in `data.targetPath`.
     * @param {Object} data
     */
    dragMove(data) {
        let me   = this,
            path = data.targetPath || [],
            i    = 0,
            len  = path.length;

        if (me.dragProxy) {
            for (; i < len; i++) {
                if (path[i].cls?.includes('neo-day')) {
                    me.proxyParentId = path[i].id;
                    break
                }
            }
        }
    }

    /**
     * @summary Syncs main-thread DragDrop configs, measures the dragged node, creates the proxy, and runs initial target
     * resolution. For a bar it also reads the day which got grabbed, and puts the proxy into that day cell.
     * @param {Object} data The `drag:start` data: `path[0]` is the dragged node, `path[1]` its day cell or bar track
     */
    async dragStart(data) {
        let me                = this,
            {eventRecord}     = me,
            isBar             = me.owner.eventStore.isBarRecord(eventRecord),
            parentId          = data.path[1].id,
            [, rects, styles] = await Promise.all([
                Neo.main.addon.DragDrop?.setConfigs({
                    appName : me.appName,
                    windowId: me.windowId,
                    ...me.getMainThreadConfigs()
                }),
                me.owner.getDomRect([me.getDragElementRoot().id, parentId]),
                isBar ? Neo.main.DomAccess.getComputedStyle?.({id: parentId, style: 'direction', windowId: me.windowId}) : null
            ]),
            eventDuration = (eventRecord.endDate - eventRecord.startDate) / 60 / 1000,
            rect          = rects?.[0] || me.getDragElementRect(data) || {height: 0, left: 0, top: 0, width: 0, x: 0, y: 0},
            offsetX       = data.clientX - rect.left,
            offsetY       = data.clientY - rect.top,
            anchorDay     = !isBar ? null : me.getAnchorDay({
                clientX  : data.clientX,
                isRtl    : styles?.direction === 'rtl',
                trackId  : parentId,
                trackRect: rects?.[1] || data.path[1].rect
            });

        me.set({
            anchorDay,
            dragElementRect: rect,
            eventDuration,
            offsetX,
            offsetY
        });

        // A bar hangs in the grid of its track, so its proxy goes into the day cell of the grabbed day instead
        if (anchorDay) {
            me.proxyParentId = `${me.owner.id}__day__${anchorDay}`
        }

        await me.createDragProxy(rect);

        me.fire('dragStart', {
            dragElementRect: rect,
            id             : me.id,
            offsetX,
            offsetY
        });

        me.dragMove(data)
    }

    /**
     * @summary Returns the day on which a bar got grabbed: the rendered day of its week row below the pointer, kept
     * inside the days which the bar covers in that row.
     * @param {Object}  data
     * @param {Number}  data.clientX   The horizontal pointer position at the drag start
     * @param {Boolean} data.isRtl     True when the row flows from right to left, which mirrors the day index
     * @param {String}  data.trackId   The id of the bar track
     * @param {Object}  data.trackRect The rect of the bar track, which is as wide as its week row. Without a measured
     * width the bar's first day in the row is the grabbed one.
     * @returns {String} The yyyy-mm-dd value of the day
     * @protected
     */
    getAnchorDay({clientX, isRtl, trackId, trackRect}) {
        let me                     = this,
            {owner}                = me,
            days                   = owner.getRenderedDays(VDomUtil.find(owner.vdom, trackId).parentNode),
            {endIndex, startIndex} = DateUtil.clipDaySpan(days, owner.eventStore.getBarSpan(me.eventRecord)),
            index                  = startIndex;

        if (trackRect?.width > 0) {
            index = Math.floor((clientX - trackRect.left) / (trackRect.width / days.length));

            if (isRtl) {
                index = days.length - 1 - index
            }
        }

        return days[Math.min(Math.max(index, startIndex), endIndex)]
    }

    /**
     * @summary Returns a bar record's dates moved by the days from the anchor day to the drop day. The move counts
     * calendar days rather than minutes, so the record keeps its clock times and days across a daylight-saving change.
     * @param {Neo.calendar.model.Event} record  The dragged bar record
     * @param {String}                   dayFlag The yyyy-mm-dd value of the day which received the drop
     * @returns {{endDate: Date, startDate: Date}} Clones of the record's dates, unchanged for a drop on the anchor day
     * @protected
     */
    getMovedBarDates(record, dayFlag) {
        // rounded, since a day with a daylight-saving change has 23 or 25 hours
        let deltaDays = Math.round((DateUtil.convertFromyyyymmdd(dayFlag) - DateUtil.convertFromyyyymmdd(this.anchorDay)) / dayInMs),
            endDate   = DateUtil.clone(record.endDate),
            startDate = DateUtil.clone(record.startDate);

        if (deltaDays) {
            endDate  .setDate(endDate  .getDate() + deltaDays);
            startDate.setDate(startDate.getDate() + deltaDays)
        }

        return {endDate, startDate}
    }

    /**
     * @summary Removes the `neo-cursor-move` class from `document.body` when a month event drag ends.
     */
    removeBodyCursorCls() {
        Neo.applyDeltas(this.windowId, {id: 'document.body', cls: {remove: ['neo-cursor-move']}})
    }
}

export default Neo.setupClass(EventDragZone);
