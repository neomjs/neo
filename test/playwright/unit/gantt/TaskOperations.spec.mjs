import {setup} from '../../setup.mjs';

const appName = 'GanttTaskOperationsTest';

setup({
    neoConfig: {allowVdomUpdatesInTests: true, unitTestMode: true, useDomApiRenderer: true, useVdomWorker: false},
    appConfig: {name: appName, vnodeInitialising: false}
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import DependencyStore from '../../../../src/gantt/DependencyStore.mjs';
import GanttContainer  from '../../../../src/gantt/Container.mjs';
import TaskContextMenu from '../../../../src/gantt/TaskContextMenu.mjs';
import TaskStore       from '../../../../src/gantt/TaskStore.mjs';
import TreeModel       from '../../../../src/data/TreeModel.mjs';
import TreeStore       from '../../../../src/data/TreeStore.mjs';

const day = n => `2026-11-${String(n).padStart(2, '0')}T00:00:00Z`;

class TaskOpsTreeModel extends TreeModel {
    static config = {
        className: 'Neo.tests.gantt.TaskOpsTreeModel',
        fields   : [
            {name: 'id',   type: 'String'},
            {name: 'name', type: 'String'}
        ]
    }
}
Neo.setupClass(TaskOpsTreeModel);

class NumericTaskOpsTreeModel extends TreeModel {
    static config = {
        className: 'Neo.tests.gantt.NumericTaskOpsTreeModel',
        fields   : [
            {name: 'id',       type: 'Number'},
            {name: 'parentId', type: 'Number', nullable: true},
            {name: 'name',     type: 'String'}
        ]
    }
}
Neo.setupClass(NumericTaskOpsTreeModel);

test.describe('Neo.gantt.TaskOperations & TaskContextMenu', () => {
    let owned;

    const createChart = ({deps=[], rollupParents=true, tasks=[], ...config}={}) => {
        let store = Neo.create(TaskStore, {
                data: tasks,
                rollupParents
            }),
            dependencyStore = Neo.create(DependencyStore, {
                data: deps
            }),
            gantt = Neo.create(GanttContainer, {
                appName,
                dependencyStore,
                store,
                timeAxis: {
                    end        : '2026-12-01',
                    snapMinutes: 1440,
                    start      : '2026-11-01',
                    tickUnit   : 'day',
                    timeZone   : 'UTC'
                },
                ...config
            });

        owned.push(store, dependencyStore, gantt);
        return {dependencyStore, gantt, store}
    };

    test.beforeEach(() => {
        owned = [];
        Neo.ns('Neo.main.addon.DragDrop', true);
        Neo.main.addon.DragDrop = {setConfigs: async () => ({})}
    });

    test.afterEach(() => {
        owned.reverse().forEach(item => {
            if (!item.isDestroyed) item.destroy()
        })
    });

    test('TreeStore insertNode/moveNode manage sibling order, subtree depth, cycles, and keep folder isLeaf decoupled', () => {
        const store = Neo.create(TreeStore, {
            model: TaskOpsTreeModel,
            data : [
                {id: 'a', name: 'A', parentId: null, isLeaf: false, collapsed: false},
                {id: 'a1', name: 'A1', parentId: 'a', isLeaf: true},
                {id: 'b', name: 'B', parentId: null, isLeaf: false, collapsed: false},
                {id: 'b1', name: 'B1', parentId: 'b', isLeaf: true}
            ]
        });
        owned.push(store);

        // insertNode with afterId places sibling immediately after anchor
        const inserted = store.insertNode({id: 'a2', name: 'A2', isLeaf: true}, {parentId: 'a', afterId: 'a1'});
        expect(inserted.parentId).toBe('a');
        expect(store.getChildren('a').map(r => r.id)).toEqual(['a1', 'a2']);

        // Cycle moves (into self or descendant) are refused
        expect(store.moveNode({nodeOrKey: 'b', targetParentId: 'b'})).toBeNull();
        expect(store.moveNode({nodeOrKey: 'b', targetParentId: 'b1'})).toBeNull();
        expect(store.moveNode({nodeOrKey: 'b', targetParentId: 'missing-parent'})).toBeNull();

        // Moving subtree b (with child b1) under a updates depths recursively
        const moved = store.moveNode({nodeOrKey: 'b', options: {afterId: 'a1'}, targetParentId: 'a'});
        expect(moved.parentId).toBe('a');
        expect(moved.depth).toBe(1);
        expect(store.get('b1').depth).toBe(2);
        expect(store.getChildren('a').map(r => r.id)).toEqual(['a1', 'b', 'a2']);

        // Plain TreeStore preserves empty-folder isLeaf decoupling when last child leaves
        store.moveNode({nodeOrKey: 'b1', targetParentId: 'root'});
        expect(store.get('b').childCount).toBe(0);
        expect(store.get('b').isLeaf).toBe(false)
    });

    test('indent and outdent re-parent tasks, re-derive both parents, and reset isLeaf when last child leaves (AC-1)', () => {
        const {gantt, store} = createChart({
            tasks: [
                {id: 'p1', title: 'Phase 1', parentId: null, isLeaf: false, collapsed: false},
                {id: 't1', title: 'Task 1',  parentId: 'p1', isLeaf: true, startDate: day(2), endDate: day(5),  percentDone: 100},
                {id: 't2', title: 'Task 2',  parentId: 'p1', isLeaf: true, startDate: day(6), endDate: day(10), percentDone: 0},
                {id: 'p2', title: 'Phase 2', parentId: null, isLeaf: false, collapsed: false},
                {id: 't3', title: 'Task 3',  parentId: 'p2', isLeaf: true, startDate: day(12), endDate: day(15), percentDone: 50}
            ]
        });

        // First child cannot indent; root cannot outdent
        expect(gantt.canIndentTask('t1')).toBe(false);
        expect(gantt.indentTask('t1').status).toBe('refused');
        expect(gantt.canOutdentTask('p1')).toBe(false);
        expect(gantt.outdentTask('p1').status).toBe('refused');

        // Indent t2 under t1 (previously a leaf): t1 becomes summary, expands, and derives dates from t2
        const indentReceipt = gantt.indentTask('t2');
        expect(indentReceipt.status).toBe('committed');
        expect(store.get('t2').parentId).toBe('t1');
        expect(store.get('t2').depth).toBe(2);
        expect(store.get('t1').isLeaf).toBe(false);
        expect(store.get('t1').collapsed).toBe(false);
        expect(store.get('t1').startDate.toISOString()).toBe('2026-11-06T00:00:00.000Z');
        expect(store.get('t1').endDate.toISOString()).toBe('2026-11-10T00:00:00.000Z');
        expect(store.get('p1').startDate.toISOString()).toBe('2026-11-06T00:00:00.000Z');
        expect(store.get('p1').endDate.toISOString()).toBe('2026-11-10T00:00:00.000Z');

        // Outdent t2 back under p1: t1 loses its last child and resets isLeaf = true
        const outdentReceipt = gantt.outdentTask('t2');
        expect(outdentReceipt.status).toBe('committed');
        expect(store.get('t2').parentId).toBe('p1');
        expect(store.get('t2').depth).toBe(1);
        expect(store.get('t1').isLeaf).toBe(true);
        expect(store.get('p1').startDate.toISOString()).toBe('2026-11-06T00:00:00.000Z');
        expect(store.get('p1').endDate.toISOString()).toBe('2026-11-10T00:00:00.000Z');

        // Outdent sole child t3 out of p2: p2 resets isLeaf = true and t3 lands after p2 at root
        const soleOutdent = gantt.outdentTask('t3');
        expect(soleOutdent.status).toBe('committed');
        expect(store.get('t3').parentId).toBeNull();
        expect(store.get('p2').isLeaf).toBe(true);
        expect(store.getChildren('root').map(r => r.id)).toEqual(['p1', 'p2', 't3']);

        // Booking store reflects p2 becoming a structural leaf again
        expect(store.getBookingStore().get('p2')).toBeTruthy()
    });

    test('deleteTask removes the full subtree, orphaned and filtered links, and resets empty parent isLeaf (AC-1)', () => {
        const {dependencyStore, gantt, store} = createChart({
            tasks: [
                {id: 'p1', title: 'Phase 1', parentId: null, isLeaf: false, collapsed: false},
                {id: 't1', title: 'Task 1',  parentId: 'p1', isLeaf: false, collapsed: false},
                {id: 't1a', title: 'Sub A',  parentId: 't1', isLeaf: true, startDate: day(2), endDate: day(4)},
                {id: 't2', title: 'Task 2',  parentId: null, isLeaf: true, startDate: day(5), endDate: day(8)}
            ],
            deps: [
                {id: 'd1', fromId: 't1a', toId: 't2'},
                {id: 'd2', fromId: 'p1',  toId: 't2'}
            ]
        });

        gantt.selectedDependencyIds = ['d1'];

        const receipt = gantt.deleteTask('t1');
        expect(receipt.status).toBe('committed');
        expect(receipt.removedTasks.map(r => r.id)).toEqual(['t1', 't1a']);
        expect(receipt.removedDependencies.map(d => d.id)).toEqual(['d1']);

        expect(store.get('t1')).toBeNull();
        expect(store.get('t1a')).toBeNull();
        expect(store.get('p1').isLeaf).toBe(true);
        expect(dependencyStore.get('d1')).toBeNull();
        expect(dependencyStore.get('d2')).toBeTruthy();
        expect(gantt.selectedDependencyIds).toEqual([])
    });

    test('convertTaskToMilestone collapses dates in one call, expands back, and refuses summary tasks (AC-1, AC-2)', () => {
        const {gantt, store} = createChart({
            tasks: [
                {id: 'p1', title: 'Phase', parentId: null, isLeaf: false, collapsed: false},
                {id: 'a',  title: 'A',     parentId: 'p1', isLeaf: true, startDate: day(2), endDate: day(6), duration: 4, durationUnit: 'day'},
                {id: 'b',  title: 'B',     parentId: null, isLeaf: true, startDate: day(6), endDate: day(9), duration: 3, durationUnit: 'day'}
            ],
            deps: [
                {id: 'ab', fromId: 'a', toId: 'b'}
            ]
        });

        // Summary task refused
        expect(gantt.canConvertToMilestone('p1')).toBe(false);
        expect(gantt.convertTaskToMilestone({milestone: true, taskIdOrRecord: 'p1'}).status).toBe('refused');

        // Convert to milestone in one call: endDate collapses onto startDate, duration -> 0, successor b cascades earlier
        const toMilestone = gantt.convertTaskToMilestone({milestone: true, taskIdOrRecord: 'a'});
        expect(toMilestone.status).toBe('committed');
        expect(store.get('a').milestone).toBe(true);
        expect(store.get('a').startDate.toISOString()).toBe('2026-11-02T00:00:00.000Z');
        expect(store.get('a').endDate.toISOString()).toBe('2026-11-02T00:00:00.000Z');
        expect(store.get('a').duration).toBe(0);
        expect(store.get('b').startDate.toISOString()).toBe('2026-11-02T00:00:00.000Z');
        expect(store.get('b').endDate.toISOString()).toBe('2026-11-05T00:00:00.000Z');

        // Convert milestone back to task in one call: restores positive span and pushes successor b later
        const toTask = gantt.convertTaskToMilestone({milestone: false, taskIdOrRecord: 'a'});
        expect(toTask.status).toBe('committed');
        expect(store.get('a').milestone).toBe(false);
        expect(store.get('a').endDate.getTime()).toBeGreaterThan(store.get('a').startDate.getTime());
        expect(store.get('b').startDate.toISOString()).toBe(store.get('a').endDate.toISOString())
    });

    test('moveTask with fields.milestone collapses dates in one call directly', () => {
        const {gantt, store} = createChart({
            rollupParents: false,
            tasks        : [
                {id: 'a', title: 'A', parentId: null, isLeaf: true, startDate: day(3), endDate: day(7)}
            ]
        });

        const result = gantt.moveTask('a', {fields: {milestone: true}});
        expect(result.updates.milestone).toBe(true);
        expect(store.get('a').endDate.toISOString()).toBe('2026-11-03T00:00:00.000Z')
    });

    test('add, delete, indent, and outdent cascade downstream dependencies when derived parent dates move (AC-2)', () => {
        const {gantt, store} = createChart({
            tasks: [
                {id: 'p1', title: 'Phase 1', parentId: null, isLeaf: false, collapsed: false},
                {id: 't1', title: 'T1',      parentId: 'p1', isLeaf: true, startDate: day(2),  endDate: day(5)},
                {id: 't2', title: 'T2',      parentId: 'p1', isLeaf: true, startDate: day(5),  endDate: day(8)},
                {id: 's1', title: 'Succ',    parentId: null, isLeaf: true, startDate: day(8),  endDate: day(10)}
            ],
            deps: [
                {id: 'p1-s1', fromId: 'p1', toId: 's1'}
            ]
        });

        const events = [];
        gantt.on('taskChange', e => events.push(e));

        // 1. addTask extending p1 pushes s1 later
        const added = gantt.addTask({id: 't3', title: 'T3', parentId: 'p1', startDate: day(8), endDate: day(12)});
        expect(added.status).toBe('committed');
        expect(store.get('p1').endDate.toISOString()).toBe('2026-11-12T00:00:00.000Z');
        expect(store.get('s1').startDate.toISOString()).toBe('2026-11-12T00:00:00.000Z');
        expect(store.get('s1').endDate.toISOString()).toBe('2026-11-14T00:00:00.000Z');
        expect(added.cascaded.some(c => c.record.id === 's1')).toBe(true);

        // 2. outdentTask removing latest child t3 from p1 pulls p1 and s1 back earlier
        const outdented = gantt.outdentTask('t3');
        expect(outdented.status).toBe('committed');
        expect(store.get('p1').endDate.toISOString()).toBe('2026-11-08T00:00:00.000Z');
        expect(store.get('s1').startDate.toISOString()).toBe('2026-11-08T00:00:00.000Z');

        // 3. indentTask putting t3 back under p1 pushes p1 and s1 out again
        const indented = gantt.indentTask('t3');
        expect(indented.status).toBe('committed');
        expect(store.get('t3').parentId).toBe('p1');
        expect(store.get('p1').endDate.toISOString()).toBe('2026-11-12T00:00:00.000Z');
        expect(store.get('s1').startDate.toISOString()).toBe('2026-11-12T00:00:00.000Z');

        // 4. deleteTask removing t3 pulls p1 and s1 back to day 8
        const deleted = gantt.deleteTask('t3');
        expect(deleted.status).toBe('committed');
        expect(store.get('p1').endDate.toISOString()).toBe('2026-11-08T00:00:00.000Z');
        expect(store.get('s1').startDate.toISOString()).toBe('2026-11-08T00:00:00.000Z');
        expect(events.map(e => e.action)).toEqual(['add', 'outdent', 'indent', 'delete'])
    });

    test('TaskContextMenu projects labels, disabled states, custom actions, keyboard open, and focus return (AC-4)', () => {
        const focusCalls = [];

        const {gantt, store} = createChart({
            labels: {
                indentTask : 'Nest under previous',
                outdentTask: 'Promote level'
            },
            tasks: [
                {id: 'p1', title: 'Phase 1', parentId: null, isLeaf: false, collapsed: false},
                {id: 't1', title: 'Task 1',  parentId: 'p1', isLeaf: true, startDate: day(2), endDate: day(4)},
                {id: 't2', title: 'Task 2',  parentId: 'p1', isLeaf: true, startDate: day(5), endDate: day(7), milestone: false}
            ]
        });

        gantt.focus = (...args) => focusCalls.push(args);

        // Open on root summary task p1 via Shift+F10 on its bar
        const handled = gantt.onBarKeyDown({
            key     : 'F10',
            path    : [{cls: ['neo-timeline-bar'], data: {eventId: 'p1'}, id: 'bar-p1'}],
            shiftKey: true
        });
        expect(handled).toBeUndefined();

        const menu = gantt.taskContextMenuInstance;
        expect(menu).toBeInstanceOf(TaskContextMenu);
        menu.alignTo = async () => {};
        menu.mounted = true;

        const itemsByKey = () => Object.fromEntries(
            menu.store.items
                .filter(item => !item.separator)
                .map(item => [item.id.split('-action-')[1], item])
        );

        let items = itemsByKey();
        expect(items.indent.text).toBe('Nest under previous');
        expect(items.outdent.text).toBe('Promote level');
        expect(items.indent.disabled).toBe(true);
        expect(items.outdent.disabled).toBe(true);
        expect(items.toggleMilestone.disabled).toBe(true);

        // Escape returns focus to the invoking bar node id
        menu.containsFocus = true;
        menu.onKeyDownEscape({});
        expect(focusCalls.at(-1)[0]).toEqual({id: 'bar-p1', modality: 'keyboard', preventScroll: true, restoreFrom: menu.id});

        // Open on t2 via ContextMenu key: indent, outdent, and toggleMilestone are enabled
        gantt.onBarKeyDown({
            key : 'ContextMenu',
            path: [{cls: ['neo-timeline-bar'], data: {eventId: 't2'}, id: 'bar-t2'}]
        });
        menu.mounted = true;

        items = itemsByKey();
        expect(items.indent.disabled).toBe(false);
        expect(items.outdent.disabled).toBe(false);
        expect(items.toggleMilestone.disabled).toBe(false);
        expect(items.toggleMilestone.text).toBe('Convert to milestone');

        // Invoking toggleMilestone converts t2 and returns focus to bar-t2
        menu.containsFocus = true;
        menu.onKeyDownEnter(menu.getItemId(items.toggleMilestone.id));
        expect(store.get('t2').milestone).toBe(true);
        expect(focusCalls.at(-1)[0]).toMatchObject({id: 'bar-t2'});

        // Reopening on milestone t2 switches label to Convert to task
        gantt.openTaskContextMenu('t2', {x: 100, y: 120});
        items = itemsByKey();
        expect(items.toggleMilestone.text).toBe('Convert to task');

        // Disabling taskContextMenu tears down the menu and refuses openTaskContextMenu
        gantt.taskContextMenu = false;
        expect(gantt.taskContextMenuInstance).toBeNull();
        expect(gantt.openTaskContextMenu('t2', {x: 10, y: 10})).toBeNull()
    });

    test('supports custom actions overrides and GridBody rowContextMenu dispatch', () => {
        const calls = [];

        const {gantt} = createChart({
            taskContextMenu: {
                actions: {
                    deleteTask: null,
                    inspect   : {
                        text   : 'Inspect task',
                        weight : 5,
                        handler: ({task}) => calls.push(task.id)
                    }
                }
            },
            tasks: [
                {id: 'a', title: 'Alpha', parentId: null, isLeaf: true, startDate: day(2), endDate: day(5)}
            ]
        });

        gantt.body.onRowContextMenu({
            clientX      : 80,
            clientY      : 90,
            currentTarget: 'row-a',
            path         : [{cls: ['neo-grid-row'], data: {recordId: 'a'}, id: 'row-a'}]
        });

        const menu = gantt.taskContextMenuInstance;
        expect(menu).toBeInstanceOf(TaskContextMenu);
        menu.alignTo = async () => {};
        menu.mounted = true;

        const keys = menu.store.items.filter(item => !item.separator).map(item => item.id.split('-action-')[1]);
        expect(keys[0]).toBe('inspect');
        expect(keys).not.toContain('deleteTask');

        const inspectItem = menu.store.items[0];
        menu.onKeyDownEnter(menu.getItemId(inspectItem.id));
        expect(calls).toEqual(['a'])
    });

    test('insertNode and addTask reject already-present keys without mutating record identity, subtree, or links', () => {
        const tree = Neo.create(TreeStore, {
            model: TaskOpsTreeModel,
            data : [
                {id: 'a', name: 'Original A', parentId: null, isLeaf: false, collapsed: false},
                {id: 'a1', name: 'Child A1', parentId: 'a', isLeaf: true}
            ]
        });
        owned.push(tree);

        const origNode = tree.get('a');
        expect(tree.insertNode({id: 'a', name: 'Replacement A', isLeaf: true})).toBeNull();
        expect(tree.get('a')).toBe(origNode);
        expect(tree.get('a').name).toBe('Original A');
        expect(tree.getRawChildren('a').map(n => tree.getKey(n))).toEqual(['a1']);

        const {dependencyStore, gantt, store} = createChart({
            tasks: [
                {id: 'a', title: 'Original', parentId: null, isLeaf: false, collapsed: false},
                {id: 'a1', title: 'Subtask', parentId: 'a', isLeaf: true, startDate: day(2), endDate: day(5)},
                {id: 'b', title: 'Follow-up', parentId: null, isLeaf: true, startDate: day(5), endDate: day(8)}
            ],
            deps: [
                {id: 'ab', fromId: 'a', toId: 'b'}
            ]
        });

        const origTask = store.get('a'),
              refused  = gantt.addTask({id: 'a', title: 'Replacement', startDate: day(10), endDate: day(12)});

        expect(refused).toEqual({status: 'refused', reason: 'duplicate-task'});
        expect(store.getCount()).toBe(3);
        expect(store.get('a')).toBe(origTask);
        expect(store.get('a').title).toBe('Original');
        expect(store.getRawChildren('a').map(n => store.getKey(n))).toEqual(['a1']);
        expect(dependencyStore.getCount()).toBe(1);
        expect(dependencyStore.get('ab')).toBeTruthy();

        const committed = gantt.addTask({id: 'c', title: 'Fresh', startDate: day(9), endDate: day(11)});
        expect(committed.status).toBe('committed');
        expect(store.get('c').title).toBe('Fresh')
    });

    test('numeric parent ID 0 stays consistent across record, structural buckets, and visible order', () => {
        const tree = Neo.create(TreeStore, {
            model: NumericTaskOpsTreeModel,
            data : [
                {id: 0, name: 'Root 0', parentId: null, isLeaf: true, collapsed: false},
                {id: 1, name: 'Root 1', parentId: null, isLeaf: true, collapsed: false},
                {id: 2, name: 'Root 2', parentId: null, isLeaf: true, collapsed: false}
            ]
        });
        owned.push(tree);

        const inserted = tree.insertNode({id: 3, name: 'Child 3', isLeaf: true}, {parentId: 0});
        expect(inserted.parentId).toBe(0);
        expect(inserted.depth).toBe(1);
        expect(tree.getRawChildren('root').map(n => tree.getKey(n))).toEqual([0, 1, 2]);
        expect(tree.getRawChildren(0).map(n => tree.getKey(n))).toEqual([3]);
        expect(tree.items.map(r => r.id)).toEqual([0, 3, 1, 2]);

        const movedIn = tree.moveNode({nodeOrKey: 2, targetParentId: 0});
        expect(movedIn.parentId).toBe(0);
        expect(movedIn.depth).toBe(1);
        expect(tree.getRawChildren('root').map(n => tree.getKey(n))).toEqual([0, 1]);
        expect(tree.getRawChildren(0).map(n => tree.getKey(n))).toEqual([3, 2]);
        expect(tree.items.map(r => r.id)).toEqual([0, 3, 2, 1]);

        const movedOut = tree.moveNode({nodeOrKey: 2, options: {afterId: 0}, targetParentId: null});
        expect(movedOut.parentId).toBeNull();
        expect(movedOut.depth).toBe(0);
        expect(tree.getRawChildren(0).map(n => tree.getKey(n))).toEqual([3]);
        expect(tree.getRawChildren('root').map(n => tree.getKey(n))).toEqual([0, 2, 1]);
        expect(tree.items.map(r => r.id)).toEqual([0, 3, 2, 1]);

        const {gantt, store} = createChart({
            tasks: [
                {id: 0, title: 'Zero', parentId: null, isLeaf: true, collapsed: false, startDate: day(2), endDate: day(4)},
                {id: 1, title: 'One',  parentId: null, isLeaf: true, collapsed: false, startDate: day(4), endDate: day(6)},
                {id: 2, title: 'Two',  parentId: null, isLeaf: true, collapsed: false, startDate: day(6), endDate: day(8)}
            ]
        });

        const added = gantt.addTask({id: 3, title: 'Child of Zero', parentId: 0, startDate: day(3), endDate: day(5)});
        expect(added.status).toBe('committed');
        expect(store.get(3).parentId).toBe(0);
        expect(store.get(0).isLeaf).toBe(false);
        expect(store.getRawChildren(0).map(n => store.getKey(n))).toEqual([3]);
        expect(store.getRawChildren('root').map(n => store.getKey(n))).toEqual([0, 1, 2]);
        expect(store.items.map(r => r.id)).toEqual([0, 3, 1, 2]);

        const indented = gantt.indentTask(1);
        expect(indented.status).toBe('committed');
        expect(store.get(1).parentId).toBe(0);
        expect(store.getRawChildren(0).map(n => store.getKey(n))).toEqual([3, 1]);
        expect(store.getRawChildren('root').map(n => store.getKey(n))).toEqual([0, 2]);
        expect(store.items.map(r => r.id)).toEqual([0, 3, 1, 2]);

        expect(gantt.canOutdentTask(1)).toBe(true);
        const outdented = gantt.outdentTask(1);
        expect(outdented.status).toBe('committed');
        expect(store.get(1).parentId).toBeNull();
        expect(store.getRawChildren(0).map(n => store.getKey(n))).toEqual([3]);
        expect(store.getRawChildren('root').map(n => store.getKey(n))).toEqual([0, 1, 2]);
        expect(store.items.map(r => r.id)).toEqual([0, 3, 1, 2]);

        const deleted = gantt.deleteTask(3);
        expect(deleted.status).toBe('committed');
        expect(store.get(0).isLeaf).toBe(true);
        expect(store.getRawChildren(0)).toEqual([])
    });

    test('structural operations refuse when bound schedule describes other stores and succeed locally once unbound', () => {
        const otherStore = Neo.create(TaskStore, {data: []});
        owned.push(otherStore);

        const {dependencyStore, gantt, store} = createChart({
            schedule: {
                dependencyStore: null,
                store          : otherStore,
                unlinkTasks    : () => ({status: 'committed'})
            },
            tasks: [
                {id: 'p1', title: 'Phase 1', parentId: null, isLeaf: false, collapsed: false},
                {id: 'a',  title: 'Task A',  parentId: 'p1', isLeaf: true, startDate: day(2), endDate: day(5)},
                {id: 'b',  title: 'Task B',  parentId: 'p1', isLeaf: true, startDate: day(5), endDate: day(8)}
            ],
            deps: [
                {id: 'ab', fromId: 'a', toId: 'b'}
            ]
        });

        const expectedRefusal = {status: 'refused', message: gantt.labels.refusedStoreMismatch};

        expect(gantt.addTask({id: 'c', title: 'Blocked', parentId: 'p1'})).toEqual(expectedRefusal);
        expect(gantt.indentTask('b')).toEqual(expectedRefusal);
        expect(gantt.outdentTask('a')).toEqual(expectedRefusal);
        expect(gantt.deleteTask('a')).toEqual(expectedRefusal);
        expect(gantt.convertTaskToMilestone({milestone: true, taskIdOrRecord: 'a'})).toEqual(expectedRefusal);

        // Both stores remain completely untouched
        expect(store.getCount()).toBe(3);
        expect(store.get('a').parentId).toBe('p1');
        expect(store.get('b').parentId).toBe('p1');
        expect(store.get('a').milestone).toBeFalsy();
        expect(dependencyStore.getCount()).toBe(1);
        expect(dependencyStore.get('ab')).toBeTruthy();

        // Positive control: local operations commit once no mismatched schedule is bound
        gantt.schedule = null;
        expect(gantt.addTask({id: 'c', title: 'Allowed', parentId: 'p1', startDate: day(8), endDate: day(10)}).status).toBe('committed');
        expect(gantt.indentTask('b').status).toBe('committed');
        expect(gantt.outdentTask('b').status).toBe('committed');
        expect(gantt.deleteTask('a').status).toBe('committed');
        expect(dependencyStore.get('ab')).toBeNull()
    })
});
