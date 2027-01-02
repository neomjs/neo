/**
 * @file test/playwright/unit/grid/TreeStoreBatchRepaint.spec.mjs
 * @summary Verifies that `TreeStore` batch sort/filter operations repaint sibling ARIA attributes
 * (`aria-posinset`, `aria-setsize`) and `Neo.grid.column.Tree` last-child connector state even for sibling
 * rows whose keys are outside `rowsChange.keys` (including rows that remain at the same `rowIndex`), and
 * that `grid.toCsv()` inside a `rowsChange` listener reads the settled filtered + sorted projection on a
 * lazy `TreeStore` without extra record hydration.
 *
 * @see Neo.data.TreeStore#updateSiblingStats
 * @see Neo.grid.Row#updateContent
 * @see Neo.grid.column.Tree#applyRecordConfigs
 * @see Neo.grid.Container#toCsv
 */
import {setup} from '../../setup.mjs';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : 'TreeStoreBatchRepaintTest',
        vnodeInitialising: false
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import GridContainer  from '../../../../src/grid/Container.mjs';
import RecordFactory  from '../../../../src/data/RecordFactory.mjs';
import TreeModel      from '../../../../src/data/TreeModel.mjs';
import TreeStore      from '../../../../src/data/TreeStore.mjs';

import '../../../../src/manager/Instance.mjs';
import '../../../../src/vdom/Helper.mjs';
import '../../../../src/vdom/util/DomApiVnodeCreator.mjs';

const appName = 'TreeStoreBatchRepaintTest';

class BatchRepaintTreeModel extends TreeModel {
    static config = {
        className: 'Test.Unit.Grid.TreeStoreBatchRepaint.BatchRepaintTreeModel',
        fields   : [
            {name: 'active', type: 'Boolean', defaultValue: true},
            {name: 'hours',  type: 'Number',  defaultValue: 0},
            {name: 'id',     type: 'String'},
            {name: 'name',   type: 'String'},
            {name: 'score',  type: 'Integer', defaultValue: 0}
        ]
    }
}

const RepaintModel = Neo.setupClass(BatchRepaintTreeModel);

