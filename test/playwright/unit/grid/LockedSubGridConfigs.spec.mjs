/**
 * @file test/playwright/unit/grid/LockedSubGridConfigs.spec.mjs
 * @summary A grid's locked bodies and locked header toolbars carry the configs of their center counterparts.
 *
 * Locked columns live in their own bodies and header toolbars. Each one is a clone of the center instance
 * (`Neo.cloneNeoInstance`): the same class and construction configs, with its own id, no reference, and the
 * parent, store and region it needs. Before, the locked instances spread a config record that nothing assigned,
 * so a locked column lost the grid's body and header settings. With `animatedRowSorting`, every body now runs its
 * own AnimateRows plugin, and a sort moves each record's locked and center rows together.
 *
 * @see Neo.grid.Container#createOrUpdateSubGrids
 * @see Neo.grid.header.Wrapper#updateHeaders
 * @see Neo.grid.plugin.AnimateRows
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
        name             : 'GridLockedSubGridConfigsTest',
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import Button             from '../../../../src/button/Base.mjs';
import InstanceManager    from '../../../../src/manager/Instance.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import GridBody           from '../../../../src/grid/Body.mjs';
import GridContainer      from '../../../../src/grid/Container.mjs';
import Store              from '../../../../src/data/Store.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';

/**
 * A body subclass, to show that a locked body takes the center body's class
 * @class Test.LockedSubGridConfigs.Body
 */
class CustomBody extends GridBody {
    static config = {
        className: 'Test.LockedSubGridConfigs.Body'
    }
}

Neo.setupClass(CustomBody);

/**
 * A grid with one locked column at each end
 * @param {Neo.data.Store} store
 * @param {Object} [body]
 * @param {Object} [headerToolbar]
 * @returns {Promise<Neo.grid.Container>}
 */
async function createGrid(store, body = {}, headerToolbar = {}, config = {}) {
    let grid = Neo.create(GridContainer, {
        ...config,
        appName: 'GridLockedSubGridConfigsTest',
        body,
        columns: [
            {dataField: 'id',    locked: 'start', text: 'ID',    width: 80},
            {dataField: 'name',                   text: 'Name',  width: 200},
            {dataField: 'state', locked: 'end',   text: 'State', width: 100}
        ],
        headerToolbar,
        height   : 400,
        rowHeight: 40,
        store,
        width    : 600
    });

    await grid.initVnode();
    await grid.timeout(50);

    return grid
}

/**
 * Each displayed record's row index, offset and opacity from `vdom`, keyed by record id
 * @param {Neo.grid.Body} body
 * @returns {Object}
 */
