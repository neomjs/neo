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
                rowScroll: {module: CustomRowScroll, allowPaging: false}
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
        expect(view.rowScroll.allowPaging, 'explicit replacement config is preserved over previous helper state').toBe(false);
        expect(view.rowScroll.view).toBe(view);

        let sameHelper = view.rowScroll;
        view.rowScroll = sameHelper;
        expect(sameHelper.isDestroyed, 're-assigning the active RowScroll instance does not self-destroy').toBeFalsy()
    });

    test('applyCorrection and resolveScroll compose anchor shifts across unpaged<->paged transitions without teleportation', () => {
        let helper = Neo.create(RowScroll, {extent: 195000, maxExtent: 200000, viewHeight: 360});

        // Unpaged -> Paged: extent crosses maxExtent with an anchor shift
        helper.syncGeometry({extent: 400000, maxExtent: 200000, viewHeight: 360});
        expect(helper.paged).toBe(true);

        let logical1  = helper.applyCorrection(190000, 20000),
            meta1     = helper.consumeVdomUpdateMeta(),
            expectedP = helper.offsetAt(helper.pageAt(210000));

        expect(logical1).toBe(210000);
        expect(helper.pageOffset).toBe(expectedP);
        expect(meta1.scrollCorrection).toBe((210000 - expectedP) - 190000);
        expect(helper.reconcileScrollTop(190000, 0), 'pre-ack report reconciles to exact new logical offset').toBe(210000);
        expect(helper.reconcileScrollTop(210000 - expectedP, meta1.scrollEpoch), 'post-ack report reconciles to exact new logical offset').toBe(210000);

        // Following syncBodies resolveScroll at the new logical offset emits no duplicate correction
        expect(helper.resolveScroll(210000, false)).toBe(210000);
        expect(helper.hasPendingCorrection).toBe(false);

        // Paged -> Unpaged via applyCorrection: restores pageOffset=0 with exact physical delta
        let oldPage = helper.pageOffset,
            oldPhys = 210000 - oldPage;

        helper.syncGeometry({extent: 195000, maxExtent: 200000, viewHeight: 360});
        expect(helper.paged).toBe(false);

        let logical2 = helper.applyCorrection(210000, -40000),
            meta2    = helper.consumeVdomUpdateMeta();

        expect(logical2).toBe(170000);
        expect(helper.pageOffset).toBe(0);
        expect(meta2.scrollCorrection).toBe(170000 - oldPhys);

        // Paged -> Unpaged via resolveScroll (e.g. maxScrollHeight raised while scrolled deep)
        helper.syncGeometry({extent: 400000, maxExtent: 200000, viewHeight: 360});
        helper.planScrollToOffset(170000, 220000);
        helper.consumeVdomUpdateMeta();
        let deepPage = helper.pageOffset;
        expect(deepPage).toBeGreaterThan(0);

        helper.syncGeometry({extent: 400000, maxExtent: 500000, viewHeight: 360});
        expect(helper.paged).toBe(false);

        let keptLogical = helper.resolveScroll(220000, false),
            meta3       = helper.consumeVdomUpdateMeta();

        expect(keptLogical, 'leaving paged mode preserves logical offset instead of dropping pageOffset').toBe(220000);
        expect(helper.pageOffset).toBe(0);
        expect(meta3.scrollCorrection).toBe(deepPage);

        helper.destroy()
    });

    test('resetToTop(currentScrollTop, false) falls back to unpaged plan instead of suppressing correction while claiming paged', () => {
        let helper = Neo.create(RowScroll, {extent: 80000, maxExtent: 2000, viewHeight: 20});

        helper.pageOffset = 4589;
        expect(helper.paged).toBe(true);

        let plan = helper.resetToTop(5000, false);

        expect(plan, 'unflushable reset signals caller to perform direct DOM reset').toEqual({distance: 0, paged: false});
        expect(helper.pageOffset).toBe(0);
        expect(helper.hasPendingCorrection).toBe(false);
        helper.destroy()
    })
});

