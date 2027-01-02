/**
 * @summary Unit tests covering Neo.table.Container & Neo.table.Body lifecycle, colspan/dock, record-change, and renderer output fixes.
 * @see https://github.com/neomjs/neo/issues/24925
 */
import {setup} from '../../setup.mjs';

const appName = 'TableContainerAndBodyLifecycleTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : appName,
        vnodeInitialising: false
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import CellModel       from '../../../../src/selection/table/CellModel.mjs';
import Model           from '../../../../src/data/Model.mjs';
import Store           from '../../../../src/data/Store.mjs';
import StringFromVnode from '../../../../src/vdom/util/StringFromVnode.mjs';
import TableContainer  from '../../../../src/table/Container.mjs';
import VDomHelper      from '../../../../src/vdom/Helper.mjs';
import '../../../../src/manager/Instance.mjs';
import '../../../../src/vdom/util/DomApiVnodeCreator.mjs';

const modelConfig = {
    module: Model,
    fields: [
        {name: 'a',                    type: 'String'},
        {name: 'annotations.selected', type: 'Boolean'},
        {name: 'b',                    type: 'String'},
        {name: 'c',                    type: 'String'},
        {name: 'colspan',              type: 'Object'},
        {name: 'd',                    type: 'String'},
        {name: 'e',                    type: 'String'},
        {name: 'id',                   type: 'String'},
        {name: 'label',                type: 'String'},
        {name: 'name',                 type: 'String'},
        {name: 'score',                type: 'Integer'}
    ]
};

/**
 * Drains queued microtasks / dynamic import continuations without fixed sleeps.
 * @param {Number} [turns=8]
 * @returns {Promise<void>}
 */
async function flushMicrotasks(turns=8) {
    for (let i = 0; i < turns; i++) {
        await Promise.resolve()
    }
}

