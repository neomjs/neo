import {setup} from '../../../../setup.mjs';

setup({
    appConfig: {name: 'GridAnimatedRowSortingUnitTest'},
    neoConfig: {allowVdomUpdatesInTests: false, useVdomWorker: false}
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import '../../../../../../src/manager/Instance.mjs';
import MainStore      from '../../../../../../examples/grid/animatedRowSorting/MainStore.mjs';

/**
 * @summary Unit coverage for `examples/grid/animatedRowSorting/MainStore#updateRankings()`,
 * ensuring both the first-tick leader gap and guaranteed per-tick rank overtakes under all random draws.
 */
test.describe('Neo.examples.grid.animatedRowSorting.MainStore', () => {
    let owned, origRandom;

    test.beforeEach(() => {
        owned      = [];
        origRandom = Math.random
    });

    test.afterEach(() => {
        Math.random = origRandom;
        owned.reverse().forEach(instance => instance?.destroy())
    });

    /**
     * @returns {Neo.examples.grid.animatedRowSorting.MainStore}
     */
    function createStore() {
        const store = Neo.create(MainStore);

        owned.push(store);
        return store
    }

    /**
     * @param {Neo.examples.grid.animatedRowSorting.MainStore} store
     * @returns {String[]}
     */
    function orderOf(store) {
        return store.items.map(item => item.firstname)
    }

    test('first tick promotes rank 3 to leader while keeping at least a 4-point leader gap', () => {
        const store  = createStore(),
              before = orderOf(store);

        store.updateRankings();

        const after = orderOf(store);

        expect(after).not.toEqual(before);
        expect(after[0]).toBe(before[2]);
        expect(store.getAt(0).progress - store.getAt(1).progress).toBeGreaterThanOrEqual(4)
    });

    test('every subsequent tick changes leaderboard order across 100 ticks and under low-delta adversarial draws', () => {
        const store = createStore();

        store.updateRankings();

        // Adversarial sequence: always picks rows with large gaps above them (idx 3 at 81 below 88, idx 5 at 74 below 78)
        // and rolls the minimum +3 increment so naive random increments would never swap.
        const draws = [3 / 12, 5 / 12, 0, 0, 0];
        let   step  = 0;

        Math.random = () => draws[step++ % draws.length];

        for (let i = 0; i < 10; i++) {
            const before = orderOf(store);

            store.updateRankings();
            expect(orderOf(store), `adversarial tick ${i + 1} must change rank order`).not.toEqual(before)
        }

        // Standard random draws over 100 consecutive ticks must never stall and must stay within [0, 98].
        Math.random = origRandom;

        for (let i = 0; i < 100; i++) {
            const before = orderOf(store);

            store.updateRankings();
            expect(orderOf(store), `random tick ${i + 1} must change rank order`).not.toEqual(before);

            for (const item of store.items) {
                expect(item.progress).toBeGreaterThanOrEqual(0);
                expect(item.progress).toBeLessThanOrEqual(98)
            }
        }
    });

    test('handles near-cap predecessors (97 -> 98), maxed non-progress predecessors, and small/destroyed stores safely', () => {
        const store = createStore();

        store.updateRankings();

        // Force idx1=0 (94 -> 97) and idx2=1 (80 -> 83): above2 === 97 must still overtake to 98.
        store.updateRows([
            {key: store.getKey(store.getAt(0)), values: {progress: 94}},
            {key: store.getKey(store.getAt(1)), values: {progress: 80}}
        ]);

        const draws = [0, 1 / 12, 0, 0, 0];
        let   step  = 0;

        Math.random = () => draws[step++ % draws.length];

        const before = orderOf(store);

        store.updateRankings();
        expect(orderOf(store)).not.toEqual(before);
        expect(store.getAt(0).progress).toBe(98);

        // Under a non-progress sort, a maxed predecessor (>= 98) behind a non-swapping idx1 resets safely.
        store.sorters = [{direction: 'ASC', property: 'firstname'}];
        store.updateRows([
            {key: store.getKey(store.getAt(0)), values: {progress: 60}},
            {key: store.getKey(store.getAt(1)), values: {progress: 50}},
            {key: store.getKey(store.getAt(2)), values: {progress: 98}},
            {key: store.getKey(store.getAt(3)), values: {progress: 70}},
            {key: store.getKey(store.getAt(4)), values: {progress: 40}}
        ]);

        const nonProgressDraws = [0, 3 / 12, 0, 0, 0];
        let   nonProgressStep  = 0;

        Math.random = () => nonProgressDraws[nonProgressStep++ % nonProgressDraws.length];

        expect(() => store.updateRankings()).not.toThrow();
        expect(store.getAt(2).progress).toBeLessThanOrEqual(55);

        // Filtered down to 1 row: updateRankings is a safe no-op.
        store.getFilter('firstname').value = 'Amanda';
        expect(store.count).toBe(1);
        expect(() => store.updateRankings()).not.toThrow()
    })
});
