import {test, expect} from '@playwright/test';
import {setup}        from '../../setup.mjs';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import DependencyLayer from '../../../../src/gantt/DependencyLayer.mjs';
import DependencyStore from '../../../../src/gantt/DependencyStore.mjs';
import GanttContainer  from '../../../../src/gantt/Container.mjs';
import Container       from '../../../../src/container/Base.mjs';
import RecordFactory   from '../../../../src/data/RecordFactory.mjs';
import TaskModel       from '../../../../src/gantt/TaskModel.mjs';
import TaskStore       from '../../../../src/gantt/TaskStore.mjs';
import TimeAxis        from '../../../../src/timeline/TimeAxis.mjs';

const appName = 'GanttContainerTest';

setup({
    neoConfig: {unitTestMode: true, allowVdomUpdatesInTests: false, useDomApiRenderer: false},
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}
});

class DelayedTaskModel extends TaskModel {
    static config = {
        className: 'Test.Unit.Gantt.DelayedTaskModel',
        fields   : [
            {name: 'delayMinutes', type: 'Integer', defaultValue: 0},
            {name: 'plannedEnd',   type: 'Date',    virtual: true, calculate: data => new Date(data.endDate.getTime() + data.delayMinutes * 60_000)}
        ]
    }
}

DelayedTaskModel = Neo.setupClass(DelayedTaskModel);

class ReuseCachingLayer extends DependencyLayer {
    static config = {
        className: 'Test.Unit.Gantt.ReuseCachingLayer'
    }

    compiledCount = 0

    canReuseCompiledRoutes() {
        return this.hasCompiledRoutes
    }

    onRoutesCompiled(routes) {
        this.compiledCount++
    }
}

ReuseCachingLayer = Neo.setupClass(ReuseCachingLayer);

class CustomTerminalFieldsLayer extends ReuseCachingLayer {
    static config = {
        className: 'Test.Unit.Gantt.CustomTerminalFieldsLayer'
    }

    static projectedTerminalFields(data) {
        let base = super.projectedTerminalFields(data),
            row  = data.store.items[data.index];

        if (base && row?.title === 'Widen') {
            return {...base, [data.endField]: new Date(new Date(base[data.endField]).getTime() + 180 * 60_000)}
        }

        return base
    }
}

CustomTerminalFieldsLayer = Neo.setupClass(CustomTerminalFieldsLayer);

class CustomRowBoxLayer extends ReuseCachingLayer {
    static config = {
        className: 'Test.Unit.Gantt.CustomRowBoxLayer'
    }

    getRowBox(data) {
        return super.getRowBox(data)
    }
}

CustomRowBoxLayer = Neo.setupClass(CustomRowBoxLayer);

class CustomCompileRoutesLayer extends ReuseCachingLayer {
    static config = {
        className: 'Test.Unit.Gantt.CustomCompileRoutesLayer'
    }

    compileRoutes() {
        return super.compileRoutes()
    }
}

CustomCompileRoutesLayer = Neo.setupClass(CustomCompileRoutesLayer);

class CustomNtypeGanttContainer extends GanttContainer {
    static config = {
        className: 'Test.Unit.Gantt.CustomNtypeContainer',
        ntype    : 'custom-gantt-container'
    }
}

CustomNtypeGanttContainer = Neo.setupClass(CustomNtypeGanttContainer);

