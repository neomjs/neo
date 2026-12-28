/**
 * @file test/playwright/unit/examples/board/salesPipeline/DealStore.spec.mjs
 * @summary The sales pipeline examples start from supplied deals, seed their opening deals only when none were
 * supplied, and keep the unfiltered mirror in step across removals, filters and Reset.
 *
 * @see Neo.examples.board.salesPipeline.DealStore
 * @see Neo.examples.board.salesPipeline.Viewport
 * @see https://github.com/neomjs/neo/issues/25324
 */
import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'DealStoreSeedTest'}});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../../../src/Neo.mjs';
import * as core       from '../../../../../../src/core/_export.mjs';
import InstanceManager from '../../../../../../src/manager/Instance.mjs';
import DealStore       from '../../../../../../examples/board/salesPipeline/DealStore.mjs';

const
    openingIds   = ['cedar-library', 'north-gardens', 'maple-gallery', 'harbor-museum', 'river-theatre', 'bay-aquarium', 'summit-center', 'oak-studio', 'lighthouse'],
    cedarLibrary = {id: 'cedar-library', title: 'Cedar Library', status: 'discovery', amount: 10000, owner: 'Morgan', order: 0},
    northGardens = {id: 'north-gardens', title: 'North Gardens', status: 'discovery', amount: 9000, owner: 'Morgan', order: 1},
    ids          = store => store.items.map(item => item.id),
    ownerOf      = (store, id) => store.getRow(id)?.owner,
    snapshot     = store => store.items.map(item => ({
        id: item.id, title: item.title, status: item.status, amount: item.amount, owner: item.owner, order: item.order
    })),
    allNineWithMorgan = () => [cedarLibrary, northGardens,
        {id: 'maple-gallery', title: 'Maple Gallery', status: 'discovery', amount: 6000, owner: 'Casey', order: 2},
        {id: 'harbor-museum', title: 'Harbor Museum', status: 'proposal', amount: 18000, owner: 'Casey', order: 0},
        {id: 'river-theatre', title: 'River Theatre', status: 'proposal', amount: 7000, owner: 'Devon', order: 1},
        {id: 'bay-aquarium', title: 'Bay Aquarium', status: 'proposal', amount: 5000, owner: 'Emery', order: 2},
        {id: 'summit-center', title: 'Summit Center', status: 'negotiation', amount: 25000, owner: 'Emery', order: 0},
        {id: 'oak-studio', title: 'Oak Studio', status: 'negotiation', amount: 9000, owner: 'Finley', order: 1},
        {id: 'lighthouse', title: 'Lighthouse Arts', status: 'won', amount: 36000, owner: 'Avery', order: 0}
    ];

/**
 * @summary Supplied deals win over the opening deals in both record modes
 */
