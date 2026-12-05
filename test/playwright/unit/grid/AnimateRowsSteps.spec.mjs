/**
 * @file test/playwright/unit/grid/AnimateRowsSteps.spec.mjs
 * @summary `grid.plugin.AnimateRows` moves rows in two steps, and anything between the steps settles them.
 *
 * The first step re-binds the pooled rows and shows each displayed record at its previous offset; the second moves
 * the rows to their new offsets under `neo-animate-rows-moving`. A scroll, the next store change, a switch to
 * content-sized rows or a destroy can arrive between the two. Each must leave every row at the offset the body
 * renders it at, with the transition class off, and the late second step must change nothing.
 *
 * Names sort as text, so sorting by `name` reorders the displayed rows: `Row 10` moves up from index 10 to index 2,
 * and `Row 100`, which was not displayed, enters at index 3.
 *
 * @see Neo.grid.plugin.AnimateRows#updateView
 * @see Neo.grid.plugin.AnimateRows#settle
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
        name             : 'GridAnimateRowsStepsTest',
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import InstanceManager    from '../../../../src/manager/Instance.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import GridContainer      from '../../../../src/grid/Container.mjs';
import Store              from '../../../../src/data/Store.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';

const
    duration  = 200,
    // The transition class lives for `duration`, so a poll must look more often than that
    often     = {intervals: [5]},
    rowHeight = 40,
    viewport  = 360;

/**
 * @param {Number} count
 * @returns {Neo.data.Store}
 */
function createStore(count) {
    return Neo.create(Store, {
        data       : Array.from({length: count}, (item, index) => ({id: index, name: `Row ${index}`})),
        keyProperty: 'id',
        model      : {fields: [{name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}]}
    })
}

/**
 * A mounted grid whose body animates its rows, with the layout a browser would deliver applied by hand
 * @param {Neo.data.Store} store
 * @returns {Promise<Neo.grid.Container>}
 */
async function createGrid(store) {
    let grid = Neo.create(GridContainer, {
        appName       : 'GridAnimateRowsStepsTest',
        bufferRowRange: 2,
        columns       : [{dataField: 'id', text: 'ID', width: 100}, {dataField: 'name', text: 'Name', width: 200}],
        height        : 400,
        rowHeight,
        store,
        view          : {animatedRowSorting: true, pluginAnimateRowsConfig: {transitionDuration: duration}},
        width         : 600
    });

    await grid.initVnode();
    grid.mounted = true;
    await grid.headerToolbar.passSizeToBody();
    grid.body.containerWidth  = 600;
    grid.view.availableHeight = viewport;
    await grid.timeout(50);

    // The view imports the plugin on demand
    await expect.poll(() => !!grid.view.getPlugin('grid-animate-rows')).toBe(true);

    return grid
}

/**
 * The offset a row's vdom or vnode transform puts it at
 * @param {Neo.grid.Row} row
 * @param {'vdom'|'vnode'} [tree='vdom']
 * @returns {Number}
 */
