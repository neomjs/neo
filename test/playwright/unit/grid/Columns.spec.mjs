/**
 * @file test/playwright/unit/grid/Columns.spec.mjs
 * @summary Unit tests for Neo.grid.Columns ownership and lazy Neo.grid.plugin.ResponsiveLockPolicy admission.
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
        name             : 'GridColumnsOwnershipTest',
        vnodeInitialising: false
    }
});

import fs                 from 'node:fs';
import path               from 'node:path';
import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import Collection         from '../../../../src/collection/Base.mjs';
import ColumnBase         from '../../../../src/grid/column/Base.mjs';
import Columns            from '../../../../src/grid/Columns.mjs';
import GridContainer      from '../../../../src/grid/Container.mjs';
import Store              from '../../../../src/data/Store.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';

class OwnTypeColumn extends ColumnBase {
    static config = {className: 'Test.grid.columns.OwnTypeColumn'}
}
OwnTypeColumn = Neo.setupClass(OwnTypeColumn);

class OwnTypeGrid extends GridContainer {
    static columnTypes = {...GridContainer.columnTypes, ownType: OwnTypeColumn}
    static config      = {className: 'Test.grid.columns.OwnTypeGrid'}
}
OwnTypeGrid = Neo.setupClass(OwnTypeGrid);

test.describe.serial('Grid Columns & ResponsiveLockPolicy ownership', () => {
    let grid, store;

    const createGrid = async (extraConfig={}) => {
        store = Neo.create(Store, {
            keyProperty: 'id',
            data       : [{id: 1, a: 'A1', b: 'B1', c: 'C1', d: 'D1'}],
            model      : {
                fields: [
                    {name: 'id', type: 'Integer'},
                    {name: 'a',  type: 'String'},
                    {name: 'b',  type: 'String'},
                    {name: 'c',  type: 'String'},
                    {name: 'd',  type: 'String'}
                ]
            }
        });

        grid = Neo.create(GridContainer, {
            appName: 'GridColumnsOwnershipTest',
            height : 300,
            width  : 800,
            store,
            columns: [
                {dataField: 'a', text: 'A', width: 100, locked: 'start'},
                {dataField: 'b', text: 'B', width: 100},
                {dataField: 'c', text: 'C', width: 100},
                {dataField: 'd', text: 'D', width: 100, locked: 'end'}
            ],
            ...extraConfig
        });

        await grid.initVnode();
        grid.mounted = true;
        grid.body.containerWidth = 800;
        await grid.timeout(50);

        return grid
    };

    test.afterEach(() => {
        grid?.destroy();
        store?.destroy();
        grid  = null;
        store = null
    });

    test('a grid without responsiveLockPolicy does not load the policy plugin module', async () => {
        const visited = new Set(),
              queue   = [path.resolve('src/grid/Container.mjs')];

        while (queue.length > 0) {
            const file = queue.pop();
            if (visited.has(file) || !fs.existsSync(file)) continue;
            visited.add(file);

            const source = fs.readFileSync(file, 'utf8');
            for (const match of source.matchAll(/^\s*import\s+[^'"]*['"]([^'"]+)['"]/gm)) {
                if (match[1].startsWith('.')) {
                    queue.push(path.resolve(path.dirname(file), match[1]))
                }
            }
        }

        // Control: the walk did read the grid's static imports
        expect(visited.has(path.resolve('src/grid/Columns.mjs'))).toBe(true);
        expect(visited.has(path.resolve('src/grid/plugin/ResponsiveLockPolicy.mjs'))).toBe(false);

        await createGrid();

        expect(Neo.grid?.plugin?.ResponsiveLockPolicy).toBeUndefined();
        expect(grid.responsiveLockPolicyReady).toBeNull();
        expect(grid.getPlugin('grid-responsive-lock-policy')).toBeNull()
    });

    test('grid.columns is a Neo.grid.Columns subclass of Neo.collection.Base owning regions, buttons, and move()', async () => {
        await createGrid();

        expect(grid.columns).toBeInstanceOf(Columns);
        expect(grid.columns).toBeInstanceOf(Collection);
        expect(GridContainer.columnTypes).toBe(Columns.columnTypes);

        expect(grid.lockedStartColumns.map(c => c.dataField)).toEqual(['a']);
        expect(grid.centerColumns.map(c => c.dataField)).toEqual(['b', 'c']);
        expect(grid.lockedEndColumns.map(c => c.dataField)).toEqual(['d']);
        expect(grid.dataFields).toEqual(['a', 'b', 'c', 'd']);
        expect(grid.getAriaColumnOffset('start')).toBe(0);
        expect(grid.getAriaColumnOffset('center')).toBe(1);
        expect(grid.getAriaColumnOffset('end')).toBe(3);

        const [startButtons, centerButtons, endButtons] = grid.columns.getRegionHeaderButtons();
        expect(startButtons.map(btn => btn.dataField)).toEqual(['a']);
        expect(centerButtons.map(btn => btn.dataField)).toEqual(['b', 'c']);
        expect(endButtons.map(btn => btn.dataField)).toEqual(['d']);

        // Moving inside center refreshes region arrays without a separate Container call
        grid.columns.move(1, 2);
        expect(grid.centerColumns.map(c => c.dataField)).toEqual(['c', 'b']);
        expect(grid.dataFields).toEqual(['a', 'c', 'b', 'd'])
    });

    test('hiding a resized field preserves its inventory, width and logical position across lock changes', async () => {
        await createGrid();

        const owner = grid.columns.get('b'), otherButton = grid.getButton('c');
        grid.getButton('b').set({flex: 'none', width: 137});
        owner.hidden = true;

        expect(grid.columns.get('b')).toBe(owner);
        expect(grid.columns.count).toBe(4);
        expect(grid.centerColumns.map(column => column.dataField)).toEqual(['c']);
        expect(grid.getButton('b')).toBeNull();
        expect(grid.getButton('c')).toBe(otherButton);
        expect(otherButton.vdom['aria-colindex']).toBe(3);
        expect(grid.getAriaRoot()['aria-colcount']).toBe(4);

        owner.locked = 'end';
        owner.hidden = false;
        expect(grid.lockedEndColumns.map(column => column.dataField)).toEqual(['b', 'd']);
        expect(grid.headerWrapper.headerEnd.getColumn('b').width).toBe(137);
        expect(grid.getButton('b').vdom['aria-colindex']).toBe(3)
    });

    test('retained header buttons keep their own sorting settings when a sibling hides and returns', async () => {
        await createGrid({columns: [
            {dataField: 'a', width: 100}, {dataField: 'b', width: 100, sortable: false},
            {dataField: 'c', width: 100, useTriStateSorting: true}
        ]});
        const b = grid.getButton('b'), c = grid.getButton('c');
        for (const hidden of [false, true, false]) {
            grid.columns.get('a').hidden = hidden;
            expect(grid.getButton('b')).toBe(b);
            expect(grid.getButton('c')).toBe(c);
            expect([b.sortable, c.useTriStateSorting]).toEqual([false, true])
        }
    });

    test('dragging a group carries its hidden siblings and a leaf dropped past another group clears its hidden edge', async () => {
        await createGrid({columns: [
            {id: 'pair', text: 'Pair', columns: [{dataField: 'a', hidden: true}, {dataField: 'b'}]},
            {id: 'other', text: 'Other', columns: [{dataField: 'c'}, {dataField: 'd', hidden: true}]},
            {dataField: 'e'}
        ]});
        grid.columns.moveHeaders({fromField: 'b', groupId: 'pair', toField: 'c'});
        expect(grid.dataFields).toEqual(['c', 'd', 'a', 'b', 'e']);
        grid.columns.moveHeaders({fromField: 'e', toField: 'b'});
        expect(grid.dataFields).toEqual(['c', 'd', 'e', 'a', 'b']);
        grid.columns.moveHeaders({fromField: 'b', groupId: 'pair', toField: 'c'});
        expect(grid.dataFields).toEqual(['a', 'b', 'c', 'd', 'e'])
    });

    test('a new column set takes the grid\'s current columnDefaults, a cleared value included', async () => {
        await createGrid({columnDefaults: {cellCls: 'first'}});

        expect(grid.columns.get('b').cellCls).toBe('first');

        grid.columnDefaults = null;
        grid.columns = [{dataField: 'a', text: 'A', width: 100}];
        await grid.timeout(50);
        expect(grid.columns.get('a').cellCls).toBeNull();

        grid.columnDefaults = {cellCls: 'second'};
        grid.columns = [{dataField: 'b', text: 'B', width: 100}];
        await grid.timeout(50);
        expect(grid.columns.get('b').cellCls).toBe('second')
    });

    test('a replaced component column keeps the measured depth of its pooled nested cells', async () => {
        const columns = [
            {dataField: 'a', text: 'A', width: 100},
            {dataField: 'b', text: 'B', width: 100, component: {vdom: {tag: 'span'}}}
        ];

        await createGrid({columns});

        // The depth a nested cell measured when its pooled component was created (issue 25077):
        // replacing the column set builds a new column instance for the same field, while the row
        // keeps reusing the pooled component, so the depth has to survive the replacement.
        grid.columns.get('b').cellDepth = 2;
        expect(grid.view.maxCellDepth).toBe(2);

        grid.columns = columns.map(column => ({...column}));
        await grid.timeout(50);

        expect(grid.columns.get('b').cellDepth).toBe(2);
        expect(grid.view.maxCellDepth).toBe(2)
    });

    test('a hidden filtered column remains configured in both grids sharing the Issues store', async () => {
        const columns = [
            {dataField: 'type', text: 'Type', locked: 'start', width: 90},
            {dataField: 'title', text: 'Title', width: 180},
            {dataField: 'owner', text: 'Owner', locked: 'end', width: 120}
        ];
        await createGrid({columns, searchToolbar: {}});
        store.model = {fields: ['id', 'type', 'title', 'owner'].map(name => ({name}))};
        store.data = [{id: '1', type: 'Bug', title: 'Grid menu'}, {id: '2', type: 'Feature', title: 'Grid menu'}];
        const peer = Neo.create(GridContainer, {appName: grid.appName, columns, store});
        try {
            grid.searchToolbar.writeSearch({value: 'Grid', fields: ['title']});
            store.filters = [...store.filters, {ownerRole: 'header-picker', property: 'type', operator: 'typedIncluded', value: ['Bug']}];
            const type = grid.columns.get('type');
            type.hidden = true;
            expect(grid.getButton('type')).toBeNull();
            expect(peer.getButton('type')).toBeTruthy();
            expect(store.items.map(row => row.id)).toEqual(['1']);
            expect(grid.searchToolbar.getSearchFields()).toEqual(['title']);
            expect(grid.columns.count).toBe(3);
            type.hidden = false;
            expect(grid.getButton('type').isFiltered).toBe(true);
            store.filters = store.filters.filter(filter => filter.ownerRole !== 'header-picker');
            expect(store.count).toBe(2)
        } finally {
            peer.destroy()
        }
    });

    test('required columns and the last hideable field stay reachable without an independent restore control', async () => {
        await createGrid({columns: [
            {dataField: 'a', type: 'tree', hidden: true}, {dataField: 'b', hidden: true}, {dataField: 'c'}
        ]});
        const [tree, hidden, last] = grid.columns.items;
        expect(tree.hidden).toBe(false);
        expect(hidden.hidden).toBe(true);
        last.hidden = true;
        expect(last.hidden).toBe(false);
        grid.allowHideLastColumn = true;
        last.hidden = true;
        expect(grid.centerColumns).toEqual([tree]);
        hidden.hideable = false;
        expect(hidden.hidden).toBe(false)
    });

    test('a grid subclass with its own static columnTypes resolves its types', async () => {
        const ownTypeStore = Neo.create(Store, {
            keyProperty: 'id',
            data       : [{id: 1, a: 'A1'}],
            model      : {fields: [{name: 'id', type: 'Integer'}, {name: 'a', type: 'String'}]}
        });

        const ownTypeGrid = Neo.create(OwnTypeGrid, {
            appName: 'GridColumnsOwnershipTest',
            store  : ownTypeStore,
            columns: [{dataField: 'a', text: 'A', type: 'ownType'}, {dataField: 'id', text: '#', type: 'index'}]
        });

        expect(ownTypeGrid.columns.get('a')).toBeInstanceOf(OwnTypeColumn);
        expect(ownTypeGrid.columns.get('id')).toBeInstanceOf(Columns.columnTypes.index);
        expect(Columns.columnTypes.ownType).toBeUndefined();

        ownTypeGrid.destroy();
        ownTypeStore.destroy()
    });

    test('drag/setter lock change, policy lock change, and new column set each call createOrUpdateSubGrids once', async () => {
        await createGrid();

        let   rebuildCount = 0;
        const origRebuild  = grid.createOrUpdateSubGrids.bind(grid);
        grid.createOrUpdateSubGrids = (...args) => {
            rebuildCount++;
            return origRebuild(...args)
        };

        // 1. Single column lock change
        grid.columns.get('b').locked = 'start';
        await grid.timeout(50);
        expect(rebuildCount).toBe(1);
        expect(grid.lockedStartColumns.map(c => c.dataField)).toEqual(['a', 'b']);

        // 2. Policy multi-column lock change
        grid.responsiveLockPolicy = {
            breakpoints: [{
                maxWidth: 600,
                columns : {a: null, b: null, d: null}
            }]
        };
        const policyPlugin = await grid.responsiveLockPolicyReady;
        expect(Neo.grid?.plugin?.ResponsiveLockPolicy).toBeDefined();

        expect(policyPlugin.apply({width: 500})).toBe(true);
        await grid.timeout(50);
        expect(rebuildCount).toBe(2);
        expect(grid.hasLockedColumns).toBe(false);

        // 3. Full column replacement
        grid.columns = [
            {dataField: 'c', text: 'C', width: 100, locked: 'start'},
            {dataField: 'a', text: 'A', width: 100}
        ];
        await grid.timeout(50);
        expect(rebuildCount).toBe(3);
        expect(grid.lockedStartColumns.map(c => c.dataField)).toEqual(['c']);
        expect(grid.centerColumns.map(c => c.dataField)).toEqual(['a'])
    });

    test('clearing responsiveLockPolicy disables the plugin, destroy in flight attaches nothing, and direct plugins stay sync', async () => {
        await createGrid();

        grid.responsiveLockPolicy = {
            breakpoints: [{maxWidth: 600, columns: {a: null}}]
        };
        const plugin = await grid.responsiveLockPolicyReady;
        expect(plugin.apply({width: 500})).toBe(true);
        expect(plugin.activeMaxWidth).toBe(600);

        grid.responsiveLockPolicy = null;
        expect(plugin.disabled).toBe(true);
        expect(plugin.activeMaxWidth).toBeNull();
        expect(plugin.apply({width: 500})).toBe(false);

        // Destroy while import is in flight attaches nothing
        const dyingGrid = Neo.create(GridContainer, {
            appName             : 'GridColumnsOwnershipTest',
            height              : 200,
            width               : 400,
            store,
            columns             : [{dataField: 'a', text: 'A', width: 100, locked: 'start'}],
            responsiveLockPolicy: {breakpoints: [{maxWidth: 600, columns: {a: null}}]}
        });
        const pending = dyingGrid.responsiveLockPolicyReady;
        dyingGrid.destroy();
        expect(await pending).toBeNull();

        // Direct plugin declaration attaches synchronously without triggering lazy import
        const ResponsiveLockPolicy = Neo.grid.plugin.ResponsiveLockPolicy;
        const syncGrid             = Neo.create(GridContainer, {
            appName             : 'GridColumnsOwnershipTest',
            height              : 200,
            width               : 400,
            store,
            columns             : [{dataField: 'a', text: 'A', width: 100, locked: 'start'}],
            plugins             : [{module: ResponsiveLockPolicy}],
            responsiveLockPolicy: {breakpoints: [{maxWidth: 600, columns: {a: null}}]}
        });
        expect(syncGrid.responsiveLockPolicyReady).toBeNull();
        expect(syncGrid.getPlugin('grid-responsive-lock-policy')).toBeInstanceOf(ResponsiveLockPolicy);
        expect(syncGrid.getPlugin('grid-responsive-lock-policy').apply({width: 500})).toBe(true);
        syncGrid.destroy()
    })
});
