/**
 * @file test/playwright/unit/grid/RowScroll.spec.mjs
 * @summary Verifies single vertical scroll ownership (`Neo.grid.RowScroll`), synchronous store-load scroll resets
 * without a detached 50ms timer, and the `Neo.grid.RowScroll` subclass seam on `grid.View`.
 *
 * @see Neo.grid.RowScroll
 * @see Neo.grid.ScrollManager
 * @see Neo.grid.View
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
        name             : 'GridRowScrollOwnershipTest',
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import InstanceManager    from '../../../../src/manager/Instance.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import GridContainer      from '../../../../src/grid/Container.mjs';
import RowScroll          from '../../../../src/grid/RowScroll.mjs';
import ScrollPages        from '../../../../src/grid/ScrollPages.mjs';
import Store              from '../../../../src/data/Store.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';

class CustomRowScroll extends RowScroll {
    static config = {
        className: 'Test.Unit.Grid.CustomRowScroll'
    }

    refusalCount = 0
    resolvedArgs = []

    reportRefusedPages() {
        this.refusalCount++
    }

    resolveScroll(scrollTop, isThumbDragging=false) {
        this.resolvedArgs.push({isThumbDragging, scrollTop});
        return super.resolveScroll(scrollTop, isThumbDragging)
    }
}

CustomRowScroll = Neo.setupClass(CustomRowScroll);

const
    rowHeight = 40,
    viewport  = 360;

/**
 * @param {Number} count
 * @param {Object} [config={}]
 * @returns {Neo.data.Store}
 */
function createStore(count, config={}) {
    return Neo.create(Store, {
        ...config,
        data       : Array.from({length: count}, (item, index) => ({id: index, name: `Row ${index}`})),
        keyProperty: 'id',
        model      : {fields: [{name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}]}
    })
}

/**
 * @param {Neo.data.Store} store
 * @param {Object}         [config={}]
 * @returns {Promise<Neo.grid.Container>}
 */
async function createGrid(store, config={}) {
    let grid = Neo.create(GridContainer, {
        appName       : 'GridRowScrollOwnershipTest',
        bufferRowRange: 2,
        columns       : [{dataField: 'id', text: 'ID', width: 100}, {dataField: 'name', text: 'Name', width: 200}],
        height        : 400,
        rowHeight,
        store,
        width         : 600,
        ...config
    });

    await grid.initVnode();
    grid.mounted = true;

    await grid.headerToolbar.passSizeToBody();
    grid.body.containerWidth  = 600;
    grid.view.availableHeight = viewport;
    await grid.timeout(50);

    return grid
}

