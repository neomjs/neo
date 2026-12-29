import {setup} from '../../../setup.mjs';

const appName = 'GridJumpKeysTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : appName,
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../../src/Neo.mjs';
import * as core          from '../../../../../src/core/_export.mjs';
import InstanceManager    from '../../../../../src/manager/Instance.mjs';
import CellColumnModel    from '../../../../../src/selection/grid/CellColumnModel.mjs';
import CellColumnRowModel from '../../../../../src/selection/grid/CellColumnRowModel.mjs';
import CellModel          from '../../../../../src/selection/grid/CellModel.mjs';
import CellRowModel       from '../../../../../src/selection/grid/CellRowModel.mjs';
import ColumnModel        from '../../../../../src/selection/grid/ColumnModel.mjs';
import GridContainer      from '../../../../../src/grid/Container.mjs';
import RowModel           from '../../../../../src/selection/grid/RowModel.mjs';
import Store              from '../../../../../src/data/Store.mjs';
import VdomHelper         from '../../../../../src/vdom/Helper.mjs';
import DomApiVnodeCreator from '../../../../../src/vdom/util/DomApiVnodeCreator.mjs';

/**
 * @summary Home, End and the page keys of the grid selection models, away from the plain case: which keys a model
 * takes, what they do at the ends, without a selection, and with a selection the store no longer shows.
 *
 * What the keys look like on screen is in `test/playwright/e2e/grid/KeyboardJumps.spec.mjs`. The grid holds 100 rows of
 * 40px in a view of 360px, so a page is 9 rows.
 */
