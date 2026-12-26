import {setup}        from '../../setup.mjs';
import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import Store             from '../../../../src/data/Store.mjs';
import AssignedResources from '../../../../src/gantt/column/AssignedResources.mjs';
import AssignmentModel   from '../../../../src/gantt/AssignmentModel.mjs';
import AssignmentStore   from '../../../../src/gantt/AssignmentStore.mjs';
import Gantt             from '../../../../src/gantt/Container.mjs';
import ResourceModel     from '../../../../src/gantt/ResourceModel.mjs';
import ResourceStore     from '../../../../src/gantt/ResourceStore.mjs';

const appName = 'GanttAssignmentsTest';

setup({
    neoConfig: {unitTestMode: true, allowVdomUpdatesInTests: false, useDomApiRenderer: false},
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}
});

test.beforeEach(() => {
    for (const name of ['selectNode', 'syncModalMask', 'trapFocus']) {
        if (!Neo.main.DomAccess[name]) Neo.main.DomAccess[name] = () => {}
    }
});

test('ResourceModel and AssignmentModel defaults and store two-way O(1) index parity', () => {
    const resources = Neo.create(ResourceStore, {
        data: [
            {id: 'ada', name: 'Ada Lovelace'},
            {id: 2,     name: 'Grace Hopper'},
            {id: 'empty'}
        ]
    });

    const assignmentCount = 64,
          assignments     = Neo.create(AssignmentStore, {
              data: [
                  ...Array.from({length: assignmentCount}, (_, i) => ({
                      id        : `a-${i}`,
                      taskId    : i % 8,
                      resourceId: Math.floor(i / 8) % 2 === 0 ? 'ada' : 2,
                      units     : i === 0 ? 50 : undefined
                  }))
              ]
          }),
          origGetAt = assignments.getAt.bind(assignments);

    let visits = 0;
    assignments.getAt = index => {
        visits++;
        return origGetAt(index)
    };

    try {
        expect(resources.model).toBeInstanceOf(ResourceModel);
        expect(Neo.isRecord(resources.get('ada'))).toBe(true);
        expect(resources.get('empty').name).toBe('');
        expect(assignments.model).toBeInstanceOf(AssignmentModel);
        expect(Neo.isRecord(assignments.get('a-0'))).toBe(true);
        expect(assignments.get('a-0').units).toBe(50);
        expect(assignments.get('a-1').units).toBe(100);

        // Two-way lookups build the index in one pass
        for (let t = 0; t < 8; t++) {
            expect(assignments.getTaskAssignments(t)).toHaveLength(8);
            expect(assignments.getTaskAssignments(String(t))).toHaveLength(8)
        }
        expect(assignments.getResourceAssignments('ada')).toHaveLength(32);
        expect(assignments.getResourceAssignments(2)).toHaveLength(32);
        expect(assignments.getTaskAssignments(null)).toEqual([]);
        expect(assignments.getResourceAssignments(undefined)).toEqual([]);
        expect(visits).toBe(assignmentCount);

        // Caller mutations on returned arrays must not corrupt cached buckets
        const slice = assignments.getTaskAssignments(0);
        slice.pop();
        expect(assignments.getTaskAssignments(0)).toHaveLength(8);

        // Direct record field mutations invalidate index via write epoch
        assignments.get('a-0').resourceId = 2;
        expect(assignments.getResourceAssignments('ada')).toHaveLength(31);
        expect(assignments.getResourceAssignments(2)).toHaveLength(33);

        assignments.get('a-0').taskId = 99;
        expect(assignments.getTaskAssignments(0)).toHaveLength(7);
        expect(assignments.getTaskAssignments(99).map(r => r.id)).toEqual(['a-0']);

        // updateRows invalidates index cleanly
        assignments.updateRows([{key: 'a-0', values: {taskId: 0, resourceId: 'ada'}}]);
        expect(assignments.getTaskAssignments(0)).toHaveLength(8);
        expect(assignments.getResourceAssignments('ada')).toHaveLength(32);

        // Filtered store + removeTaskAssignments removes both visible and hidden rows
        assignments.filters = [{property: 'resourceId', value: 'ada'}];
        expect(assignments.getTaskAssignments(1)).toHaveLength(4);
        const removed = assignments.removeTaskAssignments([1]);
        expect(removed).toHaveLength(8);
        assignments.clearFilters();
        expect(assignments.getTaskAssignments(1)).toEqual([]);
        expect(assignments.getCount()).toBe(assignmentCount - 8);

        // Filtered setTaskAssignments reconciles against allItems without duplicating hidden assignments
        const hiddenEli = assignments.getTaskAssignments(0).find(r => r.resourceId === 2),
              hiddenAda = assignments.getTaskAssignments(0).filter(r => r.resourceId === 'ada');
        expect(hiddenEli).toBeTruthy();
        expect(hiddenAda.length).toBeGreaterThan(0);

        assignments.filters = [{property: 'resourceId', value: 'ada'}];
        assignments.setTaskAssignments(0, {resourceIds: [2]});
        assignments.clearFilters();
        expect(assignments.getTaskAssignments(0).map(r => r.resourceId)).toEqual([2]);
        expect(assignments.getTaskAssignments(0)).toContain(hiddenEli)
    } finally {
        assignments.destroy();
        resources.destroy()
    }
});

