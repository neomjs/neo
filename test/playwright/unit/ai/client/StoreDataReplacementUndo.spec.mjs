import {setup} from '../../../setup.mjs';

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../../src/Neo.mjs';
import * as core          from '../../../../../src/core/_export.mjs';
import Component          from '../../../../../src/component/Base.mjs';
import ComponentManager   from '../../../../../src/manager/Component.mjs';
import DealButton         from '../../../../../examples/grid/dealActions/DealButton.mjs';
import DealDesk           from '../../../../../examples/grid/dealActions/DealDesk.mjs';
import InstanceManager    from '../../../../../src/manager/Instance.mjs';
import InstanceService    from '../../../../../src/ai/client/InstanceService.mjs';
import Model              from '../../../../../src/data/Model.mjs';
import RecordFactory      from '../../../../../src/data/RecordFactory.mjs';
import Store              from '../../../../../src/data/Store.mjs';
import TransactionService from '../../../../../src/ai/TransactionService.mjs';
import TreeModel          from '../../../../../src/data/TreeModel.mjs';
import TreeStore          from '../../../../../src/data/TreeStore.mjs';
import WriteGuard         from '../../../../../src/ai/WriteGuard.mjs';
import dealHandler        from '../../../../../examples/grid/dealActions/handler.json' with {type: 'json'};

const appName = 'StoreDataReplacementUndoTest';
const ID      = {agentId: 'agent-a', sessionId: 'sess-a'};

/**
 * @summary Undo refuses a later edit and restores the live rows a Store replacement overwrote.
 */
