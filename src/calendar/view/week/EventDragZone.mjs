import DateUtil           from '../../../util/Date.mjs';
import DragProxyComponent from '../../../draggable/DragProxyComponent.mjs';
import DragZone           from '../../../draggable/DragZone.mjs';
import NeoArray           from '../../../util/Array.mjs';
import VDomUtil           from '../../../util/VDom.mjs';

/**
 * @summary Moves and resizes the timed events of the week and day views by dragging, in 15 minute steps.
 *
 * On drop it writes the new `startDate` and `endDate` to the record. A cancelled drag changes nothing.
 * {@link Neo.calendar.view.week.plugin.DragDrop} creates it.
 * @class Neo.calendar.view.week.EventDragZone
 * @extends Neo.draggable.DragZone
 */
class EventDragZone extends DragZone {
    static config = {
        /**
         * @member {String} className='Neo.calendar.view.week.EventDragZone'
         * @protected
         */
        className: 'Neo.calendar.view.week.EventDragZone',
        /**
         * @member {Boolean} addDragProxyCls=false
         */
        addDragProxyCls: false,
        /**
         * The yyyy-mm-dd day on which an all-day bar got grabbed. Null for a timed event and between drags.
         * @member {String|null} anchorDay=null
         * @protected
         */
        anchorDay: null,
        /**
         * @member {Boolean} enableResizingAcrossOppositeEdge=true
         */
        enableResizingAcrossOppositeEdge: true,
        /**
         * @member {Number} axisEndTime=0
         */
        axisEndTime: 0,
        /**
         * @member {Number} axisStartTime=0
         */
        axisStartTime: 0,
        /**
         * @member {Number} columnHeight=0
         */
        columnHeight: 0,
        /**
         * @member {Number} columnLeft=0
         */
        columnLeft: 0,
        /**
         * @member {Number} columnTop=0
         */
        columnTop: 0,
        /**
         * Width of one rendered day column for an all-day bar drag.
         * @member {Number} columnWidth=0
         * @protected
         */
        columnWidth: 0,
        /**
         * @member {Number|null} currentInterval=null
         */
        currentInterval: null,
        /**
         * The yyyy-mm-dd day below the pointer during an all-day bar drag.
         * @member {String|null} dropDay=null
         * @protected
         */
        dropDay: null,
        /**
         * time in minutes
         * @member {Number} eventDuration=0
         */
        eventDuration: 0,
        /**
         * @member {Object} eventRecord=null
         */
        eventRecord: null,
        /**
         * Internal flag.
         * If we resize across the opposite edge and then back, we need to update the related edge position once.
         * @member {Boolean} forceUpdate=false
         * @protected
         */
        forceUpdate: false,
        /**
         * Internal flag
         * @member {Boolean} hasOverflow=false
         * @protected
         */
        hasOverflow: false,
        /**
         * time in minutes
         * @member {Number} intervalSize=15
         */
        intervalSize: 15,
        /**
         * @member {Boolean} keepEndDate=false
         */
        keepEndDate: false,
        /**
         * @member {Boolean} keepStartDate=false
         */
        keepStartDate: false,
        /**
         * @member {Boolean} moveHorizontal=false
         */
        moveHorizontal: false,
        /**
         * @member {Boolean} moveInMainThread=false
         */
        moveInMainThread: false,
        /**
         * Internal flag.
         * @member {Date} newEndDate=null
         * @protected
         */
        newEndDate: null,
        /**
         * Internal flag.
         * @member {Date} newStartDate=null
         * @protected
         */
        newStartDate: null,
        /**
         * @member {Number} scrollFactorLeft=3
         */
        scrollFactorLeft: 3,
        /**
         * @member {Boolean} useProxyWrapper=false
         */
        useProxyWrapper: false
    }

    /**
     *
     */
    addBodyCursorCls() {
        Neo.applyDeltas(this.windowId, {id: 'document.body', cls: {add: ['neo-cursor-move']}})
    }

