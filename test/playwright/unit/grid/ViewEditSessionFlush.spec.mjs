/**
 * @file test/playwright/unit/grid/ViewEditSessionFlush.spec.mjs
 * @summary `Neo.grid.Container#editSession` exposes the active `CellEditing` session to `Neo.grid.View` so
 * `flushRowUpdates()` widens edited rows (sparse and collapsed) and `syncBodies()` refuses `canJoinUncollected`.
 *
 * @see Neo.grid.Container
 * @see Neo.grid.View
 * @see Neo.grid.plugin.CellEditing
 */
import {setup} from '../../setup.mjs';

const appName = 'GridViewEditSessionFlushTest';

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

import {expect, test}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import Component       from '../../../../src/component/Base.mjs';
import ComponentColumn from '../../../../src/grid/column/Component.mjs';
import GridContainer   from '../../../../src/grid/Container.mjs';
import Store           from '../../../../src/data/Store.mjs';
import VDomUpdate      from '../../../../src/manager/VDomUpdate.mjs';
import VdomHelper      from '../../../../src/vdom/Helper.mjs';

/**
 * Drains pending VDOM flights on the View, every mounted body, and every pooled row.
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
 * Mounts a single-body grid with configurable columns and CellEditing opt-in.
 * @param {Object} [options={}]
 * @returns {Promise<{grid: Neo.grid.Container, store: Neo.data.Store}>}
 */
async function createGrid({cellEditing=true, columns, rowCount=50}={}) {
    const store = Neo.create(Store, {
        keyProperty: 'id',
        model      : {
            fields: [
                {name: 'badge',  type: 'String'},
                {name: 'id',     type: 'Integer'},
                {name: 'name',   type: 'String'},
                {name: 'status', type: 'String'}
            ]
        },
        data: Array.from({length: rowCount}, (_, index) => ({
            badge : `B-${index}`,
            id    : index,
            name  : `Row ${index}`,
            status: 'Open'
        }))
    });

    const resolvedColumns = columns || [
        {dataField: 'id',     text: 'ID',     width: 60},
        {dataField: 'name',   text: 'Name',   width: 200, editable: true},
        {dataField: 'status', text: 'Status', width: 140}
    ];

    const grid = Neo.create(GridContainer, {
        appName,
        cellEditing,
        columns  : resolvedColumns,
        height   : 280,
        rowHeight: 40,
        store,
        view     : {bufferRowRange: 1},
        width    : 500
    });

    await grid.initVnode();
    grid.mounted = true;

    cellEditing && await grid.cellEditingReady;

    const {body, view} = grid;

    let x = 0;

    body.columnPositions.clear();
    body.columnPositions.add(resolvedColumns.map(column => {
        const entry = {dataField: column.dataField, width: column.width, x};

        x += column.width;
        return entry
    }));

    body.containerWidth  = 500;
    view.availableHeight = 240;

    await settleGrid(grid);

    return {grid, store}
}