test.describe('Neo.grid.Container TreeStore batch sibling repaint and CSV export', () => {
    let owned;

    test.beforeEach(() => {
        owned = []
    });

    test.afterEach(() => {
        owned.reverse().forEach(instance => instance.destroy())
    });

    const mountTreeGrid = async ({availableRows, bufferRowRange=0, columns, store}) => {
        const grid = Neo.create(GridContainer, {
            appName,
            bufferColumnRange: 0,
            columns,
            height           : availableRows * 40 + 40,
            rowHeight        : 40,
            store,
            useInternalId    : false,
            view             : {bufferRowRange},
            width            : 400
        });

        owned.push(store, grid);

        await grid.initVnode();
        grid.mounted = true;

        grid.body.columnPositions.clear();
        let x = 0;
        grid.body.columnPositions.add(columns.map(col => {
            const entry = {dataField: col.dataField, width: col.width || 150, x};
            x += entry.width;
            return entry
        }));

        grid.view.availableRows = availableRows;
        grid.body.set({availableWidth: x, containerWidth: x});
        await grid.view.promiseUpdate();

        return grid
    };

    const rowForKey = (grid, key) => grid.body.items.find(row => row.record && grid.store.getKey(row.record) === key);

    test('batch reorder and filter update aria-posinset, aria-setsize, and Tree isLastChild for siblings outside rowsChange.keys', async () => {
        const store = Neo.create(TreeStore, {
            autoInitRecords: false,
            model          : RepaintModel,
            sorters        : [{property: 'score', direction: 'ASC', reapplyOnRecordChange: true}],
            data           : [
                {id: 'p', name: 'Parent', score: 0, active: false, isLeaf: false, collapsed: false},
                {id: 'a', parentId: 'p', name: 'Alpha', score: 1, active: true, isLeaf: true},
                {id: 'b', parentId: 'p', name: 'Beta',  score: 2, active: true, isLeaf: true}
            ]
        });

        await store.ready();
        store.filters = [{property: 'active', value: true, reapplyOnRecordChange: true}];

        const grid = await mountTreeGrid({
            availableRows: 5,
            columns      : [
                {dataField: 'name',  text: 'Name',  type: 'tree', width: 250},
                {dataField: 'score', text: 'Score', width: 100}
            ],
            store
        });

        let rowA = rowForKey(grid, 'a'),
            rowB = rowForKey(grid, 'b');

        expect(rowA.vdom['aria-posinset']).toBe(1);
        expect(rowA.vdom['aria-setsize']).toBe(2);
        expect(rowA.components.name.isLastChild).toBe(false);
        expect(rowB.vdom['aria-posinset']).toBe(2);
        expect(rowB.vdom['aria-setsize']).toBe(2);
        expect(rowB.components.name.isLastChild).toBe(true);

        const unflaggedChanges = [],
              rowsChangedKeys  = [];

        store.on({
            recordChange: data => data.isBatch !== true && unflaggedChanges.push(data.record.id),
            rowsChange  : data => rowsChangedKeys.push(data.keys)
        });

        // Phase 1: Reorder via batch editing only B -> A is NOT in rowsChange.keys
        store.updateRows([{key: 'b', values: {score: 0}}]);
        await grid.view.promiseUpdate();

        expect(unflaggedChanges).toEqual([]);
        expect(rowsChangedKeys.at(-1)).toEqual(['b']);

        rowA = rowForKey(grid, 'a');
        rowB = rowForKey(grid, 'b');

        expect(rowB.rowIndex).toBe(1);
        expect(rowB.vdom['aria-posinset']).toBe(1);
        expect(rowB.vdom['aria-setsize']).toBe(2);
        expect(rowB.components.name.isLastChild).toBe(false);

        expect(rowA.rowIndex).toBe(2);
        expect(rowA.vdom['aria-posinset']).toBe(2);
        expect(rowA.vdom['aria-setsize']).toBe(2);
        expect(rowA.components.name.isLastChild).toBe(true);

        // Phase 2: Filter hides A -> B remains at rowIndex 1 (same record & rowIndex) and is NOT in rowsChange.keys
        store.updateRows([{key: 'a', values: {active: false}}]);
        await grid.view.promiseUpdate();

        expect(unflaggedChanges).toEqual([]);
        expect(rowsChangedKeys.at(-1)).toEqual(['a']);

        rowB = rowForKey(grid, 'b');

        expect(rowB.rowIndex).toBe(1);
        expect(rowB.vdom['aria-posinset']).toBe(1);
        expect(rowB.vdom['aria-setsize']).toBe(1);
        expect(rowB.components.name.isLastChild).toBe(true)
    });

    test('same-rowIndex sibling whose siblingIndex changes during a batch sort still repaints ARIA attributes', async () => {
        const store = Neo.create(TreeStore, {
            autoInitRecords: false,
            model          : RepaintModel,
            sorters        : [{property: 'score', direction: 'ASC', reapplyOnRecordChange: true}],
            data           : [
                {id: 'p1', name: 'P1', score: 1, isLeaf: false, collapsed: false},
                {id: 'c1', parentId: 'p1', name: 'C1', score: 1, isLeaf: true},
                {id: 'p2', name: 'P2', score: 2, isLeaf: true},
                {id: 'p3', name: 'P3', score: 5, isLeaf: true},
                {id: 'p4', name: 'P4', score: 6, isLeaf: true},
                {id: 'p5', name: 'P5', score: 7, isLeaf: true}
            ]
        });

        const grid = await mountTreeGrid({
            availableRows: 8,
            columns      : [
                {dataField: 'name',  text: 'Name',  type: 'tree', width: 250},
                {dataField: 'score', text: 'Score', width: 100}
            ],
            store
        });

        // Initially p3 sits at rowIndex 3 with siblingIndex 3
        let rowP3 = rowForKey(grid, 'p3');
        expect(rowP3.rowIndex).toBe(3);
        expect(rowP3.vdom['aria-posinset']).toBe(3);
        expect(rowP3.vdom['aria-setsize']).toBe(5);

        const unflaggedChanges = [];
        store.on('recordChange', data => data.isBatch !== true && unflaggedChanges.push(data.record.id));

        // Move p1 (2 rows) after p3, and move p4 + p5 (2 rows) before p3 -> p3 stays at rowIndex 3 with siblingIndex 4
        store.updateRows([
            {key: 'p1', values: {score: 10}},
            {key: 'p4', values: {score: 3}},
            {key: 'p5', values: {score: 4}}
        ]);
        await grid.view.promiseUpdate();

        expect(unflaggedChanges).toEqual([]);
        rowP3 = rowForKey(grid, 'p3');
        expect(rowP3.rowIndex).toBe(3);
        expect(rowP3.vdom['aria-posinset']).toBe(4);
        expect(rowP3.vdom['aria-setsize']).toBe(5)
    });

    test('grid.toCsv() inside a rowsChange listener on a lazy TreeStore reads settled order without extra hydration', async () => {
        const allIds = ['p1', 'c1', 'c2', 'c3', 'p2', 'd1', 'd2', 'd3', 'r3'],
              store  = Neo.create(TreeStore, {
                  autoInitRecords: false,
                  model          : RepaintModel,
                  sorters        : [{property: 'hours', direction: 'DESC', reapplyOnRecordChange: true}],
                  data           : [
                      {id: 'p1', name: 'Phase 1', hours: 100, active: false, isLeaf: false, collapsed: false},
                      {id: 'c1', parentId: 'p1', name: 'Task A', hours: 5,  active: true,  isLeaf: true},
                      {id: 'c2', parentId: 'p1', name: 'Task B', hours: 8,  active: true,  isLeaf: true},
                      {id: 'c3', parentId: 'p1', name: 'Task C', hours: 1,  active: false, isLeaf: true},
                      {id: 'p2', name: 'Phase 2', hours: 50,  active: false, isLeaf: false, collapsed: false},
                      {id: 'd1', parentId: 'p2', name: 'Task D', hours: 4,  active: true,  isLeaf: true},
                      {id: 'd2', parentId: 'p2', name: 'Task E', hours: 9,  active: true,  isLeaf: true},
                      {id: 'd3', parentId: 'p2', name: 'Task F', hours: 3,  active: true,  isLeaf: true},
                      {id: 'r3', name: 'Wrap Up', hours: 10, active: true,  isLeaf: true}
                  ]
              });

        await store.ready();
        store.filters = [{property: 'active', value: true, reapplyOnRecordChange: true}];
        expect(store._items.map(item => item.id)).toEqual(['p1', 'c2', 'c1', 'p2', 'd2', 'd1', 'd3', 'r3']);

        // Viewport fits only 2 rows, so the remaining rows stay unmaterialized raw objects
        const grid = await mountTreeGrid({
            availableRows : 2,
            bufferRowRange: 0,
            columns       : [
                {dataField: 'name',  text: 'Task',  type: 'tree', width: 220},
                {dataField: 'hours', text: 'Hours', width: 100}
            ],
            store
        });

        const countHydrated  = () => allIds.filter(id => RecordFactory.isRecord(store.getRow(id))).length,
              beforeHydrated = countHydrated(),
              events         = [];

        expect(beforeHydrated).toBe(2);

        let csvInListener      = null,
            hydratedInListener = null;

        store.on({
            filter      : () => events.push('filter'),
            recordChange: data => data.isBatch !== true && events.push('unflagged'),
            sort        : () => events.push('sort'),
            rowsChange  : () => {
                csvInListener      = grid.toCsv();
                hydratedInListener = countHydrated()
            }
        });

        // Cold hidden row c3 becomes active at 6 hours (below the 2-row viewport) and cold row d3
        // jumps to 17 hours (climbs to top of Phase 2's children, also below the 2-row viewport)
        store.updateRows([
            {key: 'c3', values: {active: true, hours: 6}},
            {key: 'd3', values: {hours: 17}}
        ]);

        expect(events).toEqual(['filter']);
        expect(hydratedInListener).toBe(2);
        expect(countHydrated()).toBe(2);
        expect(csvInListener).toBe([
            'Task,Hours',
            'Phase 1,100',
            'Task B,8',
            'Task C,6',
            'Task A,5',
            'Phase 2,50',
            'Task F,17',
            'Task E,9',
            'Task D,4',
            'Wrap Up,10'
        ].join('\r\n'))
    });

    test('clearing a pooled row slot resets renderedRecordVersion so idle empty slots skip redundant VDOM rebuilds', async () => {
        const store = Neo.create(TreeStore, {
            autoInitRecords: true,
            model          : RepaintModel,
            sorters        : [{property: 'score', direction: 'ASC', reapplyOnRecordChange: true}],
            data           : [
                {id: 'p', name: 'Parent', score: 0, active: false, isLeaf: false, collapsed: false},
                {id: 'a', parentId: 'p', name: 'Alpha', score: 1, active: true, isLeaf: true},
                {id: 'b', parentId: 'p', name: 'Beta',  score: 2, active: true, isLeaf: true}
            ]
        });

        await store.ready();
        store.filters = [{property: 'active', value: true, reapplyOnRecordChange: true}];

        const grid = await mountTreeGrid({
            availableRows: 5,
            columns      : [
                {dataField: 'name',  text: 'Name',  type: 'tree', width: 250},
                {dataField: 'score', text: 'Score', width: 100}
            ],
            store
        });

        const recB = store.get('b'),
              slot = rowForKey(grid, 'b');

        expect(slot.rowIndex).toBe(2);
        expect(slot.renderedRecordVersion).toBe(recB.version);

        // Hide B so row slot 2 transitions from a hydrated record to an empty hidden pool slot
        store.updateRows([{key: 'b', values: {active: false}}]);
        await grid.view.promiseUpdate();

        expect(slot.record).toBe(null);
        expect(slot.vdom.style.display).toBe('none');
        expect(slot.renderedRecordVersion).toBe(null);

        // Re-updating the already-empty slot must short-circuit instead of treating stale renderedRecordVersion as changed
        expect(slot.updateContent({record: null, rowIndex: slot.rowIndex, silent: true})).toBe(false);

        // Bringing B back repaints the slot cleanly with the updated record version and ARIA state
        store.updateRows([{key: 'b', values: {active: true}}]);
        await grid.view.promiseUpdate();

        const repaintedB = rowForKey(grid, 'b');

        expect(repaintedB.rowIndex).toBe(2);
        expect(repaintedB.vdom.style.display).toBe(null);
        expect(repaintedB.renderedRecordVersion).toBe(recB.version);
        expect(repaintedB.vdom['aria-posinset']).toBe(2);
        expect(repaintedB.vdom['aria-setsize']).toBe(2)
    })
});
