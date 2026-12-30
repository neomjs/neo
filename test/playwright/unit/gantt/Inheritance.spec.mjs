import {setup}        from '../../setup.mjs';
import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import Scheduler          from '../../../../src/scheduler/Container.mjs';
import SchedulerZone      from '../../../../src/scheduler/EventDragZone.mjs';
import TimelineColumn     from '../../../../src/timeline/Column.mjs';
import Events             from '../../../../src/timeline/store/Events.mjs';
import CascadeMotion      from '../../../../src/gantt/CascadeMotion.mjs';
import DependencyLayer    from '../../../../src/gantt/DependencyLayer.mjs';
import DependencyStore    from '../../../../src/gantt/DependencyStore.mjs';
import GanttEventDragZone from '../../../../src/gantt/EventDragZone.mjs';
import GanttColumn        from '../../../../src/gantt/Column.mjs';
import Gantt              from '../../../../src/gantt/Container.mjs';
import TaskModel          from '../../../../src/gantt/TaskModel.mjs';
import TaskStore          from '../../../../src/gantt/TaskStore.mjs';
import TimeAxis           from '../../../../src/timeline/TimeAxis.mjs';

const appName = 'GanttInheritanceTest';
setup({neoConfig: {unitTestMode: true, allowVdomUpdatesInTests: false, useDomApiRenderer: false},
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}});

class CustomColumn extends TimelineColumn {
    static config = {className: 'Test.GanttInheritance.CustomColumn'}
}
class CustomZone extends SchedulerZone {
    static config = {className: 'Test.GanttInheritance.CustomZone'}
}
Neo.setupClass(CustomColumn);
Neo.setupClass(CustomZone);

class CustomScheduler extends Scheduler {
    static config = {className: 'Test.GanttInheritance.CustomScheduler'}
    getTimelineLockedColumns() { return [{dataField: 'title', text: 'Custom', width: 120}] }
    getTimelineColumnClass() { return CustomColumn }
    getTimelineRecordStore() { return this.store }
    getTimelineColumnStore() { return null }
    getEventDragZoneClass() { return CustomZone }
    getEventDragZoneDefaults() { return {useProxy: true} }
}
Neo.setupClass(CustomScheduler);

// Tasks last eight hours at least, and a moved task may run past the axis: two seams, no copy of moveTask
class EightHourGantt extends Gantt {
    static config = {className: 'Test.GanttInheritance.EightHourGantt'}
    getMinimumTaskDuration({record}) { return record.milestone ? 0 : 8 * 3_600_000 }
    clampTaskToAxis(span, request) {
        return request.hasStartInput && request.hasEndInput ? span : super.clampTaskToAxis(span, request)
    }
}
Neo.setupClass(EightHourGantt);

// Task b must end by 10:00; every other task clamps as the base does. The request names the task.
class DeadlineGantt extends Gantt {
    static config = {className: 'Test.GanttInheritance.DeadlineGantt'}
    clampTaskToAxis(span, request) {
        const [startMs, endMs] = super.clampTaskToAxis(span, request);
        return request.record.id === 'b' ? [startMs, Math.min(endMs, Date.parse('2026-11-09T10:00Z'))] : [startMs, endMs]
    }
}
Neo.setupClass(DeadlineGantt);

let seamCalls;

class CustomCascadeMotion extends CascadeMotion {
    static config = {className: 'Test.GanttInheritance.CustomCascadeMotion'}
    paint() { seamCalls.cascadePaint++; return super.paint() }
    step(...args) { seamCalls.cascadeStep++; return super.step(...args) }
}
Neo.setupClass(CustomCascadeMotion);

class CustomDependencyStore extends DependencyStore {
    static config = {className: 'Test.GanttInheritance.CustomDependencyStore'}
    static getFinishToStartRefusal() { seamCalls.staticRefusal++; return 'subclass-refusal' }
    clearEndpointIndex() { seamCalls.clearEndpointIndex++; return super.clearEndpointIndex() }
    ensureEndpointIndex() { seamCalls.ensureEndpointIndex++; return super.ensureEndpointIndex() }
    hasValidEndpointIndex() { seamCalls.hasValidEndpointIndex++; return super.hasValidEndpointIndex() }
    lookupEdges(...args) { seamCalls.lookupEdges++; return super.lookupEdges(...args) }
}
Neo.setupClass(CustomDependencyStore);

class CustomTaskStore extends TaskStore {
    static config = {className: 'Test.GanttInheritance.CustomTaskStore'}
    getBookingRecords() { seamCalls.getBookingRecords++; return super.getBookingRecords() }
    summary(...args) { seamCalls.summary++; return super.summary(...args) }
}
Neo.setupClass(CustomTaskStore);

