import {setup} from '../../setup.mjs';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : 'GridScrollFlightMergeTest',
        vnodeInitialising: false
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import GridContainer   from '../../../../src/grid/Container.mjs';
import Store           from '../../../../src/data/Store.mjs';
import VDomUpdate      from '../../../../src/manager/VDomUpdate.mjs';
import VdomHelper      from '../../../../src/vdom/Helper.mjs';

/**
 * @summary `grid.View#syncBodies` repaints its rows silently and ships them in one View update deep
 * enough to reach the cells. A body update that waited behind the View's previous update merges into
 * that repaint at landing, and the merge gives the repaint an allow-list: sparse tree generation then
 * treats every row outside it as clean and prunes it.
 *
 * `ScrollManager#onContainerScroll` sets the body's `isScrolling` before it syncs the bodies, which is
 * this order. On a hosted runner it blanked frames during a thumb drag: the View's `scrollTop` meta
 * arrived with only the body's class, and the rows followed with the next unmerged repaint. Here no
 * later repaint comes, so a pruned row keeps a stored vnode for the index it showed before the scroll.
 */
test.describe('grid.View scroll repaint with a merged body update', () => {
    let grid, store;

    test.beforeEach(async () => {
        store = Neo.create(Store, {
            keyProperty: 'id',
            model      : {fields: [{name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}]},
            data       : Array.from({length: 100}, (value, i) => ({id: i, name: `Row ${i}`}))
        });

        grid = Neo.create(GridContainer, {
            appName  : 'GridScrollFlightMergeTest',
            height   : 400,
            width    : 600,
            store,
            rowHeight: 40,
            columns  : [
                {dataField: 'id',   text: 'ID',   width: 50},
                {dataField: 'name', text: 'Name', width: 200}
            ]
        });

        await grid.initVnode();
        grid.mounted = true;

        grid.body.columnPositions.clear();
        grid.body.columnPositions.add([
            {dataField: 'id',   width: 50,  x: 0},
            {dataField: 'name', width: 200, x: 50}
        ]);

        grid.body.containerWidth  = 600;
        grid.view.availableHeight = 360;

        await expect.poll(() =>
            grid.body.isVdomUpdating || grid.body.needsVdomUpdate ||
            grid.view.isVdomUpdating || grid.view.needsVdomUpdate
        ).toBe(false)
    });

    test.afterEach(async () => {
        await expect.poll(() => Boolean(
            grid?.body?.isVdomUpdating || grid?.body?.needsVdomUpdate ||
            grid?.view?.isVdomUpdating || grid?.view?.needsVdomUpdate
        )).toBe(false);
        grid?.destroy();
        store?.destroy()
    });

    test('rows repainted while a body update waits behind the View still ship when it merges into the repaint', async () => {
        const {body, view}          = grid,
              originalUpdateBatch = VdomHelper.updateBatch,
              repaints            = [];

        // Records each finite-depth View payload with whether the body was merged into it at collection
        view.getVdomUpdatePayload = function(ids, depth) {
            const updateDepth = depth ?? this.updateDepth;

            updateDepth !== -1 && repaints.push(VDomUpdate.getMergedChildIds(this.id)?.has(body.id) === true);

            return Object.getPrototypeOf(this).getVdomUpdatePayload.call(this, ids, depth)
        };

        let releaseFirstFlight;
        const firstFlightGate = new Promise(resolve => {
            releaseFirstFlight = resolve;
        });
        let flightCount = 0;

        // Race: hold the first repaint's worker round trip in flight until the body update and second repaint queue behind it
        VdomHelper.updateBatch = async function(data) {
            if (flightCount++ === 0) {
                await firstFlightGate;
            }
            return originalUpdateBatch.call(this, data)
        };

        try {
            view.syncBodies(400);
            // Wait until the first repaint is actually in flight before queuing the colliding body update
            await expect.poll(() => view.isVdomUpdating).toBe(true);

            // The hosted order: the body updates first and waits behind the View, then the second repaint queues
            body.addCls('merged-probe');
            view.syncBodies(800);

            releaseFirstFlight();

            await expect.poll(() => view.isVdomUpdating || view.needsVdomUpdate).toBe(false);
            expect(view.isVdomUpdating || view.needsVdomUpdate, 'no repaint is left to carry the rows').toBe(false);
            expect(repaints, 'the queued repaint was collected with the body merged into it').toContain(true);

            const withRecord = body.items.filter(row => row.record),
                  stale      = withRecord
                      .filter(row => String(row.vnode?.attributes?.['aria-rowindex']) !== String(row.rowIndex + 2))
                      .map(row => `${row.id}: vnode ${row.vnode?.attributes?.['aria-rowindex']}, rowIndex+2 ${row.rowIndex + 2}`);

            expect(withRecord.length, 'rows hold records, so the check below reads something').toBeGreaterThan(0);
            expect(stale, 'every repainted row reached the DOM').toEqual([])
        } finally {
            releaseFirstFlight?.();
            VdomHelper.updateBatch = originalUpdateBatch;
            delete view.getVdomUpdatePayload
        }
    });

    test('ScrollManager onContainerScroll from rest and onScrollEnd ship neo-is-scrolling inside the single View flight without child-update collision', async () => {
        const {body, scrollManager, view} = grid,
              originalUpdateBatch         = VdomHelper.updateBatch,
              batches                     = [];

        VdomHelper.updateBatch = async function(data) {
            batches.push(Object.keys(data.updates));
            return originalUpdateBatch.call(this, data)
        };

        scrollManager.rowHoverSync = false;

        try {
            scrollManager.onContainerScroll({
                scrollLeft: 0,
                scrollTop : 400,
                target    : {id: view.id, scrollTop: 400}
            });

            expect(body.isScrolling).toBe(true);
            expect(body.cls).toContain('neo-is-scrolling');
            expect(body.isVdomUpdating, 'body does not start a colliding depth-1 flight ahead of View').toBe(false);
            expect(VDomUpdate.preUpdateMap.has(body.id), 'createViewData ran synchronously rather than deferring to preUpdateMap').toBe(false);
            expect(VDomUpdate.postUpdateQueueMap.get(body.id), 'View is not parked behind a body child update').toBeNull();
            expect(view.isVdomUpdating, 'View owns the single scroll flight').toBe(true);

            await expect.poll(() => view.isVdomUpdating || view.needsVdomUpdate).toBe(false);

            expect(batches, 'first scroll frame ships as a single View batch').toEqual([[view.id]]);
            expect(body.vnode.className).toContain('neo-is-scrolling');

            const withRecord = body.items.filter(row => row.record),
                  stale      = withRecord
                      .filter(row => String(row.vnode?.attributes?.['aria-rowindex']) !== String(row.rowIndex + 2))
                      .map(row => `${row.id}: vnode ${row.vnode?.attributes?.['aria-rowindex']}, rowIndex+2 ${row.rowIndex + 2}`);

            expect(withRecord.length).toBeGreaterThan(0);
            expect(stale, 'every repainted row reached the DOM in the first flight').toEqual([]);

            // Wait for the buffered onScrollEnd (150ms) to settle isScrolling back to false
            await expect.poll(() => body.isScrolling).toBe(false);
            await expect.poll(() => view.isVdomUpdating || view.needsVdomUpdate).toBe(false);

            expect(batches, 'onScrollEnd also ships as a single View batch without a separate body flight').toEqual([
                [view.id],
                [view.id]
            ]);
            expect(body.vnode.className).not.toContain('neo-is-scrolling')
        } finally {
            VdomHelper.updateBatch = originalUpdateBatch
        }
    })
});
