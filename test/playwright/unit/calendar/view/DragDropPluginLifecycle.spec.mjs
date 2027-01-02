/**
 * @file test/playwright/unit/calendar/view/DragDropPluginLifecycle.spec.mjs
 * @summary Unit tests covering `destroy()` teardown, short column drag-end safety, async destroy guards,
 * and null `eventDragZone` / `VDomUtil.find` / resizable plugin guards on week and month calendar `DragDrop` plugins.
 */
import {setup} from '../../../setup.mjs';

const appName = 'CalendarDragDropPluginLifecycleTest';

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

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import CalendarsStore from '../../../../../src/calendar/store/Calendars.mjs';
import DomEvent       from '../../../../../src/manager/DomEvent.mjs';
import EventResizable from '../../../../../src/calendar/view/week/plugin/EventResizable.mjs';
import EventsStore    from '../../../../../src/calendar/store/Events.mjs';
import MonthComponent from '../../../../../src/calendar/view/month/Component.mjs';
import MonthDragDrop  from '../../../../../src/calendar/view/month/plugin/DragDrop.mjs';
import StateProvider  from '../../../../../src/state/Provider.mjs';
import VDomUtil       from '../../../../../src/util/VDom.mjs';
import WeekComponent  from '../../../../../src/calendar/view/week/Component.mjs';
import WeekDragDrop   from '../../../../../src/calendar/view/week/plugin/DragDrop.mjs';

/**
 * Returns every registered DOM listener entry on `ownerId` scoped to `scope`.
 * @param {String} ownerId
 * @param {Object} scope
 * @returns {Object[]}
 */
function getListenersForScope(ownerId, scope) {
    return Object.values(DomEvent.items[ownerId] || {})
        .flat()
        .filter(listener => listener.scope === scope)
}

/**
 * Creates a controllable promise for stepping deterministic async phases without wall-clock sleeps.
 * @returns {{promise: Promise<void>, reject: Function, resolve: Function}}
 */
function createDeferred() {
    let reject, resolve;

    const promise = new Promise((res, rej) => {
        resolve = res;
        reject  = rej
    });

    return {promise, reject, resolve}
}