class CustomDependencyLayer extends DependencyLayer {
    static config = {className: 'Test.GanttInheritance.CustomDependencyLayer'}
    static milestoneHalfSize() { seamCalls.milestoneHalfSize++; return 13 }
}
Neo.setupClass(CustomDependencyLayer);

// Subclass exercising the protected route-compilation and 2D viewport-selection seams without touching private state
class CachedViewportDependencyLayer extends DependencyLayer {
    static config = {className: 'Test.GanttInheritance.CachedViewportDependencyLayer'}

    compiledIndex = []

    canReuseCompiledRoutes() {
        return this.hasCompiledRoutes
    }

    compileRoutes() {
        seamCalls.compileRoutes++;
        return super.compileRoutes()
    }

    onRoutesCompiled(routes) {
        seamCalls.onRoutesCompiled++;
        this.compiledIndex = routes.map(route => ({
            maxY: Math.max(route.y1, route.y2),
            minY: Math.min(route.y1, route.y2),
            route
        }))
    }

    selectRoutes(routes, viewport) {
        seamCalls.selectRoutes++;

        let {maxPx, minPx, scrollTop, viewportHeight} = viewport,
            bottom                                    = scrollTop + viewportHeight,
            selected                                  = [];

        for (let entry of this.compiledIndex) {
            let {maxY, minY, route} = entry;

            if (route.spanMax >= minPx && route.spanMin <= maxPx &&
                (viewportHeight <= 0 || (maxY >= scrollTop && minY <= bottom))) {
                selected.push(route)
            }
        }

        return selected
    }

    usesVerticalViewport() {
        return true
    }
}
Neo.setupClass(CachedViewportDependencyLayer);

test('Gantt Column milestone sizing survives missing grid dependency seams', () => {
    seamCalls = {milestoneHalfSize: 0};
    const column     = Neo.create(GanttColumn);
    const record     = {id: 'milestone', isLeaf: true, milestone: true};
    const descriptor = {
        bar      : record, barKey: 'milestone', endDate: new Date('2026-11-09T08:00Z'),
        height   : 100, lane: 0, laneCount: 1, left: 10, percentDone: 0, resourceId: 'r',
        startDate: new Date('2026-11-09T08:00Z'), title: 'Milestone', top: 0, width: 20
    };

    try {
        const base = column.buildBarVdom(descriptor, {row: {id: 'row'}, record, gridContainer: null});
        expect(base.style.width).toBe('26px');

        const configured = column.buildBarVdom(descriptor, {row: {id: 'row'}, record, gridContainer: {
            canLinkTasks         : () => false,
            dependencyLayer      : null,
            dependencyLayerConfig: {module: CustomDependencyLayer},
            rowHeight            : 40
        }});
        expect(configured.style.width).toBe('26px')
    } finally { column.destroy() }
});

test('a subclass controls columns, gesture class, and record store without changing the base', () => {
    const rows = Neo.create(Events, {data: [{id: 8, resourceId: 'r', title: 'Item',
        startDate: '2026-11-09T01:00Z', endDate: '2026-11-09T02:00Z'}]});
    const other = Neo.create(Events, {data: [{id: 8, resourceId: 'r', title: 'Other',
        startDate: '2026-11-09T01:00Z', endDate: '2026-11-09T02:00Z'}]});
    const chart = Neo.create(CustomScheduler, {appName, store: rows, eventStore: other,
        timeAxis: {start: '2026-11-09', end: '2026-11-10'}});
    try {
        expect(chart.timelineColumn).toBeInstanceOf(CustomColumn);
        expect(chart.buildSchedulerColumns([{module: TimelineColumn, dataField: 'extra'},
            {module: CustomColumn, dataField: 'other'}])).toHaveLength(2);
        expect(chart.timelineColumn.eventStore).toBeNull();
        expect(chart.lockedStartColumns[0].dataField).toBe('title');
        expect(chart.eventDragZone).toBeInstanceOf(CustomZone);
        expect(chart.eventDragZone.useProxy).toBe(true);
        expect(chart.eventDragZone.store).toBe(rows);
        expect(chart.resolveEventRecord('8')).toBe(rows.get(8));
        expect(chart.resolveEventRecord(other.get(8))).toBeNull();
        chart.eventStore = null;
        expect(chart.eventDragZone.store).toBe(rows);
        expect(chart.timelineColumn.eventStore).toBeNull()
    } finally { chart.destroy(); rows.destroy(); other.destroy() }
});