test('Gantt resolves assignments both ways, honors implicit resourceId fallback, and removes assignments when a task is removed (AC-1)', () => {
    const borrowedResources   = Neo.create(Store, {model: {fields: [{name: 'id'}, {name: 'name'}]}, data: [{id: 'ada', name: 'Ada'}, {id: 'eli', name: 'Eli'}]}),
          borrowedAssignments = Neo.create(AssignmentStore, {
              data: [
                  {id: 'a1',  taskId: 'design',       resourceId: 'ada', units: 50},
                  {id: 'a2',  taskId: 'design',       resourceId: 'eli', units: 100},
                  {id: 'a3',  taskId: 'review',       resourceId: 'eli', units: 75},
                  {id: 'ext', taskId: 'outside-task', resourceId: 'ada', units: 100}
              ]
          });

    const gantt = Neo.create(Gantt, {
        appName,
        barDraggable   : false,
        assignmentStore: borrowedAssignments,
        resourceStore  : borrowedResources,
        dependencyStore: {data: []},
        store          : {
            data: [
                {id: 'phase',   title: 'Phase 1',     isLeaf: false, collapsed: false, startDate: '2026-11-09T08:00Z', endDate: '2026-11-12T17:00Z'},
                {id: 'design',  title: 'Design UI',   parentId: 'phase', isLeaf: true,  startDate: '2026-11-09T08:00Z', endDate: '2026-11-10T17:00Z'},
                {id: 'review',  title: 'Review UI',   parentId: 'phase', isLeaf: true,  startDate: '2026-11-10T08:00Z', endDate: '2026-11-11T17:00Z'},
                {id: 'implicit', title: 'Legacy Task', parentId: null,   isLeaf: true,  resourceId: 'ada', startDate: '2026-11-11T08:00Z', endDate: '2026-11-12T17:00Z'}
            ]
        },
        timeAxis: {start: '2026-11-09', end: '2026-11-13'}
    });

    try {
        // Explicit two-way lookup + single resourceId fallback without duplicate entries
        expect(gantt.getTaskAssignments('design').map(a => a.resourceId)).toEqual(['ada', 'eli']);
        expect(gantt.getTaskAssignments('implicit')).toEqual([{taskId: 'implicit', resourceId: 'ada', units: 100}]);
        expect(gantt.getResourceAssignments('ada').map(a => a.taskId)).toEqual(['design', 'outside-task', 'implicit']);
        expect(gantt.getResourceAssignments('eli').map(a => a.taskId)).toEqual(['design', 'review']);

        // Collapsing a parent must NOT remove descendant assignments
        gantt.store.collapse('phase');
        expect(borrowedAssignments.getTaskAssignments('design')).toHaveLength(2);
        expect(borrowedAssignments.getTaskAssignments('review')).toHaveLength(1);

        // Removing a task removes its assignments while preserving external tasks in a shared assignmentStore
        gantt.store.remove('implicit');
        expect(gantt.getResourceAssignments('ada').map(a => a.taskId)).toEqual(['design', 'outside-task']);

        // Removing a collapsed parent removes its descendants' assignments too, without touching outside-task
        gantt.store.remove('phase');
        expect(borrowedAssignments.getCount()).toBe(1);
        expect(borrowedAssignments.getTaskAssignments('outside-task').map(a => a.id)).toEqual(['ext']);
        expect(gantt.getTaskAssignments('design')).toEqual([]);
        expect(gantt.getResourceAssignments('eli')).toEqual([]);

        // Re-adding and clearing the task store also leaves outside-task intact
        gantt.store.add({id: 'temp', title: 'Temp', isLeaf: true, startDate: '2026-11-11T08:00Z', endDate: '2026-11-12T17:00Z'});
        gantt.setTaskAssignments('temp', ['eli']);
        expect(borrowedAssignments.getTaskAssignments('temp')).toHaveLength(1);
        gantt.store.clear();
        expect(borrowedAssignments.getTaskAssignments('temp')).toEqual([]);
        expect(borrowedAssignments.getTaskAssignments('outside-task').map(a => a.id)).toEqual(['ext']);

        // Owned stores created from config objects are destroyed on replacement/teardown; borrowed instances survive
        gantt.set({
            assignmentStore: {data: [{id: 'owned-a', taskId: 'x', resourceId: 'y'}]},
            resourceStore  : {data: [{id: 'y', name: 'Yara'}]}
        });
        const ownedAssignments = gantt.assignmentStore,
              ownedResources   = gantt.resourceStore;

        expect(ownedAssignments).toBeInstanceOf(AssignmentStore);
        expect(ownedResources).toBeInstanceOf(ResourceStore);

        gantt.destroy();

        expect(ownedAssignments.isDestroyed).toBe(true);
        expect(ownedResources.isDestroyed).toBe(true);
        expect(borrowedAssignments.isDestroyed).toBeFalsy();
        expect(borrowedResources.isDestroyed).toBeFalsy()
    } finally {
        !gantt.isDestroyed && gantt.destroy();
        borrowedAssignments.destroy();
        borrowedResources.destroy()
    }
});