test.describe('Calendar week and month DragDrop plugin lifecycle safety', () => {
    let originalApplyDeltas,
        originalDragDrop,
        originalGetRect,
        originalScrollTo,
        unhandledRejections,
        onUnhandledRejection;

    test.beforeEach(() => {
        originalApplyDeltas  = Neo.applyDeltas;
        originalDragDrop     = Neo.main.addon.DragDrop;
        originalGetRect      = Neo.main.DomAccess.getBoundingClientRect;
        originalScrollTo     = Neo.main.DomAccess.scrollTo;
        unhandledRejections  = [];
        onUnhandledRejection = reason => {
            unhandledRejections.push(reason)
        };

        process.on('unhandledRejection', onUnhandledRejection);

        Neo.applyDeltas         = async () => {};
        Neo.main.addon.DragDrop = {
            registerZone       : async () => {},
            setConfigs         : async () => ({boundaryContainerRect: {height: 600, left: 0, top: 0, width: 800}}),
            setDragProxyElement: async () => {},
            unregisterZone     : async () => {}
        };
        Neo.main.DomAccess.getBoundingClientRect = async ({id}) => {
            const rect = {height: 100, left: 10, top: 20, width: 120, x: 10, y: 20};
            return Array.isArray(id) ? id.map(() => ({...rect})) : rect
        };
        Neo.main.DomAccess.scrollTo = async () => {}
    });

    test.afterEach(async () => {
        await new Promise(resolve => setImmediate(resolve));
        process.off('unhandledRejection', onUnhandledRejection);

        Neo.applyDeltas                          = originalApplyDeltas;
        Neo.main.addon.DragDrop                  = originalDragDrop;
        Neo.main.DomAccess.getBoundingClientRect = originalGetRect;
        Neo.main.DomAccess.scrollTo              = originalScrollTo
    });

    async function createWeekFixture({eventsData = [], includeResizable = true} = {}) {
        const calendarStore = Neo.create(CalendarsStore, {
                  data: [{active: true, color: 'blue', id: 1, name: 'Work'}]
              }),
              eventStore    = Neo.create(EventsStore, {data: eventsData}),
              plugins       = [{module: WeekDragDrop, appName}];

        if (includeResizable) {
            plugins.push({
                module       : EventResizable,
                appName,
                delegationCls: 'neo-event',
                directions   : ['b', 't']
            })
        }

        const component = Neo.create(WeekComponent, {
            appName,
            calendarStore,
            currentDate    : new Date(2026, 4, 13),
            enableDrag     : false,
            endTime        : '24:00',
            eventStore,
            intlFormat_time: new Intl.DateTimeFormat('en-US', {hour: '2-digit', hour12: false, minute: '2-digit'}),
            plugins,
            startTime      : '00:00',
            stateProvider  : {
                module: StateProvider,
                data  : {
                    activeCalendarId    : 1,
                    currentDate         : new Date(2026, 4, 13),
                    endTime             : '24:00',
                    events              : {enableDrag: false, enableEdit: true, enableResizingAcrossOppositeEdge: true},
                    minimumEventDuration: 30,
                    showWeekends        : true,
                    startTime           : '00:00',
                    timeFormatter       : new Intl.DateTimeFormat('en-US', {hour: '2-digit', hour12: false, minute: '2-digit'}),
                    weekStartDay        : 0
                },
                stores: {calendars: calendarStore, events: eventStore}
            },
            weekStartDay: 0
        });

        component.timeout    = () => Promise.resolve();
        component.enableDrag = true;
        await component.initVnode();
        component._mounted = true;
        await component.afterSetMounted(true, false);

        component.getDomRect = async () => [
            {height: 50,  left: 100, top: 100, width: 120, x: 100, y: 100},
            {height: 600, left: 100, top: 0,   width: 120, x: 100, y: 0}
        ];

        const plugin    = component.getPlugin('calendar-week-dragdrop'),
              resizable = component.getPlugin('calendar-week-eventresizable');

        return {calendarStore, component, eventStore, plugin, resizable}
    }

    async function createMonthFixture(eventsData = []) {
        const calendarStore = Neo.create(CalendarsStore, {
                  data: [{active: true, color: 'blue', id: 1, name: 'Work'}]
              }),
              eventStore    = Neo.create(EventsStore, {data: eventsData}),
              component     = Neo.create(MonthComponent, {
                  appName,
                  calendarStore,
                  currentDate: new Date(2026, 4, 15),
                  enableDrag : false,
                  eventStore,
                  plugins    : [{module: MonthDragDrop, appName}]
              });

        component.timeout = () => Promise.resolve();
        await component.initVnode();
        component.mounted    = true;
        component.enableDrag = true;

        const plugin = component.getPlugin('calendar-month-dragdrop');

        return {calendarStore, component, eventStore, plugin}
    }

    test('filtered column drags remove only the hidden provisional event; matching drags still start', async () => {
        const {calendarStore, component, eventStore, plugin} = await createWeekFixture({
            eventsData: [{
                calendarId: 1,
                endDate   : new Date(2026, 4, 13, 10),
                id        : 1,
                startDate : new Date(2026, 4, 13, 9),
                title     : 'Standup'
            }]
        });

        try {
            const existing  = eventStore.get(1),
                  targetCol = component.getColumnContainer().cn.find(col => col.flag === '2026-05-13'),
                  path      = [
                      {cls: ['neo-c-w-column'], id: targetCol.id, rect: {height: 600, left: 100, top: 0, width: 120}},
                      {cls: ['neo-calendar-weekcomponent'], id: component.id}
                  ],
                  data = {clientX: 140, clientY: 150, path, targetPath: path};
            let waits = 0;
            plugin.timeout = () => { waits++; return Promise.resolve() };
            eventStore.filters = [{property: 'title', operator: 'like', value: 'Standup'}];

            await expect(plugin.onColumnDragStart(data)).resolves.toBeUndefined();
            expect(plugin.isDragging).toBe(false);
            expect(waits).toBe(0);
            expect(eventStore.getRange()).toEqual([existing]);
            expect(eventStore.allItems.getRange()).toEqual([existing]);
            eventStore.clearFilters();
            expect(eventStore.getRange()).toEqual([existing]);

            eventStore.filters = [{property: 'title', operator: 'like', value: 'New Event'}];
            await plugin.onColumnDragStart(data);
            expect(plugin.isDragging).toBe(true);
            expect(eventStore.getRange().map(record => record.title)).toEqual(['New Event']);
            expect(eventStore.allItems.count).toBe(2);
            plugin.onColumnDragCancel(data);
            eventStore.clearFilters();
            expect(eventStore.getRange()).toEqual([existing])
        } finally {
            component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        }
    });

    test('AC-1a: week DragDrop#destroy() on a live owner removes all plugin DOM listeners, preserves unrelated listeners, cleans provisional record, ends resizable plugin, and destroys eventDragZone', async () => {
        const {calendarStore, component, eventStore, plugin, resizable} = await createWeekFixture({
                  eventsData: [{
                      calendarId: 1,
                      endDate   : new Date(2026, 4, 13, 10, 0),
                      id        : 1,
                      startDate : new Date(2026, 4, 13, 9, 0),
                      title     : 'Standup'
                  }]
              }),
              customScope = {id: 'unrelated-listener-scope'},
              customFn    = () => {};

        try {
            component.addDomListeners({click: customFn, scope: customScope});

            const ownerListenerCountBefore = getListenersForScope(component.id, component).length;

            expect(getListenersForScope(component.id, plugin)).toHaveLength(12);
            expect(DomEvent.items[component.id]?.click?.filter(listener => listener.fn === customFn)).toHaveLength(1);

            plugin.timeout = () => Promise.resolve();

            const targetCol = component.getColumnContainer().cn.find(col => col.flag === '2026-05-13'),
                  colPath   = [
                      {cls: ['neo-c-w-column'], id: targetCol.id, rect: {height: 600, left: 100, top: 0, width: 120}},
                      {cls: ['neo-calendar-weekcomponent'], id: component.id}
                  ];

            await plugin.onColumnDragStart({clientX: 140, clientY: 150, path: colPath, targetPath: colPath});

            const dragZone = component.eventDragZone;

            expect(dragZone).toBeTruthy();
            expect(plugin.isDragging).toBe(true);
            expect(resizable.isDragging).toBe(true);
            expect(eventStore.getCount()).toBe(2);

            plugin.isBarDragging   = true;
            plugin.isEventResizing = true;

            plugin.destroy();

            expect(plugin.isDestroyed).toBe(true);
            expect(getListenersForScope(component.id, plugin)).toHaveLength(0);
            expect(DomEvent.items[component.id]?.click?.filter(listener => listener.fn === customFn)).toHaveLength(1);
            expect(getListenersForScope(component.id, component)).toHaveLength(ownerListenerCountBefore);
            expect(plugin.isDragging).toBe(false);
            expect(plugin.isBarDragging).toBe(false);
            expect(plugin.isEventResizing).toBe(false);
            expect(dragZone.isDestroyed).toBe(true);
            expect(component.eventDragZone).toBeNull();
            expect(eventStore.getCount()).toBe(1);
            expect(resizable.isDragging).toBe(false);
            expect(component.getPlugin('calendar-week-dragdrop')).toBeNull();
            expect(unhandledRejections).toEqual([])
        } finally {
            component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        }
    });

    test('AC-1b: week DragDrop#destroy() during owner destruction does not mutate the destroying owner store', async () => {
        const {calendarStore, component, eventStore, plugin} = await createWeekFixture({
                  eventsData: [{
                      calendarId: 1,
                      endDate   : new Date(2026, 4, 13, 10, 0),
                      id        : 1,
                      startDate : new Date(2026, 4, 13, 9, 0),
                      title     : 'Standup'
                  }]
              }),
              origRemove = eventStore.remove.bind(eventStore);

        let removeCalls = 0;

        eventStore.remove = (...args) => {
            removeCalls++;
            return origRemove(...args)
        };

        try {
            plugin.timeout = () => Promise.resolve();

            const targetCol = component.getColumnContainer().cn.find(col => col.flag === '2026-05-13'),
                  colPath   = [
                      {cls: ['neo-c-w-column'], id: targetCol.id, rect: {height: 600, left: 100, top: 0, width: 120}},
                      {cls: ['neo-calendar-weekcomponent'], id: component.id}
                  ];

            await plugin.onColumnDragStart({clientX: 140, clientY: 150, path: colPath, targetPath: colPath});

            const dragZone = component.eventDragZone;

            expect(eventStore.getCount()).toBe(2);

            component.destroy();

            expect(removeCalls).toBe(0);
            expect(eventStore.getCount()).toBe(2);
            expect(plugin.isDestroyed).toBe(true);
            expect(dragZone.isDestroyed).toBe(true);
            expect(component.eventDragZone).toBeNull();
            expect(getListenersForScope(component.id, plugin)).toHaveLength(0);
            expect(unhandledRejections).toEqual([])
        } finally {
            !component.isDestroyed && component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        }
    });

    test('AC-1c: month DragDrop#destroy() on a live owner removes all plugin DOM listeners, preserves unrelated listeners, resets isDragging, and destroys eventDragZone', async () => {
        const {calendarStore, component, eventStore, plugin} = await createMonthFixture([{
                  calendarId: 1,
                  endDate   : new Date(2026, 4, 12, 11, 0),
                  id        : 101,
                  startDate : new Date(2026, 4, 12, 9, 30),
                  title     : 'Design Review'
              }]),
              customScope = {id: 'unrelated-month-listener-scope'},
              customFn    = () => {};

        try {
            component.addDomListeners({click: customFn, scope: customScope});

            const ownerListenerCountBefore = getListenersForScope(component.id, component).length,
                  sourceDayId              = `${component.id}__day__2026-05-12`,
                  eventNodeId              = `${component.id}__101`;

            expect(getListenersForScope(component.id, plugin)).toHaveLength(8);
            expect(DomEvent.items[component.id]?.click?.filter(listener => listener.fn === customFn)).toHaveLength(1);

            await plugin.onEventDragStart({
                clientX: 25,
                clientY: 30,
                path   : [
                    {cls: ['neo-event', 'neo-draggable', 'neo-blue'], id: eventNodeId, rect: {height: 22, left: 10, top: 20, width: 120, x: 10, y: 20}},
                    {cls: ['neo-day'],                                id: sourceDayId, rect: {height: 100, left: 10, top: 0, width: 120, x: 10, y: 0}}
                ],
                targetPath: [
                    {cls: ['neo-event', 'neo-draggable', 'neo-blue'], id: eventNodeId},
                    {cls: ['neo-day'],                                id: sourceDayId}
                ]
            });

            const dragZone = component.eventDragZone;

            expect(dragZone).toBeTruthy();
            expect(plugin.isDragging).toBe(true);

            plugin.destroy();

            expect(plugin.isDestroyed).toBe(true);
            expect(getListenersForScope(component.id, plugin)).toHaveLength(0);
            expect(DomEvent.items[component.id]?.click?.filter(listener => listener.fn === customFn)).toHaveLength(1);
            expect(getListenersForScope(component.id, component)).toHaveLength(ownerListenerCountBefore);
            expect(plugin.isDragging).toBe(false);
            expect(dragZone.isDestroyed).toBe(true);
            expect(component.eventDragZone).toBeNull();
            expect(component.getPlugin('calendar-month-dragdrop')).toBeNull();
            expect(unhandledRejections).toEqual([]);

            // Also verify month DragDrop#destroy() skips owner.removeDomListeners when owner itself is destroying
            const dyingFixture = await createMonthFixture();
            let   removeCalls  = 0;

            dyingFixture.component.removeDomListeners = () => {
                removeCalls++
            };

            try {
                dyingFixture.component.destroy();
                expect(removeCalls).toBe(0);
                expect(dyingFixture.plugin.isDestroyed).toBe(true)
            } finally {
                !dyingFixture.component.isDestroyed && dyingFixture.component.destroy();
                dyingFixture.calendarStore.destroy();
                dyingFixture.eventStore.destroy()
            }
        } finally {
            component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        }
    });

    test('AC-1d: week DragDrop#destroy() during active event resize ends resizable plugin and preserves the existing event record', async () => {
        const {calendarStore, component, eventStore, plugin, resizable} = await createWeekFixture({
            eventsData: [{
                calendarId: 1,
                endDate   : new Date(2026, 4, 13, 10, 0),
                id        : 1,
                startDate : new Date(2026, 4, 13, 9, 0),
                title     : 'Standup'
            }]
        });

        try {
            const eventId    = `${component.id}__1`,
                  colId      = component.getColumnContainer().cn.find(col => col.flag === '2026-05-13').id,
                  eventVdom  = VDomUtil.find(component.vdom, eventId).vdom,
                  resizePath = [
                      {cls: ['neo-resizable', 'neo-resizable-bottom'], id: 'resize-handle'},
                      {cls: eventVdom.cls,                             id: eventId},
                      {cls: ['neo-c-w-column'],                        id: colId}
                  ];

            plugin.onEventDragStart({
                clientX   : 120,
                clientY   : 149,
                path      : [...resizePath],
                targetPath: [...resizePath]
            });

            await new Promise(resolve => setImmediate(resolve));

            const dragZone = component.eventDragZone;

            expect(plugin.isDragging).toBe(true);
            expect(plugin.isEventResizing).toBe(true);
            expect(resizable.isDragging).toBe(true);

            plugin.destroy();

            expect(getListenersForScope(component.id, plugin)).toHaveLength(0);
            expect(plugin.isDragging).toBe(false);
            expect(plugin.isEventResizing).toBe(false);
            expect(resizable.isDragging).toBe(false);
            expect(dragZone.isDestroyed).toBe(true);
            expect(component.eventDragZone).toBeNull();
            expect(eventStore.getCount()).toBe(1);
            expect(unhandledRejections).toEqual([])
        } finally {
            component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        }
    });

    test('AC-2a: short column drag-end before the 50ms mount delay completes without throwing or emitting unhandled rejections', async () => {
        const {calendarStore, component, eventStore, plugin} = await createWeekFixture({includeResizable: false}),
              appliedDeltas                                  = [],
              firstWait                                      = createDeferred();

        Neo.applyDeltas = async (windowId, delta) => {
            appliedDeltas.push(delta)
        };

        try {
            plugin.timeout = () => firstWait.promise;

            const targetCol = component.getColumnContainer().cn.find(col => col.flag === '2026-05-13'),
                  colPath   = [
                      {cls: ['neo-c-w-column'], id: targetCol.id, rect: {height: 600, left: 100, top: 0, width: 120}},
                      {cls: ['neo-calendar-weekcomponent'], id: component.id}
                  ],
                  dragData  = {clientX: 140, clientY: 150, path: colPath, targetPath: colPath};

            const startPromise = plugin.onColumnDragStart(dragData);

            expect(plugin.isDragging).toBe(true);
            expect(eventStore.getCount()).toBe(1);
            expect(component.eventDragZone).toBeNull();

            // Release before the 50ms delay finishes and before eventDragZone is created
            expect(() => plugin.onColumnDragEnd(dragData)).not.toThrow();
            expect(plugin.isDragging).toBe(false);

            await new Promise(resolve => setImmediate(resolve));

            firstWait.resolve();
            await startPromise;
            await new Promise(resolve => setImmediate(resolve));

            expect(component.eventDragZone).toBeNull();
            expect(appliedDeltas).toContainEqual({
                id   : component.getEventId(eventStore.getAt(0).id),
                style: {opacity: 1}
            });
            expect(appliedDeltas.some(delta => delta?.style?.opacity === 0)).toBe(false);
            expect(unhandledRejections).toEqual([]);

            // Also verify a short (<50ms) column drag-end when eventDragZone already exists from an earlier drag
            // does not invoke dragEnd() on the stale prior record's zone
            const staleRecord = eventStore.getAt(0),
                  staleZone   = plugin.getEventDragZone({
                      dragElement                     : {cls: ['neo-event'], cn: [], id: component.getEventId(staleRecord.id)},
                      enableResizingAcrossOppositeEdge: true,
                      eventRecord                     : staleRecord,
                      proxyParentId                   : targetCol.id
                  }),
                  secondWait  = createDeferred(),
                  origDragEnd = staleZone.dragEnd.bind(staleZone);

            let staleDragEndCalls = 0;

            staleZone.proxyParentId = null;
            staleZone.dragEnd       = (...args) => {
                staleDragEndCalls++;
                return origDragEnd(...args)
            };

            plugin.timeout = () => secondWait.promise;

            const secondStart = plugin.onColumnDragStart(dragData);

            expect(() => plugin.onColumnDragEnd(dragData)).not.toThrow();

            await new Promise(resolve => setImmediate(resolve));
            secondWait.resolve();
            await secondStart;
            await new Promise(resolve => setImmediate(resolve));

            expect(staleDragEndCalls).toBe(0);
            expect(unhandledRejections).toEqual([])
        } finally {
            component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        }
    });

    test('AC-2b: onColumnDragEnd after plugin destroy or rejected applyDeltas emits zero unhandled rejections', async () => {
        const {calendarStore, component, eventStore, plugin, resizable} = await createWeekFixture(),
              firstWait                                                 = createDeferred(),
              applyDeltasDeferred                                       = createDeferred();

        let resizableDragEndCalls = 0;

        const origResizableEnd = resizable.onDragEnd.bind(resizable);
        resizable.onDragEnd    = (...args) => {
            resizableDragEndCalls++;
            return origResizableEnd(...args)
        };

        Neo.applyDeltas = () => applyDeltasDeferred.promise;

        try {
            plugin.timeout = () => firstWait.promise;

            const targetCol = component.getColumnContainer().cn.find(col => col.flag === '2026-05-13'),
                  colPath   = [
                      {cls: ['neo-c-w-column'], id: targetCol.id, rect: {height: 600, left: 100, top: 0, width: 120}},
                      {cls: ['neo-calendar-weekcomponent'], id: component.id}
                  ],
                  dragData  = {clientX: 140, clientY: 150, path: colPath, targetPath: colPath};

            const startPromise = plugin.onColumnDragStart(dragData);

            plugin.onColumnDragEnd(dragData);
            plugin.destroy();

            applyDeltasDeferred.resolve();
            firstWait.resolve();
            await startPromise;
            await new Promise(resolve => setImmediate(resolve));

            expect(resizableDragEndCalls).toBe(0);
            expect(unhandledRejections).toEqual([]);

            // Also verify a Neo.isDestroyed rejection inside onColumnDragEnd produces no unhandled rejection
            const secondFixture = await createWeekFixture({includeResizable: false}),
                  secondWait    = createDeferred();

            try {
                secondFixture.plugin.timeout = () => secondWait.promise;
                Neo.applyDeltas              = (windowId, delta) => !Array.isArray(delta) && delta?.style?.opacity === 1
                    ? Promise.reject(Neo.isDestroyed)
                    : Promise.resolve();

                const col2  = secondFixture.component.getColumnContainer().cn.find(col => col.flag === '2026-05-13'),
                      path2 = [
                          {cls: ['neo-c-w-column'], id: col2.id, rect: {height: 600, left: 100, top: 0, width: 120}},
                          {cls: ['neo-calendar-weekcomponent'], id: secondFixture.component.id}
                      ],
                      data2 = {clientX: 140, clientY: 150, path: path2, targetPath: path2};

                const p2 = secondFixture.plugin.onColumnDragStart(data2);
                secondFixture.plugin.onColumnDragEnd(data2);

                secondWait.resolve();
                await p2;
                await new Promise(resolve => setImmediate(resolve));

                expect(unhandledRejections).toEqual([])
            } finally {
                secondFixture.component.destroy();
                secondFixture.calendarStore.destroy();
                secondFixture.eventStore.destroy()
            }
        } finally {
            !component.isDestroyed && component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        }
    });

    test('AC-2c: destroying plugin during first timeout, dragStart, or second timeout of onColumnDragStart produces zero unhandled rejections', async () => {
        // Phase 1: destroy during the real Base#timeout(50) first wait
        const f1 = await createWeekFixture();

        try {
            const col1  = f1.component.getColumnContainer().cn.find(col => col.flag === '2026-05-13'),
                  path1 = [
                      {cls: ['neo-c-w-column'], id: col1.id, rect: {height: 600, left: 100, top: 0, width: 120}},
                      {cls: ['neo-calendar-weekcomponent'], id: f1.component.id}
                  ];

            const p1 = f1.plugin.onColumnDragStart({clientX: 140, clientY: 150, path: path1, targetPath: path1});
            f1.plugin.destroy();

            await expect(p1).resolves.toBeUndefined();
            await new Promise(resolve => setImmediate(resolve));
            expect(unhandledRejections).toEqual([])
        } finally {
            f1.component.destroy();
            f1.calendarStore.destroy();
            f1.eventStore.destroy()
        }

        // Phase 2: destroy during await eventDragZone.dragStart(data)
        const f2               = await createWeekFixture(),
              dragStartPending = createDeferred();

        try {
            const origTimeout = f2.plugin.timeout.bind(f2.plugin);
            let   waitIndex   = 0;

            f2.plugin.timeout = ms => waitIndex++ === 0 ? Promise.resolve() : origTimeout(ms);
            f2.component.getDomRect = () => dragStartPending.promise;

            const col2  = f2.component.getColumnContainer().cn.find(col => col.flag === '2026-05-13'),
                  path2 = [
                      {cls: ['neo-c-w-column'], id: col2.id, rect: {height: 600, left: 100, top: 0, width: 120}},
                      {cls: ['neo-calendar-weekcomponent'], id: f2.component.id}
                  ];

            const p2 = f2.plugin.onColumnDragStart({clientX: 140, clientY: 150, path: path2, targetPath: path2});

            await expect.poll(() => Boolean(f2.component.eventDragZone), {interval: 5, timeout: 500}).toBe(true);

            f2.plugin.destroy();
            dragStartPending.reject(Neo.isDestroyed);

            await expect(p2).resolves.toBeUndefined();
            await new Promise(resolve => setImmediate(resolve));
            expect(unhandledRejections).toEqual([])
        } finally {
            f2.component.destroy();
            f2.calendarStore.destroy();
            f2.eventStore.destroy()
        }

        // Phase 3: destroy during the real Base#timeout(50) second wait (before opacity: 0 delta)
        const f3            = await createWeekFixture(),
              appliedDeltas = [];

        Neo.applyDeltas = async (windowId, delta) => {
            appliedDeltas.push(delta)
        };

        try {
            const origTimeout = f3.plugin.timeout.bind(f3.plugin);
            let   waitIndex   = 0,
                  secondWaitStarted;

            const secondWaitReady = new Promise(resolve => {
                secondWaitStarted = resolve
            });

            f3.plugin.timeout = ms => {
                if (waitIndex++ === 0) {
                    return Promise.resolve()
                }

                secondWaitStarted();
                return origTimeout(ms)
            };

            const col3  = f3.component.getColumnContainer().cn.find(col => col.flag === '2026-05-13'),
                  path3 = [
                      {cls: ['neo-c-w-column'], id: col3.id, rect: {height: 600, left: 100, top: 0, width: 120}},
                      {cls: ['neo-calendar-weekcomponent'], id: f3.component.id}
                  ];

            const p3 = f3.plugin.onColumnDragStart({clientX: 140, clientY: 150, path: path3, targetPath: path3});

            await secondWaitReady;
            f3.plugin.destroy();

            await expect(p3).resolves.toBeUndefined();
            await new Promise(resolve => setImmediate(resolve));

            expect(appliedDeltas.some(delta => delta?.style?.opacity === 0)).toBe(false);
            expect(unhandledRejections).toEqual([])
        } finally {
            f3.component.destroy();
            f3.calendarStore.destroy();
            f3.eventStore.destroy()
        }
    });

    test('AC-2d: onColumnDragStart guards missing column VDOM, missing rendered event VDOM, and absent resizable plugin', async () => {
        const {calendarStore, component, eventStore, plugin} = await createWeekFixture({includeResizable: false});

        try {
            plugin.timeout = () => Promise.resolve();

            // Missing column VDOM node
            const missingColPath = [
                {cls: ['neo-c-w-column'], id: 'nonexistent-column-id', rect: {height: 600, left: 100, top: 0, width: 120}},
                {cls: ['neo-calendar-weekcomponent'], id: component.id}
            ];

            await expect(plugin.onColumnDragStart({
                clientX   : 140,
                clientY   : 150,
                path      : missingColPath,
                targetPath: missingColPath
            })).resolves.toBeUndefined();

            expect(plugin.isDragging).toBe(false);
            expect(eventStore.getCount()).toBe(0);

            // Missing rendered event node after timeout (e.g. event node removed from VDOM before timeout resolves)
            const targetCol = component.getColumnContainer().cn.find(col => col.flag === '2026-05-13'),
                  colPath   = [
                      {cls: ['neo-c-w-column'], id: targetCol.id, rect: {height: 600, left: 100, top: 0, width: 120}},
                      {cls: ['neo-calendar-weekcomponent'], id: component.id}
                  ];

            plugin.timeout = async () => {
                targetCol.cn = []
            };

            await expect(plugin.onColumnDragStart({
                clientX   : 140,
                clientY   : 150,
                path      : colPath,
                targetPath: colPath
            })).resolves.toBeUndefined();

            expect(component.eventDragZone).toBeNull();
            expect(plugin.isDragging).toBe(false);
            expect(eventStore.getCount()).toBe(0);

            // Works cleanly without EventResizable plugin installed when VDOM node is present
            plugin.timeout = () => Promise.resolve();

            await expect(plugin.onColumnDragStart({
                clientX   : 140,
                clientY   : 150,
                path      : colPath,
                targetPath: colPath
            })).resolves.toBeUndefined();

            expect(component.eventDragZone).toBeTruthy();
            expect(plugin.isDragging).toBe(true);
            expect(unhandledRejections).toEqual([])
        } finally {
            component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        }
    });

    test('AC-3a: week onEventDragMove, onEventDragEnd, and resize paths tolerate null eventDragZone and missing resizable plugin', async () => {
        const {calendarStore, component, eventStore, plugin} = await createWeekFixture({
            eventsData: [{
                calendarId: 1,
                endDate   : new Date(2026, 4, 13, 10, 0),
                id        : 1,
                startDate : new Date(2026, 4, 13, 9, 0),
                title     : 'Standup'
            }],
            includeResizable: false
        });

        try {
            const eventId  = `${component.id}__1`,
                  colId    = component.getColumnContainer().cn.find(col => col.flag === '2026-05-13').id,
                  eventVdo = VDomUtil.find(component.vdom, eventId).vdom,
                  moveData = {
                      clientX   : 120,
                      clientY   : 120,
                      path      : [{cls: eventVdo.cls, id: eventId}, {cls: ['neo-c-w-column'], id: colId}],
                      targetPath: [{cls: eventVdo.cls, id: eventId}, {cls: ['neo-c-w-column'], id: colId}]
                  };

            expect(component.eventDragZone).toBeNull();
            expect(() => plugin.onEventDragMove(moveData)).not.toThrow();
            expect(() => plugin.onEventDragEnd(moveData)).not.toThrow();

            // Resize drag start + end without EventResizable plugin installed
            const makeResizeData = () => ({
                clientX: 120,
                clientY: 149,
                path   : [
                    {cls: ['neo-resizable', 'neo-resizable-bottom'], id: 'resize-handle'},
                    {cls: eventVdo.cls,                              id: eventId},
                    {cls: ['neo-c-w-column'],                        id: colId}
                ],
                targetPath: [
                    {cls: ['neo-resizable', 'neo-resizable-bottom'], id: 'resize-handle'},
                    {cls: eventVdo.cls,                              id: eventId},
                    {cls: ['neo-c-w-column'],                        id: colId}
                ]
            });

            expect(() => plugin.onEventDragStart(makeResizeData())).not.toThrow();
            expect(plugin.isDragging).toBe(true);
            expect(plugin.isEventResizing).toBe(true);

            // Settle dragStart async work before ending
            await new Promise(resolve => setImmediate(resolve));

            expect(() => plugin.onEventDragEnd(makeResizeData())).not.toThrow();
            expect(plugin.isDragging).toBe(false);
            expect(plugin.isEventResizing).toBe(false);
            expect(unhandledRejections).toEqual([])
        } finally {
            component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        }
    });

    test('AC-3b: missing VDOM nodes in week onEventDragStart, week onEventBarDragStart, and month onEventDragStart return safely without setting isDragging', async () => {
        const week  = await createWeekFixture(),
              month = await createMonthFixture();

        try {
            const missingEventData = {
                clientX   : 40,
                clientY   : 40,
                path      : [{cls: ['neo-event'], id: 'missing-event-node'}, {cls: ['neo-c-w-column'], id: 'missing-col'}],
                targetPath: [{cls: ['neo-event'], id: 'missing-event-node'}, {cls: ['neo-c-w-column'], id: 'missing-col'}]
            };

            expect(() => week.plugin.onEventDragStart(missingEventData)).not.toThrow();
            expect(week.plugin.isDragging).toBe(false);
            expect(week.plugin.isEventResizing).toBe(false);
            expect(week.component.eventDragZone).toBeNull();

            // Even when a prior drag left a live eventDragZone behind, move/end of a refused start must not touch it
            const staleZoneCalls = [];
            week.component.eventDragZone = {
                destroy() {},
                dragEnd            : () => staleZoneCalls.push('dragEnd'),
                dragMove           : () => staleZoneCalls.push('dragMove'),
                removeBodyCursorCls: () => staleZoneCalls.push('removeBodyCursorCls'),
                un() {}
            };

            expect(() => week.plugin.onEventDragStart(missingEventData)).not.toThrow();
            expect(() => week.plugin.onEventDragMove(missingEventData)).not.toThrow();
            expect(() => week.plugin.onEventDragEnd(missingEventData)).not.toThrow();
            expect(staleZoneCalls).toEqual([]);
            week.component.eventDragZone = null;

            const missingBarData = {
                clientX   : 40,
                clientY   : 40,
                path      : [{cls: ['neo-allday-event'], id: 'missing-bar-node'}, {cls: ['neo-c-w-allday-lanes'], id: 'missing-lanes'}],
                targetPath: [{cls: ['neo-allday-event'], id: 'missing-bar-node'}, {cls: ['neo-c-w-allday-lanes'], id: 'missing-lanes'}]
            };

            expect(() => week.plugin.onEventBarDragStart(missingBarData)).not.toThrow();
            expect(week.plugin.isDragging).toBe(false);
            expect(week.plugin.isBarDragging).toBe(false);
            expect(week.component.eventDragZone).toBeNull();

            const missingMonthData = {
                clientX   : 40,
                clientY   : 40,
                path      : [{cls: ['neo-event'], id: 'missing-month-event'}, {cls: ['neo-day'], id: 'missing-day'}],
                targetPath: [{cls: ['neo-event'], id: 'missing-month-event'}, {cls: ['neo-day'], id: 'missing-day'}]
            };

            expect(() => month.plugin.onEventDragStart(missingMonthData)).not.toThrow();
            expect(month.plugin.isDragging).toBe(false);
            expect(month.component.eventDragZone).toBeNull();
            expect(unhandledRejections).toEqual([])
        } finally {
            week.component.destroy();
            week.calendarStore.destroy();
            week.eventStore.destroy();
            month.component.destroy();
            month.calendarStore.destroy();
            month.eventStore.destroy()
        }
    })
});