test('a chart subclass changes the minimum duration and the clamp through their seams', () => {
    const edit = ChartClass => {
        const tasks = Neo.create(TaskStore, {data: [{id: 'a', isLeaf: true, parentId: null,
            startDate: '2026-11-09T08:00Z', endDate: '2026-11-09T12:00Z'}]});
        const chart = Neo.create(ChartClass, {appName, store: tasks, dependencyStore: {}, barDraggable: false,
            timeAxis: {start: '2026-11-09T00:00Z', end: '2026-11-11T00:00Z'}});
        try {
            const task = tasks.get('a'), span = () => [task.startDate.toISOString(), task.endDate.toISOString()];
            chart.moveTask('a', {endDate: '2026-11-09T09:00Z'}, {source: 'resize', resizeEdge: 'end'});
            const resized = span();
            chart.moveTask('a', {startDate: '2026-11-10T20:00Z', endDate: '2026-11-11T04:00Z'});
            return [resized, span()]
        } finally { chart.destroy(); tasks.destroy() }
    };

    // The base keeps 15 minutes and clamps the move to the axis end
    expect(edit(Gantt)).toEqual([['2026-11-09T08:00:00.000Z', '2026-11-09T09:00:00.000Z'],
        ['2026-11-10T16:00:00.000Z', '2026-11-11T00:00:00.000Z']]);
    expect(edit(EightHourGantt)).toEqual([['2026-11-09T08:00:00.000Z', '2026-11-09T16:00:00.000Z'],
        ['2026-11-10T20:00:00.000Z', '2026-11-11T04:00:00.000Z']])
});

test('a chart subclass clamps by task through the request alone', () => {
    const tasks = Neo.create(TaskStore, {data: ['a', 'b'].map(id => ({id, isLeaf: true, parentId: null,
        startDate: '2026-11-09T08:00Z', endDate: '2026-11-09T09:00Z'}))});
    const chart = Neo.create(DeadlineGantt, {appName, store: tasks, dependencyStore: {}, barDraggable: false,
        timeAxis: {start: '2026-11-09T00:00Z', end: '2026-11-11T00:00Z'}});
    try {
        for (const id of ['a', 'b']) chart.moveTask(id, {endDate: '2026-11-09T12:00Z'}, {source: 'resize', resizeEdge: 'end'});
        expect(tasks.get('a').endDate.toISOString()).toBe('2026-11-09T12:00:00.000Z');
        expect(tasks.get('b').endDate.toISOString()).toBe('2026-11-09T10:00:00.000Z')
    } finally { chart.destroy(); tasks.destroy() }
});

test('Gantt helper methods dispatch through subclass overrides', async () => {
    seamCalls = {cascadePaint: 0, cascadeStep: 0, clearEndpointIndex: 0, ensureEndpointIndex: 0,
        hasValidEndpointIndex: 0, lookupEdges: 0, getBookingRecords: 0, summary: 0};
    let prefersReducedMotion = Neo.config.prefersReducedMotion,
        motion;

    Neo.config.prefersReducedMotion = false;

    try {
        const chart = {
            body           : {isDestroyed: false, onStoreRowsChange() {}},
            dependencyLayer: {project() {}},
            drawnSpans     : new Map(),
            endDateField   : 'endDate',
            id             : 'cascade-subclass-chart',
            startDateField : 'startDate',
            store          : {getKey: record => record.id}
        };
        motion = Neo.create(CustomCascadeMotion, {chart});
        motion.step({duration: 10000, ease: progress => progress, run: 0, startTime: performance.now()});
        await expect.poll(() => seamCalls.cascadeStep).toBeGreaterThan(1);
        motion.stop();

        const dependencies = Neo.create(CustomDependencyStore, {data: [
            {id: 'ab', fromId: 'a', toId: 'b', type: 'FS', lag: 0}
        ]});
        dependencies.getSuccessors('a');
        dependencies.clearSilent();
        expect(seamCalls).toMatchObject({clearEndpointIndex: expect.any(Number), ensureEndpointIndex: expect.any(Number),
            hasValidEndpointIndex: expect.any(Number), lookupEdges: expect.any(Number)});
        expect(seamCalls.clearEndpointIndex).toBeGreaterThan(0);
        expect(seamCalls.ensureEndpointIndex).toBeGreaterThan(0);
        expect(seamCalls.hasValidEndpointIndex).toBeGreaterThan(0);
        expect(seamCalls.lookupEdges).toBeGreaterThan(0);

        const tasks = Neo.create(CustomTaskStore, {rollupParents: true, data: [
            {id: 'phase', isLeaf: false, parentId: null},
            {id: 'leaf', isLeaf: true, parentId: 'phase', startDate: '2026-11-09T08:00Z',
                endDate: '2026-11-09T09:00Z', percentDone: 0.5}
        ]});
        tasks.getBookingStore();
        tasks.planParentRollups();
        expect(seamCalls.getBookingRecords).toBeGreaterThan(0);
        expect(seamCalls.summary).toBeGreaterThan(0);

        // Red control: these assertions fail if an internal call is changed back to its former private dispatch.
        expect(seamCalls.cascadePaint).toBeGreaterThan(0);
        expect(seamCalls.cascadeStep).toBeGreaterThan(0);

        tasks.destroy();
        dependencies.destroy()
    } finally {
        motion?.destroy();
        Neo.config.prefersReducedMotion = prefersReducedMotion
    }
});