test.describe('Neo.grid.RowScroll: main-thread GridRowScrollPinning lifecycle continuity', () => {
    const
        originalDeltaUpdates = Neo.main.DeltaUpdates,
        originalDocument     = globalThis.document,
        originalDomAccess    = Neo.main.DomAccess,
        originalWindow       = globalThis.window,
        documentRef          = new EventTarget(),
        windowRef            = new EventTarget();

    documentRef.body           = {};
    documentRef.getElementById = () => null;
    documentRef.querySelector  = () => null;

    let addon, DomAccess, getElement, grid, GridRowScrollPinning, nodes, originalScrollTo, originalWorkerScrollTo, scrollTos, store, wrapper;

    const createBodyNode = () => ({style: {
        values: {},
        getPropertyValue(name)   {return this.values[name] ?? ''},
        setProperty(name, value) {this.values[name] = value}
    }});

    const createWrapperNode = (scrollTop=0) => ({
        dataset: {},
        max    : 1e6,
        top    : scrollTop,
        get scrollTop()      {return this.top},
        set scrollTop(value) {this.top = Math.max(0, Math.min(value, this.max))},
        addEventListener()    {},
        removeEventListener() {}
    });

    test.beforeAll(async () => {
        globalThis.document   = documentRef;
        globalThis.window     = windowRef;
        Neo.main.DeltaUpdates ??= {on() {}, un() {}};

        delete Neo.main.DomAccess;

        ({default: DomAccess}            = await import('../../../../src/main/DomAccess.mjs'));
        ({default: GridRowScrollPinning} = await import('../../../../src/main/addon/GridRowScrollPinning.mjs'));

        // Restore the App-worker async DomAccess remote proxy so GridContainer/View mount calls return promises
        Neo.main.DomAccess = originalDomAccess
    });

    test.beforeEach(() => {
        globalThis.window = windowRef;
        nodes             = {};
        getElement        = DomAccess.getElement;
        originalScrollTo  = DomAccess.scrollTo;

        DomAccess.getElement = id => nodes[id] ?? null;
        DomAccess.scrollTo   = () => Promise.resolve();

        // The scrolls the App worker asks the main thread for
        originalWorkerScrollTo      = Neo.main.DomAccess.scrollTo;
        scrollTos                   = [];
        Neo.main.DomAccess.scrollTo = data => {
            scrollTos.push(data);
            return Promise.resolve()
        };

        addon = Neo.create(GridRowScrollPinning, {})
    });

    test.afterEach(async () => {
        if (grid && !grid.isDestroyed) {
            addon.unregister({id: grid.id});
            grid.scrollManager?.onScrollEnd?.cancel?.();
            await expect.poll(() => grid.view.isVdomUpdating || grid.view.needsVdomUpdate).toBe(false);
            grid.destroy()
        }

        addon?.destroy?.();
        store?.destroy();

        DomAccess.getElement = getElement;
        DomAccess.scrollTo   = originalScrollTo;

        Neo.main.DomAccess.scrollTo = originalWorkerScrollTo;

        addon = null;
        grid  = null;
        store = null
    });

    test.afterAll(() => {
        originalDeltaUpdates === undefined ? delete Neo.main.DeltaUpdates : Neo.main.DeltaUpdates = originalDeltaUpdates;
        originalDomAccess    === undefined ? delete Neo.main.DomAccess    : Neo.main.DomAccess    = originalDomAccess;
        originalDocument     === undefined ? delete globalThis.document   : globalThis.document   = originalDocument;
        originalWindow       === undefined ? delete globalThis.window     : globalThis.window     = originalWindow
    });

    /**
     * Registers the real GridRowScrollPinning addon for `grid` and wires View update meta directly into
     * `addon.onDeltaUpdate` / `addon.onDeltaUpdated`, matching the main-thread DeltaUpdates contract.
     * @param {Neo.grid.Container} targetGrid
     * @param {Number}             [initialPhysicalScrollTop=0]
     * @returns {Object[]} Delivered meta snapshots
     */
    function attachRealAddon(targetGrid, initialPhysicalScrollTop=0) {
        let {view} = targetGrid,
            metas  = [],
            baseFn = view.getVdomUpdateMeta.bind(view);

        wrapper = createWrapperNode(initialPhysicalScrollTop);
        nodes[view.id] = wrapper;
        nodes[view.body.id] = createBodyNode();
        nodes[targetGrid.verticalScrollbar.id] = {addEventListener() {}, removeEventListener() {}};

        addon.register({
            bodyIds            : [view.body.id],
            id                 : targetGrid.id,
            verticalScrollbarId: targetGrid.verticalScrollbar.id,
            viewId             : view.id
        });

        view.getVdomUpdateMeta = () => {
            let meta = baseFn();
            metas.push({...meta});
            let data = {deltas: [], meta: {[view.id]: meta}};
            addon.onDeltaUpdate(data);
            addon.onDeltaUpdated(data);
            return meta
        };

        return metas
    }

    test('replacing View#rowScroll preserves monotonic scrollEpoch so GridRowScrollPinning applies subsequent corrections', async () => {
        store = createStore(200);
        grid  = await createGrid(store);

        let {view} = grid;
        grid.scrollManager.rowHoverSync = false;
        attachRealAddon(grid, 0);

        // Apply two 40px corrections -> worker 80px, wrapper 80px, registration epoch 2
        view.applyScrollCorrection(40);
        view.flushWindow();
        await view.promiseUpdate();

        view.applyScrollCorrection(40);
        view.flushWindow();
        await view.promiseUpdate();

        expect(view.scrollTop).toBe(80);
        expect(view.rowScroll.scrollEpoch).toBe(2);
        expect(wrapper.scrollTop).toBe(80);
        expect(wrapper.dataset.scrollEpoch).toBe(2);

        // Replace helper live via set({rowScroll: {module: RowScroll}})
        let previousHelper = view.rowScroll;
        view.set({rowScroll: {module: RowScroll}});

        expect(previousHelper.isDestroyed).toBe(true);
        expect(view.rowScroll).not.toBe(previousHelper);
        expect(view.rowScroll.scrollEpoch, 'replacement helper inherits monotonic epoch from replaced helper').toBe(2);

        // First correction after replacement must advance epoch to 3 and move wrapper from 80px to 120px
        view.applyScrollCorrection(40);
        view.flushWindow();
        await view.promiseUpdate();

        expect(view.rowScroll.scrollEpoch).toBe(3);
        expect(view.scrollTop).toBe(120);
        expect(wrapper.scrollTop, 'real GridRowScrollPinning applies correction after live rowScroll replacement').toBe(120);
        expect(wrapper.dataset.scrollEpoch).toBe(3)
    });

    test('loading a mounted paged grid with zero available rows flushes the relative reset correction to GridRowScrollPinning', async () => {
        store = createStore(2000, {autoInitRecords: false});
        grid  = await createGrid(store);

        let {view} = grid;
        grid.scrollManager.rowHoverSync = false;

        // 20px viewport with 40px rows -> availableRows === 0 while grid remains paged
        view.maxScrollHeight = 2000;
        view.availableHeight = 20;
        await view.promiseUpdate();

        expect(view.availableRows).toBe(0);
        expect(view.paged).toBe(true);

        let metas = attachRealAddon(grid, 0);

        // Move into a paged offset: 5000 logical -> non-zero pageOffset + non-zero physical wrapper offset
        view.scrollToOffset(5000);
        await view.promiseUpdate();

        let physicalBeforeLoad = 5000 - view.pageOffset,
            epochBeforeLoad    = view.rowScroll.scrollEpoch;

        expect(view.scrollTop).toBe(5000);
        expect(view.pageOffset).toBeGreaterThan(0);
        expect(physicalBeforeLoad).toBeGreaterThan(0);
        expect(wrapper.scrollTop).toBe(physicalBeforeLoad);

        metas.length = 0;

        // Fire store load with zero available rows: must reset worker AND flush relative correction so DOM wrapper hits 0
        store.fire('load', {items: store.items});
        await expect.poll(() => view.isVdomUpdating || view.needsVdomUpdate).toBe(false);

        expect(view.scrollTop, 'logical scrollTop resets synchronously to 0').toBe(0);
        expect(view.pageOffset, 'pageOffset resets synchronously to 0').toBe(0);
        expect(view.rowScroll.scrollEpoch, 'scrollEpoch advances for the reset correction').toBeGreaterThan(epochBeforeLoad);
        expect(metas.some(m => m.scrollCorrection === -physicalBeforeLoad && m.scrollTop === 0), 'flushed VDOM meta carries relative physical reset correction').toBe(true);
        expect(wrapper.scrollTop, 'real GridRowScrollPinning moves physical wrapper scrollTop back to 0').toBe(0)
    });

    test('an unpaged jump moves the rows and the offset in one update, also in one that is already on its way', async () => {
        store = createStore(500);
        grid  = await createGrid(store);

        let {body, view} = grid,
            metas        = attachRealAddon(grid);

        grid.scrollManager.rowHoverSync = false;
        scrollTos.length                = 0;

        view.scrollToOffset(4000);
        await view.promiseUpdate();

        expect(view.scrollTop).toBe(4000);
        expect(wrapper.scrollTop).toBe(4000);
        expect(metas).toEqual([{scrollCorrection: 4000, scrollEpoch: 1, scrollTop: 4000}]);
        expect(body.items.some(row => row.rowIndex === 100), 'row 100, at the top edge, is rendered').toBe(true);

        // A row update opens the View update first, as a live feed does
        metas.length = 0;
        view.flushRowUpdates({rows: [body.items[0]]});
        view.scrollToOffset(8000);

        expect(body.items.some(row => row.rowIndex === 200), 'the rows join the open update').toBe(true);
        await view.promiseUpdate();

        expect(wrapper.scrollTop).toBe(8000);
        expect(metas.filter(meta => meta.scrollCorrection)).toEqual([{scrollCorrection: 4000, scrollEpoch: 2, scrollTop: 8000}]);
        expect(scrollTos, 'the main thread never scrolls ahead of the rows').toEqual([])
    });

    test('a jump stops at the end of the scroll range', async () => {
        store = createStore(500);
        grid  = await createGrid(store);
        attachRealAddon(grid);

        let {view} = grid;

        view.scrollToOffset(1000000);
        expect(view.scrollTop).toBe(view.getScrollExtent() - viewport)
    });

    test('until the addon has loaded, a jump scrolls on the main thread and the rows follow', async () => {
        store = createStore(500);
        grid  = await createGrid(store);

        let {scrollManager, view} = grid;

        attachRealAddon(grid);
        scrollManager.appliesScrollCorrections = false;
        scrollTos.length                       = 0;

        view.scrollToOffset(4000);

        expect(scrollTos).toEqual([{id: view.id, value: 4000, windowId: view.windowId}]);
        expect(view.scrollTop, 'the scroll event brings the offset').toBe(0)
    });

    test('a store load right after an unpaged jump ends at the top, whichever reaches the main thread first', async () => {
        store = createStore(500);
        grid  = await createGrid(store);

        let {view} = grid;

        grid.scrollManager.rowHoverSync = false;
        attachRealAddon(grid);
        scrollTos.length = 0;

        view.scrollToOffset(4000);
        store.fire('load', {items: store.items});
        await expect.poll(() => view.isVdomUpdating || view.needsVdomUpdate).toBe(false);

        expect(view.scrollTop).toBe(0);
        expect(wrapper.scrollTop).toBe(0);
        expect(scrollTos, 'a direct scroll could overtake the correction still on its way').toEqual([])
    });

    test('scrollByRows reveals a row above the view, also after a scroll shorter than the row buffer', async () => {
        store = createStore(500);
        grid  = await createGrid(store);

        let {view} = grid;

        // Row 1 is cut at the top edge. The mounted window has not moved yet
        view.syncBodies(60);
        expect(view.startIndex).toBe(0);
        // Rows 2 to 9 show in full, row 10 is cut at the bottom edge
        expect(view.visibleRows).toEqual([1, 10]);

        view.scrollByRows(2, -1);
        expect(view.scrollTop).toBe(40)
    });

    test('scrollByRows leaves the view where it is for a row that shows in full, and reveals a cut one at its edge', async () => {
        store = createStore(500);
        grid  = await createGrid(store);

        let {view} = grid;

        for (const [availableHeight, revealed] of [[360, 80], [350, 90]]) {
            view.availableHeight = availableHeight;
            view.syncBodies(60);

            view.scrollByRows(8, 1);
            expect(view.scrollTop, `row 9 in ${availableHeight}px`).toBe(60);

            view.scrollByRows(9, 1);
            expect(view.scrollTop, `row 10 in ${availableHeight}px`).toBe(revealed)
        }

        // From row 0, above the view. Row 1 is the topmost one, first in full and then cut
        for (const scrollTop of [40, 60]) {
            view.syncBodies(scrollTop);
            view.scrollByRows(0, 1);
            expect(view.scrollTop, `row 1 at ${scrollTop}`).toBe(40)
        }
    })
});