function offsetOf(row, tree='vdom') {
    return parseFloat(/calc\((-?[\d.]+)px/.exec(row[tree].style.transform)[1])
}

/**
 * @param {Neo.grid.Body} body
 * @param {Number} id
 * @returns {Neo.grid.Row|undefined}
 */
function rowOf(body, id) {
    return body.items.find(row => row.record?.id === id)
}

/**
 * Every bound row sits at its own index's offset, fully opaque
 * @param {Neo.grid.Body} body
 */
function expectSettled(body) {
    let rows = body.items.filter(row => row.record);

    expect(rows.length).toBeGreaterThan(0);

    rows.forEach(row => {
        expect({offset: offsetOf(row), opacity: row.vdom.style.opacity ?? null}, `record ${row.record.id}`)
            .toEqual({offset: row.rowIndex * rowHeight, opacity: null})
    });

    expect(body.view.cls).not.toContain('neo-animate-rows-moving')
}

test.describe('Grid AnimateRows: the two steps of a move', () => {
    let errors, grid, log, store;

    test.beforeEach(() => {
        errors        = [];
        log           = console.error;
        console.error = (...args) => errors.push(args);
        grid          = null;
        store         = createStore(200)
    });

    test.afterEach(async () => {
        console.error = log;
        if (grid && !grid.isDestroyed) await grid.timeout(20);
        grid?.isDestroyed || grid?.destroy();
        store?.destroy()
    });

    test('the first step shows each record where it was, the second moves it, and the pool keeps its rows', async () => {
        grid = await createGrid(store);

        let {body, view} = grid,
            pool         = body.items.map(row => row.id),
            refs         = body.getVdomRoot().cn.map(node => node.componentId);

        store.sort({direction: 'ASC', property: 'name'});

        // First step: Row 10 shows at its previous offset, Row 100 enters transparent, Row 1 does not move
        expect(rowOf(body, 10).rowIndex).toBe(2);
        expect(offsetOf(rowOf(body, 10))).toBe(10 * rowHeight);
        expect(rowOf(body, 100).vdom.style.opacity).toBe(0);
        expect(offsetOf(rowOf(body, 1))).toBe(rowHeight);
        expect(view.cls).not.toContain('neo-animate-rows-moving');

        // Second step: the class and the new offsets arrive together
        await expect.poll(() => view.cls.includes('neo-animate-rows-moving'), often).toBe(true);
        expect(offsetOf(rowOf(body, 10))).toBe(2 * rowHeight);
        expect(rowOf(body, 100).vdom.style.opacity ?? null).toBe(null);

        // The transition ends on its own, and the pool is the same rows in the same order
        await expect.poll(() => view.cls.includes('neo-animate-rows-moving'), often).toBe(false);
        expectSettled(body);
        expect(body.items.map(row => row.id)).toEqual(pool);
        expect(body.getVdomRoot().cn.map(node => node.componentId)).toEqual(refs);
        expect(errors).toEqual([])
    });

    test('a scroll between the steps settles the rows, and the late second step changes nothing', async () => {
        grid = await createGrid(store);

        let {body, view} = grid;

        store.sort({direction: 'ASC', property: 'name'});
        view.setBodiesScrolling(true);

        expectSettled(body);
        await grid.timeout(duration * 2);
        expectSettled(body);
        expect(errors).toEqual([])
    });

    test('a store change between the steps starts from settled rows', async () => {
        grid = await createGrid(store);

        let {body, view} = grid;

        store.sort({direction: 'ASC', property: 'name'});

        // Keeps the order: Row 10 stays at index 2, so the second re-bind leaves its row untouched
        store.filters = [{property: 'id', operator: '<', value: 150}];
        expect(rowOf(body, 10).rowIndex).toBe(2);

        await expect.poll(() => view.cls.includes('neo-animate-rows-moving'), often).toBe(false);
        await grid.timeout(duration * 2);
        expectSettled(body);
        expect(errors).toEqual([])
    });

    test('a switch to content-sized rows between the steps settles the rows on the geometry', async () => {
        grid = await createGrid(store);

        let {body, view} = grid,
            warn         = console.warn;

        console.warn = () => {};

        store.sort({direction: 'ASC', property: 'name'});
        grid.contentSizedRows = true;
        await view.promiseUpdate();
        await grid.timeout(duration * 2);
        console.warn = warn;

        expect(view.cls).not.toContain('neo-animate-rows-moving');

        body.items.filter(row => row.record).forEach(row => {
            expect(offsetOf(row), `record ${row.record.id}`).toBe(view.rowGeometry.offsetAt(row.rowIndex))
        });

        expect(errors).toEqual([])
    });

    test('destroying the grid between the steps reports nothing', async () => {
        grid = await createGrid(store);

        store.sort({direction: 'ASC', property: 'name'});
        grid.destroy();

        await new Promise(resolve => setTimeout(resolve, duration * 2)); // wall-clock-under-test: a late second step must stay silent past the transition
        expect(errors).toEqual([])
    });

    test('a load that is not a sort between the steps settles the rows, and the late second step changes nothing', async () => {
        grid = await createGrid(store);

        let {body} = grid;

        store.sort({direction: 'ASC', property: 'name'});

        // Row 199 sorts far below the displayed rows: removing it fires a load without isSort
        store.remove(store.get(199));
        expect(rowOf(body, 10).rowIndex).toBe(2);
        expectSettled(body);

        await grid.timeout(duration * 2);
        expectSettled(body);
        expect(errors).toEqual([])
    });

    test('a rejected first step settles the rows and still reports the failure', async () => {
        grid = await createGrid(store);

        let {body, view} = grid;

        view.promiseUpdate = () => Promise.reject(new Error('test-injected first-step failure'));
        store.sort({direction: 'ASC', property: 'name'});
        delete view.promiseUpdate;

        await expect.poll(() => errors.length, often).toBe(1);
        expect(String(errors[0][1])).toContain('test-injected first-step failure');
        expectSettled(body)
    });

    test('a late rejection of a superseded first step leaves the newer move alone', async () => {
        grid = await createGrid(store);

        let {body, view} = grid,
            reject;

        // The first change's first step hangs until the test rejects it
        view.promiseUpdate = () => new Promise((resolve, rejectFn) => {reject = rejectFn});
        store.sort({direction: 'ASC', property: 'name'});
        delete view.promiseUpdate;

        store.sort({direction: 'DESC', property: 'name'});
        await expect.poll(() => view.cls.includes('neo-animate-rows-moving'), often).toBe(true);

        reject(new Error('test-injected late failure'));
        await expect.poll(() => errors.length, often).toBe(1);
        expect(view.cls).toContain('neo-animate-rows-moving');

        await expect.poll(() => view.cls.includes('neo-animate-rows-moving'), often).toBe(false);
        expectSettled(body)
    });

    test('the second step waits for the paint-frame barrier, and a scroll during that wait cancels it', async () => {
        grid = await createGrid(store);

        let {body, view} = grid,
            originalFn   = Neo.main.DomAccess.waitForNextFrame,
            releaseFrame;

        Neo.main.DomAccess.waitForNextFrame = () => new Promise(resolve => {releaseFrame = resolve});

        try {
            store.sort({direction: 'ASC', property: 'name'});
            await expect.poll(() => typeof releaseFrame, often).toBe('function');

            // Step 1 landed, but Step 2 stays held until the browser frame commits
            expect(view.cls).not.toContain('neo-animate-rows-moving');
            expect(offsetOf(rowOf(body, 10))).toBe(10 * rowHeight);

            releaseFrame(true);
            await expect.poll(() => view.cls.includes('neo-animate-rows-moving'), often).toBe(true);
            expect(offsetOf(rowOf(body, 10))).toBe(2 * rowHeight);

            await expect.poll(() => view.cls.includes('neo-animate-rows-moving'), often).toBe(false);
            await expect.poll(() => !view.isVdomUpdating, often).toBe(true);
            expectSettled(body);

            // A scroll settling while waitForNextFrame is pending cancels Step 2 cleanly
            releaseFrame = null;
            store.sort({direction: 'DESC', property: 'name'});
            await expect.poll(() => typeof releaseFrame, often).toBe('function');

            view.setBodiesScrolling(true);
            expectSettled(body);

            releaseFrame(true);
            await grid.timeout(duration * 2);
            expectSettled(body);
            expect(errors).toEqual([])
        } finally {
            Neo.main.DomAccess.waitForNextFrame = originalFn
        }
    });

    test('a false paint-frame result settles the rows without starting a transition and leaves a superseded move alone', async () => {
        grid = await createGrid(store);

        let {body, view} = grid,
            plugin       = view.getPlugin('grid-animate-rows'),
            originalAdd  = view.addCls.bind(view),
            originalFn   = Neo.main.DomAccess.waitForNextFrame,
            movingAdded  = false,
            releases     = [];

        view.addCls = value => {
            if (value === 'neo-animate-rows-moving' || (Array.isArray(value) && value.includes('neo-animate-rows-moving'))) {
                movingAdded = true
            }

            return originalAdd(value)
        };
        Neo.main.DomAccess.waitForNextFrame = () => new Promise(resolve => {
            releases.push(resolve)
        });

        try {
            // 1. Current move: frame timeout settles rows directly to target offsets without neo-animate-rows-moving
            store.sort({direction: 'ASC', property: 'name'});
            await expect.poll(() => releases.length, often).toBe(1);
            expect(offsetOf(rowOf(body, 10), 'vnode')).toBe(10 * rowHeight);
            expect(rowOf(body, 100).vnode.style.opacity).toBe(0);

            releases[0](false);
            await expect.poll(() => !view.isVdomUpdating && !view.needsVdomUpdate && offsetOf(rowOf(body, 10), 'vnode') === 2 * rowHeight, often).toBe(true);

            expect(movingAdded).toBe(false);
            expectSettled(body);
            body.items.filter(row => row.record).forEach(row => {
                expect({offset: offsetOf(row, 'vnode'), opacity: row.vnode.style.opacity ?? null}, `vnode record ${row.record.id}`)
                    .toEqual({offset: row.rowIndex * rowHeight, opacity: null})
            });

            // 2. Superseded move: a late false frame for the earlier move does not settle or disturb the newer move
            store.sort({direction: 'DESC', property: 'name'});
            await expect.poll(() => releases.length, often).toBe(2);

            store.sort({direction: 'ASC', property: 'id'});
            await expect.poll(() => releases.length, often).toBe(3);

            let newerChange = plugin.getChangeId();

            releases[1](false);
            await grid.timeout(20);
            expect(plugin.getChangeId()).toBe(newerChange);
            expect(view.cls).not.toContain('neo-animate-rows-moving');

            releases[2](true);
            await expect.poll(() => view.cls.includes('neo-animate-rows-moving'), often).toBe(true);
            await expect.poll(() => view.cls.includes('neo-animate-rows-moving'), often).toBe(false);
            await expect.poll(() => !view.isVdomUpdating && !view.needsVdomUpdate, often).toBe(true);

            expectSettled(body);
            body.items.filter(row => row.record).forEach(row => {
                expect({id: row.record.id, offset: offsetOf(row, 'vnode'), opacity: row.vnode.style.opacity ?? null})
                    .toEqual({id: row.rowIndex, offset: row.rowIndex * rowHeight, opacity: null})
            });
            expect(errors).toEqual([])
        } finally {
            view.addCls                         = originalAdd;
            Neo.main.DomAccess.waitForNextFrame = originalFn
        }
    });

    test('a refreshColumns / createViewData pass during the paint-frame wait keeps held Step 1 transforms intact without monkey-patching', async () => {
        grid = await createGrid(store);

        let {body, view}  = grid,
            plugin        = view.getPlugin('grid-animate-rows'),
            originalFn    = Neo.main.DomAccess.waitForNextFrame,
            originalProto = Object.getPrototypeOf(view).createViewData,
            releaseFrame;

        Neo.main.DomAccess.waitForNextFrame = () => new Promise(resolve => {releaseFrame = resolve});

        try {
            expect(view.createViewData).toBe(originalProto);

            store.sort({direction: 'ASC', property: 'name'});
            await expect.poll(() => typeof releaseFrame, often).toBe('function');

            // A non-store full rebuild during the Step 1 -> Step 2 paint-frame wait must preserve held offsets & opacity
            body.refreshColumns(true);
            await expect.poll(() => !view.isVdomUpdating && !view.needsVdomUpdate, often).toBe(true);

            expect(view.cls).not.toContain('neo-animate-rows-moving');
            expect(offsetOf(rowOf(body, 10), 'vdom')).toBe(10 * rowHeight);
            expect(offsetOf(rowOf(body, 10), 'vnode')).toBe(10 * rowHeight);
            expect(rowOf(body, 100).vdom.style.opacity).toBe(0);
            expect(rowOf(body, 100).vnode.style.opacity).toBe(0);

            releaseFrame(true);
            await expect.poll(() => view.cls.includes('neo-animate-rows-moving'), often).toBe(true);
            expect(offsetOf(rowOf(body, 10), 'vdom')).toBe(2 * rowHeight);
            expect(rowOf(body, 100).vdom.style.opacity ?? null).toBe(null);

            await expect.poll(() => view.cls.includes('neo-animate-rows-moving'), often).toBe(false);
            await expect.poll(() => !view.isVdomUpdating && !view.needsVdomUpdate, often).toBe(true);
            expectSettled(body);

            plugin.destroy();
            expect(view.createViewData).toBe(originalProto);
            expect(errors).toEqual([])
        } finally {
            Neo.main.DomAccess.waitForNextFrame = originalFn
        }
    })
});