test('dependency layer and store static seams follow their configured subclasses', () => {
    seamCalls = {milestoneHalfSize: 0, staticRefusal: 0};
    const tasks = Neo.create(TaskStore, {data: [{id: 'milestone', isLeaf: true, parentId: null,
        milestone: true, startDate: '2026-11-09T08:00Z', endDate: '2026-11-09T08:00Z'}]});
    const chart = Neo.create(Gantt, {appName, store: tasks, dependencyStore: {data: []}, dependencyCreation: true,
        barDraggable: false, rowHeight: 40, dependencyLayerConfig: {module: CustomDependencyLayer},
        timeAxis    : {start: '2026-11-09T00:00Z', end: '2026-11-10T00:00Z'}});
    let zone;

    try {
        expect(chart.dependencyLayer).toBeInstanceOf(CustomDependencyLayer);
        const milestone = tasks.get('milestone'),
              cell      = chart.timelineColumn.cellRenderer({record: milestone, row: {id: 'row-milestone'}, gridContainer: chart}),
              bar       = cell.cn[0].cn.find(node => node.cls?.includes('neo-timeline-bar'));

        expect(bar.style.width).toBe('26px');
        expect(seamCalls.milestoneHalfSize).toBeGreaterThan(0);

        zone = chart.eventDragZone;
        zone.eventRecord = milestone;
        zone.dragElementRect = {top: 10};
        zone.trackOrigin = 0;
        expect(zone.getDragProxyStyle({startDate: milestone.startDate, endDate: milestone.endDate}, {}).width).toBe('26px');

        const dependencyStore = Neo.create(CustomDependencyStore, {data: []}),
              source          = {id: 'source'},
              target          = {id: 'target'},
              fakeZone        = Neo.create(GanttEventDragZone, {owner: {
                  canLinkTasks     : () => true,
                  dependencyStore,
                  store            : {getKey: record => record.id},
                  resolveTaskRecord: record => record
              }});

        dependencyStore.getFinishToStartRefusal = undefined;
        fakeZone.linkSource = source;
        try {
            expect(fakeZone.isEligibleLinkTarget(target)).toBe(false);
            expect(seamCalls.staticRefusal).toBe(1)
        } finally {
            fakeZone.destroy();
            dependencyStore.destroy()
        }
    } finally {
        chart.destroy();
        tasks.destroy()
    }
});

test('task and event single-object arguments use their own keys and custom task identities', () => {
    const model = Neo.create(TaskModel, {fields: [...TaskModel.config.fields, {name: 'key'}]});
    const tasks = Neo.create(TaskStore, {model, keyProperty: 'key', data: [{id: 'other-id', key: 'task-a',
        isLeaf: true, parentId: null, startDate: '2026-11-09T01:00Z', endDate: '2026-11-09T02:00Z'}]});
    const chart = Neo.create(Gantt, {appName, store: tasks, dependencyStore: {}, barDraggable: false,
        timeAxis: {start: '2026-11-09T00:00Z', end: '2026-11-10T00:00Z'}});
    try {
        const task = tasks.get('task-a');
        expect(chart.resolveTaskRecord('task-a')).toBe(task);
        expect(chart.resolveEventRecord(task)).toBe(task);
        expect(chart.resolveTaskRecord({key: 'task-a'})).toBeNull();
        const result = chart.moveTask({taskId: 'task-a', startDate: '2026-11-09T03:00Z', endDate: '2026-11-09T04:00Z'});
        expect(result.updates.startDate.toISOString()).toBe('2026-11-09T03:00:00.000Z');
        expect(task.startDate.toISOString()).toBe('2026-11-09T03:00:00.000Z');
        expect(chart.moveTask({eventId: 'task-a', startDate: '2026-11-09T05:00Z'})).toBeNull()
    } finally { chart.destroy(); tasks.destroy(); model.destroy() }
});

