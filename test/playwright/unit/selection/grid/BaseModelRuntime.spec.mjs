/**
 * @file test/playwright/unit/selection/grid/BaseModelRuntime.spec.mjs
 * @summary Pins the runtime contracts of `Neo.selection.grid.BaseModel`:
 * - `updateAnnotations()` tolerates previously selected records removed or filtered from the store under both
 *   `useInternalId: true` and `false`.
 * - `deselectAll(silent)` honors `silent` while single-select `select()` still flushes both old and new cells in one batch.
 * - `selectRow(recordId, silent)` clears prior single-select rows without a mid-select flush (1 flush for non-silent,
 *   0 flushes for silent) while flushing both old and new rows across all bodies when non-silent.
 * - `getRowComponent(recordId)` resolves rendered rows under both `useInternalId: true` and `false`.
 *
 * @see Neo.selection.grid.BaseModel
 */
import {setup} from '../../../setup.mjs';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : 'GridBaseModelRuntimeTest',
        vnodeInitialising: false
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import CellModel      from '../../../../../src/selection/grid/CellModel.mjs';
import GridContainer  from '../../../../../src/grid/Container.mjs';
import RowModel       from '../../../../../src/selection/grid/RowModel.mjs';
import Store          from '../../../../../src/data/Store.mjs';

import '../../../../../src/manager/Instance.mjs';
import '../../../../../src/vdom/Helper.mjs';
import '../../../../../src/vdom/util/DomApiVnodeCreator.mjs';

const appName = 'GridBaseModelRuntimeTest',
      columns = [
          {dataField: 'col1', text: 'C1', width: 100},
          {dataField: 'col2', text: 'C2', width: 100, locked: 'start'}
      ];

const createStore = () => Neo.create(Store, {
    keyProperty: 'id',
    data       : [
        {id: 1, col1: 'A1', col2: 'B1', selected: false},
        {id: 2, col1: 'A2', col2: 'B2', selected: false},
        {id: 3, col1: 'A3', col2: 'B3', selected: false}
    ],
    model: {
        fields: [
            {name: 'col1',     type: 'String'},
            {name: 'col2',     type: 'String'},
            {name: 'id',       type: 'Integer'},
            {name: 'selected', type: 'Boolean'}
        ]
    }
});

const createGrid = async (store, {selectionModel, selectedRecordField='selected', useInternalId=true}={}) => {
    const grid = Neo.create(GridContainer, {
        appName,
        columns,
        height   : 320,
        rowHeight: 40,
        store,
        useInternalId,
        view     : {selectedRecordField, selectionModel},
        width    : 400
    });

    await grid.initVnode();
    grid.mounted = true;
    await grid.timeout(50);

    for (const body of [grid.bodyStart, grid.body]) {
        const colPos = [];
        let   x      = 0;

        grid.columns.items.forEach(col => {
            if ((body === grid.bodyStart && col.locked === 'start') || (body === grid.body && !col.locked)) {
                colPos.push({dataField: col.dataField, width: col.width, x});
                x += col.width
            }
        });

        body.columnPositions.clear();
        body.columnPositions.add(colPos);
        body.containerWidth = 200
    }

    grid.view.availableHeight = 280;
    await grid.timeout(50);

    return grid
};

