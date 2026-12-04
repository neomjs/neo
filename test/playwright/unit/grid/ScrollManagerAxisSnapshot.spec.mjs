import {setup} from '../../setup.mjs';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : 'GridWorkerAxisSnapshot23333',
        vnodeInitialising: false
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import Store           from '../../../../src/data/Store.mjs';
import GridContainer   from '../../../../src/grid/Container.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import VdomHelper      from '../../../../src/vdom/Helper.mjs';

test.describe('Grid worker scroll-axis snapshot', () => {
    let grid, store;
    const waitForVdom = () => expect.poll(() => Boolean(grid.view.isVdomUpdating || grid.view.needsVdomUpdate ||
        grid.body.isVdomUpdating || grid.body.needsVdomUpdate)).toBe(false);

    test.beforeEach(async () => {
        store = Neo.create(Store, {
            keyProperty: 'id',
            model      : {fields: [{name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}]},
            data       : Array.from({length: 100}, (value, i) => ({id: i, name: `Row ${i}`}))
        });

        grid = Neo.create(GridContainer, {
            appName  : 'GridWorkerAxisSnapshot23333',
            height   : 400,
            width    : 200,
            store,
            rowHeight: 40,
            columns  : [
                {dataField: 'id',   text: 'ID',   width: 50},
                {dataField: 'name', text: 'Name', width: 500}
            ]
        });

        await grid.initVnode();
        grid.mounted = true;

        grid.body.columnPositions.clear();
        grid.body.columnPositions.add([
            {dataField: 'id',   width: 50,  x: 0},
            {dataField: 'name', width: 500, x: 50}
        ]);
        grid.body.set({availableHeight: 360, containerWidth: 160});
        await waitForVdom()
    });

    test.afterEach(async () => {
        if (grid) {
            grid.scrollManager.onScrollEnd.cancel();
            await waitForVdom();
        }
        grid?.destroy();
        store?.destroy()
    });

    test('a View event snapshots both axes and a later vertical event preserves the horizontal offset', async () => {
        const {body, headerToolbar, scrollManager, view} = grid,
              originalUpdateBatch                     = VdomHelper.updateBatch,
              batches                                 = [];

        VdomHelper.updateBatch = async function(data) {
            batches.push(data);
            return originalUpdateBatch.call(this, data)
        };
        scrollManager.rowHoverSync = false;

        try {
            scrollManager.onContainerScroll({
                gridScrollLeft: 180,
                scrollLeft    : 0,
                scrollTop     : 400,
                target        : {id: view.id, scrollTop: 400}
            });
            scrollManager.onScrollEnd.cancel();

            expect(scrollManager.scrollLeft, 'the View event updates the worker horizontal snapshot').toBe(180);
            expect(headerToolbar.scrollLeft, 'the center header toolbar mirrors the worker snapshot').toBe(180);
            expect(view.scrollTop, 'the same View event updates its vertical row coordinate').toBe(400);
            expect(body.scrollLeft, 'the center body receives the column coordinate').toBe(180);
            expect(body.scrollTop, 'the body receives the row coordinate').toBe(400);
            expect(body.visibleColumns[0], 'the projection moves past the first column').toBe(1);
            expect(view.isVdomUpdating, 'the View owns the update flight').toBe(true);

            await waitForVdom();

            expect(batches).toHaveLength(1);
            expect(Object.keys(batches[0].updates), 'the nonempty worker batch has one View root').toEqual([view.id]);
            expect(batches[0].updates[view.id].vdom?.cn?.length, 'the View flight contains nonempty row content').toBeGreaterThan(0);
            expect(batches[0].updates[view.id].meta?.scrollTop, 'the flight carries the vertical row coordinate').toBe(400);

            batches.length = 0;
            scrollManager.onContainerScroll({
                scrollLeft: 0,
                scrollTop : 800,
                target    : {id: view.id, scrollTop: 800}
            });
            scrollManager.onScrollEnd.cancel();

            expect(scrollManager.scrollLeft, 'an ordinary vertical View event preserves horizontal offset').toBe(180);
            expect(headerToolbar.scrollLeft, 'the header mirror also preserves horizontal offset').toBe(180);
            await expect.poll(() => view.scrollTop).toBe(800);
            expect(body.scrollLeft).toBe(180);
            expect(body.scrollTop).toBe(800);
            await waitForVdom();
            expect(batches).toHaveLength(1);
            expect(Object.keys(batches[0].updates)).toEqual([view.id])
        } finally {
            VdomHelper.updateBatch = originalUpdateBatch
        }
    })
});
