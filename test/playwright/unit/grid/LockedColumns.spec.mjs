/**
 * @file test/playwright/unit/grid/LockedColumns.spec.mjs
 * @summary Unit tests for the High-Performance Locked Columns feature in the Grid architecture.
 *
 * This test suite validates the core mechanics of the **Locked Columns** feature, a crucial part of the
 * Grid's performance-oriented architecture. It ensures that the mathematical layout engine correctly
 * interprets the `locked` configuration (`'start'`, `null`, `'end'`) and seamlessly reorders the
 * structural column definitions, both during instantiation and when updated dynamically at runtime.
 *
 * By leveraging the 'Single-Thread Simulation' architecture for Playwright, these tests bypass visual
 * rendering overhead, allowing us to perform high-speed, deterministic assertions on internal
 * array sorting, getter states (e.g., `hasLockedColumns`), and the integration with the `ScrollManager`.
 *
 * @see Neo.grid.Container
 * @see Neo.grid.column.Base
 * @see Neo.grid.ScrollManager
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
        name             : 'GridLockedColumnsTest',
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import InstanceManager    from '../../../../src/manager/Instance.mjs';
import GridContainer      from '../../../../src/grid/Container.mjs';
import Store              from '../../../../src/data/Store.mjs';
import VDomUpdate         from '../../../../src/manager/VDomUpdate.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';

test.describe('Grid Locked Columns', () => {
    let grid, store;

    test.beforeEach(async () => {
        const data = [];
        for (let i = 0; i < 5; i++) {
            data.push({
                id  : i,
                col1: `C1-${i}`,
                col2: `C2-${i}`,
                col3: `C3-${i}`,
                col4: `C4-${i}`,
                col5: `C5-${i}`
            });
        }

        store = Neo.create(Store, {
            keyProperty: 'id',
            data,
            model      : {
                fields: [
                    {name: 'id',   type: 'Integer'},
                    {name: 'col1', type: 'String'},
                    {name: 'col2', type: 'String'},
                    {name: 'col3', type: 'String'},
                    {name: 'col4', type: 'String'},
                    {name: 'col5', type: 'String'}
                ]
            }
        });

        // Initialize with out-of-order locked states to test the automatic sorting during instantiation
        grid = Neo.create(GridContainer, {
            appName  : 'GridLockedColumnsTest',
            height   : 400,
            width    : 600,
            store,
            rowHeight: 40,
            columns  : [{
                dataField: 'col1',
                text     : 'Col 1 (Unlocked)',
                width    : 100
            }, {
                dataField: 'col2',
                text     : 'Col 2 (End)',
                width    : 100,
                locked   : 'end'
            }, {
                dataField: 'col3',
                text     : 'Col 3 (Start)',
                width    : 100,
                locked   : 'start'
            }, {
                dataField: 'col4',
                text     : 'Col 4 (Start 2)',
                width    : 100,
                locked   : 'start'
            }, {
                dataField: 'col5',
                text     : 'Col 5 (Unlocked)',
                width    : 100
            }]
        });

        await grid.initVnode();
        grid.mounted = true;

        await grid.timeout(50);
    });

    test.afterEach(async () => {
        await grid.timeout(20);
        grid?.destroy();
        store?.destroy();
    });

    test('Initial sortColumns properly orders start -> unlocked -> end', async () => {
        // The expected order of dataFields based on initial locked configurations:
        // start: col3, col4
        // unlocked: col1, col5
        // end: col2
        const expectedOrder = ['col3', 'col4', 'col1', 'col5', 'col2'];

        const actualOrder = grid.columns.items.map(col => col.dataField);

        expect(actualOrder).toEqual(expectedOrder);
    });

    test('hasLockedColumns getter evaluates correctly', async () => {
        expect(grid.hasLockedColumns).toBe(true);
    });

    test('Runtime onColumnLockChange triggers reorder', async () => {
        // Change 'col1' to locked: 'start'.
        // Expected new order: col3, col4, col1 (start), col5 (unlocked), col2 (end)
        const col1 = grid.columns.get('col1');

        // This triggers afterSetLocked -> grid.onColumnLockChange
        col1.locked = 'start';

        await grid.timeout(50);

        const expectedOrderAfterLock = ['col3', 'col4', 'col1', 'col5', 'col2'];
        const actualOrderAfterLock   = grid.columns.items.map(col => col.dataField);
        expect(actualOrderAfterLock).toEqual(expectedOrderAfterLock);

        // Now unlock 'col4'
        // Expected new order: col3, col1 (start), col4, col5 (unlocked), col2 (end)
        const col4 = grid.columns.get('col4');
        col4.locked = null;

        await grid.timeout(50);

        const expectedOrderAfterUnlock = ['col3', 'col1', 'col4', 'col5', 'col2'];
        const actualOrderAfterUnlock   = grid.columns.items.map(col => col.dataField);
        expect(actualOrderAfterUnlock).toEqual(expectedOrderAfterUnlock);

        // Change 'col5' to locked: 'end'
        // Original order before this step: col3, col1, col4, col5, col2 (col2 was already 'end')
        // When sorting: unlocked (col4) stays in place.
        // end (col5, col2): stable sort maintains relative order so col5 then col2.
        const col5 = grid.columns.get('col5');
        col5.locked = 'end';

        await grid.timeout(50);

        const expectedOrderAfterEnd = ['col3', 'col1', 'col4', 'col5', 'col2'];
        const actualOrderAfterEnd   = grid.columns.items.map(col => col.dataField);
        expect(actualOrderAfterEnd).toEqual(expectedOrderAfterEnd);
    });

    test('a lock change that fails releases the open edit it held', async () => {
        const calls  = [],
              plugin = {session: {}, holdEdit: async () => {calls.push('hold')}, releaseEdit: () => calls.push('release')};

        grid.getPlugin = ntype => ntype === 'grid-cell-editing' ? plugin : null;
        grid.headerToolbar.passSizeToBody = () => Promise.reject(new Error('measurement failed'));

        await expect(grid.onColumnLockChange(grid.columns.get('col1'))).rejects.toThrow('measurement failed');
        expect(calls).toEqual(['hold', 'release'])
    });

    test('Header toolbars are synchronized with column collection order across regions', async () => {
        const {headerWrapper} = grid;

        // Region membership: locked-start columns live in headerWrapper.headerStart,
        // unlocked columns in the center grid.headerToolbar, locked-end in headerWrapper.headerEnd
        expect(headerWrapper.headerStart.items.map(item => item.dataField)).toEqual(['col3', 'col4']);
        expect(grid.headerToolbar.items.map(item => item.dataField)).toEqual(['col1', 'col5']);
        expect(headerWrapper.headerEnd.items.map(item => item.dataField)).toEqual(['col2']);

        // The synchronization invariant: regions concatenated equal the collection order
        const concatOrder = [
            ...headerWrapper.headerStart.items,
            ...grid.headerToolbar.items,
            ...headerWrapper.headerEnd.items
        ].map(item => item.dataField);

        expect(concatOrder).toEqual(grid.columns.items.map(col => col.dataField));

        // Cross-region re-home: locking col1 moves its button out of the center toolbar
        // into headerStart, preserving collection order within each region
        const col1 = grid.columns.get('col1');
        col1.locked = 'start';
        await grid.timeout(50);

        expect(headerWrapper.headerStart.items.map(item => item.dataField)).toEqual(['col3', 'col4', 'col1']);
        expect(grid.headerToolbar.items.map(item => item.dataField)).toEqual(['col5']);
        expect(grid.getButton('col1')).toBeDefined();
    });

    test('A re-homed header button carries its new region\'s locked class, and every other button keeps its own', async () => {
        // The header seams and a locked button's stacking key on this class, so it has to follow the region
        const regionOf = () => Object.fromEntries(grid.columns.items.map(({dataField}) => {
            const {cls} = grid.getButton(dataField);

            return [dataField, cls.includes('neo-locked-start') ? 'start' : cls.includes('neo-locked-end') ? 'end' : null]
        }));

        expect(regionOf()).toEqual({col1: null, col2: 'end', col3: 'start', col4: 'start', col5: null});

        for (const [dataField, locked, expected] of [
            ['col1', 'start', {col1: 'start', col2: 'end', col3: 'start', col4: 'start', col5: null}],
            ['col1', 'end',   {col1: 'end',   col2: 'end', col3: 'start', col4: 'start', col5: null}],
            ['col2', null,    {col1: 'end',   col2: null,  col3: 'start', col4: 'start', col5: null}],
            ['col1', null,    {col1: null,    col2: null,  col3: 'start', col4: 'start', col5: null}]
        ]) {
            grid.columns.get(dataField).locked = locked;
            await grid.timeout(50);

            expect(regionOf(), `${dataField} → ${locked}`).toEqual(expected)
        }
    });

    test('a sort clears every other header\'s sort state, whichever region holds it', async () => {
        // The Store keeps one sorter, so exactly one header may show one
        const sortState = () => Object.fromEntries(grid.columns.items.map(({dataField}) => {
            const {cls, isSorted} = grid.getButton(dataField);

            return [dataField, cls.includes('neo-sort-hidden') ? null : isSorted]
        }));

        for (const dataField of ['col3', 'col1', 'col2', 'col4']) {
            grid.getButton(dataField).isSorted = 'ASC';
            await grid.timeout(20);

            expect(store.sorters.map(({property}) => property), dataField).toEqual([dataField]);
            expect(sortState(), dataField).toEqual({col1: null, col2: null, col3: null, col4: null, col5: null, [dataField]: 'ASC'})
        }
    });

    test('ScrollManager row addons are re-synced on lock state change', async () => {
        const {scrollManager} = grid;

        let hoverSyncActive = null,
            pinningCalled   = false;

        // Stub the addon-sync methods (main-thread addon round-trips are out of unit scope)
        scrollManager.updateRowScrollPinningAddon = ()     => {pinningCalled = true};
        scrollManager.updateGridRowHoverSyncAddon = active => {hoverSyncActive = active};

        const col1 = grid.columns.get('col1');
        col1.locked = 'start'; // afterSetLocked -> grid.onColumnLockChange -> sub-grid sync -> scrollManager addon re-sync

        await grid.timeout(50);

        expect(pinningCalled).toBe(true);
        expect(hoverSyncActive).toBe(grid.hasLockedColumns);
        expect(hoverSyncActive).toBe(true);
    });

    test('a late initial windowId owns every ScrollManager addon registration', async () => {
        const
            {scrollManager}  = grid,
            originalGetAddon = Neo.currentWorker.getAddon,
            getAddonCalls    = [],
            registrations    = [],
            targetAddons     = new Set([
                'GridDragScroll',
                'GridRowScrollPinning',
                'GridHorizontalScrollSync'
            ]),
            windowId         = 'grid-late-window';

        grid.mounted = false;

        Neo.currentWorker.getAddon = async (name, targetWindowId) => {
            getAddonCalls.push({name, windowId: targetWindowId});

            return {
                register: data => registrations.push({data, name}),
                unregister() {}
            }
        };

        try {
            expect(scrollManager.windowId).toBeNull();

            grid.windowId = windowId;

            expect(scrollManager.windowId).toBe(windowId);

            grid.mounted = true;
            await grid.timeout(0);

            expect(getAddonCalls.filter(({name}) => targetAddons.has(name))).toEqual([
                {name: 'GridDragScroll',           windowId},
                {name: 'GridRowScrollPinning',     windowId},
                {name: 'GridHorizontalScrollSync', windowId}
            ]);
            expect(registrations
                .filter(({name}) => targetAddons.has(name))
                .map(({data, name}) => ({name, windowId: data.windowId}))).toEqual([
                {name: 'GridDragScroll',           windowId},
                {name: 'GridRowScrollPinning',     windowId},
                {name: 'GridHorizontalScrollSync', windowId}
            ])
        } finally {
            Neo.currentWorker.getAddon = originalGetAddon
        }
    });

    test('a cross-window remount retires old-realm addon registrations before adopting the new realm', async () => {
        const
            originalGetAddon = Neo.currentWorker.getAddon,
            events           = [],
            targetAddons     = new Set([
                'GridDragScroll',
                'GridRowScrollPinning',
                'GridHorizontalScrollSync'
            ]),
            oldWindowId      = 'grid-window-old',
            newWindowId      = 'grid-window-new';

        grid.mounted = false;

        Neo.currentWorker.getAddon = async name => ({
            register  : data => targetAddons.has(name) && events.push({action: 'register', name, windowId: data.windowId}),
            unregister: data => targetAddons.has(name) && events.push({action: 'unregister', name, windowId: data.windowId})
        });

        try {
            grid.windowId = oldWindowId;
            grid.mounted  = true;
            await grid.timeout(0);

            events.length = 0;
            grid.mounted  = false;
            await grid.timeout(0);

            grid.windowId = newWindowId;
            grid.mounted  = true;
            await grid.timeout(0);

            expect(events).toEqual([
                {action: 'unregister', name: 'GridDragScroll',           windowId: oldWindowId},
                {action: 'unregister', name: 'GridRowScrollPinning',     windowId: oldWindowId},
                {action: 'unregister', name: 'GridHorizontalScrollSync', windowId: oldWindowId},
                {action: 'register',   name: 'GridDragScroll',           windowId: newWindowId},
                {action: 'register',   name: 'GridRowScrollPinning',     windowId: newWindowId},
                {action: 'register',   name: 'GridHorizontalScrollSync', windowId: newWindowId}
            ])
        } finally {
            Neo.currentWorker.getAddon = originalGetAddon
        }
    });

    test('responsiveLockPolicy applies matching breakpoint lock states through column setters', async () => {
        grid.responsiveLockPolicy = {
            breakpoints: [{
                maxWidth: 500,
                columns : {
                    col3: null,
                    col5: 'end'
                }
            }, {
                maxWidth: 900,
                columns : {
                    col3: 'start',
                    col5: null
                }
            }]
        };

        const policyPlugin = await grid.responsiveLockPolicyReady;

        expect(policyPlugin.apply({width: 480})).toBe(true);
        await grid.timeout(50);

        expect(grid.columns.get('col3').locked).toBe(null);
        expect(grid.columns.get('col5').locked).toBe('end');

        expect(policyPlugin.apply({width: 760})).toBe(true);
        await grid.timeout(50);

        expect(grid.columns.get('col3').locked).toBe('start');
        expect(grid.columns.get('col5').locked).toBe(null);
    });

    test('responsiveLockPolicy batches multi-column transitions into one rebuild and skips no-ops', async () => {
        let mutateCount  = 0,
            holdCount    = 0,
            releaseCount = 0;

        const origGetPlugin = grid.getPlugin.bind(grid);

        grid.columns.on('mutate', () => {mutateCount++});
        grid.getPlugin = ntype => ntype === 'grid-cell-editing' ? {
            session    : {},
            holdEdit   : async () => {holdCount++},
            releaseEdit: () => {releaseCount++}
        } : origGetPlugin(ntype);

        grid.responsiveLockPolicy = {
            breakpoints: [{
                maxWidth: 500,
                columns : {
                    col3: null,
                    col4: null,
                    col2: null
                }
            }, {
                maxWidth: 900,
                columns : {
                    col3: 'start',
                    col4: 'start',
                    col2: 'end'
                }
            }]
        };

        const policyPlugin = await grid.responsiveLockPolicyReady;

        expect(policyPlugin.apply({width: 480})).toBe(true);

        // Synchronous lock state updates remain visible immediately before async measurement settles
        expect(grid.columns.get('col3').locked).toBe(null);
        expect(grid.columns.get('col4').locked).toBe(null);
        expect(grid.columns.get('col2').locked).toBe(null);

        await grid.timeout(50);

        expect(mutateCount).toBe(1);
        expect(holdCount).toBe(1);
        expect(releaseCount).toBe(1);
        expect(grid.hasLockedColumns).toBe(false);
        expect(grid.headerToolbar.items.map(item => item.dataField)).toEqual(
            grid.columns.items.map(col => col.dataField)
        );

        // Re-evaluating the same matched state is a no-op with zero rebuilds
        expect(policyPlugin.apply({width: 460})).toBe(false);
        await grid.timeout(50);

        expect(mutateCount).toBe(1);
        expect(holdCount).toBe(1);
        expect(releaseCount).toBe(1);

        // Re-locking three columns across start and end batches into one rebuild
        expect(policyPlugin.apply({width: 800})).toBe(true);
        await grid.timeout(50);

        expect(mutateCount).toBe(2);
        expect(holdCount).toBe(2);
        expect(releaseCount).toBe(2);
        expect(grid.headerWrapper.headerStart.items.map(item => item.dataField)).toEqual(['col3', 'col4']);
        expect(grid.headerToolbar.items.map(item => item.dataField)).toEqual(['col1', 'col5']);
        expect(grid.headerWrapper.headerEnd.items.map(item => item.dataField)).toEqual(['col2']);
    });

    test('responsiveLockPolicy keeps header groups atomic when batched with other columns', async () => {
        grid.columns = [{
            text   : 'Pinned Pair',
            locked : 'start',
            columns: [{
                dataField: 'col3',
                text     : 'Col 3',
                width    : 100
            }, {
                dataField: 'col4',
                text     : 'Col 4',
                width    : 100
            }]
        }, {
            dataField: 'col1',
            text     : 'Col 1',
            width    : 100
        }, {
            dataField: 'col2',
            text     : 'Col 2',
            width    : 100,
            locked   : 'end'
        }];

        await grid.timeout(50);

        let mutateCount = 0;
        grid.columns.on('mutate', () => {mutateCount++});

        // Breakpoint names col3 (grouped with col4) first, then ungrouped col2 last:
        // col4 must still follow col3's group atomically within the single batched rebuild
        grid.responsiveLockPolicy = {
            breakpoints: [{
                maxWidth: 500,
                columns : {
                    col3: null,
                    col2: null
                }
            }]
        };

        const policyPlugin = await grid.responsiveLockPolicyReady;

        expect(policyPlugin.apply({width: 480})).toBe(true);
        expect(grid.columns.get('col3').locked).toBe(null);
        expect(grid.columns.get('col4').locked).toBe(null);
        expect(grid.columns.get('col2').locked).toBe(null);

        await grid.timeout(50);

        expect(mutateCount).toBe(1);
        expect(grid.hasLockedColumns).toBe(false);
        expect(grid.headerToolbar.items.map(item => item.dataField)).toEqual(['col3', 'col4', 'col1', 'col2']);
    });

    test('responsiveLockPolicy leaves omitted columns user-owned and ignores invalid descriptors', async () => {
        const col1 = grid.columns.get('col1'),
              col2 = grid.columns.get('col2'),
              col3 = grid.columns.get('col3');

        col1.locked = 'start';
        await grid.timeout(50);

        grid.responsiveLockPolicy = {
            breakpoints: [{
                maxWidth: 700,
                columns : {
                    col2   : 'middle',
                    col3   : false,
                    missing: 'start'
                }
            }]
        };

        const policyPlugin = await grid.responsiveLockPolicyReady;

        expect(policyPlugin.apply(640)).toBe(true);
        await grid.timeout(50);

        expect(col1.locked).toBe('start');
        expect(col2.locked).toBe('end');
        expect(col3.locked).toBe(null);
    });

    test('responsiveLockPolicy holds the active breakpoint inside its hysteresis band', async () => {
        const col3 = grid.columns.get('col3');

        grid.responsiveLockPolicy = {
            hysteresis : 20,
            breakpoints: [{
                maxWidth: 500,
                columns : {
                    col3: null
                }
            }, {
                maxWidth: 900,
                columns : {
                    col3: 'start'
                }
            }]
        };

        const policyPlugin = await grid.responsiveLockPolicyReady;

        expect(policyPlugin.apply({width: 490})).toBe(true);
        await grid.timeout(50);
        expect(col3.locked).toBe(null);
        expect(policyPlugin.activeMaxWidth).toBe(500);

        expect(policyPlugin.apply({width: 510})).toBe(false);
        await grid.timeout(50);
        expect(col3.locked).toBe(null);
        expect(policyPlugin.activeMaxWidth).toBe(500);

        expect(policyPlugin.apply({width: 525})).toBe(true);
        await grid.timeout(50);
        expect(col3.locked).toBe('start');
        expect(policyPlugin.activeMaxWidth).toBe(900);
    });

    test('onResize evaluates responsiveLockPolicy before the sizing refresh', async () => {
        let bodyUpdated     = false,
            headerRefreshed = false,
            passSilentArgs  = [];

        grid.initialResizeEvent = false;
        grid.responsiveLockPolicy = {
            breakpoints: [{
                maxWidth: 500,
                columns : {
                    col3: null
                }
            }]
        };

        grid.passSizeToBody = async silent => {
            passSilentArgs.push(silent);

            if (silent === true) {
                expect(grid.columns.get('col3').locked).toBe(null)
            }
        };
        grid.body.updateMountedAndVisibleColumns = () => {bodyUpdated = true};
        grid.bodyStart && (grid.bodyStart.updateMountedAndVisibleColumns = () => {});
        grid.bodyEnd   && (grid.bodyEnd.updateMountedAndVisibleColumns   = () => {});
        grid.headerToolbar.passSizeToBody = async () => {headerRefreshed = true};

        await GridContainer.prototype.onResize.call(grid, {contentRect: {width: 480}});
        await grid.timeout(50);

        expect(grid.columns.get('col3').locked).toBe(null);
        expect(passSilentArgs).toContain(true);
        expect(bodyUpdated).toBe(true);
        expect(headerRefreshed).toBe(true);
    });

    test('Setting a new columns array at runtime correctly sorts them', async () => {
        // Provide a completely new set of columns, out of order regarding lock state.
        grid.columns = [{
            dataField: 'newCol1',
            text     : 'New Unlocked 1'
        }, {
            dataField: 'newCol2',
            text     : 'New End 1',
            locked   : 'end'
        }, {
            dataField: 'newCol3',
            text     : 'New Start 1',
            locked   : 'start'
        }];

        await grid.timeout(50);

        // Expected sorted order: start -> unlocked -> end
        const expectedOrder = ['newCol3', 'newCol1', 'newCol2'];
        const actualOrder   = grid.columns.items.map(col => col.dataField);

        expect(actualOrder).toEqual(expectedOrder);
    });

    test('Destroying an emptied locked-start header toolbar mid-flight leaks no unhandled VDOM batch cancellation', async () => {
        const headerStart      = grid.headerWrapper.headerStart,
              col3Button       = headerStart.getColumn('col3'),
              origUpdateBatch  = VdomHelper.updateBatch.bind(VdomHelper),
              unhandled        = [],
              consoleErrors    = [],
              origConsoleError = console.error,
              onUnhandled      = reason => unhandled.push(reason);
        let   releaseBatch  = null,
              batchPaused   = null,
              pausedPromise = new Promise(resolve => {batchPaused = resolve}),
              interceptNext = true;

        process.on('unhandledRejection', onUnhandled);
        console.error = (...args) => {
            consoleErrors.push(args);
            origConsoleError(...args)
        };

        VdomHelper.updateBatch = async data => {
            if (interceptNext && data?.updates && Object.hasOwn(data.updates, headerStart.id)) {
                interceptNext = false;
                const result = await origUpdateBatch(data);
                batchPaused();
                await new Promise(resolve => {releaseBatch = resolve});
                return result
            }
            return origUpdateBatch(data)
        };

        try {
            // Replicate Resizable#onDragEnd order: child button updates via set() while its parent
            // locked-start toolbar updates in the same tick, merging col3Button as a live co-root
            // into headerStart's executeVdomUpdate batch.
            col3Button.set({flex: 'none', width: 150, wrapperStyle: {flex: 'none', width: '150px'}});
            headerStart.addCls('neo-is-resizing');

            await pausedPromise;

            // Empty locked: 'start' while headerStart's executeVdomUpdate batch is in flight:
            // Wrapper#updateHeaders detaches headerStart immediately, moves col3Button to headerToolbar
            // (still alive!), and lets the in-flight batch settle before destroying headerStart.
            grid.columns.applyLockChanges([
                {column: grid.columns.get('col3'), locked: null},
                {column: grid.columns.get('col4'), locked: null}
            ]);

            expect(grid.headerWrapper.headerStart).toBeNull();

            releaseBatch();
            await grid.timeout(50);

            expect(headerStart.isDestroyed).toBe(true);
            expect(unhandled).toEqual([]);
            expect(consoleErrors).toEqual([]);
            expect(grid.headerToolbar.getColumn('col3')).toBeTruthy();
            expect(grid.headerToolbar.getColumn('col4')).toBeTruthy();

            // Genuine unexpected errors on measureAfterUpdate() must still surface, never be swallowed.
            const origPromiseUpdate = grid.headerToolbar.promiseUpdate.bind(grid.headerToolbar);
            grid.headerToolbar.promiseUpdate = () => Promise.reject(new Error('unexpected-vdom-failure'));
            try {
                await expect(grid.headerToolbar.measureAfterUpdate()).rejects.toThrow('unexpected-vdom-failure')
            } finally {
                grid.headerToolbar.promiseUpdate = origPromiseUpdate
            }
        } finally {
            releaseBatch?.();
            VdomHelper.updateBatch = origUpdateBatch;
            console.error          = origConsoleError;
            process.off('unhandledRejection', onUnhandled)
        }
    });

    test('Destroying an emptied locked-start toolbar mid-flight with a fire-and-forget button update logs no vdom error', async () => {
        const headerStart      = grid.headerWrapper.headerStart,
              col3Button       = headerStart.getColumn('col3'),
              origUpdateBatch  = VdomHelper.updateBatch.bind(VdomHelper),
              unhandled        = [],
              consoleErrors    = [],
              origConsoleError = console.error,
              onUnhandled      = reason => unhandled.push(reason);
        let   releaseBatch  = null,
              batchPaused   = null,
              pausedPromise = new Promise(resolve => {batchPaused = resolve}),
              interceptNext = true;

        process.on('unhandledRejection', onUnhandled);
        console.error = (...args) => {
            consoleErrors.push(args);
            origConsoleError(...args)
        };

        VdomHelper.updateBatch = async data => {
            if (interceptNext && data?.updates && Object.hasOwn(data.updates, headerStart.id)) {
                interceptNext = false;
                const result = await origUpdateBatch(data);
                batchPaused();
                await new Promise(resolve => {releaseBatch = resolve});
                return result
            }
            return origUpdateBatch(data)
        };

        try {
            col3Button.setSilent({flex: 'none', width: 150, wrapperStyle: {flex: 'none', width: '150px'}});
            col3Button.update();
            headerStart.addCls('neo-is-resizing');

            await pausedPromise;

            grid.columns.applyLockChanges([
                {column: grid.columns.get('col3'), locked: null},
                {column: grid.columns.get('col4'), locked: null}
            ]);

            releaseBatch();
            await grid.timeout(50);

            expect(headerStart.isDestroyed).toBe(true);
            expect(unhandled).toEqual([]);
            expect(consoleErrors).toEqual([]);
            expect(grid.headerToolbar.getColumn('col3')).toBeTruthy();
        } finally {
            releaseBatch?.();
            VdomHelper.updateBatch = origUpdateBatch;
            console.error          = origConsoleError;
            process.off('unhandledRejection', onUnhandled)
        }
    });

    test('Wrapper#retireToolbar merged-child follow-up cleans up on every outcome and rethrows unexpected errors', async () => {
        const wrapper           = grid.headerWrapper,
              origPromiseUpdate = wrapper.promiseUpdate.bind(wrapper),
              unexpected        = new Error('unexpected-wrapper-failure'),
              cases             = [
                  {expectReject: false, reason: Neo.isDestroyed},
                  {expectReject: false, reason: new Error('VDOM batch canceled by a destroyed component')},
                  {expectReject: true,  reason: unexpected}
              ];

        try {
            for (const {expectReject, reason} of cases) {
                const toolbar = wrapper.createToolbar([], 'start');
                let   continuation;

                toolbar.isVdomUpdating = true;
                VDomUpdate.registerMerged(toolbar.id, `${toolbar.id}__merged-child`, 1, 1);

                wrapper.promiseUpdate = () => {
                    const p        = Promise.reject(reason),
                          origThen = p.then.bind(p);

                    p.then = (...args) => {
                        continuation = origThen(...args);
                        return continuation
                    };

                    return p
                };

                try {
                    wrapper.retireToolbar(toolbar, {});
                    VDomUpdate.executePreUpdates(toolbar.id);

                    expect(continuation).toBeDefined();

                    if (expectReject) {
                        await expect(continuation).rejects.toBe(unexpected)
                    } else {
                        await expect(continuation).resolves.toBeUndefined()
                    }

                    expect(toolbar.isDestroyed).toBe(true)
                } finally {
                    VDomUpdate.mergedCallbackMap.remove(toolbar.id);
                    !toolbar.isDestroyed && toolbar.destroy()
                }
            }
        } finally {
            wrapper.promiseUpdate = origPromiseUpdate
        }
    });
});

test.describe('Grid programmatic sort projection (store sort from code)', () => {
    let grid, store;

    test.beforeEach(async () => {
        const data = [];
        for (let i = 0; i < 5; i++) {
            data.push({
                id  : i,
                col1: `C1-${i}`,
                col2: `C2-${i}`,
                col3: `C3-${i}`,
                col4: `C4-${i}`,
                col5: `C5-${i}`
            });
        }

        store = Neo.create(Store, {
            keyProperty: 'id',
            data,
            model      : {
                fields: [
                    {name: 'id',   type: 'Integer'},
                    {name: 'col1', type: 'String'},
                    {name: 'col2', type: 'String'},
                    {name: 'col3', type: 'String'},
                    {name: 'col4', type: 'String'},
                    {name: 'col5', type: 'String'}
                ]
            }
        });

        grid = Neo.create(GridContainer, {
            appName  : 'GridLockedColumnsTest',
            height   : 400,
            width    : 600,
            store,
            rowHeight: 40,
            columns  : [{
                dataField: 'col1',
                text     : 'Col 1',
                width    : 100
            }, {
                dataField: 'col2',
                text     : 'Col 2 (Start)',
                width    : 100,
                locked   : 'start'
            }, {
                dataField: 'col3',
                text     : 'Col 3 (End)',
                width    : 100,
                locked   : 'end'
            }, {
                dataField: 'col4',
                text     : 'Col 4 (Not Sortable)',
                width    : 100,
                sortable : false
            }]
        });

        await grid.initVnode();
        grid.mounted = true;

        await grid.timeout(50);
    });

    test.afterEach(async () => {
        await grid.timeout(20);
        grid?.destroy();
        store?.destroy()
    });


    test('reflecting a store sort updates the header without requesting a sort back', async () => {
        let   sortRequests = 0;
        const orig         = grid.onSortColumn.bind(grid);
        grid.onSortColumn = opts => {
            sortRequests++;
            return orig(opts)
        };

        store.sort({property: 'col1', direction: 'ASC'});
        await grid.timeout(50);

        const buttons = [...grid.headerWrapper.headerStart.items, ...grid.headerToolbar.items];
        const byField = Object.fromEntries(buttons.map(b => [b.dataField, b]));

        expect(byField.col1._isSorted, 'the sorted field carries the direction').toBe('ASC');
        expect(byField.col2._isSorted, 'no other header keeps a marker').toBeNull();
        expect(sortRequests, 'reflecting a store sort must not request a sort').toBe(0)
    });

    test('a different field moves the indicator and the old one clears', async () => {
        store.sort({property: 'col1', direction: 'ASC'});
        await grid.timeout(50);

        store.sort({property: 'col2', direction: 'DESC'});
        await grid.timeout(50);

        const buttons = [...grid.headerWrapper.headerStart.items, ...grid.headerToolbar.items];
        const byField = Object.fromEntries(buttons.map(b => [b.dataField, b]));

        expect(byField.col1._isSorted, 'the old field cleared').toBeNull();
        expect(byField.col2._isSorted, 'the new field carries the direction').toBe('DESC')
    });

    test('clearing the sorters removes the marker', async () => {
        store.sort({property: 'col1', direction: 'ASC'});
        await grid.timeout(50);

        store.sorters = [];
        await grid.timeout(50);

        const buttons = [...grid.headerWrapper.headerStart.items, ...grid.headerToolbar.items];
        const byField = Object.fromEntries(buttons.map(b => [b.dataField, b]));

        expect(byField.col1._isSorted, 'the cleared header has no marker').toBeNull()
    });

    test('reversing the same sorter moves the marker without requesting a sort (AC-2)', async () => {
        let   sortRequests = 0;
        const orig         = grid.onSortColumn.bind(grid);
        grid.onSortColumn = opts => {
            sortRequests++;
            return orig(opts)
        };

        store.sort({property: 'col1', direction: 'ASC'});
        await grid.timeout(50);

        store.sorters[0].direction = 'DESC';
        await grid.timeout(50);

        const buttons = [...grid.headerWrapper.headerStart.items, ...grid.headerToolbar.items];
        const byField = Object.fromEntries(buttons.map(b => [b.dataField, b]));

        expect(byField.col1._isSorted, 'the same live sorter flipped direction').toBe('DESC');
        expect(byField.col1.isSorted, 'the public header state follows').toBe('DESC');
        expect(byField.col1.vdom['aria-sort'], 'the vdom carries the attribute').toBe('descending');
        expect(byField.col1.cls.includes('neo-sort-desc'), 'the desc arrow renders').toBe(true);
        expect(sortRequests, 'a direction flip is not a new sort request').toBe(0)
    });

    test('a real header click after a programmatic sort fires exactly one sort (AC-2)', async () => {
        let sortEvents = 0;
        store.on('sort', () => sortEvents++);

        store.sort({property: 'col2', direction: 'ASC'});
        await grid.timeout(50);
        const afterSync = sortEvents;
        expect(afterSync, 'the programmatic sort itself fires once').toBe(1);

        const button = grid.getButton('col1');
        button.onClick({path: [{cls: [], id: 'header-click-target'}]});
        await grid.timeout(50);

        expect(sortEvents, 'a user click after the sync fires one further sort').toBe(afterSync + 1);
        expect(button._isSorted, 'the click takes over the header state').toBe('ASC');
        expect(store.sorters.map(({property}) => property), 'the click requests the real sort').toEqual(['col1'])
    });

    test('sorting a replaced-out Store leaves the live headers alone (AC-3)', async () => {
        const oldStore = store;
        grid.store     = Neo.create(Store, {data: oldStore.data});
        await grid.timeout(50);

        oldStore.sort({property: 'col1', direction: 'ASC'});
        await grid.timeout(50);

        const buttons = [...grid.headerWrapper.headerStart.items, ...grid.headerToolbar.items];
        const byField = Object.fromEntries(buttons.map(b => [b.dataField, b]));

        expect(byField.col1._isSorted, 'only the active store updates the headers').toBeNull();
        expect(grid.getButton('col1').vdom['aria-sort'], 'the vdom stays idle for the old store').toBeUndefined()
    });

    test('a sortable:false header and an idle header stay untouched by another column\'s sort (AC-4)', async () => {
        const idleSpy = [];
        const col2    = grid.getButton('col2');
        col2.update   = () => idleSpy.push('update');

        store.sort({property: 'col1', direction: 'ASC'});
        await grid.timeout(50);

        expect(col2._isSorted, 'the idle header carries no marker').toBeNull();
        expect(idleSpy, 'an already-idle header never re-renders').toEqual([])
    });

    test('a locked:end header takes and clears the projected marker (AC-4)', async () => {
        const col3 = grid.getButton('col3');

        expect(grid.headerWrapper.headerEnd.getColumn('col3'), 'the column lives in the locked-end toolbar').toBeTruthy();

        store.sort({property: 'col3', direction: 'ASC'});
        await grid.timeout(50);

        expect(col3._isSorted, 'the locked-end header carries the direction').toBe('ASC');
        expect(col3.isSorted, 'the public header state follows').toBe('ASC');
        expect(col3.vdom['aria-sort'], 'the vdom carries the attribute').toBe('ascending');
        expect(col3.cls.includes('neo-sort-asc'), 'the asc arrow renders').toBe(true);

        store.sort({property: 'col1', direction: 'DESC'});
        await grid.timeout(50);

        expect(col3._isSorted, 'the locked-end header clears with the rest').toBeNull();
        expect(col3.vdom['aria-sort'], 'the stale attribute is gone').toBeUndefined();
        expect(grid.getButton('col1')._isSorted, 'the center header takes over').toBe('DESC')
    });

    test('a columnMenu header keeps role and aria-sort on the wrapper root (AC-4)', async () => {
        await grid.timeout(20);
        grid.destroy();

        grid = Neo.create(GridContainer, {
            appName   : 'GridLockedColumnsTest',
            height    : 400,
            width     : 600,
            store,
            rowHeight : 40,
            columnMenu: true,
            columns   : [{
                dataField: 'col1',
                text     : 'Col 1',
                width    : 100
            }]
        });

        await grid.initVnode();
        grid.mounted = true;
        await grid.timeout(50);

        const button = grid.getButton('col1'),
              inner  = button.getVdomRoot();

        expect(button.vdom.cls.includes('neo-grid-menu-wrapper'), 'the wrapper replaces the plain root').toBe(true);
        expect(button.vdom.role, 'the wrapper is the columnheader').toBe('columnheader');
        expect(inner.role, 'the inner button carries no role').toBeUndefined();

        store.sort({property: 'col1', direction: 'ASC'});
        await grid.timeout(50);

        expect(button._isSorted, 'the header reflects the store sort').toBe('ASC');
        expect(button.vdom['aria-sort'], 'the wrapper announces the direction').toBe('ascending');
        expect(inner['aria-sort'], 'the inner button stays silent').toBeUndefined()
    });

    test('a sortable:false header stays untouched when the store sorts its own field (AC-4)', async () => {
        const idleSpy = [];
        const col4    = grid.getButton('col4');
        col4.update   = () => idleSpy.push('update');

        store.sort({property: 'col4', direction: 'ASC'});
        await grid.timeout(50);

        expect(store.sorters[0].property, 'the store did apply the sort').toBe('col4');
        expect(col4._isSorted, 'the non-sortable header carries no marker').toBeNull();
        expect(col4.isSorted, 'the public state stays idle').toBeNull();
        expect(col4.vdom['aria-sort'], 'the vdom carries no attribute').toBeUndefined();
        expect(col4.cls.includes('neo-sort-asc') || col4.cls.includes('neo-sort-desc'), 'no arrow renders').toBe(false);
        expect(idleSpy, 'a skipped header never re-renders').toEqual([])
    });
});