test.describe('Neo.selection.grid.BaseModel runtime fixes', () => {
    let grid, store;

    test.afterEach(async () => {
        if (grid && !grid.isDestroyed) await grid.timeout(20);
        grid?.destroy();
        store?.destroy();
        grid = store = null
    });

    for (const useInternalId of [true, false]) {
        test(`updateAnnotations() does not throw when a previously selected record was removed or filtered (useInternalId=${useInternalId})`, async () => {
            store = createStore();
            grid  = await createGrid(store, {selectionModel: {module: RowModel}, useInternalId});

            const {view} = grid,
                  model  = view.selectionModel,
                  rec1   = store.get(1),
                  rec2   = store.get(2),
                  rec3   = store.get(3);

            // Select rec1 via annotations
            model.updateAnnotations(rec1);
            await grid.timeout(20);

            expect(rec1.selected).toBe(true);
            expect(model.selectedRows).toEqual([view.getRecordId(rec1)]);

            // Normal switch clears rec1 silently and selects rec2
            model.updateAnnotations(rec2);
            await grid.timeout(20);

            expect(rec1.selected).toBe(false);
            expect(rec2.selected).toBe(true);
            expect(model.selectedRows).toEqual([view.getRecordId(rec2)]);

            // Remove rec2 from store while leaving its stale id in selectedRows
            const staleId = view.getRecordId(rec2);
            store.remove(rec2);
            await grid.timeout(20);
            model.selectedRows.splice(0, model.selectedRows.length, staleId);

            expect(() => model.updateAnnotations(rec3)).not.toThrow();
            await grid.timeout(20);

            expect(rec3.selected).toBe(true);
            expect(model.selectedRows).toEqual([view.getRecordId(rec3)]);

            // Filter out rec3 while leaving its id in selectedRows, then select rec1
            const filteredId = view.getRecordId(rec3);
            store.filters    = [{property: 'id', value: 1}];
            await grid.timeout(20);
            model.selectedRows.splice(0, model.selectedRows.length, filteredId);

            expect(() => model.updateAnnotations(rec1)).not.toThrow();
            await grid.timeout(20);

            expect(rec1.selected).toBe(true);
            expect(model.selectedRows).toEqual([view.getRecordId(rec1)])
        });

        test(`getRowComponent() resolves rendered rows under useInternalId=${useInternalId}`, async () => {
            store = createStore();
            grid  = await createGrid(store, {selectionModel: {module: RowModel}, useInternalId});

            const {view}   = grid,
                  model    = view.selectionModel,
                  rec2     = store.get(2),
                  recordId = view.getRecordId(rec2),
                  row      = model.getRowComponent(recordId);

            expect(row).toBeTruthy();
            expect(row.record).toBe(rec2);
            expect(model.getRowComponent(null)).toBeNull();
            expect(model.getRowComponent('non-existent-id')).toBeNull()
        });
    }

    test('deselectAll(true) suppresses flushRowUpdates, while single-select select() flushes old and new cells in one batch', async () => {
        store = createStore();
        grid  = await createGrid(store, {selectionModel: {module: CellModel}, useInternalId: false});

        const {view}  = grid,
              model   = view.selectionModel,
              orig    = view.flushRowUpdates,
              flushes = [];

        view.flushRowUpdates = function(data) {
            flushes.push([...data.rows]);
            return orig.call(this, data)
        };

        try {
            model.select('1__col1');
            await grid.timeout(20);
            flushes.length = 0;

            // Single-select move from row 1 to row 2 must flush BOTH rows in ONE batch
            model.select('2__col1');
            await grid.timeout(20);

            expect(flushes, 'single-select cell move emits one flush').toHaveLength(1);
            expect(flushes[0].map(r => r.record?.id).sort()).toEqual([1, 2]);

            const row1Cell = grid.body.getRow(store.get(1)).vnode.childNodes.find(n => n.attributes?.['data-field'] === 'col1'),
                  row2Cell = grid.body.getRow(store.get(2)).vnode.childNodes.find(n => n.attributes?.['data-field'] === 'col1');

            expect(row1Cell.className).not.toContain('neo-selected');
            expect(row2Cell.className).toContain('neo-selected');

            // deselectAll(true) must clear items & vdom without calling flushRowUpdates
            flushes.length = 0;
            model.deselectAll(true);

            expect(model.items).toEqual([]);
            expect(flushes, 'deselectAll(true) must not flush').toHaveLength(0);
            expect(grid.body.getRow(store.get(2)).vdom.cn.find(n => n.data?.field === 'col1').cls).not.toContain('neo-selected')
        } finally {
            view.flushRowUpdates = orig
        }
    });

    test('selectRow() batches single-select switches into one flush and suppresses flushes when silent=true', async () => {
        store = createStore();
        grid  = await createGrid(store, {selectionModel: {module: RowModel}, useInternalId: false});

        const {view}  = grid,
              model   = view.selectionModel,
              orig    = view.flushRowUpdates,
              flushes = [];

        view.flushRowUpdates = function(data) {
            flushes.push([...data.rows]);
            return orig.call(this, data)
        };

        try {
            model.selectRow(1);
            await grid.timeout(20);
            flushes.length = 0;

            // Single-select switch from row 1 to row 2: ONE flush covering row 1 & row 2 in both bodies
            model.selectRow(2);
            await grid.timeout(20);

            expect(flushes, 'single-select switch must not emit an extra mid-select flush').toHaveLength(1);
            expect(new Set(flushes[0])).toEqual(new Set([
                grid.bodyStart.getRow(store.get(1)),
                grid.bodyStart.getRow(store.get(2)),
                grid.body.getRow(store.get(1)),
                grid.body.getRow(store.get(2))
            ]));

            // Both bodies' flushed vnodes reflect deselection of row 1 and selection of row 2
            for (const body of [grid.bodyStart, grid.body]) {
                expect(body.getRow(store.get(1)).vnode.className).not.toContain('neo-selected');
                expect(body.getRow(store.get(2)).vnode.className).toContain('neo-selected')
            }

            // Silent single-select switch from row 2 to row 3: ZERO flushes
            flushes.length = 0;
            model.selectRow(3, true);

            expect(model.selectedRows).toEqual([3]);
            expect(flushes, 'selectRow(id, true) must not flush').toHaveLength(0);

            for (const body of [grid.bodyStart, grid.body]) {
                expect(body.getRow(store.get(2)).vdom.cls).not.toContain('neo-selected');
                expect(body.getRow(store.get(3)).vdom.cls).toContain('neo-selected')
            }
        } finally {
            view.flushRowUpdates = orig
        }
    })
});
