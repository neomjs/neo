import {setup} from '../../../setup.mjs';

setup({
    neoConfig: {
        unitTestMode: true
    },
    appConfig: {
        name: 'TableCellModelNavEmptyStoreTest'
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../../src/Neo.mjs';
import * as core          from '../../../../../src/core/_export.mjs';
import CellColumnModel    from '../../../../../src/selection/table/CellColumnModel.mjs';
import CellColumnRowModel from '../../../../../src/selection/table/CellColumnRowModel.mjs';
import CellModel          from '../../../../../src/selection/table/CellModel.mjs';
import CellRowModel       from '../../../../../src/selection/table/CellRowModel.mjs';
import ComponentManager   from '../../../../../src/manager/Component.mjs';
import RowModel           from '../../../../../src/selection/table/RowModel.mjs';
import Store              from '../../../../../src/data/Store.mjs';
import TableContainer     from '../../../../../src/table/Container.mjs';

/**
 * @summary Arrow-key navigation of `Neo.selection.table.CellModel` on empty stores, empty columns,
 * stale selections, and normal wrap-around.
 *
 * Drives the model with a mock table body over a real `Neo.data.Store`. `getCellId` / `getRecordId`
 * mirror `Neo.table.Body` well enough that a missing record still produces an unsafe id without the
 * empty-store guards.
 */
class MockTableBody extends Neo.core.Base {
    static observable = true;

    static config = {
        className: 'Test.Unit.Selection.Table.CellModel.MockTableBody'
    }

    domListeners = [];
    parent       = null;
    silentSelect = true;
    store        = null;

    getCellId(record, dataField) {
        return `${this.id}__${this.getRecordId(record)}__${dataField}`
    }

    getDataField(cellId) {
        return cellId.split('__')[2]
    }

    getRecordId(record) {
        return this.store.getKey(record)
    }

    getRowId(record) {
        return `row__${this.getRecordId(record)}`
    }

    getVdomChild(id) {
        for (const row of this.vdom?.cn ?? []) {
            if (row.id === id) return row;

            const cell = row.cn.find(node => node.id === id);
            if (cell) return cell
        }

        return null
    }

    update() {}
}
MockTableBody = Neo.setupClass(MockTableBody);

/**
 * @param {Number} count
 * @returns {Object[]}
 */
const createData = count => Array.from({length: count}, (_, id) => ({id: String(id), name: `Row ${id}`}));

/**
 * @param {String[]} dataFields
 * @returns {Object}
 */
const createParent = dataFields => ({
    columns: dataFields.map(dataField => ({dataField})),
    on() {},
    un() {}
});

test.describe('Neo.selection.table.CellModel navigation', () => {
    let model, store, view;

    test.beforeEach(() => {
        store = Neo.create(Store, {
            keyProperty: 'id',
            model      : {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]}
        });

        view        = Neo.create(MockTableBody);
        view.store  = store;
        view.parent = createParent(['name', 'id']);
        ComponentManager.register(view);

        model      = Neo.create(CellModel);
        model.view = view
    });

    test.afterEach(() => {
        model.destroy();
        view.destroy();
        store.destroy()
    });

    test('an empty store with no selection: column and row keys return without a change', () => {
        expect(() => {
            model.onNavKeyColumn(1);
            model.onNavKeyColumn(-1);
            model.onNavKeyRow(1);
            model.onNavKeyRow(-1)
        }).not.toThrow();

        expect(model.items).toEqual([])
    });

    test('an empty column set with rows: column and row keys return without a change', () => {
        store.add(createData(2));
        view.parent = createParent([]);

        expect(() => {
            model.onNavKeyColumn(1);
            model.onNavKeyRow(1)
        }).not.toThrow();

        expect(model.items).toEqual([])
    });

    test('a store emptied after a cell was selected: both axes return and keep the stale id', () => {
        store.add(createData(3));

        const cellId = view.getCellId(store.getAt(1), 'name');
        model.items.push(cellId);
        store.clear();

        expect(store.getCount()).toBe(0);

        expect(() => {
            model.onNavKeyColumn(1);
            model.onNavKeyRow(1)
        }).not.toThrow();

        expect(model.items).toEqual([cellId])
    });

    test('a populated store that lost the selected record moves to a record it holds', () => {
        store.add(createData(4));

        const staleId = view.getCellId(store.getAt(3), 'name');
        model.select(staleId);
        store.remove('3');

        const expected = view.getCellId(store.getAt(0), 'name');
        for (const navigate of ['onKeyDownLeft', 'onKeyDownRight', 'onKeyDownUp', 'onKeyDownDown']) {
            model.items.splice(0, model.items.length, staleId);
            model[navigate]();
            expect(model.items, navigate).toEqual([expected])
        }
    });

    test('vertical keys recover when the selected column disappears', () => {
        store.add(createData(3));

        const record  = store.getAt(1);
        const staleId = view.getCellId(record, 'name');
        view.parent = createParent(['id']);

        for (const navigate of ['onKeyDownUp', 'onKeyDownDown']) {
            model.items.splice(0, model.items.length, staleId);
            model[navigate]();
            expect(model.items, navigate).toEqual([view.getCellId(record, 'id')])
        }
    });

    test('a table that loses every column keeps its selection and emits no selection event', () => {
        store.add(createData(2));
        const cellId = view.getCellId(store.getAt(0), 'name');
        model.select(cellId);
        view.parent = createParent([]);
        let events = 0;
        model.on('selectionChange', () => events++);

        model.onKeyDownUp();
        model.onKeyDownDown();
        model.onKeyDownLeft();
        model.onKeyDownRight();

        expect(model.items).toEqual([cellId]);
        expect(events).toBe(0)
    });

    test('a populated store wraps columns forward and backward', () => {
        store.add(createData(2));
        model.items.push(view.getCellId(store.getAt(0), 'name'));

        model.onNavKeyColumn(1);
        expect(model.items[0].endsWith('__id')).toBe(true);

        model.onNavKeyColumn(1);
        expect(model.items[0].endsWith('__name')).toBe(true);

        model.onNavKeyColumn(-1);
        expect(model.items[0].endsWith('__id')).toBe(true)
    });

    test('a populated store wraps rows forward and backward, including the record keyed 0', () => {
        store.add(createData(3));
        model.items.push(view.getCellId(store.getAt(2), 'name'));

        model.onNavKeyRow(1);
        expect(model.items[0].split('__')[1]).toBe('0');

        model.onNavKeyRow(-1);
        expect(model.items[0].split('__')[1]).toBe('2');

        model.onNavKeyRow(-1);
        expect(model.items[0].split('__')[1]).toBe('1')
    });

    test('a populated store with no selection starts from the first column and first row', () => {
        store.add(createData(3));

        model.onNavKeyColumn(1);
        expect(model.items[0]).toBe(view.getCellId(store.getAt(0), 'id'));

        model.items.length = 0;

        model.onNavKeyRow(1);
        expect(model.items[0]).toBe(view.getCellId(store.getAt(1), 'name'))
    });

    for (const ModelClass of [CellColumnModel, CellRowModel, CellColumnRowModel]) {
        test(`${ModelClass.prototype.className} keeps the highlights aligned during recovery and does nothing when empty`, () => {
            model.destroy();
            model = Neo.create(ModelClass);
            model.view = view;
            store.add(createData(3));
            const last     = store.getAt(2);
            const lastCell = view.getCellId(last, 'name');
            view.vdom = {cn: [0, 1, 2].map(index => {
                const record = store.getAt(index);
                return {id: view.getRowId(record), cn: ['name', 'id'].map(field => ({id: view.getCellId(record, field)}))}
            })};
            model.select(lastCell);
            model.selectRow?.(view.getRowId(last), true);
            store.remove('2');
            view.vdom.cn.pop();

            model.onKeyDownLeft();

            const first = store.getAt(0);
            expect(model.items).toEqual([view.getCellId(first, 'name')]);
            if (model.selectedRowIds) expect(model.selectedRowIds).toEqual([view.getRowId(first)]);
            if (model.selectedColumnCellIds) {
                expect(model.selectedColumnCellIds).toEqual([first, store.getAt(1)].map(record => view.getCellId(record, 'name')))
            }

            const selectedCells       = [...model.items];
            const selectedRows        = [...(model.selectedRowIds ?? [])];
            const selectedColumnCells = [...(model.selectedColumnCellIds ?? [])];
            store.clear();
            view.vdom.cn = [];

            model.onKeyDownUp();
            model.onKeyDownLeft();

            expect(model.items).toEqual(selectedCells);
            expect(model.selectedRowIds ?? []).toEqual(selectedRows);
            expect(model.selectedColumnCellIds ?? []).toEqual(selectedColumnCells)
        })
    }

    test('row navigation recovers when a removed row id still points to an occupied index', async () => {
        store.add(createData(4));
        const table = Neo.create(TableContainer, {
            appName   : 'TableCellModelNavEmptyStoreTest',
            bodyConfig: {selectionModel: {module: RowModel}},
            columns   : [{dataField: 'name', text: 'Name'}],
            store
        });
        await Promise.resolve();

        const {DomAccess}        = Neo.main;
        const {scrollToTableRow} = DomAccess;
        DomAccess.scrollToTableRow = () => {};

        try {
            const {body}           = table;
            const {selectionModel} = body;
            body.createViewData();
            selectionModel.select(body.getRowId(store.getAt(1)));

            selectionModel.onKeyDownDown();
            expect(selectionModel.items).toEqual([body.getRowId(store.getAt(2))]);

            store.remove('2');
            selectionModel.onKeyDownUp();
            expect(selectionModel.items).toEqual([body.getRowId(store.getAt(0))])
        } finally {
            await table.body.promiseUpdate();
            table.destroy();
            if (scrollToTableRow === undefined) {
                delete DomAccess.scrollToTableRow
            } else {
                DomAccess.scrollToTableRow = scrollToTableRow
            }
        }
    })
});
