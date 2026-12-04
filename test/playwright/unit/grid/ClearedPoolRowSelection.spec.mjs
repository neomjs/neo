/**
 * @file test/playwright/unit/grid/ClearedPoolRowSelection.spec.mjs
 * @summary Verifies cleared pooled `Neo.grid.Row` slots drop row and cell selection state.
 *
 * When a store shrinks, filters, or clears, unused pooled `Neo.grid.Row` slots enter the `!record`
 * branch of `Row#createVdom`. Hidden slots must keep `vdom.data.rowId` and `display: none` while
 * clearing `neo-selected` (or custom `selectedCls`), `aria-selected`, and pooled cell selection
 * state so hidden slots never match `.neo-grid-row.neo-selected` or report `aria-selected="true"`.
 *
 * @see Neo.grid.Row#createVdom
 * @see Neo.selection.grid.BaseModel#applyCellSelection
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

const columns = [
    {dataField: 'col1', text: 'C1', width: 100},
    {dataField: 'col2', text: 'C2', width: 100, locked: 'start'}
];

const createStore = (count = 5) => Neo.create(Store, {
    keyProperty: 'id',
    data       : Array.from({length: count}, (_, i) => ({id: i + 1, col1: `A${i + 1}`, col2: `B${i + 1}`})),
    model      : {fields: [{name: 'id', type: 'Integer'}, {name: 'col1', type: 'String'}, {name: 'col2', type: 'String'}]}
});

const createGrid = async (store, selectionModel = {module: RowModel}) => {
    const grid = Neo.create(GridContainer, {
        appName      : 'GridClearedPoolRowSelectionTest',
        columns,
        height       : 320,
        rowHeight    : 40,
        store,
        useInternalId: false,
        view         : {selectionModel},
        width        : 400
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
        body.set({availableHeight: 280, containerWidth: 200});
    }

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

    test('shrinking the store clears neo-selected and aria-selected on cleared pooled rows across bodies', async () => {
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

        // Shrink store to 2 records so the previously selected slot clears (!record)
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

        // Re-expanding with a fresh unselected record into the recycled slot keeps selection clean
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

    test('shrinking the store clears custom selectedCls, cell selection, and column selection on cleared slots', async () => {
        // Custom selectedCls on RowModel
        store = createStore(4);
        grid  = await createGrid(store, {module: RowModel, selectedCls: 'custom-selected'});

        grid.view.selectionModel.selectRow(3);
        await grid.timeout(20);
        const rowSlot = grid.body.getRow(store.get(3));
        expect(rowSlot.vdom.cls).toContain('custom-selected');

        store.data = [{id: 1, col1: 'A1', col2: 'B1'}];
        await grid.timeout(40);

        expect(rowSlot.record).toBeNull();
        expect(rowSlot.vdom.cls).not.toContain('custom-selected');
        expect(rowSlot.vdom.cls).not.toContain('neo-selected');
        expect(rowSlot.vdom['aria-selected']).toBeUndefined();

        grid.destroy();
        store.destroy();

        // CellModel + ColumnModel selection cleared on hidden pooled cells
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
        expect(origCell.data?.recordId, 'selected cell drops cached recordId on clear').toBeUndefined();
        for (const cell of cellRow.vdom.cn) {
            expect(cell?.cls ?? []).not.toContain('neo-selected');
            expect(cell?.['aria-selected']).toBeUndefined()
        }

        // ColumnModel cell selection cleared on hidden pooled cells too
        grid.view.selectionModel = {module: ColumnModel};
        store.data = [{id: 1, col1: 'A1', col2: 'B1'}, {id: 2, col1: 'A2', col2: 'B2'}, {id: 3, col1: 'A3', col2: 'B3'}];
        await grid.timeout(40);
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
    })
});
