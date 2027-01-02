/**
 * @file test/playwright/unit/calendar/EventDragZoneDragEnd.spec.mjs
 * @summary Guards `Neo.calendar.view.week.EventDragZone#dragEnd` against a null `newEndDate` and
 * ensures drag state is always reset, even when an error occurs.
 *
 * @see Neo.calendar.view.week.EventDragZone#dragEnd
 * @see Neo.calendar.view.week.EventDragZone#dragMove
 */
import {setup} from '../../setup.mjs';

const appName = 'EventDragZoneDragEndTest';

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
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import CalendarsStore from '../../../../src/calendar/store/Calendars.mjs';
import EventsStore    from '../../../../src/calendar/store/Events.mjs';
import WeekComponent  from '../../../../src/calendar/view/week/Component.mjs';
import WeekDragDrop   from '../../../../src/calendar/view/week/plugin/DragDrop.mjs';

test.describe('Neo.calendar.view.week.EventDragZone — dragEnd state safety', () => {
    let originalApplyDeltas, originalDragDrop;

    test.beforeEach(() => {
        originalApplyDeltas     = Neo.applyDeltas;
        originalDragDrop        = Neo.main.addon.DragDrop;
        Neo.applyDeltas         = async () => {};
        Neo.main.addon.DragDrop = {
            registerZone       : async () => {},
            setConfigs         : async () => ({boundaryContainerRect: {height: 600, left: 0, top: 0, width: 800}}),
            setDragProxyElement: async () => {},
            unregisterZone     : async () => {}
        }
    });

    test.afterEach(() => {
        Neo.applyDeltas         = originalApplyDeltas;
        Neo.main.addon.DragDrop = originalDragDrop
    });

    async function createFixture(eventsData) {
        const calendarStore = Neo.create(CalendarsStore, {
                  data: [{active: true, color: 'blue', id: 1, name: 'Work'}]
              }),
              eventStore    = Neo.create(EventsStore, {data: eventsData}),
              component     = Neo.create(WeekComponent, {
                  appName,
                  calendarStore,
                  currentDate    : new Date(2026, 4, 13),
                  enableDrag     : false,
                  endTime        : '24:00',
                  eventStore,
                  intlFormat_time: new Intl.DateTimeFormat('en-US', {hour: '2-digit', hour12: false, minute: '2-digit'}),
                  plugins        : [{module: WeekDragDrop, appName}],
                  startTime      : '00:00',
                  weekStartDay   : 0
              });

        component.timeout = () => Promise.resolve();
        await component.initVnode();
        component._mounted = true;
        await component.afterSetMounted(true, false);

        return {calendarStore, component, eventStore}
    }

    test('AC-1: south-edge resize released with newEndDate null does not throw and resets keepStartDate', async () => {
        const {calendarStore, component, eventStore} = await createFixture([{
                  calendarId: 1,
                  endDate   : new Date(2026, 4, 13, 10, 0),
                  id        : 1,
                  startDate : new Date(2026, 4, 13, 9, 0),
                  title     : 'Standup'
              }]),
              record   = eventStore.get(1),
              dragZone = component.getPlugin('calendar-week-dragdrop').getEventDragZone({
                  dragElement                     : {cls: ['neo-event'], cn: [], id: `${component.id}__1`},
                  enableResizingAcrossOppositeEdge: true,
                  eventRecord                     : record,
                  proxyParentId                   : component.getColumnContainer().cn.find(col => col.flag === '2026-05-13').id
              });

        try {
            Object.assign(dragZone, {keepStartDate: true, newEndDate: null, newStartDate: null});

            expect(() => dragZone.dragEnd({})).not.toThrow();
            expect(+record.startDate).toBe(+new Date(2026, 4, 13, 9, 0));
            expect(+record.endDate).toBe(+new Date(2026, 4, 13, 10, 0));
            expect(dragZone.keepStartDate).toBe(false);
            expect(dragZone.currentInterval).toBeNull()
        } finally {
            component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        }
    });

    test('AC-2: first dragMove at axisStartTime (currentInterval 0) computes newEndDate', async () => {
        const {calendarStore, component, eventStore} = await createFixture([{
                  calendarId: 1,
                  endDate   : new Date(2026, 4, 13, 1, 0),
                  id        : 1,
                  startDate : new Date(2026, 4, 13, 0, 0),
                  title     : 'Midnight'
              }]),
              record   = eventStore.get(1),
              dragZone = component.getPlugin('calendar-week-dragdrop').getEventDragZone({
                  dragElement                     : {cls: ['neo-event'], cn: [], id: `${component.id}__1`},
                  enableResizingAcrossOppositeEdge: true,
                  eventRecord                     : record,
                  proxyParentId                   : component.getColumnContainer().cn.find(col => col.flag === '2026-05-13').id
              });

        try {
            Object.assign(dragZone, {
                axisEndTime  : 24,
                axisStartTime: 0,
                columnHeight : 960,
                columnTop    : 0,
                eventDuration: 60,
                intervalSize : 15,
                keepStartDate: true,
                offsetY      : 0
            });
            dragZone.dragProxy = {id: 'proxy', destroy() {}, vdom: {cn: [{id: 'time'}, {id: 'title'}, {id: 'endTime'}]}};

            dragZone.dragMove({clientY: 5, targetPath: []});

            expect(dragZone.currentInterval).toBe(0);
            expect(dragZone.newEndDate).toBeTruthy();
            expect(+dragZone.newEndDate).toBe(+new Date(2026, 4, 13, 1, 0))
        } finally {
            component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        }
    });

    test('AC-3: dragEnd resets drag state even when the commit throws', async () => {
        const {calendarStore, component, eventStore} = await createFixture([{
                  calendarId: 1,
                  endDate   : new Date(2026, 4, 13, 10, 0),
                  id        : 1,
                  startDate : new Date(2026, 4, 13, 9, 0),
                  title     : 'Standup'
              }]),
              record   = eventStore.get(1),
              dragZone = component.getPlugin('calendar-week-dragdrop').getEventDragZone({
                  dragElement                     : {cls: ['neo-event'], cn: [], id: `${component.id}__1`},
                  enableResizingAcrossOppositeEdge: true,
                  eventRecord                     : record,
                  proxyParentId                   : component.getColumnContainer().cn.find(col => col.flag === '2026-05-13').id
              });

        try {
            Object.assign(dragZone, {
                currentInterval: 4,
                hasOverflow    : true,
                keepEndDate    : true,
                keepStartDate  : true,
                newEndDate     : new Date(2026, 4, 13, 11, 0),
                newStartDate   : new Date(2026, 4, 13, 9, 0),
                proxyParentId  : 'missing-parent'
            });
            record.set = () => { throw new Error('commit failed') };

            expect(() => dragZone.dragEnd({})).toThrow('commit failed');

            expect(dragZone.currentInterval).toBeNull();
            expect(dragZone.hasOverflow).toBe(false);
            expect(dragZone.keepEndDate).toBe(false);
            expect(dragZone.keepStartDate).toBe(false);
            expect(dragZone.newEndDate).toBeNull();
            expect(dragZone.newStartDate).toBeNull();
            expect(dragZone.proxyParentId).toBeNull()
        } finally {
            component.destroy();
            calendarStore.destroy();
            eventStore.destroy()
        }
    })
});
