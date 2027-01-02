import {setup} from '../../setup.mjs';

const appName = 'CalendarMonthViewTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';
import CalendarsStore     from '../../../../src/calendar/store/Calendars.mjs';
import EditEventContainer from '../../../../src/calendar/view/EditEventContainer.mjs';
import EventsStore        from '../../../../src/calendar/store/Events.mjs';
import MonthComponent     from '../../../../src/calendar/view/month/Component.mjs';
import MonthDragDrop      from '../../../../src/calendar/view/month/plugin/DragDrop.mjs';
import MonthEventDragZone from '../../../../src/calendar/view/month/EventDragZone.mjs';
import MainContainer      from '../../../../src/calendar/view/MainContainer.mjs';
import StateProvider      from '../../../../src/state/Provider.mjs';
import DateUtil           from '../../../../src/util/Date.mjs';
import VDomUtil           from '../../../../src/util/VDom.mjs';

/**
 * @summary Unit tests for Neo.calendar.view.month.Component#updateHeaderHeight and MainContainer#afterSetBaseFontSize
 */
test.describe('Neo.calendar.view.month.Component headerHeight lifecycle', () => {
    let originalGetBoundingClientRect,
        originalScrollTo;

    test.beforeEach(() => {
        originalGetBoundingClientRect = Neo.main.DomAccess.getBoundingClientRect;
        originalScrollTo              = Neo.main.DomAccess.scrollTo;
    });

    test.afterEach(() => {
        Neo.main.DomAccess.getBoundingClientRect = originalGetBoundingClientRect;
        Neo.main.DomAccess.scrollTo              = originalScrollTo;
    });

    test('updateHeaderHeight measures header height in px and scrolls only when scrollTo is true', async () => {
        let measuredHeaderHeight  = 45,
            scrollContainerHeight = 645,
            scrollCalls           = [];

        Neo.main.DomAccess.getBoundingClientRect = async ({id}) => {
            return id.map((nodeId, index) => ({
                width : 800,
                height: index === 0 ? scrollContainerHeight : measuredHeaderHeight,
                x     : 0,
                y     : 0
            }));
        };

        Neo.main.DomAccess.scrollTo = async (data) => {
            scrollCalls.push(data);
        };

        const component = Neo.create(MonthComponent, {
            appName,
            calendarStore: Neo.create(CalendarsStore),
            currentDate  : new Date(2026, 3, 15),
            eventStore   : Neo.create(EventsStore)
        });

        component.timeout = () => Promise.resolve();

        let lastHeaderPromise;
        const origUpdateHeaderHeight = component.updateHeaderHeight.bind(component);
        component.updateHeaderHeight = (scrollTo) => {
            lastHeaderPromise = origUpdateHeaderHeight(scrollTo);
            return lastHeaderPromise;
        };

        await component.initVnode();
        component.mounted = true;

        await lastHeaderPromise;

        expect(component.headerHeight).toBe(45);
        expect(scrollCalls.length).toBe(1);
        expect(scrollCalls[0]).toEqual({
            direction: 'top',
            id       : component.vdom.cn[1].id,
            value    : 600,
            windowId : component.windowId
        });

        // Simulate a baseFontSize change calling updateHeaderHeight(false)
        measuredHeaderHeight = 60;
        await component.updateHeaderHeight();

        expect(component.headerHeight).toBe(60);
        expect(scrollCalls.length).toBe(1);

        // Simulate currentDate change while mounted -> scrollTo=true
        measuredHeaderHeight = 54;
        component.currentDate = new Date(2026, 4, 15);
        await lastHeaderPromise;

        expect(component.headerHeight).toBe(54);
        expect(scrollCalls.length).toBe(2);
        expect(scrollCalls[1].value).toBe(645 - 54);

        component.destroy();
    });

    test('MainContainer#afterSetBaseFontSize updates style.fontSize and refreshes mounted monthComponent.headerHeight', async () => {
        let updateHeaderHeightCalls = [];

        const mockMonthComponent = {
            mounted           : true,
            updateHeaderHeight: (scrollTo = false) => {
                updateHeaderHeightCalls.push(scrollTo);
            }
        };

        const harness = {
            monthComponent: mockMonthComponent,
            style         : {}
        };

        MainContainer.prototype.afterSetBaseFontSize.call(harness, '16', '14');

        expect(harness.style).toEqual({fontSize: '16px'});
        expect(updateHeaderHeightCalls).toEqual([false]);

        // Unmounted monthComponent should not trigger updateHeaderHeight
        mockMonthComponent.mounted = false;
        MainContainer.prototype.afterSetBaseFontSize.call(harness, '18', '16');

        expect(harness.style).toEqual({fontSize: '18px'});
        expect(updateHeaderHeightCalls).toEqual([false]);
    });

    test('onWheel downward and upward boundary crossings shift 6 weeks and compensate scrollTop via scrollTo', async () => {
        let measuredHeaderHeight  = 45,
            scrollContainerHeight = 645,
            removedBlockHeight    = 624,
            scrollCalls           = [];

        Neo.main.DomAccess.getBoundingClientRect = async ({id}) => {
            if (Array.isArray(id) && id.every(nodeId => String(nodeId).includes('__week__'))) {
                return [
                    {width: 800, height: 100, top: 100, x: 0, y: 100},
                    {width: 800, height: 100, top: 100 + removedBlockHeight, x: 0, y: 100 + removedBlockHeight}
                ];
            }

            return id.map((nodeId, index) => ({
                width : 800,
                height: index === 0 ? scrollContainerHeight : measuredHeaderHeight,
                x     : 0,
                y     : 0
            }));
        };

        Neo.main.DomAccess.scrollTo = async (data) => {
            scrollCalls.push(data);
        };

        const component = Neo.create(MonthComponent, {
            appName,
            calendarStore: Neo.create(CalendarsStore),
            currentDate  : new Date(2027, 1, 1),
            eventStore   : Neo.create(EventsStore),
            weekStartDay : 0
        });

        component.timeout = () => Promise.resolve();

        let lastHeaderPromise;
        const origUpdateHeaderHeight = component.updateHeaderHeight.bind(component);
        component.updateHeaderHeight = (scrollTo) => {
            lastHeaderPromise = origUpdateHeaderHeight(scrollTo);
            return lastHeaderPromise;
        };

        await component.initVnode();
        component.mounted = true;
        await lastHeaderPromise;

        const getWeekFlags = () => component.vdom.cn[1].cn
            .filter(node => node.cls.includes('neo-week'))
            .map(node => node.flag);

        const initialWeeks = getWeekFlags();
        expect(initialWeeks.length).toBe(18);
        expect(scrollCalls.length).toBe(1);

        let lastPromiseUpdate;
        const origPromiseUpdate = component.promiseUpdate.bind(component);
        component.promiseUpdate = (...args) => {
            lastPromiseUpdate = origPromiseUpdate(...args);
            return lastPromiseUpdate;
        };

        component.onWheel({
            clientHeight: 645,
            deltaX      : 0,
            deltaY      : 40,
            scrollTop   : 1180
        });

        await lastPromiseUpdate;
        await Promise.resolve();

        const afterDownWeeks = getWeekFlags();
        expect(afterDownWeeks.length).toBe(18);
        expect(afterDownWeeks.slice(0, 12)).toEqual(initialWeeks.slice(6, 18));

        // the six weeks after the last row, whatever the timezone (a month's first day flags its week)
        expect(afterDownWeeks.slice(12)).toEqual(['2027-05-01', '2027-05-02', '2027-05-09', '2027-05-16', '2027-05-23', '2027-06-01']);
        expect(scrollCalls.length).toBe(2);
        expect(scrollCalls[1]).toEqual({
            direction: 'top',
            id       : component.vdom.cn[1].id,
            value    : 1180 - removedBlockHeight,
            windowId : component.windowId
        });

        component.onWheel({
            clientHeight: 645,
            deltaX      : 0,
            deltaY      : -40,
            scrollTop   : 20
        });

        await lastPromiseUpdate;

        const afterUpWeeks = getWeekFlags();
        expect(afterUpWeeks.length).toBe(18);
        expect(afterUpWeeks).toEqual(initialWeeks);
        expect(scrollCalls.length).toBe(3);
        expect(scrollCalls[2]).toEqual({
            direction: 'top',
            id       : component.vdom.cn[1].id,
            value    : 600,
            windowId : component.windowId
        });

        clearTimeout(component.scrollTaskId);
        component.destroy();
    });

    test('onWheel pages contiguous weeks for every week start day, in both directions', async () => {
        Neo.main.DomAccess.getBoundingClientRect = async ({id}) => Array.isArray(id)
            ? id.map((nodeId, index) => ({width: 800, height: 100, top: 100 + index * 624, x: 0, y: 0}))
            : {width: 800, height: 645, x: 0, y: 0};
        Neo.main.DomAccess.scrollTo = async () => {};

        for (let weekStartDay = 0; weekStartDay < 7; weekStartDay++) {
            const component = Neo.create(MonthComponent, {
                appName,
                calendarStore: Neo.create(CalendarsStore),
                currentDate  : new Date(2025, 1, 1),
                eventStore   : Neo.create(EventsStore),
                weekStartDay
            });

            component.timeout = () => Promise.resolve();

            await component.initVnode();
            component.mounted = true;

            // the first day cell holds the week start: a row's own flag is the first of a month when the week has one
            const expectContiguous = label => {
                const starts = component.vdom.cn[1].cn
                    .filter(node => node.cls.includes('neo-week'))
                    .map(node => node.cn[0].flag);

                starts.slice(1).forEach((start, index) => {
                    const [year, month, day] = starts[index].split('-').map(Number);

                    expect(start, `weekStartDay ${weekStartDay}, ${label}, row ${index + 1}`)
                        .toBe(DateUtil.convertToyyyymmdd(new Date(year, month - 1, day + 7)))
                })
            };

            for (const [label, deltaY, scrollTop] of [['down 1', 40, 2000], ['down 2', 40, 2000], ['up 1', -40, 0], ['up 2', -40, 0]]) {
                const firstRow = component.vdom.cn[1].cn.find(node => node.cls.includes('neo-week')).id;

                component.onWheel({clientHeight: 645, deltaX: 0, deltaY, scrollTop});
                await component.promiseUpdate();

                expect(component.vdom.cn[1].cn.find(node => node.cls.includes('neo-week')).id, `${label} pages`).not.toBe(firstRow);
                expectContiguous(label)
            }

            clearTimeout(component.scrollTaskId);
            component.destroy()
        }
    });

    test('onWheelEnd updates header date from closest visible week row and smoothly snaps scroll position', async () => {
        let scrollCalls = [],
            rowTops     = null;

        Neo.main.DomAccess.getBoundingClientRect = async ({id}) => {
            if (Array.isArray(id) && id.length === 2) {
                return [
                    {width: 800, height: 645, x: 0, y: 0, top: 0},
                    {width: 800, height: 45,  x: 0, y: 0, top: 0}
                ];
            }

            if (Array.isArray(id) && rowTops) {
                return [
                    {width: 800, height: 645, x: 0, y: 0, top: 0},
                    ...rowTops.map(top => ({width: 800, height: 100, x: 0, y: top, top}))
                ];
            }

            return id.map(() => ({width: 800, height: 100, x: 0, y: 0}));
        };

        Neo.main.DomAccess.scrollTo = async (data) => {
            scrollCalls.push(data);
        };

        const component = Neo.create(MonthComponent, {
            appName,
            calendarStore: Neo.create(CalendarsStore),
            currentDate  : new Date(2026, 4, 15), // May 2026
            eventStore   : Neo.create(EventsStore),
            locale       : 'en-US'
        });

        component.timeout = () => Promise.resolve();
        await component.initVnode();
        component.mounted = true;
        await component.updateHeaderHeight(true);

        scrollCalls = [];

        // 1. Live DOM rect measurement path (with variable-height tall week at index 2 = 130px):
        // Simulate scroll settled near week 6 (May 2026 start week, cumulative offset 630px, currently at top = 53px vs visibleTop = 45px)
        const heights = Array.from({length: 18}, (_, i) => i === 2 ? 130 : 100);
        const offsets = [];
        let   acc     = 0;
        for (const h of heights) {
            offsets.push(acc);
            acc += h;
        }
        const currentScrollTop = 622; // 8px before week 6's offset (630px)
        rowTops = offsets.map(off => 45 + off - currentScrollTop);

        component.isScrolling = true;
        component.vdom.cn[1].cls.push('neo-is-scrolling');
        component.vdom.cn[0].cn[0].style.opacity = 0;

        await component.onWheelEnd();

        expect(component.isScrolling).toBe(false);
        expect(component.vdom.cn[1].cls).not.toContain('neo-is-scrolling');
        expect(component.vdom.cn[0].cn[0].style.opacity).toBe(1);
        expect(component.vdom.cn[0].cn[0].cn[0].text).toBe('May');
        expect(component.vdom.cn[0].cn[0].cn[1].text).toBe(' 2026');
        expect(scrollCalls.length).toBe(1);
        expect(scrollCalls[0]).toEqual({
            behavior : 'smooth',
            direction: 'top',
            id       : component.vdom.cn[1].id,
            value    : 630,
            windowId : component.windowId
        });

        // 2. Fallback wheelData path: scrolled up into April 2026 (closest row index 3 -> scrollTop 320px with rowHeight 100px)
        rowTops     = null;
        scrollCalls = [];

        await component.onWheelEnd({clientHeight: 645, scrollTop: 320});

        expect(component.vdom.cn[0].cn[0].cn[0].text).toBe('Apr');
        expect(component.vdom.cn[0].cn[0].cn[1].text).toBe(' 2026');
        expect(scrollCalls.length).toBe(1);
        expect(scrollCalls[0]).toEqual({
            behavior : 'smooth',
            direction: 'top',
            id       : component.vdom.cn[1].id,
            value    : 300,
            windowId : component.windowId
        });

        // 3. Fallback wheelData path: scrolled down into June 2026 (closest row index 11 -> scrollTop 1080px with rowHeight 100px)
        scrollCalls = [];

        await component.onWheelEnd({clientHeight: 645, scrollTop: 1080});

        expect(component.vdom.cn[0].cn[0].cn[0].text).toBe('Jun');
        expect(component.vdom.cn[0].cn[0].cn[1].text).toBe(' 2026');
        expect(scrollCalls.length).toBe(1);
        expect(scrollCalls[0]).toEqual({
            behavior : 'smooth',
            direction: 'top',
            id       : component.vdom.cn[1].id,
            value    : 1100,
            windowId : component.windowId
        });

        component.destroy();
    });

    test('EventDragZone and DragDrop plugin move events into different days while preserving local start time and duration (#2334)', async () => {
        const appliedDeltas       = [],
              originalApplyDeltas = Neo.applyDeltas,
              originalDragDrop    = Neo.main.addon.DragDrop;

        Neo.applyDeltas = async (windowId, deltas) => {
            appliedDeltas.push(deltas);
        };

        Neo.main.addon.DragDrop = {
            registerZone       : async () => {},
            setConfigs         : async () => ({boundaryContainerRect: {height: 600, left: 0, top: 0, width: 800}}),
            setDragProxyElement: async () => {},
            unregisterZone     : async () => {}
        };

        Neo.main.DomAccess.getBoundingClientRect = async ({id}) => {
            return id.map(() => ({width: 120, height: 22, left: 10, top: 20, x: 10, y: 20}));
        };

        Neo.main.DomAccess.scrollTo = async () => {};

        try {
            const calendarStore = Neo.create(CalendarsStore, {
                data: [{
                    active: true,
                    color : 'blue',
                    id    : 1,
                    name  : 'Work'
                }]
            });

            const eventStore = Neo.create(EventsStore, {
                data: [{
                    calendarId: 1,
                    endDate   : new Date(2026, 4, 12, 11, 0, 0),
                    id        : 101,
                    startDate : new Date(2026, 4, 12, 9, 30, 0),
                    title     : 'Design Review'
                }, {
                    calendarId: 1,
                    endDate   : new Date(2026, 4, 14, 15, 0, 0),
                    id        : 102,
                    startDate : new Date(2026, 4, 14, 14, 0, 0),
                    title     : 'Sprint Sync'
                }]
            });

            const component = Neo.create(MonthComponent, {
                appName,
                calendarStore,
                currentDate: new Date(2026, 4, 15),
                enableDrag : true,
                eventStore,
                plugins    : [{module: MonthDragDrop, appName}]
            });

            component.timeout = () => Promise.resolve();
            await component.initVnode();
            component.mounted = true;

            const plugin        = component.getPlugin('calendar-month-dragdrop'),
                  sourceDayId   = `${component.id}__day__2026-05-12`,
                  targetDayId   = `${component.id}__day__2026-05-15`,
                  eventNodeId   = `${component.id}__101`,
                  sourceDayVdom = VDomUtil.find(component.vdom, sourceDayId).vdom,
                  targetDayVdom = VDomUtil.find(component.vdom, targetDayId).vdom,
                  eventVdom     = VDomUtil.find(component.vdom, eventNodeId).vdom;

            expect(plugin).toBeInstanceOf(MonthDragDrop);
            expect(component.getScrollContainer().flag).toBe('neo-c-m-scrollcontainer');
            expect(eventVdom.cls).toContain('neo-draggable');
            expect(sourceDayVdom.flag).toBe('2026-05-12');
            expect(targetDayVdom.flag).toBe('2026-05-15');
            expect(sourceDayVdom.cn.some(node => node.id === eventNodeId)).toBe(true);
            expect(targetDayVdom.cn.some(node => node.id === eventNodeId)).toBe(false);

            const dragStartData = {
                clientX: 25,
                clientY: 30,
                path   : [
                    {id: eventNodeId, cls: ['neo-event', 'neo-draggable', 'neo-blue'], rect: {width: 120, height: 22, left: 10, top: 20, x: 10, y: 20}},
                    {id: sourceDayId, cls: ['neo-day'],                                rect: {width: 120, height: 100, left: 10, top: 0, x: 10, y: 0}}
                ],
                targetPath: [
                    {id: eventNodeId, cls: ['neo-event', 'neo-draggable', 'neo-blue']},
                    {id: sourceDayId, cls: ['neo-day']}
                ]
            };

            await plugin.onEventDragStart(dragStartData);

            const {eventDragZone} = component;
            expect(eventDragZone).toBeInstanceOf(MonthEventDragZone);
            expect(plugin.isDragging).toBe(true);
            expect(eventDragZone.dragProxy).toBeTruthy();
            expect(eventDragZone.proxyParentId).toBe(sourceDayId);
            expect(eventDragZone.eventDuration).toBe(90);

            // Move pointer over 2026-05-15 day cell
            plugin.onEventDragMove({
                clientX   : 380,
                clientY   : 30,
                targetPath: [
                    {id: `${component.id}__day_number__2026-05-15`, cls: ['neo-day-number']},
                    {id: targetDayId,                               cls: ['neo-day']}
                ]
            });

            expect(eventDragZone.proxyParentId).toBe(targetDayId);
            expect(appliedDeltas.some(delta =>
                !Array.isArray(delta) &&
                delta.action === 'moveNode' &&
                delta.parentId === targetDayId &&
                delta.index === undefined
            )).toBe(true);

            // End drag -> commits new date (2026-05-15) while preserving 09:30 -> 11:00 local time and resorts store
            const recordChanges = [];
            eventStore.on('recordChange', data => recordChanges.push(data));

            plugin.onEventDragEnd({});

            // The commit fires recordChange with the dragged fields, for subscribers and state bindings alike
            expect(recordChanges).toHaveLength(1);
            expect(recordChanges[0].fields.map(field => field.name)).toEqual(['endDate', 'startDate']);
            expect(recordChanges[0].record).toBe(eventStore.get(101));

            const movedRecord = eventStore.get(101);
            expect(plugin.isDragging).toBe(false);
            expect(movedRecord.startDate.getFullYear()).toBe(2026);
            expect(movedRecord.startDate.getMonth()).toBe(4);
            expect(movedRecord.startDate.getDate()).toBe(15);
            expect(movedRecord.startDate.getHours()).toBe(9);
            expect(movedRecord.startDate.getMinutes()).toBe(30);

            expect(movedRecord.endDate.getFullYear()).toBe(2026);
            expect(movedRecord.endDate.getMonth()).toBe(4);
            expect(movedRecord.endDate.getDate()).toBe(15);
            expect(movedRecord.endDate.getHours()).toBe(11);
            expect(movedRecord.endDate.getMinutes()).toBe(0);

            // Store was resorted: 102 (May 14) now precedes 101 (May 15)
            expect(eventStore.getAt(0).id).toBe(102);
            expect(eventStore.getAt(1).id).toBe(101);

            // Month VDOM was refreshed with event 101 under 2026-05-15 instead of 2026-05-12
            const refreshedSourceDay = VDomUtil.find(component.vdom, sourceDayId).vdom,
                  refreshedTargetDay = VDomUtil.find(component.vdom, targetDayId).vdom;

            expect(refreshedSourceDay.cn.some(node => node.id === eventNodeId)).toBe(false);
            expect(refreshedTargetDay.cn.some(node => node.id === eventNodeId)).toBe(true);

            // Dropping back onto the starting day changes no field and fires no recordChange,
            // yet the view still restores itself after the proxy teardown
            recordChanges.length = 0;

            const createContentCalls = {count: 0},
                  origCreateContent  = component.createContent.bind(component),
                  updateEventsCalls  = {count: 0},
                  origUpdateEvents   = component.updateEvents.bind(component);

            component.createContent = (...args) => {createContentCalls.count++; return origCreateContent(...args)};
            component.updateEvents  = (...args) => {updateEventsCalls.count++; return origUpdateEvents(...args)};

            await plugin.onEventDragStart({
                clientX: 25,
                clientY: 30,
                path   : [
                    {id: eventNodeId, cls: ['neo-event', 'neo-draggable', 'neo-blue'], rect: {width: 120, height: 22, left: 10, top: 20, x: 10, y: 20}},
                    {id: targetDayId, cls: ['neo-day'],                                rect: {width: 120, height: 100, left: 10, top: 0, x: 10, y: 0}}
                ],
                targetPath: [
                    {id: eventNodeId, cls: ['neo-event', 'neo-draggable', 'neo-blue']},
                    {id: targetDayId, cls: ['neo-day']}
                ]
            });
            plugin.onEventDragEnd({});

            expect(recordChanges).toEqual([]);
            expect(createContentCalls.count).toBe(0);
            expect(updateEventsCalls.count).toBe(1);

            // A platform-cancelled (`drag:cancel`) or Escape-cancelled month drag resets `plugin.isDragging`,
            // tears down the proxy, and leaves `eventRecord` untouched
            const DomEvent          = (await import('../../../../src/manager/DomEvent.mjs')).default,
                  beforeCancelStart = +eventStore.get(101).startDate,
                  monthEventPath    = [
                      {id: eventNodeId, cls: ['neo-event', 'neo-draggable', 'neo-blue'], rect: {width: 120, height: 22, left: 10, top: 20, x: 10, y: 20}},
                      {id: targetDayId, cls: ['neo-day'],                                rect: {width: 120, height: 100, left: 10, top: 0, x: 10, y: 0}},
                      {id: component.id, cls: ['neo-calendar-monthcomponent']}
                  ];

            DomEvent.fire({
                data     : {clientX: 25, clientY: 30, path: monthEventPath, targetPath: monthEventPath},
                eventName: 'drag:start',
                windowId : component.windowId
            });
            await expect.poll(() => Boolean(eventDragZone.dragProxy), {interval: 5, timeout: 500}).toBe(true);

            expect(plugin.isDragging).toBe(true);
            plugin.onEventDragMove({
                clientX   : 25,
                clientY   : 30,
                targetPath: [{id: sourceDayId, cls: ['neo-day']}]
            });
            expect(eventDragZone.proxyParentId).toBe(sourceDayId);

            DomEvent.fire({
                data     : {dragZoneId: eventDragZone.id, path: monthEventPath, targetPath: monthEventPath},
                eventName: 'drag:cancel',
                windowId : component.windowId
            });

            expect(plugin.isDragging, 'month drag:cancel resets plugin.isDragging').toBe(false);
            expect(eventDragZone.dragProxy).toBeNull();
            expect(recordChanges).toEqual([]);
            expect(+eventStore.get(101).startDate).toBe(beforeCancelStart);

            // When enableDrag is false, drag handlers do not start a drag or mutate records
            component.enableDrag = false;
            plugin.onEventDragStart(dragStartData);
            expect(plugin.isDragging).toBe(false);

            // Destroying the component/plugin destroys the EventDragZone and clears owner.eventDragZone
            component.destroy();
            expect(eventDragZone.isDestroyed).toBe(true);
            expect(component.eventDragZone).toBeNull();
            calendarStore.destroy();
            eventStore.destroy();
        } finally {
            Neo.applyDeltas         = originalApplyDeltas;
            Neo.main.addon.DragDrop = originalDragDrop;
        }
    });
});