test('base event arguments retain numeric lookup and invalid locked descriptors are ignored', () => {
    const events = Neo.create(Events, {data: [{id: 8, resourceId: 'r', title: 'Event',
        startDate: '2026-11-09T01:00Z', endDate: '2026-11-09T02:00Z'}]});
    const chart = Neo.create(Scheduler, {appName, eventStore: events, store: {data: []}, barDraggable: false,
        timeAxis: {start: '2026-11-09T00:00Z', end: '2026-11-10T00:00Z'}});
    try {
        const record = events.get(8);
        expect(chart.resolveEventRecord('8')).toBe(record);
        const result = chart.moveEvent({eventId: '8', startDate: '2026-11-09T03:00Z', endDate: '2026-11-09T04:00Z'});
        expect(result.startDate.toISOString()).toBe('2026-11-09T03:00:00.000Z');
        chart.getTimelineLockedColumns = () => ({not: 'an array'});
        expect(chart.buildSchedulerColumns()).toHaveLength(1)
    } finally { chart.destroy(); events.destroy() }
});

test('DependencyLayer protected seams allow cached 2D viewport selection with zero warm-scroll store reads', () => {
    seamCalls = {compileRoutes: 0, onRoutesCompiled: 0, selectRoutes: 0};

    const
        stamp      = min => new Date(Date.UTC(2026, 10, 9, 0, min)),
        scrollBody = (scrollTop, availableHeight=144, pageOffset=0, physicalExtent=240) => ({
            pageOffset,
            gridContainer: {view: {availableHeight, paged: true, rowScroll: {physicalExtent}, scrollTop}}
        }),
        tasks = Neo.create(TaskStore, {data: [
            {id: 'a',    isLeaf: true, parentId: null, title: 'A',    startDate: stamp(80),  endDate: stamp(100)},
            {id: 'mid1', isLeaf: true, parentId: null, title: 'Mid1', startDate: stamp(20),  endDate: stamp(40)},
            {id: 'mid2', isLeaf: true, parentId: null, title: 'Mid2', startDate: stamp(20),  endDate: stamp(40)},
            {id: 'mid3', isLeaf: true, parentId: null, title: 'Mid3', startDate: stamp(20),  endDate: stamp(40)},
            {id: 'b',    isLeaf: true, parentId: null, title: 'B',    startDate: stamp(300), endDate: stamp(320)},
            {id: 'low1', isLeaf: true, parentId: null, title: 'Low1', startDate: stamp(80),  endDate: stamp(100)},
            {id: 'low2', isLeaf: true, parentId: null, title: 'Low2', startDate: stamp(300), endDate: stamp(320)}
        ]}),
        deps  = Neo.create(DependencyStore, {data: [
            {id: 'cross', fromId: 'a',    toId: 'b',    type: 'FS'},
            {id: 'below', fromId: 'low1', toId: 'low2', type: 'FS'}
        ]}),
        axis  = Neo.create(TimeAxis, {start: stamp(0), end: stamp(1000), pxPerMinute: 1}),
        layer = Neo.create(CachedViewportDependencyLayer, {
            appName, bufferPx: 0, dependencyStore: deps, rowHeight: 48,
            taskStore: tasks, timeAxis: axis, viewportWidth: 400
        });

    let taskReads = 0,
        depReads  = 0;

    const origTaskGetAt = tasks.getAt.bind(tasks),
          origDepGetAt  = deps.getAt.bind(deps);

    try {
        expect(seamCalls).toEqual({compileRoutes: 1, onRoutesCompiled: 1, selectRoutes: 1});
        expect(layer.hasCompiledRoutes).toBe(true);
        // Before the first syncScrollPage, viewportHeight is 0 (unconstrained), so both horizontal links draw
        expect(layer.arrows.map(p => p.data.dependencyId)).toEqual(['cross', 'below']);

        tasks.getAt = (...args) => (taskReads++, origTaskGetAt(...args));
        deps.getAt  = (...args) => (depReads++,  origDepGetAt(...args));

        // 1. First body sync constrains vertical viewport to [0, 144]: Row 0 -> Row 4 crosses it, Row 5 -> Row 6 sits below y=240
        layer.syncScrollPage(scrollBody(0, 144));
        expect(layer.arrows.map(p => p.data.dependencyId)).toEqual(['cross']);
        expect(seamCalls.compileRoutes).toBe(1);
        expect(taskReads).toBe(0);
        expect(depReads).toBe(0);

        // 2. Warm vertical scroll via syncScrollPage: both endpoints of 'cross' (rows 0 and 4) are off-screen, yet it crosses [48, 192]
        layer.syncScrollPage(scrollBody(48, 144));
        expect(layer.arrows.map(p => p.data.dependencyId)).toEqual(['cross']);
        expect(seamCalls.compileRoutes).toBe(1);
        expect(taskReads).toBe(0);
        expect(depReads).toBe(0);

        // 3. Warm vertical scroll via syncScrollPage into rows 5-6 (including physical pageOffset)
        layer.syncScrollPage(scrollBody(240, 144, 48));
        expect(layer.getViewportWindow()).toMatchObject({pageHeight: 240, pageOffset: 48, scrollTop: 240, viewportHeight: 144});
        expect(layer.arrows.map(p => p.data.dependencyId)).toEqual(['below']);
        expect(seamCalls.compileRoutes).toBe(1);
        expect(taskReads).toBe(0);
        expect(depReads).toBe(0);

        // 4. Warm batched horizontal viewport update (single projection, zero store reads)
        const selectBeforeBatch = seamCalls.selectRoutes;
        layer.set({scrollLeft: 600, viewportWidth: 100});
        expect(layer.arrows).toEqual([]);
        expect(seamCalls.selectRoutes).toBe(selectBeforeBatch + 1);
        expect(seamCalls.compileRoutes).toBe(1);
        expect(taskReads).toBe(0);
        expect(depReads).toBe(0);

        // 5. Warm scroll back onto 'cross' and selection repaint without recompiling
        layer.syncScrollPage(scrollBody(48, 96));
        layer.set({scrollLeft: 0, viewportWidth: 400});
        expect(layer.arrows.map(p => p.data.dependencyId)).toEqual(['cross']);
        layer.selectedDependencyIds = ['cross'];
        expect(layer.arrows[0].data.selected).toBe('true');
        expect(layer.vdom.html).toContain('data-selected="true"');
        expect(seamCalls.compileRoutes).toBe(1);
        expect(taskReads).toBe(0);
        expect(depReads).toBe(0);

        // 6. Mixed data + viewport batch upgrades to a single full compilation
        layer.set({rowHeight: 60, scrollLeft: 10});
        expect(seamCalls.compileRoutes).toBe(2);
        expect(seamCalls.onRoutesCompiled).toBe(2);
        expect(taskReads).toBeGreaterThan(0);

        // 7. Highlight update repaints from compiled routes without recompiling
        const compiledBeforeHighlight = seamCalls.onRoutesCompiled;
        layer.highlightedDependencyIds = ['cross'];
        expect(seamCalls.compileRoutes).toBe(2);
        expect(seamCalls.onRoutesCompiled).toBe(compiledBeforeHighlight);
        expect(layer.arrows[0].data.highlighted).toBe('true');
        expect(layer.vdom.html).toContain('data-highlighted="true"');

        // 8. Explicit invalidation forces recompilation on the next vertical syncScrollPage
        layer.invalidateCompiledRoutes();
        expect(layer.hasCompiledRoutes).toBe(false);
        layer.syncScrollPage(scrollBody(60, 144));
        expect(seamCalls.compileRoutes).toBe(3);
        expect(seamCalls.onRoutesCompiled).toBe(compiledBeforeHighlight + 1);
        expect(layer.hasCompiledRoutes).toBe(true);

        // 9. Missing required input clears cache and notifies onRoutesCompiled([])
        layer.taskStore = null;
        expect(layer.hasCompiledRoutes).toBe(false);
        expect(layer.compiledIndex).toEqual([]);
        expect(layer.arrows).toEqual([])
    } finally {
        layer.destroy();
        axis.destroy();
        deps.destroy();
        tasks.destroy()
    }
});

