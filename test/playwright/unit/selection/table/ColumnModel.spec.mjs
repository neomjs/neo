import {setup} from '../../../setup.mjs';

setup({
    neoConfig: {
        unitTestMode: true
    },
    appConfig: {
        name: 'TableColumnModelNavEmptyColumnsTest'
    }
});

import {test, expect}   from '@playwright/test';
import Neo              from '../../../../../src/Neo.mjs';
import * as core        from '../../../../../src/core/_export.mjs';
import ColumnModel      from '../../../../../src/selection/table/ColumnModel.mjs';
import ComponentManager from '../../../../../src/manager/Component.mjs';
import Store            from '../../../../../src/data/Store.mjs';

/**
 * @summary Arrow-key column navigation of `Neo.selection.table.ColumnModel` on empty column sets,
 * missing vdom, and normal wrap-around.
 */
class MockTableBody extends Neo.core.Base {
    static observable = true;

    static config = {
        className: 'Test.Unit.Selection.Table.ColumnModel.MockTableBody'
    }

    domListeners = [];
    parent       = null;
    silentSelect = true;
    store        = null;
    vdom         = {cn: []};

    getDataField(cellId) {
        return cellId.split('__')[2]
    }

    getVdomChild() {
        return null
    }

    /**
     * @param {String[]} dataFields
     * @param {Number} rowCount
     */
    setColumnVdom(dataFields, rowCount=2) {
        this.vdom = {
            cn: Array.from({length: rowCount}, (_, row) => ({
                id: `row__${row}`,
                cn: dataFields.map(dataField => ({
                    id: `cell__${row}__${dataField}`,
                    dataField
                }))
            }))
        }
    }

    update() {}
}
MockTableBody = Neo.setupClass(MockTableBody);

/**
 * @param {String[]} dataFields
 * @returns {Object}
 */
const createParent = dataFields => ({
    columns: dataFields.map(dataField => ({dataField})),
    on() {},
    un() {}
});

test.describe('Neo.selection.table.ColumnModel#onNavKeyColumn', () => {
    let model, store, view;

    test.beforeEach(() => {
        store = Neo.create(Store, {
            keyProperty: 'id',
            model      : {fields: [{name: 'id', type: 'Number'}, {name: 'name', type: 'String'}]}
        });

        view        = Neo.create(MockTableBody);
        view.store  = store;
        view.parent = createParent(['name', 'id']);
        view.setColumnVdom(['name', 'id']);
        ComponentManager.register(view);

        model      = Neo.create(ColumnModel);
        model.view = view
    });

    test.afterEach(() => {
        model.destroy();
        view.destroy();
        store.destroy()
    });

    test('an empty column set: both keys return without a change', () => {
        view.parent = createParent([]);
        view.setColumnVdom([]);
        let events = 0;
        model.on('noChange', () => events++);
        model.on('selectionChange', () => events++);

        expect(() => {
            model.onNavKeyColumn(1);
            model.onNavKeyColumn(-1)
        }).not.toThrow();

        expect(model.items).toEqual([]);
        expect(events).toBe(0)
    });

    test('an empty table with columns keeps its selection and emits no selection event', () => {
        model.select('cell__0__name');
        view.setColumnVdom(['name', 'id'], 0);
        let events = 0;
        model.on('selectionChange', () => events++);
        model.on('noChange', () => events++);

        model.onKeyDownLeft();
        model.onKeyDownRight();

        expect(model.items).toEqual(['cell__0__name']);
        expect(events).toBe(0)
    });

    test('a missing vdom: both keys return without a change', () => {
        view.vdom = null;

        expect(() => {
            model.onNavKeyColumn(1);
            model.onNavKeyColumn(-1)
        }).not.toThrow();

        expect(model.items).toEqual([])
    });

    test('a populated column set wraps forward and backward', () => {
        model.items.push('cell__0__name');

        model.onNavKeyColumn(1);
        expect(model.items).toEqual(['cell__0__id', 'cell__1__id']);

        model.onNavKeyColumn(1);
        expect(model.items).toEqual(['cell__0__name', 'cell__1__name']);

        model.onNavKeyColumn(-1);
        expect(model.items).toEqual(['cell__0__id', 'cell__1__id'])
    });

    test('no selection starts from the first column then steps', () => {
        model.onNavKeyColumn(1);
        expect(model.items).toEqual(['cell__0__id', 'cell__1__id']);

        model.items.length = 0;

        model.onNavKeyColumn(-1);
        expect(model.items).toEqual(['cell__0__id', 'cell__1__id'])
    });

    test('both keys recover to the first column when the selected column disappears', () => {
        view.parent = createParent(['name', 'id', 'status']);
        view.setColumnVdom(['name', 'id', 'status']);

        for (const navigate of ['onKeyDownLeft', 'onKeyDownRight']) {
            model.items.splice(0, model.items.length, 'cell__0__gone');
            model[navigate]();
            expect(model.items, navigate).toEqual(['cell__0__name', 'cell__1__name'])
        }
    })
});