setup({
    neoConfig: {unitTestMode: true},
    appConfig: {
        actionGrants     : {person: ['set']},
        isMounted        : () => true,
        name             : appName,
        vnodeInitialising: false
    }
});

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

    test.describe('real DealDesk control', () => {
        let button, desk, deals, provider, statusField;

        const negotiateDeals = () => deals.items.map(record => ({
            ...record.toJSON(),
            status: record.id === 'harbor-museum' ? 'negotiation' : record.status
        }));

        test.beforeEach(() => {
            desk                                  = Neo.create(DealDesk, {appName, parentId: 'deal-desk-root', windowId: 1});
            Neo.appsByName[appName][0].mainView   = desk;
            provider                              = desk.getStateProvider();
            deals                                 = provider.getStore('deals');
            statusField                           = desk.down({name: 'status'});
            button                                = Neo.create(DealButton, {
                appName,
                handler : dealHandler,
                parentId: desk.id,
                record  : deals.get('harbor-museum'),
                store   : deals,
                text    : 'Mark won',
                windowId: 1
            })
        });

        test.afterEach(() => {
            button.destroy();
            desk.destroy();
            delete Neo.appsByName[appName][0].mainView
        });

        test('undo refuses after Mark won and keeps desk state, cursors, notifications, and person Undo intact', async () => {
            expect(deals.getRow('harbor-museum').status).toBe('proposal');
            expect(statusField.value).toBe('proposal');

            service.setInstanceProperties({id: deals.id, properties: {data: negotiateDeals()}}, ID);
            button.record = deals.getRow('harbor-museum');
            await button.callHandler({});

            expect(deals.getRow('harbor-museum').status).toBe('won');
            expect(provider.getData('deal.status')).toBe('won');
            expect(statusField.value).toBe('won');
            expect(deals.history.canUndo).toBe(true);

            let loadCount         = 0,
                recordChangeCount = 0;

            deals.on('load', () => loadCount++);
            deals.on('recordChange', () => recordChangeCount++);

            const beforeStack = transactionService.stackOf({id: ID});
            const result      = await service.undo({}, ID);

            expect(result).toEqual({undone: false, reason: `stale-property: ${deals.id}.data`});
            expect(deals.getRow('harbor-museum').status).toBe('won');
            expect(provider.getData('deal.status')).toBe('won');
            expect(statusField.value).toBe('won');
            expect(transactionService.stackOf({id: ID})).toEqual(beforeStack);
            expect([loadCount, recordChangeCount]).toEqual([0, 0]);

            desk.onUndo();
            expect(deals.getRow('harbor-museum').status).toBe('negotiation');
            expect(provider.getData('deal.status')).toBe('negotiation');
            expect(statusField.value).toBe('negotiation');
            expect(deals.history.canUndo).toBe(false)
        });

        test('redo refuses after Undo + Mark won and keeps desk state, cursors, notifications, and person Undo intact', async () => {
            service.setInstanceProperties({id: deals.id, properties: {data: negotiateDeals()}}, ID);
            expect((await service.undo({}, ID)).undone).toBe(true);

            button.record = deals.getRow('harbor-museum');
            await button.callHandler({});

            expect(deals.getRow('harbor-museum').status).toBe('won');
            expect(provider.getData('deal.status')).toBe('won');
            expect(statusField.value).toBe('won');

            let loadCount         = 0,
                recordChangeCount = 0;

            deals.on('load', () => loadCount++);
            deals.on('recordChange', () => recordChangeCount++);

            const beforeStack = transactionService.stackOf({id: ID});
            const result      = await service.redo({}, ID);

            expect(result).toEqual({redone: false, reason: `stale-property: ${deals.id}.data`});
            expect(deals.getRow('harbor-museum').status).toBe('won');
            expect(provider.getData('deal.status')).toBe('won');
            expect(statusField.value).toBe('won');
            expect(transactionService.stackOf({id: ID})).toEqual(beforeStack);
            expect([loadCount, recordChangeCount]).toEqual([0, 0]);

            desk.onUndo();
            expect(deals.getRow('harbor-museum').status).toBe('proposal');
            expect(provider.getData('deal.status')).toBe('proposal');
            expect(statusField.value).toBe('proposal');
            expect(deals.history.canUndo).toBe(false)
        });

        test('filter-only writer operation preserves Mark won across Undo and Redo and keeps person Undo working', async () => {
            service.setInstanceProperties({
                id        : deals.id,
                properties: {filters: [{property: 'owner', value: 'Casey'}]}
            }, ID);

            button.record = deals.getRow('harbor-museum');
            await button.callHandler({});
            expect(deals.getRow('harbor-museum').status).toBe('won');

            expect((await service.undo({}, ID)).undone).toBe(true);
            expect(deals.getRow('harbor-museum').status).toBe('won');
            expect(statusField.value).toBe('won');

            expect((await service.redo({}, ID)).redone).toBe(true);
            expect(deals.getRow('harbor-museum').status).toBe('won');
            expect(statusField.value).toBe('won');

            desk.onUndo();
            expect(deals.getRow('harbor-museum').status).toBe('proposal');
            expect(statusField.value).toBe('proposal');
            expect(deals.history.canUndo).toBe(false)
        })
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
    });

    test.describe('a replacement that mints or replaces keys', () => {
        test('redoes with the adopted keys', async () => {
            write({data: [
                {id: 'harbor-museum', status: 'open', qty: 3},
                {status: 'closed', qty: 4}
            ]});

            const mintedKey = store.items[1].get('id');

            expect(mintedKey).toBeTruthy();
            expect((await service.undo({}, ID)).undone).toBe(true);

            const result = await service.redo({}, ID);

            expect(result.redone, 'the forward now carries the adopted keys, so the redo replays').toBe(true);
            expect(store.getRow('harbor-museum').get('status')).toBe('open');
            expect(store.getRow(mintedKey).get('status')).toBe('closed');
            expect(transactionService.stackOf({id: ID}).redo, 'the redo entry is consumed').toHaveLength(0)
        });

        test('round-trips inside a named transaction with raw Turbo rows without hydrating them', async () => {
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

                const mintedKey = rawStore.getKey(rawStore._items[1]);

                expect(rawStore._items.every(item => !RecordFactory.isRecord(item)), 'capture does not hydrate raw rows').toBe(true);
                expect((await service.undo({}, ID)).undone).toBe(true);
                expect(rawStore.getCount()).toBe(0);

                const result = await service.redo({}, ID);

                expect(result.redone, 'the adopted rows replay as they stand').toBe(true);
                expect(rawStore.getCount()).toBe(2);
                expect(rawStore.getRow(mintedKey).status).toBe('closed');
                expect(rawStore._items.every(item => !RecordFactory.isRecord(item)), 'replay does not hydrate raw rows').toBe(true)
            } finally {
                rawStore.destroy()
            }
        });

        test('restores a replaced key and refuses when a key is replaced after the write', async () => {
            store.remove(store.getRow('city-gallery'));
            store.add({id: 'north-annex', status: 'discovery'});

            write({data: [
                {id: 'harbor-museum', status: 'negotiation'},
                {id: 'city-gallery', status: 'negotiation'}
            ]});

            expect((await service.undo({}, ID)).undone).toBe(true);
            expect(store.getRow('north-annex').get('status')).toBe('discovery');
            expect(store.getRow('city-gallery')).toBeUndefined();

            expect((await service.redo({}, ID)).redone).toBe(true);

            store.remove(store.getRow('city-gallery'));
            store.add({id: 'south-annex', status: 'negotiation'});

            const result = await service.undo({}, ID);

            expect(result).toEqual({undone: false, reason: 'stale-property: deal-store.data'});
            expect(store.getRow('south-annex')).toBeTruthy()
        })
    });

    test.describe('Turbo Soft Hydration and nested record fields', () => {
        test('soft-hydrating a calculated field during a Turbo filter does not hydrate records or block undo', async () => {
            const turboStore = Neo.create(Store, {
                appName,
                autoInitRecords: false,
                data           : [{id: 'a', status: 'proposal'}],
                id             : 'turbo-soft-store',
                keyProperty    : 'id',
                model          : {
                    module: Model,
                    fields: [
                        {name: 'id',     type: 'String'},
                        {name: 'status', type: 'String'},
                        {name: 'label',  type: 'String', calculate: data => `${data.status}-tier`}
                    ]
                }
            });

            try {
                service.setInstanceProperties({
                    id        : 'turbo-soft-store',
                    properties: {data: [{id: 'a', status: 'negotiation'}, {id: 'b', status: 'negotiation'}]}
                }, ID);

                turboStore.filters = [{property: 'label', value: 'negotiation-tier'}];
                expect(turboStore.getCount()).toBe(2);
                expect((turboStore.allItems || turboStore)._items.every(item => !RecordFactory.isRecord(item))).toBe(true);
                expect(Object.hasOwn((turboStore.allItems || turboStore)._items[0], 'label')).toBe(true);

                expect((await service.undo({}, ID)).undone).toBe(true);
                expect(turboStore.getRow('a').status).toBe('proposal');
                expect((turboStore.allItems || turboStore)._items.every(item => !RecordFactory.isRecord(item))).toBe(true)
            } finally {
                turboStore.destroy()
            }
        });

        test('a nested record field edit after replacement refuses undo instead of aliasing the endpoint', async () => {
            const nestedStore = Neo.create(Store, {
                appName,
                data       : [{id: 'a', meta: {owner: 'Avery'}}],
                id         : 'nested-store',
                keyProperty: 'id',
                model      : {
                    module: Model,
                    fields: [
                        {name: 'id', type: 'String'},
                        {
                            name  : 'meta',
                            fields: [{name: 'owner', type: 'String'}]
                        }
                    ]
                }
            });

            try {
                service.setInstanceProperties({
                    id        : 'nested-store',
                    properties: {data: [{id: 'a', meta: {owner: 'Blake'}}]}
                }, ID);

                nestedStore.getRow('a').set({'meta.owner': 'Casey'});

                const result = await service.undo({}, ID);

                expect(result).toEqual({undone: false, reason: 'stale-property: nested-store.data'});
                expect(nestedStore.getRow('a').get('meta.owner')).toBe('Casey')
            } finally {
                nestedStore.destroy()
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

        test('the inverse restores the dates the replacement overwrote', async () => {
            service.setInstanceProperties({id: 'issue-store', properties: {data: rows().slice(0, 5)}}, ID);

            expect((await service.undo({}, ID)).undone).toBe(true);

            const restored = issueStore.getRow('101');

            expect(restored.get('created') instanceof Date, 'the field parses back into a Date').toBe(true);
            expect(restored.get('created').toISOString()).toBe('2025-01-01T00:00:00.000Z')
        });

        test('an invalid Date edit refuses stale replay cleanly without throwing', async () => {
            service.setInstanceProperties({id: 'issue-store', properties: {data: rows().slice(0, 5)}}, ID);
            issueStore.getRow(101).set({created: new Date(NaN)});

            const result = await service.undo({}, ID);

            expect(result).toEqual({undone: false, reason: 'stale-property: issue-store.data'});
            expect(Number.isNaN(issueStore.getRow(101).get('created').getTime())).toBe(true)
        });

        for (const autoInitRecords of [true, false]) {
            const modeLabel = autoInitRecords ? 'eager records' : 'autoInitRecords: false';

            test(`untyped prior Date declines reversibility without a partial batch (${modeLabel})`, async () => {
                const iso        = '2026-01-03T02:12:34.000Z',
                      february   = '2026-02-01T00:00:00.000Z',
                      box        = Neo.create(Component, {appName, id: `untyped-prior-box-${autoInitRecords}`, width: 80}),
                      typedStore = Neo.create(Store, {
                          appName,
                          autoInitRecords,
                          id         : `untyped-prior-store-${autoInitRecords}`,
                          keyProperty: 'id',
                          model      : {
                              module: Model,
                              fields: [
                                  {name: 'id', type: 'Integer'},
                                  {name: 'v'}
                              ]
                          },
                          data       : [{id: 101, v: new Date(iso)}]
                      });

                try {
                    // Standalone replacement declines reversibility instead of restoring a string into a Date field.
                    expect(service.setInstanceProperties({
                        id        : typedStore.id,
                        properties: {data: [{id: 101, v: february}]}
                    }, ID).success).toBe(true);
                    expect(await service.undo({}, ID)).toEqual({undone: false, reason: 'nothing-to-undo'});

                    // Named batch declines the entire batch without committing a partial width-only undo entry.
                    typedStore.setData([{id: 101, v: new Date(iso)}]);
                    await service.beginTransaction({name: 'replace-untyped-date'}, ID);
                    service.setInstanceProperties({id: box.id, properties: {width: 125}}, ID);
                    service.setInstanceProperties({
                        id        : typedStore.id,
                        properties: {data: [{id: 101, v: february}]}
                    }, ID);

                    expect(await service.commitTransaction({}, ID)).toEqual({
                        committed: false,
                        reason   : 'incomplete-property-capture'
                    });
                    expect(transactionService.stackOf({id: ID}).committed).toHaveLength(0);
                    expect(box.width).toBe(125)
                } finally {
                    typedStore.destroy();
                    box.destroy()
                }
            });

            test(`later same-text Date edit on an untyped field refuses batch undo and preserves width and cursor (${modeLabel})`, async () => {
                const iso        = '2026-01-03T02:12:34.000Z',
                      february   = '2026-02-01T00:00:00.000Z',
                      box        = Neo.create(Component, {appName, id: `untyped-live-box-${autoInitRecords}`, width: 80}),
                      typedStore = Neo.create(Store, {
                          appName,
                          autoInitRecords,
                          id         : `untyped-live-store-${autoInitRecords}`,
                          keyProperty: 'id',
                          model      : {
                              module: Model,
                              fields: [
                                  {name: 'id', type: 'Integer'},
                                  {name: 'v'}
                              ]
                          },
                          data       : [{id: 101, v: february}]
                      });

                try {
                    await service.beginTransaction({name: 'width-and-iso-string'}, ID);
                    service.setInstanceProperties({id: box.id, properties: {width: 125}}, ID);
                    service.setInstanceProperties({
                        id        : typedStore.id,
                        properties: {data: [{id: 101, v: iso}]}
                    }, ID);
                    expect(await service.commitTransaction({}, ID)).toMatchObject({committed: true, ops: 2});

                    // Live edit replaces the ISO string with a Date carrying the exact same ISO text.
                    typedStore.get(101).set({v: new Date(iso)});
                    expect(typedStore.get(101).v instanceof Date).toBe(true);

                    const beforeStack = transactionService.stackOf({id: ID}),
                          result      = await service.undo({}, ID);

                    expect(result).toEqual({undone: false, reason: `stale-property: ${typedStore.id}.data`});
                    expect(typedStore.get(101).v instanceof Date, 'the live Date edit stands').toBe(true);
                    expect(typedStore.get(101).v.toISOString()).toBe(iso);
                    expect(box.width, 'the batch width write is not partially reverted').toBe(125);
                    expect(transactionService.stackOf({id: ID}), 'the batch cursor stays unmoved').toEqual(beforeStack)
                } finally {
                    typedStore.destroy();
                    box.destroy()
                }
            })
        }

        test('a raw Turbo Date on a declared Date field declines reversibility because set({data}) writes raw strings', async () => {
            const iso        = '2026-01-03T02:12:34.000Z',
                  turboDates = Neo.create(Store, {
                      appName,
                      autoInitRecords: false,
                      id             : 'turbo-date-store',
                      keyProperty    : 'id',
                      model,
                      data           : [{id: 101, state: 'open', summary: 'a', created: new Date(iso)}]
                  });

            try {
                expect(service.setInstanceProperties({
                    id        : 'turbo-date-store',
                    properties: {data: [{id: 101, state: 'closed', summary: 'b', created: '2026-02-01T00:00:00.000Z'}]}
                }, ID).success).toBe(true);
                expect(await service.undo({}, ID)).toEqual({undone: false, reason: 'nothing-to-undo'})
            } finally {
                turboDates.destroy()
            }
        });

        test('a declared nested Date field round-trips back into a Date on eager undo', async () => {
            const iso         = '2026-01-03T02:12:34.000Z',
                  nestedDates = Neo.create(Store, {
                      appName,
                      id         : 'nested-date-store',
                      keyProperty: 'id',
                      model      : {
                          module: Model,
                          fields: [
                              {name: 'id', type: 'Integer'},
                              {name: 'meta', fields: [{name: 'created', type: 'Date'}]}
                          ]
                      },
                      data       : [{id: 101, meta: {created: iso}}]
                  });

            try {
                service.setInstanceProperties({
                    id        : 'nested-date-store',
                    properties: {data: [{id: 101, meta: {created: '2026-02-01T00:00:00.000Z'}}]}
                }, ID);

                expect((await service.undo({}, ID)).undone).toBe(true);
                expect(nestedDates.getRow(101).get('meta.created') instanceof Date).toBe(true);
                expect(nestedDates.getRow(101).get('meta.created').toISOString()).toBe(iso)
            } finally {
                nestedDates.destroy()
            }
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
    });

    test.describe('budget bounds, named-batch fail-closed, and export hygiene', () => {
        test('unrepresentable adopted population fails closed without committing a partial named batch', async () => {
            const box = Neo.create(Component, {appName, id: 'batch-box', width: 100});

            try {
                await service.beginTransaction({name: 'partial-check'}, ID);
                service.setInstanceProperties({id: 'batch-box', properties: {width: 220}}, ID);
                write({data: [
                    {id: 'harbor-museum', status: NaN},
                    {id: 'city-gallery', status: 'negotiation'}
                ]});

                expect(await service.commitTransaction({}, ID)).toEqual({
                    committed: false,
                    reason   : 'incomplete-property-capture'
                });
                expect(transactionService.stackOf({id: ID}).committed).toHaveLength(0);
                expect(box.width).toBe(220)
            } finally {
                box.destroy()
            }
        });

        test('over-budget population declines reversibility cleanly in standalone and named batches', async () => {
            const bigRows = Array.from({length: 900}, (_, index) => ({
                id    : `row-${index}`,
                status: 'x'.repeat(80)
            }));

            expect(write({data: bigRows}).success).toBe(true);
            expect(await service.undo({}, ID)).toEqual({undone: false, reason: 'nothing-to-undo'});

            const box = Neo.create(Component, {appName, id: 'budget-box', width: 100});

            try {
                await service.beginTransaction({name: 'over-budget'}, ID);
                service.setInstanceProperties({id: 'budget-box', properties: {width: 240}}, ID);
                expect(write({data: bigRows}).success).toBe(true);
                expect(await service.commitTransaction({}, ID)).toEqual({
                    committed: false,
                    reason   : 'incomplete-property-capture'
                });
                expect(transactionService.stackOf({id: ID}).committed).toHaveLength(0)
            } finally {
                box.destroy()
            }
        });

        test('exported transactions omit local endpoints and internal record identities', async () => {
            write({data: [
                {id: 'harbor-museum', status: 'negotiation'},
                {id: 'city-gallery', status: 'negotiation'}
            ]});

            const tx    = transactionService.peekReplay({action: 'undo', id: ID}),
                  saved = await service.saveTransaction({txId: tx.txId}, ID),
                  dump  = JSON.stringify(saved.transaction);

            expect(saved.saved).toBe(true);
            expect(saved.transaction.ops[0]).not.toHaveProperty('endpoint');
            expect(dump).not.toContain('property-target');
            expect(dump).not.toContain('neo-record-')
        });

        test('TreeStore keeps assigned-array semantics outside flat Store live-population reads', () => {
            const tree = Neo.create(TreeStore, {
                appName,
                data : [{id: 'root-1', isLeaf: true, name: 'Root', parentId: null}],
                id   : 'tree-control-store',
                model: TreeModel
            });

            try {
                expect(service.getReplayValue(tree, 'data')).toEqual(tree.data)
            } finally {
                tree.destroy()
            }
        })
    })
});