    /**
     * Resolves the 24:00 issue, where an event would end on the next day
     * @param {Date} date
     * @returns {Date}
     */
    adjustEndDate(date) {
        if (date.getHours() === 0 && date.getMinutes() === 0) {
            // if an event ends at 24:00, change it to 23:59 => otherwise the day increases by 1
            date.setMinutes(date.getMinutes() - 1)
        } else if (!(date.getHours() === 23 && date.getMinutes() === 59) && date.getMinutes() % this.intervalSize !== 0) {
            // otherwise switch non interval based values back
            date.setMinutes(date.getMinutes() + 1)
        }

        return date
    }

    /**
     * Triggered after the proxyParentId config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetProxyParentId(value, oldValue) {
        if (value && oldValue !== undefined) {
            let me = this;

            // check if the node did not get removed yet
            if (me.dragProxy?.vdom.cn[0].id) {
                Neo.applyDeltas(me.windowId, {
                    action  : 'moveNode',
                    id      : me.dragProxy.id,
                    index   : 0,
                    parentId: value
                })
            }
        }
    }

    /**
     * @param {Object} data
     * @param {Boolean} createComponent=true
     * @returns {Object|Neo.draggable.DragProxyComponent}
     */
    async createDragProxy(data, createComponent=true) {
        let me        = this,
            component = Neo.getComponent(me.getDragElementRoot().id) || me.owner,
            vdom      = me.dragProxyConfig?.vdom,
            clone     = VDomUtil.clone(vdom ? vdom : me.dragElement);

        if (clone.cn[2]) {
            clone.cn[2].removeDom = false
        }

        let config = {
            module          : DragProxyComponent,
            appName         : me.appName,
            moveInMainThread: me.moveInMainThread,
            parentId        : me.proxyParentId,
            windowId        : me.windowId,

            ...me.dragProxyConfig,

            vdom: me.useProxyWrapper ? {cn: [clone]} : clone // we want to override dragProxyConfig.vdom if needed
        };

        config.cls = config.cls || [];

        config.cls.push('neo-focus');

        if (component) {
            config.cls.push(component.getTheme())
        }

        if (clone.cls && !me.useProxyWrapper) {
            config.cls.push(...clone.cls)
        }

        if (me.addDragProxyCls) {
            NeoArray.add(config.cls, me.dragProxyCls)
        }

        Object.assign(config.style, {
            height: `${data.height}px`,
            left  : `${data.left - me.columnLeft}px`,
            top   : `${data.y - me.columnTop}px`,
            width : `${data.width}px`
        });

        if (createComponent) {
            return me.dragProxy = Neo.create(config)
        }

        return config
    }

    /**
     * @summary Commits an all-day bar moved by the calendar days from its grabbed day to its drop day. A cancelled drag
     * and a drop on the grabbed day restore the unchanged row without firing `recordChange`.
     * @param {Object} [data] The drag end data, or `{cancelled: true}` for a cancelled drag
     * @protected
     */
    dragBarEnd(data) {
        let me                   = this,
            {owner}              = me,
            record               = me.eventRecord,
            {anchorDay, dropDay} = me,
            endDate, startDate;

        super.dragEnd(data);

        if (data?.cancelled) {
            me.removeBodyCursorCls();
            owner.updateEvents()
        } else if (record && anchorDay && dropDay) {
            ({endDate, startDate} = owner.eventStore.getMovedBarDates(record, {fromDay: anchorDay, toDay: dropDay}));

            if (+record.startDate === +startDate && +record.endDate === +endDate) owner.updateEvents();

            record.set({endDate, startDate})
        }

        me.set({
            anchorDay    : null,
            columnWidth  : 0,
            dropDay      : null,
            moveVertical : true,
            proxyParentId: null
        })
    }

