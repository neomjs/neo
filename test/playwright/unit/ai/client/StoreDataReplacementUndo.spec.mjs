import {setup} from '../../../setup.mjs';

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../../src/Neo.mjs';
import Component          from '../../../../../src/component/Base.mjs';
import ComponentManager   from '../../../../../src/manager/Component.mjs';
import InstanceManager    from '../../../../../src/manager/Instance.mjs';
import InstanceService    from '../../../../../src/ai/client/InstanceService.mjs';
import Model              from '../../../../../src/data/Model.mjs';
import Store              from '../../../../../src/data/Store.mjs';
import TransactionService from '../../../../../src/ai/TransactionService.mjs';
import WriteGuard         from '../../../../../src/ai/WriteGuard.mjs';

const appName = 'StoreDataReplacementUndoTest';
const ID      = {agentId: 'agent-a', sessionId: 'sess-a'};

/**
 * @summary Undo refuses a later edit and restores the live rows a Store replacement overwrote.
 */
setup({neoConfig: {unitTestMode: true}, appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}});

test.describe('agent undo of a Store data replacement', () => {
    let service, store, transactionService;

    const initialRows = () => [
        {id: 'harbor-museum', status: 'proposal'},
        {id: 'city-gallery', status: 'negotiation'}
    ];

    test.beforeEach(() => {
        transactionService = Neo.create(TransactionService);
        const client = {
            transactionService,
            writeGuard   : Neo.create(WriteGuard),
            handleRequest: (method, params, context) => service[Neo.snakeToCamel(method)](params, context)
        };
        service = Neo.create(InstanceService, {client});
        store = Neo.create(Store, {
            appName,
            id         : 'deal-store',
            keyProperty: 'id',
            data       : initialRows()
        })
    });

    test.afterEach(() => {
        store.destroy();
        service.client.writeGuard.destroy();
        service.destroy();
        transactionService.destroy()
    });

    const write = properties => service.setInstanceProperties({id: 'deal-store', properties}, ID);

    test('undo refuses a live edit made after the replacement', async () => {
        // The agent replaces the population: Harbor moves proposal -> negotiation.
        write({data: [
            {id: 'harbor-museum', status: 'negotiation'},
            {id: 'city-gallery', status: 'negotiation'}
        ]});

        // A person edits the same record after the replacement, on the live population.
        store.getRow('harbor-museum').set({status: 'won'});

        const result = await service.undo({}, ID);

        expect(result.undone, 'the undo must refuse: the row changed since').toBe(false);
        expect(result.reason).toContain('stale-property');
        expect(store.getRow('harbor-museum').get('status'), 'the live edit stands').toBe('won')
    });

    test('undo of the replacement restores a record a person added before it', async () => {
        store.add({id: 'art-lab', status: 'proposal'});

        write({data: [
            {id: 'harbor-museum', status: 'negotiation'},
            {id: 'city-gallery', status: 'negotiation'}
        ]});

        expect((await service.undo({}, ID)).undone).toBe(true);
        expect(store.getRow('art-lab'), 'the added deal is back').toBeTruthy()
    });

    test('undo of the replacement restores the count after a removal made before it', async () => {
        store.remove(store.getRow('city-gallery'));

        write({data: [
            {id: 'harbor-museum', status: 'negotiation'},
            {id: 'city-gallery', status: 'negotiation'}
        ]});

        expect((await service.undo({}, ID)).undone).toBe(true);
        expect(store.getCount(), 'the removal is undone').toBe(1)
    });

    test('redo refuses a live edit made after an undone replacement', async () => {
        write({data: [
            {id: 'harbor-museum', status: 'negotiation'},
            {id: 'city-gallery', status: 'negotiation'}
        ]});
        expect((await service.undo({}, ID)).undone).toBe(true);

        store.getRow('harbor-museum').set({status: 'won'});

        const result = await service.redo({}, ID);

        expect(result.redone, 'the redo must refuse: the row changed since').toBe(false);
        expect(result.reason).toContain('stale-property');
        expect(store.getRow('harbor-museum').get('status')).toBe('won')
    });

    test('undo of the replacement restores the live values it overwrote', async () => {
        // A person edits before any agent write: Harbor proposal -> won.
        store.getRow('harbor-museum').set({status: 'won'});

        // The agent replaces the population: Harbor reads negotiation.
        write({data: [
            {id: 'harbor-museum', status: 'negotiation'},
            {id: 'city-gallery', status: 'negotiation'}
        ]});

        expect((await service.undo({}, ID)).undone).toBe(true);

        // The undo hands the population back as it was: Harbor won, not the stale proposal array.
        expect(store.getRow('harbor-museum').get('status')).toBe('won')
    });

    test('undo refuses while BigInt and text edits stand after a committed replacement', async () => {
        await service.beginTransaction({name: 'negotiate'}, ID);
        write({data: [
            {id: 'harbor-museum', status: 'negotiation'},
            {id: 'city-gallery', status: 'negotiation'}
        ]});
        await service.commitTransaction({}, ID);

        store.getRow('harbor-museum').set({status: 'won'});
        store.getRow('city-gallery').set({status: 42n});

        const result = await service.undo({}, ID);

        expect(result.undone, 'the undo must refuse: both rows changed since').toBe(false);
        expect(result.reason).toContain('stale-property');
        expect(store.getRow('harbor-museum').get('status')).toBe('won');
        expect(store.getRow('city-gallery').get('status')).toBe(42n);
        expect(transactionService.stackOf({id: ID}).committed, 'the cursor stays at 1/0').toHaveLength(1)
    });

    test('undo refuses when a live NaN cannot round-trip the inverse', async () => {
        store.getRow('harbor-museum').set({status: NaN});

        write({data: [
            {id: 'harbor-museum', status: 'negotiation'},
            {id: 'city-gallery', status: 'negotiation'}
        ]});

        // The inverse cannot carry NaN, so the undo refuses as incomplete instead of restoring null.
        expect((await service.undo({}, ID)).undone).toBe(false);

        expect(store.getRow('harbor-museum').get('status'), 'NaN never comes back as null').not.toBe(null)
    });

    test.describe('a mixed data and filter write', () => {
        const model = {
            module: Model,
            fields: [
                {name: 'id', type: 'String'},
                {name: 'state', type: 'String'},
                {name: 'comments', type: 'Number'}
            ]
        };

        const issueRows = () => [
            {id: '101', state: 'open', comments: 3},
            {id: '102', state: 'closed', comments: 12},
            {id: '103', state: 'open', comments: 7},
            {id: '104', state: 'open', comments: 5},
            {id: '105', state: 'open', comments: 9},
            {id: '106', state: 'open', comments: 1}
        ];

        let issueStore;

        test.beforeEach(() => {
            issueStore = Neo.create(Store, {
                appName,
                id         : 'issue-store',
                keyProperty: 'id',
                model,
                data       : issueRows()
            })
        });

        test.afterEach(() => {
            issueStore.destroy()
        });

        const writeIssue = properties => service.setInstanceProperties({id: 'issue-store', properties}, ID);

        test('undoes back to six rows and redoes back to the open projection', async () => {
            await service.beginTransaction({name: 'reproject'}, ID);
            writeIssue({
                data   : issueRows().slice(0, 5),
                filters: [{property: 'state', operator: '===', value: 'open'}]
            });
            await service.commitTransaction({}, ID);

            expect(issueStore.getCount(), 'row 102 is closed and row 106 is gone').toBe(4);

            expect((await service.undo({}, ID)).undone).toBe(true);
            expect(issueStore.getCount(), 'the filter is gone and row 106 is back').toBe(6);

            expect((await service.redo({}, ID)).redone).toBe(true);
            expect(issueStore.getCount(), 'the open projection stands again').toBe(4)
        });

        test('undo refuses while a batch edit stands and the edit survives', async () => {
            await service.beginTransaction({name: 'reproject'}, ID);
            writeIssue({
                data   : issueRows().slice(0, 5),
                filters: [{property: 'state', operator: '===', value: 'open'}]
            });
            await service.commitTransaction({}, ID);

            issueStore.updateRows([{key: '102', values: {comments: 36}}]);

            const result = await service.undo({}, ID);

            expect(result.undone, 'the undo must refuse: row 102 changed since').toBe(false);
            expect(result.reason).toContain('stale-property');
            expect(issueStore.getRow('102').get('comments'), 'the batch edit stands').toBe(36);
            expect(transactionService.stackOf({id: ID}).committed, 'one committed step, no redo').toHaveLength(1)
        });

        test('control: undo of a filter-only write keeps a batch edit', async () => {
            writeIssue({filters: [{property: 'state', operator: '===', value: 'open'}]});

            issueStore.updateRows([{key: '102', values: {comments: 36}}]);

            expect((await service.undo({}, ID)).undone).toBe(true);
            expect(issueStore.getRow('102').get('comments'), 'the batch edit stands').toBe(36)
        })
    })

    test.describe('a replacement that mints keys', () => {
        test('redoes with the adopted keys', async () => {
            write({data: [
                {id: 'harbor-museum', status: 'open', qty: 3},
                {status: 'closed', qty: 4}
            ]});

            expect((await service.undo({}, ID)).undone).toBe(true);

            const result = await service.redo({}, ID);

            expect(result.redone, 'the forward now carries the adopted keys, so the redo replays').toBe(true);
            expect(store.getRow('harbor-museum').get('status')).toBe('open');
            expect(transactionService.stackOf({id: ID}).redo, 'the redo entry is consumed').toHaveLength(0)
        });

        test('round-trips inside a named transaction with raw Turbo rows', async () => {
            const rawStore = Neo.create(Store, {
                appName,
                id             : 'raw-store',
                keyProperty    : 'id',
                autoInitRecords: false,
                data           : []
            });

            try {
                await service.beginTransaction({name: 'reseed'}, ID);
                service.setInstanceProperties({id: 'raw-store', properties: {data: [
                    {id: 'first', status: 'open', qty: 3},
                    {status: 'closed', qty: 4}
                ]}}, ID);
                await service.commitTransaction({}, ID);

                expect((await service.undo({}, ID)).undone).toBe(true);

                const result = await service.redo({}, ID);

                expect(result.redone, 'the adopted rows replay as they stand').toBe(true);
                expect(rawStore.getCount()).toBe(2)
            } finally {
                rawStore.destroy()
            }
        })
    });

    test.describe('an issue store with a date field', () => {
        const model = {
            module: Model,
            fields: [
                {name: 'id',      type: 'Integer'},
                {name: 'state',   type: 'String'},
                {name: 'summary', type: 'String'},
                {name: 'created', type: 'Date'}
            ]
        };

        const rows = () => [
            {id: 101, state: 'open',   summary: 'a', created: '2025-01-01T00:00:00Z'},
            {id: 102, state: 'closed', summary: 'b', created: '2025-01-02T00:00:00Z'},
            {id: 103, state: 'open',   summary: 'c', created: '2025-01-03T00:00:00Z'},
            {id: 104, state: 'open',   summary: 'd', created: '2025-01-04T00:00:00Z'},
            {id: 105, state: 'open',   summary: 'e', created: '2025-01-05T00:00:00Z'},
            {id: 106, state: 'open',   summary: 'f', created: '2025-01-06T00:00:00Z'}
        ];

        let issueStore;

        test.beforeEach(() => {
            issueStore = Neo.create(Store, {appName, id: 'issue-store', keyProperty: 'id', model, data: rows()})
        });

        test.afterEach(() => {
            issueStore.destroy()
        });

        test('a mixed replacement over date fields round-trips', async () => {
            await service.beginTransaction({name: 'reproject'}, ID);
            service.setInstanceProperties({id: 'issue-store', properties: {
                data   : rows().slice(0, 5),
                filters: [{property: 'state', operator: '===', value: 'open'}]
            }}, ID);
            await service.commitTransaction({}, ID);

            expect(issueStore.getCount(), 'row 102 is closed, row 106 is gone').toBe(4);

            expect((await service.undo({}, ID)).undone).toBe(true);
            expect(issueStore.getCount()).toBe(6);

            expect((await service.redo({}, ID)).redone).toBe(true);
            expect(issueStore.getCount()).toBe(4)
        });

        test('the inverse restores the dates the dates replaced', async () => {
            service.setInstanceProperties({id: 'issue-store', properties: {data: rows().slice(0, 5)}}, ID);

            expect((await service.undo({}, ID)).undone).toBe(true);

            const restored = issueStore.getRow('101');

            expect(restored.get('created') instanceof Date, 'the field parses back into a Date').toBe(true);
            expect(restored.get('created').toISOString()).toBe('2025-01-01T00:00:00.000Z')
        })
    });

    test.describe('a row order somebody wrote', () => {
        test('undo refuses a reorder made after the replacement', async () => {
            write({data: [
                {id: 'harbor-museum', status: 'won'},
                {id: 'city-gallery', status: 'won'}
            ]});

            // A person re-runs the replacement rows in the other order through the store itself.
            store.setData([
                {id: 'city-gallery', status: 'won'},
                {id: 'harbor-museum', status: 'won'}
            ]);

            const result = await service.undo({}, ID);

            expect(result.undone, 'the sequence is data without a sorter: the reorder is an edit').toBe(false);
            expect(result.reason).toContain('stale-property');
            expect(store.items.map(item => item.id), 'the reorder stands').toEqual(['city-gallery', 'harbor-museum']);
            expect(store.getRow('harbor-museum').get('status'), 'the replaced value stands').toBe('won')
        });

        test('undo restores the row sequence the replacement overwrote', async () => {
            write({data: [
                {id: 'harbor-museum', status: 'won'},
                {id: 'city-gallery', status: 'won'}
            ]});

            expect((await service.undo({}, ID)).undone).toBe(true);
            expect(store.items.map(item => item.id), 'the live order comes back, not a key-sorted one').toEqual(['harbor-museum', 'city-gallery']);
            expect(store.getRow('harbor-museum').get('status')).toBe('proposal')
        })
    });

    test.describe('a projection-only sort', () => {
        test('does not block the undo of a clean replacement', async () => {
            write({data: [
                {id: 'harbor-museum', qty: 3},
                {id: 'city-gallery', qty: 4}
            ]});

            store.sorters = [{property: 'qty', direction: 'DESC'}];

            expect((await service.undo({}, ID)).undone, 'no row changed: only the display order did').toBe(true);
            expect(store.sorters, 'the sorter survives the replay').toHaveLength(1)
        });

        test('still refuses when a hidden row was really edited', async () => {
            write({data: [
                {id: 'harbor-museum', status: 'open', qty: 3},
                {id: 'city-gallery', status: 'open', qty: 4}
            ]});

            store.sorters = [{property: 'qty', direction: 'DESC'}];
            store.getRow('city-gallery').set({status: 'closed'});

            const result = await service.undo({}, ID);

            expect(result.undone, 'the edited row is hidden by the sorter, but it did change').toBe(false);
            expect(result.reason).toContain('stale-property');
            expect(store.getRow('city-gallery').get('status'), 'the real edit stands').toBe('closed')
        })
    })
});
