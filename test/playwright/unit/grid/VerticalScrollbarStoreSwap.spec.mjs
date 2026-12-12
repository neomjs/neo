/**
 * @file test/playwright/unit/grid/VerticalScrollbarStoreSwap.spec.mjs
 * @summary Regression: replacing a grid store must fully detach the scrollbar from the OLD store.
 *
 * `VerticalScrollbar.afterSetStore` historically only subscribed to the incoming store — it never
 * unsubscribed from the replaced one, so after a store swap (reachable since provider-bound stores
 * resolve post-construct and `grid.Container.afterSetStore` propagates them) the OLD store's
 * `load`/`filter` events kept driving the CURRENT scrollbar's height. The listener contract is now
 * symmetric (`value?.on` / `oldValue?.un`, the `grid.Container` idiom).
 *
 * @see Neo.grid.VerticalScrollbar
 * @see Neo.grid.Container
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
        name             : 'GridVerticalScrollbarSwapTest',
        vnodeInitialising: false
    }
});

import {test, expect}    from '@playwright/test';
import Neo               from '../../../../src/Neo.mjs';
import * as core         from '../../../../src/core/_export.mjs';
import Store             from '../../../../src/data/Store.mjs';
import VerticalScrollbar from '../../../../src/grid/VerticalScrollbar.mjs';

const makeStore = rowCount => Neo.create(Store, {
    data       : Array.from({length: rowCount}, (item, index) => ({id: index + 1})),
    keyProperty: 'id'
});

test.describe('Neo.grid.VerticalScrollbar store replacement', () => {

    test('a replaced store stops driving the scrollbar; the new one takes over', () => {
        const
            storeA    = makeStore(1),
            storeB    = makeStore(100),
            scrollbar = Neo.create(VerticalScrollbar, {rowHeight: 32, store: storeA});

        // the current store's load drives the height: (1 + 1) * 32
        storeA.fire('load', {items: storeA.items});
        expect(scrollbar.vdom.cn[0].height).toBe('64px');

        // the swap sizes for the NEW store's records: (100 + 1) * 32
        scrollbar.store = storeB;
        expect(scrollbar.vdom.cn[0].height).toBe('3232px');

        // the OLD store firing must be inert now
        storeA.fire('load', {total: 1});
        expect(scrollbar.vdom.cn[0].height).toBe('3232px');

        // the NEW store drives it: (2 + 1) * 32
        storeB.fire('load', {total: 2});
        expect(scrollbar.vdom.cn[0].height).toBe('96px');

        scrollbar.destroy();
        storeA.destroy();
        storeB.destroy();
    });

    test('detaching the store entirely (null) drops the last height and stays inert', () => {
        const
            storeA    = makeStore(2),
            scrollbar = Neo.create(VerticalScrollbar, {rowHeight: 32, store: storeA});

        storeA.fire('load', {items: storeA.items});
        expect(scrollbar.vdom.cn[0].height).toBe('96px');

        scrollbar.store = null;
        expect(scrollbar.vdom.cn[0].height).toBeUndefined();

        storeA.fire('load', {total: 50});
        expect(scrollbar.vdom.cn[0].height).toBeUndefined();

        scrollbar.destroy();
        storeA.destroy();
    });

    test('a store emptied by clear() or swapped for an empty one drops the height; rows bring it back', () => {
        const
            storeA    = makeStore(2),
            storeB    = makeStore(0),
            scrollbar = Neo.create(VerticalScrollbar, {rowHeight: 32, store: storeA});

        storeA.fire('load', {items: storeA.items});
        expect(scrollbar.vdom.cn[0].height).toBe('96px');

        storeA.clear();
        expect(storeA.count).toBe(0);
        expect(scrollbar.vdom.cn[0].height).toBeUndefined();

        storeA.add([{id: 1}, {id: 2}, {id: 3}]);
        expect(scrollbar.vdom.cn[0].height).toBe('128px');

        scrollbar.store = storeB;
        expect(scrollbar.vdom.cn[0].height).toBeUndefined();

        scrollbar.destroy();
        storeA.destroy();
        storeB.destroy();
    });

    test('an already empty store triggers no update', () => {
        const
            storeA    = makeStore(0),
            storeB    = makeStore(0),
            scrollbar = Neo.create(VerticalScrollbar, {rowHeight: 32, store: storeA});

        let updates = 0;

        scrollbar.update = () => updates++;

        storeA.fire('load', {items: storeA.items});
        scrollbar.store = storeB;
        storeB.fire('load', {items: storeB.items});

        expect(scrollbar.vdom.cn[0].height).toBeUndefined();
        expect(updates).toBe(0);

        scrollbar.destroy();
        storeA.destroy();
        storeB.destroy();
    });
});