test.describe('Neo.gantt.Container', () => {
    let gantt;

    const getRowTrackBars = (grid, rowIndex) => grid.body.items[rowIndex].vdom.cn[0].cn[0].cn[0].cn;

    test.beforeEach(() => {
        Neo.ns('Neo.main.addon.DragDrop', true);
        Neo.main.addon.DragDrop = {setConfigs: async () => ({})}
    });

    test.afterEach(() => {
        gantt?.destroy();
        gantt = null
    });

    test('bar tooltip exposes a renderer seam, uses chart labels, and releases its instance when disabled', () => {
        const store = Neo.create(TaskStore, {data: [{
            id: 'survey', title: 'Survey & plan', startDate: '2026-11-09T00:00:00Z', endDate: '2026-11-10T00:00:00Z'
        }]});

        gantt = Neo.create(GanttContainer, {
            appName,
            labels  : {tooltipStart: 'Begins'},
            store,
            timeAxis: {start: '2026-11-09', end: '2026-11-12', timeZone: 'UTC', tickUnit: 'day'}
        });

        const bar  = {id: 'survey-bar', data: {eventId: 'survey'}},
              data = {currentTarget: bar.id, path: [bar]};

        gantt.barTooltipInstance.fire('targetOver', {data});
        expect(gantt.barTooltipInstance.html).toContain('Survey &amp; plan');
        expect(gantt.barTooltipInstance.html).toContain('Begins:');

        gantt.barTooltip = {renderer: task => task.id};
        const tooltip = gantt.barTooltipInstance;
        tooltip.fire('targetOver', {data});
        expect(tooltip.html).toBe('survey');

        gantt.barTooltip = false;
        expect(tooltip.isDestroyed).toBe(true);
        expect(gantt.barTooltipInstance).toBeNull()
    });

    test('a preconstructed chart brings its delegated bar tooltip into the first adopted window', () => {
        const parent = Neo.create(Container, {appName, windowId: 1});
        try {
            gantt = Neo.create(GanttContainer, {
                timeAxis: {start: '2026-11-09', end: '2026-11-12', timeZone: 'UTC', tickUnit: 'day'}
            });
            const tooltip = gantt.barTooltipInstance;
            expect(tooltip.appName).toBeNull();
            expect(tooltip.windowId).toBeNull();
            parent.add(gantt);
            expect(gantt.barTooltipInstance).toBe(tooltip);
            expect(tooltip.appName).toBe(appName);
            expect(tooltip.windowId).toBe(1);
            expect(tooltip.app).toBe(gantt.app)
        } finally {
            parent.destroy();
            gantt = null
        }
    });

    test('moveTask() is the single writer and executes cycle-safe topological dependency cascade across FS, SS, FF, SF, lag, and cyclic graphs', () => {
        const
            taskStore = Neo.create(TaskStore, {
                data: [
                    {id: 't-a', parentId: null, isLeaf: true, title: 'Task A', startDate: '2026-11-09T02:00:00Z', endDate: '2026-11-09T04:00:00Z', duration: 2, durationUnit: 'hour'},
                    {id: 't-b', parentId: null, isLeaf: true, title: 'Task B (FS+1h)', startDate: '2026-11-09T05:00:00Z', endDate: '2026-11-09T07:00:00Z', duration: 2, durationUnit: 'hour'},
                    {id: 't-c', parentId: null, isLeaf: true, title: 'Task C (SS)',    startDate: '2026-11-09T05:00:00Z', endDate: '2026-11-09T06:00:00Z', duration: 1, durationUnit: 'hour'},
                    {id: 't-d', parentId: null, isLeaf: true, title: 'Task D (FF)',    startDate: '2026-11-09T05:00:00Z', endDate: '2026-11-09T07:00:00Z', duration: 2, durationUnit: 'hour'}
                ]
            }),
            dependencyStore = Neo.create(DependencyStore, {
                data: [
                    {id: 'd-ab', fromId: 't-a', toId: 't-b', type: 'FS', lag: 1, lagUnit: 'hour'},
                    {id: 'd-bc', fromId: 't-b', toId: 't-c', type: 'SS', lag: 0, lagUnit: 'hour'},
                    {id: 'd-bd', fromId: 't-b', toId: 't-d', type: 'FF', lag: 1, lagUnit: 'hour'},
                    // Deliberate cycle edge t-d -> t-a to verify cycle detection and reporting
                    {id: 'd-da', fromId: 't-d', toId: 't-a', type: 'FS', lag: 0, lagUnit: 'hour'}
                ]
            });

        gantt = Neo.create(GanttContainer, {
            appName,
            dependencyStore,
            store   : taskStore,
            timeAxis: {
                start      : '2026-11-09T00:00:00Z',
                end        : '2026-11-10T00:00:00Z',
                tickUnit   : 'hour',
                tickStep   : 1,
                pxPerMinute: 1,
                snapMinutes: 15
            }
        });


        const
            events      = [],
            cycleEvents = [];

        gantt.on('taskChange',      payload => events.push(payload));
        gantt.on('dependencyCycle', payload => cycleEvents.push(payload));

        expect(gantt.moveTask('t-a', {
            startDate: '2026-11-09T02:00:00Z',
            endDate  : '2026-11-09T04:00:00Z'
        })).toBeNull();
        expect(events.length).toBe(0);

        expect(gantt.moveTask({
            id       : 'plain-task',
            startDate: new Date('2026-11-09T02:00:00Z'),
            endDate  : new Date('2026-11-09T04:00:00Z')
        }, {
            startDate: '2026-11-09T03:00:00Z',
            endDate  : '2026-11-09T05:00:00Z'
        })).toBeNull();

        const result = gantt.moveTask('t-a', {
            startDate: '2026-11-09T04:00:00Z',
            endDate  : '2026-11-09T06:00:00Z'
        });

        expect(result).not.toBeNull();
        expect(result.cascaded.length).toBe(3);
        expect(result.cycles).toEqual(['d-da']);
        expect(events.length).toBe(1);
        expect(events[0]).toMatchObject({changeSource: 'api', source: gantt.id});
        expect(events[0].action).toBe('move');
        expect(events[0].record).toBe(taskStore.get('t-a'));
        expect(events[0].changes).toBe(result.updates);
        expect(events[0].previous).toEqual({
            endDate  : new Date('2026-11-09T04:00:00.000Z'),
            startDate: new Date('2026-11-09T02:00:00.000Z')
        });
        expect(Object.keys(events[0].previous)).toEqual(Object.keys(events[0].changes));
        expect(Object.keys(events[0].changesById).sort()).toEqual(['t-a', 't-b', 't-c', 't-d']);
        expect(Object.keys(events[0].previousById).sort()).toEqual(['t-a', 't-b', 't-c', 't-d']);
        expect(events[0].cycles).toEqual(['d-da']);
        expect(cycleEvents.length).toBe(1);
        expect(cycleEvents[0].cycles).toEqual(['d-da']);

        expect(taskStore.get('t-a').startDate.toISOString()).toBe('2026-11-09T04:00:00.000Z');
        expect(taskStore.get('t-a').endDate.toISOString()).toBe('2026-11-09T06:00:00.000Z');
        expect(taskStore.get('t-b').startDate.toISOString()).toBe('2026-11-09T07:00:00.000Z');
        expect(taskStore.get('t-b').endDate.toISOString()).toBe('2026-11-09T09:00:00.000Z');
        expect(taskStore.get('t-c').startDate.toISOString()).toBe('2026-11-09T07:00:00.000Z');
        expect(taskStore.get('t-c').endDate.toISOString()).toBe('2026-11-09T08:00:00.000Z');
        expect(taskStore.get('t-d').startDate.toISOString()).toBe('2026-11-09T08:00:00.000Z');
        expect(taskStore.get('t-d').endDate.toISOString()).toBe('2026-11-09T10:00:00.000Z');

        const resizeResult = gantt.moveTask('t-a', {
            endDate: '2026-11-09T07:00:00Z'
        }, {
            resizeEdge: 'end',
            source    : 'resize'
        });

        expect(resizeResult).not.toBeNull();
        expect(events.length).toBe(2);
        expect(events[1]).toMatchObject({changeSource: 'resize', source: gantt.id});
        expect(events[1].changes).toEqual({
            duration: 3,
            endDate : new Date('2026-11-09T07:00:00.000Z')
        });
        expect(events[1].previous).toEqual({
            duration: 2,
            endDate : new Date('2026-11-09T06:00:00.000Z')
        });
        expect(Object.keys(events[1].previous)).toEqual(Object.keys(events[1].changes));

        // Applying previousById across root and cascaded records restores all pre-resize values including duration
        for (const [id, prev] of Object.entries(events[1].previousById)) {
            expect(Object.keys(prev)).toEqual(Object.keys(events[1].changesById[id]));
            taskStore.get(id).set(prev)
        }
        expect(taskStore.get('t-a').endDate.toISOString()).toBe('2026-11-09T06:00:00.000Z');
        expect(taskStore.get('t-a').duration).toBe(2);
        expect(taskStore.get('t-b').startDate.toISOString()).toBe('2026-11-09T07:00:00.000Z');

        dependencyStore.destroy();
        taskStore.destroy()
    });

    test('converging dependencies update once and preserve buffered scroll and escaped SVG output', () => {
        const
            taskStore = Neo.create(TaskStore, {
                data: [
                    {id: 'A', parentId: null, isLeaf: true, title: 'Task A', startDate: '2026-11-09T00:00:00Z', endDate: '2026-11-09T10:00:00Z', duration: 10, durationUnit: 'hour'},
                    {id: 'B', parentId: null, isLeaf: true, title: 'Task B', startDate: '2026-11-09T10:00:00Z', endDate: '2026-11-09T20:00:00Z', duration: 10, durationUnit: 'hour'},
                    {id: 'C', parentId: null, isLeaf: true, title: 'Task C', startDate: '2026-11-09T20:00:00Z', endDate: '2026-11-10T06:00:00Z', duration: 10, durationUnit: 'hour'}
                ]
            }),
            dependencyStore = Neo.create(DependencyStore, {
                data: [
                    {id: 'x"><img src=x onerror=alert(1)>', fromId: 'A', toId: 'B', type: 'FS', lag: 0, lagUnit: 'hour'},
                    {id: 'dep-ac',                          fromId: 'A', toId: 'C', type: 'FS', lag: 0, lagUnit: 'hour'},
                    {id: 'dep-bc',                          fromId: 'B', toId: 'C', type: 'FS', lag: 0, lagUnit: 'hour'}
                ]
            });

        gantt = Neo.create(GanttContainer, {
            appName,
            bufferPx: 240,
            dependencyStore,
            store   : taskStore,
            timeAxis: {
                start      : '2026-11-09T00:00:00Z',
                end        : '2026-11-12T00:00:00Z',
                tickUnit   : 'hour',
                tickStep   : 1,
                pxPerMinute: 1,
                snapMinutes: 15
            },
            viewportWidth: 600
        });

        gantt.body.containerWidth  = 600;
        gantt.view.availableHeight = 400;
        gantt.timelineColumn.refreshMountedRows();
        gantt.syncDependencyLayer();

        // HTML injection characters in dependency id are escaped in vdom.html
        const html = gantt.dependencyLayer.vdom.html;
        expect(html).toContain('&quot;&gt;&lt;img src=x onerror=alert(1)&gt;');
        expect(html).not.toContain('<img');

        // 50 one-pixel scroll steps inside bufferPx (240px) trigger 0 body.update() and 0 layer.project() calls
        let bodyUpdates   = 0,
            layerProjects = 0,
            rowRefreshes  = 0;

        const
            origBodyUpdate   = gantt.body.update.bind(gantt.body),
            origLayerProject = gantt.dependencyLayer.project.bind(gantt.dependencyLayer),
            origRowRefresh   = gantt.timelineColumn.refreshMountedRows.bind(gantt.timelineColumn);

        gantt.body.update                          = (...args) => { bodyUpdates++;   return origBodyUpdate(...args) };
        gantt.dependencyLayer.project              = (...args) => { layerProjects++; return origLayerProject(...args) };
        gantt.timelineColumn.refreshMountedRows    = (...args) => { rowRefreshes++;  return origRowRefresh(...args) };

        for (let px = 1; px <= 50; px++) {
            gantt.headerToolbar.scrollLeft = px
        }

        expect(bodyUpdates).toBe(0);
        expect(layerProjects).toBe(0);

        // Scrolling past the 240px buffer window triggers 1 layer.project() (and 1 TimelineColumn row refresh)
        gantt.headerToolbar.scrollLeft = 300;
        expect(layerProjects).toBe(1);
        expect(rowRefreshes).toBe(1);

        // B and C each depend on A. C must see B’s final dates in the same pass.
        bodyUpdates   = 0;
        layerProjects = 0;
        rowRefreshes  = 0;

        const moveRes = gantt.moveTask('A', {
            startDate: '2026-11-09T05:00:00Z',
            endDate  : '2026-11-09T15:00:00Z'
        });

        expect(moveRes).not.toBeNull();
        expect(moveRes.cycles).toEqual([]);
        expect(taskStore.get('B').startDate.toISOString()).toBe('2026-11-09T15:00:00.000Z');
        expect(taskStore.get('B').endDate.toISOString()).toBe('2026-11-10T01:00:00.000Z');
        expect(taskStore.get('C').startDate.toISOString()).toBe('2026-11-10T01:00:00.000Z');
        expect(taskStore.get('C').endDate.toISOString()).toBe('2026-11-10T11:00:00.000Z');

        expect(bodyUpdates).toBe(0);
        expect(rowRefreshes).toBe(0);
        expect(layerProjects).toBe(1);

        dependencyStore.destroy();
        taskStore.destroy()
    });

    test('EventDragZone pointer drag-move, edge resize, Escape cancel, and keyboard ArrowLeft/Right route through moveTask()', async () => {
        const
            taskStore = Neo.create(TaskStore, {
                data: [
                    {id: 't-1', parentId: null, isLeaf: true, title: 'Task 1', startDate: '2026-11-09T01:00:00Z', endDate: '2026-11-09T02:00:00Z', duration: 1, durationUnit: 'hour'},
                    {id: 't-2', parentId: null, isLeaf: true, title: 'Task 2', startDate: '2026-11-09T02:00:00Z', endDate: '2026-11-09T03:00:00Z', duration: 1, durationUnit: 'hour'}
                ]
            }),
            dependencyStore = Neo.create(DependencyStore, {
                data: [
                    {id: 'd-12', fromId: 't-1', toId: 't-2', type: 'FS', lag: 0, lagUnit: 'minute'}
                ]
            });

        gantt = Neo.create(GanttContainer, {
            appName,
            dependencyStore,
            store   : taskStore,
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

        gantt.body.containerWidth  = 600;
        gantt.view.availableHeight = 200;
        gantt.timelineColumn.refreshMountedRows();
        gantt.syncDependencyLayer();

        const
            t1      = taskStore.get('t-1'),
            t2      = taskStore.get('t-2'),
            barNode = getRowTrackBars(gantt, 0)[0],
            zone    = gantt.eventDragZone;

        const changes = [];
        gantt.on('taskChange', payload => changes.push(payload));

        await gantt.onBarDragStart({
            axisOffset: 75,
            path      : [
                barNode,
                {id: `${gantt.body.items[0].id}__track`, cls: ['neo-timeline-track'], rect: {left: 260}}
            ]
        });

        zone.onDragMove({
            axisOffset: 135,
            path      : [barNode]
        });

        zone.onDragEnd({
            path: [barNode]
        });

        expect(t1.startDate.toISOString()).toBe('2026-11-09T02:00:00.000Z');
        expect(t1.endDate.toISOString()).toBe('2026-11-09T03:00:00.000Z');
        expect(t2.startDate.toISOString()).toBe('2026-11-09T03:00:00.000Z');
        expect(t2.endDate.toISOString()).toBe('2026-11-09T04:00:00.000Z');

        await gantt.onBarDragStart({
            axisOffset: 120,
            path      : [barNode]
        });
        zone.onDragMove({
            axisOffset: 300,
            path      : [barNode]
        });
        gantt.onSchedulerKeyDown({key: 'Escape'});
        zone.onDragEnd({path: [barNode]});

        expect(t1.startDate.toISOString()).toBe('2026-11-09T02:00:00.000Z');
        expect(t2.startDate.toISOString()).toBe('2026-11-09T03:00:00.000Z');

        gantt.onBarKeyDown({
            key     : 'ArrowRight',
            ctrlKey : true,
            path    : [barNode],
            shiftKey: false
        });
        expect(t1.startDate.toISOString()).toBe('2026-11-09T02:15:00.000Z');
        expect(t1.endDate.toISOString()).toBe('2026-11-09T03:15:00.000Z');
        expect(t2.startDate.toISOString()).toBe('2026-11-09T03:15:00.000Z');

        gantt.onBarKeyDown({
            key     : 'ArrowRight',
            ctrlKey : true,
            path    : [barNode],
            shiftKey: true
        });
        expect(t1.endDate.toISOString()).toBe('2026-11-09T03:30:00.000Z');
        expect(t1.duration).toBe(1.25);
        expect(t2.startDate.toISOString()).toBe('2026-11-09T03:30:00.000Z');

        expect(changes.map(({action, changeSource, source}) => ({action, changeSource, source}))).toEqual([
            {action: 'move',   changeSource: 'drag',     source: gantt.id},
            {action: 'move',   changeSource: 'keyboard', source: gantt.id},
            {action: 'resize', changeSource: 'keyboard', source: gantt.id}
        ]);

        dependencyStore.destroy();
        taskStore.destroy()
    });

    test('renders .neo-timeline-non-working shading bands and cascades FS/SS/FF/SF dependencies with positive/negative lag across non-working days when useWorkingTime is true', () => {
        const
            friStart  = TimeAxis.parseDayKey('2026-11-13', 0, 0),
            friNoon   = TimeAxis.parseDayKey('2026-11-13', 12, 0),
            satStart  = TimeAxis.parseDayKey('2026-11-14', 0, 0),
            monStart  = TimeAxis.parseDayKey('2026-11-16', 0, 0),
            tueStart  = TimeAxis.parseDayKey('2026-11-17', 0, 0),
            taskStore = Neo.create(TaskStore, {
                data: [
                    {id: 't-root', parentId: null, isLeaf: true, title: 'Root Task', startDate: friStart, endDate: satStart, duration: 24, durationUnit: 'hour'},
                    {id: 't-fs',   parentId: null, isLeaf: true, title: 'FS +6h',    startDate: monStart, endDate: tueStart, duration: 24, durationUnit: 'hour'},
                    {id: 't-ss',   parentId: null, isLeaf: true, title: 'SS +12h',   startDate: friStart, endDate: satStart, duration: 24, durationUnit: 'hour'},
                    {id: 't-ff',   parentId: null, isLeaf: true, title: 'FF -6h',    startDate: friNoon,  endDate: satStart, duration: 12, durationUnit: 'hour'},
                    {id: 't-sf',   parentId: null, isLeaf: true, title: 'SF +36h',   startDate: friNoon,  endDate: satStart, duration: 12, durationUnit: 'hour'}
                ]
            }),
            dependencyStore = Neo.create(DependencyStore, {
                data: [
                    {id: 'dep-fs', fromId: 't-root', toId: 't-fs', type: 'FS', lag: 360,  lagUnit: 'minute'}, // +6h working lag
                    {id: 'dep-ss', fromId: 't-root', toId: 't-ss', type: 'SS', lag: 720,  lagUnit: 'minute'}, // +12h working lag
                    {id: 'dep-ff', fromId: 't-root', toId: 't-ff', type: 'FF', lag: -360, lagUnit: 'minute'}, // -6h working lead
                    {id: 'dep-sf', fromId: 't-root', toId: 't-sf', type: 'SF', lag: 2160, lagUnit: 'minute'}  // +36h working lag
                ]
            });

        gantt = Neo.create(GanttContainer, {
            appName,
            bufferPx: 400,
            dependencyStore,
            store   : taskStore,
            timeAxis: {
                start          : TimeAxis.parseDayKey('2026-11-12', 0, 0),
                end            : TimeAxis.parseDayKey('2026-11-21', 0, 0),
                nonWorkingDates: ['2026-11-18'], // Wednesday holiday
                nonWorkingDays : [0, 6],         // Saturday & Sunday
                pxPerMinute    : 0.5,
                snapMinutes    : 30,
                tickStep       : 6,
                tickUnit       : 'hour'
            },
            useWorkingTime: true,
            viewportWidth : 5000
        });


        gantt.body.containerWidth  = 5000;
        gantt.view.availableHeight = 400;
        gantt.timelineColumn.refreshMountedRows();
        gantt.syncDependencyLayer();

        expect(gantt.showNonWorkingTime).toBe(true);
        expect(gantt.timelineColumn.showNonWorkingTime).toBe(true);
        expect(gantt.timelineColumn.headerComponent.showNonWorkingTime).toBe(true);

        const
            rowTrackChildren = getRowTrackBars(gantt, 0),
            rowBands         = rowTrackChildren.filter(node => node.cls?.includes('neo-timeline-non-working')),
            headerMinorCn    = gantt.timelineColumn.headerComponent.vdom.cn[1].cn,
            headerBands      = headerMinorCn.filter(node => node.cls?.includes('neo-timeline-non-working'));

        // Weekend (2026-11-14..2026-11-15 coalesced) + Wednesday holiday (2026-11-18) = 2 bands
        expect(rowBands.length).toBe(2);
        expect(headerBands.length).toBe(2);
        expect(rowBands[0].data.dayKey).toBe('2026-11-14');
        expect(rowBands[0].style).toMatchObject({insetInlineStart: '1440px', width: '1440px'});
        expect(rowBands[1].data.dayKey).toBe('2026-11-18');
        expect(rowBands[1].style).toMatchObject({insetInlineStart: '4320px', width: '720px'});

        const events = [];
        gantt.on('taskChange', payload => events.push(payload));

        const res = gantt.moveTask('t-root', {
            startDate: TimeAxis.parseDayKey('2026-11-14', 8, 0),
            endDate  : TimeAxis.parseDayKey('2026-11-15', 8, 0)
        });

        expect(res).not.toBeNull();
        expect(TimeAxis.dayKey(taskStore.get('t-root').startDate)).toBe('2026-11-16');
        expect(taskStore.get('t-root').startDate.getHours()).toBe(0);
        expect(TimeAxis.dayKey(taskStore.get('t-root').endDate)).toBe('2026-11-17');
        expect(taskStore.get('t-root').endDate.getHours()).toBe(0);
        expect(taskStore.get('t-root').duration).toBe(24);

        expect(TimeAxis.dayKey(taskStore.get('t-fs').startDate)).toBe('2026-11-17');
        expect(taskStore.get('t-fs').startDate.getHours()).toBe(6);
        expect(TimeAxis.dayKey(taskStore.get('t-fs').endDate)).toBe('2026-11-19');
        expect(taskStore.get('t-fs').endDate.getHours()).toBe(6);

        expect(TimeAxis.dayKey(taskStore.get('t-ss').startDate)).toBe('2026-11-16');
        expect(taskStore.get('t-ss').startDate.getHours()).toBe(12);
        expect(TimeAxis.dayKey(taskStore.get('t-ss').endDate)).toBe('2026-11-17');
        expect(taskStore.get('t-ss').endDate.getHours()).toBe(12);

        expect(TimeAxis.dayKey(taskStore.get('t-ff').startDate)).toBe('2026-11-16');
        expect(taskStore.get('t-ff').startDate.getHours()).toBe(6);
        expect(TimeAxis.dayKey(taskStore.get('t-ff').endDate)).toBe('2026-11-16');
        expect(taskStore.get('t-ff').endDate.getHours()).toBe(18);

        expect(TimeAxis.dayKey(taskStore.get('t-sf').startDate)).toBe('2026-11-17');
        expect(taskStore.get('t-sf').startDate.getHours()).toBe(0);
        expect(TimeAxis.dayKey(taskStore.get('t-sf').endDate)).toBe('2026-11-17');
        expect(taskStore.get('t-sf').endDate.getHours()).toBe(12);

        for (const [id, prev] of Object.entries(events[0].previousById)) {
            expect(Object.keys(prev)).toEqual(Object.keys(events[0].changesById[id]));
            taskStore.get(id).set(prev)
        }
        expect(taskStore.get('t-root').startDate.getTime()).toBe(friStart.getTime());
        expect(taskStore.get('t-root').endDate.getTime()).toBe(satStart.getTime());
        expect(taskStore.get('t-fs').startDate.getTime()).toBe(monStart.getTime());

        // Dragging across the weekend preserves the 12 working hours.
        const
            thuStart = TimeAxis.parseDayKey('2026-11-12', 0, 0),
            p3Task   = taskStore.add({
                id          : 't1',
                parentId    : null,
                isLeaf      : true,
                title       : '48h Task',
                startDate   : thuStart,
                endDate     : satStart,
                duration    : 48,
                durationUnit: 'hour'
            })[0];

        gantt.moveTask('t1', {
            startDate: '2026-11-14T10:00:00',
            endDate  : '2026-11-16T12:00:00'
        });

        expect(TimeAxis.dayKey(p3Task.startDate)).toBe('2026-11-16');
        expect(p3Task.startDate.getHours()).toBe(0);
        expect(TimeAxis.dayKey(p3Task.endDate)).toBe('2026-11-16');
        expect(p3Task.endDate.getHours()).toBe(12);
        expect(p3Task.duration).toBe(12);

        dependencyStore.destroy();
        taskStore.destroy()
    });

    test('working-calendar flip rolls structural children before the parent successor in one batch', () => {
        const at        = (day, hour) => TimeAxis.parseDayKey(`2026-11-${day}`, hour, 0),
              taskStore = Neo.create(TaskStore, {rollupParents:true, data:[
                  {id:'P', isLeaf:false, startDate:at('13', 0), endDate:at('14', 12)},
                  {id:'A', parentId:'P', isLeaf:true, startDate:at('13', 0), endDate:at('14', 0)},
                  {id:'C', parentId:'P', isLeaf:true, startDate:at('13', 12), endDate:at('14', 12)},
                  {id:'B', isLeaf:true, startDate:at('14', 12), endDate:at('15', 12)}
              ]}),
              dependencyStore = Neo.create(DependencyStore, {data:[{id:'PB', fromId:'P', toId:'B', type:'FS', lag:0}]});
        gantt = Neo.create(GanttContainer, {appName, store:taskStore, dependencyStore, timeAxis:{
            start:at('12', 0), end:at('21', 0), nonWorkingDays:[0,6], tickUnit:'hour', tickStep:6, pxPerMinute:0.5
        }});
        expect(gantt.canKeyboardStep(taskStore.get('P'))).toBe(false);
        expect(gantt.canKeyboardStep(taskStore.get('A'))).toBe(true);
        expect(gantt.applyBarKeyStep({eventId: 'P', isRtl: false, key: 'ArrowRight', shiftKey: false})).toBeNull();
        const observations = [], batches = [];
        taskStore.on('recordChange', () => observations.push([
            taskStore.get('P').endDate.getTime(), taskStore.get('B').startDate.getTime()
        ]));
        taskStore.on('rowsChange', event => batches.push(event.keys));
        gantt.useWorkingTime = true;
        expect(taskStore.get('P').endDate.getTime()).toBe(at('16', 12).getTime());
        expect(taskStore.get('B').startDate.getTime()).toBe(at('16', 12).getTime());
        expect(taskStore.get('B').endDate.getTime()).toBe(at('17', 12).getTime());
        expect(observations.length).toBeGreaterThan(0);
        expect(observations.every(([parent, successor]) => parent === at('16', 12).getTime() && successor === parent)).toBe(true);
        expect(batches).toHaveLength(1);
        expect(batches[0]).toEqual(expect.arrayContaining(['P','C','B']));
        dependencyStore.destroy();
        taskStore.destroy()
    });

    test('a store batch re-projects the links once', () => {
        const
            taskStore = Neo.create(TaskStore, {
                data: [
                    {id: 'A', parentId: null, isLeaf: true, title: 'A', startDate: '2026-11-09T00:00:00Z', endDate: '2026-11-09T02:00:00Z'},
                    {id: 'B', parentId: null, isLeaf: true, title: 'B', startDate: '2026-11-09T02:00:00Z', endDate: '2026-11-09T04:00:00Z'},
                    {id: 'C', parentId: null, isLeaf: true, title: 'C', startDate: '2026-11-09T04:00:00Z', endDate: '2026-11-09T06:00:00Z'}
                ]
            }),
            dependencyStore = Neo.create(DependencyStore, {
                data: [
                    {id: 'ab', fromId: 'A', toId: 'B', type: 'FS', lag: 0, lagUnit: 'hour'},
                    {id: 'bc', fromId: 'B', toId: 'C', type: 'FS', lag: 0, lagUnit: 'hour'}
                ]
            });

        gantt = Neo.create(GanttContainer, {
            appName,
            dependencyStore,
            store        : taskStore,
            timeAxis     : {start: '2026-11-09T00:00:00Z', end: '2026-11-10T00:00:00Z', tickUnit: 'hour', tickStep: 1, pxPerMinute: 1, snapMinutes: 15},
            viewportWidth: 2000
        });
        gantt.syncDependencyLayer();

        const
            layer   = gantt.dependencyLayer,
            project = layer.project.bind(layer),
            // The last x of a route is where its arrow ends, in px at 1 px per minute.
            end     = id => Number(layer.arrows.find(arrow => arrow.data.dependencyId === id)?.d.split(' ').at(-2));
        let projects = 0;

        layer.project = (...args) => { projects++; return project(...args) };

        expect(end('ab')).toBe(132);
        expect(end('bc')).toBe(252);

        taskStore.updateRows([
            {key: 'B', values: {startDate: new Date('2026-11-09T03:00:00Z'), endDate: new Date('2026-11-09T05:00:00Z')}},
            {key: 'C', values: {startDate: new Date('2026-11-09T05:00:00Z'), endDate: new Date('2026-11-09T07:00:00Z')}}
        ]);

        expect(projects).toBe(1);
        expect(end('ab')).toBe(180);
        expect(end('bc')).toBe(312);

        projects = 0;
        dependencyStore.updateRows([{key: 'ab', values: {type: 'SS'}}, {key: 'bc', values: {type: 'SS'}}]);

        expect(projects).toBe(1);
        expect(layer.arrows.map(arrow => arrow.data.type)).toEqual(['SS', 'SS']);

        dependencyStore.destroy();
        taskStore.destroy()
    });

    test('an edit reaches the links it changes, also when it touches no date: their start, their clickable path and their name', () => {
        // One pixel per minute, and B stands in the row between the two ends of the link
        const
            at    = minute => new Date(Date.UTC(2026, 10, 9, 0, minute)),
            task  = (id, start, end) => ({id, parentId: null, isLeaf: true, title: id, percentDone: 0, startDate: at(start), endDate: at(end)}),
            tasks = Neo.create(TaskStore, {data: [task('A', 10, 20), task('B', 26, 36), task('C', 60, 80)], model: DelayedTaskModel}),
            links = Neo.create(DependencyStore, {data: [{id: 'ac', fromId: 'A', toId: 'C', type: 'FS'}]}),
            link  = () => gantt.dependencyLayer.arrows[0],
            draw  = config => {
                gantt?.destroy();
                gantt = Neo.create(GanttContainer, {
                    appName,
                    dependencyStore: links,
                    store          : tasks,
                    timeAxis       : {start: at(0), end: at(600), tickUnit: 'hour', tickStep: 1, pxPerMinute: 1, snapMinutes: 1},
                    viewportWidth  : 2000,
                    ...config
                });
                gantt.syncDependencyLayer()
            };

        // The calculated end date reads the edited field
        draw({endDateField: 'plannedEnd'});
        expect(link().d).toMatch(/^M 20 /);
        tasks.get('A').delayMinutes = 15;
        expect(link().d).toMatch(/^M 35 /);
        tasks.get('A').delayMinutes = 0;

        // While B may start a link of its own, the passing link leaves that spot to it
        draw({dependencyCreation: from => from.percentDone < 100});
        expect(link().hit.d.match(/M/g)).toHaveLength(2);
        tasks.get('B').percentDone = 100;
        expect(link().hit.d.match(/M/g)).toHaveLength(1);
        tasks.get('B').percentDone = 0;
        expect(link().hit.d.match(/M/g)).toHaveLength(2);

        // What a screen reader says
        draw();
        tasks.get('A').title = 'Dig & drain';
        expect(gantt.dependencyLayer.vdom.html).toContain('aria-label="Link from Dig &amp; drain to C"');

        // An ordinary date, and the point of a milestone's diamond
        tasks.get('A').endDate = at(30);
        expect(link().d).toMatch(/^M 30 /);
        tasks.get('A').milestone = true;
        expect(Number(link().d.split(' ')[1])).toBeGreaterThan(30);

        links.destroy();
        tasks.destroy()
    });

    test('a sort, a filter that opens phases, its removal and a fold re-project the links once each', async () => {
        const
            task      = (id, hour, parentId=null, isLeaf=true) => ({
                id, parentId, isLeaf, collapsed: true, title: id, resourceId: `crew-${hour % 2}`,
                startDate: `2026-11-09T0${hour}:00:00Z`, endDate: `2026-11-09T0${hour + 1}:00:00Z`
            }),
            taskStore = Neo.create(TaskStore, {data: [
                task('Dig', 1, null, false),   task('A', 0, 'Dig'),   task('B', 1, 'Dig'),
                task('Build', 3, null, false), task('C', 2, 'Build'), task('D', 3, 'Build'),
                task('E', 4)
            ]}),
            links     = Neo.create(DependencyStore, {data: [
                {id: 'ac', fromId: 'A', toId: 'C', type: 'FS'},
                {id: 'bd', fromId: 'B', toId: 'D', type: 'FS'},
                {id: 'ce', fromId: 'C', toId: 'E', type: 'FS'}
            ]});

        gantt = Neo.create(GanttContainer, {
            appName,
            dependencyStore: links,
            store          : taskStore,
            timeAxis       : {start: '2026-11-09T00:00:00Z', end: '2026-11-10T00:00:00Z', tickUnit: 'hour', tickStep: 1, pxPerMinute: 1, snapMinutes: 15},
            viewportWidth  : 2000
        });
        gantt.syncDependencyLayer();

        const
            layer   = gantt.dependencyLayer,
            project = layer.project.bind(layer),
            // Each link with the rows it starts and ends in
            rows    = () => layer.arrows.map(({d, data}) => {
                const y = d.match(/-?[\d.]+/g).map(Number);
                return `${data.dependencyId} ${Math.floor(y[1] / layer.rowHeight)}-${Math.floor(y.at(-1) / layer.rowHeight)}`
            }),
            // How often an action draws the links, and where they stand then
            after   = async act => { projects = 0; await act(); return [projects, ...rows()] };
        let projects = 0;

        layer.project = (...args) => { projects++; return project(...args) };

        expect(rows()).toEqual([]);
        // Dig, A, Build, C, E
        expect(await after(() => { taskStore.filters = [{property: 'resourceId', value: 'crew-0'}] })).toEqual([1, 'ac 1-3', 'ce 3-4']);
        // Dig, A, B, Build, C, D, E
        expect(await after(() => { taskStore.filters = [] })).toEqual([1, 'ac 1-4', 'bd 2-5', 'ce 4-6']);
        // E, Dig, B, A, Build, D, C
        expect(await after(() => taskStore.sort({property: 'title', direction: 'DESC'}))).toEqual([1, 'ac 3-6', 'bd 2-5', 'ce 6-0']);
        // E, Dig, Build, D, C
        expect(await after(() => taskStore.collapse('Dig'))).toEqual([1, 'ce 4-0']);
        expect(await after(() => taskStore.expand('Dig'))).toEqual([1, 'ac 3-6', 'bd 2-5', 'ce 6-0']);

        links.destroy();
        taskStore.destroy()
    });

    test('a batch that reapplies an opted-in filter re-projects once; an explicit filter and a single edit still project', () => {
        const
            taskStore = Neo.create(TaskStore, {
                data: [
                    {id: 'A', parentId: null, isLeaf: true, title: 'A', startDate: '2026-11-09T00:00:00Z', endDate: '2026-11-09T02:00:00Z', percentDone: 0},
                    {id: 'B', parentId: null, isLeaf: true, title: 'B', startDate: '2026-11-09T02:00:00Z', endDate: '2026-11-09T04:00:00Z', percentDone: 0},
                    {id: 'C', parentId: null, isLeaf: true, title: 'C', startDate: '2026-11-09T04:00:00Z', endDate: '2026-11-09T06:00:00Z', percentDone: 0}
                ],
                filters: [{property: 'percentDone', operator: '<', value: 100, reapplyOnRecordChange: true}]
            }),
            dependencyStore = Neo.create(DependencyStore, {
                data: [
                    {id: 'ab', fromId: 'A', toId: 'B', type: 'FS', lag: 0, lagUnit: 'hour'},
                    {id: 'bc', fromId: 'B', toId: 'C', type: 'FS', lag: 0, lagUnit: 'hour'}
                ]
            });

        gantt = Neo.create(GanttContainer, {
            appName,
            dependencyStore,
            store        : taskStore,
            timeAxis     : {start: '2026-11-09T00:00:00Z', end: '2026-11-10T00:00:00Z', tickUnit: 'hour', tickStep: 1, pxPerMinute: 1, snapMinutes: 15},
            viewportWidth: 2000
        });
        gantt.syncDependencyLayer();

        const
            layer   = gantt.dependencyLayer,
            project = layer.project.bind(layer),
            routes  = () => layer.arrows.map(arrow => arrow.data.dependencyId);
        let projects = 0;

        layer.project = (...args) => { projects++; return project(...args) };

        // The batch finishes B, so the refilter hides it with both of its links, and moves C: one projection, after the filter
        taskStore.updateRows([
            {key: 'B', values: {percentDone: 100}},
            {key: 'C', values: {startDate: new Date('2026-11-09T05:00:00Z'), endDate: new Date('2026-11-09T07:00:00Z')}}
        ]);
        expect(projects).toBe(1);
        expect(taskStore.items.map(task => task.id)).toEqual(['A', 'C']);
        expect(routes()).toEqual([]);

        // A link batch under an active FS filter hides both links: one projection
        taskStore.filters = [];
        dependencyStore.filters = [{property: 'type', value: 'FS', reapplyOnRecordChange: true}];
        expect(routes()).toEqual(['ab', 'bc']);
        projects = 0;
        dependencyStore.updateRows([{key: 'ab', values: {type: 'SS'}}, {key: 'bc', values: {type: 'SS'}}]);
        expect(projects).toBe(1);
        expect(routes()).toEqual([]);

        // An explicit filter and a single edit are not batches: each still projects
        projects = 0;
        dependencyStore.filters = [];
        expect(projects).toBe(1);
        expect(routes()).toEqual(['ab', 'bc']);
        projects = 0;
        taskStore.get('C').set({startDate: new Date('2026-11-09T06:00:00Z'), endDate: new Date('2026-11-09T08:00:00Z')});
        expect(projects).toBe(1);

        // A listener that starts a second batch inside a filtered one: the outer batch's rowsChange projects once for both
        taskStore.filters = [{property: 'percentDone', operator: '<', value: 100, reapplyOnRecordChange: true}];
        let   nested  = 0;
        const reenter = ({record}) => {
            if (record.id === 'A' && nested++ === 0) {
                taskStore.updateRows([{key: 'C', values: {startDate: new Date('2026-11-09T07:00:00Z'), endDate: new Date('2026-11-09T09:00:00Z')}}])
            }
        };
        // A registered schedule analysis hears of the nested date edit once, before the single projection
        const order = [];
        gantt.registerScheduleAnalysis({invalidateSchedule: () => order.push('invalidate'), getHighlights: () => ({})});
        layer.project = (...args) => { projects++; order.push('project'); return project(...args) };
        taskStore.on('recordChange', reenter);
        projects = 0;
        taskStore.updateRows([{key: 'A', values: {percentDone: 50}}]);
        taskStore.un('recordChange', reenter);
        expect(nested).toBe(1);
        expect(projects).toBe(1);
        expect(order).toEqual(['invalidate', 'project']);
        expect(taskStore.isUpdatingRows).toBe(false);

        dependencyStore.destroy();
        taskStore.destroy()
    });

    test('toggling useWorkingTime reschedules durations and tight successors through the writer, preserves hand-placed float, and honors schedule services', () => {
        const
            taskStore = Neo.create(TaskStore, {
                data: [
                    {id: 'prep',    parentId: null, isLeaf: true, title: 'Prep',     startDate: '2026-11-04T00:00:00Z', endDate: '2026-11-05T00:00:00Z', duration: 1, durationUnit: 'day'},
                    {id: 'plumb',   parentId: null, isLeaf: true, title: 'Plumbing', startDate: '2026-11-05T00:00:00Z', endDate: '2026-11-12T00:00:00Z', duration: 5, durationUnit: 'day'},
                    {id: 'drywall', parentId: null, isLeaf: true, title: 'Drywall',  startDate: '2026-11-13T00:00:00Z', endDate: '2026-11-17T00:00:00Z', duration: 2, durationUnit: 'day'}
                ]
            }),
            dependencyStore = Neo.create(DependencyStore, {
                data: [
                    {id: 'd1', fromId: 'prep',  toId: 'plumb',   type: 'FS', lag: 0, lagUnit: 'day'},
                    {id: 'd2', fromId: 'plumb', toId: 'drywall', type: 'FS', lag: 0, lagUnit: 'day'}
                ]
            });

        gantt = Neo.create(GanttContainer, {
            appName,
            dependencyStore,
            store         : taskStore,
            useWorkingTime: true,
            timeAxis      : {
                end            : '2026-11-25',
                nonWorkingDates: ['2026-11-12'],
                nonWorkingDays : [0, 6],
                start          : '2026-11-02',
                tickStep       : 1,
                tickUnit       : 'day',
                timeZone       : 'UTC'
            }
        });

        const events = [];
        gantt.on('taskChange', payload => events.push(payload));

        // 1. Switch working time OFF: weekend-crossing `plumb` ends earlier and tight successor `drywall` moves up
        gantt.useWorkingTime = false;

        expect(events).toHaveLength(1);
        expect(events[0].action).toBe('workingTime');
        expect(Object.keys(events[0].changesById).sort()).toEqual(['drywall', 'plumb']);
        expect(taskStore.get('plumb').startDate.toISOString()).toBe('2026-11-05T00:00:00.000Z');
        expect(taskStore.get('plumb').endDate.toISOString()).toBe('2026-11-10T00:00:00.000Z');
        expect(taskStore.get('plumb').duration).toBe(5);
        expect(taskStore.get('drywall').startDate.toISOString()).toBe('2026-11-10T00:00:00.000Z');
        expect(taskStore.get('drywall').endDate.toISOString()).toBe('2026-11-12T00:00:00.000Z');

        // Symmetrical undo check via `previousById`
        for (const [id, prev] of Object.entries(events[0].previousById)) {
            expect(Object.keys(prev)).toEqual(Object.keys(events[0].changesById[id]))
        }

        // 2. Hand-place `plumb` onto Saturday 2026-11-07 while `useWorkingTime` is false (`prevStart > prevReqStart`)
        gantt.moveTask('plumb', {
            startDate: '2026-11-07T00:00:00Z',
            endDate  : '2026-11-12T00:00:00Z'
        });
        expect(taskStore.get('plumb').startDate.toISOString()).toBe('2026-11-07T00:00:00.000Z');
        expect(taskStore.get('drywall').startDate.toISOString()).toBe('2026-11-12T00:00:00.000Z');

        // 3. Switch working time ON: hand-placed `plumb` keeps its manual offset (snapped forward off Saturday to Monday 2026-11-09)
        // rather than snapping back to `prep.endDate` (`2026-11-05`), while tight `drywall` cascades to `2026-11-17..2026-11-19`
        events.length = 0;
        gantt.useWorkingTime = true;

        expect(events).toHaveLength(1);
        expect(taskStore.get('plumb').startDate.toISOString()).toBe('2026-11-09T00:00:00.000Z');
        expect(taskStore.get('plumb').endDate.toISOString()).toBe('2026-11-17T00:00:00.000Z');
        expect(taskStore.get('drywall').startDate.toISOString()).toBe('2026-11-17T00:00:00.000Z');
        expect(taskStore.get('drywall').endDate.toISOString()).toBe('2026-11-19T00:00:00.000Z');

        // 4. Switch working time OFF again: hand-placed `2026-11-09` start is preserved; `drywall` moves up to `2026-11-14`
        gantt.useWorkingTime = false;
        expect(taskStore.get('plumb').startDate.toISOString()).toBe('2026-11-09T00:00:00.000Z');
        expect(taskStore.get('plumb').endDate.toISOString()).toBe('2026-11-14T00:00:00.000Z');
        expect(taskStore.get('drywall').startDate.toISOString()).toBe('2026-11-14T00:00:00.000Z');
        expect(taskStore.get('drywall').endDate.toISOString()).toBe('2026-11-16T00:00:00.000Z');

        // 5. External schedule service intercepts calendar-switch proposals
        const refusedResults = [], serviceCalls = [];
        gantt.on('scheduleResult', payload => refusedResults.push(payload));
        gantt.schedule = {
            store          : taskStore,
            dependencyStore,
            moveTask(key, proposal) {
                serviceCalls.push(key);
                return {status: 'refused', message: 'Frozen schedule', proposal}
            }
        };

        events.length = 0;
        gantt.useWorkingTime = true;
        expect(serviceCalls).toEqual(['plumb', 'drywall']);
        expect(refusedResults).toHaveLength(2);
        expect(events).toHaveLength(0);
        expect(taskStore.get('plumb').endDate.toISOString()).toBe('2026-11-14T00:00:00.000Z');

        dependencyStore.destroy();
        taskStore.destroy()
    });

    test('the service that admits an edit decides it, even when its admission replaces the schedule', () => {
        const taskStore       = Neo.create(TaskStore, {data: [{id: 'a', parentId: null, isLeaf: true, startDate: '2026-11-09T02:00:00Z', endDate: '2026-11-09T04:00:00Z'}]}),
              dependencyStore = Neo.create(DependencyStore, {data: []}),
              otherStore      = Neo.create(TaskStore, {data: []}),
              calls           = [],
              service         = (name, store, replace) => ({
                  dependencyStore,
                  store,
                  handlesTask() { gantt.schedule = replace(); return true },
                  moveTask()    { calls.push(name); return {status: 'refused', message: name} }
              });

        gantt = Neo.create(GanttContainer, {appName, store: taskStore, dependencyStore,
            timeAxis: {start: '2026-11-09', end: '2026-11-10', timeZone: 'UTC'}});

        try {
            // Admission clears the schedule, then installs a service bound to other stores
            for (const replace of [() => null, () => service('B', otherStore, () => null)]) {
                calls.length   = 0;
                gantt.schedule = service('A', taskStore, replace);
                expect(gantt.moveTask('a', {startDate: '2026-11-09T05:00:00Z', endDate: '2026-11-09T07:00:00Z'}))
                    .toEqual({status: 'refused', message: 'A'});
                expect(calls).toEqual(['A']);
                expect(taskStore.get('a').startDate.toISOString()).toBe('2026-11-09T02:00:00.000Z')
            }
        } finally {
            gantt.schedule = null;
            gantt.destroy();
            gantt = null;
            dependencyStore.destroy();
            otherStore.destroy();
            taskStore.destroy()
        }
    });

    test('Escape cancels and leaves the task unscheduled', async () => {
        const
            taskStore = Neo.create(TaskStore, {
                data: [
                    {id: 'unsched', parentId: null, isLeaf: true, title: 'Unscheduled', startDate: null, endDate: null}
                ]
            }),
            dependencyStore = Neo.create(DependencyStore, {data: []});

        gantt = Neo.create(GanttContainer, {
            appName,
            dependencyStore,
            store   : taskStore,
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

        try {
            gantt.body.containerWidth  = 600;
            gantt.view.availableHeight = 200;
            gantt.timelineColumn.refreshMountedRows();

            const
                record    = taskStore.get('unsched'),
                trackNode = {
                    id  : `${gantt.body.items[0].id}__track`,
                    cls : ['neo-timeline-track', 'neo-draggable'],
                    rect: {left: 0, width: 600}
                };

            await gantt.onBarDragStart({
                axisOffset: 60,
                clientX   : 60,
                path      : [trackNode]
            });

            expect(record.startDate).toBeNull();
            expect(record.endDate).toBeNull();
            expect(Number.isFinite(new Date(gantt.eventDragZone.initialSnapshot.startDate).getTime())).toBe(true);
            expect(Number.isFinite(new Date(gantt.eventDragZone.initialSnapshot.endDate).getTime())).toBe(true);

            gantt.onSchedulerKeyDown({key: 'Escape'});
            gantt.eventDragZone.onDragEnd({path: [trackNode]});

            expect(record.startDate).toBeNull();
            expect(record.endDate).toBeNull()
        } finally {
            dependencyStore.destroy();
            taskStore.destroy()
        }
    });

    test('unscheduled drag-create mirrors dates in RTL', async () => {
        const
            taskStore = Neo.create(TaskStore, {
                data: [
                    {id: 'unsched', parentId: null, isLeaf: true, title: 'Unscheduled', startDate: null, endDate: null}
                ]
            }),
            dependencyStore = Neo.create(DependencyStore, {data: []});

        gantt = Neo.create(GanttContainer, {
            appName,
            dependencyStore,
            isRtlDirection: true,
            store         : taskStore,
            timeAxis      : {
                start      : '2026-11-09T00:00:00Z',
                end        : '2026-11-09T12:00:00Z',
                tickUnit   : 'hour',
                tickStep   : 1,
                pxPerMinute: 1,
                snapMinutes: 15
            },
            viewportWidth: 400
        });

        try {
            gantt.body.containerWidth  = 600;
            gantt.view.availableHeight = 200;
            gantt.timelineColumn.refreshMountedRows();

            const
                record    = taskStore.get('unsched'),
                trackNode = {
                    id  : `${gantt.body.items[0].id}__track`,
                    cls : ['neo-timeline-track', 'neo-draggable'],
                    rect: {left: 0, width: 600}
                };

            // RTL origin is the track right (600). clientX 540 is 60px from the right,
            // the same axis offset as LTR clientX 60 (01:00 snap).
            await gantt.onBarDragStart({
                axisOffset: 60,
                clientX   : 540,
                path      : [trackNode]
            });

            expect(record.startDate).toBeNull();
            expect(record.endDate).toBeNull();
            expect(new Date(gantt.eventDragZone.initialSnapshot.startDate).toISOString()).toBe('2026-11-09T01:00:00.000Z');
            expect(new Date(gantt.eventDragZone.initialSnapshot.endDate).toISOString()).toBe('2026-11-09T01:15:00.000Z')
        } finally {
            dependencyStore.destroy();
            taskStore.destroy()
        }
    });

    test('a refused empty-track drop leaves the task unscheduled', async () => {
        const
            taskStore = Neo.create(TaskStore, {
                data: [
                    {id: 'unsched', parentId: null, isLeaf: true, title: 'Unscheduled', startDate: null, endDate: null}
                ]
            }),
            dependencyStore = Neo.create(DependencyStore, {data: []});

        gantt = Neo.create(GanttContainer, {
            appName,
            dependencyStore,
            store   : taskStore,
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

        try {
            gantt.body.containerWidth  = 600;
            gantt.view.availableHeight = 200;
            gantt.timelineColumn.refreshMountedRows();
            gantt.schedule = {
                store: taskStore,
                dependencyStore,
                handlesTask() { return true },
                moveTask() { return {status: 'refused', message: 'blocked'} }
            };

            const
                record    = taskStore.get('unsched'),
                trackNode = {
                    id  : `${gantt.body.items[0].id}__track`,
                    cls : ['neo-timeline-track', 'neo-draggable'],
                    rect: {left: 0, width: 600}
                };

            await gantt.onBarDragStart({
                axisOffset: 60,
                clientX   : 60,
                path      : [trackNode]
            });

            expect(record.startDate).toBeNull();
            expect(record.endDate).toBeNull();

            const snap = gantt.eventDragZone.initialSnapshot;
            gantt.eventDragZone.pendingDrop = {startDate: snap.startDate, endDate: snap.endDate};
            gantt.eventDragZone.dragEnd({});

            expect(record.startDate).toBeNull();
            expect(record.endDate).toBeNull()
        } finally {
            gantt.schedule = null;
            dependencyStore.destroy();
            taskStore.destroy()
        }
    });

    test('a Gantt container subclass with its own ntype drag-creates dates on an empty track', async () => {
        const
            taskStore = Neo.create(TaskStore, {
                data: [
                    {id: 'unsched', parentId: null, isLeaf: true, title: 'Unscheduled', startDate: null, endDate: null}
                ]
            }),
            dependencyStore = Neo.create(DependencyStore, {data: []});

        gantt = Neo.create(CustomNtypeGanttContainer, {
            appName,
            dependencyStore,
            store   : taskStore,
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

        try {
            gantt.body.containerWidth  = 600;
            gantt.view.availableHeight = 200;
            gantt.timelineColumn.refreshMountedRows();

            const
                record    = taskStore.get('unsched'),
                row       = gantt.body.items[0],
                trackNode = {
                    id  : `${row.id}__track`,
                    cls : gantt.timelineColumn.cellRenderer({record, row}).cn[0].cls,
                    rect: {left: 0, width: 600}
                };

            expect(trackNode.cls).toContain('neo-draggable');

            await gantt.onBarDragStart({
                axisOffset: 60,
                clientX   : 60,
                path      : [trackNode]
            });

            gantt.eventDragZone.onDragMove({
                axisOffset: 120,
                clientX   : 120,
                path      : [trackNode]
            });
            gantt.eventDragZone.onDragEnd({
                axisOffset: 120,
                clientX   : 120,
                path      : [trackNode]
            });

            expect(record.startDate.toISOString()).toBe('2026-11-09T01:00:00.000Z');
            expect(record.endDate.toISOString()).toBe('2026-11-09T02:00:00.000Z')
        } finally {
            dependencyStore.destroy();
            taskStore.destroy()
        }
    });

    test('a derived parent phase does not start an empty-track drag-create', async () => {
        const
            taskStore = Neo.create(TaskStore, {
                rollupParents: true,
                data         : [
                    {id: 'phase', parentId: null, isLeaf: false, title: 'Phase'},
                    {
                        id       : 'child',
                        parentId : 'phase',
                        isLeaf   : true,
                        title    : 'Child',
                        startDate: '2026-11-09T01:00:00Z',
                        endDate  : '2026-11-09T03:00:00Z'
                    }
                ]
            }),
            dependencyStore = Neo.create(DependencyStore, {data: []});

        gantt = Neo.create(CustomNtypeGanttContainer, {
            appName,
            dependencyStore,
            store   : taskStore,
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

        try {
            gantt.body.containerWidth  = 600;
            gantt.view.availableHeight = 200;
            gantt.timelineColumn.refreshMountedRows();

            const
                record    = taskStore.get('phase'),
                row       = gantt.body.items[0],
                trackNode = {
                    id  : `${row.id}__track`,
                    cls : ['neo-timeline-track', 'neo-draggable'],
                    rect: {left: 0, width: 600}
                };

            await gantt.onBarDragStart({
                axisOffset: 60,
                clientX   : 60,
                path      : [trackNode]
            });

            expect(gantt.eventDragZone?.initialSnapshot ?? null).toBeNull()
        } finally {
            dependencyStore.destroy();
            taskStore.destroy()
        }
    });

    test('ending empty-track drag without a valid drop leaves the task unscheduled', async () => {
        const
            taskStore = Neo.create(TaskStore, {
                data: [
                    {id: 'unsched', parentId: null, isLeaf: true, title: 'Unscheduled', startDate: null, endDate: null}
                ]
            }),
            dependencyStore = Neo.create(DependencyStore, {data: []});

        gantt = Neo.create(GanttContainer, {
            appName,
            dependencyStore,
            store   : taskStore,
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

        try {
            gantt.body.containerWidth  = 600;
            gantt.view.availableHeight = 200;
            gantt.timelineColumn.refreshMountedRows();

            const
                record    = taskStore.get('unsched'),
                trackNode = {
                    id  : `${gantt.body.items[0].id}__track`,
                    cls : ['neo-timeline-track', 'neo-draggable'],
                    rect: {left: 0, width: 600}
                };

            await gantt.onBarDragStart({
                axisOffset: 60,
                clientX   : 60,
                path      : [trackNode]
            });

            gantt.eventDragZone.pendingDrop = null;
            gantt.eventDragZone.dragEnd({});

            expect(record.startDate).toBeNull();
            expect(record.endDate).toBeNull()
        } finally {
            dependencyStore.destroy();
            taskStore.destroy()
        }
    });
});

test.describe('Neo.gantt.Container schedule onCommit route reuse', () => {
    const stamp = min => new Date(Date.UTC(2026, 10, 9, 0, min));

    const createScheduleService = ({dependencyStore, moveTask, store}) => {
        const listeners = new Set();

        class TestScheduleService {
            dependencyStore = dependencyStore
            isPublishing    = false
            store           = store

            onCommit(listener) {
                listeners.add(listener);
                return () => listeners.delete(listener)
            }

            publish(fn, commit) {
                this.isPublishing = true;
                try {
                    fn?.();
                    for (const listener of [...listeners]) {
                        listener(commit)
                    }
                } finally {
                    this.isPublishing = false
                }
            }
        }

        const service = new TestScheduleService();

        if (moveTask) {
            service.handlesTask = () => true;
            service.moveTask    = moveTask
        }

        return service
    };

    const createFixture = ({
        autoInitRecords=true,
        chartConfig={},
        dependencies=null,
        dependencyCreation=false,
        layerClass=ReuseCachingLayer,
        model=undefined,
        moveTask=undefined,
        storeConfig={},
        tasks=null
    }={}) => {
        const taskStore = Neo.create(TaskStore, {
            autoInitRecords,
            ...(model ? {model} : {}),
            ...storeConfig,
            data: tasks || [
                {id: 'a',     isLeaf: true, parentId: null, title: 'Alpha', startDate: stamp(80),  endDate: stamp(100)},
                {id: 'block', isLeaf: true, parentId: null, title: 'Block', startDate: stamp(20),  endDate: stamp(40)},
                {id: 'b',     isLeaf: true, parentId: null, title: 'Beta',  startDate: stamp(300), endDate: stamp(320)}
            ]
        });
        const dependencyStore = Neo.create(DependencyStore, {
            data: dependencies || [{id: 'ab', fromId: 'a', toId: 'b', type: 'FS'}]
        });
        const service = createScheduleService({dependencyStore, moveTask, store: taskStore});
        const chart   = Neo.create(GanttContainer, {
            appName,
            barDraggable         : false,
            bufferPx             : 0,
            dependencyCreation,
            dependencyLayerConfig: layerClass ? {module: layerClass} : null,
            dependencyStore,
            rowHeight            : 48,
            store                : taskStore,
            timeAxis             : {start: stamp(0), end: stamp(1000), pxPerMinute: 1, timeZone: 'UTC'},
            viewportWidth        : 400,
            ...chartConfig
        });

        chart.schedule = service;

        return {chart, dependencyStore, layer: chart.ensureDependencyLayer(), service, taskStore}
    };

    test.beforeEach(() => {
        Neo.ns('Neo.main.addon.DragDrop', true);
        Neo.main.addon.DragDrop = {setConfigs: async () => ({})}
    });

    test('reuses compiled routes on non-bar recordChange, rowsChange, and empty-field commits while invalidating analysis and repainting highlights', () => {
        const {chart, dependencyStore, layer, service, taskStore} = createFixture();
        let   invalidations                                       = 0,
            highlights    = {dependencyIds: [], taskIds: []};

        const releaseAnalysis = chart.registerScheduleAnalysis({
            getHighlights     : () => highlights,
            invalidateSchedule: () => { invalidations++ }
        });

        try {
            expect(layer.usesDefaultRouteGeometry()).toBe(true);
            const initialCompiles = layer.compiledCount;

            // 1. Non-bar recordChange during isPublishing -> 0 compiles, analysis invalidated, highlights & aria title updated
            highlights = {dependencyIds: ['ab'], taskIds: ['a']};
            service.publish(
                () => { taskStore.get('a').title = 'Alpha Renamed' },
                {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
            );
            expect(layer.compiledCount).toBe(initialCompiles);
            expect(invalidations).toBe(1);
            expect(chart.timelineColumn.highlightedRecordIds).toEqual(['a']);
            expect(layer.highlightedDependencyIds).toEqual(['ab']);
            expect(layer.arrows[0].data.highlighted).toBe('true');
            expect(layer.vdom.html).toContain('Alpha Renamed');

            // 2. Non-bar rowsChange batch during isPublishing -> 0 compiles, unchanged highlights still refresh aria label
            service.publish(
                () => { taskStore.updateRows([{key: 'b', values: {title: 'Beta Renamed'}}]) },
                {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
            );
            expect(layer.compiledCount).toBe(initialCompiles);
            expect(invalidations).toBe(2);
            expect(layer.vdom.html).toContain('Beta Renamed');

            // 3. Non-task / assignment commit with empty changedTaskFields and zero task events -> 0 compiles
            highlights = {dependencyIds: [], taskIds: ['b']};
            service.publish(
                () => {},
                {changedTaskFields: [], dependenciesChanged: false, structureChanged: false}
            );
            expect(layer.compiledCount).toBe(initialCompiles);
            expect(invalidations).toBe(3);
            expect(chart.timelineColumn.highlightedRecordIds).toEqual(['b']);
            expect(layer.highlightedDependencyIds).toEqual([]);
            expect(layer.arrows[0].data.highlighted).toBeUndefined()
        } finally {
            releaseAnalysis();
            chart.destroy();
            dependencyStore.destroy();
            taskStore.destroy()
        }
    });

    test('multi-chart publication reuses routes on default caching chart while recompiling sibling chart with predicate dependencyCreation', () => {
        const {chart: chartA, dependencyStore, layer: layerA, service, taskStore} = createFixture();
        const chartB                                                              = Neo.create(GanttContainer, {
            appName,
            barDraggable         : false,
            bufferPx             : 0,
            dependencyCreation   : task => task.title !== 'Locked',
            dependencyLayerConfig: {module: ReuseCachingLayer},
            dependencyStore,
            rowHeight            : 48,
            store                : taskStore,
            timeAxis             : {start: stamp(0), end: stamp(1000), pxPerMinute: 1, timeZone: 'UTC'},
            viewportWidth        : 400
        });
        chartB.schedule = service;
        const layerB = chartB.ensureDependencyLayer();

        try {
            expect(layerA.usesDefaultRouteGeometry()).toBe(true);
            expect(layerB.usesDefaultRouteGeometry()).toBe(false);

            const beforeA = layerA.compiledCount,
                  beforeB = layerB.compiledCount;

            service.publish(
                () => { taskStore.get('a').title = 'Locked' },
                {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
            );

            expect(layerA.compiledCount).toBe(beforeA);
            expect(layerB.compiledCount).toBe(beforeB + 1)
        } finally {
            chartB.destroy();
            chartA.destroy();
            dependencyStore.destroy();
            taskStore.destroy()
        }
    });

    test('fail-closed matrix recompiles on malformed commits, bar fields, dependency/structure changes, silent edits, dependency mutations, drawnSpans, and base layer', () => {
        const {chart, dependencyStore, layer, service, taskStore} = createFixture();

        try {
            const assertRecompiles = (fn, commit) => {
                const before = layer.compiledCount;
                service.publish(fn, commit);
                expect(layer.compiledCount).toBe(before + 1)
            };

            // Malformed / incomplete commit payloads
            for (const badCommit of [
                undefined,
                null,
                {changedTaskFields: ['title']},
                {changedTaskFields: ['title'], dependenciesChanged: false},
                {changedTaskFields: ['title'], structureChanged: false},
                {changedTaskFields: 'title',   dependenciesChanged: false, structureChanged: false},
                {changedTaskFields: [''],      dependenciesChanged: false, structureChanged: false},
                {changedTaskFields: [42],      dependenciesChanged: false, structureChanged: false}
            ]) {
                assertRecompiles(() => { taskStore.get('a').title = `T-${Math.random()}` }, badCommit)
            }

            // dependenciesChanged / structureChanged flags
            assertRecompiles(() => { taskStore.get('a').title = 'D' }, {changedTaskFields: ['title'], dependenciesChanged: true,  structureChanged: false});
            assertRecompiles(() => { taskStore.get('a').title = 'S' }, {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: true});

            // Every bar-placing field
            for (const field of ['startDate', 'endDate', 'milestone', 'parentId', 'isLeaf', 'id']) {
                assertRecompiles(
                    () => { taskStore.get('a').title = `Bar-${field}` },
                    {changedTaskFields: [field], dependenciesChanged: false, structureChanged: false}
                )
            }

            // Silent out-of-band task edit with zero task events while changedTaskFields is non-empty
            assertRecompiles(
                () => { taskStore.get('a').setSilent({title: 'Silent'}) },
                {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
            );

            // Dependency store mutation during isPublishing even when commit.dependenciesChanged === false
            assertRecompiles(
                () => {
                    taskStore.get('a').title = 'WithDepEdit';
                    dependencyStore.get('ab').lag = 15
                },
                {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
            );

            // Dependency store updateRows batch during isPublishing even when commit.dependenciesChanged === false
            assertRecompiles(
                () => {
                    taskStore.get('a').title = 'WithDepBatch';
                    dependencyStore.updateRows([{key: 'ab', values: {lag: 30}}])
                },
                {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
            );

            // Active drawnSpans (in-flight cascade motion)
            chart.drawnSpans.set('a', [stamp(80).getTime(), stamp(100).getTime()]);
            assertRecompiles(
                () => { taskStore.get('a').title = 'DuringSpan' },
                {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
            );
            chart.drawnSpans.clear();

            // Custom startDateField / endDateField
            const customFields = createFixture({
                chartConfig: {endDateField: 'customEnd', startDateField: 'customStart'},
                model      : Neo.create(TaskModel, {
                    fields: [
                        ...TaskModel.config.fields,
                        {name: 'customStart', type: 'Date'},
                        {name: 'customEnd',   type: 'Date'}
                    ]
                }),
                tasks: [
                    {id: 'a', isLeaf: true, parentId: null, title: 'A', customStart: stamp(80),  customEnd: stamp(100)},
                    {id: 'b', isLeaf: true, parentId: null, title: 'B', customStart: stamp(300), customEnd: stamp(320)}
                ]
            });

            try {
                for (const field of ['customStart', 'customEnd']) {
                    const before = customFields.layer.compiledCount;
                    customFields.service.publish(
                        () => { customFields.taskStore.get('a').title = `CF-${field}` },
                        {changedTaskFields: [field], dependenciesChanged: false, structureChanged: false}
                    );
                    expect(customFields.layer.compiledCount).toBe(before + 1)
                }
            } finally {
                customFields.chart.destroy();
                customFields.dependencyStore.destroy();
                customFields.taskStore.destroy()
            }

            // Custom keyProperty
            const keyModel   = Neo.create(TaskModel, {fields: [...TaskModel.config.fields, {name: 'taskKey'}]}),
                  customKeys = createFixture({
                      model      : keyModel,
                      storeConfig: {keyProperty: 'taskKey'},
                      tasks      : [
                          {id: 'a', taskKey: 'ka', isLeaf: true, parentId: null, title: 'A', startDate: stamp(80),  endDate: stamp(100)},
                          {id: 'b', taskKey: 'kb', isLeaf: true, parentId: null, title: 'B', startDate: stamp(300), endDate: stamp(320)}
                      ]
                  });

            try {
                const before = customKeys.layer.compiledCount;
                customKeys.service.publish(
                    () => { customKeys.taskStore.get('ka').title = 'KeyEdit' },
                    {changedTaskFields: ['taskKey'], dependenciesChanged: false, structureChanged: false}
                );
                expect(customKeys.layer.compiledCount).toBe(before + 1)
            } finally {
                customKeys.chart.destroy();
                customKeys.dependencyStore.destroy();
                customKeys.taskStore.destroy();
                keyModel.destroy()
            }

            // Base DependencyLayer (canReuseCompiledRoutes() === false) always recompiles
            const baseFixture  = createFixture({layerClass: null});
            let   baseCompiles = 0;
            const origCompile  = baseFixture.layer.compileRoutes.bind(baseFixture.layer);
            baseFixture.layer.compileRoutes = () => { baseCompiles++; return origCompile() };

            try {
                baseFixture.service.publish(
                    () => { baseFixture.taskStore.get('a').title = 'BaseLayer' },
                    {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
                );
                expect(baseCompiles).toBe(1)
            } finally {
                baseFixture.chart.destroy();
                baseFixture.dependencyStore.destroy();
                baseFixture.taskStore.destroy()
            }
        } finally {
            chart.destroy();
            dependencyStore.destroy();
            taskStore.destroy()
        }
    });

    test('active sort and filter on non-bar fields during isPublishing force recompile, including inside service.moveTask (_movingTask === true)', () => {
        // 1. Active sorter on title (direct edit AND via chart.moveTask -> service.moveTask)
        let sortService;
        const sortFixture = createFixture({
            moveTask(key, changes) {
                const record = sortFixture.taskStore.get(key),
                      prev   = {title: record.title};
                sortService.publish(
                    () => { record.set(changes) },
                    {changedTaskFields: Object.keys(changes), dependenciesChanged: false, structureChanged: false}
                );
                return {previous: prev, status: 'committed', updates: changes}
            }
        });
        sortService = sortFixture.service;

        try {
            sortFixture.taskStore.sorters = [{direction: 'ASC', property: 'title', reapplyOnRecordChange: true}];

            // Direct edit triggers sort during isPublishing
            let before = sortFixture.layer.compiledCount;
            sortFixture.service.publish(
                () => { sortFixture.taskStore.get('b').title = '000-First' },
                {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
            );
            expect(sortFixture.layer.compiledCount).toBe(before + 1);

            // service.moveTask runs inside asTaskWrite (_movingTask === true) and still marks dirty on sort
            before = sortFixture.layer.compiledCount;
            sortFixture.chart.moveTask('a', {title: 'ZZZ-Last'});
            expect(sortFixture.layer.compiledCount).toBe(before + 1)
        } finally {
            sortFixture.chart.destroy();
            sortFixture.dependencyStore.destroy();
            sortFixture.taskStore.destroy()
        }

        // 2. Active filter on title (direct edit AND via chart.moveTask -> service.moveTask)
        let filterService;
        const filterFixture = createFixture({
            moveTask(key, changes) {
                const record = filterFixture.taskStore.get(key),
                      prev   = {title: record.title};
                filterService.publish(
                    () => { record.set(changes) },
                    {changedTaskFields: Object.keys(changes), dependenciesChanged: false, structureChanged: false}
                );
                return {previous: prev, status: 'committed', updates: changes}
            }
        });
        filterService = filterFixture.service;

        try {
            filterFixture.taskStore.filters = [{operator: '!=', property: 'title', reapplyOnRecordChange: true, value: 'Hidden'}];

            // Direct edit triggers filter during isPublishing
            let before = filterFixture.layer.compiledCount;
            filterFixture.service.publish(
                () => { filterFixture.taskStore.get('block').title = 'Hidden' },
                {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
            );
            expect(filterFixture.layer.compiledCount).toBe(before + 1);

            // service.moveTask runs inside asTaskWrite (_movingTask === true) and still marks dirty on filter
            before = filterFixture.layer.compiledCount;
            filterFixture.chart.moveTask('a', {title: 'Hidden'});
            expect(filterFixture.layer.compiledCount).toBe(before + 1)
        } finally {
            filterFixture.chart.destroy();
            filterFixture.dependencyStore.destroy();
            filterFixture.taskStore.destroy()
        }
    });

    test('calculated bar fields, custom modelOf, foreign-model records (without O(N) hydration), and overridden layer geometry fail closed', () => {
        // 1. Calculated bar field (DelayedTaskModel.plannedEnd)
        const calcFixture = createFixture({
            chartConfig: {endDateField: 'plannedEnd'},
            model      : DelayedTaskModel
        });

        try {
            expect(calcFixture.chart.hasPlainBarFields()).toBe(false);
            const before = calcFixture.layer.compiledCount;
            calcFixture.service.publish(
                () => { calcFixture.taskStore.get('a').delayMinutes = 30 },
                {changedTaskFields: ['delayMinutes'], dependenciesChanged: false, structureChanged: false}
            );
            expect(calcFixture.layer.compiledCount).toBe(before + 1)
        } finally {
            calcFixture.chart.destroy();
            calcFixture.dependencyStore.destroy();
            calcFixture.taskStore.destroy()
        }

        // 2. Custom store.modelOf override
        const modelOfFixture = createFixture();
        modelOfFixture.taskStore.modelOf = function(item) { return this.model };

        try {
            const before = modelOfFixture.layer.compiledCount;
            modelOfFixture.service.publish(
                () => { modelOfFixture.taskStore.get('a').title = 'CustomModelOf' },
                {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
            );
            expect(modelOfFixture.layer.compiledCount).toBe(before + 1)
        } finally {
            modelOfFixture.chart.destroy();
            modelOfFixture.dependencyStore.destroy();
            modelOfFixture.taskStore.destroy()
        }

        // 3. Turbo Mode raw rows stay unhydrated on rowsChange, while foreign-model records fail closed in both recordChange and rowsChange
        const lazyTasks = [
            {id: 'a', isLeaf: true, parentId: null, title: 'A', startDate: stamp(80),  endDate: stamp(100)},
            {id: 'b', isLeaf: true, parentId: null, title: 'B', startDate: stamp(300), endDate: stamp(320)}
        ];
        for (let i = 0; i < 20; i++) {
            lazyTasks.push({id: `raw-${i}`, isLeaf: true, parentId: null, title: `Raw ${i}`, startDate: stamp(20), endDate: stamp(40)})
        }

        const lazyFixture  = createFixture({autoInitRecords: false, tasks: lazyTasks}),
              foreignModel = Neo.create(DelayedTaskModel, {storeId: lazyFixture.taskStore.id}),
              foreignRec   = RecordFactory.createRecord(foreignModel, {
                  id       : 'foreign', isLeaf: true, parentId: null, title: 'Foreign',
                  startDate: stamp(20), endDate: stamp(40)
              });

        try {
            // Confirm untouched raw rows are still raw
            expect(RecordFactory.isRecord(lazyFixture.taskStore.getRow('raw-0'))).toBe(false);
            expect(RecordFactory.isRecord(lazyFixture.taskStore.getRow('raw-19'))).toBe(false);

            // Non-bar updateRows on a raw row reuses compiled routes and hydrates ZERO untouched raw rows
            let   getAtCalls = 0;
            const origGetAt  = lazyFixture.taskStore.getAt.bind(lazyFixture.taskStore);
            lazyFixture.taskStore.getAt = (...args) => { getAtCalls++; return origGetAt(...args) };

            let before = lazyFixture.layer.compiledCount;
            lazyFixture.service.publish(
                () => { lazyFixture.taskStore.updateRows([{key: 'raw-0', values: {title: 'Raw 0 Edited'}}]) },
                {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
            );
            expect(lazyFixture.layer.compiledCount).toBe(before);
            expect(getAtCalls).toBe(0);
            expect(RecordFactory.isRecord(lazyFixture.taskStore.getRow('raw-0'))).toBe(false);
            expect(RecordFactory.isRecord(lazyFixture.taskStore.getRow('raw-19'))).toBe(false);

            // Add hydrated foreign-model record (separate model class)
            lazyFixture.taskStore.add(foreignRec);

            // Foreign record in recordChange fails closed
            before = lazyFixture.layer.compiledCount;
            lazyFixture.service.publish(
                () => { foreignRec.title = 'Foreign RecordChange' },
                {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
            );
            expect(lazyFixture.layer.compiledCount).toBe(before + 1);
            expect(RecordFactory.isRecord(lazyFixture.taskStore.getRow('raw-19'))).toBe(false);

            // Foreign record key in rowsChange fails closed with zero hydration during the rowsChange check itself
            let rowsChangeGetAtCalls = 0;
            getAtCalls = 0;
            before     = lazyFixture.layer.compiledCount;
            lazyFixture.service.publish(
                () => {
                    lazyFixture.taskStore.fire('rowsChange', {fields: ['title'], keys: ['foreign'], origin: 'local'});
                    rowsChangeGetAtCalls = getAtCalls
                },
                {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
            );
            expect(rowsChangeGetAtCalls).toBe(0);
            expect(lazyFixture.layer.compiledCount).toBe(before + 1);
            expect(RecordFactory.isRecord(lazyFixture.taskStore.getRow('raw-19'))).toBe(false)
        } finally {
            lazyFixture.chart.destroy();
            lazyFixture.dependencyStore.destroy();
            lazyFixture.taskStore.destroy();
            foreignModel.destroy()
        }

        // 4. Overridden static projectedTerminalFields, getRowBox, and compileRoutes all fail closed
        for (const LayerClass of [CustomTerminalFieldsLayer, CustomRowBoxLayer, CustomCompileRoutesLayer]) {
            const subFixture = createFixture({layerClass: LayerClass});

            try {
                expect(subFixture.layer.usesDefaultRouteGeometry()).toBe(false);
                const before = subFixture.layer.compiledCount;
                subFixture.service.publish(
                    () => { subFixture.taskStore.get('block').title = 'Widen' },
                    {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
                );
                expect(subFixture.layer.compiledCount).toBe(before + 1)
            } finally {
                subFixture.chart.destroy();
                subFixture.dependencyStore.destroy();
                subFixture.taskStore.destroy()
            }
        }
    });

    test('dirty flags never stick across commits and an analysis throw invalidates compiled routes immediately', () => {
        const {chart, dependencyStore, layer, service, taskStore} = createFixture();
        let   shouldThrow                                         = false;

        const releaseAnalysis = chart.registerScheduleAnalysis({
            getHighlights     : () => ({dependencyIds: [], taskIds: []}),
            invalidateSchedule: () => {
                if (shouldThrow) throw new Error('analysis failed')
            }
        });

        try {
            // 1. Unsafe commit recompiles, and the NEXT clean non-bar commit reuses routes (non-sticky flags)
            let before = layer.compiledCount;
            service.publish(
                () => {
                    taskStore.get('a').title = 'DirtyDep';
                    dependencyStore.get('ab').lag = 10
                },
                {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
            );
            expect(layer.compiledCount).toBe(before + 1);

            before = layer.compiledCount;
            service.publish(
                () => { taskStore.get('a').title = 'CleanNext' },
                {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
            );
            expect(layer.compiledCount).toBe(before);

            // 2. Unsafe commit where analysis.invalidateSchedule() throws inside onCommit STILL clears hasCompiledRoutes
            // immediately so the next viewport scroll or clean commit cannot serve stale routes
            shouldThrow = true;
            expect(() => {
                service.publish(
                    () => { taskStore.get('a').title = 'ThrowOnCommit' },
                    {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: true}
                )
            }).toThrow('analysis failed');

            expect(layer.hasCompiledRoutes).toBe(false);

            shouldThrow = false;
            before      = layer.compiledCount;
            chart.headerToolbar.scrollLeft = 500;
            expect(layer.compiledCount).toBe(before + 1);
            expect(layer.hasCompiledRoutes).toBe(true);

            // Because onCommit cleared dirty flags before throwing, the next clean non-bar commit reuses routes
            chart.headerToolbar.scrollLeft = 0;
            before = layer.compiledCount;
            service.publish(
                () => { taskStore.get('a').title = 'AfterOnCommitRecovery' },
                {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
            );
            expect(layer.compiledCount).toBe(before);

            // 3. Bar-date edit where analysis.invalidateSchedule() throws inside recordChange ALSO clears hasCompiledRoutes
            shouldThrow = true;
            expect(() => {
                service.publish(
                    () => { taskStore.get('block').set({startDate: stamp(180), endDate: stamp(220)}) },
                    {changedTaskFields: ['startDate', 'endDate'], dependenciesChanged: false, structureChanged: false}
                )
            }).toThrow('analysis failed');

            expect(layer.hasCompiledRoutes).toBe(false);

            shouldThrow = false;
            before      = layer.compiledCount;
            chart.headerToolbar.scrollLeft = 500;
            expect(layer.compiledCount).toBe(before + 1);
            expect(layer.hasCompiledRoutes).toBe(true);

            // Because onCommit never ran during the aborted publication, the first subsequent commit safely fails
            // closed and clears the dirty flag; the next clean non-bar commit reuses routes again
            chart.headerToolbar.scrollLeft = 0;
            before = layer.compiledCount;
            service.publish(
                () => { taskStore.get('a').title = 'FlushAbortedPublish' },
                {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
            );
            expect(layer.compiledCount).toBe(before + 1);

            before = layer.compiledCount;
            service.publish(
                () => { taskStore.get('a').title = 'AfterRecovery' },
                {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
            );
            expect(layer.compiledCount).toBe(before)
        } finally {
            releaseAnalysis();
            chart.destroy();
            dependencyStore.destroy();
            taskStore.destroy()
        }
    });

    test('sorting dependencyStore during publication invalidates cached routes and matches a fresh projection', () => {
        const {chart, dependencyStore, layer, service, taskStore} = createFixture({
                  dependencies: [
                      {id: 'ac', fromId: 'a', toId: 'c', type: 'FS', lag: 15},
                      {id: 'bc', fromId: 'b', toId: 'c', type: 'FS', lag: 30}
                  ],
                  tasks: [
                      {id: 'a', isLeaf: true, parentId: null, title: 'Alpha', startDate: stamp(0),   endDate: stamp(60)},
                      {id: 'b', isLeaf: true, parentId: null, title: 'Beta',  startDate: stamp(0),   endDate: stamp(60)},
                      {id: 'c', isLeaf: true, parentId: null, title: 'Gamma', startDate: stamp(180), endDate: stamp(240)}
                  ]
              }),
              readLagTops = () => layer.arrows.map(arrow => ({
                  id : arrow.data.dependencyId,
                  top: arrow.lagLabel?.top ?? null
              }));

        try {
            const before = layer.compiledCount;

            expect(layer.arrows.map(arrow => arrow.data.dependencyId)).toEqual(['ac', 'bc']);

            // Descending sort on dependencyStore during publication with a clean commit descriptor
            service.publish(
                () => { dependencyStore.sorters = [{property: 'id', direction: 'DESC'}] },
                {changedTaskFields: [], dependenciesChanged: false, structureChanged: false}
            );

            expect(layer.compiledCount).toBe(before + 1);

            const sortedOrder = layer.arrows.map(arrow => arrow.data.dependencyId),
                  sortedTops  = readLagTops(),
                  sortedHtml  = layer.vdom.html;

            expect(sortedOrder).toEqual(['bc', 'ac']);
            expect(sortedTops[0].top).not.toBeNull();
            expect(sortedTops[1].top).not.toBeNull();
            expect(sortedTops[0].top).not.toBe(sortedTops[1].top);

            // Must match a fresh full projection on the sorted store (arrow order, lag tops, and full SVG/VDOM)
            layer.invalidateCompiledRoutes();
            chart.syncDependencyLayer();

            expect(sortedOrder).toEqual(layer.arrows.map(arrow => arrow.data.dependencyId));
            expect(sortedTops).toEqual(readLagTops());
            expect(sortedHtml).toBe(layer.vdom.html);

            // Subsequent clean title-only commit reuses routes with zero recompilations
            const afterFresh = layer.compiledCount;
            service.publish(
                () => { taskStore.get('a').title = 'Alpha Renamed' },
                {changedTaskFields: ['title'], dependenciesChanged: false, structureChanged: false}
            );
            expect(layer.compiledCount).toBe(afterFresh)
        } finally {
            chart.destroy();
            dependencyStore.destroy();
            taskStore.destroy()
        }
    })
});