test('assignedResources column and task editor show and update multi-resource assignments (AC-2)', () => {
    const gantt = Neo.create(Gantt, {
        appName,
        barDraggable : false,
        resourceStore: {
            data: [
                {id: 'ada',  name: 'Ada'},
                {id: 'eli',  name: 'Eli'},
                {id: 'noor', name: 'Noor'}
            ]
        },
        assignmentStore: {
            data: [
                {id: 'a1', taskId: 'build', resourceId: 'ada', units: 50},
                {id: 'a2', taskId: 'build', resourceId: 'eli', units: 100}
            ]
        },
        dependencyStore: {data: []},
        store          : {
            data: [
                {id: 'build', title: 'Build widget', isLeaf: true, startDate: '2026-11-09T08:00Z', endDate: '2026-11-10T17:00Z'},
                {id: 'solo',  title: 'Solo task',    isLeaf: true, resourceId: 'noor', startDate: '2026-11-10T08:00Z', endDate: '2026-11-11T17:00Z'}
            ]
        },
        taskColumns: [
            {type: 'tree', dataField: 'title', text: 'Task', width: 200, locked: 'start'},
            {type: 'assignedResources', text: 'Resources', width: 180, locked: 'start'}
        ],
        timeAxis: {start: '2026-11-09', end: '2026-11-13'}
    });

    try {
        const column      = gantt.columns.get('assignedResources'),
              cellTextFor = taskId => {
                  let row  = gantt.bodyStart.getRow(gantt.store.get(taskId)),
                      cell = row?.vdom?.cn?.find(node => node.data?.field === 'assignedResources');
                  return cell?.html ?? ''
              };
        expect(column).toBeInstanceOf(AssignedResources);

        // Render initial locked-start grid rows so AC-2 asserts real rendered cell VDOM output
        gantt.bodyStart.columnPositions.add([
            {dataField: 'title',             width: 200, x: 0},
            {dataField: 'assignedResources', width: 180, x: 200}
        ]);
        gantt.bodyStart.set({availableWidth: 380, containerWidth: 380});
        gantt.bodyStart.updateMountedAndVisibleColumns(false, true);
        gantt.body.containerWidth  = 800;
        gantt.view.availableHeight = 300;
        gantt.repaintCells();

        expect(cellTextFor('build')).toBe('Ada (50%), Eli');
        expect(cellTextFor('solo')).toBe('Noor');
        expect(gantt.getCellValues({mode: 'export'})).toEqual([
            ['Build widget', 'Ada (50%), Eli', null],
            ['Solo task',    'Noor',           null]
        ]);

        // Editor uses resourceStore options (not task store records) and displays both assignments as chips
        const editor      = gantt.openTaskEditor('build'),
              resField    = editor.getField('resourceId'),
              assignField = editor.getField('assignments');

        expect(editor.shouldShowResourceField()).toBe(true);
        expect(editor.shouldShowAssignmentField()).toBe(true);
        expect(resField.hidden).toBe(true);
        expect(assignField.hidden).toBe(false);
        expect(assignField.store.items.map(r => r.name)).toEqual(['Ada', 'Eli', 'Noor']);
        expect(assignField.getSubmitValue()).toEqual(['ada', 'eli']);
        expect(assignField.valueList.items.map(chip => chip.text)).toEqual(['Ada', 'Eli']);

        // Updating assignments via the editor repaints the rendered grid cell, preserving Ada's 50 units
        editor.setFieldValue('assignments', ['ada', 'noor']);
        const saved = editor.save();
        expect(saved).toBeTruthy();
        expect(saved.assignments.map(a => [a.resourceId, a.units])).toEqual([['ada', 50], ['noor', 100]]);
        expect(cellTextFor('build')).toBe('Ada (50%), Noor');

        // Renaming a resource repaints the rendered grid cell via afterSetResourceStore -> repaintCells()
        gantt.resourceStore.get('ada').name = 'Ada L.';
        expect(cellTextFor('build')).toBe('Ada L. (50%), Noor');

        // Batch updateRows triggers repaintCells once rather than once per row
        let   repaints    = 0;
        const origRepaint = gantt.repaintCells.bind(gantt);
        gantt.repaintCells   = () => { repaints++; return origRepaint() };
        try {
            gantt.resourceStore.updateRows([
                {key: 'ada',  values: {name: 'Ada Lovelace'}},
                {key: 'noor', values: {name: 'Noor A.'}}
            ]);
            expect(repaints).toBe(1);
            expect(cellTextFor('build')).toBe('Ada Lovelace (50%), Noor A.')
        } finally {
            gantt.repaintCells = origRepaint
        }

        // Refusing an editor edit (invalid range or null moveTask result) must return false and leave assignments untouched
        gantt.openTaskEditor('build');
        editor.setFieldValue('assignments', ['eli']);
        editor.getField('endDate').value = '2026-11-08';
        expect(editor.save()).toBe(false);
        expect(gantt.getTaskAssignments('build').map(a => a.resourceId)).toEqual(['ada', 'noor']);
        expect(gantt.commitTimelineEdit(gantt.store.get('build'), {endDate: 'not-a-date', assignments: ['eli']})).toBe(false);
        expect(gantt.getTaskAssignments('build').map(a => a.resourceId)).toEqual(['ada', 'noor']);

        // Re-opening solo task with implicit resourceId populates the chip selector, and clearing repaints empty cell
        gantt.openTaskEditor('solo');
        expect(assignField.getSubmitValue()).toEqual(['noor']);
        editor.setFieldValue('assignments', []);
        editor.save();
        expect(gantt.getTaskAssignments('solo')).toEqual([]);
        expect(gantt.store.get('solo').resourceId).toBeNull();
        expect(cellTextFor('solo')).toBe('')
    } finally {
        gantt.destroy()
    }
});

