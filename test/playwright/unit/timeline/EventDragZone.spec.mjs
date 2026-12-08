import {setup} from '../../setup.mjs';

const appName = 'EventDragZoneTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: false,
        unitTestMode           : true,
        useDomApiRenderer      : false
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect}         from '@playwright/test';
import Neo                    from '../../../../src/Neo.mjs';
import * as core              from '../../../../src/core/_export.mjs';
import Component              from '../../../../src/component/Base.mjs';
import DragZone               from '../../../../src/draggable/DragZone.mjs';
import EventDragZone          from '../../../../src/timeline/draggable/EventDragZone.mjs';
import EventStore             from '../../../../src/timeline/store/Events.mjs';
import GanttEventDragZone     from '../../../../src/gantt/EventDragZone.mjs';
import SchedulerEventDragZone from '../../../../src/scheduler/EventDragZone.mjs';
import TimeAxis               from '../../../../src/timeline/TimeAxis.mjs';

test.describe('Neo.timeline.draggable.EventDragZone', () => {
    test('computes horizontal and vertical proxy geometry from the snapped interval', () => {
        const axis = Neo.create(TimeAxis, {start: '2026-11-09T00:00Z', end: '2026-11-10T00:00Z', pxPerMinute: 1});
        const zone = Neo.create(EventDragZone, {axis});
        const next = {startDate: new Date('2026-11-09T02:00Z'), endDate: new Date('2026-11-09T05:00Z')};
        try {
            expect(zone.getDragProxyStyle(next, {})).toEqual({left: '120px', width: '180px'});
            zone.orientation = 'vertical';
            expect(zone.getDragProxyStyle(next, {})).toEqual({top: '120px', height: '180px'})
        } finally { zone.destroy(); axis.destroy() }
    });
    let setConfigsCalls = 0;

    test.beforeEach(() => {
        setConfigsCalls = 0;
        Neo.ns('Neo.main.addon.DragDrop', true);
        Neo.main.addon.DragDrop = {
            setConfigs         : () => { setConfigsCalls++; return Promise.resolve({}) },
            setDragProxyElement: () => Promise.resolve()
        }
    });

    test('matches DOM resource keys to numeric model keys and keeps empty distinct from absent', () => {
        const commits = [];
        const zone    = Neo.create(EventDragZone, {
            appName, eventRecord: {resourceId: 7},
            owner: {commitTimelineEdit: (item, changes) => { commits.push(changes); return changes }}
        });
        try {
            zone.pendingDrop = {startDate: new Date(0), endDate: new Date(1), resourceId: '7'};
            zone.dragEnd();
            expect(commits[0]).not.toHaveProperty('resourceId');
            zone.eventRecord = {resourceId: null};
            zone.pendingDrop = {startDate: new Date(0), endDate: new Date(1), resourceId: ''};
            zone.dragEnd();
            expect(commits[1].resourceId).toBe('')
        } finally { zone.destroy() }
    });

    test('extends Neo.draggable.DragZone, runs base DragZone#dragStart, and commits one reactive record.set on drop', async () => {
        expect(core.Base.prototype.isPrototypeOf(EventDragZone.prototype)).toBe(true);
        expect(DragZone.prototype.isPrototypeOf(EventDragZone.prototype)).toBe(true);

        const axis = Neo.create(TimeAxis, {
            start      : new Date(2026, 10, 9, 8, 0, 0, 0),
            end        : new Date(2026, 10, 9, 18, 0, 0, 0),
            pxPerMinute: 2, // 120px per hour
            snapMinutes: 15
        });

        const store = Neo.create(EventStore, {
            data: [{
                id        : 'ev-1',
                title     : 'Deploy Window',
                resourceId: 'res-a',
                startDate : new Date(2026, 10, 9, 9, 0, 0, 0),  // offset 120px
                endDate   : new Date(2026, 10, 9, 10, 0, 0, 0)  // offset 240px
            }, {
                id        : 'ev-2',
                title     : 'Checkup',
                resourceId: 'res-a',
                startDate : new Date(2026, 10, 9, 10, 30, 0, 0),
                endDate   : new Date(2026, 10, 9, 11, 0, 0, 0)
            }]
        });

        const record    = store.get('ev-1');
        let   recordChg = 0,
              baseStarted = 0;
        store.on('recordChange', () => { recordChg++ });

        const owner = {cls: [], removeCls: Component.prototype.removeCls};
        const zone  = Neo.create(EventDragZone, {
            appName,
            axis,
            eventRecord: record,
            owner,
            store
        });

        zone.on('dragStart', () => { baseStarted++ });

        // Grab 20px inside the bar (at 140px) and drag to 380px (bar start -> 360px = 11:00) over resource 'res-b'
        await zone.dragStart({
            axisOffset: 140,
            targetPath: [{id: 'row-a', cls: ['neo-timeline-row'], resourceId: 'res-a'}]
        });

        // Witness base DragZone#dragStart executed: setConfigs handshake, 'dragStart' event, and 'neo-is-dragging' class
        expect(setConfigsCalls).toBe(1);
        expect(baseStarted).toBe(1);
        expect(owner.cls).toContain('neo-is-dragging');

        zone.dragMove({
            axisOffset: 380,
            targetPath: [{id: 'row-b', cls: ['neo-timeline-row'], resourceId: 'res-b'}]
        });

        // Record is NOT mutated during dragMove
        expect(record.startDate.getTime()).toBe(new Date(2026, 10, 9, 9, 0, 0, 0).getTime());
        expect(recordChg).toBe(0);

        zone.dragEnd({});

        expect(owner.cls).not.toContain('neo-is-dragging');

        // Committed in one reactive record.set (not setSilent) and re-sorted in store
        expect(recordChg).toBe(1);
        expect(record.startDate.getTime()).toBe(new Date(2026, 10, 9, 11, 0, 0, 0).getTime());
        expect(record.endDate.getTime()).toBe(new Date(2026, 10, 9, 12, 0, 0, 0).getTime());
        expect(record.resourceId).toBe('res-b');
        expect(store.getAt(0).id).toBe('ev-2');
        expect(store.getAt(1).id).toBe('ev-1');

        zone.destroy();
        store.destroy();
        axis.destroy();
    });

    test('a refused drop leaves the original record unchanged and emits no commit', async () => {
        const axis = Neo.create(TimeAxis, {
            start: '2026-11-09T08:00Z', end: '2026-11-09T18:00Z', pxPerMinute: 2
        });
        const store = Neo.create(EventStore, {data: [{
            id: 'event', startDate: '2026-11-09T09:00Z', endDate: '2026-11-09T10:00Z'
        }]});
        const record = store.get('event'), calls = [], commits = [];
        const zone   = Neo.create(EventDragZone, {appName, axis, store, eventRecord: record, owner: {
            cls: [],
            removeCls: Component.prototype.removeCls,
            commitTimelineEdit(item, dates, meta) {
                calls.push({item, dates, meta});
                return false
            }
        }});

        try {
            zone.on('dropCommit', event => commits.push(event));
            await zone.dragStart({axisOffset: 120});
            zone.dragMove({axisOffset: 360});
            zone.dragEnd({});
            expect(calls).toHaveLength(1);
            expect(calls[0].item).toBe(record);
            expect(calls[0].dates.startDate.toISOString()).toBe('2026-11-09T11:00:00.000Z');
            expect(calls[0].meta.source).toBe('drag');
            expect(commits).toEqual([]);
            expect(record.startDate.toISOString()).toBe('2026-11-09T09:00:00.000Z');
            expect(zone.pendingDrop).toBeNull()
        } finally {
            zone.destroy();
            store.destroy();
            axis.destroy()
        }
    });

    test('leaves the record untouched when onDragCancel (Escape) fires after dragMove', async () => {
        const axis = Neo.create(TimeAxis, {
            start      : new Date(2026, 10, 9, 8, 0, 0, 0),
            end        : new Date(2026, 10, 9, 18, 0, 0, 0),
            pxPerMinute: 2,
            snapMinutes: 15
        });

        const store = Neo.create(EventStore, {
            data: [{
                id        : 'ev-cancel',
                title     : 'Immutable on Escape',
                resourceId: 'res-a',
                startDate : new Date(2026, 10, 9, 9, 0, 0, 0),
                endDate   : new Date(2026, 10, 9, 10, 0, 0, 0)
            }]
        });

        const record = store.get('ev-cancel');
        const zone   = Neo.create(EventDragZone, {
            appName,
            axis,
            eventRecord: record,
            owner      : {cls: ['neo-is-dragging'], removeCls: Component.prototype.removeCls},
            store
        });

        await zone.dragStart({axisOffset: 120});
        zone.dragMove({
            axisOffset: 360,
            targetPath: [{id: 'row-b', cls: ['neo-timeline-row'], resourceId: 'res-b'}]
        });

        expect(zone.pendingDrop).not.toBeNull();

        // Escape triggers onDragCancel -> dragEnd({cancelled: true})
        zone.onDragCancel({});

        expect(record.startDate.getTime()).toBe(new Date(2026, 10, 9, 9, 0, 0, 0).getTime());
        expect(record.endDate.getTime()).toBe(new Date(2026, 10, 9, 10, 0, 0, 0).getTime());
        expect(record.resourceId).toBe('res-a');
        expect(zone.pendingDrop).toBeNull();

        zone.destroy();
        store.destroy();
        axis.destroy();
    });

    test('resizes start and end edges with minimumDuration clamping and opposite-edge flip', async () => {
        const axis = Neo.create(TimeAxis, {
            start      : new Date(2026, 10, 9, 8, 0, 0, 0),
            end        : new Date(2026, 10, 9, 18, 0, 0, 0),
            pxPerMinute: 2,
            snapMinutes: 15
        });

        const store = Neo.create(EventStore, {
            data: [{
                id        : 'ev-resize',
                title     : 'Resizable Window',
                resourceId: 'res-a',
                startDate : new Date(2026, 10, 9, 9, 0, 0, 0),  // 120px
                endDate   : new Date(2026, 10, 9, 10, 0, 0, 0)  // 240px
            }]
        });

        const record = store.get('ev-resize');
        const zone   = Neo.create(EventDragZone, {
            appName,
            axis,
            eventRecord    : record,
            minimumDuration: 30,
            owner          : {cls: ['neo-is-dragging'], removeCls: Component.prototype.removeCls},
            resizeEdge     : 'end',
            store
        });

        // Resize end edge from 10:00 (240px) to 11:30 (420px)
        await zone.dragStart({axisOffset: 240});
        zone.dragMove({axisOffset: 420});
        zone.dragEnd({});

        expect(record.startDate.getTime()).toBe(new Date(2026, 10, 9, 9, 0, 0, 0).getTime());
        expect(record.endDate.getTime()).toBe(new Date(2026, 10, 9, 11, 30, 0, 0).getTime());

        // Resize start edge past end edge (flip) when enableResizingAcrossOppositeEdge is true
        zone.resizeEdge = 'start';
        await zone.dragStart({axisOffset: 120});
        zone.dragMove({axisOffset: 540}); // 12:30 (past 11:30 end)
        zone.dragEnd({});

        expect(record.startDate.getTime()).toBe(new Date(2026, 10, 9, 11, 30, 0, 0).getTime());
        expect(record.endDate.getTime()).toBe(new Date(2026, 10, 9, 12, 30, 0, 0).getTime());

        zone.destroy();
        store.destroy();
        axis.destroy();
    });

    test('an edge resize keeps its row and locks the perpendicular axis; a whole-bar move does not', () => {
        const axis     = Neo.create(TimeAxis, {start: '2026-11-09T00:00Z', end: '2026-11-10T00:00Z', pxPerMinute: 1});
        const zone     = Neo.create(EventDragZone, {axis, owner: {cls: []}});
        const otherRow = {resourceId: 'res-b'};

        zone.resolveTarget   = () => otherRow;
        zone.initialSnapshot = {startDate: new Date('2026-11-09T02:00Z'), endDate: new Date('2026-11-09T03:00Z'), resourceId: 'res-a'};

        try {
            for (const edge of ['start', 'end']) {
                zone.resizeEdge = edge;
                expect(zone.datesFor(60, otherRow).resourceId).toBe('res-a');
                zone.dragMove({axisOffset: 240});
                expect(zone.pendingDrop.resourceId).toBe('res-a');
                expect(zone.getMainThreadConfigs()).toMatchObject({moveHorizontal: true, moveVertical: false})
            }

            zone.orientation = 'vertical';
            expect(zone.getMainThreadConfigs()).toMatchObject({moveHorizontal: false, moveVertical: true});

            zone.orientation = 'horizontal';
            zone.resizeEdge  = null;
            zone.dragMove({axisOffset: 240});
            expect(zone.pendingDrop.resourceId).toBe('res-b');
            expect(zone.getMainThreadConfigs()).toMatchObject({moveHorizontal: true, moveVertical: true})
        } finally { zone.destroy(); axis.destroy() }
    });

    test('preserves exact duration on moves (5-min, milestone, axis-spanning) and honors minimumDuration on axis-end start flip', async () => {
        const axis = Neo.create(TimeAxis, {
            start      : new Date(2026, 10, 9, 8, 0, 0, 0),
            end        : new Date(2026, 10, 9, 18, 0, 0, 0),
            pxPerMinute: 2,
            snapMinutes: 15
        });

        const zone = Neo.create(EventDragZone, {
            appName,
            axis,
            minimumDuration: 15,
            owner          : {cls: []}
        });

        // 1. 5-min event (09:00–09:05) moved to offset 360 (11:00) keeps 5-min duration (11:00–11:05)
        zone.initialSnapshot = {
            startDate : new Date(2026, 10, 9, 9, 0, 0, 0),
            endDate   : new Date(2026, 10, 9, 9, 5, 0, 0),
            resourceId: 'res-a'
        };
        zone.resizeEdge = null;
        const moveShort = zone.datesFor(360);
        expect(moveShort.startDate.getTime()).toBe(new Date(2026, 10, 9, 11, 0, 0, 0).getTime());
        expect(moveShort.endDate.getTime()).toBe(new Date(2026, 10, 9, 11, 5, 0, 0).getTime());

        // 2. 0-min milestone (09:00–09:00) moved to offset 360 (11:00) keeps 0-min duration (11:00–11:00)
        zone.initialSnapshot = {
            startDate : new Date(2026, 10, 9, 9, 0, 0, 0),
            endDate   : new Date(2026, 10, 9, 9, 0, 0, 0),
            resourceId: 'res-a'
        };
        const moveMilestone = zone.datesFor(360);
        expect(moveMilestone.startDate.getTime()).toBe(new Date(2026, 10, 9, 11, 0, 0, 0).getTime());
        expect(moveMilestone.endDate.getTime()).toBe(new Date(2026, 10, 9, 11, 0, 0, 0).getTime());

        // 3. 720-min axis-spanning event (07:00–19:00) moved to offset 0 (08:00) keeps 720-min duration (08:00–20:00)
        zone.initialSnapshot = {
            startDate : new Date(2026, 10, 9, 7, 0, 0, 0),
            endDate   : new Date(2026, 10, 9, 19, 0, 0, 0),
            resourceId: 'res-a'
        };
        const moveSpanning = zone.datesFor(0);
        expect(moveSpanning.startDate.getTime()).toBe(new Date(2026, 10, 9, 8, 0, 0, 0).getTime());
        expect(moveSpanning.endDate.getTime()).toBe(new Date(2026, 10, 9, 20, 0, 0, 0).getTime());

        // 4. Start-edge resize past axis end (17:00–18:00 -> offset 1260) never collapses below minimumDuration (17:45–18:00)
        zone.initialSnapshot = {
            startDate : new Date(2026, 10, 9, 17, 0, 0, 0),
            endDate   : new Date(2026, 10, 9, 18, 0, 0, 0),
            resourceId: 'res-a'
        };
        zone.resizeEdge = 'start';
        const flipAtEnd = zone.datesFor(1260);
        expect(flipAtEnd.startDate.getTime()).toBe(new Date(2026, 10, 9, 17, 45, 0, 0).getTime());
        expect(flipAtEnd.endDate.getTime()).toBe(new Date(2026, 10, 9, 18, 0, 0, 0).getTime());

        zone.destroy();
        axis.destroy();
    });

    test('focuses dragged bar at dragStart with pointer modality and hands focus across cross-row barId replacement at dragEnd', async () => {
        const axis = Neo.create(TimeAxis, {
            start      : new Date(2026, 10, 9, 8, 0, 0, 0),
            end        : new Date(2026, 10, 9, 18, 0, 0, 0),
            pxPerMinute: 2,
            snapMinutes: 15
        });

        const store = Neo.create(EventStore, {
            data: [{
                id        : 'ev-focus',
                title     : 'Focus Move',
                resourceId: 'res-1',
                startDate : new Date(2026, 10, 9, 9, 0, 0, 0),
                endDate   : new Date(2026, 10, 9, 10, 0, 0, 0)
            }]
        });

        const focusCalls = [],
              ownerVdom  = {id: 'scheduler-1'},
              owner      = {
                  id       : 'scheduler-1',
                  vdom     : ownerVdom,
                  focus    : (...args) => focusCalls.push(args),
                  findBarId: id => `row-${record.resourceId}__bar__${id}`
              },
              record     = store.get('ev-focus'),
              zone       = Neo.create(EventDragZone, {
                  appName,
                  axis,
                  dragElement: ownerVdom,
                  eventRecord: record,
                  owner,
                  store
              });

        // Container fallback root (owner.vdom) does not trigger bar focus
        await zone.dragStart({axisOffset: 120});
        expect(focusCalls).toEqual([]);
        zone.dragEnd({cancelled: true});

        // Active bar node focuses at dragStart and skips restoreFrom on same-row drop
        zone.dragElement = {id: 'row-res-1__bar__ev-focus', cls: ['neo-timeline-bar']};
        await zone.dragStart({axisOffset: 120});
        expect(focusCalls).toEqual([[{id: 'row-res-1__bar__ev-focus', modality: 'pointer', preventScroll: true}]]);

        zone.dragMove({axisOffset: 180, targetPath: [{id: 'row-1', cls: ['neo-timeline-row'], data: {resourceId: 'res-1'}}]});
        zone.dragEnd({});
        expect(focusCalls.length).toBe(1);

        // Cross-row drop hands focus to the new row's bar node via restoreFrom
        focusCalls.length = 0;
        zone.dragElement  = {id: 'row-res-1__bar__ev-focus', cls: ['neo-timeline-bar']};
        await zone.dragStart({axisOffset: 180});
        zone.dragMove({axisOffset: 240, targetPath: [{id: 'row-2', cls: ['neo-timeline-row'], data: {resourceId: 'res-2'}}]});
        zone.dragEnd({});

        expect(focusCalls).toEqual([
            [{id: 'row-res-1__bar__ev-focus', modality: 'pointer', preventScroll: true}],
            [{id: 'row-res-2__bar__ev-focus', modality: 'pointer', preventScroll: true, restoreFrom: 'row-res-1__bar__ev-focus'}]
        ]);

        zone.destroy();
        store.destroy();
        axis.destroy();
    });

    test('buffers onDragMove during async dragStart keeping press grabOffset and flushes latest proxy style when mountedPromise settles', async () => {
        const axis = Neo.create(TimeAxis, {
            start      : new Date(2026, 10, 9, 8, 0, 0, 0),
            end        : new Date(2026, 10, 9, 18, 0, 0, 0),
            pxPerMinute: 2,
            snapMinutes: 15
        });

        const store = Neo.create(EventStore, {
            data: [{
                id        : 'ev-buffer',
                title     : 'Startup Sweep',
                resourceId: 'res-a',
                startDate : new Date(2026, 10, 9, 9, 0, 0, 0),  // 120px
                endDate   : new Date(2026, 10, 9, 10, 0, 0, 0)  // 240px
            }]
        });

        const record          = store.get('ev-buffer'),
              appliedDeltas   = [],
              origApplyDeltas = Neo.applyDeltas;

        let resolveSetConfigs, resolveProxyMount;

        Neo.applyDeltas = (windowId, deltas) => {
            appliedDeltas.push(deltas);
            return Promise.resolve()
        };

        Neo.main.addon.DragDrop.setConfigs = () => new Promise(resolve => {
            resolveSetConfigs = resolve
        });

        const owner = {cls: [], removeCls: Component.prototype.removeCls};
        const zone  = Neo.create(EventDragZone, {
            appName,
            axis,
            dragElement     : {id: 'bar-buffer', cls: ['neo-timeline-bar'], rect: {left: 120, top: 40, x: 120, y: 40, width: 120, height: 24}},
            eventRecord     : record,
            moveInMainThread: false,
            owner,
            store,
            useProxy        : true
        });

        zone.createDragProxy = async () => {
            const proxy = {
                id            : 'proxy-buffer-1',
                isDestroyed   : false,
                mounted       : false,
                mountedPromise: new Promise(resolve => { resolveProxyMount = resolve }),
                destroy() { this.isDestroyed = true }
            };
            zone.dragProxy = proxy;
            return proxy
        };

        try {
            // Press 20px inside the bar (140px) and sweep to 380px (+240px = +2h -> 11:00) while setConfigs is in flight
            const starting = zone.dragStart({
                axisOffset: 140,
                targetPath: [{id: 'row-a', cls: ['neo-timeline-row'], resourceId: 'res-a'}]
            });

            zone.onDragMove({
                axisOffset: 380,
                targetPath: [{id: 'row-b', cls: ['neo-timeline-row'], resourceId: 'res-b'}]
            });

            expect(zone.initialSnapshot).toBeNull();
            expect(zone.pendingDrop).toBeNull();

            resolveSetConfigs({});
            await starting;

            // grabOffset comes from drag:start (140 - 120 = 20), while pendingDrop reflects the buffered 380px move
            expect(zone.grabOffset).toBe(20);
            expect(zone.pendingDrop.startDate.getTime()).toBe(new Date(2026, 10, 9, 11, 0, 0, 0).getTime());
            expect(zone.pendingDrop.resourceId).toBe('res-b');
            expect(appliedDeltas).toEqual([[{id: 'proxy-buffer-1', style: {left: '360px', width: '120px'}}]]);

            // Move again to 440px (bar start -> 420px = 11:30) before proxy finishes mounting, then resolve mountedPromise
            zone.onDragMove({
                axisOffset: 440,
                targetPath: [{id: 'row-b', cls: ['neo-timeline-row'], resourceId: 'res-b'}]
            });
            expect(appliedDeltas).toHaveLength(2);

            resolveProxyMount();
            await Promise.resolve();

            // Post-mount continuation flushes the latest style (420px) once so async insertNode cannot leave left at start
            expect(appliedDeltas).toHaveLength(3);
            expect(appliedDeltas[2]).toEqual([{id: 'proxy-buffer-1', style: {left: '420px', width: '120px'}}]);

            zone.dragEnd({});
            expect(record.startDate.getTime()).toBe(new Date(2026, 10, 9, 11, 30, 0, 0).getTime());
            expect(record.resourceId).toBe('res-b');

            // Cancelling before mountedPromise settles emits no late delta after teardown
            appliedDeltas.length = 0;
            const secondStart = zone.dragStart({axisOffset: 420});
            zone.onDragMove({axisOffset: 540});
            resolveSetConfigs({});
            await secondStart;
            const countBeforeCancel = appliedDeltas.length;
            zone.onDragCancel({});
            resolveProxyMount();
            await Promise.resolve();
            expect(appliedDeltas).toHaveLength(countBeforeCancel)
        } finally {
            Neo.applyDeltas = origApplyDeltas;
            zone.destroy();
            store.destroy();
            axis.destroy()
        }
    });

    test('mirrors horizontal pointer coordinates, move/resize dates, and proxy bounds in RTL', async () => {
        const axis = Neo.create(TimeAxis, {
            start      : new Date(2026, 10, 9, 7, 0, 0, 0),
            end        : new Date(2026, 10, 9, 19, 0, 0, 0),
            pxPerMinute: 2, // 120px/hour
            snapMinutes: 15
        });
        const store = Neo.create(EventStore, {
            data: [{
                id        : 'ev-rtl',
                resourceId: 'res-a',
                title     : 'RTL Task',
                startDate : new Date(2026, 10, 9, 9, 0, 0, 0), // 240px from trackOrigin
                endDate   : new Date(2026, 10, 9, 11, 0, 0, 0) // 480px from trackOrigin
            }]
        });
        const
            record      = store.get('ev-rtl'),
            trackOrigin = 1000,
            zone        = Neo.create(EventDragZone, {
                appName,
                axis,
                eventRecord: record,
                rtl        : true,
                store,
                trackOrigin
            });

        try {
            // In RTL, axis offset grows as clientX moves leftward from trackOrigin (1000).
            expect(zone.rawPointerPosition({clientX: 760})).toBe(240);
            expect(zone.rawPointerPosition({clientX: 520})).toBe(480);

            // Drag start 20px inside the bar (240 + 20 = 260 -> clientX 740).
            await zone.dragStart({clientX: 740, clientY: 50});
            expect(zone.grabOffset).toBe(20);

            // Dragging leftward by 120px (clientX 620) moves startDate 1h later (10:00..12:00).
            zone.dragMove({clientX: 620, clientY: 50});
            expect(zone.pendingDrop.startDate.getTime()).toBe(new Date(2026, 10, 9, 10, 0, 0, 0).getTime());
            expect(zone.pendingDrop.endDate.getTime()).toBe(new Date(2026, 10, 9, 12, 0, 0, 0).getTime());

            // Dragging rightward by 120px from start (clientX 860) moves startDate 1h earlier (08:00..10:00).
            zone.dragMove({clientX: 860, clientY: 50});
            expect(zone.pendingDrop.startDate.getTime()).toBe(new Date(2026, 10, 9, 8, 0, 0, 0).getTime());
            expect(zone.pendingDrop.endDate.getTime()).toBe(new Date(2026, 10, 9, 10, 0, 0, 0).getTime());
            zone.onDragCancel({});

            // Resizing the end edge (left side in RTL, 480px -> clientX 520) leftward extends endDate (+1h -> 12:00).
            zone.resizeEdge = 'end';
            await zone.dragStart({clientX: 520, clientY: 50});
            zone.dragMove({clientX: 400, clientY: 50});
            expect(zone.pendingDrop.startDate.getTime()).toBe(new Date(2026, 10, 9, 9, 0, 0, 0).getTime());
            expect(zone.pendingDrop.endDate.getTime()).toBe(new Date(2026, 10, 9, 12, 0, 0, 0).getTime());
            zone.onDragCancel({});

            // Resizing the start edge (right side in RTL, 240px -> clientX 760) leftward moves startDate later (+1h -> 10:00).
            zone.resizeEdge = 'start';
            await zone.dragStart({clientX: 760, clientY: 50});
            zone.dragMove({clientX: 640, clientY: 50});
            expect(zone.pendingDrop.startDate.getTime()).toBe(new Date(2026, 10, 9, 10, 0, 0, 0).getTime());
            expect(zone.pendingDrop.endDate.getTime()).toBe(new Date(2026, 10, 9, 11, 0, 0, 0).getTime());
            zone.onDragCancel({});

            const schedulerZone = Neo.create(SchedulerEventDragZone, {
                appName,
                axis,
                dragElementRect: {top: 40},
                eventRecord    : record,
                resizeEdge     : 'end',
                rtl            : true,
                trackOrigin
            });
            const ganttZone = Neo.create(GanttEventDragZone, {
                appName,
                axis,
                dragElementRect: {top: 40},
                eventRecord    : record,
                owner          : {minBarWidthPx: 4, rowHeight: 40},
                rtl            : true,
                trackOrigin
            });
            const next = {
                startDate: new Date(2026, 10, 9, 9, 0, 0, 0), // offset 240
                endDate  : new Date(2026, 10, 9, 11, 0, 0, 0) // offset 480, width 240
            };

            try {
                // Physical left in RTL = trackOrigin - offset - width = 1000 - 240 - 240 = 520px
                expect(schedulerZone.getDragProxyStyle(next, {clientY: 50})).toEqual({
                    left : '520px',
                    top  : '40px',
                    width: '240px'
                });
                expect(ganttZone.getDragProxyStyle(next, {clientY: 50})).toEqual({
                    left : '520px',
                    top  : '40px',
                    width: '240px'
                });

                ganttZone.eventRecord = {milestone: true, isLeaf: true};
                const milestoneNext = {
                    startDate: new Date(2026, 10, 9, 9, 0, 0, 0),
                    endDate  : new Date(2026, 10, 9, 9, 0, 0, 0)
                };
                // Milestone half = 11 -> left = 1000 - 240 - 11 = 749px
                expect(ganttZone.getDragProxyStyle(milestoneNext, {clientY: 50})).toEqual({
                    height: '22px',
                    left  : '749px',
                    top   : '40px',
                    width : '22px'
                })
            } finally {
                schedulerZone.destroy();
                ganttZone.destroy()
            }
        } finally {
            zone.destroy();
            store.destroy();
            axis.destroy()
        }
    });

    // Empty-track drag-create sets useProxy false so Gantt dragStart does not require a rendered bar
    test('allows Gantt dragStart without a rendered bar when useProxy is false', async () => {
        const axis = Neo.create(TimeAxis, {
            start: '2026-11-09T00:00Z', end: '2026-11-10T00:00Z', pxPerMinute: 1
        });
        const record = {
            id: 'unsched', startDate: new Date('2026-11-09T01:00Z'), endDate: new Date('2026-11-09T02:00Z')
        };
        const zone = Neo.create(GanttEventDragZone, {
            appName,
            axis,
            useProxy   : false,
            dragElement: {id: 'track-only', cls: ['neo-timeline-track', 'neo-draggable']},
            eventRecord: record,
            resizeEdge : 'end',
            owner      : {
                cls             : ['neo-is-dragging'],
                removeCls       : Component.prototype.removeCls,
                canLinkTasks    : () => false,
                resolveTaskRecord: () => record
            }
        });

        try {
            await expect(zone.dragStart({axisOffset: 60})).resolves.toBeUndefined()
        } finally {
            zone.destroy();
            axis.destroy()
        }
    });
});