test.describe('Neo.selection.grid: Home, End, PageUp and PageDown', () => {
    const KEYS = 'Ctrl+End Ctrl+Home End Home PageDown PageUp';

    let grid, model, store, view;

    /**
     * @param {Object} [viewConfig]
     * @returns {Promise<void>}
     */
    const createGrid = async viewConfig => {
        store = Neo.create(Store, {
            data       : Array.from({length: 100}, (_, id) => ({flag: false, id, name: `Row ${id}`, note: `Note ${id}`})),
            keyProperty: 'id',
            model      : {fields: [
                {name: 'flag', type: 'Boolean'},
                {name: 'id',   type: 'Integer'},
                {name: 'name', type: 'String'},
                {name: 'note', type: 'String'}
            ]}
        });

        grid = Neo.create(GridContainer, {
            appName,
            height       : 400,
            rowHeight    : 40,
            store,
            useInternalId: false,
            view         : viewConfig,
            width        : 600,

            columns: [
                {dataField: 'id',   text: 'ID',   width: 100, locked: 'start'},
                {dataField: 'name', text: 'Name', width: 200},
                {dataField: 'note', text: 'Note', width: 200}
            ]
        });

        await grid.initVnode();
        grid.mounted = true;

        await grid.headerToolbar.passSizeToBody();
        ({view} = grid);
        view.bodies.forEach(body => {body.containerWidth = 600});
        view.availableHeight = 360;
        await grid.timeout(50);

        model = view.selectionModel
    };

    /**
     * Hands a key to the View as the main thread reports it: from the focused View, unless `path` says otherwise.
     * @param {String} key
     * @param {Object} [data]
     */
    const press = (key, data) => view.keys.onKeyDown({key, path: [viewNode()], ...data});

    const viewNode = () => ({data: {...view.vdom.data}, id: view.id, tagName: 'div'});

    test.afterEach(async () => {
        await expect.poll(() => view.isVdomUpdating || view.needsVdomUpdate).toBe(false);
        grid.destroy();
        store.destroy()
    });

    test('the View names the keys of its model to the main thread, and none for a model without them', async () => {
        await createGrid();
        expect(view.vdom.data.neoWorkerKeys, 'the default RowModel').toBe(KEYS);

        for (const [module, keys] of [
            [ColumnModel, null], [CellModel, KEYS], [CellColumnModel, KEYS], [CellRowModel, KEYS], [CellColumnRowModel, KEYS]
        ]) {
            view.selectionModel = {module};
            expect(view.vdom.data.neoWorkerKeys, module.name).toBe(keys)
        }

        view.selectionModel = null;
        expect(view.vdom.data.neoWorkerKeys, 'no model').toBeUndefined()
    });

    test('a key the browser keeps moves nothing, and does not reach an open edit', async () => {
        await createGrid();

        let asked = 0;

        model.canNavigate = () => {asked++; return true};
        model.selectRow(20);

        press('End', {shiftKey: true});
        press('End', {altKey: true});
        press('End', {metaKey: true});
        press('PageDown', {ctrlKey: true});
        press('End', {path: [{tagName: 'input'}, viewNode()]});
        press('End', {path: [{isContentEditable: true, tagName: 'div'}, viewNode()]});
        press('End', {path: [{data: {neoWorkerKeys: 'Enter'}, id: 'nested', tagName: 'div'}, viewNode()]});

        expect(model.selectedRows).toEqual([20]);
        expect(asked).toBe(0);

        press('End', {path: [{id: 'button', tagName: 'button'}, viewNode()]});
        expect(model.selectedRows, 'from a node inside of the grid').toEqual([99]);
        expect(asked).toBe(1)
    });

    test('without a selection, the keys start from the first row', async () => {
        await createGrid();

        for (const [key, row] of [['Home', 0], ['End', 99], ['PageDown', 9], ['PageUp', 0]]) {
            model.deselectAllRows(true);
            press(key);
            expect(model.selectedRows, key).toEqual([row])
        }
    });

    test('a selected row the store filtered out: the keys go to rows it shows', async () => {
        await createGrid();

        for (const [key, row] of [['Home', 0], ['End', 98], ['PageUp', 0]]) {
            store.clearFilters();
            model.selectRow(99);
            store.filters = [{operator: '<', property: 'id', value: 99}];
            press(key);
            expect(model.selectedRows, key).toEqual([row])
        }
    });

    test('a selected cell whose row the store filtered out: the keys go to rows it shows', async () => {
        await createGrid({selectionModel: {module: CellModel}});

        for (const [key, ctrlKey, row, dataField] of [
            ['Home', false, 0, 'id'], ['End', false, 0, 'note'], ['Home', true, 0, 'id'], ['End', true, 98, 'note']
        ]) {
            store.clearFilters();
            model.select(view.getLogicalCellId(store.get(99), 'name'));
            store.filters = [{operator: '<', property: 'id', value: 99}];
            press(key, {ctrlKey});
            expect(model.items, `${ctrlKey ? 'Ctrl+' : ''}${key}`).toEqual([view.getLogicalCellId(store.get(row), dataField)])
        }
    });

    test('an empty store: no key throws or selects', async () => {
        for (const module of [RowModel, CellModel, CellColumnRowModel]) {
            await createGrid({selectionModel: {module}});
            store.clear();

            for (const key of ['End', 'Home', 'PageDown', 'PageUp']) {
                expect(() => {press(key); press(key, {ctrlKey: true})}, `${module.name} ${key}`).not.toThrow()
            }

            expect(model.items).toEqual([]);
            expect(model.selectedRows).toEqual([])
        }
    });

    test('a key at the end of its way brings the row back into view, and reports no selection', async () => {
        await createGrid();

        let selected = 0;

        view.on('select', () => {selected++});

        press('End');
        press('End');
        press('PageDown');
        expect(selected).toBe(1);
        expect(view.scrollTop).toBe(100 * 40 - 360);

        view.syncBodies(0);
        press('End');
        expect(view.scrollTop).toBe(100 * 40 - 360);
        expect(selected).toBe(1)
    });

    test('under a selected-record field, a key selects and scrolls, and a second one keeps the selection', async () => {
        for (const module of [RowModel, CellRowModel]) {
            await createGrid({selectedRecordField: 'flag', selectionModel: {module}});

            press('End', {ctrlKey: true});
            expect(store.get(99).flag, module.name).toBe(true);
            expect(view.scrollTop, module.name).toBe(100 * 40 - 360);

            press('End', {ctrlKey: true});
            expect(store.get(99).flag, `${module.name}, again`).toBe(true);
            expect(model.selectedRows, module.name).toEqual([99])
        }
    });

    test('a model of cells, rows and columns moves all three at once, from the selected cell', async () => {
        await createGrid({selectionModel: {module: CellColumnRowModel}});

        let changes = 0;

        // Escape from an edit selects the cell alone, so the row selection can be elsewhere
        model.selectRow(3);
        model.select(view.getLogicalCellId(store.get(20), 'name'));
        model.on('selectionChange', () => {changes++});

        press('End', {ctrlKey: true});
        expect(model.items).toEqual([view.getLogicalCellId(store.get(99), 'note')]);
        expect(model.selectedColumns).toEqual(['note']);
        expect(model.selectedRows).toEqual([99]);

        press('Home');
        expect(model.items).toEqual([view.getLogicalCellId(store.get(99), 'id')]);
        expect(model.selectedColumns).toEqual(['id']);
        expect(model.selectedRows).toEqual([99]);

        press('PageUp');
        expect(model.items).toEqual([view.getLogicalCellId(store.get(90), 'id')]);
        expect(model.selectedColumns).toEqual(['id']);
        expect(model.selectedRows).toEqual([90])
    });

    test('the selection travels in the update which moves the rows', async () => {
        for (const module of [RowModel, CellRowModel]) {
            await createGrid({selectionModel: {module}});

            let collect = view.getVdomUpdatePayload.bind(view),
                updates = 0;

            view.getVdomUpdatePayload = (...args) => {updates++; return collect(...args)};

            press('End', {ctrlKey: true});
            await view.promiseUpdate();

            expect(updates, module.name).toBe(1);
            expect(view.bodies.map(body => body.items.find(row => row.record?.id === 99)?.vdom.cls.includes('neo-selected')),
                `${module.name}: painted in both regions`).toEqual([true, true])
        }
    })
});