test('GanttContainer mounts a caching DependencyLayer subclass, recompiles on store edits, and serves scrolls without store reads', () => {
    seamCalls = {compileRoutes: 0, onRoutesCompiled: 0, selectRoutes: 0};
    Neo.ns('Neo.main.addon.DragDrop', true);
    Neo.main.addon.DragDrop = {setConfigs: async () => ({})};

    const
        stamp = min => new Date(Date.UTC(2026, 10, 9, 0, min)),
        tasks = Neo.create(TaskStore, {data: [
            {id: 'a',     isLeaf: true, parentId: null, title: 'A',     startDate: stamp(80),  endDate: stamp(100)},
            {id: 'block', isLeaf: true, parentId: null, title: 'Block', startDate: stamp(20),  endDate: stamp(40)},
            {id: 'b',     isLeaf: true, parentId: null, title: 'B',     startDate: stamp(300), endDate: stamp(320)}
        ]}),
        deps  = Neo.create(DependencyStore, {data: [{id: 'cross', fromId: 'a', toId: 'b', type: 'FS'}]}),
        chart = Neo.create(Gantt, {
            appName, barDraggable: false, bufferPx: 0, dependencyStore: deps, rowHeight: 48,
            dependencyLayerConfig: {module: CachedViewportDependencyLayer},
            store                : tasks,
            timeAxis             : {start: stamp(0), end: stamp(1000), pxPerMinute: 1, timeZone: 'UTC'},
            viewportWidth        : 400
        }),
        layer = chart.ensureDependencyLayer();

    let taskReads = 0,
        depReads  = 0;

    const origTaskGetAt = tasks.getAt.bind(tasks),
          origDepGetAt  = deps.getAt.bind(deps);

    try {
        expect(layer).toBeInstanceOf(CachedViewportDependencyLayer);
        const beforeCompiles = seamCalls.compileRoutes,
              beforeD        = layer.arrows[0].d;

        tasks.getAt = (...args) => (taskReads++, origTaskGetAt(...args));
        deps.getAt  = (...args) => (depReads++,  origDepGetAt(...args));

        // Horizontal scroll through the chart's header toolbar serves from compiled cache with zero store reads
        chart.headerToolbar.scrollLeft = 500;
        expect(layer.arrows).toEqual([]);
        expect(seamCalls.compileRoutes).toBe(beforeCompiles);
        expect(taskReads).toBe(0);
        expect(depReads).toBe(0);

        chart.headerToolbar.scrollLeft = 0;
        expect(layer.arrows.map(p => p.data.dependencyId)).toEqual(['cross']);
        expect(seamCalls.compileRoutes).toBe(beforeCompiles);
        expect(taskReads).toBe(0);
        expect(depReads).toBe(0);

        // Moving an unlinked obstacle bar triggers Container#syncDependencyLayer() -> full recompile & shifted trunk
        tasks.get('block').set({startDate: stamp(180), endDate: stamp(220)});
        expect(seamCalls.compileRoutes).toBeGreaterThan(beforeCompiles);
        expect(layer.arrows[0].d).not.toBe(beforeD);

        // Full syncDependencyLayer() with changed highlights compiles exactly once (never 0, never 2),
        // both when highlights alone change and when geometry + highlights change together
        let   highlightIds    = ['cross'];
        const releaseAnalysis = chart.registerScheduleAnalysis({
            getHighlights     : () => ({dependencyIds: highlightIds, taskIds: ['a']}),
            invalidateSchedule: () => {}
        });

        try {
            let compilesBefore = seamCalls.compileRoutes;
            chart.syncDependencyLayer();
            expect(seamCalls.compileRoutes).toBe(compilesBefore + 1);
            expect(layer.arrows[0].data.highlighted).toBe('true');

            highlightIds = [];
            // Move layer scroll away from headerToolbar.scrollLeft (0) so syncDependencyLayerGeometry()
            // and syncScheduleHighlights() BOTH mutate the layer during one full syncDependencyLayer()
            layer.scrollLeft = 500;
            expect(seamCalls.compileRoutes).toBe(compilesBefore + 1);
            compilesBefore = seamCalls.compileRoutes;
            chart.syncDependencyLayer();
            expect(seamCalls.compileRoutes).toBe(compilesBefore + 1);
            expect(layer.arrows[0].data.highlighted).toBeUndefined()
        } finally {
            releaseAnalysis()
        }
    } finally {
        chart.destroy();
        deps.isDestroyed || deps.destroy();
        tasks.isDestroyed || tasks.destroy()
    }
});