test.describe('Neo.grid.RowScroll: single vertical scroll owner', () => {
    let grid, originalScrollTo, store;

    test.beforeEach(() => {
        originalScrollTo = Neo.main.DomAccess.scrollTo
    });

    test.afterEach(async () => {
        Neo.main.DomAccess.scrollTo = originalScrollTo;
        if (grid && !grid.isDestroyed) {
            grid.scrollManager?.onScrollEnd?.cancel?.();
            await expect.poll(() => grid.view.isVdomUpdating || grid.view.needsVdomUpdate).toBe(false);
            grid.destroy()
        }
        store?.destroy();
        grid  = null;
        store = null
    });

    test('ScrollManager holds no scrollTop config or cache and View is the single vertical owner', async () => {
        store = createStore(200);
        grid  = await createGrid(store);

        let {scrollManager, view} = grid;

        scrollManager.rowHoverSync = false;

        expect('scrollTop' in scrollManager, 'ScrollManager exposes no scrollTop config or field').toBe(false);
        expect(scrollManager.toJSON().scrollTop, 'ScrollManager.toJSON omits scrollTop').toBeUndefined();
        expect(view.rowScroll instanceof RowScroll).toBe(true);
        expect(view.rowScroll instanceof ScrollPages).toBe(true);

        scrollManager.onContainerScroll({
            scrollLeft: 0,
            scrollTop : 800,
            target    : {data: {scrollEpoch: '0'}, id: view.id, scrollTop: 800}
        });
        scrollManager.onScrollEnd.cancel();

        expect(view.scrollTop, 'onContainerScroll writes directly to the View owner').toBe(800);
        expect('scrollTop' in scrollManager, 'onContainerScroll does not recreate scrollManager.scrollTop').toBe(false);
        expect(view.toJSON().scrollTop).toBe(800);

        await expect.poll(() => view.isVdomUpdating || view.needsVdomUpdate).toBe(false);

        view.applyScrollCorrection(40);
        expect(view.scrollTop).toBe(840);
        expect('scrollTop' in scrollManager, 'applyScrollCorrection performs no scrollManager write-back').toBe(false);

        grid.syncBodies(1200);
        expect(view.scrollTop, 'Container#syncBodies remains a 1-line delegate to View#syncBodies').toBe(1200);
        expect('scrollTop' in scrollManager).toBe(false)
    });

    test('unpaged store load resets scroll synchronously without a 50ms timer so an immediate scroll holds', async () => {
        store = createStore(500);
        grid  = await createGrid(store);

        let {scrollManager, view} = grid,
            scrollTos             = [];

        scrollManager.rowHoverSync = false;
        Neo.main.DomAccess.scrollTo = data => {
            scrollTos.push(data);
            return Promise.resolve()
        };

        // Start scrolled down before the load
        view.syncBodies(1200);
        await view.promiseUpdate();
        expect(view.scrollTop).toBe(1200);
        scrollTos.length = 0;

        // Fire load: reset must happen synchronously during onStoreLoad, never behind a 50ms timer
        store.fire('load', {items: store.items});

        expect(view.scrollTop, 'logical scrollTop resets synchronously on store load').toBe(0);
        expect(view.startIndex, 'row window resets synchronously on store load').toBe(0);
        expect(scrollTos, 'exactly one immediate scroll-to-top dispatch runs synchronously').toEqual([
            {direction: 'top', id: view.id, value: 0, windowId: view.windowId}
        ]);

        // Scroll right after the load (inside the legacy 50ms timer window) and wait past 100ms
        await grid.timeout(10);
        scrollManager.onContainerScroll({
            scrollLeft: 0,
            scrollTop : 1600,
            target    : {data: {scrollEpoch: String(view.rowScroll.scrollEpoch)}, id: view.id, scrollTop: 1600}
        });
        await expect.poll(() => view.scrollTop).toBe(1600);

        await grid.timeout(100);

        expect(scrollTos, 'no detached 50ms timer fires a second reset to 0').toHaveLength(1);
        expect(view.scrollTop, 'scroll issued right after store load holds').toBe(1600)
    });

    test('paged store load resets synchronously in one flight, keeps scrollEpoch monotonic, and holds an immediate scroll', async () => {
        store = createStore(1000000, {autoInitRecords: false});
        grid  = await createGrid(store);

        let {scrollManager, view} = grid,
            scrollTos             = [];

        scrollManager.rowHoverSync = false;
        view.maxScrollHeight       = 200000;
        await view.promiseUpdate();

        Neo.main.DomAccess.scrollTo = data => {
            scrollTos.push(data);
            return Promise.resolve()
        };

        view.scrollToOffset(40100);
        await view.promiseUpdate();
        expect(view.pageOffset).toBeGreaterThan(0);

        let epochBeforeLoad = view.rowScroll.scrollEpoch;
        expect(epochBeforeLoad).toBeGreaterThan(0);

        store.fire('load', {items: store.items});

        expect(view.scrollTop, 'paged load resets scrollTop synchronously').toBe(0);
        expect(view.pageOffset, 'paged load resets pageOffset synchronously').toBe(0);
        expect(view.rowScroll.scrollEpoch, 'scrollEpoch stays monotonic across store load').toBeGreaterThanOrEqual(epochBeforeLoad);
        expect(scrollTos, 'paged load uses View update meta correction without a separate DomAccess.scrollTo').toEqual([]);

        await view.promiseUpdate();

        // Issue a scroll immediately after the load settles and verify no detached timer snaps it back
        await grid.timeout(10);
        view.scrollToOffset(200000);
        await view.promiseUpdate();
        await grid.timeout(100);

        expect(view.scrollTop, 'paged scroll right after load holds').toBe(200000);
        expect(view.pageOffset).toBeGreaterThan(0)
    });

    test('subclassing Neo.grid.RowScroll customizes paging and refusal behavior declaratively via View#rowScroll', async () => {
        store = createStore(10000);
        grid  = await createGrid(store, {
            contentSizedRows: true,
            view            : {
                rowScroll: CustomRowScroll
            }
        });

        let {view}      = grid,
            firstHelper = view.rowScroll;

        expect(firstHelper instanceof CustomRowScroll).toBe(true);
        expect(firstHelper.view).toBe(view);

        view.maxScrollHeight = 200000;
        await view.promiseUpdate();

        view.syncBodies(800);
        await view.promiseUpdate();

        expect(firstHelper.refusalCount, 'custom reportRefusedPages hook intercepts cap refusal without copying View methods').toBe(1);
        expect(firstHelper.resolvedArgs.some(call => call.scrollTop === 800), 'custom resolveScroll hook runs on syncBodies').toBe(true);

        // Replacing View#rowScroll via config object instantiates the subclass and destroys the previous helper
        view.rowScroll = {module: CustomRowScroll, allowPaging: false};

        expect(firstHelper.isDestroyed, 'replaced RowScroll instance is destroyed by View').toBe(true);
        expect(view.rowScroll instanceof CustomRowScroll).toBe(true);
        expect(view.rowScroll.view).toBe(view)
    })
});