test.describe('Sales pipeline DealStore seeding', () => {
    let owned;

    test.beforeEach(() => owned = []);
    test.afterEach(() => owned.reverse().forEach(store => store.destroy()));

    const create = async (config={}) => {
        const store = Neo.create({module: DealStore, ...config});
        owned.push(store);
        await store.ready();
        return store
    };

    for (const autoInitRecords of [true, false]) {
        test(`omitted data gets the nine opening deals (eager=${autoInitRecords})`, async () => {
            const store = await create({autoInitRecords});

            expect(ids(store)).toEqual(openingIds);
            expect([ownerOf(store, 'cedar-library'), ownerOf(store, 'north-gardens')]).toEqual(['Avery', 'Blake'])
        });

        test(`an empty supplied array stays empty (eager=${autoInitRecords})`, async () => {
            const store = await create({autoInitRecords, data: []});

            expect(store.count).toBe(0)
        });

        test(`two supplied deals are kept (eager=${autoInitRecords})`, async () => {
            const store = await create({autoInitRecords, data: [
                {...cedarLibrary, owner: 'Morgan'},
                {...northGardens, owner: 'Morgan'}
            ]});

            expect(ids(store)).toEqual(['cedar-library', 'north-gardens']);
            expect([ownerOf(store, 'cedar-library'), ownerOf(store, 'north-gardens')]).toEqual(['Morgan', 'Morgan'])
        });

        test(`nine supplied deals with a new North Gardens owner are kept (eager=${autoInitRecords})`, async () => {
            const store = await create({autoInitRecords, data: allNineWithMorgan()});

            expect(ids(store)).toEqual(openingIds);
            expect([ownerOf(store, 'cedar-library'), ownerOf(store, 'north-gardens')]).toEqual(['Morgan', 'Morgan'])
        })
    }

    for (const autoInitRecords of [true, false]) {
        for (const removeFirst of [true, false]) {
            test(`North removed ${removeFirst ? 'before' : 'after'} the first Discovery filter stays gone (eager=${autoInitRecords})`, async () => {
                const store  = await create({autoInitRecords}),
                      filter = {property: 'status', value: 'discovery'};

                const removeNorth   = () => store.remove('north-gardens'),
                      showDiscovery = () => { store.filters = [filter] };

                removeFirst ? (removeNorth(), showDiscovery()) : (showDiscovery(), removeNorth());

                expect(ids(store), 'filtered view has no North Gardens').not.toContain('north-gardens');

                const unfiltered = store.allItems;

                expect(unfiltered.count, 'unfiltered mirror item count').toBe(8);
                expect(unfiltered.map.size, 'unfiltered mirror key count').toBe(8);
                expect(unfiltered.items.map(item => item.id), 'unfiltered mirror ids').not.toContain('north-gardens');
                expect(store.getRow('north-gardens'), 'getRow while filtered').toBeUndefined();

                store.filters = [];

                expect(store.count, 'view after clearing').toBe(8);
                expect(ids(store), 'ids after clearing').not.toContain('north-gardens');
                expect(store.getRow('north-gardens'), 'getRow after clearing').toBeUndefined();

                const result = store.updateRows([
                    {key: 'cedar-library', values: {owner: 'Morgan'}},
                    {key: 'north-gardens', values: {owner: 'Morgan'}}
                ]);

                expect(result, 'only Cedar Library is written').toEqual({errors: [], missing: ['north-gardens']});
                expect(store.getRow('cedar-library').owner).toBe('Morgan');

                store.resetDeals();

                expect(store.count, 'Reset restores all nine deals').toBe(9);
                expect(store.items.filter(item => item.id === 'north-gardens').length, 'Reset restores one North Gardens').toBe(1);
                expect(ownerOf(store, 'north-gardens')).toBe('Blake')
            })
        }
    }

    for (const autoInitRecords of [true, false]) {
        test(`Reset restores edited fields and a moved card (eager=${autoInitRecords})`, async () => {
            const store   = await create({autoInitRecords}),
                  opening = snapshot(store);

            store.updateRows([
                {key: 'cedar-library', values: {title: 'Cedar Library Annex', owner: 'Jordan', amount: 12000}},
                {key: 'harbor-museum', values: {status: 'negotiation', order: 2000}}
            ]);

            expect(snapshot(store), 'the edits and the move are written').not.toEqual(opening);

            store.resetDeals();

            expect(snapshot(store), 'Reset restores every opening row in its original order').toEqual(opening)
        });

        test(`a second Store keeps its own edits and a new default Store starts clean (eager=${autoInitRecords})`, async () => {
            const first   = await create({autoInitRecords}),
                  opening = snapshot(first);

            first.updateRows([{key: 'north-gardens', values: {owner: 'Morgan'}}]);
            expect(ownerOf(first, 'north-gardens'), 'the first Store keeps its edit').toBe('Morgan');

            const second = await create({autoInitRecords});

            expect(ownerOf(second, 'north-gardens'), 'a second Store starts from its own opening deals').toBe('Blake');

            second.updateRows([{key: 'cedar-library', values: {title: 'Second Store', owner: 'Second'}}]);
            expect(ownerOf(first, 'cedar-library'), 'the second Store edit does not reach the first').toBe('Avery');

            const fresh = await create({autoInitRecords});

            expect(snapshot(fresh), 'a new default Store starts clean').toEqual(opening)
        })
    }
});