test('DependencyLayer#usesDefaultRouteGeometry checks static readers, instance geometry methods, and predicate dependencyCreation', () => {
    seamCalls = {compileRoutes: 0, milestoneHalfSize: 0, onRoutesCompiled: 0, selectRoutes: 0};
    const
        stamp = min => new Date(Date.UTC(2026, 10, 9, 0, min)),
        tasks = Neo.create(TaskStore, {data: [
            {id: 'a', isLeaf: true, parentId: null, title: 'A', startDate: stamp(80),  endDate: stamp(100)},
            {id: 'b', isLeaf: true, parentId: null, title: 'B', startDate: stamp(300), endDate: stamp(320)}
        ]}),
        deps  = Neo.create(DependencyStore, {data: [{id: 'ab', fromId: 'a', toId: 'b', type: 'FS'}]}),
        axis  = Neo.create(TimeAxis, {start: stamp(0), end: stamp(1000), pxPerMinute: 1}),
        base  = Neo.create(DependencyLayer, {
            appName, dependencyStore: deps, taskStore: tasks, timeAxis: axis
        }),
        customStatic = Neo.create(CustomDependencyLayer, {
            appName, dependencyStore: deps, taskStore: tasks, timeAxis: axis
        }),
        customCompile = Neo.create(CachedViewportDependencyLayer, {
            appName, dependencyStore: deps, taskStore: tasks, timeAxis: axis
        });

    try {
        expect(base.usesDefaultRouteGeometry()).toBe(true);
        expect(customStatic.usesDefaultRouteGeometry()).toBe(false);
        expect(customCompile.usesDefaultRouteGeometry()).toBe(false);

        base.dependencyCreation = true;
        expect(base.usesDefaultRouteGeometry()).toBe(true);

        base.dependencyCreation = () => true;
        expect(base.usesDefaultRouteGeometry()).toBe(false);

        base.dependencyCreation = false;
        expect(base.usesDefaultRouteGeometry()).toBe(true);

        for (const method of ['buildPathD', 'chooseDropX', 'collectObstacles', 'compileRoutes', 'getRowBox', 'indexTerminals', 'terminalBoxes']) {
            base[method] = (...args) => DependencyLayer.prototype[method].apply(base, args);
            expect(base.usesDefaultRouteGeometry()).toBe(false);
            delete base[method];
            expect(base.usesDefaultRouteGeometry()).toBe(true)
        }
    } finally {
        customCompile.destroy();
        customStatic.destroy();
        base.destroy();
        axis.destroy();
        deps.destroy();
        tasks.destroy()
    }
});