function displayedRows(body) {
    return Object.fromEntries(body.items.filter(row => row.record).map(({record, rowIndex, vdom}) => [record.id, {
        offset : parseFloat(/calc\((-?[\d.]+)px/.exec(vdom.style.transform)[1]),
        opacity: vdom.style.opacity ?? null,
        rowIndex
    }]))
}

/**
 * Each displayed record's row index, offset and opacity from rendered `vnode`, keyed by record id
 * @param {Neo.grid.Body} body
 * @returns {Object}
 */
function vnodeRows(body) {
    return Object.fromEntries(body.items.filter(row => row.record).map(({record, rowIndex, vnode}) => [record.id, {
        offset : parseFloat(/calc\((-?[\d.]+)px/.exec(vnode.style.transform)[1]),
        opacity: vnode.style.opacity ?? null,
        rowIndex
    }]))
}

test.describe('Grid: locked bodies and header toolbars', () => {
    let grid, store;

    test.beforeEach(() => {
        grid  = null;
        store = Neo.create(Store, {
            data : Array.from({length: 20}, (item, index) => ({id: index, name: `Row ${index}`, state: index % 2 ? 'open' : 'closed'})),
            model: {fields: [{name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}, {name: 'state', type: 'String'}]}
        })
    });

    test.afterEach(() => {
        grid?.destroy();
        store?.destroy()
    });

    test('each locked body carries the grid\'s body configs', async () => {
        grid = await createGrid(store, {animatedRowSorting: true, highlightModifiedCells: true});

        let {body, bodyEnd, bodyStart} = grid;

        [bodyStart, bodyEnd].forEach(locked => {
            expect(locked.animatedRowSorting).toBe(true);
            expect(locked.highlightModifiedCells).toBe(true)
        });

        // animatedRowSorting brings its plugin into every body
        await expect.poll(() => [body, bodyStart, bodyEnd].every(item => !!item.getPlugin('grid-animate-rows'))).toBe(true)
    });

    test('each locked header toolbar carries the grid\'s header toolbar configs', async () => {
        grid = await createGrid(store, {}, {showHeaderFilters: true, sortable: false, useTriStateSorting: true});

        let {headerEnd, headerStart} = grid.headerWrapper;

        [headerStart, headerEnd].forEach(locked => {
            expect(locked.showHeaderFilters).toBe(true);
            expect(locked.sortable).toBe(false);
            expect(locked.useTriStateSorting).toBe(true)
        })
    });

    test('a runtime header config change reaches every header region and its buttons, existing or created later', async () => {
        grid = await createGrid(store);

        // The end region goes, the change lands, and the end region returns as a fresh clone of the center toolbar
        grid.columns.get('state').locked = null;
        await grid.timeout(50);
        expect(grid.headerWrapper.headerEnd).toBeNull();

        grid.set({showHeaderFilters: true, sortable: false, useTriStateSorting: true});
        await grid.timeout(50);

        grid.columns.get('state').locked = 'end';
        await grid.timeout(50);

        let {headerEnd, headerStart} = grid.headerWrapper;

        [headerStart, grid.headerToolbar, headerEnd].forEach(toolbar => {
            expect(toolbar.showHeaderFilters, toolbar.id).toBe(true);
            expect(toolbar.sortable, toolbar.id).toBe(false);
            expect(toolbar.useTriStateSorting, toolbar.id).toBe(true);

            toolbar.items.forEach(button => {
                expect(button.showHeaderFilter, button.dataField).toBe(true);
                expect(button.sortable, button.dataField).toBe(false);
                expect(button.useTriStateSorting, button.dataField).toBe(true)
            })
        })
    });

    test('the View\'s stripedRows reaches every body, existing or created by a later lock', async () => {
        grid = await createGrid(store);

        let bodies = () => [grid.bodyStart, grid.body, grid.bodyEnd];

        bodies().forEach(body => expect(body.stripedRows, body.id).toBe(true));

        // The end region goes, the stripes go off, and the end region returns as a fresh clone of the center body
        grid.columns.get('state').locked = null;
        await grid.timeout(50);
        expect(grid.bodyEnd).toBeNull();

        grid.view.stripedRows = false;
        await grid.timeout(50);

        grid.columns.get('state').locked = 'end';
        await grid.timeout(50);

        bodies().forEach(body => expect(body.stripedRows, body.id).toBe(false))
    });

    test('a grid created with view {stripedRows: false} keeps every body unstriped across a relock', async () => {
        grid = await createGrid(store, {}, {}, {view: {stripedRows: false}});

        let bodies = () => [grid.bodyStart, grid.body, grid.bodyEnd];

        bodies().forEach(body => expect(body.stripedRows, body.id).toBe(false));

        grid.columns.get('state').locked = null;
        await grid.timeout(50);
        grid.columns.get('state').locked = 'end';
        await grid.timeout(50);

        bodies().forEach(body => expect(body.stripedRows, body.id).toBe(false))
    });

    test('a 14.0 body-level stripedRows seeds the View, and every body follows it across a relock', async () => {
        grid = await createGrid(store, {stripedRows: false});

        let bodies = () => [grid.bodyStart, grid.body, grid.bodyEnd];

        expect(grid.view.stripedRows).toBe(false);
        bodies().forEach(body => expect(body.stripedRows, body.id).toBe(false));

        grid.columns.get('state').locked = null;
        await grid.timeout(50);
        grid.columns.get('state').locked = 'end';
        await grid.timeout(50);

        bodies().forEach(body => expect(body.stripedRows, body.id).toBe(false));

        // The View stays the only writer: a later set reaches every body
        grid.view.stripedRows = true;
        await grid.timeout(50);

        bodies().forEach(body => expect(body.stripedRows, body.id).toBe(true))
    });

    test('a view stripedRows wins over a body config\'s', async () => {
        grid = await createGrid(store, {stripedRows: false}, {}, {view: {stripedRows: true}});

        expect(grid.view.stripedRows).toBe(true);
        [grid.bodyStart, grid.body, grid.bodyEnd].forEach(body => expect(body.stripedRows, body.id).toBe(true))
    });

    test('a locked instance keeps its own identity and placement', async () => {
        grid = await createGrid(store, {module: CustomBody, reference: 'centerBody'}, {reference: 'centerHeader'});

        let {body, bodyEnd, bodyStart, headerToolbar, view} = grid,
            {headerEnd, headerStart}                        = grid.headerWrapper;

        expect(new Set([body.id, bodyStart.id, bodyEnd.id]).size).toBe(3);
        expect(new Set([headerToolbar.id, headerStart.id, headerEnd.id]).size).toBe(3);

        [bodyStart, bodyEnd].forEach(locked => {
            expect(locked).toBeInstanceOf(CustomBody);
            expect(locked.reference).toBe(null);
            expect(locked.parentId).toBe(view.id);
            expect(locked.store).toBe(grid.store)
        });

        expect(view.bodyStart).toBe(bodyStart);
        expect(view.bodyEnd).toBe(bodyEnd);
        expect(view.bodies).toEqual([bodyStart, body, bodyEnd]);
        expect(bodyStart.wrapperCls).toContain('neo-hide-scrollbar');
        expect(body.wrapperCls).toContain('neo-hide-scrollbar');

        [headerStart, headerEnd].forEach(locked => expect(locked.reference).toBe(null));
        expect([headerStart.layoutLock, headerEnd.layoutLock]).toEqual(['start', 'end'])
    });

    test('retiring locked bodies releases scrollbar insets and neo-hide-scrollbar, and onColumnLockChange tolerates mid-flight destroy', async () => {
        grid = await createGrid(store);

        let {body, horizontalScrollbar, view} = grid;

        horizontalScrollbar.startWidth = 80;
        horizontalScrollbar.endWidth   = 100;
        expect(body.wrapperCls).toContain('neo-hide-scrollbar');

        grid.columns.get('id').locked = null;
        await grid.timeout(50);

        expect(view.bodyStart).toBeNull();
        expect(horizontalScrollbar.startWidth).toBe(0);
        expect(body.wrapperCls).toContain('neo-hide-scrollbar');

        grid.columns.get('state').locked = null;
        await grid.timeout(50);

        expect(view.bodyEnd).toBeNull();
        expect(horizontalScrollbar.endWidth).toBe(0);
        expect(body.wrapperCls).not.toContain('neo-hide-scrollbar');

        let releasePassSize;
        grid.headerToolbar.passSizeToBody = () => new Promise(resolve => { releasePassSize = resolve });

        let lockPromise = grid.onColumnLockChange(grid.columns.get('id'));
        grid.destroy();
        grid = null;
        releasePassSize();

        await expect(lockPromise).resolves.toBeUndefined()
    });

    test('with animatedRowSorting, the locked bodies move every record with the center body', async () => {
        grid = await createGrid(store, {animatedRowSorting: true, pluginAnimateRowsConfig: {transitionDuration: 200}});

        let {body, bodyEnd, bodyStart, headerWrapper} = grid,
            bodies                                    = [bodyStart, body, bodyEnd],
            often                                     = {intervals: [5]},
            start, center, end;

        await expect.poll(() => bodies.every(item => !!item.getPlugin('grid-animate-rows'))).toBe(true);

        grid.mounted = true;
        await Promise.all([headerWrapper.headerStart, grid.headerToolbar, headerWrapper.headerEnd].map(item => item.passSizeToBody()));
        bodies.forEach(item => item.set({availableHeight: 360, containerWidth: 600}));
        await grid.timeout(50);

        // Names sort as text: Row 10 moves up from index 10 to 2, and Row 14, which was not displayed, enters at index 6
        store.sort({direction: 'ASC', property: 'name'});

        [start, center, end] = bodies.map(displayedRows);
        expect([center[10], center[14]]).toEqual([{offset: 400, opacity: null, rowIndex: 2}, {offset: 240, opacity: 0, rowIndex: 6}]);
        expect([start, end]).toEqual([center, center]);

        await expect.poll(() => bodies.every(item => item.cls.includes('neo-animate-rows-moving')), often).toBe(true);
        [start, center, end] = bodies.map(displayedRows);
        expect([center[10], center[14]]).toEqual([{offset: 80, opacity: null, rowIndex: 2}, {offset: 240, opacity: null, rowIndex: 6}]);
        expect([start, end]).toEqual([center, center]);

        await expect.poll(() => bodies.some(item => item.cls.includes('neo-animate-rows-moving')), often).toBe(false);
        [start, center, end] = bodies.map(displayedRows);
        Object.values(center).forEach(({offset, rowIndex}) => expect(offset).toBe(rowIndex * 40));
        expect([start, end]).toEqual([center, center])
    });

    test('sibling locked and center bodies synchronize Step 1, share one paint frame, and flush Step 2 in one View update', async () => {
        grid = await createGrid(store, {animatedRowSorting: true, pluginAnimateRowsConfig: {transitionDuration: 200}});

        let {body, bodyEnd, bodyStart, headerWrapper, view} = grid,
            bodies                                          = [bodyStart, body, bodyEnd],
            often                                           = {intervals: [5]},
            originalFrame                                   = Neo.main.DomAccess.waitForNextFrame,
            originalCenterStep1                             = body.promiseUpdate.bind(body),
            originalViewPromiseUpdate                       = view.promiseUpdate.bind(view),
            frameCalls                                      = 0,
            viewUpdates                                     = 0,
            releaseCenterStep1, releaseFrame;

        await expect.poll(() => bodies.every(item => !!item.getPlugin('grid-animate-rows'))).toBe(true);

        grid.mounted = true;
        await Promise.all([headerWrapper.headerStart, grid.headerToolbar, headerWrapper.headerEnd].map(item => item.passSizeToBody()));
        bodies.forEach(item => item.set({availableHeight: 360, containerWidth: 600}));
        await grid.timeout(50);

        body.promiseUpdate = () => new Promise(resolve => {
            releaseCenterStep1 = () => originalCenterStep1().then(resolve)
        });
        Neo.main.DomAccess.waitForNextFrame = () => {
            frameCalls++;
            return new Promise(resolve => {releaseFrame = resolve})
        };
        view.promiseUpdate = (...args) => {
            viewUpdates++;
            return originalViewPromiseUpdate(...args)
        };

        try {
            store.sort({direction: 'ASC', property: 'name'});
            delete body.promiseUpdate;

            // Locked bodies finished Step 1 immediately, but stay held until center Step 1 also completes
            await grid.timeout(30);
            expect(frameCalls).toBe(0);
            expect(bodies.some(item => item.cls.includes('neo-animate-rows-moving'))).toBe(false);

            releaseCenterStep1();
            await expect.poll(() => typeof releaseFrame, often).toBe('function');
            expect(frameCalls).toBe(1);
            expect(bodies.some(item => item.cls.includes('neo-animate-rows-moving'))).toBe(false);

            viewUpdates = 0;
            releaseFrame(true);
            await expect.poll(() => bodies.every(item => item.cls.includes('neo-animate-rows-moving')), often).toBe(true);
            expect(frameCalls).toBe(1);
            expect(viewUpdates).toBe(1);

            await expect.poll(() => bodies.some(item => item.cls.includes('neo-animate-rows-moving')), often).toBe(false)
        } finally {
            delete body.promiseUpdate;
            view.promiseUpdate                  = originalViewPromiseUpdate;
            Neo.main.DomAccess.waitForNextFrame = originalFrame
        }
    });

    test('a false paint-frame result settles locked and center bodies without a transition and ignores a superseded move', async () => {
        grid = await createGrid(store, {animatedRowSorting: true, pluginAnimateRowsConfig: {transitionDuration: 200}});

        let {body, bodyEnd, bodyStart, headerWrapper, view} = grid,
            bodies                                          = [bodyStart, body, bodyEnd],
            often                                           = {intervals: [5]},
            originalFrame                                   = Neo.main.DomAccess.waitForNextFrame,
            originalAdds                                    = bodies.map(item => item.addCls.bind(item)),
            movingAdded                                     = false,
            releases                                        = [];

        await expect.poll(() => bodies.every(item => !!item.getPlugin('grid-animate-rows'))).toBe(true);

        grid.mounted = true;
        await Promise.all([headerWrapper.headerStart, grid.headerToolbar, headerWrapper.headerEnd].map(item => item.passSizeToBody()));
        bodies.forEach(item => item.set({availableHeight: 360, containerWidth: 600}));
        await grid.timeout(50);

        bodies.forEach((item, index) => {
            item.addCls = value => {
                if (value === 'neo-animate-rows-moving' || (Array.isArray(value) && value.includes('neo-animate-rows-moving'))) {
                    movingAdded = true
                }

                return originalAdds[index](value)
            }
        });
        Neo.main.DomAccess.waitForNextFrame = () => new Promise(resolve => {
            releases.push(resolve)
        });

        try {
            // 1. Current move: false frame settles all 3 bodies to target offsets without starting a transition
            store.sort({direction: 'ASC', property: 'name'});
            await expect.poll(() => releases.length, often).toBe(1);

            let [start, center, end] = bodies.map(vnodeRows);

            expect([center[10], center[14]]).toEqual([{offset: 400, opacity: null, rowIndex: 2}, {offset: 240, opacity: 0, rowIndex: 6}]);
            expect([start, end]).toEqual([center, center]);

            releases[0](false);
            await expect.poll(() =>
                !view.isVdomUpdating &&
                bodies.every(item => !item.isVdomUpdating && !item.needsVdomUpdate && vnodeRows(item)[10]?.offset === 80),
                often
            ).toBe(true);

            expect(movingAdded).toBe(false);
            [start, center, end] = bodies.map(vnodeRows);
            Object.values(center).forEach(({offset, opacity, rowIndex}) => {
                expect({offset, opacity}).toEqual({offset: rowIndex * 40, opacity: null})
            });
            expect([start, end]).toEqual([center, center]);
            bodies.forEach(item => {
                expect(item.cls).not.toContain('neo-animate-rows-moving');
                expect(item.vnode.className || []).not.toContain('neo-animate-rows-moving')
            });

            // 2. Superseded move: a late false frame for an earlier batch leaves the newer 3-body move untouched
            store.sort({direction: 'DESC', property: 'name'});
            await expect.poll(() => releases.length, often).toBe(2);

            store.sort({direction: 'ASC', property: 'id'});
            await expect.poll(() => releases.length, often).toBe(3);

            let newerChanges = bodies.map(item => item.getPlugin('grid-animate-rows').getChangeId());

            releases[1](false);
            await grid.timeout(20);
            expect(bodies.map(item => item.getPlugin('grid-animate-rows').getChangeId())).toEqual(newerChanges);
            expect(bodies.some(item => item.cls.includes('neo-animate-rows-moving'))).toBe(false);

            releases[2](true);
            await expect.poll(() => bodies.every(item => item.cls.includes('neo-animate-rows-moving')), often).toBe(true);
            await expect.poll(() => bodies.some(item => item.cls.includes('neo-animate-rows-moving')), often).toBe(false);
            await expect.poll(() => bodies.every(item => !item.isVdomUpdating && !item.needsVdomUpdate), often).toBe(true);

            [start, center, end] = bodies.map(vnodeRows);
            Object.entries(center).forEach(([id, {offset, opacity, rowIndex}]) => {
                expect({id: Number(id), offset, opacity}).toEqual({id: rowIndex, offset: rowIndex * 40, opacity: null})
            });
            expect([start, end]).toEqual([center, center])
        } finally {
            bodies.forEach((item, index) => {
                item.addCls = originalAdds[index]
            });
            Neo.main.DomAccess.waitForNextFrame = originalFrame
        }
    });

    test('a rejected shared Step 2 View update recovers every participating body without another sort and protects a newer change', async () => {
        grid = await createGrid(store, {animatedRowSorting: true, pluginAnimateRowsConfig: {transitionDuration: 200}});

        let {body, bodyEnd, bodyStart, headerWrapper, view} = grid,
            bodies                                          = [bodyStart, body, bodyEnd],
            often                                           = {intervals: [5]},
            originalConsoleError                            = console.error,
            originalFrame                                   = Neo.main.DomAccess.waitForNextFrame,
            originalUpdateBatch                             = VdomHelper.updateBatch,
            errors                                          = [],
            holdNextView                                    = false,
            rejectNextView                                  = false,
            rejectedViewFlights                             = 0,
            rejectStaleView, releaseFrame;

        await expect.poll(() => bodies.every(item => !!item.getPlugin('grid-animate-rows'))).toBe(true);

        grid.mounted = true;
        await Promise.all([headerWrapper.headerStart, grid.headerToolbar, headerWrapper.headerEnd].map(item => item.passSizeToBody()));
        bodies.forEach(item => item.set({availableHeight: 360, containerWidth: 600}));
        await grid.timeout(50);

        console.error = (...args) => errors.push(args);
        Neo.main.DomAccess.waitForNextFrame = () => new Promise(resolve => {
            releaseFrame = resolve
        });
        VdomHelper.updateBatch = async function(data) {
            let ids = Object.keys(data.updates);

            if (rejectNextView && ids.includes(view.id)) {
                rejectNextView = false;
                rejectedViewFlights++;
                throw new Error('simulated Step 2 View failure')
            }

            if (holdNextView && ids.includes(view.id)) {
                holdNextView = false;
                return new Promise((resolve, reject) => {
                    rejectStaleView = reject
                })
            }

            return originalUpdateBatch.call(this, data)
        };

        try {
            // 1. Reject the shared Step 2 View update once after Step 1 succeeds: all 3 bodies recover without another sort
            store.sort({direction: 'ASC', property: 'name'});
            await expect.poll(() => typeof releaseFrame, often).toBe('function');

            let [start, center, end] = bodies.map(vnodeRows);

            expect([center[10], center[14]]).toEqual([{offset: 400, opacity: null, rowIndex: 2}, {offset: 240, opacity: 0, rowIndex: 6}]);
            expect([start, end]).toEqual([center, center]);

            rejectNextView = true;
            releaseFrame(true);
            releaseFrame = null;

            await expect.poll(() =>
                rejectedViewFlights === 1 &&
                errors.length === 1 &&
                !view.isVdomUpdating &&
                bodies.every(item =>
                    !item.isVdomUpdating &&
                    !item.needsVdomUpdate &&
                    vnodeRows(item)[10]?.offset === 80 &&
                    vnodeRows(item)[14]?.opacity === null
                ),
                often
            ).toBe(true);

            [start, center, end] = bodies.map(vnodeRows);
            Object.values(center).forEach(({offset, opacity, rowIndex}) => {
                expect({offset, opacity}).toEqual({offset: rowIndex * 40, opacity: null})
            });
            expect([start, end]).toEqual([center, center]);
            bodies.forEach(item => {
                expect(item.cls).not.toContain('neo-animate-rows-moving');
                expect(item.vnode.className || []).not.toContain('neo-animate-rows-moving')
            });

            // 2. A newer sort arriving while a failing shared Step 2 View update is in flight stays protected from stale recovery
            store.sort({direction: 'DESC', property: 'name'});
            await expect.poll(() => typeof releaseFrame, often).toBe('function');

            holdNextView = true;
            releaseFrame(true);
            releaseFrame = null;
            await expect.poll(() => typeof rejectStaleView === 'function' && view.isVdomUpdating, often).toBe(true);

            store.sort({direction: 'ASC', property: 'id'});
            let newerChanges = bodies.map(item => item.getPlugin('grid-animate-rows').getChangeId());

            rejectStaleView(new Error('simulated stale Step 2 View failure'));
            await expect.poll(() => typeof releaseFrame, often).toBe('function');
            expect(errors.length).toBe(2);
            expect(bodies.map(item => item.getPlugin('grid-animate-rows').getChangeId())).toEqual(newerChanges);

            releaseFrame(true);
            await expect.poll(() => bodies.every(item => item.cls.includes('neo-animate-rows-moving')), often).toBe(true);
            await expect.poll(() => bodies.some(item => item.cls.includes('neo-animate-rows-moving')), often).toBe(false);
            await expect.poll(() =>
                !view.isVdomUpdating &&
                bodies.every(item => !item.isVdomUpdating && !item.needsVdomUpdate),
                often
            ).toBe(true);

            [start, center, end] = bodies.map(vnodeRows);
            Object.entries(center).forEach(([id, {offset, opacity, rowIndex}]) => {
                expect({id: Number(id), offset, opacity}).toEqual({id: rowIndex, offset: rowIndex * 40, opacity: null})
            });
            expect([start, end]).toEqual([center, center]);
            expect(errors.length).toBe(2)
        } finally {
            console.error                       = originalConsoleError;
            VdomHelper.updateBatch              = originalUpdateBatch;
            Neo.main.DomAccess.waitForNextFrame = originalFrame
        }
    });

    test('a center-body refreshColumns during waitForNextFrame keeps locked and center Step 1 transforms synced through Step 2', async () => {
        grid = await createGrid(store, {animatedRowSorting: true, pluginAnimateRowsConfig: {transitionDuration: 200}});

        let {body, bodyEnd, bodyStart, headerWrapper, view} = grid,
            bodies                                          = [bodyStart, body, bodyEnd],
            often                                           = {intervals: [5]},
            originalFrame                                   = Neo.main.DomAccess.waitForNextFrame,
            originalUpdateBatch                             = VdomHelper.updateBatch,
            step2Deltas                                     = null,
            releaseFrame;

        await expect.poll(() => bodies.every(item => !!item.getPlugin('grid-animate-rows'))).toBe(true);

        grid.mounted = true;
        await Promise.all([headerWrapper.headerStart, grid.headerToolbar, headerWrapper.headerEnd].map(item => item.passSizeToBody()));
        bodies.forEach(item => item.set({availableHeight: 360, containerWidth: 600}));
        await grid.timeout(50);

        Neo.main.DomAccess.waitForNextFrame = () => new Promise(resolve => {
            releaseFrame = resolve
        });
        VdomHelper.updateBatch = async function(data) {
            let response = await originalUpdateBatch.call(this, data);

            if (Object.keys(data.updates).includes(view.id)) {
                step2Deltas = response.deltas || []
            }

            return response
        };

        try {
            store.sort({direction: 'ASC', property: 'name'});
            await expect.poll(() => typeof releaseFrame, often).toBe('function');

            // Mirrors GridContainer#onResize -> headerToolbar.passSizeToBody() hitting only the center body mid-frame
            body.refreshColumns(true);
            await expect.poll(() => !body.isVdomUpdating && !body.needsVdomUpdate, often).toBe(true);

            let [start, center, end] = bodies.map(vnodeRows);

            expect([center[10], center[14]]).toEqual([{offset: 400, opacity: null, rowIndex: 2}, {offset: 240, opacity: 0, rowIndex: 6}]);
            expect([start, end]).toEqual([center, center]);

            releaseFrame(true);
            await expect.poll(() => bodies.every(item => item.cls.includes('neo-animate-rows-moving')), often).toBe(true);
            await expect.poll(() => step2Deltas !== null, often).toBe(true);

            // Step 2 must still carry the center body's Row 10 transform delta alongside the locked bodies
            bodies.forEach(item => {
                let row10 = item.items.find(row => row.record?.id === 10),
                    delta = step2Deltas.find(entry => entry.id === row10.id && entry.style?.transform);

                expect(delta?.style?.transform, `Step 2 transform delta for ${item.id}`).toContain('calc(80px')
            });

            await expect.poll(() => bodies.some(item => item.cls.includes('neo-animate-rows-moving')), often).toBe(false);
            await expect.poll(() => !view.isVdomUpdating && bodies.every(item => !item.isVdomUpdating && !item.needsVdomUpdate), often).toBe(true);

            [start, center, end] = bodies.map(vnodeRows);
            Object.values(center).forEach(({offset, opacity, rowIndex}) => {
                expect({offset, opacity}).toEqual({offset: rowIndex * 40, opacity: null})
            });
            expect([start, end]).toEqual([center, center])
        } finally {
            VdomHelper.updateBatch              = originalUpdateBatch;
            Neo.main.DomAccess.waitForNextFrame = originalFrame
        }
    });

    test('Neo.cloneNeoInstance applies the given configs over the original ones and drops the id', () => {
        let original = Neo.create(Button, {appName: 'GridLockedSubGridConfigsTest', iconCls: 'fa fa-home', id: 'clone-source', text: 'Home'}),
            clone    = Neo.cloneNeoInstance(original, {text: 'Away'});

        expect(clone).toBeInstanceOf(Button);
        expect(clone.id).not.toBe(original.id);
        expect([clone.iconCls, clone.text]).toEqual(['fa fa-home', 'Away']);

        // Neo.clone() takes the same path without configs
        let copy = Neo.clone(original);

        expect(copy).toBeInstanceOf(Button);
        expect(copy.id).not.toBe(original.id);
        expect([copy.iconCls, copy.text]).toEqual(['fa fa-home', 'Home']);

        copy.destroy();
        clone.destroy();
        original.destroy()
    })
});