test.describe('grid.View editSession handling in flushRowUpdates and syncBodies', () => {
    const owned = [];

    let origDomAccess, origDomEvents;

    const track = ({grid, store}) => {
        owned.push({grid, store});
        return {grid, store}
    };

    test.beforeEach(() => {
        origDomAccess = Neo.main?.DomAccess;
        origDomEvents = Neo.main?.DomEvents;

        Neo.ns('Neo.main', true).DomAccess = {
            selectNode: Neo.emptyFn,
            ...origDomAccess
        };
        Neo.ns('Neo.main', true).DomEvents = {
            registerPreventDefaultKeys  : Neo.emptyFn,
            unregisterPreventDefaultKeys: Neo.emptyFn,
            ...origDomEvents
        }
    });

    test.afterEach(async () => {
        while (owned.length) {
            const {grid, store} = owned.pop();

            if (grid && !grid.isDestroyed) {
                await settleGrid(grid);
                grid.destroy()
            }
            store && !store.isDestroyed && store.destroy()
        }

        Neo.main.DomAccess = origDomAccess;
        origDomEvents === undefined ? delete Neo.main.DomEvents : (Neo.main.DomEvents = origDomEvents)
    });

    test('gridContainer.editSession returns null when plugin is absent or idle and returns the live session during an edit', async () => {
        const {grid: plainGrid} = track(await createGrid({cellEditing: false}));

        expect(plainGrid.getPlugin('grid-cell-editing')).toBeNull();
        expect(plainGrid.editSession).toBeNull();

        const {grid, store} = track(await createGrid({cellEditing: true})),
              plugin        = grid.getPlugin('grid-cell-editing'),
              record        = store.getAt(0);

        expect(plugin).toBeTruthy();
        expect(grid.editSession).toBeNull();

        expect(plugin.startEdit(record, 'name')).toBe(true);
        await settleGrid(grid);

        expect(grid.editSession).toBe(plugin.session);
        expect(grid.editSession.recordId).toBe(grid.view.getRecordId(record));
        expect(grid.editSession.dataField).toBe('name');

        await plugin.holdEdit();
        await settleGrid(grid);

        expect(grid.editSession).toBe(plugin.session);
        expect(grid.editSession.held).toBe(1);

        plugin.releaseEdit();
        await settleGrid(grid);

        expect(grid.editSession).toBe(plugin.session);
        expect(grid.editSession.held).toBe(0);

        plugin.cancelEdit();
        await settleGrid(grid);

        expect(grid.editSession).toBeNull()
    });

    test('flushRowUpdates sparse path widens edited plain row to updateDepth = -1 while siblings stay 1 and held sessions do not widen', async () => {
        const {grid, store}       = track(await createGrid({cellEditing: true})),
              {body, view}        = grid,
              plugin              = grid.getPlugin('grid-cell-editing'),
              editedRecord        = store.getAt(0),
              siblingRecord       = store.getAt(1),
              editedRow           = body.getRow(editedRecord),
              siblingRow          = body.getRow(siblingRecord),
              originalUpdateBatch = VdomHelper.updateBatch,
              batches             = [];

        expect(plugin.startEdit(editedRecord, 'name')).toBe(true);
        await settleGrid(grid);

        // Plain-column grid: neither row owns component-column children
        expect(Object.keys(editedRow.components || {})).toEqual([]);
        expect(Object.keys(siblingRow.components || {})).toEqual([]);

        VdomHelper.updateBatch = async function(data) {
            batches.push({roots: Object.keys(data.updates)});
            return originalUpdateBatch.call(this, data)
        };

        try {
            // 1. Direct flushRowUpdates({includeComponents: true, rows: [editedRow, siblingRow]})
            view.flushRowUpdates({includeComponents: true, rows: [editedRow, siblingRow]});

            expect(editedRow.updateDepth,  'edited plain row widens to full depth').toBe(-1);
            expect(siblingRow.updateDepth, 'unedited sibling row stays at depth 1').toBe(1);

            await settleGrid(grid);

            expect(batches).toHaveLength(1);
            expect(batches[0].roots, 'edited row emits as its own full-depth root alongside View')
                .toEqual(expect.arrayContaining([view.id, editedRow.id]));
            expect(batches[0].roots).not.toContain(siblingRow.id);

            // 2. Sibling-field record mutation on the edited record widens the edited row end-to-end
            batches.length = 0;
            editedRecord.set({status: 'Updated'});

            expect(editedRow.updateDepth, 'record mutation on edited record widens edited row to -1').toBe(-1);

            await settleGrid(grid);

            expect(batches).toHaveLength(1);
            expect(batches[0].roots).toEqual(expect.arrayContaining([view.id, editedRow.id]));

            // 3. includeComponents: false does not widen even with an active edit session
            batches.length = 0;
            view.flushRowUpdates({includeComponents: false, rows: [editedRow]});

            expect(editedRow.updateDepth, 'includeComponents: false keeps default depth 1').toBe(1);

            await settleGrid(grid);

            expect(batches).toHaveLength(1);
            expect(batches[0].roots).toEqual([view.id]);

            // 4. Held session (session.held truthy) does NOT widen
            await plugin.holdEdit();
            await settleGrid(grid);

            expect(grid.editSession.held).toBe(1);

            batches.length = 0;
            view.flushRowUpdates({includeComponents: true, rows: [editedRow, siblingRow]});

            expect(editedRow.updateDepth,  'held edit session does not widen edited row').toBe(1);
            expect(siblingRow.updateDepth, 'sibling stays at depth 1 while held').toBe(1);

            await settleGrid(grid);

            expect(batches).toHaveLength(1);
            expect(batches[0].roots).toEqual([view.id]);

            // 5. Releasing the hold restores widening
            plugin.releaseEdit();
            await settleGrid(grid);

            batches.length = 0;
            view.flushRowUpdates({includeComponents: true, rows: [editedRow]});

            expect(editedRow.updateDepth, 'released edit session widens again').toBe(-1);

            await settleGrid(grid);

            expect(batches[0].roots).toEqual(expect.arrayContaining([view.id, editedRow.id]))
        } finally {
            VdomHelper.updateBatch = originalUpdateBatch
        }
    });

    test('flushRowUpdates collapsed path widens View to updateDepth = -1 with denseUpdate when #deferredViewData is pending', async () => {
        const {grid, store}   = track(await createGrid({cellEditing: true})),
              {body, view}    = grid,
              plugin          = grid.getPlugin('grid-cell-editing'),
              editedRecord    = store.getAt(0),
              editedRow       = body.getRow(editedRecord),
              origFlushWindow = view.flushWindow;

        let flushWindowCalls = 0;

        view.flushWindow = function(...args) {
            flushWindowCalls++;
            return origFlushWindow.apply(this, args)
        };

        try {
            expect(plugin.startEdit(editedRecord, 'name')).toBe(true);
            await settleGrid(grid);

            // Stage a real in-flight View update with #deferredViewData pending
            view.update();
            expect(view.isVdomUpdating).toBe(true);

            view.createViewData(true, false);
            expect(VDomUpdate.preUpdateMap.has(view.id)).toBe(true);

            flushWindowCalls = 0;
            view.flushRowUpdates({includeComponents: true, rows: [editedRow]});

            expect(view.updateDepth, 'collapsed flush with active unheld edit widens View to -1').toBe(-1);
            expect(view.denseUpdate, 'collapsed flush marks View denseUpdate').toBe(true);
            expect(flushWindowCalls, 'collapsed flush with active editor skips finite flushWindow()').toBe(0);

            await settleGrid(grid);

            // When the edit session is held, collapsed flush falls back to finite flushWindow()
            await plugin.holdEdit();
            await settleGrid(grid);

            view.update();
            expect(view.isVdomUpdating).toBe(true);

            view.createViewData(true, false);
            expect(VDomUpdate.preUpdateMap.has(view.id)).toBe(true);

            flushWindowCalls = 0;
            view.flushRowUpdates({includeComponents: true, rows: [editedRow]});

            expect(flushWindowCalls, 'held session falls back to finite flushWindow()').toBe(1);
            expect(view.updateDepth, 'held session keeps finite View depth').toBeGreaterThan(0);

            await settleGrid(grid)
        } finally {
            view.flushWindow = origFlushWindow
        }
    });

    test('flushRowUpdates collapsed path widens View to updateDepth = -1 with denseUpdate when componentRows.size > bodies.length', async () => {
        const {grid, store} = track(await createGrid({
            cellEditing: true,
            columns    : [
                {dataField: 'id',   text: 'ID',   width: 60},
                {dataField: 'name', text: 'Name', width: 200, editable: true},
                {
                    dataField: 'badge',
                    text     : 'Badge',
                    type     : 'component',
                    width    : 140,
                    component: ({record}) => ({
                        module: Component,
                        html  : record.badge
                    })
                }
            ]
        }));

        const {body, view}    = grid,
              plugin          = grid.getPlugin('grid-cell-editing'),
              editedRecord    = store.getAt(0),
              siblingRecord   = store.getAt(1),
              editedRow       = body.getRow(editedRecord),
              siblingRow      = body.getRow(siblingRecord),
              origFlushWindow = view.flushWindow;

        let flushWindowCalls = 0;

        view.flushWindow = function(...args) {
            flushWindowCalls++;
            return origFlushWindow.apply(this, args)
        };

        try {
            expect(view.bodies).toHaveLength(1);
            expect(Object.keys(siblingRow.components || {}).length).toBeGreaterThan(0);

            expect(plugin.startEdit(editedRecord, 'name')).toBe(true);
            await settleGrid(grid);

            // Both rows enter componentRows (size 2 > 1 body) and editedRow sets hasActiveEditor = true
            flushWindowCalls = 0;
            view.flushRowUpdates({includeComponents: true, rows: [editedRow, siblingRow]});

            expect(view.updateDepth, 'collapsed multi-row flush with active editor widens View to -1').toBe(-1);
            expect(view.denseUpdate, 'collapsed multi-row flush marks View denseUpdate').toBe(true);
            expect(flushWindowCalls, 'collapsed multi-row flush with active editor skips finite flushWindow()').toBe(0);

            await settleGrid(grid);

            // Holding the session keeps componentRows.size === 2 > 1, but clears hasActiveEditor -> finite flushWindow()
            await plugin.holdEdit();
            await settleGrid(grid);

            flushWindowCalls = 0;
            view.flushRowUpdates({includeComponents: true, rows: [editedRow, siblingRow]});

            expect(flushWindowCalls, 'held session in collapsed multi-row flush uses finite flushWindow()').toBe(1);
            expect(view.updateDepth, 'held session keeps finite View depth').toBeGreaterThan(0);

            await settleGrid(grid)
        } finally {
            view.flushWindow = origFlushWindow
        }
    });

    test('syncBodies refuses canJoinUncollected while a CellEditing session is active and allows it when absent or idle', async () => {
        const installSpies = view => {
            const orig = {
                createViewData    : view.createViewData,
                flushWindow       : view.flushWindow,
                prepareWindowFlush: view.prepareWindowFlush,
                renderBodies      : view.renderBodies
            };

            const counts = {
                createViewData    : 0,
                flushWindow       : 0,
                prepareWindowFlush: 0,
                renderBodies      : 0
            };

            view.createViewData = function(...args) {
                counts.createViewData++;
                return orig.createViewData.apply(this, args)
            };
            view.flushWindow = function(...args) {
                counts.flushWindow++;
                return orig.flushWindow.apply(this, args)
            };
            view.prepareWindowFlush = function(...args) {
                counts.prepareWindowFlush++;
                return orig.prepareWindowFlush.apply(this, args)
            };
            view.renderBodies = function(...args) {
                counts.renderBodies++;
                return orig.renderBodies.apply(this, args)
            };

            return {
                counts,
                reset() {
                    counts.createViewData     = 0;
                    counts.flushWindow        = 0;
                    counts.prepareWindowFlush = 0;
                    counts.renderBodies       = 0
                },
                restore() {
                    view.createViewData     = orig.createViewData;
                    view.flushWindow        = orig.flushWindow;
                    view.prepareWindowFlush = orig.prepareWindowFlush;
                    view.renderBodies       = orig.renderBodies
                }
            }
        };

        // 1. Plugin absent: syncBodies joins an uncollected View flight
        const {grid: plainGrid} = track(await createGrid({cellEditing: false})),
              plainView         = plainGrid.view,
              plainSpies        = installSpies(plainView);

        try {
            plainView.update();
            expect(plainView.isVdomUpdating).toBe(true);
            expect(VDomUpdate.isAwaitingCollection(plainView.id)).toBe(true);

            plainView.syncBodies(200);

            expect(plainSpies.counts.renderBodies,       'plugin absent joins uncollected flight').toBe(1);
            expect(plainSpies.counts.prepareWindowFlush, 'plugin absent prepares flush directly').toBe(1);
            expect(plainSpies.counts.createViewData,     'plugin absent does not defer createViewData').toBe(0);
            expect(plainSpies.counts.flushWindow,        'plugin absent does not queue second flight').toBe(0);
            expect(VDomUpdate.preUpdateMap.has(plainView.id)).toBe(false);

            await settleGrid(plainGrid)
        } finally {
            plainSpies.restore()
        }

        // 2. Plugin present: idle joins, active unheld refuses, active held refuses, cancelled joins again
        const {grid, store} = track(await createGrid({cellEditing: true})),
              {view}        = grid,
              plugin        = grid.getPlugin('grid-cell-editing'),
              record        = store.getAt(0),
              spies         = installSpies(view);

        try {
            // 2a. Idle (session === null): allowed to join
            view.update();
            expect(VDomUpdate.isAwaitingCollection(view.id)).toBe(true);

            view.syncBodies(200);

            expect(spies.counts.renderBodies,   'idle CellEditing joins uncollected flight').toBe(1);
            expect(spies.counts.createViewData, 'idle CellEditing does not defer createViewData').toBe(0);
            expect(spies.counts.flushWindow,    'idle CellEditing does not call flushWindow').toBe(0);

            await settleGrid(grid);

            // Return to top before starting edit on record 0
            view.syncBodies(0);
            await settleGrid(grid);

            // 2b. Active unheld session: MUST refuse canJoinUncollected
            expect(plugin.startEdit(record, 'name')).toBe(true);
            await settleGrid(grid);

            spies.reset();
            view.update();
            expect(view.isVdomUpdating).toBe(true);
            expect(VDomUpdate.isAwaitingCollection(view.id)).toBe(true);

            view.syncBodies(200);

            expect(spies.counts.renderBodies,   'active edit refuses canJoinUncollected sync render').toBe(0);
            expect(spies.counts.createViewData, 'active edit defers through createViewData').toBe(1);
            expect(spies.counts.flushWindow,    'active edit queues flushWindow behind current flight').toBe(1);
            expect(VDomUpdate.preUpdateMap.has(view.id), 'active edit registers deferred pre-update').toBe(true);
            expect(view.needsVdomUpdate,        'active edit queues follow-up View update').toBe(true);

            await settleGrid(grid);

            // 2c. Active held session: STILL refuses canJoinUncollected (!gridContainer.editSession is false)
            await plugin.holdEdit();
            await settleGrid(grid);

            expect(plugin.session).toBeTruthy();
            expect(plugin.session.held).toBe(1);

            spies.reset();
            view.update();
            expect(VDomUpdate.isAwaitingCollection(view.id)).toBe(true);

            view.syncBodies(400);

            expect(spies.counts.renderBodies,   'held edit still refuses canJoinUncollected').toBe(0);
            expect(spies.counts.createViewData, 'held edit still defers through createViewData').toBe(1);
            expect(spies.counts.flushWindow,    'held edit still queues flushWindow').toBe(1);
            expect(VDomUpdate.preUpdateMap.has(view.id)).toBe(true);

            await settleGrid(grid);

            // 2d. Cancelled session: allowed to join again
            plugin.cancelEdit();
            await settleGrid(grid);

            expect(grid.editSession).toBeNull();

            spies.reset();
            view.update();
            expect(VDomUpdate.isAwaitingCollection(view.id)).toBe(true);

            view.syncBodies(0);

            expect(spies.counts.renderBodies,   'cancelled edit allows joining uncollected flight again').toBe(1);
            expect(spies.counts.createViewData, 'cancelled edit does not defer createViewData').toBe(0);
            expect(spies.counts.flushWindow,    'cancelled edit does not call flushWindow').toBe(0);

            await settleGrid(grid)
        } finally {
            spies.restore()
        }
    })
});