test('Gantt keeps resource field hidden without stores and supports single-resource resourceStore mode', () => {
    const plainGantt = Neo.create(Gantt, {
        appName,
        barDraggable: false,
        store       : {data: [{id: 't1', title: 'Task 1', isLeaf: true, startDate: '2026-11-09T08:00Z', endDate: '2026-11-10T17:00Z'}]},
        timeAxis    : {start: '2026-11-09', end: '2026-11-11'}
    });

    const singleResGantt = Neo.create(Gantt, {
        appName,
        barDraggable : false,
        resourceStore: {data: [{id: 7, name: 'Seven'}, {id: 8, name: 'Eight'}]},
        store        : {data: [{id: 't1', title: 'Task 1', isLeaf: true, resourceId: '7', startDate: '2026-11-09T08:00Z', endDate: '2026-11-10T17:00Z'}]},
        timeAxis     : {start: '2026-11-09', end: '2026-11-11'}
    });

    try {
        const plainEditor = plainGantt.openTaskEditor('t1');
        expect(plainEditor.getField('resourceId').hidden).toBe(true);
        expect(plainEditor.getField('assignments').hidden).toBe(true);

        const singleEditor = singleResGantt.openTaskEditor('t1'),
              resField     = singleEditor.getField('resourceId'),
              assignField  = singleEditor.getField('assignments');

        expect(resField.hidden).toBe(false);
        expect(assignField.hidden).toBe(true);
        expect(resField.options).toEqual([{id: 7, name: 'Seven'}, {id: 8, name: 'Eight'}]);
        expect(resField.value).toBe(7);

        singleEditor.setFieldValue('resourceId', 8);
        singleEditor.save();
        expect(singleResGantt.store.get('t1').resourceId).toBe(8)
    } finally {
        plainGantt.destroy();
        singleResGantt.destroy()
    }
});
