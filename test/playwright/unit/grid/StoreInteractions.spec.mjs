/**
 * @file test/playwright/unit/grid/StoreInteractions.spec.mjs
 * @summary Unit tests for Grid & Store Interactions (Fixed-DOM-Order Architecture).
 *
 * This suite verifies that runtime store mutations (add, remove, sort, filter)
 * interact correctly with the Grid's "Fixed-DOM-Order" strategy.
 * It asserts that these operations generate **ZERO** structural DOM deltas
 * (no `insertNode`, `removeNode`, or `moveNode` for pooled elements) where possible,
 * relying instead on content updates and recycling.
 *
 * @see Neo.grid.Body
 * @see Neo.data.Store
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
        name             : 'GridStoreInteractionsTest',
        vnodeInitialising: false
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import Button          from '../../../../src/button/Base.mjs';
import GridContainer   from '../../../../src/grid/Container.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import Store           from '../../../../src/data/Store.mjs';
import TreeModel       from '../../../../src/data/TreeModel.mjs';
import TreeStore       from '../../../../src/data/TreeStore.mjs';
import VdomHelper      from '../../../../src/vdom/Helper.mjs';

test.describe('Grid snapshots with stable record keys', () => {
    let grid, store, renderCount;

    test.beforeEach(async () => {
        renderCount = 0;
        store = Neo.create(Store, {
            model: {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]},
            data : [{id: 'same', name: 'before'}]
        });
        await store.ready();

        grid = Neo.create(GridContainer, {
            appName      : 'GridStoreInteractionsTest',
            height       : 200,
            width        : 600,
            rowHeight    : 40,
            store,
            useInternalId: false,
            columns      : [{
                dataField: 'name', text: 'Plain', width: 150,
                renderer : ({value}) => { ++renderCount; return value }
            }, {
                dataField: 'id', text: 'Component', type: 'component', width: 150,
                component: ({record}) => ({module: Button, text: record.name})
            }]
        });
        await grid.ready();
        await grid.initVnode();
        grid.mounted = true;
        grid.body.columnPositions.clear();
        grid.body.columnPositions.add([
            {dataField: 'name', width: 150, x: 0},
            {dataField: 'id', width: 150, x: 150}
        ]);
        grid.body.containerWidth  = 600;
        grid.view.availableHeight = 160;
        await grid.timeout(50);
    });

    test.afterEach(() => {
        grid?.destroy();
        store?.destroy();
    });

    for (const continuation of [false, true]) {
        test(`fresh same-key records refresh pooled and component cells (continuation=${continuation})`, async () => {
            const row    = grid.body.items.find(row => row.rowIndex === 0),
                  button = row.components.id,
                  rowId  = row.id;

            for (const name of ['after', 'before']) {
                const previous = row.record;

                store.setData([{id: 'same', name}], {continuation});
                await grid.timeout(50);

                expect(row.id).toBe(rowId);
                expect(row.record).not.toBe(previous);
                expect(row.record.version).toBe(previous.version);
                expect(row.record.name).toBe(name);
                expect(row.vdom.cn.find(cell => cell.data?.field === 'name').html).toBe(name);
                expect(row.vnode.childNodes[0].innerHTML).toBe(name);
                expect(row.components.id).toBe(button);
                expect(button.record).toBe(row.record);
                expect(button.text).toBe(name);
            }
        });
    }

    test('same-instance forced recycling retains the cells without invoking the renderer', () => {
        const row   = grid.body.items.find(row => row.rowIndex === 0),
              nodes = row.vdom.cn.filter(node => node.data),
              calls = renderCount;

        row.updateContent({force: true, record: row.record, rowIndex: 0, silent: true});

        row.vdom.cn.filter(node => node.data).forEach((node, index) => expect(node).toBe(nodes[index]));
        expect(renderCount).toBe(calls);
    });

    test('a pooled button refreshes on repaint and locale change but reuses its config on horizontal scroll', async () => {
        const column    = grid.columns.get('id'),
              record    = store.getAt(0),
              {version} = record,
              row       = grid.body.getRow(record),
              button    = row.components.id,
              inWindow  = () => row.vnode.childNodes.some(node => node.attributes?.['data-field'] === 'id'),
              rendered  = () => button.vnode.childNodes.find(node => node.className?.includes('neo-button-text'))?.textContent;

        column.hideMode  = 'removeDom';
        column.component = ({column}) => ({module: Button, text: column.text});
        column.text      = 'Open';
        grid.repaintCells();

        await expect.poll(rendered).toBe('Open');
        expect(row.components.id).toBe(button);

        column.text = 'Öffnen';
        grid.body.mountedColumns = [0, 0];
        await expect.poll(inWindow).toBe(false);
        grid.body.mountedColumns = [0, 1];
        await expect.poll(inWindow).toBe(true);
        expect(button.text).toBe('Open');

        row.onLocaleChange({reason: 'overrides'});
        await expect.poll(rendered).toBe('Öffnen');
        expect(row.components.id).toBe(button);
        expect(row.record).toBe(record);
        expect(record.version).toBe(version)
    });

    test('a hidden row rebinds a fresh record even when its previous key returns', async () => {
        const row    = grid.body.items.find(row => row.rowIndex === 0),
              button = row.components.id;

        store.setData([]);
        await grid.timeout(50);
        expect(row.record).toBeNull();
        expect(row.vdom.style.display).toBe('none');

        store.setData([{id: 'same', name: 'returned'}]);
        await grid.timeout(50);
        expect(row.record).toBe(store.getAt(0));
        expect(row.vdom.cn.find(cell => cell.data?.field === 'name').html).toBe('returned');
        expect(row.components.id).toBe(button);
        expect(button.record).toBe(row.record);
        expect(button.text).toBe('returned');
    });
});

test.describe('Grid & Store Interactions', () => {
    let grid, store;

    const settleBody = async () => {
        do {
            await grid.view.promiseUpdate()
        } while (grid.view.isVdomUpdating || grid.view.needsVdomUpdate)
    };

    // Helper to capture deltas during an operation
    const captureDeltas = async (operation) => {
        const captured = [];
        const originalUpdateBatch = VdomHelper.updateBatch;

        // Spy on updateBatch
        VdomHelper.updateBatch = function(data) {
            const result = originalUpdateBatch.call(this, data);
            if (result.deltas && result.deltas.length > 0) {
                captured.push(...result.deltas);
            }
            return result;
        };

        try {
            await operation();
            // Allow async updates to settle
            await settleBody();
        } finally {
            VdomHelper.updateBatch = originalUpdateBatch;
        }

        return captured;
    };

    test.beforeEach(async () => {
        // Create dataset (20 records)
        const data = [];
        for (let i = 0; i < 20; i++) {
            data.push({
                id: i,
                name: `Row ${i}`,
                score: i * 10
            });
        }

        store = Neo.create(Store, {
            keyProperty: 'id',
            data,
            model: {
                fields: [
                    {name: 'id',    type: 'Integer'},
                    {name: 'name',  type: 'String'},
                    {name: 'score', type: 'Integer'}
                ]
            }
        });
        await store.ready();

        grid = Neo.create(GridContainer, {
            appName  : 'GridStoreInteractionsTest',
            height   : 400, // 10 rows visible (40px each)
            width    : 600,
            store,
            rowHeight: 40,
            bufferRowRange: 2,
            columns  : [{
                dataField: 'id',
                text     : 'ID',
                width    : 50
            }, {
                dataField: 'name',
                text     : 'Name',
                width    : 150
            }, {
                dataField: 'score',
                text     : 'Score',
                width    : 100
            }]
        });

        await grid.initVnode();
        grid.mounted = true;

        // Setup column positions
        const colPos = [];
        let x = 0;
        grid.columns.items.forEach(col => {
            colPos.push({
                dataField: col.dataField,
                width: col.width,
                x: x
            });
            x += col.width;
        });
        grid.body.columnPositions.clear();
        grid.body.columnPositions.add(colPos);

        // Force layout
        grid.body.containerWidth  = 600;
        grid.view.availableHeight = 400 - 40;

        await settleBody();
        expect(grid.body.items.length).toBe(14);
        expect(grid.view.isVdomUpdating).toBe(false);
    });

    test.afterEach(async () => {
        await grid.timeout(20);
        grid?.destroy();
        store?.destroy();
    });

    test('Runtime Insert: Should shift content with ZERO structural deltas', async () => {
        // Initial state: Row 0 is at index 0
        const firstRow = grid.body.items.find(r => r.rowIndex === 0);
        expect(firstRow.record.name).toBe('Row 0');

        const deltas = await captureDeltas(async () => {
            // Insert at top. Should shift everything down.
            store.insert(0, {id: 100, name: 'New Row', score: 999});
        });

        // 1. Verify Logical State
        // The previous Row 0 component should now display the NEW record
        // Wait, in Fixed-DOM-Order, visual index 0 is always item[0].
        // If we insert at 0, the pool rotates? No, the data shifts.
        // Item[0] should now hold 'New Row' (rowIndex 0).
        // Item[1] should now hold 'Row 0' (rowIndex 1).

        const newFirstRow = grid.body.items.find(r => r.rowIndex === 0);
        expect(newFirstRow.record.name).toBe('New Row');

        // 2. Verify VDOM State (The blueprint)
        // Access the cell for the 'name' column (index 1)
        const vdomCell = newFirstRow.vdom.cn[1];
        // The cell content might be direct html or a child node depending on renderer
        const vdomContent = vdomCell.html || vdomCell.cn?.[0]?.html || vdomCell.text;
        expect(vdomContent).toContain('New Row');

        // 3. Verify VNode State (The simulated live DOM)
        // Access the cell node in the VNode tree
        const vnodeCell = newFirstRow.vnode.childNodes[1]; // Name column
        expect(vnodeCell.innerHTML).toContain('New Row');

        // 4. Verify Deltas
        const moveNodes   = deltas.filter(d => d.action === 'moveNode');
        const insertNodes = deltas.filter(d => d.action === 'insertNode');
        const removeNodes = deltas.filter(d => d.action === 'removeNode');

        // Content updates: 'name' column
        const contentUpdates = deltas.filter(d => d.textContent || d.innerHTML);
        // Transform updates: Rows moving visually
        const transformUpdates = deltas.filter(d => d.style?.transform);

        // STRICT ASSERTION: No structural changes to rows
        expect(moveNodes.length).toBe(0);
        expect(insertNodes.length).toBe(0);
        expect(removeNodes.length).toBe(0);

        // Verification of Modulo-Pooling (Fixed-DOM-Order) Behavior:
        // Inserting at Index 0 shifts the data index for every visible row.
        // Since DOM slots are fixed (Index % PoolSize), every slot stays at the same Y position
        // but receives a NEW record (Waterfall Effect).
        // Result: 0 Transform changes, but N*Cols Content changes.
        expect(transformUpdates.length).toBe(0);

        // Expect significant content updates (shifting rows)
        // 10 visible rows * 3 columns = 30 potential cell updates.
        // Plus buffer rows (2 top + 2 bottom) = 14 rows * 3 = 42 potential updates.
        expect(contentUpdates.length).toBeGreaterThan(0);
        expect(contentUpdates.length).toBeLessThanOrEqual(50); // 42 expected + margin
    });

    test('Runtime Remove: Should shift content up with ZERO structural deltas', async () => {
        const deltas = await captureDeltas(async () => {
            // Remove the first record
            store.removeAt(0);
        });

        const newFirstRow = grid.body.items.find(r => r.rowIndex === 0);
        // Was 'Row 0', now 'Row 1' shifted up to index 0
        expect(newFirstRow.record.name).toBe('Row 1');

        // Verify VDOM & VNode
        const vdomCell = newFirstRow.vdom.cn[1];
        const vdomContent = vdomCell.html || vdomCell.cn?.[0]?.html || vdomCell.text;
        expect(vdomContent).toContain('Row 1');

        const vnodeCell = newFirstRow.vnode.childNodes[1];
        expect(vnodeCell.innerHTML).toContain('Row 1');

        const moveNodes = deltas.filter(d => d.action === 'moveNode');
        const insertNodes = deltas.filter(d => d.action === 'insertNode');
        const removeNodes = deltas.filter(d => d.action === 'removeNode');

        const contentUpdates = deltas.filter(d => d.textContent || d.innerHTML);

        // STRICT ASSERTION
        expect(moveNodes.length).toBe(0);
        expect(insertNodes.length).toBe(0);
        expect(removeNodes.length).toBe(0); // Rows should be recycled/hidden, not removed

        expect(contentUpdates.length).toBeGreaterThan(0);
        expect(contentUpdates.length).toBeLessThanOrEqual(50);
    });

    test('Runtime Sort: Should update content without moving rows', async () => {
        const deltas = await captureDeltas(async () => {
            // Sort descending by ID (reverses the list)
            store.sort({property: 'id', direction: 'DESC'});
        });

        const newFirstRow = grid.body.items.find(r => r.rowIndex === 0);
        expect(newFirstRow.record.name).toBe('Row 19'); // Last item is now first

        // Verify VDOM & VNode
        const vdomCell = newFirstRow.vdom.cn[1];
        expect(vdomCell.html || vdomCell.cn?.[0]?.html).toContain('Row 19');

        const vnodeCell = newFirstRow.vnode.childNodes[1];
        expect(vnodeCell.innerHTML).toContain('Row 19');

        const moveNodes = deltas.filter(d => d.action === 'moveNode');
        const insertNodes = deltas.filter(d => d.action === 'insertNode');
        const removeNodes = deltas.filter(d => d.action === 'removeNode');
        const contentUpdates = deltas.filter(d => d.textContent || d.innerHTML);

        // STRICT ASSERTION
        expect(moveNodes.length).toBe(0); // Rows stay in place
        expect(insertNodes.length).toBe(0);
        expect(removeNodes.length).toBe(0);

        expect(contentUpdates.length).toBeGreaterThan(0); // Content updates
        // 14 rows * 3 cols = 42 updates expected
        expect(contentUpdates.length).toBeLessThanOrEqual(50);
    });

    test('Runtime Filter: Should hide unused rows without removing them', async () => {
        const deltas = await captureDeltas(async () => {
            // Filter to show only 2 items
            store.filters = [{
                property: 'id',
                operator: '<',
                value   : 2
            }];
        });

        expect(grid.body.store.count).toBe(2);

        // Verify Visible Row (Index 0)
        const visibleRow = grid.body.items.find(r => r.rowIndex === 0);
        expect(visibleRow.record.name).toBe('Row 0');
        expect(visibleRow.vdom.style.display).toBeNull(); // Should be visible (null removes display:none)

        // Verify Hidden Row (Index 2 - effectively unused/recycled to empty)
        // With Fixed-DOM-Order, unused items in the pool have rowIndex = -1
        const hiddenRow = grid.body.items.find(r => r.rowIndex === -1);
        expect(hiddenRow).toBeDefined();
        expect(hiddenRow.vdom.style.display).toBe('none');
        expect(hiddenRow.vnode.style.display).toBe('none');

        const moveNodes = deltas.filter(d => d.action === 'moveNode');
        const insertNodes = deltas.filter(d => d.action === 'insertNode');
        const removeNodes = deltas.filter(d => d.action === 'removeNode');
        const displayUpdates = deltas.filter(d => d.style && d.style.display === 'none');
        const contentUpdates = deltas.filter(d => d.textContent || d.innerHTML);

        // STRICT ASSERTION
        expect(moveNodes.length).toBe(0);
        expect(insertNodes.length).toBe(0);
        expect(removeNodes.length).toBe(0); // No DOM removal

        expect(displayUpdates.length).toBeGreaterThan(0); // Unused rows hidden
        // We have 14 rows total (10 visible + 4 buffer).
        // 2 remain visible. 12 should be hidden.
        // Content updates for the 2 remaining rows (2 * 3 = 6).
        // Total deltas roughly 18-20.
        expect(deltas.length).toBeLessThanOrEqual(30);
    });

    test('Store append preserves grid scroll while replacement still requests a reset', async () => {
        const
            originalScrollTo = Neo.main.DomAccess.scrollTo,
            originalRead     = store.pipeline.read,
            scrollCalls      = [];

        Neo.main.DomAccess.scrollTo = data => scrollCalls.push(data);

        try {
            // Let any mount-time work settle before observing load-driven scroll requests.
            await grid.timeout(70);

            store.pipeline.read = async () => ({
                data      : [{id: 20, name: 'Row 20', score: 200}],
                totalCount: 21
            });

            await store.load({append: true, params: {page: 2}});
            await grid.timeout(70);

            expect(store.items.map(item => item.id)).toEqual(Array.from({length: 21}, (_, index) => index));
            expect(scrollCalls, 'append is a continuation and must not request a top reset').toEqual([]);

            store.pipeline.read = async () => ({
                data      : [{id: 100, name: 'Replacement row', score: 1000}],
                totalCount: 1
            });

            await store.load({params: {page: 1}});
            await grid.timeout(70);

            expect(store.items.map(item => item.id)).toEqual([100]);
            expect(scrollCalls.length, 'ordinary replacement keeps its top-reset behavior').toBeGreaterThan(0);
            expect(scrollCalls.every(({direction, value}) => direction === 'top' && value === 0)).toBe(true)
        } finally {
            store.pipeline.read          = originalRead;
            Neo.main.DomAccess.scrollTo = originalScrollTo
        }
    });

    test('in-memory continuation reprojects fresh records without a top reset; ordinary assignment still resets', async () => {
        const originalScrollTo = Neo.main.DomAccess.scrollTo, scrollCalls = [];
        Neo.main.DomAccess.scrollTo = data => scrollCalls.push(data);

        try {
            await grid.timeout(70);
            const previous = store.get(5), data = Array.from({length: 30}, (_, id) => ({id, name: `New row ${id}`, score: id}));

            store.setData(data, {continuation: true});
            await grid.timeout(70);

            expect(store.count).toBe(30);
            expect(store.get(5)).not.toBe(previous);
            expect(grid.body.items.find(row => row.rowIndex === 5).record).toBe(store.get(5));
            expect(scrollCalls).toEqual([]);

            store.setData([{id: 100, name: 'New reading window', score: 1}]);
            await grid.timeout(70);

            expect(store.items.map(item => item.id)).toEqual([100]);
            expect(scrollCalls.length).toBeGreaterThan(0);
            expect(scrollCalls.every(({direction, value}) => direction === 'top' && value === 0)).toBe(true)
        } finally {
            Neo.main.DomAccess.scrollTo = originalScrollTo
        }
    });

    test('a producer\'s continuation add and trim keep the grid scroll; an ordinary add still resets it', async () => {
        const originalScrollTo = Neo.main.DomAccess.scrollTo, scrollCalls = [];
        Neo.main.DomAccess.scrollTo = data => scrollCalls.push(data);

        try {
            await grid.timeout(70);

            store.asContinuation(() => {
                store.add({id: 100, name: 'Live row', score: 1000});
                store.splice(0, 1)
            });
            await grid.timeout(70);

            expect(store.get(100)).toBeTruthy();
            expect(store.get(0)).toBeFalsy();
            expect(scrollCalls, 'a continuation must not request a top reset').toEqual([]);

            store.add({id: 101, name: 'Ordinary row', score: 1001});
            await grid.timeout(70);

            expect(scrollCalls.length, 'an ordinary add keeps its top-reset behavior').toBeGreaterThan(0);
            expect(scrollCalls.every(({direction, value}) => direction === 'top' && value === 0)).toBe(true)
        } finally {
            Neo.main.DomAccess.scrollTo = originalScrollTo
        }
    });
});

test.describe('Grid & TreeStore Bulk Projection Interactions', () => {
    let grid, store;

    class TreeStoreBulkProjectionModel extends TreeModel {
        static config = {
            className: 'Test.Unit.Grid.StoreInteractions.TreeStoreBulkProjectionModel',
            fields: [
                {name: 'id',   type: 'String'},
                {name: 'name', type: 'String'}
            ]
        }
    }

    const BulkProjectionModel = Neo.setupClass(TreeStoreBulkProjectionModel);

    test.beforeEach(async () => {
        store = Neo.create(TreeStore, {
            autoInitRecords: false,
            data           : [{
                id: '1', name: 'Root A', isLeaf: false, collapsed: true
            }, {
                id: '1-1', parentId: '1', name: 'Child A1', isLeaf: true
            }, {
                id: '2', name: 'Root B', isLeaf: false, collapsed: true
            }, {
                id: '2-1', parentId: '2', name: 'Child B1', isLeaf: true
            }],
            model: BulkProjectionModel
        });

        grid = Neo.create(GridContainer, {
            appName          : 'GridStoreInteractionsTest',
            bufferColumnRange: 0,
            bufferRowRange   : 1,
            columns          : [{
                dataField: 'name',
                text     : 'Tree',
                type     : 'tree',
                width    : 250
            }],
            height            : 240,
            rowHeight         : 40,
            store,
            width             : 300
        });

        await grid.initVnode();
        grid.mounted = true;

        grid.body.columnPositions.clear();
        grid.body.columnPositions.add([{
            dataField: 'name',
            width    : 250,
            x        : 0
        }]);

        grid.body.containerWidth  = 300;
        grid.view.availableHeight = 200;

        await grid.timeout(50);
    });

    test.afterEach(async () => {
        await grid.timeout(20);
        grid?.destroy();
        store?.destroy();
    });

    test('toggling helper lines updates mounted tree components without changing their records', async () => {
        const column = grid.columns.get('name'),
              cells  = grid.body.items.filter(row => row.record).map(row => ({
                  cell: row.components.name, record: row.record, row, version: row.record.version
              }));

        expect(cells).toHaveLength(2);
        for (const show of [false, true]) {
            column.showHelperLines = show;
            await expect.poll(() => cells.map(({cell}) => cell.vnode.className.includes('show-helper-lines'))).toEqual([show, show]);

            for (const {cell, row, record, version} of cells) {
                expect(row.components.name).toBe(cell);
                expect(row.record).toBe(record);
                expect(record.version).toBe(version);
                expect(cell.showHelperLines).toBe(show)
            }
        }
    });

    test('TreeStore bulk projections refresh same-record tree cell state', async () => {
        const firstRow      = grid.body.items.find(row => row.rowIndex === 0),
              treeComponent = firstRow.components.name;

        expect(treeComponent.collapsed).toBe(true);
        expect(treeComponent.vdom.cn[1].cls).toContain('is-collapsed');

        store.expandAll();
        await grid.timeout(50);

        expect(firstRow.record).toBe(store.getAt(0));
        expect(treeComponent.collapsed).toBe(false);
        expect(treeComponent.vdom.cn[1].cls).toContain('is-expanded');

        store.collapseAll();
        await grid.timeout(50);

        expect(firstRow.record).toBe(store.getAt(0));
        expect(treeComponent.collapsed).toBe(true);
        expect(treeComponent.vdom.cn[1].cls).toContain('is-collapsed');
    });
});