/**
 * @summary Unit test for the month names of Neo.calendar.view.month.Component, which starts six weeks before its month
 */
test('Neo.calendar.view.month.Component names every month after itself, also in another format and language', () => {
    const component = Neo.create(MonthComponent, {
        appName,
        calendarStore: Neo.create(CalendarsStore),
        currentDate  : new Date(2026, 10, 15),
        eventStore   : Neo.create(EventsStore)
    });

    component.mounted = true;
    component.createContent(true);

    const names = () => {
        let [daysHeader, {cn}] = component.vdom.cn,
            months             = cn.filter(node => node.cls.includes('neo-month-header')).map(node => node.cn[0]);

        return [daysHeader.cn[0], ...months].map(({cn: [name, year]}) => name.text + year.text)
    };

    expect(names()).toEqual(['Nov 2026', 'Oct 2026', 'Nov 2026', 'Dec 2026', 'Jan 2027']);

    component.monthNameFormat = 'long';
    expect(names()).toEqual(['November 2026', 'October 2026', 'November 2026', 'December 2026', 'January 2027']);

    component.locale = 'de-DE';
    expect(names()).toEqual(['November 2026', 'Oktober 2026', 'November 2026', 'Dezember 2026', 'Januar 2027']);

    component.destroy()
});

/**
 * @summary Unit tests for the all-day bar tracks of Neo.calendar.view.month.Component
 */