    /**
     * @summary Moves an all-day bar proxy by whole day columns inside its original lane and records the day below the
     * pointer. Vertical movement stays disabled, so the proxy cannot enter the time grid.
     * @param {Object} data The drag move data, whose `clientX` identifies the rendered day column
     * @protected
     */
    dragBarMove(data) {
        let me = this;

        if (me.dragProxy && me.columnWidth > 0) {
            let days        = me.owner.getColumnContainer().cn.filter(column => !column.removeDom).map(column => column.flag),
                index       = Math.floor((data.clientX - me.columnLeft) / me.columnWidth),
                anchorIndex = days.indexOf(me.anchorDay),
                left;

            index = Math.min(Math.max(index, 0), days.length - 1);
            me.dropDay = days[index];

            left = me.dragElementRect.left - me.columnLeft + (index - anchorIndex) * me.columnWidth;

            Neo.applyDeltas(me.windowId, {
                id   : me.dragProxy.id,
                style: {left: `${left}px`}
            })
        }
    }

    /**
     * @summary Measures an all-day bar and its lanes container, records the grabbed day, and opens a proxy which can
     * only move horizontally by rendered day columns.
     * @param {Object} data The `drag:start` data for the bar
     * @protected
     */
    async dragBarStart(data) {
        let me       = this,
            {owner}  = me,
            parentId = me.proxyParentId,
            rects;

        me.moveVertical = false;

        [, rects] = await Promise.all([
            Neo.main.addon.DragDrop?.setConfigs({
                appName : me.appName,
                windowId: me.windowId,
                ...me.getMainThreadConfigs()
            }),
            owner.getDomRect([me.getDragElementRoot().id, parentId])
        ]);

        let rect          = rects?.[0] || me.getDragElementRect(data),
            lanesRect     = rects?.[1] || data.path[1].rect,
            days          = owner.getColumnContainer().cn.filter(column => !column.removeDom),
            eventDuration = (me.eventRecord.endDate - me.eventRecord.startDate) / 60 / 1000,
            offsetX       = data.clientX - rect.left,
            offsetY       = data.clientY - rect.top;

        me.set({
            columnHeight   : lanesRect.height,
            columnLeft     : lanesRect.left,
            columnTop      : lanesRect.top,
            columnWidth    : lanesRect.width / days.length,
            dragElementRect: rect,
            eventDuration,
            offsetX,
            offsetY
        });

        me.anchorDay = me.getAnchorDay(data.clientX);
        me.dropDay   = me.anchorDay;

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
     * @summary Commits the dragged event's new start and end dates on drop, or skips the commit when `data.cancelled` is set and re-renders the week view from the unchanged record.
     * @param {Object} [data]
     */
    dragEnd(data) {
        let me = this;

        if (me.owner.eventStore.isBarRecord(me.eventRecord)) {
            me.dragBarEnd(data);
            return
        }

        super.dragEnd(data);

        let {owner} = me,
            record  = me.eventRecord,
            endDate, startDate;

        try {
            if (data?.cancelled) {
                me.removeBodyCursorCls();
                owner.updateEvents()
            } else {
                if (me.keepStartDate) {
                    endDate   = me.newEndDate || DateUtil.clone(record.endDate);
                    startDate = me.newStartDate || record.startDate
                } else {
                    let [year, month, day] = VDomUtil.find(owner.vdom, me.proxyParentId).vdom.flag.split('-').map(Number);
                    startDate = new Date(year, month - 1, day);
                    startDate.setHours(me.axisStartTime);
                    startDate.setMinutes(me.currentInterval * me.intervalSize);

                    if (me.keepEndDate) {
                        endDate   = me.newEndDate   || DateUtil.clone(record.endDate);
                        startDate = me.newStartDate || startDate
                    } else {
                        endDate = DateUtil.clone(startDate);
                        endDate.setMinutes(endDate.getMinutes() + me.eventDuration)
                    }
                }

                endDate = me.adjustEndDate(endDate);

                // A drop back onto the starting slot changes no field and fires no recordChange: the proxy teardown
                // still needs one restore pass. A moved drop re-renders through the store's recordChange listeners.
                if (+record.startDate === +startDate && +record.endDate === +endDate) owner.updateEvents();

                record.set({endDate, startDate})
            }
        } finally {
            Object.assign(me, {
                currentInterval: null,
                hasOverflow    : false,
                keepEndDate    : false,
                keepStartDate  : false,
                newEndDate     : null,
                newStartDate   : null,
                proxyParentId  : null
            })
        }
    }

    /**
     * @param {Object} data
     */
    dragMove(data) {
        let me = this;

        if (me.owner.eventStore.isBarRecord(me.eventRecord)) {
            me.dragBarMove(data);
            return
        }

        let {axisEndTime, axisStartTime, columnHeight, eventDuration, intervalSize, keepEndDate, keepStartDate, owner} = me,
            i                                                                                                          = 0,
            path                                                                                                       = data.targetPath,
            len                                                                                                        = path.length,
            record                                                                                                     = me.eventRecord,
            switchDirection                                                                                            = false,
            {timeAxis}                                                                                                 = owner,
            axisStartDate, currentInterval, deltas, duration, endDate, eventIntervals, height, intervalHeight,
            intervals, limitInterval, minimumEventIntervals, position, startDate, startInterval;

        if (me.dragProxy) {
            if (!keepEndDate && !keepStartDate) {
                for (; i < len; i++) {
                    if (path[i].cls.includes('neo-c-w-column')) {
                        me.proxyParentId = path[i].id;
                        break
                    }
                }
            }

            intervals      = (axisEndTime - axisStartTime) * 60 / intervalSize; // 15 minutes each
            intervalHeight = columnHeight / intervals;

            position = Math.min(columnHeight, data.clientY - me.offsetY - me.columnTop);

            currentInterval = Math.floor(position / intervalHeight);

            endDate   = DateUtil.clone(record.endDate);
            startDate = DateUtil.clone(record.startDate);

            // An end at midnight closes the day before, as adjustEndDate() writes it: a resize edits that day
            endDate.getHours() === 0 && endDate.getMinutes() === 0 && endDate.setMinutes(-1);

            // events can have a smaller start time than the axis min value.
            // resizing via the north handle needs to adjust the duration to honor this.
            if (keepEndDate) {
                if (axisStartTime > startDate.getHours()) {
                    startDate.setHours(axisStartTime);
                    startDate.setMinutes(0);

                    eventDuration = (endDate - startDate) / 60 / 1000 // duration in minutes
                }
            }

            // events can have a bigger end time than the axis max value.
            // resizing via the south handle needs to adjust the duration to honor this.
            if (keepStartDate) {
                if (axisEndTime < endDate.getHours()) {
                    endDate.setHours(axisEndTime);
                    endDate.setMinutes(0);

                    eventDuration = (endDate - startDate) / 60 / 1000 // duration in minutes
                }
            }

            if (!keepEndDate) {
                // events must not end after the last visible interval
                currentInterval = Math.min(currentInterval, intervals - (eventDuration / intervalSize))
            }

            deltas = [{
                id   : me.dragProxy.id,
                style: {}
            }];

            if (keepEndDate || keepStartDate) {
                axisStartDate = DateUtil.clone(record.startDate);
                axisStartDate.setHours(axisStartTime);
                axisStartDate.setMinutes(0);

                minimumEventIntervals = owner.minimumEventDuration / intervalSize;
                startInterval         = (record.startDate - axisStartDate) / intervalSize / 60 / 1000;

                if (keepEndDate) {
                    limitInterval = startInterval + (eventDuration / intervalSize);

                    if (me.enableResizingAcrossOppositeEdge) {
                        if (me.forceUpdate && currentInterval > limitInterval -minimumEventIntervals && currentInterval < limitInterval + minimumEventIntervals) {
                            // when we resize back to the original direction, keep the min interval until we snap back
                            return
                        } else if (currentInterval >= limitInterval + minimumEventIntervals) {
                            switchDirection = true;
                            me.forceUpdate  = true;

                            endDate.setHours(axisStartTime);
                            endDate.setMinutes(currentInterval * intervalSize);
                            endDate = me.adjustEndDate(endDate);

                            me.newEndDate = endDate;

                            startDate.setHours(axisStartTime);
                            startDate.setMinutes(limitInterval * intervalSize);

                            me.newStartDate = startDate;

                            duration = (endDate - startDate) / 60 / 60 / 1000; // duration in hours
                            deltas[0].style.top = `calc(${limitInterval * intervalHeight / columnHeight * 100}% + 1px)`
                        } else {
                            me.forceUpdate  = false;
                            me.newStartDate = null
                        }
                    }

                    if (!switchDirection) {
                        currentInterval = Math.min(currentInterval, limitInterval - minimumEventIntervals)
                    }

                } else if (keepStartDate) {
                    limitInterval = startInterval - (eventDuration / intervalSize);

                    if (me.enableResizingAcrossOppositeEdge) {
                        // events must not start before the first visible interval
                        currentInterval = Math.max(-(eventDuration / intervalSize), currentInterval);

                        if (currentInterval <= limitInterval - minimumEventIntervals) {
                            switchDirection = true;
                            me.forceUpdate  = true;

                            endDate.setHours(axisStartTime);
                            endDate.setMinutes(eventDuration + limitInterval * intervalSize);
                            endDate = me.adjustEndDate(endDate);

                            me.newEndDate = endDate;

                            startDate.setHours(axisStartTime);
                            startDate.setMinutes(eventDuration + currentInterval * intervalSize);

                            me.newStartDate = startDate;

                            duration = (endDate - startDate) / 60 / 60 / 1000; // duration in hours

                            position = (eventDuration / intervalSize + currentInterval) * intervalHeight; // snap to valid intervals
                            position = position / columnHeight * 100;

                            deltas[0].style.top = `calc(${position}% + 1px)`
                        } else if (me.forceUpdate && currentInterval < limitInterval + minimumEventIntervals) {
                            // when we resize back to the original direction, keep the min interval until we snap back
                            return
                        } else if (me.forceUpdate && currentInterval >= limitInterval + minimumEventIntervals) {
                            if (me.currentInterval !== currentInterval) {
                                me.forceUpdate  = false;
                                me.newStartDate = null;
                                deltas[0].style.top = `calc(${startInterval * intervalHeight / columnHeight * 100}% + 1px)`
                            }
                        }
                    }

                    if (!switchDirection) {
                        currentInterval = Math.max(currentInterval, limitInterval + minimumEventIntervals)
                    }
                }
            }

            if (!keepStartDate) {
                // events must not start before the first visible interval
                currentInterval = Math.max(0, currentInterval)
            }

            if (me.currentInterval !== currentInterval) {
                if (!switchDirection) {
                    if (!keepEndDate) {
                        endDate.setHours(axisStartTime);
                        endDate.setMinutes(eventDuration + currentInterval * intervalSize)
                    }

                    if (keepStartDate) {
                        me.newEndDate = endDate;
                        duration = (endDate - record.startDate) / 60 / 60 / 1000 // duration in hours
                    } else {
                        startDate.setHours(axisStartTime);
                        startDate.setMinutes(currentInterval * intervalSize);

                        position = currentInterval * intervalHeight; // snap to valid intervals
                        position = position / columnHeight * 100;

                        deltas[0].style.top = `calc(${position}% + 1px)`
                    }

                    if (keepEndDate) {
                        duration = (record.endDate - startDate) / 60 / 60 / 1000 // duration in hours
                    }
                }

                endDate = me.adjustEndDate(endDate);

                deltas.push({
                    id         : me.dragProxy.vdom.cn[2].id,
                    textContent: owner.intlFormat_time.format(endDate)
                });

                if (keepEndDate || keepStartDate) {
                    height = Math.round(duration / (axisEndTime - axisStartTime) * 100 * 1000) / 1000;
                    deltas[0].style.height = `calc(${height}% - 2px)`
                }

                deltas.push({
                    id         : me.dragProxy.vdom.cn[0].id,
                    textContent: owner.intlFormat_time.format(startDate)
                });

                // check if the node got added yet
                if (me.dragProxy.vdom.cn[0].id) {
                    eventIntervals = (duration && duration * 60 || eventDuration) / timeAxis.interval;

                    if (eventIntervals <= 2) {
                        if (timeAxis.rowHeight / eventIntervals < 25 && !me.hasOverflow) {
                            deltas.push({
                                id : me.dragProxy.id,
                                cls: {add: ['neo-overflow']}
                            });

                            me.hasOverflow = true
                        }
                    } else if (me.hasOverflow) {
                        deltas.push({
                            id : me.dragProxy.id,
                            cls: {remove: ['neo-overflow']}
                        });

                        me.hasOverflow = false
                    }

                    Neo.applyDeltas(me.windowId, deltas)
                }
            }

            me.currentInterval = currentInterval
        }
    }

    /**
     * @summary Syncs main-thread DragDrop scrollContainer configs, measures event/column geometry, and opens the drag proxy.
     * @param {Object} data
     */
    async dragStart(data) {
        let me = this;

        if (me.owner.eventStore.isBarRecord(me.eventRecord)) {
            return me.dragBarStart(data)
        }

        me.moveVertical = true;

        let [, rects] = await Promise.all([
                Neo.main.addon.DragDrop?.setConfigs({
                    appName : me.appName,
                    windowId: me.windowId,
                    ...me.getMainThreadConfigs()
                }),
                me.owner.getDomRect([me.getDragElementRoot().id, me.proxyParentId])
            ]),
            eventDuration = (me.eventRecord.endDate - me.eventRecord.startDate) / 60 / 1000,
            offsetX       = data.clientX - rects[0].left,
            offsetY       = data.clientY - rects[0].top;

        Object.assign(me, {
            columnHeight   : rects[1].height,
            columnLeft     : rects[1].left,
            columnTop      : rects[1].top,
            dragElementRect: rects[0],
            eventDuration  : Math.round(eventDuration / me.intervalSize) * me.intervalSize,
            offsetX,
            offsetY
        });

        await me.createDragProxy(rects[0]);

        me.fire('dragStart', {
            dragElementRect: rects[0],
            id             : me.id,
            offsetX,
            offsetY
        });

        me.dragMove(data)
    }

    /**
     * @summary Returns the rendered day on which an all-day bar got grabbed, kept inside the days which the bar covers.
     * @param {Number} clientX The horizontal pointer position at drag start
     * @returns {String} The yyyy-mm-dd value of the grabbed day
     * @protected
     */
    getAnchorDay(clientX) {
        let me                     = this,
            {owner}                = me,
            days                   = owner.getColumnContainer().cn.filter(column => !column.removeDom).map(column => column.flag),
            {endIndex, startIndex} = DateUtil.clipDaySpan(days, owner.eventStore.getBarSpan(me.eventRecord)),
            index                  = startIndex;

        if (me.columnWidth > 0) {
            index = Math.floor((clientX - me.columnLeft) / me.columnWidth)
        }

        return days[Math.min(Math.max(index, startIndex), endIndex)]
    }

    /**
     *
     */
    removeBodyCursorCls() {
        Neo.applyDeltas(this.windowId, {id: 'document.body', cls: {remove: ['neo-cursor-move']}})
    }
}

/**
 * Fires after the drag proxy was created for a timed event or an all-day bar, before the initial drag movement is
 * processed.
 * @event dragStart
 * @param {Object} data
 * @param {Object} data.dragElementRect The bounding rectangle of the dragged event element
 * @param {String} data.id              The id of this drag zone
 * @param {Number} data.offsetX         The horizontal pointer offset inside the dragged element
 * @param {Number} data.offsetY         The vertical pointer offset inside the dragged element
 */

export default Neo.setupClass(EventDragZone);
