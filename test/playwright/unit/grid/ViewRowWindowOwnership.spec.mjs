/**
 * @file test/playwright/unit/grid/ViewRowWindowOwnership.spec.mjs
 * @summary `Neo.grid.View` owns the single row window, store subscription, and VDOM flush across all bodies.
 *
 * Verifies the View-owned row-window and single-flush invariants:
 * - Bodies hold zero vertical window state, zero store subscriptions, and zero silent-latch/sibling-ref machinery.
 * - A record change or selection toggle across a 3-body locked grid flushes in ONE sparse depth-2 View `updateBatch`
 *   with exact root membership (`[view.id]` for plain rows, `[view.id, componentRow.id]` when a row has a component
 *   cell) and every clean sibling row pruned (`neoIgnore: true`).
 * - `grid.Container#repaintCells()` repaints all regions in one dense View flight even when records are unchanged.
 * - `scrollEdge` fires once on `grid.View` and forwards on center `grid.body` only (never on locked bodies).
 * - Construction seeds `bufferRowRange`, `animatedRowSorting`, and `pluginAnimateRowsConfig` from `body:` while
 *   explicit `view:` config wins; one `AnimateRows` plugin lives on `View` with no `viewBatches` or monkey-patching.
 *
 * @see Neo.grid.View
 * @see Neo.grid.Body
 * @see Neo.grid.Container#repaintCells
 * @see Neo.grid.plugin.AnimateRows
 */
import {setup} from '../../setup.mjs';

const appName = 'GridViewRowWindowOwnershipTest';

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
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import Component          from '../../../../src/component/Base.mjs';
import AnimateRows        from '../../../../src/grid/plugin/AnimateRows.mjs';
import GridBody           from '../../../../src/grid/Body.mjs';
import GridContainer      from '../../../../src/grid/Container.mjs';
import Store              from '../../../../src/data/Store.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';

class OwnershipCellBadge extends Component {
    static config = {
        className: 'Test.Unit.Grid.ViewRowWindowOwnership.CellBadge',
        ntype    : 'ownership-cell-badge'
    }
}

OwnershipCellBadge = Neo.setupClass(OwnershipCellBadge);

/**
 * Counts pruned (`neoIgnore: true`) row placeholders and expanded row nodes inside a View payload.
 * @param {Object} viewPayload
 * @param {Neo.grid.Body[]} bodies
 * @returns {{expandedIds: String[], prunedIds: String[]}}
 */
function inspectBodyRowsInPayload(viewPayload, bodies) {
    const bodyIdSet   = new Set(bodies.map(body => body.id)),
          expandedIds = [],
          prunedIds   = [];

    const walk = node => {
        if (!node || typeof node !== 'object') {
            return
        }

        if (bodyIdSet.has(node.id) && Array.isArray(node.cn)) {
            node.cn.forEach(child => {
                if (child.neoIgnore) {
                    prunedIds.push(child.componentId || child.id)
                } else {
                    expandedIds.push(child.id || child.componentId)
                }
            });
            return
        }

        Array.isArray(node.cn) && node.cn.forEach(walk)
    };

    walk(viewPayload.vdom);

    return {expandedIds, prunedIds}
}

/**
 * Finds the rendered cell text inside a row's vnode for a given dataField.
 * @param {Neo.grid.Row} row
 * @param {String}       field
 * @returns {String|undefined}
 */
function vnodeCellText(row, field) {
    const cell = row?.vnode?.childNodes?.find(node => node.attributes?.['data-field'] === field);

    return cell?.innerHTML ?? cell?.textContent ?? cell?.childNodes?.[0]?.textContent
}

/**
 * Drains all pending VDOM flights on the View and its bodies.
 * @param {Neo.grid.Container} grid
 */
async function settleGrid(grid) {
    await expect.poll(() => Boolean(
        grid.view.isVdomUpdating || grid.view.needsVdomUpdate ||
        grid.view.bodies.some(body => body.isVdomUpdating || body.needsVdomUpdate)
    )).toBe(false)
}

/**
 * Creates and mounts a 3-body locked grid (`bodyStart`, `body`, `bodyEnd`) with 20 records.
 * @param {Object} [options={}]
 * @param {Boolean} [options.withComponentCell=false]
 * @param {Object}  [options.gridConfig={}]
 * @returns {Promise<{grid: Neo.grid.Container, store: Neo.data.Store}>}
 */