test('base DependencyLayer releases compiled routes when caching is off, keeps standalone recompilation on scroll, and ignores vertical viewport changes', () => {
    const
        stamp = min => new Date(Date.UTC(2026, 10, 9, 0, min)),
        tasks = Neo.create(TaskStore, {data: [
            {id: 'a', isLeaf: true, parentId: null, title: 'A', startDate: stamp(80),  endDate: stamp(100)},
            {id: 'b', isLeaf: true, parentId: null, title: 'B', startDate: stamp(300), endDate: stamp(320)}
        ]}),
        deps  = Neo.create(DependencyStore, {data: [{id: 'ab', fromId: 'a', toId: 'b', type: 'FS'}]}),
        axis  = Neo.create(TimeAxis, {start: stamp(0), end: stamp(1000), pxPerMinute: 1}),
        layer = Neo.create(DependencyLayer, {
            appName, bufferPx: 0, dependencyStore: deps, rowHeight: 48,
            taskStore: tasks, timeAxis: axis, viewportWidth: 400
        });

    let   projections = 0,
          compiles    = 0;
    const origProject = layer.project.bind(layer),
          origCompile = layer.compileRoutes.bind(layer);
    layer.project       = (...args) => (projections++, origProject(...args));
    layer.compileRoutes = (...args) => (compiles++,    origCompile(...args));

    try {
        // Base layer exposes no dead vertical-viewport configs and releases compiled routes after project()
        expect('scrollTop_'      in DependencyLayer.config).toBe(false);
        expect('viewportHeight_' in DependencyLayer.config).toBe(false);
        expect(layer.hasCompiledRoutes).toBe(false);

        // Switching reuse on after a base projection must still recompile because the base pass dropped its compiled array
        layer.canReuseCompiledRoutes = () => true;
        layer.project({viewportOnly: true});
        expect(compiles).toBe(1);
        expect(layer.hasCompiledRoutes).toBe(true);

        // Restoring base behavior drops retained compiled routes on the next projection
        delete layer.canReuseCompiledRoutes;
        layer.project();
        expect(layer.hasCompiledRoutes).toBe(false);
        projections = 0;

        // Base layer records body vertical scroll privately for subclasses without re-projecting itself
        layer.syncScrollPage({
            pageOffset   : 0,
            gridContainer: {view: {availableHeight: 100, paged: false, scrollTop: 200}}
        });
        expect(projections).toBe(0);
        expect(layer.getViewportWindow()).toMatchObject({scrollTop: 200, viewportHeight: 100});

        // Standalone store mutation followed by a horizontal scroll outside the buffer still recompiles on base
        tasks.get('b').set({startDate: stamp(600), endDate: stamp(620)});
        layer.scrollLeft = 450;
        expect(projections).toBe(1);
        expect(layer.arrows).toHaveLength(1);
        expect(DependencyLayer.pathPoints(layer.arrows[0].d).at(-1)[0]).toBe(600);
        expect(layer.hasCompiledRoutes).toBe(false)
    } finally {
        layer.destroy();
        axis.destroy();
        deps.destroy();
        tasks.destroy()
    }
});
