/**
 * @file test/playwright/unit/grid/ViewBodyEntries.spec.mjs
 * @summary `Neo.grid.Container`, `Neo.grid.Row`, and `Neo.grid.plugin.CellEditing` reach bodies and flush rows only through `Neo.grid.View`.
 *
 * Verifies:
 * - `grid.Container` routes column syncs, container sizing, `useInternalId`, and runtime `body` config writes
 *   through named `grid.View` entries across all mounted regions (`bodyStart`, `body`, `bodyEnd`).
 * - A live locale change on a 3-body locked grid re-renders every bound row silently and flushes all bodies
 *   in one View batch (`roots === [view.id]`); calling `Row#onLocaleChange` directly never starts its own flush.
 * - `CellEditing#repaintRow` (entering, holding, and exiting an edit on a locked grid) routes through
 *   `View#flushRowUpdates` so the View owns every emitted VDOM batch.
 *
 * @see Neo.grid.Container
 * @see Neo.grid.View
 * @see Neo.grid.Row
 * @see Neo.grid.plugin.CellEditing
 */
import {setup} from '../../setup.mjs';

const appName = 'GridViewBodyEntriesTest';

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

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Container      from '../../../../src/container/Base.mjs';
import GridColumn     from '../../../../src/grid/column/Base.mjs';
import GridContainer  from '../../../../src/grid/Container.mjs';
import Store          from '../../../../src/data/Store.mjs';
import VdomHelper     from '../../../../src/vdom/Helper.mjs';

/**
 * Finds rendered text inside a row's vnode for a given column `dataField`.
 * @param {Neo.grid.Row} row
 * @param {String}       field
 * @returns {String|undefined}
 */
function vnodeCellText(row, field) {
    const cell = row?.vnode?.childNodes?.find(node => node.attributes?.['data-field'] === field);

    return cell?.innerHTML ?? cell?.textContent ?? cell?.childNodes?.[0]?.textContent
}

/**
 * Drains pending VDOM flights on the View and every mounted body.
 * @param {Neo.grid.Container} grid
 */
async function settleGrid(grid) {
    await expect.poll(() => Boolean(
        grid.view.isVdomUpdating || grid.view.needsVdomUpdate ||
        grid.view.bodies.some(body =>
            body.isVdomUpdating || body.needsVdomUpdate ||
            body.items.some(row => row.isVdomUpdating || row.needsVdomUpdate)
        )
    )).toBe(false)
}

/**
 * Mounts a 3-body locked grid (`bodyStart`, `body`, `bodyEnd`) with 8 records.
 * @param {Object} [gridConfig={}]
 * @returns {Promise<{grid: Neo.grid.Container, store: Neo.data.Store}>}
 */
async function createLockedGrid(gridConfig = {}) {
    const store = Neo.create(Store, {
        keyProperty: 'id',
        model      : {
            fields: [
                {name: 'code', type: 'String'},
                {name: 'id',   type: 'Integer'},
                {name: 'name', type: 'String'},
                {name: 'tail', type: 'String'}
            ]
        },
        data: Array.from({length: 8}, (_, index) => ({
            code: `C-${index}`,
            id  : index,
            name: `Name ${index}`,
            tail: `T-${index}`
        }))
    });

    const grid = Neo.create(GridContainer, {
        appName,
        columns: [
            {dataField: 'code', locked: 'start', text: 'Code', width: 100},
            {dataField: 'name', editable: true,  text: 'Name', width: 200},
            {dataField: 'tail', locked: 'end',   text: 'Tail', width: 100}
        ],
        height   : 280,
        rowHeight: 40,
        store,
        view     : {bufferRowRange: 1},
        width    : 500,
        ...gridConfig
    });

    await grid.initVnode();
    grid.mounted = true;

    await Promise.all(grid.headerWrapper.getToolbars().map(toolbar => toolbar.passSizeToBody()));
    grid.view.applyContainerSize
        ? grid.view.applyContainerSize({availableHeight: 240, containerWidth: 500, silent: false})
        : (grid.view.bodies.forEach(body => body.set({containerWidth: 500})), grid.view.availableHeight = 240);

    await settleGrid(grid);

    return {grid, store}
}