async function createLockedGrid({count = 20, gridConfig = {}, withComponentCell = false} = {}) {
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
        data: Array.from({length: count}, (_, index) => ({
            code: `C-${index}`,
            id  : index,
            name: `Name ${index}`,
            tail: `T-${index}`
        }))
    });

    const centerColumn = withComponentCell
        ? {
            component: ({record}) => ({module: OwnershipCellBadge, text: record.name}),
            dataField: 'name',
            text     : 'Name',
            type     : 'component',
            width    : 200
        }
        : {dataField: 'name', text: 'Name', width: 200};

    const grid = Neo.create(GridContainer, {
        appName,
        columns: [
            {dataField: 'code', locked: 'start', text: 'Code', width: 100},
            centerColumn,
            {dataField: 'tail', locked: 'end',   text: 'Tail', width: 100}
        ],
        height   : 400,
        rowHeight: 40,
        store,
        view     : {bufferRowRange: 2},
        width    : 600,
        ...gridConfig
    });

    await grid.initVnode();
    grid.mounted = true;

    await Promise.all(grid.headerWrapper.getToolbars().map(toolbar => toolbar.passSizeToBody()));
    grid.view.bodies.forEach(body => body.set({containerWidth: 600}));
    grid.view.availableHeight = 360;

    await settleGrid(grid);

    return {grid, store}
}