test.describe('Neo.calendar.view.month.Component all-day bars', () => {
    let originalGetBoundingClientRect,
        originalScrollTo;

    test.beforeEach(() => {
        originalGetBoundingClientRect = Neo.main.DomAccess.getBoundingClientRect;
        originalScrollTo              = Neo.main.DomAccess.scrollTo;

        // The days header measures 45px, and six week rows 624px
        Neo.main.DomAccess.getBoundingClientRect = async ({id}) => id.map((nodeId, index) => (
            {height: index === 0 ? 645 : 45, top: index * 624, width: 800, x: 0, y: 0}
        ));
        Neo.main.DomAccess.scrollTo = async () => {};
    });

    test.afterEach(() => {
        Neo.main.DomAccess.getBoundingClientRect = originalGetBoundingClientRect;
        Neo.main.DomAccess.scrollTo              = originalScrollTo;
    });

    // May 2026 starts on a Friday: with the week starting on Sunday, the rows begin on May 3, 10, 17 and 24
    const allDay = (id, firstDay, lastDay=firstDay, calendarId=1) => ({
        allDay   : true,
        calendarId,
        endDate  : new Date(`${lastDay}T23:59:00`),
        id,
        startDate: new Date(`${firstDay}T00:00:00`),
        title    : `All-day ${id}`
    });

    const timed = (id, day) => ({
        calendarId: 1,
        endDate   : new Date(`${day}T10:00:00`),
        id,
        startDate : new Date(`${day}T09:00:00`),
        title     : `Meeting ${id}`
    });

    const createMonth = async (events, config) => {
        const calendarStore = Neo.create(CalendarsStore, {data: [
                  {active: true,  color: 'blue',  id: 1, name: 'Work'},
                  {active: true,  color: 'green', id: 2, name: 'Team'},
                  {active: false, color: 'red',   id: 3, name: 'Hidden'}
              ]}),
              eventStore    = Neo.create(EventsStore, {data: events}),
              component     = Neo.create(MonthComponent, {
                  appName,
                  calendarStore,
                  currentDate: new Date(2026, 4, 15),
                  enableDrag : false,
                  eventStore,
                  ...config
              });

        component.timeout = () => Promise.resolve();
        await component.initVnode();
        component.mounted = true;

        return {calendarStore, component, eventStore}
    };

    const getWeekRows = component => component.vdom.cn[1].cn.filter(node => node.flag);

    const getDayEvents = (component, day) => VDomUtil.find(component.vdom, `${component.id}__day__${day}`).vdom.cn
        .slice(1).map(node => node.flag);

    /**
     * @summary Each bar as `<record id> <first day>..<last day> @<lane>`, read off the day cells under its grid columns.
     * A `<` or `>` marks a start or an end which the bar shows as continuing.
     */
    const getBars = component => getWeekRows(component).flatMap(row => {
        const days = row.cn.slice(0, 7).filter(day => !day.removeDom).map(day => day.flag);

        return (row.cn[7]?.cn || []).map(({cls, flag, style}) => {
            const [column, span] = style.gridColumn.split(' / span ').map(Number),
                  before         = cls.includes('neo-continues-before') ? '<' : '',
                  after          = cls.includes('neo-continues-after')  ? '>' : '';

            return `${flag} ${before}${days[column - 1]}..${days[column + span - 2]}${after} @${style['--neo-calendar-month-bar-lane']}`
        })
    });

    test('a month without all-day records renders no bar track', async () => {
        const {component} = await createMonth([timed(1, '2026-05-13')]);

        expect(getWeekRows(component)).toHaveLength(18);

        getWeekRows(component).forEach(row => {
            expect(row.cn).toHaveLength(7);
            expect(row.style).toBeUndefined()
        });

        expect(getDayEvents(component, '2026-05-13')).toEqual([1]);

        component.destroy()
    });

    test('a single-day all-day record is a bar without a time, not an entry of its day', async () => {
        const {component} = await createMonth([allDay(1, '2026-05-13'), timed(2, '2026-05-13')]),
              row         = getWeekRows(component).find(node => node.cn[7]),
              [bar]       = row.cn[7].cn;

        expect(getBars(component)).toEqual(['1 2026-05-13..2026-05-13 @0']);
        expect(getDayEvents(component, '2026-05-13')).toEqual([2]);

        expect(row.style).toEqual({'--neo-calendar-month-bar-lanes': 1});
        expect(row.cn[7].style).toEqual({'--neo-calendar-month-bar-columns': 7});
        expect(bar.cls).toEqual(['neo-allday-event', 'neo-month-bar', 'neo-draggable', 'neo-blue']);
        expect(bar.cn.map(node => node.text)).toEqual(['All-day 1']);

        component.destroy()
    });

    test('an event over midnight has one entry, on the day it starts, and no bar (#24511)', async () => {
        const {component} = await createMonth([
            {calendarId: 1, endDate: new Date('2026-05-14T02:00:00'), id: 1, startDate: new Date('2026-05-13T22:00:00'), title: 'Night shift'},
            {calendarId: 1, endDate: new Date('2026-05-21T00:00:00'), id: 2, startDate: new Date('2026-05-20T22:00:00'), title: 'Until midnight'}
        ]);

        expect(['2026-05-13', '2026-05-14', '2026-05-20', '2026-05-21'].map(day => getDayEvents(component, day))).toEqual([[1], [], [2], []]);
        expect(getBars(component)).toEqual([]);

        component.destroy()
    });

    // With the week starting on Monday, a Sunday ends its row and the Monday after it starts the next one
    [0, 1].forEach(weekStartDay => {
        test(`with weekends hidden, an event from a Sunday night has its entry on the Monday, week start ${weekStartDay} (#24511)`, async () => {
            const overnight   = (id, start, end) => ({calendarId: 1, endDate: new Date(end), id, startDate: new Date(start), title: `Night ${id}`}),
                  {component} = await createMonth([
                      overnight(1, '2026-05-17T22:00:00', '2026-05-18T02:00:00'), // Sunday to Monday
                      overnight(2, '2026-05-16T23:00:00', '2026-05-17T01:00:00'), // inside the weekend
                      overnight(3, '2026-05-15T22:00:00', '2026-05-16T02:00:00'), // Friday to Saturday
                      overnight(4, '2026-05-10T22:00:00', '2026-05-11T00:00:00')  // Sunday until midnight
                  ], {showWeekends: false, weekStartDay}),
                  getEntries  = () => ['10', '11', '15', '16', '17', '18'].map(day => getDayEvents(component, `2026-05-${day}`)),
                  hidden      = [[], [], [3], [], [], [1]];

            // event 2 has no rendered day, and event 4 does not reach the Monday
            expect(getEntries()).toEqual(hidden);

            component.showWeekends = true;
            expect(getEntries()).toEqual([[4], [], [3], [2], [1], []]);

            component.showWeekends = false;
            expect(getEntries()).toEqual(hidden);

            component.destroy()
        })
    });

    test('a timed event of a day or more is a bar up to the day of its last minute (#24511)', async () => {
        const {component} = await createMonth([
            {calendarId: 1, endDate: new Date('2026-05-14T15:00:00'), id: 1, startDate: new Date('2026-05-12T10:00:00'), title: 'Conference'},
            {calendarId: 1, endDate: new Date('2026-05-20T00:00:00'), id: 2, startDate: new Date('2026-05-18T10:00:00'), title: 'Until midnight'}
        ]);

        expect(getBars(component)).toEqual(['1 2026-05-12..2026-05-14 @0', '2 2026-05-18..2026-05-19 @0']);

        ['2026-05-12', '2026-05-13', '2026-05-14', '2026-05-18', '2026-05-19', '2026-05-20']
            .forEach(day => expect(getDayEvents(component, day)).toEqual([]));

        component.destroy()
    });

    test('a three-day all-day record is one bar inside its week', async () => {
        const {component} = await createMonth([allDay(1, '2026-05-12', '2026-05-14')]);

        expect(getBars(component)).toEqual(['1 2026-05-12..2026-05-14 @0']);

        ['2026-05-12', '2026-05-13', '2026-05-14'].forEach(day => expect(getDayEvents(component, day)).toEqual([]));

        component.destroy()
    });

    test('a record from Friday to Tuesday is one bar per week, marked where it continues', async () => {
        const {component} = await createMonth([allDay(1, '2026-05-15', '2026-05-19')]);

        expect(getBars(component)).toEqual(['1 2026-05-15..2026-05-16> @0', '1 <2026-05-17..2026-05-19 @0']);

        component.destroy()
    });

    test('overlapping records stack in lanes, and only rows with records get a track', async () => {
        const {component} = await createMonth([
                  allDay(1, '2026-05-12', '2026-05-14'),
                  allDay(2, '2026-05-14', '2026-05-14', 2),
                  allDay(3, '2026-05-15'),
                  allDay(4, '2026-05-13', '2026-05-13', 3) // its calendar is inactive
              ]),
              rows        = getWeekRows(component).filter(node => node.cn.length > 7);

        expect(getBars(component)).toEqual([
            '1 2026-05-12..2026-05-14 @0',
            '2 2026-05-14..2026-05-14 @1',
            '3 2026-05-15..2026-05-15 @0'
        ]);
        expect(rows).toHaveLength(1);
        expect(rows[0].style).toEqual({'--neo-calendar-month-bar-lanes': 2});
        expect(rows[0].cn[7].cn[1].cls).toContain('neo-green');

        component.destroy()
    });

    test('hidden weekends clip the bars to the visible days, also when toggled while rendered', async () => {
        const {component} = await createMonth([
                  allDay(1, '2026-05-15', '2026-05-19'), // Friday to Tuesday
                  allDay(2, '2026-05-16', '2026-05-17'), // the weekend only
                  allDay(3, '2026-05-09', '2026-05-12'), // Saturday to Tuesday
                  timed(4, '2026-05-16')                 // on a Saturday
              ], {showWeekends: false}),
              rowIds      = getWeekRows(component).map(row => row.id),
              hidden      = [
                  '3 <2026-05-11..2026-05-12 @0',
                  '1 2026-05-15..2026-05-15> @0',
                  '1 <2026-05-18..2026-05-19 @0'
              ];

        expect(getBars(component)).toEqual(hidden);
        expect(getWeekRows(component).find(row => row.cn[7]).cn[7].style).toEqual({'--neo-calendar-month-bar-columns': 5});

        component.showWeekends = true;

        expect(getBars(component)).toEqual([
            '3 2026-05-09..2026-05-09> @0',
            '3 <2026-05-10..2026-05-12 @0',
            '1 2026-05-15..2026-05-16> @0',
            '2 2026-05-16..2026-05-16> @1',
            '1 <2026-05-17..2026-05-19 @0',
            '2 <2026-05-17..2026-05-17 @1'
        ]);
        expect(getDayEvents(component, '2026-05-16')).toEqual([4]);
        expect(getWeekRows(component).map(row => row.id)).toEqual(rowIds);

        component.showWeekends = false;

        expect(getBars(component)).toEqual(hidden);

        component.destroy()
    });

    test('bars keep their own day cells after the buffered weeks shift by six in either direction', async () => {
        const {component} = await createMonth([
                  allDay(1, '2026-02-13', '2026-02-17'),
                  allDay(2, '2026-05-15', '2026-05-19'),
                  allDay(3, '2026-07-17', '2026-07-21')
              ]),
              may         = ['2 2026-05-15..2026-05-16> @0', '2 <2026-05-17..2026-05-19 @0'],
              shift       = async (deltaY, scrollTop) => {
                  component.onWheel({clientHeight: 645, deltaX: 0, deltaY, scrollTop});
                  await component.promiseUpdate()
              };

        await component.updateHeaderHeight(); // onWheel reads the measured header height

        // the rendered weeks end with July 18
        expect(getBars(component)).toEqual([...may, '3 2026-07-17..2026-07-18> @0']);

        await shift(40, 1180);
        expect(getBars(component)).toEqual([...may, '3 2026-07-17..2026-07-18> @0', '3 <2026-07-19..2026-07-21 @0']);

        await shift(-40, 0);
        expect(getBars(component)).toEqual([...may, '3 2026-07-17..2026-07-18> @0']);

        await shift(-40, 0);
        expect(getBars(component)).toEqual(['1 2026-02-13..2026-02-14> @0', '1 <2026-02-15..2026-02-17 @0', ...may]);

        clearTimeout(component.scrollTaskId);
        component.destroy()
    });

    test('the edit form sets and clears allDay, and new dates move the bars', async () => {
        const provider = Neo.create(StateProvider, {
                  appName,
                  data  : {
                      endTime             : '24:00',
                      minimumEventDuration: 30,
                      startTime           : '00:00',
                      timeFormatter       : new Intl.DateTimeFormat('en-US', {hour: '2-digit', hour12: false, minute: '2-digit'})
                  },
                  stores: {
                      calendars: {module: CalendarsStore, data: [{active: true, color: 'blue', id: 1, name: 'Work'}]},
                      events   : {module: EventsStore, data: [timed(1, '2026-05-13')]}
                  }
              });

        const {component} = await createMonth([], {
                  calendarStore: provider.getStore('calendars'),
                  eventStore   : provider.getStore('events')
              }),
              editor      = Neo.create(EditEventContainer, {appName, stateProvider: provider}),
              record      = provider.getStore('events').get(1);

        editor.record = record;
        await Promise.resolve();

        const allDayField = await editor.getField('allDay');

        expect(getBars(component)).toEqual([]);
        expect(getDayEvents(component, '2026-05-13')).toEqual([1]);

        allDayField.checked = true;

        expect(getBars(component)).toEqual(['1 2026-05-13..2026-05-13 @0']);
        expect(getDayEvents(component, '2026-05-13')).toEqual([]);

        record.set({endDate: new Date(2026, 4, 12, 23, 59), startDate: new Date(2026, 4, 8)});

        expect(getBars(component)).toEqual(['1 2026-05-08..2026-05-09> @0', '1 <2026-05-10..2026-05-12 @0']);

        record.set({endDate: new Date(2026, 4, 13, 10), startDate: new Date(2026, 4, 13, 9)});
        allDayField.checked = false;

        expect(getBars(component)).toEqual([]);
        expect(getDayEvents(component, '2026-05-13')).toEqual([1]);
        getWeekRows(component).forEach(row => expect(row.cn).toHaveLength(7));

        editor.destroy();
        component.destroy();
        provider.destroy()
    });

    test('a double click on a bar opens the edit form under it, hung on the week row', async () => {
        const {calendarStore, component, eventStore} = await createMonth([
            allDay(1, '2026-05-12', '2026-05-14'),
            timed(2, '2026-05-13')
        ]);

        const DomEvent            = (await import('../../../../src/manager/DomEvent.mjs')).default,
              appliedDeltas       = [],
              originalApplyDeltas = Neo.applyDeltas,
              editor              = {style: {}, initVnode() {}, setSilent(values) {Object.assign(this, values)}};

        component.owner         = {editEventContainer: editor};
        component.stateProvider = {data: {events: {enableEdit: true}}, stores: {calendars: calendarStore, events: eventStore}};

        const row             = getWeekRows(component).find(node => node.cn[7]),
              track           = row.cn[7],
              [bar]           = track.cn,
              dayId           = `${component.id}__day__2026-05-13`,
              eventNode       = VDomUtil.find(component.vdom, `${component.id}__2`).vdom,
              scrollContainer = component.getScrollContainer(),
              outerPath       = [
                  {id: row.id,             cls: row.cls,             rect: {left: 10}},
                  {id: scrollContainer.id, cls: scrollContainer.cls, rect: {top: 100}, scrollTop: 50},
                  {id: component.id,       cls: ['neo-calendar-monthcomponent']}
              ],
              barPath         = [
                  {id: bar.id,   cls: bar.cls, rect: {bottom: 322, left: 200, right: 500, top: 300}},
                  {id: track.id, cls: track.cls},
                  ...outerPath
              ];

        DomEvent.fire({data: {path: barPath}, eventName: 'dblclick', windowId: component.windowId});

        expect(editor.record).toBe(eventStore.get(1));
        expect(editor.parentId).toBe(row.id);
        expect(editor.style).toEqual({left: '190px', top: '272px'});

        // a timed event's form keeps its place beside it, in the day cell
        DomEvent.fire({
            data     : {path: [{id: eventNode.id, cls: eventNode.cls, rect: {right: 400, top: 300}}, {id: dayId, cls: ['neo-day']}, ...outerPath]},
            eventName: 'dblclick',
            windowId : component.windowId
        });

        expect(editor.record).toBe(eventStore.get(2));
        expect(editor.parentId).toBe(dayId);
        expect(editor.style).toEqual({left: '405px', top: '238px'});

        Neo.applyDeltas = async (windowId, delta) => {appliedDeltas.push(delta)};

        try {
            component.onFocusChange({oldPath: barPath, path: barPath})
        } finally {
            Neo.applyDeltas = originalApplyDeltas
        }

        expect(appliedDeltas).toEqual([{id: bar.id, cls: {remove: ['neo-focus']}}, {id: bar.id, cls: {add: ['neo-focus']}}]);

        component.destroy()
    });

    test.describe('dragging a bar', () => {
        let direction,
            originalApplyDeltas,
            originalDragDrop,
            originalGetComputedStyle;

        test.beforeEach(() => {
            originalApplyDeltas      = Neo.applyDeltas;
            originalDragDrop         = Neo.main.addon.DragDrop;
            originalGetComputedStyle = Neo.main.DomAccess.getComputedStyle;
            direction                = 'ltr';

            Neo.applyDeltas         = async () => {};
            Neo.main.addon.DragDrop = {
                registerZone       : async () => {},
                setConfigs         : async () => ({}),
                setDragProxyElement: async () => {},
                unregisterZone     : async () => {}
            };

            // Every node measures 700px from x = 100: a bar track has columns of 100px, or of 140px without weekends
            Neo.main.DomAccess.getBoundingClientRect = async ({id}) => id.map(() => ({height: 45, width: 700, x: 100, y: 20}));
            Neo.main.DomAccess.getComputedStyle      = async () => ({direction})
        });

        test.afterEach(() => {
            Neo.applyDeltas                     = originalApplyDeltas;
            Neo.main.addon.DragDrop             = originalDragDrop;
            Neo.main.DomAccess.getComputedStyle = originalGetComputedStyle
        });

        const createDraggableMonth = (events, config) => createMonth(events, {
            enableDrag: true,
            plugins   : [{module: MonthDragDrop, appName}],
            ...config
        });

        const getDays = record => `${DateUtil.convertToyyyymmdd(record.startDate)}..${DateUtil.convertToyyyymmdd(record.endDate)}`;

        /**
         * @summary The data of a pointer on a record's bar, in the week row which renders `day`: `clientX` is the middle
         * of that day's column, which a right-to-left row counts from the right.
         */
        const getBarPointer = (component, recordId, day) => {
            const row    = getWeekRows(component).find(node => node.cn.some(cell => cell.flag === day && !cell.removeDom)),
                  days   = row.cn.slice(0, 7).filter(cell => !cell.removeDom).map(cell => cell.flag),
                  track  = row.cn[7],
                  bar    = track.cn.find(node => node.flag === recordId),
                  column = direction === 'rtl' ? days.length - 1 - days.indexOf(day) : days.indexOf(day),
                  path   = [
                      {id: bar.id,       cls: bar.cls,   rect: {height: 22, left: 100, width: 100, x: 100, y: 20}},
                      {id: track.id,     cls: track.cls, rect: {height: 45, left: 100, width: 700, x: 100, y: 20}},
                      {id: row.id,       cls: row.cls},
                      {id: component.id, cls: ['neo-calendar-monthcomponent']}
                  ];

            return {clientX: 100 + (column + .5) * 700 / days.length, clientY: 30, path, targetPath: path}
        };

        const overDay = (component, day) => ({targetPath: [{id: `${component.id}__day__${day}`, cls: ['neo-day']}]});

        /**
         * @summary Grabs a record's bar on `grabDay`, moves it over `dropDay` and releases it there.
         */
        const dragBar = async (component, {dropDay, grabDay, recordId}) => {
            const plugin = component.getPlugin('calendar-month-dragdrop');

            await plugin.onEventDragStart(getBarPointer(component, recordId, grabDay));
            plugin.onEventDragMove(overDay(component, dropDay));
            plugin.onEventDragEnd({})
        };

        test('a single-day bar moves to the day it is dropped on, through the DOM listeners', async () => {
            const {component, eventStore} = await createDraggableMonth([allDay(1, '2026-05-13'), timed(2, '2026-05-13')]),
                  DomEvent                = (await import('../../../../src/manager/DomEvent.mjs')).default,
                  pointer                 = getBarPointer(component, 1, '2026-05-13'),
                  dayId                   = `${component.id}__day__2026-05-13`,
                  recordChanges           = [],
                  fire                    = (eventName, data) => DomEvent.fire({data, eventName, windowId: component.windowId});

            eventStore.on('recordChange', data => recordChanges.push(data));
            expect(pointer.path[0].cls).toContain('neo-draggable');

            fire('drag:start', pointer);

            const {eventDragZone} = component;

            await expect.poll(() => Boolean(eventDragZone.dragProxy), {interval: 5, timeout: 500}).toBe(true);

            expect(eventDragZone.anchorDay).toBe('2026-05-13');
            // the proxy goes into the day cell, not into the grid of the bar track
            expect(eventDragZone.proxyParentId).toBe(dayId);
            expect(eventDragZone.dragProxy.parentId).toBe(dayId);
            expect(eventDragZone.dragProxy.cls).toContain('neo-month-bar');

            // a move reports the dragged bar in `path`, and what is under the pointer in `targetPath`
            fire('drag:move', {...pointer, ...overDay(component, '2026-05-20')});
            expect(eventDragZone.proxyParentId).toBe(`${component.id}__day__2026-05-20`);

            fire('drag:end', pointer);

            const record = eventStore.get(1);

            expect(recordChanges.map(change => change.record.id)).toEqual([1]);
            expect(record.allDay).toBe(true);
            expect(+record.startDate).toBe(+new Date('2026-05-20T00:00:00'));
            expect(+record.endDate).toBe(+new Date('2026-05-20T23:59:00'));
            expect(getBars(component)).toEqual(['1 2026-05-20..2026-05-20 @0']);
            expect(getDayEvents(component, '2026-05-13')).toEqual([2]);
            expect(component.getPlugin('calendar-month-dragdrop').isDragging).toBe(false);
            expect(eventDragZone.anchorDay).toBeNull();
            expect(eventDragZone.dragProxy).toBeNull();

            component.destroy()
        });

        test('a three-day bar grabbed on its third day moves by the days from that day, into the next week', async () => {
            const {component, eventStore} = await createDraggableMonth([allDay(1, '2026-05-14', '2026-05-16')]);

            await dragBar(component, {dropDay: '2026-05-18', grabDay: '2026-05-16', recordId: 1});

            expect(getDays(eventStore.get(1))).toBe('2026-05-16..2026-05-18');
            expect(getBars(component)).toEqual(['1 2026-05-16..2026-05-16> @0', '1 <2026-05-17..2026-05-18 @0']);

            component.destroy()
        });

        test('the second-week segment of a record moves the whole record', async () => {
            const {component, eventStore} = await createDraggableMonth([allDay(1, '2026-05-15', '2026-05-19')]);

            await dragBar(component, {dropDay: '2026-05-20', grabDay: '2026-05-18', recordId: 1});

            expect(getDays(eventStore.get(1))).toBe('2026-05-17..2026-05-21');
            expect(getBars(component)).toEqual(['1 2026-05-17..2026-05-21 @0']);

            component.destroy()
        });

        test('a record keeps its number of days across a daylight-saving change', async () => {
            const originalTimeZone = process.env.TZ;

            process.env.TZ = 'America/New_York';

            try {
                // this zone skips an hour on March 8, 2026 and repeats one on November 1
                expect(new Date(2026, 2, 7).getTimezoneOffset()).not.toBe(new Date(2026, 2, 9).getTimezoneOffset());

                const move = async (firstDay, lastDay, dropDay) => {
                    const {component, eventStore} = await createDraggableMonth([allDay(1, firstDay, lastDay)], {
                        currentDate: new Date(`${firstDay}T12:00:00`)
                    });

                    await dragBar(component, {dropDay, grabDay: firstDay, recordId: 1});

                    const record = eventStore.get(1),
                          result = `${getDays(record)} ${record.endDate.getHours()}:${record.endDate.getMinutes()}`;

                    component.destroy();

                    return result
                };

                // Moving the minutes instead of the days ends both of these after midnight, one day too late
                expect(await move('2026-02-23', '2026-02-25', '2026-03-06')).toBe('2026-03-06..2026-03-08 23:59');
                expect(await move('2026-10-31', '2026-11-02', '2026-11-14')).toBe('2026-11-14..2026-11-16 23:59')
            } finally {
                if (originalTimeZone === undefined) {
                    delete process.env.TZ
                } else {
                    process.env.TZ = originalTimeZone
                }
            }
        });

        test('a drop on the grabbed day and a cancelled drag change no field', async () => {
            const {component, eventStore} = await createDraggableMonth([allDay(1, '2026-05-12', '2026-05-14')]),
                  plugin                  = component.getPlugin('calendar-month-dragdrop'),
                  record                  = eventStore.get(1),
                  dates                   = () => [+record.startDate, +record.endDate],
                  initialDates            = dates(),
                  createContent           = component.createContent.bind(component),
                  updateEvents            = component.updateEvents.bind(component),
                  recordChanges           = [];
            let fullRedraws = 0,
                redraws     = 0;

            component.createContent = (...args) => {fullRedraws++; return createContent(...args)};
            component.updateEvents  = (...args) => {redraws++; return updateEvents(...args)};
            eventStore.on('recordChange', data => recordChanges.push(data));

            // over another day and back again
            await plugin.onEventDragStart(getBarPointer(component, 1, '2026-05-13'));
            plugin.onEventDragMove(overDay(component, '2026-05-21'));
            plugin.onEventDragMove(overDay(component, '2026-05-13'));
            plugin.onEventDragEnd({});

            expect(recordChanges).toEqual([]);
            expect(dates()).toEqual(initialDates);
            expect(fullRedraws).toBe(0);
            expect(redraws).toBe(1);

            await plugin.onEventDragStart(getBarPointer(component, 1, '2026-05-13'));
            plugin.onEventDragMove(overDay(component, '2026-05-21'));
            plugin.onEventDragCancel({});

            expect(recordChanges).toEqual([]);
            expect(dates()).toEqual(initialDates);
            expect(fullRedraws).toBe(0);
            expect(redraws).toBe(2);
            expect(plugin.isDragging).toBe(false);
            expect(component.eventDragZone.anchorDay).toBeNull();
            expect(component.eventDragZone.dragProxy).toBeNull();
            expect(getBars(component)).toEqual(['1 2026-05-12..2026-05-14 @0']);

            component.destroy()
        });

        test('record changes and drag restores preserve the rendered week window', async () => {
            const {component, eventStore} = await createDraggableMonth([allDay(1, '2026-05-12', '2026-05-14')]),
                  plugin                  = component.getPlugin('calendar-month-dragdrop'),
                  windowIds               = () => component.vdom.cn[1].cn.map(node => node.id),
                  initialIds              = windowIds();
            let fullRedraws = 0;

            await component.updateHeaderHeight();
            component.onWheel({clientHeight: 645, deltaX: 0, deltaY: 40, scrollTop: 1180});
            await component.promiseUpdate();

            const shiftedIds = windowIds();
            expect(shiftedIds).not.toEqual(initialIds);

            const createContent = component.createContent.bind(component);
            component.createContent = (...args) => {fullRedraws++; return createContent(...args)};

            eventStore.get(1).set({title: 'Updated title'});
            await component.promiseUpdate();

            expect(fullRedraws).toBe(0);
            expect(windowIds()).toEqual(shiftedIds);

            component.onEventStoreLoad();
            await component.promiseUpdate();

            expect(fullRedraws).toBe(0);
            expect(windowIds()).toEqual(shiftedIds);

            component.onCalendarStoreLoad();
            await component.promiseUpdate();

            expect(fullRedraws).toBe(0);
            expect(windowIds()).toEqual(shiftedIds);

            await dragBar(component, {dropDay: '2026-05-13', grabDay: '2026-05-13', recordId: 1});

            expect(fullRedraws).toBe(0);
            expect(windowIds()).toEqual(shiftedIds);

            await plugin.onEventDragStart(getBarPointer(component, 1, '2026-05-13'));
            plugin.onEventDragMove(overDay(component, '2026-05-21'));
            plugin.onEventDragCancel({});

            expect(fullRedraws).toBe(0);
            expect(windowIds()).toEqual(shiftedIds);

            clearTimeout(component.scrollTaskId);
            component.destroy()
        });

        test('with weekends hidden the grabbed day is read over five columns', async () => {
            const {component, eventStore} = await createDraggableMonth([allDay(1, '2026-05-11', '2026-05-13')], {showWeekends: false});

            // Tuesday's column of five: with seven columns the pointer would be on Wednesday
            await dragBar(component, {dropDay: '2026-05-14', grabDay: '2026-05-12', recordId: 1});

            expect(getDays(eventStore.get(1))).toBe('2026-05-13..2026-05-15');
            expect(getBars(component)).toEqual(['1 2026-05-13..2026-05-15 @0']);

            component.destroy()
        });

        test('a right-to-left row counts its columns from the right', async () => {
            direction = 'rtl';

            const {component, eventStore} = await createDraggableMonth([allDay(1, '2026-05-11', '2026-05-13')]);

            // read from the left, the pointer would be on Friday, hence on the bar's last day
            await dragBar(component, {dropDay: '2026-05-14', grabDay: '2026-05-11', recordId: 1});

            expect(getDays(eventStore.get(1))).toBe('2026-05-14..2026-05-16');

            component.destroy()
        });

        test('a pointer beside the bar counts as its first or last day', async () => {
            const {component} = await createDraggableMonth([allDay(1, '2026-05-12', '2026-05-13')]),
                  plugin      = component.getPlugin('calendar-month-dragdrop'),
                  pointer     = getBarPointer(component, 1, '2026-05-12');

            for (const [offset, day] of [[-100, '2026-05-12'], [200, '2026-05-13']]) {
                await plugin.onEventDragStart({...pointer, clientX: pointer.clientX + offset});
                expect(component.eventDragZone.anchorDay).toBe(day);
                plugin.onEventDragCancel({})
            }

            component.destroy()
        });

        test('without a measured track the grabbed day is the first day of the bar in its row', async () => {
            const {component} = await createDraggableMonth([allDay(1, '2026-05-12', '2026-05-13')]),
                  plugin      = component.getPlugin('calendar-month-dragdrop'),
                  trackId     = `${component.id}__week__2026-05-10__bars`;

            await plugin.onEventDragStart(getBarPointer(component, 1, '2026-05-13'));
            plugin.onEventDragCancel({});

            for (const trackRect of [undefined, null, {left: 0, width: 0}]) {
                expect(component.eventDragZone.getAnchorDay({clientX: 500, isRtl: true, trackId, trackRect})).toBe('2026-05-12')
            }

            component.destroy()
        });

        test('a timed bar moves by whole days and keeps its clock times (#24511)', async () => {
            const {component, eventStore} = await createDraggableMonth([
                {calendarId: 1, endDate: new Date('2026-05-14T15:00:00'), id: 1, startDate: new Date('2026-05-12T10:00:00'), title: 'Conference'}
            ]);

            await dragBar(component, {dropDay: '2026-05-20', grabDay: '2026-05-13', recordId: 1});

            expect(+eventStore.get(1).startDate).toBe(+new Date('2026-05-19T10:00:00'));
            expect(+eventStore.get(1).endDate).toBe(+new Date('2026-05-21T15:00:00'));
            expect(getBars(component)).toEqual(['1 2026-05-19..2026-05-21 @0']);

            component.destroy()
        });

        test('a timed bar which ends at midnight is grabbed on no day past its last minute (#24511)', async () => {
            const {component, eventStore} = await createDraggableMonth([
                      {calendarId: 1, endDate: new Date('2026-05-14T00:00:00'), id: 1, startDate: new Date('2026-05-12T10:00:00'), title: 'Freeze'}
                  ]),
                  plugin = component.getPlugin('calendar-month-dragdrop');

            // the pointer is beside the bar, on the day which begins at its end
            await plugin.onEventDragStart(getBarPointer(component, 1, '2026-05-14'));
            expect(component.eventDragZone.anchorDay).toBe('2026-05-13');

            plugin.onEventDragMove(overDay(component, '2026-05-21'));
            plugin.onEventDragEnd({});

            expect(+eventStore.get(1).startDate).toBe(+new Date('2026-05-20T10:00:00'));
            expect(+eventStore.get(1).endDate).toBe(+new Date('2026-05-22T00:00:00'));
            expect(getBars(component)).toEqual(['1 2026-05-20..2026-05-21 @0']);

            component.destroy()
        });

        test('a timed bar keeps its clock times across a daylight-saving change (#24511)', async () => {
            const originalTimeZone = process.env.TZ;

            process.env.TZ = 'America/New_York';

            try {
                // this zone skips an hour on March 8, 2026
                expect(new Date(2026, 2, 7).getTimezoneOffset()).not.toBe(new Date(2026, 2, 9).getTimezoneOffset());

                const {component, eventStore} = await createDraggableMonth([
                    {calendarId: 1, endDate: new Date('2026-03-04T15:00:00'), id: 1, startDate: new Date('2026-03-02T10:00:00'), title: 'Conference'}
                ], {currentDate: new Date('2026-03-02T12:00:00')});

                await dragBar(component, {dropDay: '2026-03-07', grabDay: '2026-03-02', recordId: 1});

                // Moving the minutes instead of the days would end an hour later
                expect(+eventStore.get(1).startDate).toBe(+new Date('2026-03-07T10:00:00'));
                expect(+eventStore.get(1).endDate).toBe(+new Date('2026-03-09T15:00:00'));

                component.destroy()
            } finally {
                if (originalTimeZone === undefined) {
                    delete process.env.TZ
                } else {
                    process.env.TZ = originalTimeZone
                }
            }
        });

        test('an event over midnight, dragged from its entry, keeps its start time and duration (#24511)', async () => {
            const {component, eventStore} = await createDraggableMonth([
                      {calendarId: 1, endDate: new Date('2026-05-14T02:00:00'), id: 1, startDate: new Date('2026-05-13T22:00:00'), title: 'Night shift'}
                  ]),
                  plugin = component.getPlugin('calendar-month-dragdrop'),
                  path   = [
                      {id: `${component.id}__1`,               cls: ['neo-event'], rect: {height: 22, left: 100, width: 100, x: 100, y: 20}},
                      {id: `${component.id}__day__2026-05-13`, cls: ['neo-day'],   rect: {height: 90, left: 100, width: 100, x: 100, y: 0}}
                  ];

            await plugin.onEventDragStart({clientX: 120, clientY: 30, path, targetPath: path});
            expect(component.eventDragZone.anchorDay).toBeNull();

            plugin.onEventDragMove(overDay(component, '2026-05-20'));
            plugin.onEventDragEnd({});

            expect(+eventStore.get(1).startDate).toBe(+new Date('2026-05-20T22:00:00'));
            expect(+eventStore.get(1).endDate).toBe(+new Date('2026-05-21T02:00:00'));
            expect(['2026-05-20', '2026-05-21'].map(day => getDayEvents(component, day))).toEqual([[1], []]);

            component.destroy()
        });

        test('an entry shown after its hidden start day takes the drop day, and a drop on its own day moves nothing (#24511)', async () => {
            const {component, eventStore} = await createDraggableMonth([
                      {calendarId: 1, endDate: new Date('2026-05-18T02:00:00'), id: 1, startDate: new Date('2026-05-17T22:00:00'), title: 'Night shift'}
                  ], {showWeekends: false}),
                  plugin        = component.getPlugin('calendar-month-dragdrop'),
                  recordChanges = [],
                  dates         = () => [+eventStore.get(1).startDate, +eventStore.get(1).endDate],
                  path          = [
                      {id: `${component.id}__1`,               cls: ['neo-event'], rect: {height: 22, left: 100, width: 100, x: 100, y: 20}},
                      {id: `${component.id}__day__2026-05-18`, cls: ['neo-day'],   rect: {height: 90, left: 100, width: 100, x: 100, y: 0}}
                  ],
                  drag          = async dropDay => {
                      await plugin.onEventDragStart({clientX: 120, clientY: 30, path, targetPath: path});
                      plugin.onEventDragMove(overDay(component, dropDay));
                      plugin.onEventDragEnd({})
                  };

            eventStore.on('recordChange', data => recordChanges.push(data));

            await drag('2026-05-18');

            expect(recordChanges).toEqual([]);
            expect(dates()).toEqual([+new Date('2026-05-17T22:00:00'), +new Date('2026-05-18T02:00:00')]);

            await drag('2026-05-20');

            expect(dates()).toEqual([+new Date('2026-05-20T22:00:00'), +new Date('2026-05-21T02:00:00')]);
            expect(['2026-05-18', '2026-05-20'].map(day => getDayEvents(component, day))).toEqual([[], [1]]);

            component.destroy()
        });

        test('a timed event dragged after a bar keeps its own start time', async () => {
            const {component, eventStore} = await createDraggableMonth([allDay(1, '2026-05-13'), timed(2, '2026-05-13')]),
                  plugin                  = component.getPlugin('calendar-month-dragdrop'),
                  path                    = [
                      {id: `${component.id}__2`,               cls: ['neo-event'], rect: {height: 22, left: 100, width: 100, x: 100, y: 20}},
                      {id: `${component.id}__day__2026-05-13`, cls: ['neo-day'],   rect: {height: 90, left: 100, width: 100, x: 100, y: 0}}
                  ];

            await dragBar(component, {dropDay: '2026-05-14', grabDay: '2026-05-13', recordId: 1});

            await plugin.onEventDragStart({clientX: 120, clientY: 30, path, targetPath: path});
            expect(component.eventDragZone.anchorDay).toBeNull();
            plugin.onEventDragMove(overDay(component, '2026-05-21'));
            plugin.onEventDragEnd({});

            expect(+eventStore.get(2).startDate).toBe(+new Date('2026-05-21T09:00:00'));
            expect(+eventStore.get(2).endDate).toBe(+new Date('2026-05-21T10:00:00'));
            expect(getDays(eventStore.get(1))).toBe('2026-05-14..2026-05-14');

            component.destroy()
        })
    });

    test('the tab stop keeps to the week rows on the screen, and Enter opens what a double click opens (#25232)', async () => {
        const {calendarStore, component, eventStore} = await createMonth([
                  timed(2, '2026-05-13'),
                  allDay(1, '2026-05-15', '2026-05-18'),
                  timed(3, '2026-03-30')
              ]),
              originalGetRect = Neo.main.DomAccess.getBoundingClientRect,
              opened          = [],
              rows            = getWeekRows(component),
              rowOf           = day => rows.findIndex(row => row.cn.some(({flag}) => flag === day)),
              visible         = () => component.getVisibleAppointments().map(({flag, tabIndex}) => [flag, tabIndex]);

        component.owner = {editEventContainer: {style: {}, initVnode() {opened.push([this.record.id, this.parentId, {...this.style}])}, setSilent(values) {Object.assign(this, values)}}};
        Object.defineProperty(component, 'data', {value: {events: {enableEdit: true}}});

        // without a layout, the middle third of the rendered slots counts as visible
        component.visibleSlotIds = null;
        component.refreshTabStop();

        // the bar crosses a week end, so each of its two rows has a part
        expect(visible()).toEqual([[2, 0], [1, -1], [1, -1]]);

        const scrollTo = async day => {
            const offset = rowOf(day) * 100;

            Neo.main.DomAccess.getBoundingClientRect = async ({id}) => id.map((item, index) => {
                const top = index ? 40 + (index - 1) * 100 - offset : 0;

                return {bottom: top + (index ? 100 : 140), height: index ? 100 : 140, left: 0, right: 700, top, width: 700, x: 0, y: top}
            });

            component.headerHeight = 40;
            await component.measureSlots()
        };

        try {
            await scrollTo('2026-03-30');
            expect(visible()).toEqual([[3, 0]]);

            await scrollTo('2026-05-18');
            expect(visible()).toEqual([[1, 0]])
        } finally {
            Neo.main.DomAccess.getBoundingClientRect = originalGetRect
        }

        const row  = rows[rowOf('2026-05-18')],
              bar  = row.cn[7].cn[0],
              path = [
                  {cls: bar.cls, id: bar.id, rect: {bottom: 322, left: 200, right: 500, top: 300}},
                  {cls: row.cn[7].cls, id: row.cn[7].id},
                  {cls: row.cls, id: row.id, rect: {left: 10}},
                  {cls: [], id: 'scroll', rect: {top: 100}, scrollTop: 50}
              ];

        component.onAppointmentOpenKey({path});
        component.onEventDoubleClick({path});
        expect(opened).toEqual(Array(2).fill([1, row.id, {left: '190px', top: '272px'}]));

        component.destroy()
    })
});
