import {setup}        from '../../setup.mjs';
import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import Provider               from '../../../../src/state/Provider.mjs';
import Store                  from '../../../../src/data/Store.mjs';
import EventStore             from '../../../../src/timeline/store/Events.mjs';
import SchedulerContainer     from '../../../../src/scheduler/Container.mjs';
import SchedulerEventDragZone from '../../../../src/scheduler/EventDragZone.mjs';
import EventDragZone          from '../../../../src/timeline/draggable/EventDragZone.mjs';
import TimeAxis               from '../../../../src/timeline/TimeAxis.mjs';
import TimeAxisHeader         from '../../../../src/timeline/TimeAxisHeader.mjs';
import TimelineColumn         from '../../../../src/timeline/Column.mjs';
import KeyboardNavigation     from '../../../../src/timeline/KeyboardNavigation.mjs';

const appName = 'SchedulerContainerUnitTest';
setup({neoConfig: {unitTestMode: true, allowVdomUpdatesInTests: false, useDomApiRenderer: false},
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}});

test.describe('Neo.scheduler.Container', () => {
    test('bar details opt in, escape record text and resolve recycled targets against the current store', () => {
        const booking = {
            id: 0, resourceId: 'a', title: 'Quartet & friends', startDate: '2026-11-09T00:00Z', endDate: '2026-11-11T00:00Z'
        },
        scheduler = Neo.create(SchedulerContainer, {
            appName,
            eventStore: {data: [{...booking}]},
            store     : {data: [{id: 'a', name: 'Studio & <hall>'}]},
            timeAxis  : {start: '2026-11-09', end: '2026-11-12', timeZone: 'UTC'}
        }),
        bar  = {id: 'recycled', data: {eventId: '0'}},
        data = {currentTarget: bar.id, path: [{id: 'label'}, bar]},
        over = () => scheduler.barTooltipInstance.fire('targetOver', {data});

        try {
            expect(scheduler.barTooltipInstance).toBeNull();
            scheduler.barTooltip = {};
            const tooltip = scheduler.barTooltipInstance,
                  record  = scheduler.resolveEventRecord(0),
                  dates   = scheduler.timelineColumn.formatBarDates(record.startDate, record.endDate);

            over();
            expect(tooltip.html).toBe(`<strong>Quartet &amp; friends</strong>Studio &amp; &lt;hall&gt;<br>${dates}`);
            expect(scheduler.renderBarTooltip({...booking, title: '<i>Title</i>'})).toContain('&lt;i&gt;Title&lt;/i&gt;');
            expect(scheduler.renderBarTooltip({...booking, resourceId: 'missing'})).toBe('<strong>Quartet &amp; friends</strong>');
            expect(scheduler.renderBarTooltip({...booking, endDate: null})).toBe('<strong>Quartet &amp; friends</strong>');

            scheduler.eventStore = {data: [{...booking, title: 'Replacement'}]};
            over();
            expect(tooltip.html).toContain('<strong>Replacement</strong>');
            bar.data.eventId = 'gone';
            over();
            expect(tooltip.html).toBe('');

            scheduler.barTooltip = {renderer: event => `<em>${event.title}</em>`};
            expect(tooltip.isDestroyed).toBe(true);
            bar.data.eventId = '0';
            over();
            const custom = scheduler.barTooltipInstance;
            expect(custom.html).toBe('<em>Replacement</em>');
            scheduler.barTooltip = false;
            expect(custom.isDestroyed).toBe(true);
            expect(scheduler.barTooltipInstance).toBeNull();
            scheduler.barTooltip = {};
            const current = scheduler.barTooltipInstance;
            scheduler.destroy();
            expect(current.isDestroyed).toBe(true)
        } finally {
            if (!scheduler.isDestroyed) scheduler.destroy()
        }
    });

    test('binds one booking by key across row reuse, filtering, zoom and store replacement (#25134)', () => {
        const edits = [],
              data  = [
            {id: 1, resourceId: 'a', startDate: '2026-11-09T01:00Z', endDate: '2026-11-09T02:00Z'},
            {id: 0, resourceId: 'a', startDate: '2026-11-09T03:00Z', endDate: '2026-11-09T04:00Z'},
            {id: 2, resourceId: 'b', startDate: '2026-11-09T03:00Z', endDate: '2026-11-09T04:00Z'}
        ],
        store = Neo.create(EventStore, {data}),
        replacement = Neo.create(EventStore, {data: Neo.clone(data)}),
        scheduler = Neo.create(SchedulerContainer, {
            appName,
            bind            : {selectedEventId: {key: 'shiftId', twoWay: true}},
            eventStore      : store,
            listeners       : {eventChange: data => edits.push(data)},
            selectableEvents: true,
            stateProvider   : {module: Provider, data: {shiftId: null}},
            timeAxis        : {start: '2026-11-09T00:00Z', end: '2026-11-10T00:00Z', pxPerMinute: 1}
        }),
        provider = scheduler.getStateProvider(),
        column   = scheduler.timelineColumn,
        bars     = id => column.getRowBars({id}, scheduler.timeAxis.start, scheduler.timeAxis.end)
            .map(bar => column.buildBarVdom(bar, {gridContainer: scheduler, row: {id: 'recycled'}})),
        pressed  = id => bars(id).filter(node => node['aria-pressed'] === 'true').map(node => node.data.eventId),
        snapshot = () => store.items.map(({id, resourceId, startDate, endDate}) => [id, resourceId, +startDate, +endDate]),
        before   = snapshot();

        try {
            const second = bars('a')[1];

            scheduler.onBarClick({path: [second]});
            expect(provider.data.shiftId).toBe(0);
            expect(pressed('a')).toEqual(['0']);
            provider.setData({shiftId: 1});
            expect(pressed('a')).toEqual(['1']);
            provider.setData({shiftId: null});
            expect(pressed('a')).toEqual([]);
            expect(edits).toEqual([]);
            expect(snapshot()).toEqual(before);
            expect(scheduler.eventEditor).toBeNull();

            scheduler.onBarClick({path: [second.cn.at(-1), second]});
            scheduler.onBarClick({path: [{tag: 'button'}, second]});
            expect(provider.data.shiftId).toBeNull();
            scheduler.onBarClick({path: [second]});
            column.highlightedRecordIds = [1];
            expect(pressed('b')).toEqual([]);
            store.sorters = [{property: 'startDate', direction: 'DESC'}];
            store.filters = [{property: 'id', operator: '===', value: 1}];
            expect(pressed('a')).toEqual([]);
            expect(provider.data.shiftId).toBe(0);
            store.filters = [];
            scheduler.timeAxis.pxPerMinute = 2;
            expect(pressed('a')).toEqual(['0']);
            expect(bars('a').find(node => node.data.eventId === '1').data.highlighted).toBe('true');
            store.remove(0);
            expect(provider.data.shiftId).toBeNull();
            provider.setData({shiftId: 1});
            scheduler.eventStore = replacement;
            expect(provider.data.shiftId).toBeNull();
            provider.setData({shiftId: 1});
            store.remove(1);
            expect(pressed('a')).toEqual(['1']);
            replacement.filters = [{property: 'id', operator: '===', value: 2}];
            expect(provider.data.shiftId).toBe(1);
            replacement.remove(1);
            expect(provider.data.shiftId).toBeNull()
        } finally {
            scheduler.destroy();
            replacement.destroy();
            store.destroy()
        }
    });

    test('projects a custom store key and reserves Enter for the keyboard edit menu', () => {
        const scheduler = Neo.create(SchedulerContainer, {
            appName,
            editable  : false,
            eventStore: {
                keyProperty: 'title',
                data       : [{id: 'internal', title: 'shift', resourceId: 'a', startDate: '2026-11-09T01:00Z', endDate: '2026-11-09T02:00Z'}]
            },
            keyboardEditable: true,
            selectableEvents: true,
            timeAxis        : {start: '2026-11-09T00:00Z', end: '2026-11-10T00:00Z'}
        });

        try {
            const {timelineColumn: column, timeAxis} = scheduler,
                  [booking]                          = column.getRowBars({id: 'a'}, timeAxis.start, timeAxis.end),
                  bar                                = column.buildBarVdom(booking, {gridContainer: scheduler});

            expect(bar.data.eventId).toBe('shift');
            expect(bar.data.keyboardEditMenu).toBe('true');
            scheduler.onBarKeyDown({path: [bar], key: 'Enter'});
            expect(scheduler.selectedEventId).toBeNull();
            scheduler.onBarClick({path: [bar]});
            expect(scheduler.selectedEventId).toBe('shift');
            scheduler.selectableEvents = false;
            expect(column.buildBarVdom(booking, {gridContainer: scheduler})['aria-pressed']).toBeUndefined()
        } finally {
            scheduler.destroy()
        }
    });

    test('a scheduler can supply a registered navigation subclass and its configuration', () => {
        class CustomNavigation extends KeyboardNavigation {
            static config = {
                className: 'Neo.test.timeline.CustomNavigation',
                witness  : null
            }
        }
        const Custom    = Neo.setupClass(CustomNavigation),
              scheduler = Neo.create(SchedulerContainer, {appName, keyboardNavigationConfig: {module: Custom, witness: 'custom'}});

        try {
            expect(scheduler.keyboardNavigation).toBeInstanceOf(Custom);
            expect(scheduler.keyboardNavigation.owner).toBe(scheduler);
            expect(scheduler.keyboardNavigation.witness).toBe('custom')
        } finally {
            scheduler.destroy()
        }
    });

    test('a theme change keeps editor creation lazy and preserves an explicitly themed editor', () => {
        const scheduler = Neo.create(SchedulerContainer, {appName, editorConfig: {theme: 'neo-theme-cyberpunk'}});

        try {
            scheduler.theme = 'neo-theme-neo-light';
            expect(scheduler.eventEditor).toBeNull();

            const editor = scheduler.ensureEventEditor();
            scheduler.theme = 'neo-theme-neo-dark';
            expect(scheduler.eventEditor).toBe(editor);
            expect(editor.theme).toBe('neo-theme-cyberpunk')
        } finally {
            scheduler.destroy()
        }
    });

    test('translates snapped proxy geometry to the visible track and pointer', () => {
        const axis = Neo.create(TimeAxis, {start: '2026-11-09T00:00Z', end: '2026-11-10T00:00Z', pxPerMinute: 1});
        const zone = Neo.create(SchedulerEventDragZone, {axis, trackOrigin: -100, offsetY: 12});
        try {
            expect(zone.getDragProxyStyle({startDate: new Date('2026-11-09T04:00Z'), endDate: new Date('2026-11-09T07:00Z')}, {clientY: 250}))
                .toEqual({left: '140px', top: '238px', width: '180px'});
            expect(zone.getDragProxyStyle({startDate: new Date('2026-11-09T04:00Z'), endDate: new Date('2026-11-09T08:00Z')}, {clientY: 250}).width)
                .toBe('240px')
        } finally { zone.destroy(); axis.destroy() }
    });

    test('an edge resize pins the floating preview to its own row', () => {
        const axis = Neo.create(TimeAxis, {start: '2026-11-09T00:00Z', end: '2026-11-10T00:00Z', pxPerMinute: 1});
        const zone = Neo.create(SchedulerEventDragZone, {axis, trackOrigin: -100, offsetY: 12});
        const next = {startDate: new Date('2026-11-09T04:00Z'), endDate: new Date('2026-11-09T07:00Z')};
        try {
            zone.dragElementRect = {top: 180};
            zone.resizeEdge      = 'end';
            expect(zone.getDragProxyStyle(next, {clientY: 400}).top).toBe('180px');
            zone.resizeEdge      = null;
            expect(zone.getDragProxyStyle(next, {clientY: 400}).top).toBe('388px')
        } finally { zone.destroy(); axis.destroy() }
    });
    let scheduler;
    const getRowTrackBars = (grid, rowIndex = 0) => {
        const row = grid.body.items?.[rowIndex];
        return row?.vdom?.cn?.[0]?.cn?.[0]?.cn?.[0]?.cn || []
    };
    test.beforeEach(() => {
        Neo.ns('Neo.main.addon.DragDrop', true);
        Neo.main.addon.DragDrop = {setConfigs: () => Promise.resolve({}), setDragProxyElement: () => Promise.resolve()};
        for (const name of ['selectNode', 'syncModalMask', 'trapFocus']) {
            if (!Neo.main.DomAccess[name]) Neo.main.DomAccess[name] = () => {}
        }
    });
    test.afterEach(() => { scheduler?.destroy(); scheduler = null });

    test('does not start an empty-track drag-create on a plain Scheduler', async () => {
        const resources = Neo.create(Store, {keyProperty: 'id', model: {fields: [{name: 'id', type: 'String'}]}, data: [{id: 'r'}]});
        const events    = Neo.create(EventStore, {data: [{id: 'e', resourceId: 'r', title: 'Booking',
            startDate: '2026-11-09T01:00Z', endDate: '2026-11-09T02:00Z'}]});

        scheduler = Neo.create(SchedulerContainer, {
            appName,
            store     : resources,
            eventStore: events,
            timeAxis  : {start: '2026-11-09T00:00Z', end: '2026-11-09T12:00Z', pxPerMinute: 1, snapMinutes: 15}
        });

        try {
            await scheduler.onBarDragStart({
                axisOffset: 60,
                clientX   : 60,
                path      : [{
                    id  : 'plain-scheduler-track',
                    cls : ['neo-timeline-track'],
                    rect: {left: 0, width: 600}
                }]
            });

            expect(scheduler.eventDragZone?.initialSnapshot ?? null).toBeNull()
        } finally {
            events.destroy();
            resources.destroy()
        }
    });

    test('failed and cancelled starts leave no preview or edit and the next gesture works', async () => {
        const resources = Neo.create(Store, {keyProperty: 'id', model: {fields: [{name: 'id', type: 'String'}]}, data: [{id: 'r'}]});
        const events    = Neo.create(EventStore, {data: [{id: 'e', resourceId: 'r', title: 'Booking',
            startDate: '2026-11-09T01:00Z', endDate: '2026-11-09T02:00Z'}]});
        scheduler = Neo.create(SchedulerContainer, {appName, store: resources, eventStore: events,
            timeAxis: {start: '2026-11-09T00:00Z', end: '2026-11-09T12:00Z', pxPerMinute: 1, snapMinutes: 15}});
        const zone        = scheduler.eventDragZone, record = events.get('e');
        const bar         = {id: 'failed-start-bar', cls: ['neo-timeline-bar'], data: {eventId: 'e'}, rect: {left: 0, top: 0, x: 0, y: 0, width: 60, height: 24}};
        const input       = {axisOffset: 60, clientX: 60, clientY: 10, path: [bar]};
        const createProxy = zone.createDragProxy.bind(zone);
        let   ends        = 0, writes = 0, allocated;
        const fire        = zone.fire.bind(zone), move = scheduler.moveEvent.bind(scheduler);
        zone.fire = (name, ...args) => { if (name === 'dragEnd') ends++; return fire(name, ...args) };
        scheduler.moveEvent = (...args) => { writes++; return move(...args) };
        zone.createDragProxy = async rect => {
            allocated = await createProxy(rect);
            throw new Error('proxy setup failed')
        };
        try {
            await expect(scheduler.onBarDragStart(input)).rejects.toThrow('proxy setup failed');
            expect(allocated).toBeTruthy();
            expect(zone.dragProxy).toBeNull();
            expect(scheduler.cls).not.toContain('neo-is-dragging');
            expect(zone.initialSnapshot).toBeNull();
            expect(ends).toBe(0);
            expect(writes).toBe(0);

            zone.createDragProxy = createProxy;
            for (const terminal of ['cancel', 'end']) {
                let resolve;
                Neo.main.addon.DragDrop.setConfigs = () => new Promise(done => { resolve = done });
                const starting = scheduler.onBarDragStart(input);
                expect(zone.isDragStarting).toBe(true);
                if (terminal === 'cancel') scheduler.onSchedulerKeyDown({key: 'Escape'});
                else zone.onDragEnd({});
                resolve({});
                await starting;
                expect(zone.initialSnapshot).toBeNull();
                expect(zone.dragProxy).toBeNull();
                expect(scheduler.cls).not.toContain('neo-is-dragging');
                expect(ends).toBe(0);
                expect(writes).toBe(0)
            }
            Neo.main.addon.DragDrop.setConfigs = () => Promise.resolve({});
            let releaseProxy, enteredProxy;
            const entered = new Promise(resolve => { enteredProxy = resolve });
            const gate    = new Promise(resolve => { releaseProxy = resolve });
            zone.createDragProxy = async (...args) => {
                enteredProxy();
                await gate;
                return createProxy(...args)
            };
            const delayed = scheduler.onBarDragStart(input);
            await entered;
            scheduler.onSchedulerKeyDown({key: 'Escape'});
            zone.createDragProxy = createProxy;
            await scheduler.onBarDragStart(input);
            expect(zone.initialSnapshot).toBeTruthy();
            const currentProxy = zone.dragProxy;
            expect(currentProxy).toBeTruthy();
            releaseProxy();
            await delayed;
            expect(zone.dragProxy).toBe(currentProxy);
            expect(zone.initialSnapshot).toBeTruthy();
            zone.onDragMove({axisOffset: 120, clientY: 10});
            zone.onDragEnd({});
            expect(zone.dragProxy).toBeNull();
            expect(writes).toBe(1);
            expect(record.startDate.toISOString()).toBe('2026-11-09T02:00:00.000Z')
        } finally { events.destroy(); resources.destroy() }
    });

    test('an explicit useProxy false overrides the scheduler default', () => {
        scheduler = Neo.create(SchedulerContainer, {appName, eventDragZoneConfig: {useProxy: false}});
        expect(scheduler.eventDragZone.useProxy).toBe(false)
    });

    test('a late move handshake cannot replace a newer resize gesture', async () => {
        const resources = Neo.create(Store, {keyProperty: 'id', model: {fields: [{name: 'id', type: 'String'}]}, data: [{id: 'r'}]});
        const events    = Neo.create(EventStore, {data: [{id: 'e', resourceId: 'r', startDate: '2026-11-09T01:00Z', endDate: '2026-11-09T02:00Z'}]});
        scheduler = Neo.create(SchedulerContainer, {appName, store: resources, eventStore: events,
            eventDragZoneConfig: {useProxy: false},
            timeAxis           : {start: '2026-11-09T00:00Z', end: '2026-11-09T12:00Z', pxPerMinute: 1, snapMinutes: 15}});
        const zone    = scheduler.eventDragZone;
        const bar     = {id: 'overlapping-start-bar', cls: ['neo-timeline-bar'], data: {eventId: 'e'}, rect: {left: 0, top: 0, x: 0, y: 0, width: 60, height: 24}};
        const handle  = {id: 'resize-end', cls: ['neo-timeline-bar-handle', 'neo-resizable', 'neo-resizable-end']};
        const pending = [];
        Neo.main.addon.DragDrop.setConfigs = () => new Promise(resolve => pending.push(resolve));
        try {
            const move   = scheduler.onBarDragStart({axisOffset: 60, path: [bar]});
            const resize = scheduler.onBarDragStart({axisOffset: 120, path: [handle, bar]});
            pending[1]({});
            await resize;
            expect(zone.resizeEdge).toBe('end');
            pending[0]({});
            await move;
            expect(zone.resizeEdge).toBe('end');
            zone.onDragMove({axisOffset: 150});
            zone.onDragEnd({});
            expect(events.get('e').startDate.toISOString()).toBe('2026-11-09T01:00:00.000Z');
            expect(events.get('e').endDate.toISOString()).toBe('2026-11-09T02:30:00.000Z')
        } finally { events.destroy(); resources.destroy() }
    });

    test('applies pointer moves buffered during booking dragStart and discards them when cancelled mid-start', async () => {
        const resources = Neo.create(Store, {keyProperty: 'id', model: {fields: [{name: 'id', type: 'String'}]}, data: [{id: 'r'}]});
        const events    = Neo.create(EventStore, {data: [{id: 'e', resourceId: 'r', title: 'Score mix',
            startDate: '2026-11-09T01:00Z', endDate: '2026-11-09T02:00Z'}]});
        scheduler = Neo.create(SchedulerContainer, {appName, store: resources, eventStore: events,
            timeAxis: {start: '2026-11-09T00:00Z', end: '2026-11-09T12:00Z', pxPerMinute: 1, snapMinutes: 15}});
        const zone = scheduler.eventDragZone;
        const bar  = {id: 'buffered-start-bar', cls: ['neo-timeline-bar'], data: {eventId: 'e'}, rect: {left: 60, top: 20, x: 60, y: 20, width: 60, height: 24}};
        let resolveHandshake;
        Neo.main.addon.DragDrop.setConfigs = () => new Promise(resolve => { resolveHandshake = resolve });

        try {
            // Cancelled mid-start discards buffered move
            const cancelledStart = scheduler.onBarDragStart({axisOffset: 75, clientX: 75, clientY: 30, path: [bar]});
            zone.onDragMove({axisOffset: 165, clientX: 165, clientY: 30});
            scheduler.onSchedulerKeyDown({key: 'Escape'});
            resolveHandshake({});
            await cancelledStart;
            expect(zone.pendingDrop).toBeNull();

            // Active start applies buffered move without needing a post-handshake pointer frame
            const activeStart = scheduler.onBarDragStart({axisOffset: 75, clientX: 75, clientY: 30, path: [bar]});
            zone.onDragMove({axisOffset: 165, clientX: 165, clientY: 30});
            resolveHandshake({});
            await activeStart;
            expect(zone.grabOffset).toBe(15);
            expect(zone.pendingDrop?.startDate.toISOString()).toBe('2026-11-09T02:30:00.000Z');
            zone.onDragEnd({});
            expect(events.get('e').startDate.toISOString()).toBe('2026-11-09T02:30:00.000Z');
            expect(events.get('e').endDate.toISOString()).toBe('2026-11-09T03:30:00.000Z')
        } finally { events.destroy(); resources.destroy() }
    });

    test('assembles locked-start resourceColumns + center Neo.timeline.Column + TimeAxisHeader and projects overlapping bars', () => {
        const
            resourceStore = Neo.create(Store, {
                keyProperty: 'id',
                model      : {
                    fields: [
                        {name: 'id',    type: 'String'},
                        {name: 'name',  type: 'String'},
                        {name: 'squad', type: 'String'}
                    ]
                },
                data: [
                    {id: 'r-1', name: 'Avery 01', squad: 'Core Engine'},
                    {id: 'r-2', name: 'Blake 02', squad: 'Edge Graph'}
                ]
            }),
            eventStore = Neo.create(EventStore, {
                data: [
                    {id: 'ev-1', resourceId: 'r-1', title: 'Slot A', startDate: '2026-11-09T01:00:00Z', endDate: '2026-11-09T04:00:00Z', percentDone: 50},
                    {id: 'ev-2', resourceId: 'r-1', title: 'Slot B', startDate: '2026-11-09T02:00:00Z', endDate: '2026-11-09T05:00:00Z', percentDone: 25},
                    {id: 'ev-3', resourceId: 'r-2', title: 'Slot C', startDate: '2026-11-09T03:00:00Z', endDate: '2026-11-09T06:00:00Z', percentDone: 100}
                ]
            });

        scheduler = Neo.create(SchedulerContainer, {
            appName,
            bufferPx       : 120,
            eventStore,
            resourceColumns: [
                {dataField: 'name',  text: 'Resource', width: 160, locked: 'start'},
                {dataField: 'squad', text: 'Squad',    width: 120, locked: 'start'}
            ],
            store   : resourceStore,
            timeAxis: {
                start      : '2026-11-09T00:00:00Z',
                end        : '2026-11-09T12:00:00Z',
                tickUnit   : 'hour',
                tickStep   : 1,
                pxPerMinute: 1,
                snapMinutes: 15
            },
            viewportWidth  : 360
        });

        expect(scheduler.lockedStartColumns.length).toBe(2);
        expect(scheduler.centerColumns.length).toBe(1);
        expect(scheduler.timelineColumn).toBeInstanceOf(TimelineColumn);
        expect(scheduler.timelineColumn.headerComponent).toBeInstanceOf(TimeAxisHeader);
        expect(scheduler.timelineColumn.width).toBe(720);

        scheduler.view.availableHeight = 200;
        scheduler.body.containerWidth  = 640;
        scheduler.timelineColumn.refreshMountedRows();

        const r1Bars = getRowTrackBars(scheduler, 0);
        expect(r1Bars.length).toBe(2);
        expect(r1Bars.map(b => b.data.eventId)).toEqual(['ev-1', 'ev-2']);
        expect(r1Bars[0].data.laneCount).toBe('2');
        expect(r1Bars[1].data.laneCount).toBe('2');
        expect(r1Bars[0].style.top).not.toBe(r1Bars[1].style.top);

        const r2Bars = getRowTrackBars(scheduler, 1);
        expect(r2Bars.map(b => b.data.eventId)).toEqual(['ev-3']);

        eventStore.destroy();
        resourceStore.destroy()
    });

    test('moveEvent() is the single writer: validates/clamps dates, commits one record.set + store.doSort, fires eventChange, and no-ops when unchanged', () => {
        const
            resourceStore = Neo.create(Store, {
                keyProperty: 'id',
                model      : {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]},
                data       : [
                    {id: 'r-1', name: 'Resource 1'},
                    {id: 'r-2', name: 'Resource 2'}
                ]
            }),
            eventStore = Neo.create(EventStore, {
                data: [
                    {id: 'ev-1', resourceId: 'r-1', title: 'Alpha', startDate: '2026-11-09T02:00:00Z', endDate: '2026-11-09T04:00:00Z'}
                ]
            });

        scheduler = Neo.create(SchedulerContainer, {
            appName,
            eventStore,
            minimumDuration: 30,
            store          : resourceStore,
            timeAxis       : {
                start      : '2026-11-09T00:00:00Z',
                end        : '2026-11-09T12:00:00Z',
                tickUnit   : 'hour',
                tickStep   : 1,
                pxPerMinute: 1,
                snapMinutes: 15
            }
        });

        const
            record     = eventStore.get('ev-1'),
            origSet    = record.set.bind(record),
            origDoSort = eventStore.doSort.bind(eventStore),
            changes    = [];

        let setCalls  = 0,
            sortCalls = 0;

        record.set = updates => {
            setCalls++;
            return origSet(updates)
        };
        eventStore.doSort = (...args) => {
            sortCalls++;
            return origDoSort(...args)
        };
        scheduler.on('eventChange', payload => changes.push(payload));

        // 1. No-op call with identical dates & resourceId writes nothing
        const noopResult = scheduler.moveEvent('ev-1', {
            startDate : '2026-11-09T02:00:00Z',
            endDate   : '2026-11-09T04:00:00Z',
            resourceId: 'r-1'
        });

        expect(noopResult).toBeNull();
        expect(setCalls).toBe(0);
        expect(sortCalls).toBe(0);
        expect(changes.length).toBe(0);

        // 2. Valid move + cross-resource reassignment writes once and fires eventChange
        const moved = scheduler.moveEvent('ev-1', {
            startDate : '2026-11-09T05:00:00Z',
            endDate   : '2026-11-09T07:00:00Z',
            resourceId: 'r-2'
        });

        expect(moved).not.toBeNull();
        expect(setCalls).toBe(1);
        expect(sortCalls).toBe(1);
        expect(changes.length).toBe(1);
        expect(changes[0]).toMatchObject({changeSource: 'api', source: scheduler.id});
        expect(changes[0].action).toBe('move');
        expect(changes[0].record).toBe(record);
        expect(changes[0].changes).toEqual(moved);
        expect(changes[0].updates).toBe(changes[0].changes);
        expect(changes[0].resourceId).toBe('r-2');
        expect(changes[0].startDate.toISOString()).toBe('2026-11-09T05:00:00.000Z');
        expect(changes[0].endDate.toISOString()).toBe('2026-11-09T07:00:00.000Z');
        expect(changes[0].previous).toEqual({
            endDate   : new Date('2026-11-09T04:00:00.000Z'),
            resourceId: 'r-1',
            startDate : new Date('2026-11-09T02:00:00.000Z')
        });
        expect(record.startDate.toISOString()).toBe('2026-11-09T05:00:00.000Z');
        expect(record.endDate.toISOString()).toBe('2026-11-09T07:00:00.000Z');
        expect(record.resourceId).toBe('r-2');

        // 3. Out-of-bounds move clamps within [axis.start, axis.end] and enforces minimumDuration (30m)
        scheduler.moveEvent(record, {
            startDate: '2026-11-08T22:00:00Z',
            endDate  : '2026-11-08T22:10:00Z'
        }, {source: 'integration'});

        expect(changes[1]).toMatchObject({changeSource: 'integration', source: scheduler.id});
        expect(record.startDate.toISOString()).toBe('2026-11-09T00:00:00.000Z');
        expect(record.endDate.toISOString()).toBe('2026-11-09T00:30:00.000Z');

        // 4. F2 falsifier: custom startDateField ('begin') and endDateField ('finish') key both changes and previous by custom field names
        const
            customEventStore = Neo.create(Store, {
                keyProperty: 'id',
                model      : {
                    fields: [
                        {name: 'id',         type: 'String'},
                        {name: 'resourceId', type: 'String'},
                        {name: 'title',      type: 'String'},
                        {name: 'begin',      type: 'Date'},
                        {name: 'finish',     type: 'Date'}
                    ]
                },
                data: [{
                    id        : 'c-1',
                    resourceId: 'r-1',
                    title     : 'Custom Fields',
                    begin     : new Date('2026-11-09T01:00:00.000Z'),
                    finish    : new Date('2026-11-09T03:00:00.000Z')
                }]
            }),
            customScheduler = Neo.create(SchedulerContainer, {
                appName,
                endDateField  : 'finish',
                eventStore    : customEventStore,
                startDateField: 'begin',
                store         : resourceStore,
                timeAxis      : {
                    start      : '2026-11-09T00:00:00Z',
                    end        : '2026-11-09T12:00:00Z',
                    tickUnit   : 'hour',
                    tickStep   : 1,
                    pxPerMinute: 1,
                    snapMinutes: 15
                }
            }),
            customEvents = [];

        customScheduler.on('eventChange', payload => customEvents.push(payload));

        customScheduler.moveEvent('c-1', {
            startDate: '2026-11-09T04:00:00.000Z',
            endDate  : '2026-11-09T06:00:00.000Z'
        });

        expect(customEvents.length).toBe(1);
        expect(customEvents[0].changes).toEqual({
            begin : new Date('2026-11-09T04:00:00.000Z'),
            finish: new Date('2026-11-09T06:00:00.000Z')
        });
        expect(customEvents[0].previous).toEqual({
            begin : new Date('2026-11-09T01:00:00.000Z'),
            finish: new Date('2026-11-09T03:00:00.000Z')
        });
        expect(Object.keys(customEvents[0].previous)).toEqual(Object.keys(customEvents[0].changes));

        const customRec = customEventStore.get('c-1');
        customRec.set(customEvents[0].previous);
        expect(customRec.begin.toISOString()).toBe('2026-11-09T01:00:00.000Z');
        expect(customRec.finish.toISOString()).toBe('2026-11-09T03:00:00.000Z');

        customScheduler.destroy();
        customEventStore.destroy();
        eventStore.destroy();
        resourceStore.destroy()
    });

    test('EventDragZone pointer drag-move, edge resize, cross-resource row drop, and Escape cancel route through moveEvent()', async () => {
        const
            resourceStore = Neo.create(Store, {
                keyProperty: 'id',
                model      : {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]},
                data       : [
                    {id: 'r-1', name: 'Resource 1'},
                    {id: 'r-2', name: 'Resource 2'}
                ]
            }),
            eventStore = Neo.create(EventStore, {
                data: [
                    {id: 'ev-1', resourceId: 'r-1', title: 'Draggable', startDate: '2026-11-09T01:00:00Z', endDate: '2026-11-09T02:00:00Z'}
                ]
            });

        scheduler = Neo.create(SchedulerContainer, {
            appName,
            eventStore,
            store   : resourceStore,
            timeAxis: {
                start      : '2026-11-09T00:00:00Z',
                end        : '2026-11-09T12:00:00Z',
                tickUnit   : 'hour',
                tickStep   : 1,
                pxPerMinute: 1,
                snapMinutes: 15
            },
            viewportWidth: 400
        });

        scheduler.view.availableHeight = 200;
        scheduler.body.containerWidth  = 600;
        scheduler.timelineColumn.refreshMountedRows();

        const
            record        = eventStore.get('ev-1'),
            origMoveEvent = scheduler.moveEvent.bind(scheduler),
            barNode       = getRowTrackBars(scheduler, 0)[0],
            r2Row         = scheduler.body.items[1],
            zone          = scheduler.eventDragZone;

        expect(zone).toBeInstanceOf(SchedulerEventDragZone);
        expect(scheduler.barDraggable).toBe(true);
        expect(scheduler.dragResortable).toBe(false);
        expect(Object.hasOwn(zone, 'dragEnd')).toBe(false);
        expect(Object.hasOwn(zone, 'onDragEnd')).toBe(false);
        expect(Object.hasOwn(zone, 'onDragMove')).toBe(false);
        expect(Object.hasOwn(zone, 'resolveTarget')).toBe(false);

        let moveEventCalls = 0;
        scheduler.moveEvent = (...args) => {
            moveEventCalls++;
            return origMoveEvent(...args)
        };

        // 1. Whole-bar move from 01:00..02:00 (+60px..+120px) by +90px -> 02:30..03:30 onto row r-2
        await scheduler.onBarDragStart({
            axisOffset: 70,
            path      : [
                barNode,
                {id: `${ scheduler.body.items[0].id}__track`, cls: ['neo-timeline-track'], rect: {left: 200}}
            ]
        });

        zone.onDragMove({
            axisOffset: 160,
            path      : [barNode],
            targetPath: [
                {id: r2Row.id, cls: ['neo-grid-row'], data: {recordId: r2Row.vdom.data.recordId}}
            ]
        });

        zone.onDragEnd({
            path: [barNode]
        });

        expect(moveEventCalls).toBe(1);
        expect(record.startDate.toISOString()).toBe('2026-11-09T02:30:00.000Z');
        expect(record.endDate.toISOString()).toBe('2026-11-09T03:30:00.000Z');
        expect(record.resourceId).toBe('r-2');

        // 2. End-handle resize (.neo-resizable-end) from 03:30 (210px) to 04:15 (255px)
        const r2BarNode = getRowTrackBars(scheduler, 1)[0];
        await scheduler.onBarDragStart({
            axisOffset: 210,
            path      : [
                {id: `${r2BarNode.id}__resize-end`, cls: ['neo-timeline-bar-handle', 'neo-resizable', 'neo-resizable-end']},
                r2BarNode,
                {id: `${r2Row.id}__track`, cls: ['neo-timeline-track'], rect: {left: 200}}
            ]
        });

        zone.onDragMove({
            axisOffset: 255,
            path      : [r2BarNode]
        });

        zone.onDragEnd({
            path: [r2BarNode]
        });

        expect(moveEventCalls).toBe(2);
        expect(record.startDate.toISOString()).toBe('2026-11-09T02:30:00.000Z');
        expect(record.endDate.toISOString()).toBe('2026-11-09T04:15:00.000Z');

        // 3. Escape mid-drag aborts and leaves record untouched (zero additional moveEvent calls)
        await scheduler.onBarDragStart({
            axisOffset: 150,
            path      : [r2BarNode]
        });

        zone.onDragMove({
            axisOffset: 360,
            path      : [r2BarNode]
        });

        scheduler.onSchedulerKeyDown({key: 'Escape'});
        zone.onDragEnd({path: [r2BarNode]});

        expect(moveEventCalls).toBe(2);
        expect(record.startDate.toISOString()).toBe('2026-11-09T02:30:00.000Z');
        expect(record.endDate.toISOString()).toBe('2026-11-09T04:15:00.000Z');

        // 4. barDraggable toggle destroys and recreates the zone cleanly
        scheduler.barDraggable = false;
        expect(scheduler.eventDragZone).toBeNull();
        scheduler.barDraggable = true;
        expect(scheduler.eventDragZone).toBeInstanceOf(SchedulerEventDragZone);

        eventStore.destroy();
        resourceStore.destroy()
    });

    test('keyboard ArrowLeft/ArrowRight and Shift+ArrowLeft/ArrowRight reschedule and resize bars by snapMinutes', () => {
        const
            resourceStore = Neo.create(Store, {
                keyProperty: 'id',
                model      : {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]},
                data       : [{id: 'r-1', name: 'Resource 1'}]
            }),
            eventStore = Neo.create(EventStore, {
                data: [
                    {id: 'ev-1', resourceId: 'r-1', title: 'Keyboard Bar', startDate: '2026-11-09T02:00:00Z', endDate: '2026-11-09T03:00:00Z'}
                ]
            });

        scheduler = Neo.create(SchedulerContainer, {
            appName,
            eventStore,
            store   : resourceStore,
            timeAxis: {
                start      : '2026-11-09T00:00:00Z',
                end        : '2026-11-09T12:00:00Z',
                tickUnit   : 'hour',
                tickStep   : 1,
                pxPerMinute: 1,
                snapMinutes: 15
            }
        });

        scheduler.view.availableHeight = 200;
        scheduler.body.containerWidth  = 600;
        scheduler.timelineColumn.refreshMountedRows();

        const
            record  = eventStore.get('ev-1'),
            barNode = getRowTrackBars(scheduler, 0)[0];

        const changes = [];
        scheduler.on('eventChange', payload => changes.push(payload));

        // ArrowRight shifts +15m -> 02:15..03:15
        scheduler.onBarKeyDown({
            key     : 'ArrowRight',
            ctrlKey : true,
            path    : [barNode],
            shiftKey: false
        });
        expect(record.startDate.toISOString()).toBe('2026-11-09T02:15:00.000Z');
        expect(record.endDate.toISOString()).toBe('2026-11-09T03:15:00.000Z');

        // ArrowLeft shifts -15m -> 02:00..03:00
        scheduler.onBarKeyDown({
            key     : 'ArrowLeft',
            ctrlKey : true,
            path    : [barNode],
            shiftKey: false
        });
        expect(record.startDate.toISOString()).toBe('2026-11-09T02:00:00.000Z');
        expect(record.endDate.toISOString()).toBe('2026-11-09T03:00:00.000Z');

        // Shift+ArrowRight resizes endDate +15m -> 02:00..03:15
        scheduler.onBarKeyDown({
            key     : 'ArrowRight',
            ctrlKey : true,
            path    : [barNode],
            shiftKey: true
        });
        expect(record.startDate.toISOString()).toBe('2026-11-09T02:00:00.000Z');
        expect(record.endDate.toISOString()).toBe('2026-11-09T03:15:00.000Z');

        // Shift+ArrowLeft resizes endDate -15m -> 02:00..03:00
        scheduler.onBarKeyDown({
            key     : 'ArrowLeft',
            ctrlKey : true,
            path    : [barNode],
            shiftKey: true
        });
        expect(record.startDate.toISOString()).toBe('2026-11-09T02:00:00.000Z');
        expect(record.endDate.toISOString()).toBe('2026-11-09T03:00:00.000Z');

        expect(changes.map(({action, changeSource, source}) => ({action, changeSource, source}))).toEqual([
            {action: 'move',   changeSource: 'keyboard', source: scheduler.id},
            {action: 'move',   changeSource: 'keyboard', source: scheduler.id},
            {action: 'resize', changeSource: 'keyboard', source: scheduler.id},
            {action: 'resize', changeSource: 'keyboard', source: scheduler.id}
        ]);

        scheduler.barDraggable = false;
        const disabledBar = getRowTrackBars(scheduler, 0)[0];
        expect(disabledBar.data.keyboardStep).toBeUndefined();
        expect(disabledBar['aria-keyshortcuts']).not.toContain('Control+');
        expect(scheduler.onBarKeyDown({key: 'ArrowRight', ctrlKey: true, path: [barNode]})).toBeNull();
        expect(scheduler.applyBarKeyStep({eventId: 'ev-1', isRtl: false, key: 'ArrowRight', shiftKey: false})).toBeNull();
        expect(record.startDate.toISOString()).toBe('2026-11-09T02:00:00.000Z');
        expect(record.endDate.toISOString()).toBe('2026-11-09T03:00:00.000Z');
        expect(changes).toHaveLength(4);
        scheduler.barDraggable = true;
        expect(getRowTrackBars(scheduler, 0)[0].data.keyboardStep).toBe('true');

        const nonDraggableBar = {...barNode, data: {...barNode.data}};
        delete nonDraggableBar.data.keyboardStep;
        expect(scheduler.onBarKeyDown({key: 'ArrowRight', ctrlKey: true, path: [nonDraggableBar]})).toBeNull();
        expect(changes).toHaveLength(4);

        eventStore.destroy();
        resourceStore.destroy()
    });

    test('editor shares one writer with configured fields and reuses its dialog', () => {
        const resources = Neo.create(Store, {keyProperty: 'id', data: [{id: 'r-1'}]});
        const events    = Neo.create(Store, {keyProperty: 'id', model: {fields: [
            {name: 'id'}, {name: 'resourceId'}, {name: 'label'}, {name: 'note'},
            {name: 'begin', type: 'Date'}, {name: 'finish', type: 'Date'}
        ]}, data: [{id: 'a', resourceId: 'r-1', label: 'Before', note: 'Old',
            begin: new Date('2026-11-09T02:00Z'), finish: new Date('2026-11-09T04:00Z')}]});
        scheduler = Neo.create(SchedulerContainer, {appName, editable: true, store: resources, eventStore: events,
            titleField: 'label', startDateField: 'begin', endDateField: 'finish',
            timeAxis  : {timeZone: 'UTC', start: '2026-11-09', end: '2026-11-10'}});
        const record = events.get('a'), changes = [];
        scheduler.on('eventChange', event => changes.push(event));
        const editor = scheduler.openEventEditor('a');
        editor.setFieldValue('label', 'After');
        editor.setFieldValue('begin', '2026-11-09T03:00');
        editor.save();
        expect(record.label).toBe('After');
        expect(record.begin.toISOString()).toBe('2026-11-09T03:00:00.000Z');
        expect(changes).toHaveLength(1);
        expect(scheduler.openEventEditor('a')).toBe(editor);
        scheduler.commitTimelineEdit(record, {note: 'New'}, {source: 'editor'});
        expect(record.note).toBe('New');
        scheduler.destroy(); scheduler = null; events.destroy(); resources.destroy()
    });

    test.describe('the editor below the minimum (#21722)', () => {
        const message = 'The end must be at least 30 minutes after the start';
        let events, resources;

        test.beforeEach(() => {
            resources = Neo.create(Store, {keyProperty: 'id', data: [{id: 'r-1'}]});
            events    = Neo.create(EventStore, {data: [
                {id: 'long', resourceId: 'r-1', title: 'Three hours',    startDate: '2026-11-09T08:00:00Z', endDate: '2026-11-09T11:00:00Z'},
                {id: 'min',  resourceId: 'r-1', title: 'At the minimum', startDate: '2026-11-09T12:00:00Z', endDate: '2026-11-09T12:30:00Z'}
            ]});
            scheduler = Neo.create(SchedulerContainer, {appName, editable: true, minimumDuration: 30, store: resources, eventStore: events,
                timeAxis: {timeZone: 'UTC', start: '2026-11-09', end: '2026-11-10', snapMinutes: 15}})
        });

        test.afterEach(() => {
            scheduler.destroy(); scheduler = null; events.destroy(); resources.destroy()
        });

        test('an end that leaves an event shorter than the minimum is refused, not moved', () => {
            const record = events.get('long'), editor = scheduler.openEventEditor('long');

            editor.setFieldValue('endDate', '2026-11-09T08:15');

            expect(editor.save(), 'the editor keeps its draft').toBe(false);
            expect(record.endDate.toISOString(), 'the record keeps its end').toBe('2026-11-09T11:00:00.000Z');
            // Only the end's time changed, so its time field carries the refusal
            expect(editor.getField('endDate__time').error).toBe(message);
            expect(editor.getField('endDate').error).toBeFalsy()
        });

        test('an event already at the minimum gets the same refusal', () => {
            const record = events.get('min'), editor = scheduler.openEventEditor('min');

            editor.setFieldValue('endDate', '2026-11-09T12:15');

            expect(editor.save()).toBe(false);
            expect(record.endDate.toISOString()).toBe('2026-11-09T12:30:00.000Z');
            expect(editor.getField('endDate__time').error).toBe(message);
            expect(editor.getField('endDate').error).toBeFalsy()
        });

        test('a start moved within the minimum of the end is refused on the Start time field', () => {
            const record = events.get('long'), editor = scheduler.openEventEditor('long');

            editor.setFieldValue('startDate', '2026-11-09T10:45');

            expect(editor.save()).toBe(false);
            expect(record.startDate.toISOString()).toBe('2026-11-09T08:00:00.000Z');
            expect(editor.getField('startDate__time').error).toBe(message);
            expect(editor.getField('startDate').error).toBeFalsy()
        });

        test('a range at the minimum saves, and a gesture below it is still clamped', () => {
            const record = events.get('long'), editor = scheduler.openEventEditor('long');

            editor.setFieldValue('endDate', '2026-11-09T08:30');
            editor.save();
            expect(record.endDate.toISOString()).toBe('2026-11-09T08:30:00.000Z');

            scheduler.moveEvent(record, {endDate: '2026-11-09T08:10:00Z'}, {resizeEdge: 'end', source: 'resize'});
            expect(record.endDate.toISOString(), 'a resize clamps to the minimum').toBe('2026-11-09T08:30:00.000Z');

            scheduler.moveEvent(record, {endDate: '2026-11-09T09:00:00Z'}, {resizeEdge: 'end', source: 'resize'});
            scheduler.moveEvent(record, {endDate: '2026-11-09T08:05:00Z'}, {resizeEdge: 'end', source: 'resize'});
            expect(record.endDate.toISOString(), 'from a longer range too').toBe('2026-11-09T08:30:00.000Z')
        });
    });

    test('resource identity agrees across projection, editor options and the writer', () => {
        const resources = Neo.create(Store, {keyProperty: 'id', model: {fields: [{name: 'id'}, {name: 'name'}]},
            data: [{id: 7, name: 'Seven'}, {id: 8, name: 'Eight'}]});
        const events = Neo.create(EventStore, {data: [{id: 'a', resourceId: '7', title: 'Event',
            startDate: '2026-11-09T02:00Z', endDate: '2026-11-09T04:00Z'}]});
        scheduler = Neo.create(SchedulerContainer, {appName, editable: true, store: resources, eventStore: events,
            timeAxis: {start: '2026-11-09T00:00Z', end: '2026-11-10T00:00Z'}});
        const record = events.get('a');
        expect(scheduler.getResourceEvents(7).map(item => item.id)).toEqual(['a']);
        const editor = scheduler.openEventEditor('a');
        expect(editor.getResourceOptions(record)).toEqual([{id: 7, name: 'Seven'}, {id: 8, name: 'Eight'}]);
        expect(scheduler.moveEvent(record, {resourceId: 7})).toBeNull();
        expect(record.resourceId).toBe('7');
        scheduler.moveEvent(record, {resourceId: 8});
        expect(String(record.resourceId)).toBe('8');
        expect(scheduler.getResourceEvents(8).map(item => item.id)).toEqual(['a']);
        scheduler.destroy(); scheduler = null; events.destroy(); resources.destroy()
    });

    test('dispatches one snapped proxy delta in viewport coordinates without changing the vertical base', () => {
        const axis       = Neo.create(TimeAxis, {start: '2026-11-09T00:00Z', end: '2026-11-10T00:00Z', pxPerMinute: 1});
        const next       = {startDate: new Date('2026-11-09T02:00Z'), endDate: new Date('2026-11-09T03:00Z')};
        const horizontal = Neo.create(SchedulerEventDragZone, {appName, axis, trackOrigin: 200, offsetY: 12});
        const vertical   = Neo.create(EventDragZone, {appName, axis, orientation: 'vertical'});
        const original   = Neo.applyDeltas, calls = [];
        Neo.applyDeltas = (...args) => calls.push(args);
        try {
            for (const zone of [horizontal, vertical]) {
                zone.initialSnapshot = {};
                zone.dragProxy = {id: 'proxy'};
                zone.datesFor = () => next;
                zone.dragMove({clientY: 350, axisOffset: 120});
                zone.dragProxy = null
            }
            expect(calls).toHaveLength(2);
            expect(calls[0][1]).toEqual([{id: 'proxy', style: {left: '320px', width: '60px', top: '338px'}}]);
            expect(calls[1][1]).toEqual([{id: 'proxy', style: {top: '120px', height: '60px'}}])
        } finally {
            Neo.applyDeltas = original;
            horizontal.destroy(); vertical.destroy(); axis.destroy()
        }
    });

    test('resolves real owned grid rows with numeric keys and refuses rows from another scheduler', () => {
        const model            = {fields: [{name: 'id', type: 'Number'}]};
        const resources        = Neo.create(Store, {keyProperty: 'id', model, data: [{id: 7}, {id: 8}]});
        const foreignResources = Neo.create(Store, {keyProperty: 'id', model: {fields: [{name: 'id', type: 'Number'}]}, data: [{id: 9}]});
        scheduler = Neo.create(SchedulerContainer, {appName, store: resources, eventStore: {}, timeAxis: {}});
        const foreign = Neo.create(SchedulerContainer, {appName, store: foreignResources, eventStore: {}, timeAxis: {}});
        scheduler.view.availableHeight = 150;
        scheduler.body.containerWidth  = 600;
        foreign.view.availableHeight   = 150;
        foreign.body.containerWidth    = 600;
        try {
            const row = scheduler.body.items[1], otherRow = foreign.body.items[0];
            expect(row.record.id).toBe(8);
            expect(scheduler.resolveRowTarget({targetPath: [row.vdom]})).toEqual({id: row.id, resourceId: 8});
            expect(scheduler.resolveRowTarget({targetPath: [otherRow.vdom]})).toBeNull();
            expect(scheduler.resolveRowTarget({targetPath: [{id: 'not-a-row', data: {recordId: 8}}]})).toBeNull();
            const zone = scheduler.ensureEventDragZone();
            zone.targetCls = 'custom-drop-target';
            expect(zone.resolveTarget({targetPath: [{id: 'custom', cls: ['custom-drop-target'], resourceId: 12}]}))
                .toEqual({id: 'custom', resourceId: 12});
            expect(zone.resolveTarget({targetPath: [otherRow.vdom]})).toBeNull()
        } finally {
            foreign.destroy(); resources.destroy(); foreignResources.destroy()
        }
    });

    test('owns configured event stores and axes, but never borrowed instances', () => {
        const resources     = Neo.create(Store, {data: []});
        const borrowedStore = Neo.create(EventStore);
        const borrowedAxis  = Neo.create(TimeAxis, {});
        scheduler = Neo.create(SchedulerContainer, {appName, store: resources, eventStore: {}, timeAxis: {}});
        const ownedStore = scheduler.eventStore, ownedAxis = scheduler.timeAxis;
        scheduler.eventStore = ownedStore;
        scheduler.timeAxis = ownedAxis;
        expect(ownedStore.isDestroyed).not.toBe(true);
        expect(ownedAxis.isDestroyed).not.toBe(true);
        scheduler.eventStore = borrowedStore;
        scheduler.timeAxis = borrowedAxis;
        expect(ownedStore.isDestroyed).toBe(true);
        expect(ownedAxis.isDestroyed).toBe(true);
        scheduler.destroy(); scheduler = null;
        expect(borrowedStore.isDestroyed).not.toBe(true);
        expect(borrowedAxis.isDestroyed).not.toBe(true);
        borrowedStore.destroy(); borrowedAxis.destroy(); resources.destroy()
    });

    test('onBarKeyDown refreshes active writing direction when mounted and serializes rapid arrow steps', async () => {
        const
            resourceStore = Neo.create(Store, {
                keyProperty: 'id',
                model      : {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]},
                data       : [{id: 'r-1', name: 'Bay 1'}]
            }),
            eventStore    = Neo.create(EventStore, {
                data: [{
                    id        : 'ev-1',
                    resourceId: 'r-1',
                    title     : 'Stop 14',
                    startDate : new Date('2026-11-20T07:15:00.000Z'),
                    endDate   : new Date('2026-11-20T07:45:00.000Z')
                }]
            }),
            origDomAccess = Neo.main?.DomAccess;

        let liveDirection = 'ltr';

        Neo.main           = Neo.main || {};
        Neo.main.DomAccess = {
            ...origDomAccess,
            getComputedStyle: async () => {
                await Promise.resolve();
                return {direction: liveDirection}
            }
        };

        try {
            scheduler = Neo.create(SchedulerContainer, {
                appName,
                eventStore,
                store   : resourceStore,
                timeAxis: {
                    end        : '2026-11-20T12:00:00.000Z',
                    snapMinutes: 15,
                    start      : '2026-11-20T06:00:00.000Z',
                    timeZone   : 'UTC'
                },
                windowId: 'main'
            });

            scheduler.view.availableHeight = 160;
            scheduler.body.containerWidth  = 600;
            scheduler.timelineColumn.refreshMountedRows();
            scheduler.mounted = true;

            const
                record  = eventStore.get('ev-1'),
                barNode = getRowTrackBars(scheduler, 0)[0];

            // LTR: ArrowRight moves +15m (07:30..08:00)
            await scheduler.onBarKeyDown({key: 'ArrowRight', ctrlKey : true, path: [barNode], shiftKey: false});
            expect(record.startDate.toISOString()).toBe('2026-11-20T07:30:00.000Z');
            expect(record.endDate.toISOString()).toBe('2026-11-20T08:00:00.000Z');

            // Flip document direction to RTL without firing focusin; rapid ArrowLeft + Shift+ArrowLeft serialize in order
            liveDirection = 'rtl';
            const p1 = scheduler.onBarKeyDown({key: 'ArrowLeft', ctrlKey : true, path: [barNode], shiftKey: false});
            const p2 = scheduler.onBarKeyDown({key: 'ArrowLeft', ctrlKey : true, path: [barNode], shiftKey: true});
            await Promise.all([p1, p2]);

            expect(scheduler.isRtlDirection).toBe(true);
            expect(record.startDate.toISOString()).toBe('2026-11-20T07:45:00.000Z');
            expect(record.endDate.toISOString()).toBe('2026-11-20T08:30:00.000Z');

            // Flip back to LTR without focusin: ArrowLeft moves -15m (07:30..08:15)
            liveDirection = 'ltr';
            await scheduler.onBarKeyDown({key: 'ArrowLeft', ctrlKey : true, path: [barNode], shiftKey: false});
            expect(scheduler.isRtlDirection).toBe(false);
            expect(record.startDate.toISOString()).toBe('2026-11-20T07:30:00.000Z');
            expect(record.endDate.toISOString()).toBe('2026-11-20T08:15:00.000Z')
        } finally {
            Neo.main.DomAccess = origDomAccess;
            eventStore.destroy();
            resourceStore.destroy()
        }
    });
});