test.describe('Neo.table.Container & Neo.table.Body lifecycle, colspan/dock & update fixes (#24925)', () => {
    let tables = [],
        stores = [],
        priorDeleteCssRules,
        priorInsertCssRules;

    test.beforeEach(() => {
        priorDeleteCssRules = Neo.main.addon.Stylesheet.deleteCssRules;
        priorInsertCssRules = Neo.main.addon.Stylesheet.insertCssRules
    });

    test.afterEach(() => {
        Neo.main.addon.Stylesheet.deleteCssRules = priorDeleteCssRules;
        Neo.main.addon.Stylesheet.insertCssRules = priorInsertCssRules;

        tables.forEach(table => {
            if (!table.isDestroyed) {
                table.destroy()
            }
        });
        tables = [];

        stores.forEach(store => {
            if (!store.isDestroyed) {
                store.destroy()
            }
        });
        stores = []
    });

    function createStore(data=[{id: '1', name: 'Alpha', score: 10, label: 'L1'}]) {
        let store = Neo.create(Store, {
            keyProperty: 'id',
            model      : modelConfig,
            data
        });

        stores.push(store);
        return store
    }

    function createTable(config) {
        let table = Neo.create(TableContainer, {
            appName,
            ...config
        });

        tables.push(table);
        return table
    }

    test('AC-1a: config-built stores are owned and destroyed on replacement or destroy(), while borrowed stores survive with listeners detached', () => {
        let table = createTable({
            columns: [{dataField: 'name', text: 'Name'}],
            store  : {
                keyProperty: 'id',
                model      : modelConfig,
                data       : [{id: '1', name: 'One'}]
            }
        });

        let ownedStore1 = table.store;

        expect(ownedStore1 instanceof Store).toBe(true);
        expect(ownedStore1.isDestroyed).toBeFalsy();

        // Re-assigning the same owned store must keep it alive and owned
        table.store = ownedStore1;
        expect(ownedStore1.isDestroyed).toBeFalsy();

        // Replacing with another config destroys ownedStore1 and owns ownedStore2
        table.store = {
            keyProperty: 'id',
            model      : modelConfig,
            data       : [{id: '2', name: 'Two'}]
        };

        let ownedStore2 = table.store;

        expect(ownedStore1.isDestroyed).toBe(true);
        expect(ownedStore2 instanceof Store).toBe(true);
        expect(ownedStore2.isDestroyed).toBeFalsy();

        // Replacing with a caller-borrowed Store destroys ownedStore2, never the borrowed store
        let borrowedStore = createStore([{id: '3', name: 'Three'}]);

        table.store = borrowedStore;

        expect(ownedStore2.isDestroyed).toBe(true);
        expect(borrowedStore.isDestroyed).toBeFalsy();

        let table2 = createTable({
            columns: [{dataField: 'name', text: 'Name'}],
            store  : borrowedStore
        });

        // Destroy table and table2 and verify borrowedStore survives with zero listeners scoped to them
        let body2 = table2.body;

        table.destroy();
        table2.destroy();

        expect(borrowedStore.isDestroyed).toBeFalsy();

        let eventMap = borrowedStore[Object.getOwnPropertySymbols(borrowedStore).find(sym => sym.description === 'eventMap')] || {};

        for (const eventName of ['filter', 'load', 'recordChange', 'rowsChange', 'recordBaselineChange']) {
            let scoped = (eventMap[eventName] || []).filter(entry =>
                entry.scope === table || entry.scope === table2 || entry.scope === body2
            );

            expect(scoped, `leaked ${eventName} listeners on borrowed store`).toEqual([])
        }

        // Destroying a table with an owned store destroys the owned store
        let table3 = createTable({
            columns: [{dataField: 'name', text: 'Name'}],
            store  : {
                keyProperty: 'id',
                model      : modelConfig,
                data       : [{id: '4', name: 'Four'}]
            }
        });

        let ownedStore3 = table3.store;

        table3.destroy();

        expect(ownedStore3.isDestroyed).toBe(true);

        // Pre-destroyed owned store does not throw on table.destroy()
        let table4 = createTable({
            columns: [{dataField: 'name', text: 'Name'}],
            store  : {
                keyProperty: 'id',
                model      : modelConfig,
                data       : [{id: '5', name: 'Five'}]
            }
        });

        table4.store.destroy();
        expect(() => table4.destroy()).not.toThrow()
    });

    test('AC-1b: custom scrollbar CSS rules inserted by applyCustomScrollbarsCss() are deleted on destroy() via selectorText', () => {
        let inserted = [],
            deleted  = [];

        Neo.main.addon.Stylesheet.insertCssRules = opts => inserted.push(opts);
        Neo.main.addon.Stylesheet.deleteCssRules = opts => deleted.push(opts);

        let store = createStore([{id: '1', a: 'L', b: 'Mid', d: 'R'}]),
            table = createTable({
                windowId: 'win-scroll-1',
                columns : [
                    {dataField: 'a', dock: 'left',  text: 'A', width: 100},
                    {dataField: 'b', text: 'B',     width: 120},
                    {dataField: 'd', dock: 'right', text: 'D', width: 80}
                ],
                store
            });

        // Populate body (sets dockLeftMargin & dockRightMargin) and trigger onStoreLoad custom scrollbar CSS
        table.body.createViewData();
        table.onStoreLoad();

        let expectedSelector = `#${table.getWrapperId()}::-webkit-scrollbar-track:horizontal`,
            insertedCss      = inserted[0]?.rules.join(' ') || '';

        expect(inserted.length).toBe(1);
        expect(inserted[0].windowId).toBe('win-scroll-1');
        expect(insertedCss).toContain(expectedSelector);
        expect(insertedCss).toContain('margin-left: 101px;');
        expect(insertedCss).toContain('margin-right: 81px;');

        table.destroy();

        expect(deleted.length).toBe(1);
        expect(deleted[0]).toEqual({
            rules   : [expectedSelector],
            windowId: 'win-scroll-1'
        });

        // A table without docked columns inserts and deletes no custom scrollbar rules
        inserted = [];
        deleted  = [];

        let plainTable = createTable({
            windowId: 'win-scroll-2',
            columns : [{dataField: 'a', text: 'A'}],
            store
        });

        plainTable.body.createViewData();
        plainTable.onStoreLoad();
        plainTable.destroy();

        expect(inserted).toEqual([]);
        expect(deleted).toEqual([])
    });

    test('#25095: a store load that reaches the container before the body computes dock margins still inserts one rule per table', () => {
        let inserted = [],
            deleted  = [];

        Neo.main.addon.Stylesheet.insertCssRules = opts => inserted.push(opts);
        Neo.main.addon.Stylesheet.deleteCssRules = opts => deleted.push(opts);

        let storeA = createStore([]),
            storeB = createStore([]),
            tableA = createTable({
                windowId: 'win-first-load',
                columns : [
                    {dataField: 'a', dock: 'left',  text: 'A', width: 200},
                    {dataField: 'b', text: 'B',     width: 120},
                    {dataField: 'd', dock: 'right', text: 'D', width: 200}
                ],
                store: storeA
            }),
            tableB = createTable({
                windowId: 'win-first-load',
                columns : [
                    {dataField: 'a', dock: 'left', text: 'A', width: 200},
                    {dataField: 'b', dock: 'left', text: 'B', width: 200},
                    {dataField: 'd', text: 'D',    width: 120}
                ],
                store: storeB
            }),
            selectorA = `#${tableA.getWrapperId()}::-webkit-scrollbar-track:horizontal`,
            selectorB = `#${tableB.getWrapperId()}::-webkit-scrollbar-track:horizontal`;

        // Nothing is inserted before a first row supplies the margins
        expect(inserted).toEqual([]);

        // A real load: the container's listener was registered before the body's, so it runs first
        storeA.data = [{id: '1', a: 'L', b: 'Mid', d: 'R'}];
        storeB.data = [{id: '1', a: 'L', b: 'Mid', d: 'R'}];

        expect(inserted).toEqual([
            {rules: [`${selectorA} {margin-left: 201px; margin-right: 201px;}`], windowId: 'win-first-load'},
            {rules: [`${selectorB} {margin-left: 402px;}`],                     windowId: 'win-first-load'}
        ]);
        expect(deleted).toEqual([]);

        // Refreshing data with unchanged margins does not touch the stylesheet
        storeA.data = [{id: '2', a: 'L2', b: 'Mid2', d: 'R2'}];

        expect(inserted.length).toBe(2);
        expect(deleted).toEqual([]);

        // Destroying one table removes only its rule
        tableA.destroy();

        expect(deleted).toEqual([{rules: [selectorA], windowId: 'win-first-load'}]);

        // Re-enabling custom scrollbars restores the rule without waiting for another load
        tableB.useCustomScrollbars = false;
        tableB.useCustomScrollbars = true;

        expect(deleted[1]).toEqual({rules: [selectorB], windowId: 'win-first-load'});
        expect(inserted[2]).toEqual({rules: [`${selectorB} {margin-left: 402px;}`], windowId: 'win-first-load'})
    });

    test('#25095: an empty store drops the rule once the docked columns are gone, and a docked refill restores it', () => {
        let inserted = [],
            deleted  = [];

        Neo.main.addon.Stylesheet.insertCssRules = opts => inserted.push(opts);
        Neo.main.addon.Stylesheet.deleteCssRules = opts => deleted.push(opts);

        let store = createStore([]),
            table = createTable({
                windowId: 'win-empty-dock',
                columns : [
                    {dataField: 'a', dock: 'left', text: 'A', width: 200},
                    {dataField: 'b', text: 'B',    width: 120}
                ],
                store
            }),
            selector = `#${table.getWrapperId()}::-webkit-scrollbar-track:horizontal`,
            rule     = {rules: [`${selector} {margin-left: 201px;}`], windowId: 'win-empty-dock'};

        store.data = [{id: '1', a: 'L', b: 'Mid'}];

        expect(inserted).toEqual([rule]);

        // Clear the data, then replace the columns with undocked ones: no row 0 reports the new margins
        store.data    = [];
        table.columns = [{dataField: 'b', text: 'B', width: 120}];

        expect(table.dockLeftMargin).toBe(0);
        expect(deleted).toEqual([{rules: [selector], windowId: 'win-empty-dock'}]);

        // Toggling custom scrollbars must not restore the stale rule
        table.useCustomScrollbars = false;
        table.useCustomScrollbars = true;

        expect(inserted.length).toBe(1);
        expect(deleted.length).toBe(1);

        // A docked refill installs one correct rule again
        table.columns = [
            {dataField: 'a', dock: 'left', text: 'A', width: 200},
            {dataField: 'b', text: 'B',    width: 120}
        ];
        store.data = [{id: '2', a: 'L2', b: 'Mid2'}];

        expect(inserted.length).toBe(2);
        expect(inserted[1]).toEqual(rule);
        expect(deleted.length).toBe(1)
    });

    test('AC-2a: afterSetColumns supports columns: [] -> [...] and populates headerToolbar and body rows', () => {
        let origLogError = Neo.logError;

        Neo.logError = () => {};

        try {
            let store = createStore([
                    {id: '1', name: 'Alpha', score: 42},
                    {id: '2', name: 'Beta',  score: 99}
                ]),
                table = createTable({
                    columns: [],
                    store
                });

            expect(table.headerToolbar.items.length).toBe(0);

            table.columns = [
                {dataField: 'name',  text: 'Name'},
                {dataField: 'score', text: 'Score'}
            ];

            expect(table.headerToolbar.items.length).toBe(2);
            expect(table.headerToolbar.items[0].dataField).toBe('name');
            expect(table.headerToolbar.items[1].dataField).toBe('score');
            expect(table.body.vdom.cn.length).toBe(2);
            expect(table.body.vdom.cn[0].cn.length).toBe(2);
            expect(table.body.vdom.cn[0].cn[0].html).toBe('Alpha');
            expect(table.body.vdom.cn[0].cn[1].html).toBe('42')
        } finally {
            Neo.logError = origLogError
        }
    });

    test('AC-2b: replacing non-empty columns destroys previous headerToolbar items and unlinks retired VNode references', async () => {
        let store = createStore([{id: '1', name: 'Alpha', score: 10, label: 'Tag'}]),
            table = createTable({
                showHeaderFilters: true,
                columns          : [
                    {dataField: 'name',  text: 'Name'},
                    {dataField: 'score', text: 'Score'}
                ],
                store
            });

        await table.headerToolbar.initVnode();

        let oldBtn0    = table.headerToolbar.items[0],
            oldBtn1    = table.headerToolbar.items[1],
            oldFilter0 = oldBtn0.filterField;

        expect(oldBtn0.isDestroyed).toBeFalsy();
        expect(oldBtn1.isDestroyed).toBeFalsy();
        expect(oldFilter0.isDestroyed).toBeFalsy();

        table.columns = [{dataField: 'label', text: 'Label'}];

        expect(oldBtn0.isDestroyed).toBe(true);
        expect(oldBtn1.isDestroyed).toBe(true);
        expect(oldFilter0.isDestroyed).toBe(true);
        expect(Neo.getComponent(oldBtn0.id)).toBeNull();
        expect(Neo.getComponent(oldBtn1.id)).toBeNull();

        expect(table.headerToolbar.items.length).toBe(1);
        expect(table.headerToolbar.items[0].dataField).toBe('label');
        expect(table.body.vdom.cn[0].cn.length).toBe(1);
        expect(table.body.vdom.cn[0].cn[0].html).toBe('Tag');

        // Retired button placeholders must be unlinked from headerToolbar.vnode
        let trChildNodes = table.headerToolbar.vnode.childNodes[0].childNodes;

        expect(trChildNodes.some(node => node.componentId === oldBtn0.id)).toBe(false);
        expect(trChildNodes.some(node => node.componentId === oldBtn1.id)).toBe(false)
    });

    test('AC-3a: afterSetCellEditing guards destroy/toggle/dedup, passes windowId, and destroys & removes plugin when turned off', async () => {
        let store = createStore([{id: '1', name: 'Alpha'}]);

        // Pre-warm module cache so import('./plugin/CellEditing.mjs') resolves on microtasks
        await import('../../../../src/table/plugin/CellEditing.mjs');

        // 1. Enable on live table with windowId, disable to destroy & remove, re-enable to recreate cleanly
        let table = createTable({
            cellEditing: true,
            columns    : [{dataField: 'name', editable: true, text: 'Name'}],
            store,
            windowId   : 'win-edit-7'
        });

        await flushMicrotasks();

        let plugin1 = table.getPlugin('plugin-table-cell-editing');

        expect(plugin1).not.toBeNull();
        expect(plugin1.appName).toBe(appName);
        expect(plugin1.windowId).toBe('win-edit-7');
        expect(table.plugins.filter(p => p.ntype === 'plugin-table-cell-editing').length).toBe(1);

        table.cellEditing = false;

        expect(plugin1.isDestroyed).toBe(true);
        expect(table.getPlugin('plugin-table-cell-editing')).toBeNull();
        expect(table.plugins.includes(plugin1)).toBe(false);

        table.cellEditing = true;
        await flushMicrotasks();

        let plugin2 = table.getPlugin('plugin-table-cell-editing');

        expect(plugin2).not.toBeNull();
        expect(plugin2).not.toBe(plugin1);
        expect(plugin2.isDestroyed).toBeFalsy();
        expect(plugin2.windowId).toBe('win-edit-7');

        // 2. Toggle true -> false before the async import settles: must NOT attach plugin
        let table2 = createTable({
            cellEditing: false,
            columns    : [{dataField: 'name', editable: true, text: 'Name'}],
            store
        });

        table2.cellEditing = true;
        table2.cellEditing = false;
        await flushMicrotasks();

        expect(table2.getPlugin('plugin-table-cell-editing')).toBeNull();

        // 3. Destroy before the async import settles: must NOT throw or attach plugin
        let table3 = createTable({
            cellEditing: false,
            columns    : [{dataField: 'name', editable: true, text: 'Name'}],
            store
        });

        table3.cellEditing = true;
        table3.destroy();
        await flushMicrotasks();

        expect(table3.isDestroyed).toBe(true)
    });

    test('AC-3b: afterSetUseCustomScrollbars toggles neo-use-custom-scrollbar symmetrically, updates on runtime change, and clears rules when off', () => {
        let deleted = [];

        Neo.main.addon.Stylesheet.insertCssRules = () => {};
        Neo.main.addon.Stylesheet.deleteCssRules = opts => deleted.push(opts);

        let store = createStore([{id: '1', a: 'L', b: 'Mid'}]),
            table = createTable({
                columns : [
                    {dataField: 'a', dock: 'left', text: 'A', width: 100},
                    {dataField: 'b', text: 'B',    width: 120}
                ],
                store,
                windowId: 'win-sb-1'
            });

        expect(table.vdom.cls).toContain('neo-use-custom-scrollbar');

        table.body.createViewData();
        table.onStoreLoad();

        let updateCalls = 0,
            origUpdate  = table.update.bind(table);

        table.update = () => {
            updateCalls++;
            return origUpdate()
        };

        table.useCustomScrollbars = false;

        expect(table.vdom.cls).not.toContain('neo-use-custom-scrollbar');
        expect(updateCalls).toBe(1);
        expect(deleted.length).toBe(1);
        expect(deleted[0].rules).toEqual([`#${table.getWrapperId()}::-webkit-scrollbar-track:horizontal`]);

        table.useCustomScrollbars = true;

        expect(table.vdom.cls.filter(cls => cls === 'neo-use-custom-scrollbar').length).toBe(1);
        expect(updateCalls).toBe(2);

        // Constructed with useCustomScrollbars: false omits the class from the start
        let tableOff = createTable({
            columns            : [{dataField: 'a', text: 'A'}],
            store,
            useCustomScrollbars: false
        });

        expect(tableOff.vdom.cls).not.toContain('neo-use-custom-scrollbar')
    });

    test('AC-4a: Body#createRow handles earlier colspan with dock: right columns without crashing and preserves dock margins', () => {
        let store = createStore([
                {id: 'r0', a: 'L0', b: 'SpanBC', c: 'Hidden', d: 'R1', e: 'R2', colspan: {b: 2}},
                {id: 'r1', a: 'L1', b: 'B1',     c: 'C1',     d: 'R1', e: 'R2'},
                {id: 'r2', a: 'L2', b: 'B2',     c: 'SpanCD', d: 'Hidden', e: 'R2', colspan: {c: 2}},
                {id: 'r3', a: 'L3', b: 'B3',     c: 'C3',     d: 'SpanDE', e: 'Hidden', colspan: {d: 2}}
            ]),
            table = createTable({
                columns: [
                    {dataField: 'a', dock: 'left',  text: 'A', width: 100},
                    {dataField: 'b', text: 'B',     width: 100},
                    {dataField: 'c', text: 'C',     width: 100},
                    {dataField: 'd', dock: 'right', text: 'D', width: 80},
                    {dataField: 'e', dock: 'right', text: 'E', width: 60}
                ],
                store
            });

        expect(() => table.body.createViewData()).not.toThrow();

        let [row0, row1, row2, row3] = table.body.vdom.cn;

        // Row 0: b spans 2 -> 4 rendered cells [a, b, d, e], d gets right: 61px, e gets right: 0px
        expect(row0.cn.length).toBe(4);
        expect(row0.cn[0].style.left).toBe('0px');
        expect(row0.cn[1].colspan).toBe(2);
        expect(row0.cn[2].style.right).toBe('61px');
        expect(row0.cn[2].cls).toContain('neo-locked');
        expect(row0.cn[3].style.right).toBe('0px');
        expect(row0.cn[3].cls).toContain('neo-locked');

        // Row 0 sets container dock margins matching all left/right docked columns
        expect(table.dockLeftMargin).toBe(101);
        expect(table.dockRightMargin).toBe(142);

        // Row 1 (no colspan): 5 cells
        expect(row1.cn.length).toBe(5);
        expect(row1.cn[3].style.right).toBe('61px');
        expect(row1.cn[4].style.right).toBe('0px');

        // Row 2: non-docked c spans over right-docked d -> e still gets right: 0px
        expect(row2.cn.length).toBe(4);
        expect(row2.cn[3].style.right).toBe('0px');

        // Row 3: right-docked d spans over e -> d sticks flush at right: 0px
        expect(row3.cn.length).toBe(4);
        expect(row3.cn[3].colspan).toBe(2);
        expect(row3.cn[3].style.right).toBe('0px')
    });

    test('AC-4b: Body#destroy destroys its selectionModel and detaches its container listener', () => {
        let store = createStore([{id: '1', name: 'Alpha'}]),
            table = createTable({
                columns: [{dataField: 'name', text: 'Name'}],
                store
            });

        let selectionModel = table.body.selectionModel;

        expect(selectionModel).not.toBeNull();
        expect(selectionModel.isDestroyed).toBeFalsy();

        table.destroy();

        expect(selectionModel.isDestroyed).toBe(true);

        // Also verify standalone body.destroy() detaches RowModel's rowClick listener from container
        let table2 = createTable({
                columns: [{dataField: 'name', text: 'Name'}],
                store
            }),
            selectionModel2 = table2.body.selectionModel,
            rowClickCalls   = 0;

        selectionModel2.onRowClick = () => {rowClickCalls++};
        table2.body.destroy();

        expect(selectionModel2.isDestroyed).toBe(true);
        table2.fire('rowClick', {data: {currentTarget: 'x'}, record: store.get('1')});
        expect(rowClickCalls).toBe(0);

        // Swapping selectionModel on a constructed unmounted body registers and tears down cleanly on table.destroy()
        let table3 = createTable({
                columns: [{dataField: 'name', text: 'Name'}],
                store
            }),
            initialSm = table3.body.selectionModel;

        table3.body.selectionModel = {module: CellModel};

        let cellSm = table3.body.selectionModel;

        expect(initialSm.isDestroyed).toBe(true);
        expect(cellSm.view).toBe(table3.body);
        expect(() => table3.destroy()).not.toThrow();
        expect(cellSm.isDestroyed).toBe(true)
    });

    test('AC-4c: Body#onStoreRecordChange guards rowIndex === -1 and preserves dock & flex styles on single-cell edits', () => {
        let store = createStore([
                {id: 'r1', a: 'A1', b: 'B1', c: 'C1', d: 'D1', e: 'E1'},
                {id: 'r2', a: 'A2', b: 'B2', c: 'C2', d: 'D2', e: 'E2'}
            ]),
            table = createTable({
                columns: [
                    {dataField: 'a', dock: 'left',  text: 'A', width: 100},
                    {dataField: 'b', dock: 'left',  text: 'B', width: 50},
                    {dataField: 'c', flex: 1,       text: 'C'},
                    {dataField: 'd', dock: 'right', text: 'D', width: 80},
                    {dataField: 'e', dock: 'right', text: 'E', width: 60}
                ],
                store
            });

        table.body.createViewData();

        let r1 = store.get('r1'),
            r2 = store.get('r2');

        // 1. Single-cell edits on docked-left, flex, and docked-right columns must preserve cls & style
        r1.a = 'A1-edited';
        r1.b = 'B1-edited';
        r1.c = 'C1-edited';
        r1.d = 'D1-edited';
        r1.e = 'E1-edited';

        let row1Cells = table.body.vdom.cn[0].cn;

        expect(row1Cells[0].html).toBe('A1-edited');
        expect(row1Cells[0].cls).toContain('neo-locked');
        expect(row1Cells[0].style.left).toBe('0px');

        expect(row1Cells[1].html).toBe('B1-edited');
        expect(row1Cells[1].cls).toContain('neo-locked');
        expect(row1Cells[1].style.left).toBe('101px');

        expect(row1Cells[2].html).toBe('C1-edited');
        expect(row1Cells[2].style.width).toBe('100%');

        expect(row1Cells[3].html).toBe('D1-edited');
        expect(row1Cells[3].cls).toContain('neo-locked');
        expect(row1Cells[3].style.right).toBe('61px');

        expect(row1Cells[4].html).toBe('E1-edited');
        expect(row1Cells[4].cls).toContain('neo-locked');
        expect(row1Cells[4].style.right).toBe('0px');

        // 2. Record filtered out of store (rowIndex === -1): colspan and field edits must not write vdom.cn[-1]
        store.filters = [{property: 'id', value: 'r1'}];
        table.body.createViewData();

        expect(store.indexOf(r2)).toBe(-1);

        r2.colspan = {a: 2};
        r2.a       = 'Filtered-edit';

        expect(Object.keys(table.body.vdom.cn)).not.toContain('-1');
        expect(table.body.vdom.cn.length).toBe(1);
        expect(Object.values(table.body.recordVnodeMap)).not.toContain(-1)
    });

    test('AC-4d: Body#onStoreRecordChange still updates selectionModel when a selected record is cleared while filtered out', () => {
        let store = createStore([
                {id: 'r1', a: 'A1', 'annotations.selected': false},
                {id: 'r2', a: 'A2', 'annotations.selected': false}
            ]),
            table = createTable({
                columns: [{dataField: 'a', text: 'A', width: 100}],
                store
            });

        table.body.createViewData();

        let r2    = store.get('r2'),
            rowId = table.body.getRowId(r2);

        // 1. Select row 2 via its selectedRecordField flag
        r2['annotations.selected'] = true;
        expect(table.body.selectionModel.isSelected(rowId)).toBe(true);

        // 2. Filter row 2 out of the active store view
        store.filters = [{property: 'id', value: 'r1'}];
        table.body.createViewData();
        expect(store.indexOf(r2)).toBe(-1);

        // 3. Clear the flag while row 2 is filtered out
        r2['annotations.selected'] = false;
        expect(table.body.selectionModel.isSelected(rowId)).toBe(false);

        // 4. Remove the filter: row 2 returns unselected in both selectionModel and VDOM
        store.filters = [];
        table.body.createViewData();
        expect(table.body.selectionModel.items).toEqual([]);
        expect(table.body.vdom.cn[1].cls).not.toContain('neo-selected')
    });

    test('AC-5: Body#applyRendererOutput preserves cls and renders falsy text/html values including numeric 0', () => {
        let store = createStore([{id: 'r1', a: 'x', b: 'x', c: 'x', d: 'x', e: 'x'}]),
            table = createTable({
                columns: [
                    {dataField: 'a', text: 'ZeroText',  renderer: () => ({text: 0,  cls: ['num']})},
                    {dataField: 'b', text: 'ZeroHtml',  renderer: () => ({html: 0,  cls: ['num-html']})},
                    {dataField: 'c', text: 'EmptyHtml', renderer: () => ({html: '', cls: ['empty-html']})},
                    {dataField: 'd', text: 'EmptyText', renderer: () => ({text: '', cls: ['empty-text']})},
                    {dataField: 'e', text: 'ChildObj',  renderer: () => ({tag: 'span', cls: ['child-vdom']})}
                ],
                store
            });

        table.body.createViewData();

        let cells = table.body.vdom.cn[0].cn;

        // {text: 0, cls: ['num']} keeps cls, is not wrapped in cn, and renders '0' through VDomHelper + StringFromVnode
        expect(cells[0].cls).toContain('num');
        expect(cells[0].cn).toBeUndefined();
        expect(cells[0].text).toBe('0');

        let zeroTextVnode = VDomHelper.create({vdom: cells[0]}).vnode;

        expect(zeroTextVnode.textContent).toBe('0');
        expect(StringFromVnode.create(zeroTextVnode)).toContain('>0</td>');

        // {html: 0, cls: ['num-html']} keeps cls, is not wrapped in cn, and renders '0'
        expect(cells[1].cls).toContain('num-html');
        expect(cells[1].cn).toBeUndefined();
        expect(cells[1].html).toBe('0');

        let zeroHtmlVnode = VDomHelper.create({vdom: cells[1]}).vnode;

        expect(zeroHtmlVnode.innerHTML).toBe('0');
        expect(StringFromVnode.create(zeroHtmlVnode)).toContain('>0</td>');

        // {html: '', cls: ['empty-html']} keeps cls and is not wrapped in cn
        expect(cells[2].cls).toContain('empty-html');
        expect(cells[2].cn).toBeUndefined();
        expect(cells[2].html).toBe('');

        // {text: '', cls: ['empty-text']} keeps cls and is not wrapped in cn
        expect(cells[3].cls).toContain('empty-text');
        expect(cells[3].cn).toBeUndefined();
        expect(cells[3].text).toBe('');

        // Control: plain VDOM child object without html/text still wraps into cn
        expect(cells[4].cn).toEqual([{tag: 'span', cls: ['child-vdom']}])
    })
});
