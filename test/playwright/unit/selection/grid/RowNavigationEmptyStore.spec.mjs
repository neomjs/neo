import {setup} from '../../../setup.mjs';

setup({
    neoConfig: {
        unitTestMode: true
    },
    appConfig: {
        name: 'GridRowNavigationEmptyStoreTest'
    }
});

import {test, expect}   from '@playwright/test';
import Neo              from '../../../../../src/Neo.mjs';
import * as core        from '../../../../../src/core/_export.mjs';
import CellRowModel     from '../../../../../src/selection/grid/CellRowModel.mjs';
import ComponentManager from '../../../../../src/manager/Component.mjs';
import RowModel         from '../../../../../src/selection/grid/RowModel.mjs';
import Store            from '../../../../../src/data/Store.mjs';

/**
 * @summary The Up and Down keys of the grid RowModel and CellRowModel on an empty store, a store that lost the
 * selected row, and a populated store.
 *
 * Drives the models with a mock view over a real `Neo.data.Store`. Like `Neo.grid.View#getRecordId` without a body,
 * the mock reads the key of the record it gets, so it throws for `undefined` as the real View does. The grid has no
 * visible column, so only the row step runs: the cell step of CellModel already returns early for an empty store.
 */
class MockGridView extends Neo.core.Base {
    static observable = true;

    static config = {
        className          : 'Test.Unit.Selection.Grid.RowNavigationEmptyStore.MockGridView',
        selectedRecordField: 'selected'
    }

    bodies       = [];
    domListeners = [];
    scrolled     = [];
    store        = null;

    // No visible column: CellModel#onNavKeyRow, which CellRowModel calls after its row step, returns early
    gridContainer = {columns: {items: []}, on() {}, un() {}};

    flushRowUpdates() {}

    getRecordId(record) {
        return this.store.getKey(record)
    }

    scrollByRows(index, step) {
        this.scrolled.push([index, step])
    }
}
MockGridView = Neo.setupClass(MockGridView);

/**
 * @param {Number} count the number of records
 * @returns {Object[]} records with the ids 0 to count - 1, so the first one is keyed 0
 */
const createData = count => Array.from({length: count}, (_, id) => ({id, name: `Row ${id}`}));

[RowModel, CellRowModel].forEach(ModelClass => {
    const name = ModelClass.prototype.className;

    test.describe(`${name}#onNavKeyRow`, () => {
        let model, store, view;

        test.beforeEach(() => {
            store = Neo.create(Store, {
                keyProperty: 'id',
                model      : {fields: [{name: 'id', type: 'Number'}, {name: 'name', type: 'String'}]}
            });

            view       = Neo.create(MockGridView);
            view.store = store;
            ComponentManager.register(view);

            model      = Neo.create(ModelClass);
            model.view = view
        });

        test.afterEach(() => {
            model.destroy();
            view.destroy();
            store.destroy()
        });

        test('an empty store with no selection: both keys return without a change', () => {
            expect(() => {
                model.onNavKeyRow(1);
                model.onNavKeyRow(-1)
            }).not.toThrow();

            expect(model.selectedRows).toEqual([]);
            expect(view.scrolled).toEqual([])
        });

        test('a store emptied after a row was selected: both keys return and keep the stale id', () => {
            store.add(createData(3));
            model.selectRow(1);
            store.clear();

            expect(store.getCount()).toBe(0);

            expect(() => {
                model.onNavKeyRow(1);
                model.onNavKeyRow(-1)
            }).not.toThrow();

            expect(model.selectedRows).toEqual([1]);
            expect(view.scrolled).toEqual([])
        });

        test('a populated store that lost the selected row moves to a row it holds in both directions', () => {
            store.add(createData(4));
            model.selectRow(3);
            store.remove(3);

            [1, -1].forEach(step => {
                model.selectedRows.splice(0, model.selectedRows.length, 3);
                model.onNavKeyRow(step);

                expect(model.selectedRows).toHaveLength(1);
                expect(store.get(model.selectedRows[0])).toBeTruthy()
            })
        });

        test('a populated store wraps from the last row to the first and back, including the record keyed 0', () => {
            store.add(createData(3));
            model.selectRow(2);

            model.onNavKeyRow(1);
            expect(model.selectedRows).toEqual([0]);

            model.onNavKeyRow(-1);
            expect(model.selectedRows).toEqual([2]);

            model.onNavKeyRow(-1);
            expect(model.selectedRows).toEqual([1])
        });

        test('a populated store with no selection starts from the first row', () => {
            store.add(createData(3));

            model.onNavKeyRow(1);
            expect(model.selectedRows).toEqual([1]);
        });

        test('a populated store with no selection steps up from the first row to the last one', () => {
            store.add(createData(3));

            model.onNavKeyRow(-1);
            expect(model.selectedRows).toEqual([2])
        })
    })
});