test.describe('grid.View single entry point for Container, locale updates, and CellEditing', () => {
    const owned = [];

    const track = ({grid, store}) => {
        owned.push({grid, store});
        return {grid, store}
    };

    test.afterEach(async () => {
        while (owned.length) {
            const {grid, store} = owned.pop();

            if (grid && !grid.isDestroyed) {
                await grid.timeout(10);
                grid.destroy()
            }
            store && !store.isDestroyed && store.destroy()
        }
    });

    test('Container routes column sets, mutations, resize, sizing, useInternalId, and body config through View entries', async () => {
        const {grid}                           = track(await createLockedGrid()),
              {body, bodyEnd, bodyStart, view} = grid,
              calls                            = {
                  applyBodyConfig   : [],
                  applyContainerSize: [],
                  applyUseInternalId: [],
                  syncColumnWindows : []
              },
              origApplyBodyConfig    = view.applyBodyConfig,
              origApplyContainerSize = view.applyContainerSize,
              origApplyUseInternalId = view.applyUseInternalId,
              origSyncColumnWindows  = view.syncColumnWindows,
              origGetLayoutRect      = grid.getLayoutRect;

        view.applyBodyConfig = function(config) {
            calls.applyBodyConfig.push(config);
            return origApplyBodyConfig.call(this, config)
        };
        view.applyContainerSize = function(data) {
            calls.applyContainerSize.push({height: data.availableHeight, silent: data.silent, width: data.containerWidth});
            return origApplyContainerSize.call(this, data)
        };
        view.applyUseInternalId = function(value) {
            calls.applyUseInternalId.push(value);
            return origApplyUseInternalId.call(this, value)
        };
        view.syncColumnWindows = function(createViewData) {
            calls.syncColumnWindows.push(createViewData);
            return origSyncColumnWindows.call(this, createViewData)
        };
        grid.getLayoutRect = async () => [
            {height: 300, top: 0,  width: 640},
            {height: 40,  top: 0,  width: 640},
            {height: 260, top: 40, width: 640}
        ];

        try {
            // 1. useInternalId change
            grid.useInternalId = false;
            expect(calls.applyUseInternalId).toEqual([false]);
            expect([bodyStart.useInternalId, body.useInternalId, bodyEnd.useInternalId]).toEqual([false, false, false]);

            // 2. Runtime body config merge
            grid.body = {highlightModifiedCells: true};
            expect(calls.applyBodyConfig).toEqual([{highlightModifiedCells: true}]);
            expect([bodyStart.highlightModifiedCells, body.highlightModifiedCells, bodyEnd.highlightModifiedCells])
                .toEqual([true, true, true]);

            // 3. Container sizing (passSizeToBody)
            calls.syncColumnWindows.length = 0;
            await grid.passSizeToBody();
            expect(calls.applyContainerSize).toEqual([{height: 260, silent: false, width: 640}]);
            expect(calls.syncColumnWindows).toEqual([true]);
            expect([bodyStart.containerWidth, body.containerWidth, bodyEnd.containerWidth]).toEqual([640, 640, 640]);
            expect(view.availableHeight).toBe(260);

            // 4. Grid resize (onResize is buffered by 300ms)
            calls.applyContainerSize.length = 0;
            calls.syncColumnWindows.length  = 0;
            grid.onResize({contentRect: {height: 300, width: 640}});
            await expect.poll(() => calls.syncColumnWindows.length, {timeout: 2000}).toBe(1);
            expect(calls.applyContainerSize).toEqual([{height: 260, silent: true, width: 640}]);
            expect(calls.syncColumnWindows).toEqual([false]);

            // 5. Column mutation (columns.add)
            calls.syncColumnWindows.length = 0;
            grid.columns.add(Neo.create(GridColumn, {
                appName,
                dataField: 'extra',
                parent   : grid,
                text     : 'Extra',
                width    : 110
            }));
            await expect.poll(() => calls.syncColumnWindows.length).toBeGreaterThanOrEqual(1);
            expect(calls.syncColumnWindows).toContain(true);

            // 6. Runtime column replacement (grid.columns = [...])
            calls.syncColumnWindows.length = 0;
            grid.columns = [
                {dataField: 'code', locked: 'start', text: 'Code', width: 100},
                {dataField: 'name', text: 'Name',    width: 220},
                {dataField: 'tail', locked: 'end',   text: 'Tail', width: 100}
            ];
            await expect.poll(() => calls.syncColumnWindows.length, {timeout: 5000}).toBeGreaterThanOrEqual(1);
            expect(calls.syncColumnWindows).toContain(true);
            await settleGrid(grid)
        } finally {
            grid.getLayoutRect      = origGetLayoutRect;
            view.applyBodyConfig    = origApplyBodyConfig;
            view.applyContainerSize = origApplyContainerSize;
            view.applyUseInternalId = origApplyUseInternalId;
            view.syncColumnWindows  = origSyncColumnWindows
        }
    });

    test('locale change re-renders mounted rows across all 3 bodies in one View flush and Row#onLocaleChange stays silent', async () => {
        const store = Neo.create(Store, {
            keyProperty: 'id',
            model      : {
                fields: [
                    {name: 'code', type: 'String'},
                    {name: 'id',   type: 'Integer'},
                    {name: 'name', type: 'String'},
                    {name: 'tail', type: 'String'}
                ]
            },
            data: Array.from({length: 8}, (_, index) => ({
                code: `C-${index}`,
                id  : index,
                name: `Name ${index}`,
                tail: `T-${index}`
            }))
        });

        const host = Neo.create(Container, {
            appName,
            lang          : 'en',
            localeProvider: {
                catalogs: {
                    de: {'grid.badge': 'Offen', 'grid.tail': 'Ende'},
                    en: {'grid.badge': 'Open',  'grid.tail': 'End'}
                },
                locale: 'en'
            },
            items: [{
                module   : GridContainer,
                height   : 280,
                rowHeight: 40,
                store,
                view     : {bufferRowRange: 1},
                width    : 500,
                columns  : [
                    {
                        dataField: 'code',
                        locked   : 'start',
                        renderer : ({row, value}) => `${row.t('grid.badge')}:${value}`,
                        text     : 'Code',
                        width    : 120
                    },
                    {
                        dataField: 'name',
                        renderer : ({value}) => ({
                            cn: [
                                {i18n: {text: 'grid.badge'}, tag: 'span'},
                                {text: ` ${value}`, tag: 'span'}
                            ]
                        }),
                        text : 'Name',
                        width: 200
                    },
                    {
                        dataField: 'tail',
                        locked   : 'end',
                        renderer : ({row, value}) => `${row.t('grid.tail')}:${value}`,
                        text     : 'Tail',
                        width    : 120
                    }
                ]
            }]
        });

        await host.initVnode();
        host.mounted = true;

        const grid                             = host.items[0],
              {body, bodyEnd, bodyStart, view} = grid,
              originalUpdateBatch              = VdomHelper.updateBatch,
              batches                          = [];

        await Promise.all(grid.headerWrapper.getToolbars().map(toolbar => toolbar.passSizeToBody()));
        view.applyContainerSize
            ? view.applyContainerSize({availableHeight: 240, containerWidth: 500, silent: false})
            : (view.bodies.forEach(b => b.set({containerWidth: 500})), view.availableHeight = 240);
        await settleGrid(grid);

        VdomHelper.updateBatch = async function(data) {
            batches.push({roots: Object.keys(data.updates)});
            return originalUpdateBatch.call(this, data)
        };

        try {
            const firstRecord = store.get(0),
                  startRow    = bodyStart.getRow(firstRecord),
                  centerRow   = body.getRow(firstRecord),
                  endRow      = bodyEnd.getRow(firstRecord);

            expect(vnodeCellText(startRow, 'code')).toBe('Open:C-0');
            expect(vnodeCellText(endRow, 'tail')).toBe('End:T-0');
            expect(centerRow.hasVdomI18n).toBe(true);

            // Live locale switch flushes every mounted row across all 3 bodies in ONE View root
            host.localeProvider.locale = 'de';
            await settleGrid(grid);

            expect(batches, 'locale change emits one VDOM batch across all 3 bodies').toHaveLength(1);
            expect(batches[0].roots, 'View is the sole batch root across all 3 bodies — zero row or body roots')
                .toEqual([view.id]);

            expect(vnodeCellText(startRow, 'code')).toBe('Offen:C-0');
            expect(vnodeCellText(endRow, 'tail')).toBe('Ende:T-0');
            expect(JSON.stringify(centerRow.vnode)).toContain('Offen');

            // Direct Row#onLocaleChange renders silently without starting its own VDOM batch
            batches.length = 0;
            startRow.onLocaleChange(null);
            await grid.timeout(20);
            expect(batches, 'Row#onLocaleChange never starts a standalone row flush').toEqual([])
        } finally {
            VdomHelper.updateBatch = originalUpdateBatch;
            !host.isDestroyed  && host.destroy();
            !store.isDestroyed && store.destroy()
        }
    });

    test('body-scoped localeProvider routes through View flush without touching sibling bodies or breaking shared-provider batching', async () => {
        const store = Neo.create(Store, {
            keyProperty: 'id',
            model      : {
                fields: [
                    {name: 'code', type: 'String'},
                    {name: 'id',   type: 'Integer'},
                    {name: 'name', type: 'String'},
                    {name: 'tail', type: 'String'}
                ]
            },
            data: Array.from({length: 8}, (_, index) => ({
                code: `C-${index}`,
                id  : index,
                name: `Name ${index}`,
                tail: `T-${index}`
            }))
        });

        const host = Neo.create(Container, {
            appName,
            lang          : 'en',
            localeProvider: {
                catalogs: {
                    de: {'grid.badge': 'Offen', 'grid.tail': 'Ende'},
                    en: {'grid.badge': 'Open',  'grid.tail': 'End'}
                },
                locale: 'en'
            },
            items: [{
                module   : GridContainer,
                height   : 280,
                rowHeight: 40,
                store,
                view     : {bufferRowRange: 1},
                width    : 500,
                columns  : [
                    {
                        dataField: 'code',
                        locked   : 'start',
                        renderer : ({row, value}) => `${row.t('grid.badge')}:${value}`,
                        text     : 'Code',
                        width    : 120
                    },
                    {
                        dataField: 'name',
                        renderer : ({value}) => ({
                            cn: [
                                {i18n: {text: 'grid.badge'}, tag: 'span'},
                                {text: ` ${value}`, tag: 'span'}
                            ]
                        }),
                        text : 'Name',
                        width: 200
                    },
                    {
                        dataField: 'tail',
                        locked   : 'end',
                        renderer : ({row, value}) => `${row.t('grid.tail')}:${value}`,
                        text     : 'Tail',
                        width    : 120
                    }
                ]
            }]
        });

        await host.initVnode();
        host.mounted = true;

        const grid                             = host.items[0],
              {body, bodyEnd, bodyStart, view} = grid,
              originalUpdateBatch              = VdomHelper.updateBatch,
              origFlushRowUpdates              = view.flushRowUpdates,
              batches                          = [],
              flushCalls                       = [];

        body.localeProvider = {
            catalogs: {
                de: {'grid.badge': 'Scoped'},
                en: {'grid.badge': 'Open'}
            },
            locale: 'en'
        };

        await Promise.all(grid.headerWrapper.getToolbars().map(toolbar => toolbar.passSizeToBody()));
        view.applyContainerSize({availableHeight: 240, containerWidth: 500, silent: false});
        await settleGrid(grid);

        view.flushRowUpdates = function(data) {
            flushCalls.push({includeComponents: data.includeComponents, rows: data.rows});
            return origFlushRowUpdates.call(this, data)
        };
        VdomHelper.updateBatch = async function(data) {
            batches.push({roots: Object.keys(data.updates)});
            return originalUpdateBatch.call(this, data)
        };

        try {
            const firstRecord = store.get(0),
                  startRow    = bodyStart.getRow(firstRecord),
                  centerRow   = body.getRow(firstRecord),
                  endRow      = bodyEnd.getRow(firstRecord);

            expect(centerRow.getLocaleProvider()).toBe(body.localeProvider);
            expect(startRow.getLocaleProvider()).toBe(host.localeProvider);
            expect(vnodeCellText(startRow, 'code')).toBe('Open:C-0');
            expect(JSON.stringify(centerRow.vnode)).toContain('Open');

            // 1. Changing only center Body's scoped provider routes through one View#flushRowUpdates batch; start stays English
            body.localeProvider.locale = 'de';
            await settleGrid(grid);

            expect(flushCalls, 'body-scoped locale change triggers one View#flushRowUpdates call').toHaveLength(1);
            expect(flushCalls[0].rows.every(row => row.parent === body)).toBe(true);
            expect(batches, 'body-scoped locale change emits one VDOM batch').toHaveLength(1);
            expect(batches[0].roots, 'View participates as owning root without standalone body root').toContain(view.id);
            expect(batches[0].roots).not.toContain(body.id);
            expect(batches[0].roots).not.toContain(startRow.id);
            expect(batches[0].roots).not.toContain(endRow.id);
            expect(JSON.stringify(centerRow.vnode)).toContain('Scoped');
            expect(vnodeCellText(startRow, 'code')).toBe('Open:C-0');
            expect(vnodeCellText(endRow, 'tail')).toBe('End:T-0');

            // 2. Changing the shared host provider updates start and end in one View batch while center keeps Scoped
            batches.length    = 0;
            flushCalls.length = 0;
            host.localeProvider.locale = 'de';
            await settleGrid(grid);

            expect(flushCalls, 'shared host locale change triggers one View#flushRowUpdates call').toHaveLength(1);
            expect(flushCalls[0].rows.some(row => row.parent === body)).toBe(false);
            expect(batches, 'shared host locale change emits one View-owned batch').toHaveLength(1);
            expect(batches[0].roots).toContain(view.id);
            expect(vnodeCellText(startRow, 'code')).toBe('Offen:C-0');
            expect(vnodeCellText(endRow, 'tail')).toBe('Ende:T-0');
            expect(JSON.stringify(centerRow.vnode)).toContain('Scoped');

            // 3. Direct i18nOverrides on a single row also flushes through View#flushRowUpdates
            batches.length    = 0;
            flushCalls.length = 0;
            centerRow.i18nOverrides = {'grid.badge': 'Override'};
            await settleGrid(grid);

            expect(flushCalls).toHaveLength(1);
            expect(flushCalls[0].rows).toEqual([centerRow]);
            expect(batches).toHaveLength(1);
            expect(JSON.stringify(centerRow.vnode)).toContain('Override')
        } finally {
            view.flushRowUpdates   = origFlushRowUpdates;
            VdomHelper.updateBatch = originalUpdateBatch;
            !host.isDestroyed  && host.destroy();
            !store.isDestroyed && store.destroy()
        }
    });

    test('detaching the last scoped localeProvider flushes rows back to the Catalog fallback through View', async () => {
        const {grid, store} = track(await createLockedGrid({
            columns: [
                {dataField: 'code', locked: 'start', text: 'Code', width: 120},
                {
                    dataField: 'name',
                    renderer : ({value}) => ({
                        cn: [
                            {i18n: {fallback: 'Fallback', text: 'grid.badge'}, tag: 'span'},
                            {text: ` ${value}`, tag: 'span'}
                        ]
                    }),
                    text : 'Name',
                    width: 200
                },
                {dataField: 'tail', locked: 'end', text: 'Tail', width: 120}
            ]
        }));

        const {body, view}        = grid,
              firstRecord         = store.get(0),
              centerRow           = body.getRow(firstRecord),
              origFlushRowUpdates = view.flushRowUpdates,
              flushCalls          = [];

        expect(view.getLocaleProvider()).toBeNull();
        expect(centerRow.getLocaleProvider()).toBeNull();
        expect(JSON.stringify(centerRow.vnode)).toContain('Fallback');

        // Attach a body-scoped provider with no ancestor provider above View
        body.localeProvider = {
            catalogs: {de: {'grid.badge': 'Scoped'}},
            locale  : 'de'
        };
        await settleGrid(grid);

        expect(centerRow.getLocaleProvider()).toBe(body.localeProvider);
        expect(JSON.stringify(centerRow.vnode)).toContain('Scoped');

        view.flushRowUpdates = function(data) {
            flushCalls.push({includeComponents: data.includeComponents, rows: data.rows});
            return origFlushRowUpdates.call(this, data)
        };

        try {
            // Detach the last locale provider (reason: 'owner', provider: null) -> must flush back to Fallback
            body.localeProvider = null;
            await settleGrid(grid);

            expect(centerRow.getLocaleProvider()).toBeNull();
            expect(flushCalls.some(call => call.rows.includes(centerRow))).toBe(true);
            expect(JSON.stringify(centerRow.vnode)).toContain('Fallback');
            expect(JSON.stringify(centerRow.vnode)).not.toContain('Scoped');

            // Direct row i18nOverrides with no localeProvider (reason: 'overrides', provider: null) also flushes
            flushCalls.length = 0;
            centerRow.i18nOverrides = {'grid.badge': 'LocalOnly'};
            await settleGrid(grid);

            expect(flushCalls).toHaveLength(1);
            expect(flushCalls[0].rows).toEqual([centerRow]);
            expect(JSON.stringify(centerRow.vnode)).toContain('LocalOnly')
        } finally {
            view.flushRowUpdates = origFlushRowUpdates
        }
    });

    test('CellEditing#repaintRow routes through View#flushRowUpdates in a locked grid', async () => {
        const domAccess = Neo.main?.DomAccess,
              domEvents = Neo.main?.DomEvents;

        Neo.ns('Neo.main', true).DomAccess = {
            selectNode: Neo.emptyFn,
            ...domAccess
        };
        Neo.ns('Neo.main', true).DomEvents = {
            registerPreventDefaultKeys  : Neo.emptyFn,
            unregisterPreventDefaultKeys: Neo.emptyFn,
            ...domEvents
        };

        const {grid, store} = await createLockedGrid({
            cellEditing: true
        });

        const originalUpdateBatch = VdomHelper.updateBatch;

        try {
            await grid.cellEditingReady;

            const {body, view}     = grid,
                  plugin           = grid.getPlugin('grid-cell-editing'),
                  record           = store.get(1),
                  targetRow        = body.getRow(record),
                  flushCalls       = [],
                  batches          = [],
                  origFlushUpdates = view.flushRowUpdates;

            view.flushRowUpdates = function(data) {
                flushCalls.push({forceFullDepth: data.forceFullDepth, includeComponents: data.includeComponents, rows: data.rows});
                return origFlushUpdates.call(this, data)
            };
            VdomHelper.updateBatch = async function(data) {
                batches.push({roots: Object.keys(data.updates)});
                return originalUpdateBatch.call(this, data)
            };

            try {
                // Start editing a center cell beside locked start and end columns
                expect(plugin.startEdit(record, 'name')).toBe(true);
                await settleGrid(grid);

                const editFlush = flushCalls.find(call => call.forceFullDepth === true);

                expect(editFlush?.rows).toEqual([targetRow]);
                expect(batches, 'startEdit emits one View-owned batch').toHaveLength(1);
                expect(batches[0].roots, 'View owns the edit-entry batch alongside the full-depth edited row')
                    .toEqual(expect.arrayContaining([view.id, targetRow.id]));

                // Hold / explicit repaintRow also flushes through View and resolves its promise
                batches.length    = 0;
                flushCalls.length = 0;
                await plugin.repaintRow(targetRow);
                await settleGrid(grid);

                expect(batches).toHaveLength(1);
                expect(batches[0].roots, 'repaintRow includes View as batch root alongside full-depth row')
                    .toEqual(expect.arrayContaining([view.id, targetRow.id]));
                expect(flushCalls).toHaveLength(1);
                expect(flushCalls[0].rows).toEqual([targetRow]);

                // Cancel edit leaves the cell through View#flushRowUpdates
                batches.length    = 0;
                flushCalls.length = 0;
                plugin.cancelEdit();
                await settleGrid(grid);

                expect(flushCalls.some(call => call.rows.includes(targetRow) && call.forceFullDepth)).toBe(true);
                expect(batches).toHaveLength(1);
                expect(batches[0].roots).toEqual(expect.arrayContaining([view.id, targetRow.id]))
            } finally {
                view.flushRowUpdates = origFlushUpdates
            }
        } finally {
            VdomHelper.updateBatch = originalUpdateBatch;
            !grid.isDestroyed  && grid.destroy();
            !store.isDestroyed && store.destroy();
            Neo.main.DomAccess = domAccess;
            domEvents === undefined ? delete Neo.main.DomEvents : (Neo.main.DomEvents = domEvents)
        }
    })
});