test.describe('grid.View row-window, store-subscription, and single-flush ownership (#23286)', () => {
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

    test('AC-2: bodies hold zero vertical state, zero store listeners, zero sibling refs, and zero skipCreateViewData', async () => {
        const {grid, store}                    = track(await createLockedGrid()),
              {body, bodyEnd, bodyStart, view} = grid,
              bodies                           = [bodyStart, body, bodyEnd];

        const removedConfigs = [
            'animatedRowSorting', 'availableHeight', 'availableRows', 'bufferRowRange',
            'hasSilentVdomChanges', 'mountedRows', 'pluginAnimateRowsConfig', 'rowPoolSize',
            'scrollTop', 'skipCreateViewData', 'startIndex', 'visibleRows'
        ];
        const removedMethods = [
            'afterSetStore', 'createViewData', 'getAriaRowOwns', 'getContentHeight',
            'getRowOffset', 'getScrollExtent', 'onStoreFilter', 'onStoreLoad',
            'onStoreRecordBaselineChange', 'onStoreRecordChange', 'onStoreRowsChange',
            'scrollByRows', 'syncAriaRowOwns', 'updateAvailableRows',
            'updateMountedAndVisibleRows', 'updateScrollHeight'
        ];

        for (const regionBody of bodies) {
            for (const key of removedConfigs) {
                expect(regionBody.isConfig(key), `${regionBody.region} body must not declare config ${key}`).toBe(false);
                expect(key in regionBody, `${regionBody.region} body must not hold property ${key}`).toBe(false)
            }

            for (const method of removedMethods) {
                expect(typeof regionBody[method], `${regionBody.region} body must not define ${method}`).toBe('undefined')
            }
        }

        // Exactly ONE View subscription per store event across all 3 bodies
        const eventMapSym = Object.getOwnPropertySymbols(store).find(sym => sym.description === 'eventMap');

        expect(eventMapSym, 'store exposes its Observable eventMap symbol').toBeDefined();

        for (const eventName of ['filter', 'load', 'recordBaselineChange', 'recordChange', 'rowsChange']) {
            const listeners = (store[eventMapSym]?.[eventName] || []).filter(entry =>
                entry.scope === view || bodies.includes(entry.scope)
            );

            expect(listeners.map(entry => entry.scope), `one View listener for store ${eventName}`).toEqual([view])
        }

        expect(typeof AnimateRows.viewBatches).toBe('undefined')
    });

    test('AC-3 (plain 3-body grid): one record change and one selection toggle each emit 1 sparse View root with all clean rows pruned', async () => {
        const {grid, store}                    = track(await createLockedGrid()),
              {body, bodyEnd, bodyStart, view} = grid,
              bodies                           = [bodyStart, body, bodyEnd],
              originalUpdateBatch              = VdomHelper.updateBatch,
              batches                          = [];

        VdomHelper.updateBatch = async function(data) {
            batches.push({
                roots     : Object.keys(data.updates),
                inspection: data.updates[view.id] ? inspectBodyRowsInPayload(data.updates[view.id], bodies) : null
            });
            return originalUpdateBatch.call(this, data)
        };

        try {
            const targetRecord = store.get(2),
                  targetRows   = bodies.map(item => item.getRow(targetRecord)),
                  totalRows    = bodies.reduce((sum, item) => sum + item.items.length, 0);

            expect(targetRows.every(Boolean), 'record 2 is mounted in all 3 regions').toBe(true);
            expect(totalRows, 'pool spans 3 bodies with clean siblings to prune').toBeGreaterThan(3);

            // 1. Single record mutation spanning start, center, and end columns
            targetRecord.set({code: 'C-2*', name: 'Name 2*', tail: 'T-2*'});
            await settleGrid(grid);

            expect(batches, 'one VDOM flight across all 3 bodies').toHaveLength(1);
            expect(batches[0].roots, 'plain rows are carried inside the single View root').toEqual([view.id]);

            const recordInspection = batches[0].inspection;

            expect(recordInspection.expandedIds.sort(), 'only the 3 touched rows are expanded').toEqual(targetRows.map(row => row.id).sort());
            expect(recordInspection.prunedIds, 'every clean sibling row across all 3 bodies is pruned').toHaveLength(totalRows - 3);

            expect(vnodeCellText(targetRows[0], 'code')).toBe('C-2*');
            expect(vnodeCellText(targetRows[1], 'name')).toBe('Name 2*');
            expect(vnodeCellText(targetRows[2], 'tail')).toBe('T-2*');

            // 2. Selection toggle across all 3 bodies
            const targetId = view.getRecordId(targetRecord);

            batches.length = 0;
            view.selectionModel.selectRow(targetId);
            await settleGrid(grid);

            expect(batches, 'selection toggle emits one VDOM flight across all 3 bodies').toHaveLength(1);
            expect(batches[0].roots, 'selection toggle carries all 3 rows inside the single View root').toEqual([view.id]);

            const selectInspection = batches[0].inspection;

            expect(selectInspection.expandedIds.sort()).toEqual(targetRows.map(row => row.id).sort());
            expect(selectInspection.prunedIds).toHaveLength(totalRows - 3);

            for (const row of targetRows) {
                expect(row.vnode.className, `${row.id} carries neo-selected in vnode`).toContain('neo-selected');
                expect(row.vnode.attributes?.['aria-selected'], `${row.id} carries aria-selected on ARIA lead region only`)
                    .toBe(row.parent.isAriaLeadRegion ? 'true' : undefined)
            }

            // 3. Deselection toggle across all 3 bodies
            batches.length = 0;
            view.selectionModel.deselectRow(targetId);
            await settleGrid(grid);

            expect(batches).toHaveLength(1);
            expect(batches[0].roots).toEqual([view.id]);
            for (const row of targetRows) {
                expect(row.vnode.className || []).not.toContain('neo-selected')
            }
        } finally {
            VdomHelper.updateBatch = originalUpdateBatch
        }
    });

    test('AC-3 (component-cell 3-body grid): record change emits [view, componentRow] in 1 batch and selection toggle stays [view]', async () => {
        const {grid, store}                    = track(await createLockedGrid({withComponentCell: true})),
              {body, bodyEnd, bodyStart, view} = grid,
              bodies                           = [bodyStart, body, bodyEnd],
              originalUpdateBatch              = VdomHelper.updateBatch,
              batches                          = [];

        VdomHelper.updateBatch = async function(data) {
            batches.push({
                roots     : Object.keys(data.updates),
                inspection: data.updates[view.id] ? inspectBodyRowsInPayload(data.updates[view.id], bodies) : null
            });
            return originalUpdateBatch.call(this, data)
        };

        try {
            const targetRecord = store.get(2),
                  startRow     = bodyStart.getRow(targetRecord),
                  centerRow    = body.getRow(targetRecord),
                  endRow       = bodyEnd.getRow(targetRecord),
                  totalRows    = bodies.reduce((sum, item) => sum + item.items.length, 0);

            expect(centerRow.components?.name).toBeInstanceOf(OwnershipCellBadge);

            // 1. Record change: plain start/end rows carried inside View, component-cell center row emitted as its own root in the SAME batch
            targetRecord.set({code: 'C-2-comp', name: 'Badge 2*', tail: 'T-2-comp'});
            await settleGrid(grid);

            expect(batches, 'one batch carries both View and the component-cell row').toHaveLength(1);
            expect(batches[0].roots.sort(), 'exact emitted roots: View + component-cell row only')
                .toEqual([view.id, centerRow.id].sort());

            const inspection = batches[0].inspection;

            expect(inspection.expandedIds.sort(), 'View payload expands only the two plain rows').toEqual([startRow.id, endRow.id].sort());
            // Clean rows + boundary placeholder for centerRow are all pruned from View's payload
            expect(inspection.prunedIds).toHaveLength(totalRows - 2);
            expect(inspection.prunedIds).toContain(centerRow.id);

            expect(vnodeCellText(startRow, 'code')).toBe('C-2-comp');
            expect(centerRow.components.name.vnode.textContent).toBe('Badge 2*');
            expect(vnodeCellText(endRow, 'tail')).toBe('T-2-comp');

            // 2. Selection toggle on the same component-cell grid: no child component changed, so View carries all 3 rows in 1 root
            batches.length = 0;
            view.selectionModel.selectRow(view.getRecordId(targetRecord));
            await settleGrid(grid);

            expect(batches).toHaveLength(1);
            expect(batches[0].roots).toEqual([view.id]);
            expect(centerRow.vnode.className).toContain('neo-selected');

            // 3. Multi-row batch across > bodies.length component-cell rows collapses to ONE dense View root (no 1+N fragmentation)
            batches.length = 0;
            store.updateRows([0, 1, 2, 3, 4].map(key => ({key, values: {code: `B-${key}`, name: `Batch ${key}`, tail: `E-${key}`}})));
            await settleGrid(grid);

            expect(batches).toHaveLength(1);
            expect(batches[0].roots).toEqual([view.id]);
            expect(body.getRow(store.get(4)).components.name.vnode.textContent).toBe('Batch 4')
        } finally {
            VdomHelper.updateBatch = originalUpdateBatch
        }
    });

    test('Container#repaintCells repaints all 3 bodies in one dense View batch even on unchanged records', async () => {
        let   renderCalls = 0;
        const {grid}      = track(await createLockedGrid({
            gridConfig: {
                columns: [
                    {dataField: 'code', locked: 'start', text: 'Code', width: 100, renderer: ({value}) => { renderCalls++; return value }},
                    {dataField: 'name',                  text: 'Name', width: 200, renderer: ({value}) => { renderCalls++; return value }},
                    {dataField: 'tail', locked: 'end',   text: 'Tail', width: 100, renderer: ({value}) => { renderCalls++; return value }}
                ]
            }
        }));

        const originalUpdateBatch = VdomHelper.updateBatch,
              batches             = [];

        VdomHelper.updateBatch = async function(data) {
            batches.push(Object.keys(data.updates));
            return originalUpdateBatch.call(this, data)
        };

        try {
            renderCalls = 0;
            grid.repaintCells();
            await settleGrid(grid);

            expect(batches, 'repaintCells produces one View flight').toEqual([[grid.view.id]]);
            expect(renderCalls, 'repaintCells re-renders cells across all 3 bodies for unchanged records')
                .toBeGreaterThanOrEqual(grid.body.items.filter(row => row.record).length * 3)
        } finally {
            VdomHelper.updateBatch = originalUpdateBatch
        }
    });

    test('AC-4: scrollEdge fires once on View and forwards on center body only — locked bodies never fire it', async () => {
        const {grid}                           = track(await createLockedGrid()),
              {body, bodyEnd, bodyStart, view} = grid,
              viewEdges                        = [],
              centerEdges                      = [],
              lockedEdges                      = [];

        view.on('scrollEdge',      event => viewEdges.push(event));
        body.on('scrollEdge',      event => centerEdges.push(event));
        bodyStart.on('scrollEdge', event => lockedEdges.push(['start', event]));
        bodyEnd.on('scrollEdge',   event => lockedEdges.push(['end',   event]));

        // Scroll to the end of the 20-row store
        view.syncBodies(12 * 40);
        await settleGrid(grid);

        expect(viewEdges).toHaveLength(1);
        expect(centerEdges).toHaveLength(1);
        expect(centerEdges[0].source).toBe(body.id);
        expect(viewEdges[0].source).toBe(view.id);
        expect(lockedEdges, 'locked bodies never emit scrollEdge').toEqual([])
    });

    test('AC-5 & AC-6: body: seeds bufferRowRange / animatedRowSorting / pluginAnimateRowsConfig onto View, and explicit view: wins', async () => {
        const seeded = track(await createLockedGrid({
            gridConfig: {
                body: {
                    animatedRowSorting     : true,
                    bufferRowRange         : 5,
                    pluginAnimateRowsConfig: {transitionDuration: 350}
                },
                view: {}
            }
        }));

        expect(seeded.grid.view.bufferRowRange).toBe(5);
        expect(seeded.grid.view.animatedRowSorting).toBe(true);
        expect(seeded.grid.view.pluginAnimateRowsConfig).toEqual({transitionDuration: 350});

        await expect.poll(() => !!seeded.grid.view.getPlugin('grid-animate-rows')).toBe(true);
        expect(seeded.grid.view.getPlugin('grid-animate-rows').transitionDuration).toBe(350);
        seeded.grid.view.bodies.forEach(body => {
            expect(body.getPlugin('grid-animate-rows')).toBeNull();
            expect(body.isConfig('bufferRowRange')).toBe(false);
            expect(body.isConfig('animatedRowSorting')).toBe(false)
        });

        // Explicit view: config wins over body: seed
        const explicit = track(await createLockedGrid({
            gridConfig: {
                body: {
                    animatedRowSorting     : true,
                    bufferRowRange         : 5,
                    pluginAnimateRowsConfig: {transitionDuration: 350}
                },
                view: {
                    animatedRowSorting     : false,
                    bufferRowRange         : 2,
                    pluginAnimateRowsConfig: {transitionDuration: 150}
                }
            }
        }));

        expect(explicit.grid.view.bufferRowRange).toBe(2);
        expect(explicit.grid.view.animatedRowSorting).toBe(false);
        expect(explicit.grid.view.pluginAnimateRowsConfig).toEqual({transitionDuration: 150});
        expect(explicit.grid.view.getPlugin('grid-animate-rows')).toBeNull()
    });

    test('onStoreFilter skips adoptSelectedRecords and syncBodies coalesces renderBodies while View is in flight', async () => {
        const {grid, store}       = track(await createLockedGrid({count: 80})),
              {body, view}        = grid,
              originalAdopt       = view.adoptSelectedRecords,
              originalRender      = view.renderBodies,
              originalUpdateBatch = VdomHelper.updateBatch;
        let   adoptCalls  = 0,
              renderCalls = 0,
              releaseFlight;

        view.adoptSelectedRecords = function(...args) {
            adoptCalls++;
            return originalAdopt.apply(this, args)
        };

        try {
            store.filters = [{property: 'code', operator: '===', value: 'C-0'}];
            await settleGrid(grid);
            expect(adoptCalls, 'filter does not re-scan store records via adoptSelectedRecords').toBe(0);

            store.filters = [];
            await settleGrid(grid);
            expect(adoptCalls).toBe(0);

            const flightGate = new Promise(resolve => { releaseFlight = resolve });
            let   first      = true,
                  flightEntered = false;

            VdomHelper.updateBatch = async function(data) {
                if (first) {
                    first         = false;
                    flightEntered = true;
                    await flightGate
                }
                return originalUpdateBatch.call(this, data)
            };

            view.renderBodies = function(...args) {
                renderCalls++;
                return originalRender.apply(this, args)
            };

            view.syncBodies(200);
            await expect.poll(() => flightEntered).toBe(true);
            renderCalls = 0;

            // Back-to-back buffer-crossing scrolls while in flight coalesce into one renderBodies pass on landing
            view.syncBodies(400);
            view.syncBodies(600);
            expect(renderCalls, 'syncBodies defers renderBodies while View flight is in progress').toBe(0);
            expect(view.needsVdomUpdate).toBe(true);

            releaseFlight();
            await settleGrid(grid);

            expect(renderCalls, 'coalesced scrolls render once after flight lands').toBe(1);
            expect(body.getRow(store.get(15))).toBeTruthy()
        } finally {
            releaseFlight?.();
            view.adoptSelectedRecords = originalAdopt;
            view.renderBodies         = originalRender;
            VdomHelper.updateBatch    = originalUpdateBatch
        }
    });

    test('pre-mount scroll height seeding, passSizeToBody observers, and renderedScrollTop meta guard', async () => {
        // 1. Pre-mount body height is seeded immediately from store + rowHeight (before passSizeToBody measures)
        const seededStore = Neo.create(Store, {
                  keyProperty: 'id',
                  model      : {fields: [{name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}]},
                  data       : [{id: 1, name: 'Row 1'}, {id: 2, name: 'Row 2'}]
              }),
              seededGrid  = Neo.create(GridContainer, {
                  appName,
                  height   : 150,
                  rowHeight: 32,
                  store    : seededStore,
                  width    : 380,
                  columns  : [
                      {dataField: 'id',   text: 'ID',   width: 100},
                      {dataField: 'name', text: 'Name', width: 200}
                  ]
              });

        track({grid: seededGrid, store: seededStore});
        expect(seededGrid.body.vdom.height, 'initial body vdom.height reflects (2 + 1) * 32px before mount').toBe('96px');

        // 2. passSizeToBody fires reactive observeConfig observers while coalescing createViewData to one call
        const {grid, store} = track(await createLockedGrid({count: 80})),
              {body, view}  = grid,
              seen          = {height: [], width: []},
              originalRect  = grid.getLayoutRect,
              originalCvd   = view.createViewData,
              originalBatch = VdomHelper.updateBatch;
        let cvdCalls = 0,
              releaseFlight;

        const cleanups = [
            grid.observeConfig(body, 'containerWidth',  value => seen.width.push(value)),
            grid.observeConfig(view, 'availableHeight', value => seen.height.push(value))
        ];

        grid.getLayoutRect = async () => [
            {height: 520, top: 0, width: 720},
            {height: 40,  top: 0, width: 720},
            {height: 480, top: 40, width: 720}
        ];

        view.createViewData = function(...args) {
            cvdCalls++;
            return originalCvd.apply(this, args)
        };

        try {
            await grid.passSizeToBody();
            expect(seen.width,  'observeConfig fires on body.containerWidth').toEqual([720]);
            expect(seen.height, 'observeConfig fires on view.availableHeight').toEqual([480]);
            expect(cvdCalls,    'passSizeToBody coalesces all region writes into one View#createViewData').toBe(1);
            await settleGrid(grid);

            // 3. getVdomUpdateMeta reports last rendered scrollTop, never an unrendered deferred offset
            const flightGate = new Promise(resolve => { releaseFlight = resolve });
            let   holdFirst  = true,
                  flightEntered = false;

            VdomHelper.updateBatch = async function(data) {
                if (holdFirst) {
                    holdFirst     = false;
                    flightEntered = true;
                    await flightGate
                }
                return originalBatch.call(this, data)
            };

            view.syncBodies(200);
            await expect.poll(() => flightEntered).toBe(true);
            expect(view.getVdomUpdateMeta().scrollTop).toBe(200);

            view.syncBodies(800);
            expect(view.scrollTop, 'logical scrollTop tracks incoming scroll').toBe(800);
            expect(view.getVdomUpdateMeta().scrollTop, 'meta stays at rendered offset while 800 is deferred').toBe(200);

            releaseFlight();
            await settleGrid(grid);

            expect(view.getVdomUpdateMeta().scrollTop, 'meta advances once deferred render lands').toBe(800)
        } finally {
            releaseFlight?.();
            cleanups.forEach(fn => fn());
            grid.getLayoutRect     = originalRect;
            view.createViewData    = originalCvd;
            VdomHelper.updateBatch = originalBatch
        }
    });

    test('rows rendered while a scroll event waits for its throttled sync report the place their window came from', async () => {
        const {grid}                = track(await createLockedGrid({count: 80})),
              {scrollManager, view} = grid,
              originalUpdateBatch   = VdomHelper.updateBatch,
              {now}                 = Date,
              report                = scrollTop => scrollManager.onContainerScroll({target: {id: view.id, scrollTop}}),
              sent                  = [];
        let   releaseFlight;

        scrollManager.rowHoverSync = false;

        VdomHelper.updateBatch = async function(data) {
            const update = data.updates[view.id];

            if (update) {
                sent.push(update.meta.scrollTop);
                sent.length === 1 && await new Promise(resolve => {releaseFlight = resolve})
            }

            return originalUpdateBatch.call(this, data)
        };

        try {
            report(200);
            await expect.poll(() => Boolean(releaseFlight)).toBe(true);

            // With the clock standing still, the throttle runs the first sync at once, which waits for the flight, and holds
            // the second one back, whose report only moves scrollTop. It runs when the rows of the first are on their way
            const later = now() + 16;

            Date.now = () => later;
            report(800);
            report(1400);
            Date.now = now;
            scrollManager.syncGridBody.cancel();
            expect(view.scrollTop).toBe(1400);

            releaseFlight();
            await expect.poll(() => sent.length).toBeGreaterThan(1);
            scrollManager.syncGridBody();
            await expect.poll(() => sent.at(-1)).toBe(1400);
            await settleGrid(grid);

            // The end of the scroll may render a place once more
            expect([...new Set(sent)]).toEqual([200, 800, 1400])
        } finally {
            Date.now = now;
            releaseFlight?.();
            VdomHelper.updateBatch = originalUpdateBatch
        }
    });

    test('syncBodies joins an uncollected View flight (feed or continuation) and defers once dispatched', async () => {
        const {grid, store} = track(await createLockedGrid({
                  count     : 80,
                  gridConfig: {
                      columns: [
                          {dataField: 'code', locked: 'start', text: 'Code', width: 100},
                          {dataField: 'name',                  text: 'Name', width: 200, type: 'component', component: ({record}) => ({module: OwnershipCellBadge, text: record.name})},
                          {dataField: 'tail', locked: 'end',   text: 'Tail', width: 100}
                      ]
                  }
              })),
              {body, view}        = grid,
              originalUpdateBatch = VdomHelper.updateBatch,
              sentScrollTops      = [];
        let   holdNext      = false,
              flightEntered = false,
              releaseFlight;

        VdomHelper.updateBatch = async function(data) {
            if (data.updates[view.id]) {
                sentScrollTops.push(data.updates[view.id].meta?.scrollTop)
            }
            if (holdNext) {
                holdNext      = false;
                flightEntered = true;
                await new Promise(resolve => { releaseFlight = resolve })
            }
            return originalUpdateBatch.call(this, data)
        };

        try {
            // 1. Uncollected feed-origin View flight + pending body.promiseUpdate: scroll joins into ONE payload at Y=1400
            store.updateRows([0, 1, 2, 3, 4].map(key => ({key, values: {code: `F-${key}`, name: `Feed ${key}`, tail: `E-${key}`}})));
            let bodySettled = 0;
            body.addCls('joined-feed-cls');
            const bodyPromise = body.promiseUpdate().then(() => { bodySettled++ });

            expect(view.isVdomUpdating, 'feed flight opened View update').toBe(true);
            view.syncBodies(1400);

            await bodyPromise;
            await settleGrid(grid);

            expect(sentScrollTops, 'uncollected feed flight joined into a single Y=1400 payload').toEqual([1400]);
            expect(bodySettled, 'merged body.promiseUpdate settles once').toBe(1);
            expect(body.vnode.className).toContain('joined-feed-cls');
            expect(body.getRow(store.get(35)), 'target row at Y=1400 rendered').toBeTruthy();

            // 2. Uncollected continuation flight (triggered by onScrollEnd after prior flight resolves): incoming scroll joins into ONE payload
            sentScrollTops.length = 0;
            view.setBodiesScrolling(true);
            holdNext      = true;
            flightEntered = false;
            view.syncBodies(200);
            await expect.poll(() => flightEntered).toBe(true);

            // Scroll-end while Y=200 is dispatched queues continuation without redundant preUpdate projection
            view.setBodiesScrolling(false);
            view.syncBodies(200);

            releaseFlight();
            // Continuation starts synchronously inside resolveVdomUpdate and sits in awaitingCollectionSet
            await expect.poll(() => view.isVdomUpdating).toBe(true);
            view.syncBodies(800);
            await settleGrid(grid);

            expect(sentScrollTops, 'scroll arriving during uncollected continuation joins into [200, 800]').toEqual([200, 800]);
            expect(body.getRow(store.get(20)), 'target row at Y=800 rendered').toBeTruthy();

            // 3. Already-dispatched feed flight retains deferral and sends [800, 0] honestly
            sentScrollTops.length = 0;
            holdNext      = true;
            flightEntered = false;
            store.updateRows([18, 19, 20, 21, 22].map(key => ({key, values: {code: `D-${key}`, name: `Disp ${key}`, tail: `T-${key}`}})));
            await expect.poll(() => flightEntered).toBe(true);

            view.syncBodies(0);
            expect(view.getVdomUpdateMeta().scrollTop, 'dispatched flight keeps old rendered meta').toBe(800);

            releaseFlight();
            await settleGrid(grid);

            expect(sentScrollTops, 'dispatched feed flight followed by deferred scroll sends [800, 0]').toEqual([800, 0]);
            expect(vnodeCellText(grid.bodyStart.getRow(store.get(0)), 'code')).toBe('F-0')
        } finally {
            releaseFlight?.();
            VdomHelper.updateBatch = originalUpdateBatch
        }
    });

    test('re-projects content-sized row geometry updates arriving while a View flight is dispatched', async () => {
        const {grid, store} = track(await createLockedGrid({
                  count     : 40,
                  gridConfig: {
                      body            : {bufferRowRange: 2},
                      contentSizedRows: true
                  }
              })),
              {body, bodyEnd, bodyStart, view} = grid,
              bodies                           = [bodyStart, body, bodyEnd],
              originalUpdateBatch              = VdomHelper.updateBatch;
        let   holdNext      = false,
              flightEntered = false,
              releaseFlight;

        await expect.poll(() => Boolean(view.rowGeometry)).toBe(true);
        await settleGrid(grid);

        VdomHelper.updateBatch = async function(data) {
            if (holdNext && data.updates[view.id]) {
                holdNext      = false;
                flightEntered = true;
                await new Promise(resolve => { releaseFlight = resolve })
            }
            return originalUpdateBatch.call(this, data)
        };

        try {
            const record2       = store.get(2),
                  record3       = store.get(3),
                  record9       = store.get(9),
                  record10      = store.get(10),
                  record2Id     = view.getRecordId(record2),
                  record3Id     = view.getRecordId(record3),
                  record9Id     = view.getRecordId(record9),
                  mountedBefore = [...view.mountedRows];

            // 1. Measured row height growth while a real View flight is dispatched, keeping mountedRows unchanged
            holdNext      = true;
            flightEntered = false;
            store.updateRows([{key: 0, values: {code: 'B-0', name: 'Busy 0', tail: 'T-0'}}]);
            await expect.poll(() => flightEntered).toBe(true);

            view.setRowHeights(new Map([[record9Id, 75]]));
            expect(view.mountedRows, 'mounted row window stayed unchanged during busy measurement').toEqual(mountedBefore);

            releaseFlight();
            await settleGrid(grid);

            for (const regionBody of bodies) {
                expect(regionBody.getRow(record9).vnode.style.height, `${regionBody.region} row 9 height`).toBe('75px');
                expect(regionBody.getRow(record10).vnode.style.transform, `${regionBody.region} row 10 shifted`).toContain('435px')
            }

            // 2. Zero-net-extent height swap (+20 / -20) inside the viewport while a View flight is dispatched
            view.setRowHeights(new Map([[record3Id, 75]]));
            await settleGrid(grid);

            const totalBefore       = view.rowGeometry.totalHeight,
                  mountedBeforeSwap = [...view.mountedRows];

            holdNext      = true;
            flightEntered = false;
            store.updateRows([{key: 1, values: {code: 'B-1', name: 'Busy 1', tail: 'T-1'}}]);
            await expect.poll(() => flightEntered).toBe(true);

            view.setRowHeights(new Map([
                [record2Id, 60],
                [record3Id, 55]
            ]));
            expect(view.rowGeometry.totalHeight, 'net scroll extent stayed unchanged').toBe(totalBefore);
            expect(view.mountedRows, 'mounted row window stayed unchanged during same-extent swap').toEqual(mountedBeforeSwap);

            releaseFlight();
            await settleGrid(grid);

            for (const regionBody of bodies) {
                expect(regionBody.getRow(record2).vnode.style.height, `${regionBody.region} row 2 height`).toBe('60px');
                expect(regionBody.getRow(record3).vnode.style.height, `${regionBody.region} row 3 height`).toBe('55px');
                expect(regionBody.getRow(record3).vnode.style.transform, `${regionBody.region} row 3 shifted`).toContain('140px')
            }
        } finally {
            releaseFlight?.();
            VdomHelper.updateBatch = originalUpdateBatch
        }
    })
});
