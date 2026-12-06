/**
 * @file test/playwright/unit/grid/RowSelectionWriter.spec.mjs
 * @summary Verifies that a grid row's selection has one writer, `Neo.selection.grid.BaseModel#applyRowSelection`,
 * so the full paint (`Neo.grid.Row#createVdom`) and the granular repaint (`BaseModel#updateBodyRows`) agree: the
 * model's `selectedCls`, and `aria-selected` on the row of the ARIA lead region only.
 *
 * @see Neo.selection.grid.BaseModel#applyRowSelection
 * @see Neo.grid.Row#createVdom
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
        name             : 'GridRowSelectionWriterTest',
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import GridContainer      from '../../../../src/grid/Container.mjs';
import Store              from '../../../../src/data/Store.mjs';
import RowModel           from '../../../../src/selection/grid/RowModel.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';

const columns = [
    {dataField: 'col1', text: 'C1', width: 100},
    {dataField: 'col2', text: 'C2', width: 100, locked: 'start'}
];

/**
 * Creates a mounted grid with a locked start column, so it has two bodies, the start body being the ARIA lead region.
 * @param {Neo.data.Store} store
 * @param {Object}         selectionModel
 * @returns {Promise<Neo.grid.Container>}
 */
const createGrid = async (store, selectionModel) => {
    const grid = Neo.create(GridContainer, {
        appName      : 'GridRowSelectionWriterTest',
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
        body.containerWidth = 200
    }

    grid.view.availableHeight = 280;

    await grid.timeout(50);
    return grid
};

test.describe('Neo.grid.Row selection has one writer', () => {
    let grid, store;

    test.beforeEach(() => {
        store = Neo.create(Store, {
            keyProperty: 'id',
            data       : Array.from({length: 4}, (_, i) => ({id: i + 1, col1: `A${i + 1}`, col2: `B${i + 1}`})),
            model      : {fields: [{name: 'col1', type: 'String'}, {name: 'col2', type: 'String'}, {name: 'id', type: 'Integer'}]}
        })
    });

    test.afterEach(async () => {
        await grid?.timeout(20);
        grid?.destroy();
        store?.destroy();
        grid = store = null
    });

    test('a custom selectedCls survives a full row repaint', async () => {
        grid = await createGrid(store, {module: RowModel, selectedCls: 'custom-selected'});

        grid.view.selectionModel.selectRow(3);
        await grid.timeout(20);

        const row = grid.body.getRow(store.get(3));
        expect(row.vdom.cls, 'precondition: the granular repaint paints the model class').toContain('custom-selected');

        row.createVdom();
        await grid.timeout(20);

        expect(row.vdom.cls).toContain('custom-selected');
        expect(row.vdom.cls).not.toContain('neo-selected')
    });

    test('a granular selection gives aria-selected to the lead region row only, and a deselection withdraws both', async () => {
        grid = await createGrid(store, {module: RowModel});

        const lead  = grid.bodyStart.isAriaLeadRegion ? grid.bodyStart : grid.body,
              other = lead === grid.body ? grid.bodyStart : grid.body;

        grid.view.selectionModel.selectRow(3);
        await grid.timeout(20);

        const leadRow  = lead.getRow(store.get(3)),
              otherRow = other.getRow(store.get(3));

        expect(leadRow.vdom.cls).toContain('neo-selected');
        expect(otherRow.vdom.cls).toContain('neo-selected');
        expect(leadRow.vdom['aria-selected']).toBe(true);
        expect(otherRow.vdom.role).toBe('none');
        expect(otherRow.vdom['aria-selected']).toBeUndefined();

        grid.view.selectionModel.deselectRow(3);
        await grid.timeout(20);

        [leadRow, otherRow].forEach(row => {
            expect(row.vdom.cls).not.toContain('neo-selected');
            expect(row.vdom['aria-selected']).toBeUndefined()
        })
    });

    test('deselectAllRows hands every row it clears, in every body, to one View flush; silent flushes none', async () => {
        grid = await createGrid(store, {module: RowModel, singleSelect: false});

        const {view} = grid,
              sm     = view.selectionModel,
              rows   = [grid.bodyStart, grid.body].flatMap(body => [body.getRow(store.get(2)), body.getRow(store.get(3))]),
              flush  = view.flushRowUpdates,
              sent   = [];

        view.flushRowUpdates = function(dirtyRows) {
            sent.push([...dirtyRows]);
            return flush.call(this, dirtyRows)
        };

        sm.selectRow(2);
        sm.selectRow(3);
        await grid.timeout(20);
        sent.length = 0;

        sm.deselectAllRows();

        expect(sent).toHaveLength(1);
        expect(new Set(sent[0])).toEqual(new Set(rows));
        rows.forEach(row => expect(row.vdom.cls).not.toContain('neo-selected'));

        sm.selectRow(2);
        await grid.timeout(20);
        sent.length = 0;

        sm.deselectAllRows(true);

        expect(sent).toHaveLength(0);
        expect(grid.body.getRow(store.get(2)).vdom.cls).not.toContain('neo-selected');

        view.flushRowUpdates = flush
    })
});
