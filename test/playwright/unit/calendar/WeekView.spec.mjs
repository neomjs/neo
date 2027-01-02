import {setup} from '../../setup.mjs';

const appName = 'TestApp';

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

import { test, expect }   from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import CalendarsStore     from '../../../../src/calendar/store/Calendars.mjs';
import DayComponent       from '../../../../src/calendar/view/DayComponent.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import EditEventContainer from '../../../../src/calendar/view/EditEventContainer.mjs';
import EventsStore        from '../../../../src/calendar/store/Events.mjs';
import StateProvider      from '../../../../src/state/Provider.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';
import WeekComponent      from '../../../../src/calendar/view/week/Component.mjs';
import WeekDragDrop       from '../../../../src/calendar/view/week/plugin/DragDrop.mjs';

test.describe('Neo.calendar.view.week.Component - Issue #19930 & #1069', () => {
    let originalGetRect,
        originalScrollBy,
        originalScrollTo,
        originalSetConfigs,
        scrollByCalls;

    test.beforeEach(() => {
        scrollByCalls      = [];
        originalGetRect    = Neo.main.DomAccess.getBoundingClientRect;
        originalScrollBy   = Neo.main.DomAccess.scrollBy;
        originalScrollTo   = Neo.main.DomAccess.scrollTo;
        originalSetConfigs = Neo.main.addon.DragDrop.setConfigs;

        Neo.main.DomAccess.scrollBy = async (data) => {
            scrollByCalls.push(data);
        };
    });

    test.afterEach(() => {
        Neo.main.DomAccess.getBoundingClientRect = originalGetRect;
        Neo.main.DomAccess.scrollBy              = originalScrollBy;
        Neo.main.DomAccess.scrollTo              = originalScrollTo;
        Neo.main.addon.DragDrop.setConfigs       = originalSetConfigs;
    });

    test('Constructs cleanly when currentDate is null and updates header when set', async () => {
        let component;

        expect(() => {
            component = Neo.create({
                className    : 'Neo.calendar.view.week.Component',
                appName,
                calendarStore: Neo.create('Neo.calendar.store.Calendars'),
                currentDate  : null,
                eventStore   : Neo.create('Neo.calendar.store.Events')
            });
        }).not.toThrow();

        expect(component).toBeDefined();

        expect(() => {
            component.currentDate = new Date();
        }).not.toThrow();

        const cells = component.getHeaderContainer().cn.filter(cell => cell.cls?.includes('neo-header-row-item'));
        expect(cells.length).toBe(component.totalColumns);

        component.destroy();
    });

    test('changing columnsBuffer or columnsVisible at runtime rebuilds columns and headers to match totalColumns (#20766)', async () => {
        const component = Neo.create({
            className      : 'Neo.calendar.view.week.Component',
            appName,
            calendarStore  : Neo.create('Neo.calendar.store.Calendars'),
            currentDate    : new Date(2026, 4, 13),
            enableDrag     : false,
            endTime        : '24:00',
            eventStore     : Neo.create('Neo.calendar.store.Events'),
            intlFormat_time: new Intl.DateTimeFormat('en-US', {hour: '2-digit', minute: '2-digit'}),
            startTime      : '00:00',
            weekStartDay   : 0
        });

        component.timeout = () => Promise.resolve();

        await component.initVnode();
        component._mounted = true;
        await component.afterSetMounted(true, false);

        const getFlags     = () => component.getColumnContainer().cn.map(col => col.flag),
              getHeaderIds = () => component.getHeaderContainer().cn.map(item => item.id),
              expectLayout = (totalColumns, firstFlag, lastFlag) => {
                  const flags = getFlags();

                  expect(component.totalColumns).toBe(totalColumns);
                  expect(flags.length).toBe(totalColumns);
                  expect(flags[0]).toBe(firstFlag);
                  expect(flags.at(-1)).toBe(lastFlag);
                  expect(getHeaderIds()).toEqual(flags.map(flag => `${component.id}_ch_${flag}`))
              };

        expectLayout(21, '2026-05-03', '2026-05-23');

        // Decrease: no stale trailing columns or headers
        component.columnsBuffer = 5;
        expectLayout(17, '2026-05-05', '2026-05-21');

        component.columnsVisible = 5;
        expectLayout(15, '2026-05-05', '2026-05-19');

        // Later currentDate transitions use the new column count
        component.currentDate = new Date(2026, 5, 3);
        expectLayout(15, '2026-05-26', '2026-06-09');

        // Increase: updateHeader() must not hit missing columns
        expect(() => {component.columnsBuffer = 9}).not.toThrow();
        expectLayout(23, '2026-05-22', '2026-06-13');

        expect(() => {component.columnsVisible = 7}).not.toThrow();
        expectLayout(25, '2026-05-22', '2026-06-15');

        component.destroy();
    });

    test('onScroll pages buffered columns at right and left edges, preserves deterministic column/header IDs, and ignores vertical scroll on the scroll container (#1069)', async () => {
        const scrollToCalls = [];

        // The geometry the scroll events below describe: 750 px wide, a 50 px time axis, 21 columns of 100 px
        Neo.main.DomAccess.getBoundingClientRect = async () => ({width: 2100, height: 1000, x: 0, y: 0});
        Neo.main.DomAccess.scrollTo              = async data => {scrollToCalls.push(data)};

        const component = Neo.create({
            className      : 'Neo.calendar.view.week.Component',
            appName,
            calendarStore  : Neo.create('Neo.calendar.store.Calendars'),
            currentDate    : new Date(2026, 4, 13),
            enableDrag     : false,
            endTime        : '24:00',
            eventStore     : Neo.create('Neo.calendar.store.Events'),
            intlFormat_time: new Intl.DateTimeFormat('en-US', {hour: '2-digit', minute: '2-digit'}),
            startTime      : '00:00',
            weekStartDay   : 0
        });

        component.timeout = () => Promise.resolve();

        await component.initVnode();
        component._mounted = true;
        await component.afterSetMounted(true, false);

        const scrollContainer = component.getScrollContainer(),
              getColumnFlags  = () => component.getColumnContainer().cn.map(col => col.flag),
              initialFlags    = getColumnFlags();

        expect(initialFlags.length).toBe(21);

        let lastPromiseUpdate;
        const origPromiseUpdate = component.promiseUpdate.bind(component);
        component.promiseUpdate = (...args) => {
            lastPromiseUpdate = origPromiseUpdate(...args);
            return lastPromiseUpdate;
        };

        // 1. The mount scrolls to the middle third, and neither that scroll's own event nor a vertical-only scroll
        // event at the same scrollLeft pages
        expect(scrollToCalls.map(call => call.value)).toEqual([700]);

        component.onScroll({
            clientWidth: 750,
            scrollLeft : 700,
            scrollTop  : 100,
            target     : {cls: ['neo-c-w-scrollcontainer'], id: scrollContainer.id}
        });

        component.onScroll({
            clientWidth: 750,
            scrollLeft : 700,
            scrollTop  : 280,
            target     : {cls: ['neo-c-w-scrollcontainer'], id: scrollContainer.id}
        });

        expect(getColumnFlags()).toEqual(initialFlags);
        expect(scrollByCalls).toEqual([]);

        // 2. Drag-scroll to right edge (scrollLeft = 1400, width = 700 -> Math.round(1400/700*7) = 14 > 13)
        scrollByCalls.length = 0;

        component.onScroll({
            clientWidth: 750,
            scrollLeft : 1400,
            target     : {cls: ['neo-c-w-scrollcontainer'], id: scrollContainer.id}
        });

        await lastPromiseUpdate;
        await Promise.resolve();

        const afterRightFlags = getColumnFlags();
        expect(afterRightFlags.length).toBe(21);
        expect(afterRightFlags.slice(0, 14)).toEqual(initialFlags.slice(7, 21));

        // Verify newly created right-edge columns and headers carry deterministic IDs matching updateHeader()
        const lastCol    = component.getColumnContainer().cn[20],
              lastHeader = component.getHeaderContainer().cn[20];
        expect(lastCol.id).toBe(`${component.id}_col_${lastCol.flag}`);
        expect(lastHeader.id).toBe(`${component.id}_ch_${lastCol.flag}`);

        expect(scrollByCalls).toEqual([{
            direction: 'left',
            id       : scrollContainer.id,
            value    : -700,
            windowId : component.windowId
        }]);

        // 3. Drag-scroll to left edge (scrollLeft = 0, width = 700 -> Math.round(0/700*7) = 0 < 1)
        scrollByCalls.length = 0;

        component.onScroll({
            clientWidth: 750,
            scrollLeft : 0,
            target     : {cls: ['neo-c-w-scrollcontainer'], id: scrollContainer.id}
        });

        await lastPromiseUpdate;
        await Promise.resolve();

        expect(getColumnFlags()).toEqual(initialFlags);
        expect(scrollByCalls).toEqual([{
            direction: 'left',
            id       : scrollContainer.id,
            value    : 700,
            windowId : component.windowId
        }]);

        component.destroy();
    });

    test('week.plugin.DragDrop#getEventDragZone and EventDragZone#dragStart sync scrollContainerId across multiple drags (#1069)', async () => {
        const setConfigsCalls = [];

        Neo.main.addon.DragDrop.setConfigs = async (data) => {
            setConfigsCalls.push(data);
            return {boundaryContainerRect: null};
        };

        const component = Neo.create({
            className      : 'Neo.calendar.view.week.Component',
            appName,
            calendarStore  : Neo.create('Neo.calendar.store.Calendars'),
            currentDate    : new Date(2026, 4, 13),
            enableDrag     : false,
            endTime        : '24:00',
            eventStore     : Neo.create('Neo.calendar.store.Events'),
            intlFormat_time: new Intl.DateTimeFormat('en-US', {hour: '2-digit', minute: '2-digit'}),
            startTime      : '00:00'
        });

        component.timeout = () => Promise.resolve();

        await component.initVnode();
        component._mounted = true;
        await component.afterSetMounted(true, false);

        const plugin = Neo.create({
            className: 'Neo.calendar.view.week.plugin.DragDrop',
            appName,
            owner    : component,
            windowId : component.windowId
        });

        const dragElement = {
            id : `${component.id}__event_1`,
            cls: ['neo-event'],
            cn : [
                {id: `${component.id}__time__1`, text: '09:00'},
                {id: `${component.id}__title__1`, text: 'Sync'},
                {id: `${component.id}__enddate__1`, text: '10:00', removeDom: true}
            ]
        };

        const eventRecord = {
            startDate: new Date(2026, 4, 13, 9, 0),
            endDate  : new Date(2026, 4, 13, 10, 0),
            set      : () => {}
        };

        const columnId = component.getColumnContainer().cn[7].id;

        const dragZone = plugin.getEventDragZone({
            dragElement,
            enableResizingAcrossOppositeEdge: true,
            eventRecord,
            proxyParentId                   : columnId
        });

        expect(dragZone.scrollContainerId).toBe(component.getScrollContainer().id);

        component.getDomRect = async () => [
            {left: 100, top: 100, width: 120, height: 50, x: 100, y: 100},
            {left: 100, top: 50,  width: 120, height: 600, x: 100, y: 50}
        ];

        await dragZone.dragStart({
            clientX   : 110,
            clientY   : 110,
            path      : [dragElement, {id: columnId, cls: ['neo-c-w-column']}],
            targetPath: [dragElement, {id: columnId, cls: ['neo-c-w-column']}]
        });

        expect(setConfigsCalls.length).toBe(1);
        expect(setConfigsCalls[0].scrollContainerId).toBe(component.getScrollContainer().id);
        expect(setConfigsCalls[0].scrollFactorLeft).toBe(3);

        // Simulate dragEnd clearing scrollContainerId = null (via DragZone.prototype.dragEnd)
        dragZone.scrollContainerId = null;
        if (dragZone.dragProxy) {
            dragZone.dragProxy.destroy();
            dragZone.dragProxy = null;
        }

        // Second drag must restore scrollContainerId via getEventDragZone(opts) -> eventDragZone.set(config)
        plugin.getEventDragZone({
            dragElement,
            enableResizingAcrossOppositeEdge: true,
            eventRecord,
            proxyParentId                   : columnId
        });

        expect(dragZone.scrollContainerId).toBe(component.getScrollContainer().id);

        dragZone.destroy();
        plugin.destroy();
        component.destroy();
    });

    test('destroying the week view destroys owner.eventDragZone when created and does not throw when never created', async () => {
        // AC-2: Destroying a week view with DragDrop plugin when no drag occurred does not throw
        const idleView = Neo.create({
            className      : 'Neo.calendar.view.week.Component',
            appName,
            calendarStore  : Neo.create('Neo.calendar.store.Calendars'),
            currentDate    : new Date(2026, 4, 13),
            enableDrag     : false,
            endTime        : '24:00',
            eventStore     : Neo.create('Neo.calendar.store.Events'),
            intlFormat_time: new Intl.DateTimeFormat('en-US', {hour: '2-digit', minute: '2-digit'}),
            plugins        : [{module: WeekDragDrop, appName}],
            startTime      : '00:00'
        });

        expect(idleView.getPlugin('calendar-week-dragdrop')).toBeDefined();
        expect(idleView.eventDragZone).toBeNull();
        expect(() => idleView.destroy()).not.toThrow();

        // AC-1: After a drag created the zone, destroying the week view also destroys that zone
        const draggedView = Neo.create({
            className      : 'Neo.calendar.view.week.Component',
            appName,
            calendarStore  : Neo.create('Neo.calendar.store.Calendars'),
            currentDate    : new Date(2026, 4, 13),
            enableDrag     : false,
            endTime        : '24:00',
            eventStore     : Neo.create('Neo.calendar.store.Events'),
            intlFormat_time: new Intl.DateTimeFormat('en-US', {hour: '2-digit', minute: '2-digit'}),
            plugins        : [{module: WeekDragDrop, appName}],
            startTime      : '00:00'
        });

        const dragDropPlugin = draggedView.getPlugin('calendar-week-dragdrop'),
              columnId       = draggedView.getColumnContainer().cn[7].id,
              dragElement    = {
                  id : `${draggedView.id}__event_1`,
                  cls: ['neo-event'],
                  cn : []
              },
              eventRecord    = {
                  startDate: new Date(2026, 4, 13, 9, 0),
                  endDate  : new Date(2026, 4, 13, 10, 0),
                  set      : () => {}
              };

        const dragZone = dragDropPlugin.getEventDragZone({
            dragElement,
            enableResizingAcrossOppositeEdge: true,
            eventRecord,
            proxyParentId                   : columnId
        });

        expect(draggedView.eventDragZone).toBe(dragZone);
        expect(dragZone.isDestroyed).toBeFalsy();

        draggedView.destroy();

        expect(dragZone.isDestroyed).toBe(true);
        expect(draggedView.eventDragZone).toBeNull();
    });

    test('a week drop commits through record.set on a standalone store, without a StateProvider (#20768)', async () => {
        const originalApplyDeltas = Neo.applyDeltas,
              originalDragDrop    = Neo.main.addon.DragDrop;

        Neo.applyDeltas = async () => {};

        Neo.main.addon.DragDrop = {
            registerZone       : async () => {},
            setConfigs         : async () => ({boundaryContainerRect: {height: 600, left: 0, top: 0, width: 800}}),
            setDragProxyElement: async () => {},
            unregisterZone     : async () => {}
        };

        const createWeek = async () => {
            const calendarStore = Neo.create(CalendarsStore, {data: [{active: true, color: 'blue', id: 1, name: 'Work'}]}),
                  eventStore    = Neo.create(EventsStore, {data: [
                      {calendarId: 1, id: 101, title: 'A', startDate: new Date(2026, 4, 12, 9, 0), endDate: new Date(2026, 4, 12, 10, 0)},
                      {calendarId: 1, id: 102, title: 'B', startDate: new Date(2026, 4, 13, 9, 0), endDate: new Date(2026, 4, 13, 10, 0)}
                  ]}),
                  component     = Neo.create(WeekComponent, {
                      appName, calendarStore, currentDate: new Date(2026, 4, 13), enableDrag: true,
                      endTime: '24:00', eventStore, intlFormat_time: new Intl.DateTimeFormat('en-US', {hour: '2-digit', minute: '2-digit'}),
                      plugins: [{module: WeekDragDrop, appName}], startTime: '00:00'
                  });

            component.timeout = () => Promise.resolve();
            await component.initVnode();
            component._mounted = true;

            const record   = eventStore.get(101),
                  dragZone = component.plugins[0].getEventDragZone({
                      dragElement                     : {id: `${component.id}__101`, cls: ['neo-event'], cn: []},
                      enableResizingAcrossOppositeEdge: true,
                      eventRecord                     : record,
                      proxyParentId                   : component.getColumnContainer().cn[7].id
                  }),
                  counts = {load: 0, recordChange: 0, updateEvents: 0, fields: []},
                  orig   = component.updateEvents.bind(component);

            component.updateEvents = (...args) => {counts.updateEvents++; return orig(...args)};
            eventStore.on('load', () => counts.load++);
            eventStore.on('recordChange', ({fields}) => {counts.recordChange++; counts.fields = fields.map(f => f.name)});

            return {component, counts, dragZone, eventStore, record};
        };

        try {
            // AC-1 week half & AC-2: a moved drop fires one recordChange naming both fields, re-sorts the
            // standalone store and runs updateEvents() only through the store's notifications.
            const moved = await createWeek();

            Object.assign(moved.dragZone, {keepStartDate: true, newStartDate: new Date(2026, 4, 14, 9, 0), newEndDate: new Date(2026, 4, 14, 10, 0)});
            moved.dragZone.dragEnd({});

            expect(moved.counts.recordChange).toBe(1);
            expect(moved.counts.fields).toEqual(['endDate', 'startDate']);
            expect(moved.eventStore.indexOf(moved.record)).toBe(1);
            expect(moved.counts.updateEvents).toBe(moved.counts.load + moved.counts.recordChange);
            moved.component.destroy();

            // AC-3 week arm: a same-slot drop fires no recordChange and restores the view once.
            const sameSlot = await createWeek();

            Object.assign(sameSlot.dragZone, {keepStartDate: true, newStartDate: null, newEndDate: new Date(+sameSlot.record.endDate)});
            sameSlot.dragZone.dragEnd({});

            expect(sameSlot.counts.recordChange).toBe(0);
            expect(sameSlot.counts.updateEvents).toBe(1);
            sameSlot.component.destroy();

            // AC-3 week arm: an Escape cancel commits nothing and restores the view once.
            const cancelled = await createWeek(),
                  before    = +cancelled.record.startDate;

            Object.assign(cancelled.dragZone, {keepStartDate: true, newStartDate: new Date(2026, 4, 14, 9, 0), newEndDate: new Date(2026, 4, 14, 10, 0)});
            cancelled.dragZone.dragEnd({cancelled: true});

            expect(cancelled.counts.recordChange).toBe(0);
            expect(+cancelled.record.startDate).toBe(before);
            expect(cancelled.counts.updateEvents).toBe(1);
            cancelled.component.destroy();
        } finally {
            Neo.applyDeltas         = originalApplyDeltas;
            Neo.main.addon.DragDrop = originalDragDrop;
        }
    });

    const createCalendarFixture = async ({
        config, currentDate = new Date(2026, 4, 13), endTime = '24:00', eventsData = [], module = WeekComponent, parent, startTime = '00:00'
    } = {}) => {
        const calendarStore = Neo.create(CalendarsStore, {
                  data: [
                      {active: true, color: 'blue',  id: 1, name: 'Work'},
                      {active: true, color: 'green', id: 2, name: 'Team'}
                  ]
              }),
              eventStore    = Neo.create(EventsStore, {data: eventsData}),
              component     = Neo.create(module, {
                  appName,
                  calendarStore,
                  currentDate,
                  enableDrag     : false,
                  endTime,
                  eventStore,
                  intlFormat_time: new Intl.DateTimeFormat('en-US', {hour: '2-digit', hour12: false, minute: '2-digit'}),
                  startTime,
                  weekStartDay   : 0,
                  ...(parent ? {parentId: parent.id} : {}),
                  ...config
              });

        component.timeout = () => Promise.resolve();
        await component.initVnode();
        component._mounted = true;
        await component.afterSetMounted(true, false);

        return {calendarStore, component, eventStore};
    };

    const timedEvent = (id, day, startHour, endHour) => ({
        calendarId: 1,
        endDate   : new Date(2026, 4, day, endHour),
        id,
        startDate : new Date(2026, 4, day, startHour),
        title     : `Meeting ${id}`
    });

    const timedStyles = (component, dateKey) => Object.fromEntries(component.getColumnContainer().cn
        .find(col => col.flag === dateKey).cn.map(node => [node.flag, {...node.style}]));

    const getColumnNodes = component => Object.fromEntries(component.getColumnContainer().cn
        .filter(col => col.cn?.length)
        .map(col => [col.flag, col.cn]));

    test('keeps a chained timed overlap stable across store order changes (#23148)', async () => {
        const eventsData = [
                  timedEvent(1, 13, 8, 9), timedEvent(2, 13, 8, 10), timedEvent(3, 13, 8, 9), timedEvent(4, 13, 9, 11),
                  timedEvent(5, 13, 12, 13), timedEvent(6, 13, 13, 14), timedEvent(7, 13, 15, 16)
              ],
              {calendarStore, component, eventStore} = await createCalendarFixture({eventsData});

        try {
            const before = timedStyles(component, '2026-05-13');

            expect(before[1].top).toBe(before[2].top);
            expect(before[1].height).toBe(before[7].height);
            expect(before[2].height).toBe(before[4].height);

            // Touching endpoints keep the same horizontal geometry as an isolated event.
            for (const id of [5, 6]) {
                expect(before[id].left).toBe(before[7].left);
                expect(before[id].width).toBe(before[7].width)
            }

            eventStore.setData([...eventsData].reverse());

            expect(eventStore.getDayRecords(new Date(2026, 4, 13)).slice(0, 3).map(record => record.id)).toEqual([3, 2, 1]);
            expect(timedStyles(component, '2026-05-13')).toEqual(before);

            for (const {id, startDate, endDate} of eventsData) {
                expect(eventStore.get(id)).toMatchObject({startDate, endDate})
            }

            expect(new Set([before[1].width, before[2].width, before[3].width]).size).toBe(1);
            expect(new Set([before[1].left, before[2].left, before[3].left]).size).toBe(3);
            expect(before[1].width).not.toBe(before[7].width);
        } finally {
            component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        }
    });

    test('reflows both timed columns when a record moves across a collision boundary (#23148)', async () => {
        const eventsData                             = [timedEvent(1, 13, 8, 9), timedEvent(2, 13, 8, 10), timedEvent(3, 14, 8, 9)],
              {calendarStore, component, eventStore} = await createCalendarFixture({eventsData});

        try {
            const sourceBefore = timedStyles(component, '2026-05-13'),
                  isolated     = timedStyles(component, '2026-05-14')[3],
                  moving       = eventStore.get(2),
                  startDate    = new Date(2026, 4, 14, 8),
                  endDate      = new Date(2026, 4, 14, 10);

            moving.set({startDate, endDate});

            const source      = timedStyles(component, '2026-05-13'),
                  destination = timedStyles(component, '2026-05-14');

            expect(Object.keys(source)).toEqual(['1']);
            expect(source[1]).toEqual(isolated);
            expect(destination[2].top).toBe(sourceBefore[2].top);
            expect(destination[2].height).toBe(sourceBefore[2].height);
            expect(moving).toMatchObject({startDate, endDate});
            expect(eventStore.get(3)).toMatchObject({startDate: eventsData[2].startDate, endDate: eventsData[2].endDate});

            expect(sourceBefore[1].width).not.toBe(isolated.width);
            expect(destination[2].width).toBe(destination[3].width);
            expect(destination[2].left).not.toBe(destination[3].left);
        } finally {
            component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        }
    });

    test('packs clipped timed events using their visible intervals without changing stored dates (#23148)', async () => {
        const {calendarStore, component, eventStore} = await createCalendarFixture({
            endTime   : '17:00',
            eventsData: [
                timedEvent(1, 13, 7, 8),
                {...timedEvent(2, 13, 7, 8), endDate: new Date(2026, 4, 13, 8, 30)},
                timedEvent(3, 13, 8, 9),
                timedEvent(4, 13, 16, 18),
                timedEvent(5, 13, 17, 18)
            ],
            startTime: '08:00'
        });

        try {
            const styles = timedStyles(component, '2026-05-13');

            expect(Object.keys(styles)).toEqual(['2', '3', '4']);
            expect(styles[2].top).toBe(styles[3].top);
            expect(styles[2].width).toBe(styles[3].width);
            expect(styles[2].left).not.toBe(styles[3].left);
            expect(styles[4].height).toBe(styles[3].height);

            expect(eventStore.get(2)).toMatchObject({startDate: new Date(2026, 4, 13, 7), endDate: new Date(2026, 4, 13, 8, 30)});
            expect(eventStore.get(4)).toMatchObject({startDate: new Date(2026, 4, 13, 16), endDate: new Date(2026, 4, 13, 18)})
        } finally {
            component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        }
    });

    test('separates repeated local times after a daylight-saving fall-back (#23148)', async () => {
        const originalTimeZone = process.env.TZ;
        let fixture;

        process.env.TZ = 'America/New_York';

        try {
            const eventsData = ['-04:00', '-05:00'].map((offset, index) => ({
                calendarId: 1,
                endDate   : new Date(`2026-11-01T01:45:00${offset}`),
                id        : index + 1,
                startDate : new Date(`2026-11-01T01:15:00${offset}`),
                title     : `Meeting ${index + 1}`
            }));

            fixture = await createCalendarFixture({currentDate: new Date(2026, 10, 1), eventsData});

            const {component, eventStore} = fixture,
                  styles                  = timedStyles(component, '2026-11-01');

            expect(+eventsData[0].endDate).toBeLessThan(+eventsData[1].startDate);
            expect(styles[1].top).toBe(styles[2].top);
            expect(styles[1].width).toBe(styles[2].width);
            expect(styles[1].left).not.toBe(styles[2].left);

            for (const {id, startDate, endDate} of eventsData) {
                expect(eventStore.get(id)).toMatchObject({startDate, endDate})
            }
        } finally {
            fixture?.component.destroy();
            fixture?.calendarStore.destroy();
            fixture?.eventStore.destroy();

            if (originalTimeZone === undefined) {
                delete process.env.TZ
            } else {
                process.env.TZ = originalTimeZone
            }
        }
    });

    test('all-day row stays out of the DOM when no all-day event overlaps the rendered range', async () => {
        const {calendarStore, component, eventStore} = await createCalendarFixture({
            eventsData: [{
                allDay    : false,
                calendarId: 1,
                id        : 1,
                title     : 'Timed meeting',
                startDate : new Date(2026, 4, 13, 9, 0),
                endDate   : new Date(2026, 4, 13, 10, 0)
            }]
        });

        const allDayRow = component.getAllDayContainer();

        expect(allDayRow.removeDom).toBe(true);
        expect(component.getAllDayLanesContainer().cn).toEqual([]);

        component.destroy();
        calendarStore.destroy();
        eventStore.destroy();
    });

    test('renders a single-day all-day event in the all-day row of both week and day views, and omits it from the time grid', async () => {
        for (const module of [WeekComponent, DayComponent]) {
            const {calendarStore, component, eventStore} = await createCalendarFixture({
                module,
                eventsData: [{
                    allDay    : true,
                    calendarId: 1,
                    id        : 10,
                    title     : 'Release freeze',
                    startDate : new Date(2026, 4, 13, 0, 0),
                    endDate   : new Date(2026, 4, 13, 23, 59)
                }]
            });

            const allDayRow = component.getAllDayContainer(),
                  bars      = component.getAllDayLanesContainer().cn,
                  cols      = component.getColumnContainer().cn,
                  targetCol = cols.find(col => col.flag === '2026-05-13'),
                  colCount  = cols.filter(col => !col.removeDom).length,
                  targetIdx = cols.findIndex(col => col.flag === '2026-05-13');

            expect(allDayRow.removeDom).toBe(false);
            expect(bars).toHaveLength(1);
            expect(bars[0].cls).toContain('neo-blue');
            expect(bars[0].cn[0].text).toBe('Release freeze');
            expect(bars[0].style.left).toBe(`calc(${(targetIdx / colCount * 100).toFixed(4)}% + 1px)`);
            expect(bars[0].style.width).toBe(`calc(${(1 / colCount * 100).toFixed(4)}% - 3px)`);
            expect(targetCol.cn).toEqual([]);

            component.destroy();
            calendarStore.destroy();
            eventStore.destroy();
        }
    });

    test('renders a 3-day all-day event across three columns and stacks overlapping bars into two lanes', async () => {
        const {calendarStore, component, eventStore} = await createCalendarFixture({
            eventsData: [{
                allDay    : true,
                calendarId: 1,
                id        : 20,
                title     : 'Architecture summit',
                startDate : new Date(2026, 4, 12, 0, 0),
                endDate   : new Date(2026, 4, 14, 23, 59)
            }, {
                allDay    : true,
                calendarId: 2,
                id        : 21,
                title     : 'Release freeze',
                startDate : new Date(2026, 4, 14, 0, 0),
                endDate   : new Date(2026, 4, 14, 23, 59)
            }]
        });

        const cols      = component.getColumnContainer().cn,
              startIdx  = cols.findIndex(col => col.flag === '2026-05-12'),
              lanesBox  = component.getAllDayLanesContainer(),
              bars      = lanesBox.cn,
              summitBar = bars.find(bar => bar.flag === 20),
              freezeBar = bars.find(bar => bar.flag === 21);

        expect(bars).toHaveLength(2);
        expect(summitBar.style.left).toBe(`calc(${(startIdx / 21 * 100).toFixed(4)}% + 1px)`);
        expect(summitBar.style.width).toBe(`calc(${(3 / 21 * 100).toFixed(4)}% - 3px)`);
        expect(freezeBar.style.top).not.toBe(summitBar.style.top);
        expect(lanesBox.style.height).toBe('56px');

        component.destroy();
        calendarStore.destroy();
        eventStore.destroy();
    });

    test('keeps all-day bars aligned with their day columns after scrolling horizontally in both directions', async () => {
        const {calendarStore, component, eventStore} = await createCalendarFixture({
            eventsData: [{
                allDay    : true,
                calendarId: 1,
                id        : 30,
                title     : 'Next week sprint',
                startDate : new Date(2026, 4, 18, 0, 0),
                endDate   : new Date(2026, 4, 20, 23, 59)
            }]
        });

        const expectAligned = () => {
            const cols     = component.getColumnContainer().cn,
                  startIdx = cols.findIndex(col => col.flag === '2026-05-18'),
                  bar      = component.getAllDayLanesContainer().cn.find(item => item.flag === 30);

            expect(bar.style.left).toBe(`calc(${(startIdx / 21 * 100).toFixed(4)}% + 1px)`);
            expect(bar.style.width).toBe(`calc(${(3 / 21 * 100).toFixed(4)}% - 3px)`)
        };

        expectAligned();

        component.onWheel({clientWidth: 750, deltaX: 1, deltaY: 0, scrollLeft: 1400});
        await expect.poll(() => component.isUpdating).toBe(false);
        expect(component.getColumnContainer().cn[0].flag).toBe('2026-05-10');
        expectAligned();

        component.onWheel({clientWidth: 750, deltaX: -1, deltaY: 0, scrollLeft: 0});
        await expect.poll(() => component.isUpdating).toBe(false);
        expect(component.getColumnContainer().cn[0].flag).toBe('2026-05-03');
        expectAligned();

        component.destroy();
        calendarStore.destroy();
        eventStore.destroy();
    });

    test('EditEventContainer sets and clears allDay with time field visibility and the week view moves the event', async () => {
        const provider = Neo.create(StateProvider, {
                  appName,
                  data: {
                      endTime             : '24:00',
                      minimumEventDuration: 30,
                      startTime           : '00:00',
                      timeFormatter       : new Intl.DateTimeFormat('en-US', {hour: '2-digit', hour12: false, minute: '2-digit'})
                  },
                  stores: {
                      calendars: {
                          module: CalendarsStore,
                          data  : [{active: true, color: 'blue', id: 1, name: 'Work'}]
                      },
                      events: {
                          module: EventsStore,
                          data  : [{
                              allDay    : false,
                              calendarId: 1,
                              id        : 40,
                              title     : 'Review',
                              startDate : new Date(2026, 4, 13, 9, 0),
                              endDate   : new Date(2026, 4, 13, 10, 0)
                          }]
                      }
                  }
              }),
              eventStore = provider.getStore('events'),
              weekView   = Neo.create(WeekComponent, {
                  appName,
                  calendarStore  : provider.getStore('calendars'),
                  currentDate    : new Date(2026, 4, 13),
                  enableDrag     : false,
                  endTime        : '24:00',
                  eventStore,
                  intlFormat_time: new Intl.DateTimeFormat('en-US', {hour: '2-digit', hour12: false, minute: '2-digit'}),
                  startTime      : '00:00',
                  weekStartDay   : 0
              }),
              editor     = Neo.create(EditEventContainer, {
                  appName,
                  stateProvider: provider
              }),
              record     = eventStore.get(40);

        weekView.timeout = () => Promise.resolve();
        await weekView.initVnode();
        weekView._mounted = true;
        await weekView.afterSetMounted(true, false);

        editor.record = record;
        await Promise.resolve();

        const allDayField = await editor.getField('allDay'),
              startField  = await editor.getField('startTime'),
              endField    = await editor.getField('endTime'),
              dayCol      = weekView.getColumnContainer().cn.find(col => col.flag === '2026-05-13');

        expect(allDayField.checked).toBe(false);
        expect(startField.hidden).toBe(false);
        expect(endField.hidden).toBe(false);
        expect(dayCol.cn).toHaveLength(1);
        expect(weekView.getAllDayContainer().removeDom).toBe(true);

        allDayField.checked = true;

        expect(record.allDay).toBe(true);
        await expect.poll(() => startField.hidden).toBe(true);
        await expect.poll(() => endField.hidden).toBe(true);
        expect(weekView.getAllDayContainer().removeDom).toBe(false);
        expect(weekView.getAllDayLanesContainer().cn).toHaveLength(1);
        expect(dayCol.cn).toEqual([]);

        allDayField.checked = false;

        expect(record.allDay).toBe(false);
        await expect.poll(() => startField.hidden).toBe(false);
        await expect.poll(() => endField.hidden).toBe(false);
        expect(weekView.getAllDayContainer().removeDom).toBe(true);
        expect(dayCol.cn).toHaveLength(1);

        editor.destroy();
        weekView.destroy();
        provider.destroy();
    });

    test('switching EditEventContainer between two all-day events preserves allDay on both records and cancels stale focus-leave unmount', async () => {
        const provider = Neo.create(StateProvider, {
                  appName,
                  data: {
                      endTime             : '24:00',
                      minimumEventDuration: 30,
                      startTime           : '00:00',
                      timeFormatter       : new Intl.DateTimeFormat('en-US', {hour: '2-digit', hour12: false, minute: '2-digit'})
                  },
                  stores: {
                      calendars: {
                          module: CalendarsStore,
                          data  : [{active: true, color: 'blue', id: 1, name: 'Work'}]
                      },
                      events: {
                          module: EventsStore,
                          data  : [{
                              allDay    : true,
                              calendarId: 1,
                              id        : 41,
                              title     : 'Architecture summit',
                              startDate : new Date(2026, 4, 12, 0, 0),
                              endDate   : new Date(2026, 4, 14, 23, 59)
                          }, {
                              allDay    : true,
                              calendarId: 1,
                              id        : 42,
                              title     : 'Release freeze',
                              startDate : new Date(2026, 4, 14, 0, 0),
                              endDate   : new Date(2026, 4, 14, 23, 59)
                          }]
                      }
                  }
              }),
              eventStore = provider.getStore('events'),
              weekView   = Neo.create(WeekComponent, {
                  appName,
                  calendarStore  : provider.getStore('calendars'),
                  currentDate    : new Date(2026, 4, 13),
                  enableDrag     : false,
                  endTime        : '24:00',
                  eventStore,
                  intlFormat_time: new Intl.DateTimeFormat('en-US', {hour: '2-digit', hour12: false, minute: '2-digit'}),
                  startTime      : '00:00',
                  weekStartDay   : 0
              }),
              editor     = Neo.create(EditEventContainer, {
                  appName,
                  stateProvider: provider
              }),
              summit     = eventStore.get(41),
              freeze     = eventStore.get(42);

        weekView.timeout = () => Promise.resolve();
        await weekView.initVnode();
        weekView._mounted = true;
        await weekView.afterSetMounted(true, false);

        editor.record = freeze;

        const allDayField   = editor.down({name: 'allDay'}),
              calendarField = editor.down({name: 'calendarId'}),
              startField    = editor.down({name: 'startTime'}),
              endField      = editor.down({name: 'endTime'}),
              titleField    = editor.down({name: 'title'});

        expect(allDayField.checked).toBe(true);
        expect(allDayField.value).toBe(true);
        expect(titleField.value).toBe('Release freeze');
        expect(startField.hidden).toBe(true);
        expect(weekView.getAllDayLanesContainer().cn).toHaveLength(2);

        let resolveFocusTimer;
        // The first timer belongs to the focus leave, later ones to the listeners of the new mount
        editor.timeout        = () => new Promise(resolve => {resolveFocusTimer ??= resolve});
        editor._mounted       = true;
        editor._containsFocus = false;

        const focusLeavePromise = editor.onFocusLeave();

        editor.unmount();
        editor.setSilent({_hidden: false, record: summit});
        editor._mounted = true;
        editor.afterSetMounted(true, false);

        resolveFocusTimer();
        await focusLeavePromise;

        expect(freeze.allDay).toBe(true);
        expect(summit.allDay).toBe(true);
        expect(allDayField.checked).toBe(true);
        expect(allDayField.value).toBe(true);
        expect(titleField.value).toBe('Architecture summit');
        expect(startField.hidden).toBe(true);
        expect(endField.hidden).toBe(true);
        expect(editor.mounted).toBe(true);
        expect(weekView.getAllDayLanesContainer().cn).toHaveLength(2);

        editor.destroy();
        weekView.destroy();
        provider.destroy();
    });

    test('drag:cancel releases week.plugin.DragDrop across event move, event resize, and column drag-to-create without mutating eventStore (#21765)', async () => {
        const DomEvent         = (await import('../../../../src/manager/DomEvent.mjs')).default,
              EventResizable   = (await import('../../../../src/calendar/view/week/plugin/EventResizable.mjs')).default,
              VDomUtil         = (await import('../../../../src/util/VDom.mjs')).default,
              measuredColumns  = [],
              originalDeltas   = Neo.applyDeltas,
              originalDragDrop = Neo.main.addon.DragDrop,
              originalGetRect  = Neo.main.DomAccess.getBoundingClientRect;

        Neo.applyDeltas = async () => {};
        Neo.main.addon.DragDrop = {
            registerZone       : async () => {},
            setConfigs         : async () => ({boundaryContainerRect: {height: 600, left: 0, top: 0, width: 800}}),
            setDragProxyElement: async () => {},
            unregisterZone     : async () => {}
        };
        Neo.main.DomAccess.getBoundingClientRect = async ({id}) => {
            if (Array.isArray(id)) {
                measuredColumns.push(id[1]);

                return [
                    {height: 50, left: 10, top: 225, width: 120, x: 10, y: 225},
                    {height: 600, left: 10, top: 0, width: 120, x: 10, y: 0}
                ]
            }

            return {height: 600, left: 0, top: 0, width: 800, x: 0, y: 0}
        };

        try {
            const calendarStore = Neo.create(CalendarsStore, {data: [{active: true, color: 'blue', id: 1, name: 'Work'}]}),
                  eventStore    = Neo.create(EventsStore, {
                      data: [{
                          calendarId: 1,
                          endDate   : new Date(2026, 4, 12, 10, 0),
                          id        : 101,
                          startDate : new Date(2026, 4, 12, 9, 0),
                          title     : 'Standup'
                      }]
                  }),
                  component     = Neo.create(WeekComponent, {
                      appName,
                      calendarStore,
                      currentDate    : new Date(2026, 4, 13),
                      enableDrag     : true,
                      endTime        : '24:00',
                      eventStore,
                      intlFormat_time: new Intl.DateTimeFormat('en-US', {hour: '2-digit', minute: '2-digit'}),
                      plugins        : [{module: WeekDragDrop, appName}, {module: EventResizable, appName}],
                      startTime      : '00:00',
                      stateProvider  : {
                          data  : {
                              activeCalendarId    : 1,
                              currentDate         : new Date(2026, 4, 13),
                              endTime             : '24:00',
                              events              : {enableResizingAcrossOppositeEdge: true},
                              minimumEventDuration: 30,
                              showWeekends        : true,
                              startTime           : '00:00',
                              weekStartDay        : 0
                          },
                          stores: {calendars: calendarStore, events: eventStore}
                      }
                  });

            component.timeout = () => Promise.resolve();
            await component.initVnode();
            component._mounted = true;
            await component.afterSetMounted(true, false);

            const plugin      = component.getPlugin('calendar-week-dragdrop'),
                  resizable   = component.getPlugin('calendar-week-eventresizable'),
                  eventResult = VDomUtil.find(component.vdom, `${component.id}__101`),
                  sourceCol   = eventResult.parentNode,
                  columns     = component.getColumnContainer().cn.filter(node => node.cls?.includes('neo-c-w-column')),
                  targetCol   = columns.find(col => col.id !== sourceCol.id),
                  eventNodeId = `${component.id}__101`,
                  eventPath   = [
                      {id: eventNodeId,  cls: ['neo-event', 'neo-draggable'], rect: {height: 50, left: 10, top: 225, width: 120}},
                      {id: sourceCol.id, cls: ['neo-c-w-column'],             rect: {height: 600, left: 10, top: 0, width: 120}},
                      {id: component.id, cls: ['neo-calendar-weekcomponent']}
                  ];

            // 1. Event move cancelled via `drag:cancel` (`pointercancel`) resets `plugin.isDragging` and preserves dates
            DomEvent.fire({
                data     : {clientX: 40, clientY: 240, path: eventPath, targetPath: eventPath},
                eventName: 'drag:start',
                windowId : component.windowId
            });
            await expect.poll(() => Boolean(component.eventDragZone?.dragProxy), {interval: 5, timeout: 500}).toBe(true);

            expect(plugin.isDragging).toBe(true);
            plugin.onEventDragMove({
                clientX   : 180,
                clientY   : 360,
                path      : eventPath,
                targetPath: [{id: targetCol.id, cls: ['neo-c-w-column']}]
            });

            DomEvent.fire({
                data     : {dragZoneId: component.eventDragZone.id, path: eventPath, targetPath: eventPath},
                eventName: 'drag:cancel',
                windowId : component.windowId
            });

            expect(plugin.isDragging, 'event move drag:cancel resets isDragging').toBe(false);
            expect(component.eventDragZone.dragProxy).toBeNull();
            expect(+eventStore.get(101).startDate).toBe(+new Date(2026, 4, 12, 9, 0));

            // 2. Event resize cancelled via `drag:cancel` resets both `plugin.isDragging` and `resizable.isDragging`
            resizable.currentNodeName = 'bottom';
            const resizePath = [
                {id: `${eventNodeId}__resize`, cls: ['neo-resizable', 'neo-resizable-bottom']},
                ...eventPath
            ];

            DomEvent.fire({
                data     : {clientX: 40, clientY: 274, path: [...resizePath], targetPath: [...resizePath]},
                eventName: 'drag:start',
                windowId : component.windowId
            });
            await Promise.resolve();
            await Promise.resolve();

            expect(plugin.isDragging).toBe(true);
            expect(resizable.isDragging).toBe(true);

            DomEvent.fire({
                data     : {dragZoneId: component.eventDragZone.id, path: [...resizePath], targetPath: [...resizePath]},
                eventName: 'drag:cancel',
                windowId : component.windowId
            });

            expect(plugin.isDragging, 'resize drag:cancel resets plugin.isDragging').toBe(false);
            expect(resizable.isDragging, 'resize drag:cancel resets resizable.isDragging').toBe(false);
            expect(component.eventDragZone.keepStartDate).toBe(false);

            // 3. Column drag-to-create cancelled via `drag:cancel` removes the provisional 'New Event' and resets state
            const colPath = [
                {id: targetCol.id, cls: ['neo-c-w-column'], rect: {height: 600, left: 140, top: 0, width: 120}},
                {id: component.id, cls: ['neo-calendar-weekcomponent']}
            ];

            await plugin.onColumnDragStart({clientX: 160, clientY: 300, path: colPath, targetPath: colPath});
            expect(plugin.isDragging).toBe(true);
            expect(eventStore.getCount(), 'provisional New Event added during column drag').toBe(2);
            expect(measuredColumns.at(-1)).toBe(targetCol.id);

            DomEvent.fire({
                data     : {dragZoneId: component.eventDragZone.id, path: colPath, targetPath: colPath},
                eventName: 'drag:cancel',
                windowId : component.windowId
            });

            expect(plugin.isDragging, 'column drag:cancel resets plugin.isDragging').toBe(false);
            expect(resizable.isDragging, 'column drag:cancel resets resizable.isDragging').toBe(false);
            expect(eventStore.getCount(), 'column drag:cancel removes provisional New Event').toBe(1);

            component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        } finally {
            Neo.applyDeltas                          = originalDeltas;
            Neo.main.addon.DragDrop                  = originalDragDrop;
            Neo.main.DomAccess.getBoundingClientRect = originalGetRect
        }
    });

    test('destroying a week view also destroys its timeAxis component', () => {
        const componentManager = Neo.manager.Component,
              before           = componentManager.items.length,
              calendarStore    = Neo.create('Neo.calendar.store.Calendars'),
              eventStore       = Neo.create('Neo.calendar.store.Events'),
              component        = Neo.create({
                  className  : 'Neo.calendar.view.week.Component',
                  appName,
                  calendarStore,
                  currentDate: new Date(2026, 4, 13),
                  eventStore
              }),
              {timeAxis} = component;

        expect(timeAxis).toBeDefined();
        component.destroy();
        calendarStore.destroy();
        eventStore.destroy();

        expect(timeAxis.isDestroyed).toBe(true);
        expect(componentManager.items.length).toBe(before)
    });

    test('renders a week of events inside their days with the ids, classes and styles it always had (#24511)', async () => {
        const at = (day, hour, minute=0) => new Date(2026, 4, day, hour, minute);

        const {calendarStore, component, eventStore} = await createCalendarFixture({
            eventsData: [
                {calendarId: 1, endDate: at(13, 10),     id: 1, startDate: at(13, 9),     title: 'Standup'},
                {calendarId: 2, endDate: at(13, 11),     id: 2, startDate: at(13, 9, 30), title: 'Review'},
                {calendarId: 1, endDate: at(14, 23, 30), id: 3, startDate: at(14, 23),    title: 'Late call'},
                {calendarId: 1, endDate: at(15, 23, 59), id: 4, startDate: at(15, 22),    title: 'Release'},
                {allDay: true, calendarId: 1, endDate: at(13, 23, 59), id: 5, startDate: at(12, 0), title: 'Freeze'}
            ]
        });

        const viewId = component.id,
              node   = ({calendar='Work', color='blue', day, extra=[], height, id, left, start, end, title, top, width='calc(100% - 1px)'}) => ({
                  'aria-label': `${title}, May ${day}, 2026, ${start} – ${end}, ${calendar}`,
                  cls         : ['neo-event', 'neo-draggable', `neo-${color}`, ...extra],
                  flag        : id,
                  id          : `${viewId}__${id}`,
                  role        : 'button',
                  tabIndex    : -1,
                  cn          : [
                      {cls: ['neo-event-time'],                       id: `${viewId}__time__${id}`,    text: start},
                      {cls: ['neo-event-title'],                      id: `${viewId}__title__${id}`,   text: title},
                      {cls: ['neo-event-time', 'neo-event-end-time'], id: `${viewId}__enddate__${id}`, removeDom: true, text: end}
                  ],
                  style   : {height: `calc(${height}% - 2px)`, ...(left ? {left} : {}), top: `calc(${top}% + 1px)`, width}
              });

        expect(getColumnNodes(component)).toEqual({
            '2026-05-13': [
                node({day: 13, end: '10:00', height: 4.167, id: 1, left: '0%',  start: '09:00', title: 'Standup', top: 37.5,   width: 'calc(50% - 1px)'}),
                node({calendar: 'Team', color: 'green', day: 13, end: '11:00', height: 6.25, id: 2, left: '50%', start: '09:30', title: 'Review', top: 39.583, width: 'calc(50% - 1px)'})
            ],
            '2026-05-14': [node({day: 14, end: '23:30', extra: ['neo-overflow'], height: 2.083, id: 3, start: '23:00', title: 'Late call', top: 95.833})],
            '2026-05-15': [node({day: 15, end: '23:59', height: 8.264, id: 4, start: '22:00', title: 'Release', top: 91.667})]
        });

        expect(component.getAllDayLanesContainer().cn).toEqual([{
            'aria-label': 'Freeze, May 12\u2009–\u200913, 2026, All day, Work',
            cls         : ['neo-allday-event', 'neo-blue'],
            flag        : 5,
            id          : `${viewId}__allday__5`,
            role        : 'button',
            tabIndex    : 0,
            style       : {height: '22px', left: 'calc(42.8571% + 1px)', top: '2px', width: 'calc(9.5238% - 3px)'},
            cn          : [{cls: ['neo-event-title'], id: `${viewId}__allday__5__title`, text: 'Freeze'}]
        }]);

        component.destroy();
        calendarStore.destroy();
        eventStore.destroy()
    });

    test('draws an event over midnight once per day, each part clipped to its day, in the week and the day view (#24511)', async () => {
        for (const module of [WeekComponent, DayComponent]) {
            const {calendarStore, component, eventStore} = await createCalendarFixture({
                currentDate: new Date(2026, 4, 14),
                module,
                eventsData : [{calendarId: 1, endDate: new Date(2026, 4, 14, 2), id: 1, startDate: new Date(2026, 4, 13, 22), title: 'Night shift'}]
            });

            const viewId = component.id,
                  part   = (suffix, continues, top, tabIndex) => ({
                      'aria-label': 'Night shift, May 13\u2009–\u200914, 2026, 22:00 – 02:00, Work',
                      cls         : ['neo-event', 'neo-blue', `neo-continues-${continues}`],
                      flag        : 1,
                      id          : `${viewId}__1${suffix}`,
                      role        : 'button',
                      tabIndex,
                      cn          : [
                          {cls: ['neo-event-time'],                       id: `${viewId}__time__1${suffix}`,    text: '22:00'},
                          {cls: ['neo-event-title'],                      id: `${viewId}__title__1${suffix}`,   text: 'Night shift'},
                          {cls: ['neo-event-time', 'neo-event-end-time'], id: `${viewId}__enddate__1${suffix}`, removeDom: true, text: '02:00'}
                      ],
                      style   : {height: 'calc(8.333% - 2px)', top: `calc(${top}% + 1px)`, width: 'calc(100% - 1px)'}
                  });

            expect(getColumnNodes(component)).toEqual({
                '2026-05-13': [part('', 'after', 91.667, module === WeekComponent ? 0 : -1)],
                '2026-05-14': [part('__2026-05-14', 'before', 0, module === DayComponent ? 0 : -1)]
            });
            expect(component.getAllDayLanesContainer().cn).toEqual([]);

            // An end at midnight does not reach the day which begins then
            eventStore.get(1).set({endDate: new Date(2026, 4, 14, 0)});

            expect(Object.keys(getColumnNodes(component))).toEqual(['2026-05-13']);
            expect(getColumnNodes(component)['2026-05-13'].map(node => node.id)).toEqual([`${viewId}__1`]);
            expect(getColumnNodes(component)['2026-05-13'][0].cls.filter(cls => cls.startsWith('neo-continues'))).toEqual([]);

            component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        }
    });

    test('draws a timed event of a day or more as a bar in the all-day row, not in a day column (#24511)', async () => {
        const {calendarStore, component, eventStore} = await createCalendarFixture({
            eventsData: [
                {calendarId: 1, endDate: new Date(2026, 4, 14, 15), id: 1, startDate: new Date(2026, 4, 12, 10), title: 'Conference'},
                {calendarId: 1, endDate: new Date(2026, 4, 20,  0), id: 2, startDate: new Date(2026, 4, 18, 10), title: 'Until midnight'}
            ]
        });

        expect(getColumnNodes(component)).toEqual({});
        expect(component.getAllDayContainer().removeDom).toBe(false);
        expect(component.getAllDayLanesContainer().cn.map(bar => [bar.flag, bar.cls, bar.style.left, bar.style.width])).toEqual([
            [1, ['neo-allday-event', 'neo-blue'], 'calc(42.8571% + 1px)', 'calc(14.2857% - 3px)'],
            [2, ['neo-allday-event', 'neo-blue'], 'calc(71.4286% + 1px)', 'calc(9.5238% - 3px)']
        ]);

        component.destroy();
        calendarStore.destroy();
        eventStore.destroy()
    });

    test.describe('dragging an all-day bar (#24518)', () => {
        let appliedDeltas,
            originalApplyDeltas,
            originalDragDrop;

        test.beforeEach(() => {
            appliedDeltas      = [];
            originalApplyDeltas = Neo.applyDeltas;
            originalDragDrop    = Neo.main.addon.DragDrop;

            Neo.applyDeltas = async (windowId, deltas) => {
                appliedDeltas.push(...(Array.isArray(deltas) ? deltas : [deltas]))
            };
            Neo.main.addon.DragDrop = {
                registerZone       : async () => {},
                setConfigs         : async () => ({}),
                setDragProxyElement: async () => {},
                unregisterZone     : async () => {}
            };
            Neo.main.DomAccess.getBoundingClientRect = async ({id}) => {
                if (!Array.isArray(id)) {
                    return {height: 600, left: 0, top: 0, width: 2100, x: 0, y: 0}
                }

                return id.map((nodeId, index) => index === 0
                    ? {height: 22, left: 1000, top: 2, width: 100, x: 1000, y: 2}
                    : {height: 48, left: 0, top: 0, width: 2100, x: 0, y: 0})
            }
        });

        test.afterEach(() => {
            Neo.applyDeltas         = originalApplyDeltas;
            Neo.main.addon.DragDrop = originalDragDrop
        });

        const createDraggableWeek = (eventsData, config={}) => createCalendarFixture({
            config     : {enableDrag: true, plugins: [{module: WeekDragDrop, appName}], ...config},
            currentDate: config.currentDate || new Date(2026, 4, 13),
            eventsData
        });

        const getBarPointer = (component, recordId, day) => {
            const bar      = component.getAllDayLanesContainer().cn.find(node => node.flag === recordId),
                  days     = component.getColumnContainer().cn.filter(node => !node.removeDom).map(node => node.flag),
                  lanes    = component.getAllDayLanesContainer(),
                  dayIndex = days.indexOf(day),
                  path     = [
                      {id: bar.id, cls: bar.cls, rect: {height: 22, left: 1000, top: 2, width: 100, x: 1000, y: 2}},
                      {id: lanes.id, cls: ['neo-allday-lanes'], rect: {height: 48, left: 0, top: 0, width: days.length * 100, x: 0, y: 0}},
                      {id: component.id, cls: ['neo-calendar-weekcomponent']}
                  ];

            return {clientX: (dayIndex + .5) * 100, clientY: 12, path, targetPath: path}
        };

        test('moves a single-day bar to the drop day through the DOM listeners', async () => {
            const {calendarStore, component, eventStore} = await createDraggableWeek([{
                      allDay   : true, calendarId: 1, endDate: new Date(2026, 4, 13, 23, 59), id: 1,
                      startDate: new Date(2026, 4, 13), title: 'Release freeze'
                  }]),
                  DomEvent      = (await import('../../../../src/manager/DomEvent.mjs')).default,
                  pointer       = getBarPointer(component, 1, '2026-05-13'),
                  recordChanges = [],
                  fire          = (eventName, data) => DomEvent.fire({data, eventName, windowId: component.windowId});

            eventStore.on('recordChange', data => recordChanges.push(data));
            expect(pointer.path[0].cls).toContain('neo-draggable');

            fire('drag:start', pointer);

            const dragZone = component.eventDragZone;
            await expect.poll(() => Boolean(dragZone?.dragProxy), {interval: 5, timeout: 500}).toBe(true);

            expect(dragZone.anchorDay).toBe('2026-05-13');
            expect(dragZone.proxyParentId).toBe(component.getAllDayLanesContainer().id);
            expect(dragZone.dragProxy.parentId).toBe(component.getAllDayLanesContainer().id);

            fire('drag:move', {...pointer, clientX: 1150, clientY: 500});
            expect(dragZone.dropDay).toBe('2026-05-14');
            expect(appliedDeltas).toContainEqual({id: dragZone.dragProxy.id, style: {left: '1100px'}});

            fire('drag:end', pointer);

            const record = eventStore.get(1);
            expect(recordChanges.map(change => change.record.id)).toEqual([1]);
            expect(+record.startDate).toBe(+new Date(2026, 4, 14));
            expect(+record.endDate).toBe(+new Date(2026, 4, 14, 23, 59));
            expect(component.getPlugin('calendar-week-dragdrop').isDragging).toBe(false);
            expect(dragZone.anchorDay).toBeNull();
            expect(dragZone.dropDay).toBeNull();
            expect(dragZone.dragProxy).toBeNull();
            expect(appliedDeltas).toContainEqual({id: 'document.body', cls: {add: ['neo-cursor-move']}});
            expect(appliedDeltas).toContainEqual({id: 'document.body', cls: {remove: ['neo-cursor-move']}});

            component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        });

        test('moves a timed bar from its third day by one calendar day and keeps its clock times across DST', async () => {
            const originalTimeZone = process.env.TZ;

            process.env.TZ = 'America/New_York';

            try {
                const {calendarStore, component, eventStore} = await createDraggableWeek([{
                          calendarId: 1, endDate: new Date('2026-03-07T15:00:00'), id: 1,
                          startDate : new Date('2026-03-05T10:00:00'), title: 'Architecture summit'
                      }], {currentDate: new Date(2026, 2, 4), weekStartDay: 1}),
                      DomEvent      = (await import('../../../../src/manager/DomEvent.mjs')).default,
                      pointer       = getBarPointer(component, 1, '2026-03-07'),
                      recordChanges = [],
                      fire          = (eventName, data) => DomEvent.fire({data, eventName, windowId: component.windowId});

                eventStore.on('recordChange', data => recordChanges.push(data));
                fire('drag:start', pointer);

                const dragZone = component.eventDragZone;
                await expect.poll(() => Boolean(dragZone?.dragProxy), {interval: 5, timeout: 500}).toBe(true);
                expect(dragZone.anchorDay).toBe('2026-03-07');

                fire('drag:move', {...pointer, clientX: pointer.clientX + 100});
                fire('drag:end', pointer);

                const record = eventStore.get(1);
                expect(recordChanges.map(change => change.record.id)).toEqual([1]);
                expect(+record.startDate).toBe(+new Date('2026-03-06T10:00:00'));
                expect(+record.endDate).toBe(+new Date('2026-03-08T15:00:00'));
                expect(record.endDate.getHours()).toBe(15);

                component.destroy();
                calendarStore.destroy();
                eventStore.destroy()
            } finally {
                if (originalTimeZone === undefined) {
                    delete process.env.TZ
                } else {
                    process.env.TZ = originalTimeZone
                }
            }
        });

        test('a drop on the grabbed day and a cancelled drag change no field and restore the row', async () => {
            const {calendarStore, component, eventStore} = await createDraggableWeek([{
                      allDay   : true, calendarId: 1, endDate: new Date(2026, 4, 14, 23, 59), id: 1,
                      startDate: new Date(2026, 4, 12), title: 'Release freeze'
                  }]),
                  DomEvent      = (await import('../../../../src/manager/DomEvent.mjs')).default,
                  plugin        = component.getPlugin('calendar-week-dragdrop'),
                  record        = eventStore.get(1),
                  initialDates  = [+record.startDate, +record.endDate],
                  initialStyle  = {...component.getAllDayLanesContainer().cn[0].style},
                  recordChanges = [],
                  updateEvents  = component.updateEvents.bind(component),
                  fire          = (eventName, data) => DomEvent.fire({data, eventName, windowId: component.windowId});
            let redraws = 0;

            component.updateEvents = (...args) => {redraws++; return updateEvents(...args)};
            eventStore.on('recordChange', data => recordChanges.push(data));

            let pointer = getBarPointer(component, 1, '2026-05-13');
            fire('drag:start', pointer);
            await expect.poll(() => Boolean(component.eventDragZone?.dragProxy), {interval: 5, timeout: 500}).toBe(true);
            fire('drag:move', {...pointer, clientX: pointer.clientX + 200});
            fire('drag:move', pointer);
            fire('drag:end', pointer);

            expect(recordChanges).toEqual([]);
            expect([+record.startDate, +record.endDate]).toEqual(initialDates);
            expect(redraws).toBe(1);
            expect(component.getAllDayLanesContainer().cn[0].style).toEqual(initialStyle);

            pointer = getBarPointer(component, 1, '2026-05-13');
            fire('drag:start', pointer);
            await expect.poll(() => Boolean(component.eventDragZone?.dragProxy), {interval: 5, timeout: 500}).toBe(true);
            fire('drag:move', {...pointer, clientX: pointer.clientX + 200});
            fire('drag:cancel', pointer);

            expect(recordChanges).toEqual([]);
            expect([+record.startDate, +record.endDate]).toEqual(initialDates);
            expect(redraws).toBe(2);
            expect(plugin.isDragging).toBe(false);
            expect(plugin.isBarDragging).toBe(false);
            expect(component.eventDragZone.anchorDay).toBeNull();
            expect(component.eventDragZone.dropDay).toBeNull();
            expect(component.eventDragZone.dragProxy).toBeNull();
            expect(component.getAllDayLanesContainer().cn[0].style).toEqual(initialStyle);

            component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        });

        test('without enableDrag a bar has no drag class and starts no drag, including after a runtime toggle', async () => {
            const {calendarStore, component, eventStore} = await createDraggableWeek([{
                      allDay   : true, calendarId: 1, endDate: new Date(2026, 4, 13, 23, 59), id: 1,
                      startDate: new Date(2026, 4, 13), title: 'Release freeze'
                  }], {enableDrag: false}),
                  DomEvent = (await import('../../../../src/manager/DomEvent.mjs')).default,
                  plugin   = component.getPlugin('calendar-week-dragdrop'),
                  bar      = () => component.getAllDayLanesContainer().cn[0];

            expect(bar().cls).not.toContain('neo-draggable');

            component.enableDrag = true;
            expect(bar().cls).toContain('neo-draggable');
            component.enableDrag = false;
            expect(bar().cls).not.toContain('neo-draggable');

            const pointer = getBarPointer(component, 1, '2026-05-13');
            DomEvent.fire({data: pointer, eventName: 'drag:start', windowId: component.windowId});

            expect(component.eventDragZone).toBeFalsy();
            expect(plugin.isDragging).toBe(false);
            expect(plugin.isBarDragging).toBe(false);

            component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        });
    });

    test('offers no drag and no resize handle on a part of a split event, and opens the edit form for it (#24511)', async () => {
        const VDomUtil      = (await import('../../../../src/util/VDom.mjs')).default,
              calendarStore = Neo.create(CalendarsStore, {data: [{active: true, color: 'blue', id: 1, name: 'Work'}]}),
              eventStore    = Neo.create(EventsStore, {data: [
                  {calendarId: 1, endDate: new Date(2026, 4, 14,  2), id: 1, startDate: new Date(2026, 4, 13, 22), title: 'Night shift'},
                  {calendarId: 1, endDate: new Date(2026, 4, 15, 10), id: 2, startDate: new Date(2026, 4, 15,  9), title: 'Standup'}
              ]}),
              {component}   = await createCalendarFixture({
                  config: {
                      calendarStore,
                      enableDrag   : true,
                      eventStore,
                      stateProvider: {
                          data: {
                              activeCalendarId    : 1,
                              currentDate         : new Date(2026, 4, 13),
                              endTime             : '24:00',
                              events              : {enableDrag: true, enableEdit: true, enableResizingAcrossOppositeEdge: true},
                              minimumEventDuration: 30,
                              showWeekends        : true,
                              startTime           : '00:00',
                              weekStartDay        : 0
                          },
                          stores: {calendars: calendarStore, events: eventStore}
                      }
                  }
              });

        await expect.poll(() => Boolean(component.getPlugin('calendar-week-eventresizable'))).toBe(true);

        const viewId    = component.id,
              dragDrop  = component.getPlugin('calendar-week-dragdrop'),
              resizable = component.getPlugin('calendar-week-eventresizable'),
              getNode   = id => VDomUtil.find(component.vdom, id).vdom,
              // the pointer at the bottom edge of the node, where a resize handle appears
              hover     = id => resizable.onMouseMove({
                  clientX: 40,
                  clientY: 249,
                  path   : [{cls: getNode(id).cls, id, rect: {height: 50, width: 120, x: 10, y: 200}}]
              }),
              laterPart = `${viewId}__1__2026-05-14`;

        for (const id of [`${viewId}__1`, laterPart]) {
            expect(getNode(id).cls).not.toContain('neo-draggable');

            hover(id);
            expect(getNode(id).cn).toHaveLength(3)
        }

        hover(`${viewId}__2`);
        expect(getNode(`${viewId}__2`).cls).toContain('neo-draggable');
        expect(getNode(`${viewId}__2`).cn.at(-1).cls).toEqual(['neo-resizable', 'neo-resizable-bottom']);

        // Without the drag class the column takes the press, and it starts no new event on top of a part
        const column = component.getColumnContainer().cn.find(col => col.flag === '2026-05-14'),
              path   = [{cls: column.cls, id: column.id, rect: {height: 600, left: 10, top: 0, width: 120}}];

        await dragDrop.onColumnDragStart({clientX: 40, clientY: 20, path, targetPath: [{cls: getNode(laterPart).cls, id: laterPart}, ...path]});
        expect(eventStore.getCount()).toBe(2);

        const editor = {style: {}, initVnode() {}, setSilent(values) {Object.assign(this, values)}};

        component.owner = {editEventContainer: editor};
        component.onEventDoubleClick({
            path: [{cls: getNode(laterPart).cls, id: laterPart, offsetLeft: 0, rect: {width: 120}}, ...path]
        });

        expect(editor.record).toBe(eventStore.get(1));
        expect(editor.parentId).toBe(column.id);
        expect(editor.style).toEqual({left: '135px', top: 'calc(0% + 1px)'});

        component.destroy();
        calendarStore.destroy();
        eventStore.destroy()
    });

    test('the event handlers of week.plugin.DragDrop do nothing with a drag reported from a part of a split event (#24511)', async () => {
        const {calendarStore, component, eventStore} = await createCalendarFixture({
            config    : {enableDrag: true, plugins: [{module: WeekDragDrop, appName}]},
            eventsData: [
                {calendarId: 1, endDate: new Date(2026, 4, 14,  2), id: 1, startDate: new Date(2026, 4, 13, 22), title: 'Night shift'},
                {calendarId: 1, endDate: new Date(2026, 4, 15, 10), id: 2, startDate: new Date(2026, 4, 15,  9), title: 'Standup'}
            ]
        });

        const VDomUtil = (await import('../../../../src/util/VDom.mjs')).default,
              calls    = [],
              spy      = name => () => calls.push(name),
              viewId   = component.id,
              dragDrop = component.getPlugin('calendar-week-dragdrop'),
              getData  = id => ({clientX: 40, clientY: 20, path: [{cls: VDomUtil.find(component.vdom, id).vdom.cls, id}]}),
              record   = eventStore.get(1),
              dates    = [+record.startDate, +record.endDate],
              // a zone which the drag before this one left behind
              zone     = {
                  addBodyCursorCls   : spy('addBodyCursorCls'),
                  destroy() {},
                  dragEnd            : spy('dragEnd'),
                  dragMove           : spy('dragMove'),
                  dragStart          : spy('dragStart'),
                  removeBodyCursorCls: spy('removeBodyCursorCls'),
                  set                : spy('set'),
                  un() {}
              };

        component.eventDragZone = zone;

        for (const id of [`${viewId}__1`, `${viewId}__1__2026-05-14`]) {
            dragDrop.onEventDragStart(getData(id));
            expect(dragDrop.isDragging).toBe(false);

            dragDrop.onEventDragMove(getData(id));
            dragDrop.onEventDragEnd(getData(id));

            dragDrop.isDragging = true;
            dragDrop.onEventDragCancel(getData(id));
            dragDrop.isDragging = false
        }

        expect(calls).toEqual([]);
        expect([+record.startDate, +record.endDate]).toEqual(dates);

        // the move and the end of a refused start must not reach for a zone which does not exist yet
        component.eventDragZone = null;
        dragDrop.onEventDragMove(getData(`${viewId}__1`));
        dragDrop.onEventDragEnd(getData(`${viewId}__1`));

        // an event inside its day still reaches the zone
        component.eventDragZone = zone;
        dragDrop.isDragging     = true;
        dragDrop.onEventDragMove(getData(`${viewId}__2`));
        dragDrop.onEventDragEnd(getData(`${viewId}__2`));
        expect(calls).toEqual(['dragMove', 'dragEnd', 'removeBodyCursorCls']);

        component.destroy();
        calendarStore.destroy();
        eventStore.destroy()
    });

    test('a resize of an event which ends at midnight stays on its day (#24511)', async () => {
        const originalApplyDeltas = Neo.applyDeltas,
              originalDragDrop    = Neo.main.addon.DragDrop;

        Neo.applyDeltas         = async () => {};
        Neo.main.addon.DragDrop = {registerZone: async () => {}, unregisterZone: async () => {}};

        try {
            const {calendarStore, component, eventStore} = await createCalendarFixture({
                      config    : {plugins: [{module: WeekDragDrop, appName}]},
                      eventsData: [{calendarId: 1, endDate: new Date(2026, 4, 14, 0), id: 1, startDate: new Date(2026, 4, 13, 22), title: 'Until midnight'}]
                  }),
                  record   = eventStore.get(1),
                  dragZone = component.getPlugin('calendar-week-dragdrop').getEventDragZone({
                      dragElement                     : {cls: ['neo-event'], cn: [], id: `${component.id}__1`},
                      enableResizingAcrossOppositeEdge: true,
                      eventRecord                     : record,
                      proxyParentId                   : component.getColumnContainer().cn.find(col => col.flag === '2026-05-13').id
                  });

            // A column of 960px holds 96 intervals of 10px: the event starts at 880px, and its bottom edge goes 20px up
            Object.assign(dragZone, {columnHeight: 960, columnTop: 0, eventDuration: 120, keepStartDate: true, offsetY: 80});
            dragZone.dragProxy = {id: 'proxy', vdom: {cn: [{id: 'time'}, {id: 'title'}, {id: 'endTime'}]}};
            dragZone.dragMove({clientY: 940, targetPath: []});
            dragZone.dragProxy = null;
            dragZone.dragEnd({});

            expect(+record.startDate).toBe(+new Date(2026, 4, 13, 22));
            expect(+record.endDate).toBe(+new Date(2026, 4, 13, 23, 30));
            expect(eventStore.isBarRecord(record)).toBe(false);

            component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        } finally {
            Neo.applyDeltas         = originalApplyDeltas;
            Neo.main.addon.DragDrop = originalDragDrop
        }
    });

    test('EditEventContainer limits neither time field by the other for an event which ends on a later day (#24511)', async () => {
        const provider = Neo.create(StateProvider, {
                  appName,
                  data: {
                      endTime             : '24:00',
                      minimumEventDuration: 30,
                      startTime           : '00:00',
                      timeFormatter       : new Intl.DateTimeFormat('en-US', {hour: '2-digit', hour12: false, minute: '2-digit'})
                  },
                  stores: {
                      calendars: {
                          module: CalendarsStore,
                          data  : [{active: true, color: 'blue', id: 1, name: 'Work'}]
                      },
                      events: {
                          module: EventsStore,
                          data  : [
                              {calendarId: 1, endDate: new Date(2026, 4, 14,  2), id: 1, startDate: new Date(2026, 4, 13, 22), title: 'Night shift'},
                              {calendarId: 1, endDate: new Date(2026, 4, 13, 10), id: 2, startDate: new Date(2026, 4, 13,  9), title: 'Standup'}
                          ]
                      }
                  }
              }),
              eventStore = provider.getStore('events'),
              editor     = Neo.create(EditEventContainer, {appName, stateProvider: provider}),
              overnight  = eventStore.get(1);

        editor.record = overnight;

        const startField = await editor.getField('startTime'),
              endField   = await editor.getField('endTime'),
              titleField = await editor.getField('title'),
              getBounds  = () => [startField.minValue, startField.maxValue, endField.minValue, endField.maxValue];

        expect([startField.value, endField.value]).toEqual(['22:00', '02:00']);
        expect(getBounds()).toEqual(['00:00', '23:59', '00:00', '23:59']);

        titleField.value = 'Night watch';
        expect(overnight.title).toBe('Night watch');

        // a record inside one day keeps the limits, also in the fields which held the other one
        editor.record = eventStore.get(2);
        expect(getBounds()).toEqual(['00:00', '09:30', '09:30', '23:59']);

        editor.record = overnight;
        expect(getBounds()).toEqual(['00:00', '23:59', '00:00', '23:59']);

        // each time stays on its own day
        startField.value = '21:00';
        endField  .value = '03:00';
        await editor.getField('endTime');

        expect(overnight).toMatchObject({endDate: new Date(2026, 4, 14, 3), startDate: new Date(2026, 4, 13, 21)});
        expect(getBounds()).toEqual(['00:00', '23:59', '00:00', '23:59']);

        editor.destroy();
        provider.destroy()
    });

    test('EditEventContainer offers the event\'s own times when it lies outside the visible hours (#24545)', async () => {
        const provider = Neo.create(StateProvider, {
                  appName,
                  data: {
                      endTime             : '19:00',
                      minimumEventDuration: 30,
                      startTime           : '08:00',
                      timeFormatter       : new Intl.DateTimeFormat('en-US', {hour: '2-digit', hour12: false, minute: '2-digit'})
                  },
                  stores: {
                      calendars: {
                          module: CalendarsStore,
                          data  : [{active: true, color: 'blue', id: 1, name: 'Work'}]
                      },
                      events: {
                          module: EventsStore,
                          data  : [
                              {calendarId: 1, endDate: new Date(2026, 4, 13, 7),  id: 1, startDate: new Date(2026, 4, 13, 6),  title: 'Early'},
                              {calendarId: 1, endDate: new Date(2026, 4, 14, 2),  id: 2, startDate: new Date(2026, 4, 13, 22), title: 'Night shift'},
                              {calendarId: 1, endDate: new Date(2026, 4, 13, 10), id: 3, startDate: new Date(2026, 4, 13, 9),  title: 'Standup'}
                          ]
                      }
                  }
              }),
              eventStore = provider.getStore('events'),
              editor     = Neo.create(EditEventContainer, {appName, stateProvider: provider});

        // AC-1: an early event gets its own times into both lists
        editor.record = eventStore.get(1);

        let endField   = await editor.getField('endTime'),
            startField = await editor.getField('startTime'),
            getBounds  = () => [startField.minValue, startField.maxValue, endField.minValue, endField.maxValue];

        expect([startField.value, endField.value]).toEqual(['06:00', '07:00']);
        expect(getBounds()).toEqual(['00:00', '06:30', '06:30', '23:59']);

        // AC-2: an overnight event gets the whole day in both lists
        editor.record = eventStore.get(2);
        expect(getBounds()).toEqual(['00:00', '23:59', '00:00', '23:59']);
        expect([startField.value, endField.value]).toEqual(['22:00', '02:00']);

        // the change listeners keep all four limits on the same rule; the end write lands on the
        // event's own end day, so the event becomes a multi-day one with both times inside
        startField.value = '09:00';
        await editor.getField('endTime');
        expect(getBounds()).toEqual(['00:00', '23:59', '00:00', '23:59']);

        endField.value = '10:00';
        await editor.getField('startTime');
        expect(getBounds()).toEqual(['08:00', '19:00', '08:00', '19:00']);

        // AC-3: an event inside the visible hours keeps today's limits
        editor.record = eventStore.get(3);
        expect(getBounds()).toEqual(['08:00', '09:30', '09:30', '19:00']);

        editor.destroy();
        provider.destroy()
    });

    test('EditEventContainer compares the times of day in minutes, also in the default 12-hour format (#24545)', async () => {
        const provider = Neo.create(StateProvider, {
                  appName,
                  data: {
                      endTime             : '19:00',
                      minimumEventDuration: 30,
                      startTime           : '08:00',
                      // MainContainerStateProvider's default: en-US renders 12 hours with a day period
                      timeFormatter       : new Intl.DateTimeFormat('en-US', {hour: '2-digit', minute: '2-digit'})
                  },
                  stores: {
                      calendars: {
                          module: CalendarsStore,
                          data  : [{active: true, color: 'blue', id: 1, name: 'Work'}]
                      },
                      events: {
                          module: EventsStore,
                          data  : [
                              {calendarId: 1, endDate: new Date(2026, 4, 13, 15), id: 1, startDate: new Date(2026, 4, 13, 14), title: 'Lunch talk'},
                              {calendarId: 1, endDate: new Date(2026, 4, 13, 23), id: 2, startDate: new Date(2026, 4, 13, 22), title: 'Night shift'}
                          ]
                      }
                  }
              }),
              eventStore = provider.getStore('events'),
              editor     = Neo.create(EditEventContainer, {appName, stateProvider: provider});

        // AC-3: an afternoon event keeps the visible hours, and its lists hold its own times
        editor.record = eventStore.get(1);

        let endField   = await editor.getField('endTime'),
            startField = await editor.getField('startTime'),
            getBounds  = () => [startField.minValue, startField.maxValue, endField.minValue, endField.maxValue];

        expect([startField.value, endField.value]).toEqual(['14:00', '15:00']);
        expect(getBounds()).toEqual(['08:00', '14:30', '14:30', '19:00']);
        expect(startField.collection.items[0].value).toBe('08:00 AM');
        expect(startField.collection.items.at(-1).value).toBe('02:30 PM');
        expect(endField.collection.items.at(-1).value).toBe('07:00 PM');

        // a late event gets the whole day in both lists, still honouring the minimum duration between its own times
        editor.record = eventStore.get(2);
        expect(getBounds()).toEqual(['00:00', '22:30', '22:30', '23:59']);
        expect(startField.collection.items[0].value).toBe('12:00 AM');
        expect(startField.collection.items.at(-1).value).toBe('10:30 PM');

        editor.destroy();
        provider.destroy()
    });

    test('arrow keys move one tab stop through the visible appointments, and Enter opens what a double click opens (#25232)', async () => {
        for (const module of [WeekComponent, DayComponent]) {
            const eventsData = [
                      {calendarId: 1, endDate: new Date(2026, 4, 14,  2), id: 4,  startDate: new Date(2026, 4, 13, 22), title: 'Night shift'},
                      {calendarId: 1, endDate: new Date(2026, 4, 13, 10), id: 10, startDate: new Date(2026, 4, 13,  9), title: 'Stand-up'},
                      {calendarId: 2, endDate: new Date(2026, 4, 13, 10), id: 2,  startDate: new Date(2026, 4, 13,  9), title: 'Review'},
                      {allDay: true, calendarId: 1, endDate: new Date(2026, 4, 13, 23, 59), id: 3, startDate: new Date(2026, 4, 13), title: 'Freeze'},
                      {calendarId: 1, endDate: new Date(2026, 4,  4, 10), id: 5,  startDate: new Date(2026, 4,  4,  9), title: 'Last week'}
                  ],
                  {calendarStore, component, eventStore} = await createCalendarFixture({eventsData, module}),
                  isWeek  = module === WeekComponent,
                  first   = component.getAllDayEventId(3),
                  ids     = [first, component.getEventId(2), component.getEventId(10), component.getEventId(4), ...(isWeek ? [`${component.getEventId(4)}__2026-05-14`] : [])],
                  opened  = [],
                  focused = [],
                  stops   = () => component.getAppointments(component.getSlots()).filter(node => node.tabIndex === 0).map(node => node.id),
                  path    = id => [{cls: component.getVdomChild(id).cls, id, offsetLeft: 0, rect: {width: 120}}, {cls: [], id: 'parent'}],
                  press   = (key, id) => component.onAppointmentNavKey({key, path: path(id)});

            component.focus = data => focused.push(data.id || data);
            component.owner = {editEventContainer: {style: {}, initVnode() {opened.push([this.record.id, this.parentId, this.style])}, setSilent(values) {Object.assign(this, values)}}};
            Object.defineProperty(component, 'data', {value: {events: {enableEdit: true}}});

            // without a layout, the middle third of the rendered slots counts as visible
            component.visibleSlotIds = null;
            component.refreshTabStop();

            expect(component.getVisibleAppointments().map(node => node.id)).toEqual(ids);
            expect(stops()).toEqual([first]);

            ids.slice(0, -1).forEach(id => press('ArrowRight', id));
            expect(focused).toEqual(ids.slice(1));
            expect(stops()).toEqual([ids.at(-1)]);

            press('ArrowDown', ids.at(-1));
            press('ArrowUp',   ids[1]);
            press('ArrowLeft', first);
            expect(focused.slice(ids.length - 1)).toEqual([first]);

            // A key inside the editor, which hangs in a day column, is not for the view
            component.onAppointmentNavKey({key: 'ArrowRight', path: [{cls: ['neo-textfield-input'], id: 'input'}, ...path(first)]});
            component.onAppointmentOpenKey({path: [{cls: ['neo-textfield-input'], id: 'input'}, ...path(first)]});
            expect(stops()).toEqual([first]);
            expect(opened).toEqual([]);

            for (const id of [first, ids[2]]) {
                component.onAppointmentOpenKey({path: path(id)});
                component.onEventDoubleClick({path: path(id)});

                expect(opened.splice(0).map(JSON.stringify).reduce((a, b) => a === b && a)).toContain(`[${id === first ? 3 : 10},"parent",`);
                expect(stops()).toEqual([id])
            }

            component.data.events.enableEdit = false;
            component.onAppointmentOpenKey({path: path(first)});
            expect(opened).toEqual([]);

            // The tab stop stays with its record, and leaves with it
            eventStore.get(10).set({allDay: true});
            expect(stops()).toEqual([component.getAllDayEventId(10)]);
            eventStore.remove(10);
            expect(stops()).toEqual([first]);

            component.visibleSlotIds = new Set();
            component.refreshTabStop();
            expect(stops()).toEqual([]);

            component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        }
    });
});

test.describe('setFirstColumnDate week-start wrap', () => {
    const anchor = (weekStartDay, showWeekends, columnsBuffer = 0) => {
        const date = new Date(2026, 11, 27); // Sunday
        WeekComponent.prototype.setFirstColumnDate.call({weekStartDay, showWeekends, columnsBuffer}, date);
        return date;
    };
    test('Sunday with weekStartDay 1 anchors to the previous Monday', () => {
        const date = anchor(1, true);
        expect([date.getFullYear(), date.getMonth(), date.getDate()]).toEqual([2026, 11, 21]);
    });
    test('Sunday with weekStartDay 1 and showWeekends false does not jump ahead', () => {
        expect(anchor(1, false).getDate()).toBe(21);
    });
    test('Sunday with weekStartDay 6 anchors to Saturday', () => {
        expect(anchor(6, true).getDate()).toBe(26);
        expect(anchor(1, true, 7).getDate()).toBe(14);
    });
});
