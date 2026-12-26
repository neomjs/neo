/**
 * @file test/playwright/unit/grid/ClearedPoolRowSelection.spec.mjs
 * @summary Verifies cleared pooled `Neo.grid.Row` slots drop row, cell, and column selection state.
 *
 * Each selection writer has its own test arm so base-vs-head receipts witness every path:
 * - RowModel default `'neo-selected'` and `aria-selected` (including clean recycle)
 * - RowModel custom `selectedCls`, withdrawn through `applyRowSelection(row, null)`, and a `getRowClass` class kept
 * - CellModel cell classes and `aria-selected` via `applyCellSelection(cell, null, field)`
 * - ColumnModel select-before-shrink and select-after-shrink (`updateColumns` record guard)
 * - Non-selection renderer classes preserved on cleared cells
 *
 * @see Neo.grid.Row#createVdom
 * @see Neo.selection.grid.BaseModel#applyCellSelection
 * @see Neo.selection.grid.BaseModel#applyRowSelection
 * @see Neo.selection.grid.BaseModel#updateColumns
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
        name             : 'GridClearedPoolRowSelectionTest',
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import GridContainer      from '../../../../src/grid/Container.mjs';
import Store              from '../../../../src/data/Store.mjs';
import CellModel          from '../../../../src/selection/grid/CellModel.mjs';
import ColumnModel        from '../../../../src/selection/grid/ColumnModel.mjs';
import RowModel           from '../../../../src/selection/grid/RowModel.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';

const defaultColumns = [
    {dataField: 'col1', text: 'C1', width: 100},
    {dataField: 'col2', text: 'C2', width: 100, locked: 'start'}
];

const createStore = (count = 5) => Neo.create(Store, {
    keyProperty: 'id',
    data       : Array.from({length: count}, (_, i) => ({id: i + 1, col1: `A${i + 1}`, col2: `B${i + 1}`})),
    model      : {fields: [{name: 'id', type: 'Integer'}, {name: 'col1', type: 'String'}, {name: 'col2', type: 'String'}]}
});

const createGrid = async (store, selectionModel = {module: RowModel}, columns = defaultColumns, gridConfig = {}) => {
    const grid = Neo.create(GridContainer, {
        appName      : 'GridClearedPoolRowSelectionTest',
        columns,
        height       : 320,
        rowHeight    : 40,
        store,
        useInternalId: false,
        view         : {selectionModel},
        width        : 400,
        ...gridConfig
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

test.describe('Neo.grid.Row cleared pool slot selection cleanup', () => {
    let grid, store;

    test.afterEach(async () => {
        await grid?.timeout(20);
        grid?.destroy();
        store?.destroy();
        grid = store = null
    });

    test('RowModel: shrinking the store clears neo-selected and aria-selected across bodies and stays clean on recycle', async () => {
        store = createStore(5);
        grid  = await createGrid(store, {module: RowModel});

        const bodies = [grid.bodyStart, grid.body];

        grid.view.selectionModel.selectRow(4);
        await grid.timeout(20);

        const selectedSlots = bodies.map(body => body.getRow(store.get(4)));
        expect(selectedSlots.every(Boolean), 'row 4 is rendered in every body').toBe(true);
        expect(selectedSlots[0].vdom.cls, 'precondition: start row painted selected').toContain('neo-selected');
        expect(selectedSlots[1].vdom.cls, 'precondition: center row painted selected').toContain('neo-selected');
        expect(selectedSlots.some(row => row.vdom['aria-selected'] === true), 'precondition: lead region sets aria-selected').toBe(true);

        store.data = [{id: 1, col1: 'A1', col2: 'B1'}, {id: 2, col1: 'A2', col2: 'B2'}];
        await grid.timeout(40);

        for (const row of selectedSlots) {
            expect(row.record, 'pooled slot is cleared').toBeNull();
            expect(row.vdom.style.display, 'cleared slot is hidden').toBe('none');
            expect(row.vdom.data?.rowId, 'slot rowId preserved for pooling').toBeDefined();
            expect(row.vdom.data?.recordId, 'stale recordId removed').toBeUndefined();
            expect(row.vdom.cls, 'neo-selected cleared from hidden slot').not.toContain('neo-selected');
            expect(row.vdom['aria-selected'], 'aria-selected deleted from hidden slot').toBeUndefined()
        }

        store.data = [
            {id: 1, col1: 'A1', col2: 'B1'},
            {id: 2, col1: 'A2', col2: 'B2'},
            {id: 30, col1: 'A30', col2: 'B30'},
            {id: 40, col1: 'A40', col2: 'B40'}
        ];
        await grid.timeout(40);

        for (const body of bodies) {
            const recycled = body.getRow(store.get(40));
            expect(recycled, 'fresh record 40 renders in recycled slot').toBeTruthy();
            expect(recycled.vdom.cls, 'recycled slot stays unselected').not.toContain('neo-selected');
            expect(recycled.vdom['aria-selected'], 'recycled slot keeps aria-selected absent').toBeUndefined()
        }
    });

    test('detaching a borrowed store clears the locked and center slots until a populated store returns', async () => {
        store = createStore();
        grid  = await createGrid(store);

        const {view} = grid;

        grid.updateRowCount();
        view.selectionModel.selectRow(4);
        await view.promiseUpdate();

        const slots = view.bodies.map(body => body.getRow(store.get(4)));

        expect(view.selectedRecords).toEqual([store.get(4)]);
        expect(grid.getAriaRoot()['aria-rowcount']).toBe(6);
        expect(slots).toHaveLength(2);
        for (const row of slots) expect(row.vdom.cls).toContain('neo-selected');

        grid.store = null;
        await view.promiseUpdate();

        expect(view.mountedRows).toEqual([0, 0]);
        expect(view.visibleRows).toEqual([0, 0]);
        expect(grid.getAriaRoot()['aria-rowcount']).toBe(1);
        expect(view.selectedRecords).toEqual([]);
        for (const row of slots) {
            expect(row.record).toBeNull();
            expect(row.vnode.style.display).toBe('none');
            expect(row.vdom.data.recordId).toBeUndefined();
            expect(row.vdom['aria-selected']).toBeUndefined();
            expect(row.vdom.cls).not.toContain('neo-selected')
        }

        store.data = [{id: 42, col1: 'New', col2: 'Locked'}];
        await view.promiseUpdate();
        for (const body of view.bodies) expect(body.items.some(row => row.record)).toBe(false);

        grid.store = store;
        await view.promiseUpdate();
        expect(grid.getAriaRoot()['aria-rowcount']).toBe(2);
        for (const body of view.bodies) {
            const row = body.getRow(store.get(42));

            expect(row.record).toBe(store.get(42));
            expect(row.vnode.style?.display).not.toBe('none')
        }
    });

    test('detaching during a dispatched row update leaves no projected record when it lands', async () => {
        store = createStore();
        grid  = await createGrid(store);

        const {view} = grid,
              update = VdomHelper.updateBatch,
              flight = Promise.withResolvers();
        let dispatched = false;

        VdomHelper.updateBatch = async function(data) {
            dispatched = true;
            await flight.promise;
            return update.call(this, data)
        };

        try {
            store.updateRows([{key: 1, values: {col1: 'Changed'}}]);
            await expect.poll(() => dispatched).toBe(true);
            expect(view.isVdomUpdating).toBe(true);
            // A resize can take the viewport away while the previous window is still landing.
            view.availableRows = 0;
            grid.store         = null
        } finally {
            VdomHelper.updateBatch = update;
            flight.resolve()
        }

        await expect.poll(() => view.isVdomUpdating || view.needsVdomUpdate).toBe(false);
        for (const body of view.bodies) {
            expect(body.items.length).toBeGreaterThan(0);
            for (const row of body.items) {
                expect(row.record).toBeNull();
                expect(row.vnode.style.display).toBe('none')
            }
        }
    });

    test('RowModel custom selectedCls: shrinking the store clears custom selectedCls and aria-selected', async () => {
        store = createStore(4);
        grid  = await createGrid(store, {module: RowModel, selectedCls: 'custom-selected'});

        grid.view.selectionModel.selectRow(3);
        await grid.timeout(20);

        const rowSlot = grid.body.getRow(store.get(3));
        expect(rowSlot.vdom.cls, 'precondition: custom selectedCls applied').toContain('custom-selected');

        store.data = [{id: 1, col1: 'A1', col2: 'B1'}];
        await grid.timeout(40);

        expect(rowSlot.record).toBeNull();
        expect(rowSlot.vdom.cls).not.toContain('custom-selected');
        expect(rowSlot.vdom.cls).not.toContain('neo-selected');
        expect(rowSlot.vdom['aria-selected']).toBeUndefined()
    });

    test('RowModel custom selectedCls: the clear withdraws the model\'s class and keeps a getRowClass class', async () => {
        store = createStore(4);
        grid  = await createGrid(store, {module: RowModel, selectedCls: 'custom-selected'}, defaultColumns, {
            body: {getRowClass: () => ['neo-grid-row', 'neo-selected']}
        });

        grid.view.selectionModel.selectRow(3);
        await grid.timeout(20);

        const rowSlot = grid.body.getRow(store.get(3));
        expect(rowSlot.vdom.cls, 'precondition: the model paints its class').toContain('custom-selected');
        expect(rowSlot.vdom.cls, 'precondition: getRowClass gives the row neo-selected').toContain('neo-selected');

        store.data = [{id: 1, col1: 'A1', col2: 'B1'}];
        await grid.timeout(40);

        expect(rowSlot.record).toBeNull();
        expect(rowSlot.vdom.cls, 'the model withdraws its own class').not.toContain('custom-selected');
        expect(rowSlot.vdom['aria-selected']).toBeUndefined();
        expect(rowSlot.vdom.cls, 'a class from getRowClass is not the model\'s to withdraw').toContain('neo-selected')
    });

    // The model leaves while its record's slots wait for a deferred clear
    test('a deferred pool clear withdraws a departed row model selection', async () => {
        store = createStore(5);
        grid  = await createGrid(store, {module: RowModel});

        const bodies = [grid.bodyStart, grid.body],
              record = store.get(4);

        grid.view.selectionModel.selectRow(4);
        await grid.timeout(20);

        const slots = bodies.map(body => body.getRow(record));

        for (const row of slots) expect(row.vdom.cls, 'precondition: the model paints the row').toContain('neo-selected');

        // The existing in-flight guard holds the view data while the store is replaced
        grid.view.isVdomUpdating = true;
        store.data = [{id: 1, col1: 'A1', col2: 'B1'}];
        await grid.timeout(20);

        expect(store.get(4)).toBeFalsy();
        for (const row of slots) expect(row.record, 'the slot still holds the departed record').toBe(record);

        grid.view.selectionModel = null;

        grid.view.isVdomUpdating = false;
        grid.view.createViewData(true);

        await grid.timeout(40);

        for (const row of slots) {
            expect(row.record).toBeNull();
            expect(row.vdom.style.display).toBe('none');
            expect(row.vdom['aria-selected']).toBeUndefined();
            expect(row.vdom.cls, 'the departed model withdrew its class').not.toContain('neo-selected')
        }
    });

    test('CellModel: shrinking the store withdraws cell selection classes and aria-selected via applyCellSelection', async () => {
        store = createStore(4);
        grid  = await createGrid(store, {module: CellModel});

        grid.view.selectionModel.select('3__col1');
        await grid.timeout(20);

        const cellRow  = grid.body.getRow(store.get(3));
        const origCell = cellRow.vdom.cn.find(node => node?.data?.field === 'col1');
        expect(origCell.cls, 'precondition: cell selected').toContain('neo-selected');
        expect(origCell['aria-selected'], 'precondition: cell aria-selected').toBe(true);

        store.data = [{id: 1, col1: 'A1', col2: 'B1'}];
        await grid.timeout(40);

        expect(cellRow.record).toBeNull();
        for (const cell of cellRow.vdom.cn) {
            expect(cell?.cls ?? []).not.toContain('neo-selected');
            expect(cell?.['aria-selected']).toBeUndefined()
        }
    });

    test('ColumnModel (select before shrink): shrinking the store clears column selection classes on hidden slots', async () => {
        store = createStore(4);
        grid  = await createGrid(store, {module: ColumnModel});

        grid.view.selectionModel.setSelectedColumns(['col1']);
        await grid.timeout(20);

        const colRow  = grid.body.getRow(store.get(3));
        const colCell = colRow.vdom.cn.find(node => node?.data?.field === 'col1');
        expect(colCell.cls, 'precondition: column cell selected').toContain('neo-selected');

        store.data = [{id: 1, col1: 'A1', col2: 'B1'}];
        await grid.timeout(40);

        expect(colRow.record).toBeNull();
        for (const cell of colRow.vdom.cn) {
            expect(cell?.cls ?? []).not.toContain('neo-selected');
            expect(cell?.['aria-selected']).toBeUndefined()
        }
    });

    test('ColumnModel (select after shrink): selecting a column after shrinking never paints cleared hidden slots', async () => {
        store = createStore(4);
        grid  = await createGrid(store, {module: ColumnModel});

        store.data = [{id: 1, col1: 'A1', col2: 'B1'}];
        await grid.timeout(40);

        const hiddenRows = grid.body.items.filter(row => !row.record);
        expect(hiddenRows.length, 'precondition: cleared pooled rows exist').toBeGreaterThanOrEqual(3);

        grid.view.selectionModel.setSelectedColumns(['col1']);
        await grid.timeout(20);

        const activeRow  = grid.body.getRow(store.get(1));
        const activeCell = activeRow.vdom.cn.find(node => node?.data?.field === 'col1');
        expect(activeCell.cls, 'positive control: active row cell is painted selected').toContain('neo-selected');

        for (const row of hiddenRows) {
            for (const cell of row.vdom.cn ?? []) {
                expect(cell?.cls ?? [], 'hidden cleared slot stays free of column selection class').not.toContain('neo-selected')
            }
        }
    });

    test('clear path withdraws only selection-writer classes and preserves renderer classes on cells', async () => {
        const rendererColumns = [
            {
                dataField: 'col1',
                text     : 'C1',
                width    : 100,
                renderer : ({value}) => ({cls: ['neo-selected', 'custom-renderer-flag'], text: value})
            },
            {dataField: 'col2', text: 'C2', width: 100, locked: 'start'}
        ];

        store = createStore(4);
        grid  = await createGrid(store, {module: RowModel}, rendererColumns);

        grid.view.selectionModel.selectRow(3);
        await grid.timeout(20);

        const rowSlot = grid.body.getRow(store.get(3));
        const cell    = rowSlot.vdom.cn.find(node => node?.data?.field === 'col1');
        expect(cell.cls).toContain('neo-selected');
        expect(cell.cls).toContain('custom-renderer-flag');

        store.data = [{id: 1, col1: 'A1', col2: 'B1'}];
        await grid.timeout(40);

        expect(rowSlot.record).toBeNull();
        expect(rowSlot.vdom.cls).not.toContain('neo-selected');
        expect(cell.cls, 'renderer-applied neo-selected stays intact when no cell/column writer painted it').toContain('neo-selected');
        expect(cell.cls, 'custom renderer class stays intact').toContain('custom-renderer-flag')
    })
});
